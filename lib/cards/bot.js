// Cards about what a bot may do and is (lib/cards/index.js says what each entry is): a permission it asks for, and a change
// of the bot itself. A changed bot that gives a permission stands in for that permission's own card.
const { waitingWords, ALWAYS_TOOLS } = require('../bot-changes');
const { tr } = require('../i18n');
const { TEXT_MAX, oneLine, clipTo, listed, appWord, refusal } = require('./words');

// A permission a bot can ask for: the tools it adds (the same groups as "What it may do" in its settings).
const PERMISSIONS = {
  web: { label: 'browse the web', hint: 'search, and read web pages', tools: ['WebSearch', 'WebFetch'] },
  files: { label: 'change files', hint: 'create and edit files in its folder', tools: ['Edit', 'Write'] },
  commands: { label: 'run commands', hint: 'any shell command in its folder', tools: ['Bash'] },
  // Claude Code's Agent tool (Task in older versions): helpers inside one run, with the run's tools (#226).
  helpers: { label: 'use helpers', hint: 'start helpers that work in parallel within one run', tools: ['Agent', 'Task'] },
};

// A permission's label and hint as a card draws them (ADR 108): what the bots and the Chief read stays the English above.
const permissionWords = (p, lang = 'en') => ({
  web: { label: tr(lang, 'browse the web'), hint: tr(lang, 'search, and read web pages') },
  files: { label: tr(lang, 'change files'), hint: tr(lang, 'create and edit files in its folder') },
  commands: { label: tr(lang, 'run commands'), hint: tr(lang, 'any shell command in its folder') },
  helpers: { label: tr(lang, 'use helpers'), hint: tr(lang, 'start helpers that work in parallel within one run') },
}[p] || { label: PERMISSIONS[p]?.label || p, hint: PERMISSIONS[p]?.hint || '' });
const permissionLabel = (p, lang = 'en') => permissionWords(p, lang).label;

// The permission a tool belongs to.
const TOOL_PERMISSION = { Bash: 'commands', Edit: 'files', Write: 'files', MultiEdit: 'files', NotebookEdit: 'files', WebSearch: 'web', WebFetch: 'web', Agent: 'helpers', Task: 'helpers' };
// A switched-off setting a bot asks the owner to turn on (#137, ADR 192), beside PERMISSIONS: a card of a
// changed bot (kind 'bot-change', `asked`), so its yes is the same update the bot's settings and update_bot make.
// 'message' names the bots it may message then (`bots`: [{ id, name }]). Nothing the account's admin limits.
// 'app' gives it a connected app that is connected already (ADR 168): `app`, its slug, and `name`, its name, with
// `changes.connectors`. An app that is not connected is a card of its own (kind 'connect-app'), as only the owner signs in.
// 'proxy': its proxy doesn't answer and it asks to go on without one (ADR 367): `name`, the proxy's name, with
// `changes.proxy` 'none'. Only that yes lets anything of the bot go out directly (ADR 171).
const SETTING_ASKS = ['message', 'computer', 'app', 'proxy'];
const askedSetting = (a) => a.kind === 'bot-change' && SETTING_ASKS.includes(a.asked);
// What such a card asks, after "Let <bot>" and "Asks to": "message Proton Triage", "have a computer".
const settingWords = (a, lang = 'en') => (a.asked === 'message' ? tr(lang, 'message {bots}', { bots: listed((a.bots || []).map((b) => oneLine(b.name)), lang) || tr(lang, 'other bots') }) : a.asked === 'app' ? tr(lang, 'use {app}', { app: oneLine(a.name) || appWord(a.app, lang) }) : a.asked === 'proxy' ? tr(lang, 'go on without a proxy') : tr(lang, 'have a computer'));
// The declines it leaves, one per bot it would message: a no to one bot blocks that bot only. One per app it would use.
const settingDeclines = (a) => (a.asked === 'message' ? (a.bots || []).map((b) => `message:${b.id}`) : a.asked === 'app' ? [`app:${a.app}`] : [a.asked]);
const permissionOf = (tool) => TOOL_PERMISSION[String(tool).replace(/\(.*$/s, '')];
const heldPermissions = (a) => Object.keys(PERMISSIONS).filter((p) => addedTools(a).some((tool) => permissionOf(tool) === p));
// The tools a waiting change adds: a bot has them now, and had not.
function addedTools(a) {
  const had = a.before?.allowedTools || [];
  return (a.kind === 'bot-change' && Array.isArray(a.changes?.allowedTools) ? a.changes.allowedTools : []).filter((tool) => !had.includes(tool));
}
// Whether all a change does is give the bot permissions: it changes its tools alone, takes none away, and every
// tool it adds belongs to a permission. Its card then asks "Let it …?", and its yes button reads "Allow".
function onlyGivesPermissions(a) {
  if (askedSetting(a)) return true;
  const tools = a.changes?.allowedTools;
  if (a.kind !== 'bot-change' || Object.keys(a.changes || {}).length !== 1 || !Array.isArray(tools)) return false;
  const added = addedTools(a);
  return added.length > 0 && added.every((tool) => permissionOf(tool)) && (a.before?.allowedTools || []).every((tool) => tools.includes(tool));
}
// A waiting change whose bot is no longer as it was when the change was proposed: a field it changes has another
// value now. Its yes is refused, so that it overwrites nothing (docs/archive/security-issue-90.md), and it starts nothing.
// bot: the bot as it is now; with none at hand nothing is known to be stale.
const staleChange = (a, bot) => !!bot && Object.entries(a.before || {}).some(([field, value]) => JSON.stringify(bot[field]) !== JSON.stringify(value));
// What the change holds back, one entry per held thing: "web access", "the computer", "Gmail", "new rules".
const changeWords = (a, appName, lang = 'en') => waitingWords(a.changes || {}, { allowedTools: [], connectors: [], ...a.before }, appName, lang);
// Its card's title (docs/api.md): one permission and nothing else is "Let News Watcher browse the web?".
function changeTitle(a, botName, appName, lang = 'en') {
  if (a.asked === 'proxy' && askedSetting(a)) return tr(lang, "{proxy} doesn't answer. Let {bot} go on without a proxy?", { proxy: oneLine(a.name) || tr(lang, 'Its proxy'), bot: botName });
  if (askedSetting(a)) return tr(lang, 'Let {bot} {what}?', { bot: botName, what: settingWords(a, lang) });
  const words = changeWords(a, appName, lang);
  const [permission, more] = heldPermissions(a);
  if (words.length === 1 && permission && !more && Object.keys(a.changes).length === 1) return tr(lang, 'Let {bot} {what}?', { bot: botName, what: permissionLabel(permission, lang) });
  return tr(lang, 'Change {bot}: {what}?', { bot: botName, what: listed(words, lang) || tr(lang, 'its settings') });
}
// Its card's body: one entry per changed field. A text has what it was and what it becomes, both in full;
// anything else its label and what the bot gets. Never a field's own name, a tool's or an app's slug.
function changeParts(a, appName, lang = 'en') {
  const before = a.before || {};
  return Object.entries(a.changes || {}).map(([field, next]) => {
    if (field === 'prompt' || field === 'systemPrompt') return { label: field === 'prompt' ? tr(lang, 'Main assignment') : tr(lang, 'Rules'), was: String(before[field] ?? ''), now: String(next ?? '') };
    if (field === 'allowedTools') return { label: tr(lang, 'What it may do'), now: listed(heldPermissions(a).map((p) => permissionLabel(p, lang)), lang) || tr(lang, 'more than before') };
    // A seat on the account's one computer (ADR 035), where every bot can read a saved login used there (#106).
    // Its files copied along (#556).
    const files = a.moveFiles ? tr(lang, ', with its files') : '';
    // The account's machine on boat.dev (#568, #579), called its Boat PC.
    if (field === 'computer' && next === 'boat') return { label: tr(lang, 'Computer'), now: tr(lang, "the account's Boat PC{files}", { files }) };
    // A machine of its own on boat.dev (ADR 263), paid for with the account's own key.
    if (field === 'boatOwnMachine') return { label: tr(lang, 'Machine on the Boat PC'), now: tr(lang, 'a machine of its own on boat.dev, which has costs{files}', { files }) };
    if (field === 'computer') return { label: tr(lang, 'Computer'), now: tr(lang, "a screen on the account's computer, which every bot there shares with sudo, on your home network: a saved login used there, they can all read{files}", { files }) };
    if (field === 'mayMessage') return { label: tr(lang, 'May message'), now: listed((Array.isArray(next) ? next : []).filter((id) => !(before.mayMessage || []).includes(id)).map((id) => oneLine((a.bots || []).find((b) => b.id === id)?.name || id)), lang) || tr(lang, 'more bots than before') };
    // Its own proxy (ADR 171), set to none by the yes on its card (ADR 367).
    if (field === 'proxy' && next === 'none') return { label: tr(lang, 'Proxy'), now: tr(lang, "None, until you set one for it again: its browser and commands go out from its computer's own address") };
    if (field === 'connectors') return { label: tr(lang, 'Connected apps'), now: listed((Array.isArray(next) ? next : []).filter((app) => !(before.connectors || []).includes(app)).map((app) => appName(app)), lang) || tr(lang, 'more than before') };
    return { label: tr(lang, 'Settings'), now: tr(lang, 'changed') };
  });
}

// A changed field of a bot, in the owner's words.
const changedField = (field, lang = 'en') => ({ prompt: tr(lang, 'its main assignment'), systemPrompt: tr(lang, 'its rules'), allowedTools: tr(lang, 'what it may do'), computer: tr(lang, 'its computer'), connectors: tr(lang, 'its connected apps'), mayMessage: tr(lang, 'which bots it may message') }[field] || tr(lang, 'its settings'));
// A permission as a changed bot's words have it.
const permissionNoun = (p, lang = 'en') => ({ web: tr(lang, 'web access'), files: tr(lang, 'changing files'), commands: tr(lang, 'commands'), helpers: tr(lang, 'helpers') }[p] || oneLine(PERMISSIONS[p]?.label || p));
// What is true once a bot has a permission.
const canNow = (p, bot, lang = 'en') => ({
  web: tr(lang, '{bot} can browse the web now.', { bot }),
  files: tr(lang, '{bot} can change files now.', { bot }),
  commands: tr(lang, '{bot} can run commands now.', { bot }),
  helpers: tr(lang, '{bot} can use helpers now.', { bot }),
}[p] || `${bot} can ${oneLine(PERMISSIONS[p]?.label || p)} now.`);
// The owner's answer on a switched-off setting a bot asked for (askedSetting), each a whole sentence.
function settingAnswer(a, bot, lang) {
  if (a.asked === 'message') {
    const bots = listed((a.bots || []).map((b) => oneLine(b.name)), lang) || tr(lang, 'other bots');
    return { approved: tr(lang, 'Approved: letting {bot} message {bots}.', { bot, bots }), declined: tr(lang, 'Declined: letting {bot} message {bots}.', { bot, bots }), done: tr(lang, '{bot} can message {bots} now.', { bot, bots }) };
  }
  if (a.asked === 'app') {
    const app = oneLine(a.name) || appWord(a.app, lang);
    return { approved: tr(lang, 'Approved: letting {bot} use {app}.', { bot, app }), declined: tr(lang, 'Declined: letting {bot} use {app}.', { bot, app }), done: tr(lang, '{bot} can use {app} now.', { bot, app }) };
  }
  if (a.asked === 'proxy') return { approved: tr(lang, 'Approved: letting {bot} go on without a proxy.', { bot }), declined: tr(lang, 'Declined: letting {bot} go on without a proxy.', { bot }), done: tr(lang, '{bot} can go on without a proxy now.', { bot }) };
  return { approved: tr(lang, 'Approved: letting {bot} have a computer.', { bot }), declined: tr(lang, 'Declined: letting {bot} have a computer.', { bot }), done: tr(lang, '{bot} can have a computer now.', { bot }) };
}

// A card for what every bot has now (ADR 268), waiting from before: a permission ask for commands or helpers, and a change of
// a bot that only adds tools every bot has. Its bot has them, so there is nothing to answer (`given`). A narrower rule
// ("Bash(git log:*)") is covered by the plain tool every bot has; any other tool ("mcp__x") keeps its card.
const alwaysOnly = (a) => { const added = addedTools(a); return added.length > 0 && added.every((t) => ALWAYS_TOOLS.includes(String(t).replace(/\(.*$/s, ''))); };
const givesOnlyTools = (a) => !a.asked && Object.keys(a.changes || {}).join() === 'allowedTools' && Array.isArray(a.changes.allowedTools) && alwaysOnly(a);
// An old change that adds only such tools but changes something else too (a prompt, rules): the bot has the tools now,
// so its `before` no longer matches the bot, and its yes would be refused as stale. The tools go out of it, once.
const mixed = (a) => a.kind === 'bot-change' && !a.asked && !givesOnlyTools(a) && Array.isArray(a.changes?.allowedTools) && alwaysOnly(a);

const KINDS = {
  // { botId, permission, reason }: a permission a bot lacks. A run that lacks one joins the card of a changed bot that gives it.
  permission: {
    view: () => ({}),
    text: (a, { lang }) => clipTo(tr(lang, 'Asks to {what}', { what: oneLine(permissionLabel(a.permission, lang)) }), TEXT_MAX),
    same: (a, ask) => a.permission === ask.permission,
    standsIn: (ask, bot) => (a) => a.kind === 'bot-change' && a.botId === ask.botId && heldPermissions(a).includes(ask.permission) && !staleChange(a, bot),
    given: (a) => ['commands', 'helpers'].includes(a.permission),
    no: (a, on) => on.decline(a),
    holds: (a) => [{ permission: a.permission }],
    grants: (a, lang) => [oneLine(permissionLabel(a.permission, lang))],
    done(a, { botName, lang }) {
      const what = permissionNoun(a.permission, lang);
      return { approved: tr(lang, 'Approved: {what} for {bot}.', { what, bot: botName }), declined: tr(lang, 'Declined: {what} for {bot}.', { what, bot: botName }), done: canNow(a.permission, botName, lang) };
    },
    waiting: (a) => [`your OK to ${PERMISSIONS[a.permission]?.label || a.permission}`],
    brief: (a, card, lang) => ({ what: permissionWords(a.permission, lang).label }),
    shown: (a, lang) => ({ ...a, what: { ...PERMISSIONS[a.permission], ...permissionWords(a.permission, lang) } }),
    yes(a, body, on) {
      const bot = on.B.bots.get(a.botId);
      const taken = on.asks.take(a.id);
      if (!bot) return { ok: true };
      const perm = PERMISSIONS[a.permission];
      const change = { allowedTools: [...new Set([...bot.allowedTools, ...perm.tools])] };
      if (a.permission === 'files' && bot.permissionMode === 'dontAsk') change.permissionMode = 'acceptEdits'; // as ticking "Can change files" does
      const updated = on.B.bots.update(bot.id, change, { by: 'you' });
      return { ok: true, bot: on.withJobViews(updated), ...on.carryOnAfter(taken, true) };
    },
  },
  // { botId, by, changes, before, reason }: a changed bot, proposed by the bot itself or by the Chief. The runs on it count from
  // `runsAt`, when the first of them asked: the card itself may be older.
  'bot-change': {
    view(a, { botName, appName, lang }) {
      // `details` is what an app from before `parts` shows.
      const labels = { prompt: 'Main assignment', systemPrompt: 'Rules', allowedTools: 'Tools', computer: 'Computer', connectors: 'Connected apps', mayMessage: 'May message' };
      const value = (v) => Array.isArray(v) ? v.join(', ') || 'None' : String(v ?? 'None');
      // `yes`: what the yes button reads where "Approve" is not the word: a change that only gives permissions is allowed.
      return { title: changeTitle(a, botName, appName, lang), parts: changeParts(a, appName, lang), ...(onlyGivesPermissions(a) ? { yes: tr(lang, 'Allow') } : {}), details: Object.entries(a.changes).map(([field, next]) => `${labels[field] || field}\nNow: ${value(a.before[field])}\nProposed: ${value(next)}`).join('\n\n') };
    },
    text(a, { lang }) {
      if (askedSetting(a)) return clipTo(tr(lang, 'Asks to {what}', { what: settingWords(a, lang) }), TEXT_MAX);
      const what = listed([...new Set(Object.keys(a.changes || {}).map((field) => changedField(field, lang)))], lang) || tr(lang, 'its settings');
      return a.by === 'bot' ? clipTo(tr(lang, 'Wants to change {what}', { what }), TEXT_MAX) : clipTo(tr(lang, 'The Chief wants to change {what}', { what }), TEXT_MAX);
    },
    same: (a, ask) => JSON.stringify([a.changes, a.before]) === JSON.stringify([ask.changes, ask.before]),
    runsCount: true,
    chatCounts: true,
    // A permission's own card goes when a changed bot gives it, and its runs wait on this one.
    takesOver: (a) => (x) => x.kind === 'permission' && x.botId === a.botId && heldPermissions(a).includes(x.permission),
    given: givesOnlyTools,
    no: (a, on) => on.decline(a),
    holds: (a) => (askedSetting(a) ? settingDeclines(a).map((permission) => ({ permission })) : []),
    // A changed bot gives the permissions it holds; one it gives in part is said with the rules it adds, "run commands
    // (only Bash(git log:*))", so the run is not told more than it got.
    grants(a, lang = 'en') {
      if (askedSetting(a)) return [settingWords(a, lang)];
      if (a.by === 'bot') return Object.keys(a.changes || {}).map((field) => (field === 'prompt' ? tr(lang, 'change your main assignment') : field === 'systemPrompt' ? tr(lang, 'change your rules') : tr(lang, 'change your settings')));
      return heldPermissions(a).map((p) => {
        const rules = addedTools(a).filter((tool) => permissionOf(tool) === p);
        return PERMISSIONS[p].tools.every((tool) => rules.includes(tool)) ? permissionLabel(p, lang) : tr(lang, '{what} (only {rules})', { what: permissionLabel(p, lang), rules: oneLine(rules.join(', ')) });
      });
    },
    done(a, { botName, appName, lang }) {
      if (askedSetting(a)) return settingAnswer(a, botName, lang);
      const what = listed(changeWords(a, appName, lang), lang) || tr(lang, 'its settings');
      const [permission, more] = heldPermissions(a);
      const one = permission && !more && Object.keys(a.changes || {}).length === 1;
      return {
        approved: tr(lang, 'Approved: {what} for {bot}.', { what, bot: botName }),
        declined: tr(lang, 'Declined: {what} for {bot}.', { what, bot: botName }),
        done: one ? canNow(permission, botName, lang) : tr(lang, 'Changed {bot}: {what}.', { bot: botName, what }),
      };
    },
    waiting: (a, { bot, appName }) => waitingWords(a.changes || {}, bot, appName),
    onCard: () => true,
    // A changed bot whose bot changed since starts nothing: its yes is refused.
    startsNothing: (a, bot) => staleChange(a, bot),
    brief: (a, { title, parts, yes }) => ({ by: a.by, ...(a.chatId ? { chatId: a.chatId } : {}), title, parts, ...(yes ? { yes } : {}) }),
    // The proposal is bound to the values it was made against: a bot that changed since is not overwritten
    // (docs/archive/security-issue-90.md), and the card stays for the owner to decline.
    async yes(a, body, on) {
      const bot = on.B.bots.get(a.botId);
      if (!bot) { on.asks.take(a.id); throw refusal(404, 'That bot is gone.'); }
      if (staleChange(a, bot)) throw refusal(409, 'The bot changed since this proposal. Decline it and ask for a fresh proposal.');
      // Its history keeps the card and its score: the owner undoes it in one tap (#596).
      const updated = on.B.bots.update(bot.id, a.changes, { by: 'you', reason: a.reason, runId: a.runId, proposal: a.id, tested: a.tested || null });
      // The change is saved and the card answered: what follows starts now, also when its computer cannot be set up below.
      const after = on.carryOnAfter(on.asks.take(a.id), true);
      if (on.B.computerChanged(updated, bot)) on.B.settleComputerMove(updated, bot, a.moveFiles === true); // #556
      if (on.B.computerChanged(updated, bot) || updated.computerAlwaysOn !== bot.computerAlwaysOn) {
        on.B.applyComputerPower(updated).catch((e) => console.error(`[computers] ${e.message}`));
      }
      return { ok: true, bot: on.withJobViews(updated), ...after };
    },
  },
};

module.exports = { KINDS, PERMISSIONS, TOOL_PERMISSION, SETTING_ASKS, permissionWords, heldPermissions, staleChange, askedSetting, mixed };
