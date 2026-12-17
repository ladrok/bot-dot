// What a bot (or the Chief) asks the owner for and can't give itself: a permission it lacks ("let me
// browse the web"), a skill to install from a link, or a tool to install on the botdot server for one bot
// (tools.js). Each waits in Needs you until the owner says yes or no there; nothing changes before that.
// Kept in the data folder, so a restart doesn't lose one.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const feed = require('./events');
const { linkParts } = require('./tools-link');
const { waitingWords, ALWAYS_TOOLS } = require('./bot-changes');
const { tr, upper, info: languageInfo, clean: cleanLanguage } = require('./i18n');
const cronWords = require('./cron-words');
const { isCustomApp } = require('./custom-app');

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
const DECLINE_DAYS = 7; // after a no, nobody asks for the same permission for that bot again for a week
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
// A connected app a bot or the Chief needs and that is not connected (kind 'connect-app', ADR 168): only the owner
// signs in, on its card. A Not now holds a new card for that bot and app for a day, not a week: the app is the
// owner's, and the work that needs it comes back sooner than a permission does.
const CONNECT_HOLD_HOURS = 24;
// One app however it is spelt: Composio's slug can keep a _ or a - ("github_mcp") that an older card or Not now dropped.
const appKey = (app) => String(app || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
const CONNECT_MODES = ['connect', 'reconnect', 'setup', 'another', 'server']; // another: one more account of a connected app (ADR 174)

// A switch of a saved login that a bot can ask the owner to turn on (kind 'vault-switch'), by its field on the
// login (lib/vault.js, lib/bitwarden.js). name: what the Vault's form calls it. title and grant: the card's question
// and what a yes gives, in the owner's words; warning: what the card warns of.
const VAULT_SWITCHES = {
  insecureTls: {
    name: 'Accept self-signed certificate',
    title: (bot, login, lang = 'en') => tr(lang, 'Let {bot} accept a self-signed certificate for “{login}”?', { bot, login }),
    grant: (login) => `use “${login}” with a self-signed certificate`,
  },
  inComputer: {
    name: 'Usable in its computer',
    title: (bot, login, lang = 'en') => tr(lang, 'Let {bot} use “{login}” in its computer?', { bot, login }),
    grant: (login) => `use “${login}” in your computer with run_with_login`,
    // Every bot works on the account's computer with sudo (ADR 035): what one is given there, all can read.
    warning: (bot, lang = 'en') => tr(lang, "{bot} and every other bot on the account's computer will be able to read this secret: they all work there with sudo. Only for a secret that guards something on that computer.", { bot }),
  },
};
// A switch's name as a card draws it.
const switchName = (key, lang = 'en') => ({ insecureTls: tr(lang, 'Accept self-signed certificate'), inComputer: tr(lang, 'Usable in its computer') }[key] || VAULT_SWITCHES[key]?.name);
// A secret a bot asks to save in the Vault (kind 'vault-save', ADR 153) is one card per bot and entry name, any case.
const saveKey = (a) => String(a.name || '').trim().toLowerCase();
// Where a Vault entry a bot asked to remove goes on the owner's yes (kind 'vault-remove', #132): never gone for good.
// A secret of the Vault kept in a file (kind 'vault-file', #253): what its card warns of, by where the file is.
const fileWarning = (bot, target, lang = 'en') => (target === 'computer'
  ? tr(lang, "The secret stays on disk in this file. {bot} and every other bot on the account's computer can read it: they all work there with sudo. No bot ever sees it in its chat.", { bot })
  : tr(lang, 'The secret stays on disk in this file on {target}: anyone who can read files there can read it. No bot ever sees it in its chat.', { target }));
const fileNames = (a, lang = 'en') => listed((a.entries || []).map((e) => `“${oneLine(e.name, 60)}”`), lang);
const fileWhere = (a, lang = 'en') => (lang === 'en' || a.target !== 'computer' ? require('./secret-files').whereOf(a) : `${tr(lang, "the account's computer")}:${a.path}`);
// One of a bot's own rules the owner may lift for it (kind 'override', #253): the card's two yes buttons.
const OVERRIDE_ONCE = 'Allow once';
const OVERRIDE_ALWAYS = 'Allow always for this bot'; // as a card draws them: overrideOnce(lang), overrideAlways(lang)
const overrideKey = (a) => `${a.rule}\n${a.action}`;
// What the Chief changes after it read the web that the owner may let through for good, by type (#280): a yes with
// "Always allow" on such a card lets every later request of that type through after the web too, until the owner
// asks the Chief to take it back (remove_after_web_grant). Never a removal, a bot's task, a bot, a job, a skill, a
// key, the checkup or anything that reaches out: a Board change whose body names an
// address or a saved login (an http read sends a request out) is no such type, and waits on its card as before.
// A reminder is none either: it needs no card at all (ADR 249).
const AFTER_WEB_TYPES = {
  board: { label: 'changes to your Board', does: 'arrange and change tiles on your Board', routes: [['PUT', /^dashboard\/layout$/], ['POST', /^dashboard\/tiles$/], ['PUT', /^dashboard\/tiles\/[^/]+(\/value)?$/]], checkBody: true },
  'quiet-hours': { label: 'changes to your quiet hours', does: 'change your quiet hours', routes: [['PUT', /^settings\/quiet-hours$/]] },
  'writing-first': { label: 'changes to when the Chief writes first', does: 'change how often it writes first', routes: [['PUT', /^settings\/writing-first$/]] },
};
// Whether a request's body reaches out: an address or a saved login anywhere in it.
const reachesOut = (v, depth = 0) => {
  if (typeof v === 'string') return /\b[a-z][a-z0-9+.-]*:\/\//i.test(v);
  if (!v || typeof v !== 'object' || depth > 50) return depth > 50;
  return Object.entries(v).some(([k, x]) => (!Array.isArray(v) && /^(url|login|logins)$/i.test(k)) || reachesOut(x, depth + 1));
};
// The type of a request of the Chief's, by its method, path and body, or null when it is none that may be always allowed.
function afterWebType(method, path, body) {
  const found = Object.entries(AFTER_WEB_TYPES).find(([, t]) => t.routes.some(([m, re]) => m === method && re.test(path)));
  if (!found || (found[1].checkBody && reachesOut(body))) return null;
  return found[0];
}
const afterWebAlways = (type, lang = 'en') => tr(lang, 'Always allow {what}', { what: afterWebWords(type, lang).label });
// Such a type as a card draws it.
const afterWebWords = (type, lang) => ({
  board: { label: tr(lang, 'changes to your Board'), does: tr(lang, 'arrange and change tiles on your Board') },
  'quiet-hours': { label: tr(lang, 'changes to your quiet hours'), does: tr(lang, 'change your quiet hours') },
  'writing-first': { label: tr(lang, 'changes to when the Chief writes first'), does: tr(lang, 'change how often it writes first') },
}[type]);
// What follows the owner's yes (ADR 009): the runs that wait for an ask carry on for this long after it was
// made (a week, ADR 180: an owner away for a few days still finds the work going on), and an ask keeps this many of them.
const CARRY_HOURS = 7 * 24;
const RUNS_MAX = 20;
const stillWaits = (ask, now = Date.now()) => now - Date.parse(ask.at) < CARRY_HOURS * 3600e3;

// describe(ask, list): what the feed says about each ask (the phone notifies with it), given by the server that knows
// the bots; list: every ask that waits, for the card it shares with others (batchesOf). shown(), answered(at): a new
// card, and the owner's answer on one made at `at`, counted for the usage summary (lib/activity.js, ADR 105).
function create(dataDir, { describe = (a) => a, shown = () => {}, answered = () => {} } = {}) {
  const file = path.join(dataDir, 'asks.json');
  // A card for what every bot has now (ADR 268), waiting from before: a permission ask for commands or helpers, and a
  // change of a bot that only adds tools every bot has. Its bot has them, so there is nothing to answer, and the
  // list never shows it. Its yes is as good as given: settleGiven() carries on what waited for it, once. A narrower
  // rule ("Bash(git log:*)") is covered by the plain tool every bot has; any other tool ("mcp__x") keeps its card.
  const alwaysOnly = (a) => { const added = addedTools(a); return added.length > 0 && added.every((t) => ALWAYS_TOOLS.includes(String(t).replace(/\(.*$/s, ''))); };
  const given = (a) => (a.kind === 'permission' && ['commands', 'helpers'].includes(a.permission))
    || (a.kind === 'bot-change' && !a.asked && Object.keys(a.changes || {}).join() === 'allowedTools' && Array.isArray(a.changes.allowedTools) && alwaysOnly(a));
  // An old change that adds only such tools but changes something else too (a prompt, rules): the bot has the tools now,
  // so its `before` no longer matches the bot, and its yes would be refused as stale. The tools go out of it, once.
  const mixed = (a) => a.kind === 'bot-change' && !a.asked && !given(a) && Array.isArray(a.changes?.allowedTools) && alwaysOnly(a);
  const stored = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; } };
  const load = () => stored().filter((a) => !given(a));
  const save = (list) => { fs.writeFileSync(`${file}.tmp`, JSON.stringify(list, null, 2)); fs.renameSync(`${file}.tmp`, file); };
  const changed = () => { const list = load(); feed.emit('asks', { waiting: list.length, list: list.map((a) => describe(a, list)) }); };
  // Permissions the owner said no to: { botId, permission, at }.
  const declinedFile = path.join(dataDir, 'asks-declined.json');
  const declines = () => { try { return JSON.parse(fs.readFileSync(declinedFile, 'utf8')); } catch { return []; } };
  const fresh = (d) => Date.now() - Date.parse(d.at) < DECLINE_DAYS * 864e5;
  const declinedRecently = (botId, permission) => declines().some((d) => d.botId === botId && d.permission === permission && fresh(d));
  // When the owner said no to this tool for this bot within the week (an ISO time), or null.
  const toolDeclined = (botId, name) => declines().find((d) => d.botId === botId && d.tool === name && fresh(d))?.at || null;
  // Whether the owner said no to turning on this switch of this login for this bot within the week.
  const switchDeclined = (botId, loginId, field) => declines().some((d) => d.botId === botId && d.vaultSwitch === `${loginId}:${field}` && fresh(d));
  // Whether the owner said no to removing this Vault entry for this bot within the week.
  const removeDeclined = (botId, itemId) => declines().some((d) => d.botId === botId && d.vaultRemove === itemId && fresh(d));
  // Whether the owner said no to saving an entry of this name for this bot within the week (save_to_vault, ADR 153).
  const saveDeclined = (botId, name) => declines().some((d) => d.botId === botId && d.vaultSave === saveKey({ name }) && fresh(d));
  // Whether the owner said no to keeping these secrets in this file for this bot within the week (#253).
  const fileDeclined = (botId, place) => declines().some((d) => d.botId === botId && d.vaultFile === place && fresh(d));
  // Whether the owner said Not now to connecting this app for this bot (null: the Chief) within the day (ADR 168).
  const connectDeclined = (botId, app) => declines().some((d) => d.botId === botId && appKey(d.connectApp) === appKey(app) && Date.now() - Date.parse(d.at) < CONNECT_HOLD_HOURS * 3600e3);
  // Whether the owner said no to lifting this rule for this action of this bot within the week (#253).
  const overrideDeclined = (botId, rule, action) => declines().some((d) => d.botId === botId && d.override === overrideKey({ rule, action }) && fresh(d));
  // A login request is a pop-up, not an ask (lib/login-requests.js), but its no is kept here as well (#611): the owner
  // said no to a login for this site for this bot, and its runs don't open the pop-up again within the week, unless
  // the owner wrote to the bot since (ownerWrote) and the bot asks again on purpose. The no, or null.
  const loginDeclined = (botId, site) => declines().find((d) => d.botId === botId && d.vaultLogin === site && fresh(d)) || null;
  const writeDeclines = (list) => fs.writeFileSync(declinedFile, JSON.stringify(list, null, 2));
  function declineLogin(botId, site) {
    writeDeclines([...declines().filter((d) => fresh(d) && !(d.botId === botId && d.vaultLogin === site)), { botId, vaultLogin: site, at: new Date().toISOString() }]);
  }
  // The owner wrote to the bot: a no to a login it holds may be asked about again, once the bot means to.
  function ownerWrote(botId) {
    const all = declines();
    if (!all.some((d) => d.botId === botId && d.vaultLogin && !d.ownerWrote)) return;
    writeDeclines(all.map((d) => (d.botId === botId && d.vaultLogin ? { ...d, ownerWrote: true } : d)));
  }
  // A login the owner saved for these sites: every bot's no to a login there is gone.
  function forgetLoginDeclines(sites) {
    const all = declines();
    const kept = all.filter((d) => !(d.vaultLogin && sites.includes(d.vaultLogin)));
    if (kept.length !== all.length) writeDeclines(kept);
  }

  // kind 'permission': { botId, permission, reason }. kind 'skill': { botId|null (the Chief), forBots, url, skill: { name, description, files }, reason }.
  // A skill the bot wrote itself after its run read content from others (ADR 015) is a 'skill' ask too, with no
  // link: { botId, forBots: [botId], url: '', written: { name, description, instructions, reason, runId }, skill, reason }.
  // One card per bot and name: written again while it waits, the card holds the newer text. It keeps no `runs`:
  // the run that wrote it went on, and the yes saves the skill and starts nothing. The card gets the text to read
  // (server.js, `skill.instructions`); the feed's short entry does not.
  // kind 'tool': { botId, tool: { name, version, summary, source, platform, size, list }, reason, askedBy, chatId }: one card per bot and tool.
  // A tool from a link has no list: its source is { type: 'link', url, sha256, command, from: 'owner' | 'chief' }.
  // kind 'chief-action': { botId: null, chatId, method, path, body, title, startedBy }: a request of the Chief's tools
  // that waits for the owner because its chat had read the web (server.js holdAfterWeb). One card per chat and
  // request: sent again while it waits, it is the same card. Its yes does the request as it was sent.
  // kind 'connector-action': { botId, runId, app, action, arguments, fingerprint }: a write in a connected app that
  // the run `runId` waits for, inside the run (lib/connector-approvals.js, ADR 010). `stoppedAt`: since when that
  // run no longer waits; without it the ask is held. It keeps no `runs`: its yes starts the bot by itself. The Chief's
  // (ADR 047) has `botId: null`, `chief: true`, the chat it was asked in (`chatId`) and its turn as `runId`: a late
  // yes on it gives the Chief a turn in that chat.
  // kind 'vault-switch': { botId, loginId, loginName, site, vaultSwitch: 'insecureTls' | 'inComputer', reason }: a switch of
  // a login shared with the bot, which the bot asks the owner to turn on (VAULT_SWITCHES). One card per bot, login and switch.
  // kind 'vault-file' (#253): { botId, place, entries: [{ id, name }], target: 'computer' | 'user@host', sshKey, path,
  // mode, owner, reason }: secrets of the Vault the bot asks to keep in a file (place_secret_file, lib/secret-files.js).
  // One card per place.
  // kind 'override' (#253): { botId, rule, action, reason }: one of the bot's own rules it asks the owner to lift for
  // one action (ask_override). Its yes is once (the run that carries on) or always (the bot's `overrides`). One card per
  // bot, rule and action.
  // kind 'room-tool' (ADR 067): { botId, runId, room: { id, name }, tool, input, call }: one tool call of a run its
  // owner's mention in a shared room started, which waits inside the run (lib/room-runs.js). One card per call.
  // kind 'room-post' (ADR 067): { botId, runId?, room: { id, name }, text, from: 'mention' | 'tool' }: what would go to
  // a shared room; a yes puts it in the outbox the front door collects. Neither keeps `runs`: no yes starts a run.
  // kind 'vault-save' (ADR 153): { botId, name, site, username, type, itemId?, from: 'file' | 'generate', path?, secret,
  // reason }: a secret the bot asks to save in the Vault as a login shared with it, read from a file on its computer or
  // made by botdot. secret: the value, encrypted with the Vault's key (lib/vault.js), never in what the apps are
  // sent (lib/routes/asks.js); the owner reads it on the card with Show. itemId: the login of that name it replaces.
  // One card per bot and name: asked again, it holds what was asked last.
  // kind 'connect-app' (ADR 168): { botId|null (the Chief), chatId?, app, name, mode: 'connect' | 'reconnect' | 'setup',
  // key?, reason, connectionId?, expiresAt?, error? }: an app a bot's run or the Chief needs that has no working
  // connection. Its Connect opens the app's sign-in page (POST /api/asks/:id/connect), and the card keeps the
  // connection that page makes and until when (never the page's address, which expires); once it is ACTIVE the bot
  // gets the app and its runs carry on (lib/connect-asks.js). 'setup': nothing to sign in to yet, the Composio key
  // (`key: true`) or the app's own setup in Composio (`error`, Composio's words): its button opens Connectors.
  // One card per bot (or the Chief) and app: asked again while it waits, a run joins it.
  // kind 'vault-remove': { botId, itemId, loginName, site, reason }: an entry of the bot's Vault list, shared with it or
  // not, that the bot asks the owner to move to Bitwarden's Trash (#132). One card per bot and entry. The Chief asks for
  // it too (#183): botId null, and chatId, the Chief chat it asked in.
  // runId: the bot's run that asks (a permission or a skill). The ask keeps it in `runs`, [{ id, at }], oldest
  // first: the runs that wait for the owner's answer and may carry on after a yes (ADR 009). An entry can have
  // `allowed` and `declined`: what the owner already answered of that run's other asks (answered()).
  // A changed bot that waits and would give this bot this permission. bot: the bot as it is now. A change whose
  // yes would be refused, because its bot changed since (staleChange), gives nothing: the permission gets its own card.
  const holds = (botId, permission, bot) => (a) => a.kind === 'bot-change' && a.botId === botId && heldPermissions(a).includes(permission) && !staleChange(a, bot);
  // Such a card waits: a run that lacks the permission joins it, also in the week after a no to the permission.
  const changeHolds = (botId, permission, bot = null) => load().some(holds(botId, permission, bot));

  // One card per grant: while a changed bot that holds a permission waits, a run that asks for that permission
  // joins that card, and a changed bot takes over the permission's own card as it is made (heldPermissions).
  // The runs on a changed bot count from `runsAt`, when the first of them asked: the card itself may be older.
  // chatId: the Chief chat a changed bot or a skill was asked for in (ADR 009). Asked for again there, the card
  // counts from that moment (`chatAt`).
  // bot: the ask's bot as it is now, where the caller has it (a permission).
  function add(ask, { runId = null, bot = null } = {}) {
    const list = load();
    const at = new Date().toISOString();
    const joins = (a, runs, since) => {
      const fresh = runs.filter((r) => !(a.runs || []).some((x) => x.id === r.id));
      if (!fresh.length) return false;
      a.runs = [...(a.runs || []), ...fresh].sort((x, y) => String(x.at).localeCompare(String(y.at))).slice(-RUNS_MAX);
      if (a.kind === 'bot-change') a.runsAt = [a.runsAt, since].filter(Boolean).sort()[0];
      return true;
    };
    const holder = ask.kind === 'permission' ? list.find(holds(ask.botId, ask.permission, bot)) : null;
    if (holder) {
      if (runId && joins(holder, [{ id: runId, at }], at)) { save(list); changed(); }
      return holder;
    }
    const same = list.find((a) => a.kind === ask.kind && a.botId === ask.botId && (ask.kind === 'permission' ? a.permission === ask.permission : ask.kind === 'tool' ? a.tool.name === ask.tool.name : ask.kind === 'bot-change' ? JSON.stringify([a.changes, a.before]) === JSON.stringify([ask.changes, ask.before]) : ask.kind === 'connector-action' ? a.runId === ask.runId && a.app === ask.app && a.action === ask.action && a.fingerprint === ask.fingerprint : ask.kind === 'chief-action' ? a.chatId === ask.chatId && a.method === ask.method && a.path === ask.path && (a.query || '') === (ask.query || '') && JSON.stringify(a.body) === JSON.stringify(ask.body) : ask.kind === 'vault-switch' ? a.loginId === ask.loginId && a.vaultSwitch === ask.vaultSwitch : ask.kind === 'vault-remove' ? a.itemId === ask.itemId : ask.kind === 'vault-save' ? saveKey(a) === saveKey(ask) : ask.kind === 'vault-file' ? a.place === ask.place : ask.kind === 'override' ? overrideKey(a) === overrideKey(ask) : ask.kind === 'room-tool' ? a.call === ask.call : ask.kind === 'room-post' ? a.runId === ask.runId && a.room?.id === ask.room?.id && a.text === ask.text : ask.kind === 'computer-step' ? a.runId === ask.runId && a.step === ask.step : ask.kind === 'connect-app' ? appKey(a.app) === appKey(ask.app) : ask.kind === 'update' ? true : a.url === ask.url && (a.written?.name || '') === (ask.written?.name || '')));
    // A changed bot that gives a permission a card already asks for: that card goes, and its runs wait here.
    const takesOver = (a) => {
      const taken = a.kind === 'bot-change' ? list.filter((x) => x.kind === 'permission' && x.botId === a.botId && heldPermissions(a).includes(x.permission)) : [];
      for (const x of taken) { joins(a, x.runs || [], x.at); list.splice(list.indexOf(x), 1); }
      return taken.length > 0;
    };
    if (same) {
      // Asked already: one card is enough. A run that asks for it now waits for it too, and the card may say so.
      let news = !!runId && joins(same, [{ id: runId, at }], at);
      if (ask.chatId && ['bot-change', 'skill', 'connect-app'].includes(ask.kind)) { Object.assign(same, { chatId: ask.chatId, chatAt: at }); news = true; }
      // A missing app asked again in another state (its key added, its connection expired since): the card says what is true now.
      // Asked under Composio's own spelling of its slug: the card keeps that one, which its Connect needs.
      if (ask.kind === 'connect-app' && ask.app !== same.app) { Object.assign(same, { app: ask.app, name: ask.name }); news = true; }
      if (ask.kind === 'connect-app' && (ask.mode !== same.mode || !!ask.key !== !!same.key || (ask.error || null) !== (same.error || null) || (ask.replaces || null) !== (same.replaces || null))) { Object.assign(same, { mode: ask.mode, key: ask.key, error: ask.error, replaces: ask.replaces }); news = true; }
      if (takesOver(same)) news = true;
      if (ask.written) { Object.assign(same, { written: ask.written, skill: ask.skill, reason: String(ask.reason || '').trim().slice(0, 300) }); news = true; }
      // A secret a bot asks to save again (save_to_vault): the card shows, and a yes saves, what it asked last.
      if (ask.kind === 'vault-save') { Object.assign(same, { ...ask, reason: String(ask.reason || '').trim().slice(0, 300) }); news = true; }
      if (news) { save(list); changed(); }
      return same;
    }
    const a = { id: crypto.randomUUID().slice(0, 8), ...ask, reason: String(ask.reason || '').trim().slice(0, 300), at, ...(runId ? { runs: [{ id: runId, at }] } : {}) };
    takesOver(a);
    save([...list, a]);
    changed();
    shown();
    return a;
  }

  // declined: the owner said no (a permission then isn't asked for again for a while).
  function take(id, { declined = false } = {}) {
    const list = load();
    const a = list.find((x) => x.id === id);
    if (!a) throw new Error('That request was already answered.');
    save(list.filter((x) => x.id !== id));
    answered(a.at);
    if (declined && askedSetting(a)) {
      const mine = settingDeclines(a);
      const kept = declines().filter((d) => fresh(d) && !(d.botId === a.botId && mine.includes(d.permission)));
      fs.writeFileSync(declinedFile, JSON.stringify([...kept, ...mine.map((permission) => ({ botId: a.botId, permission, at: new Date().toISOString() }))], null, 2));
    }
    if (declined && a.kind === 'connect-app') {
      const kept = declines().filter((d) => fresh(d) && !(d.botId === a.botId && d.connectApp === a.app));
      fs.writeFileSync(declinedFile, JSON.stringify([...kept, { botId: a.botId, connectApp: a.app, at: new Date().toISOString() }], null, 2));
    }
    if (declined && ['permission', 'tool', 'vault-switch', 'vault-remove', 'vault-save', 'vault-file', 'override'].includes(a.kind)) {
      const what = a.kind === 'tool' ? { tool: a.tool.name } : a.kind === 'vault-switch' ? { vaultSwitch: `${a.loginId}:${a.vaultSwitch}` } : a.kind === 'vault-remove' ? { vaultRemove: a.itemId } : a.kind === 'vault-save' ? { vaultSave: saveKey(a) } : a.kind === 'vault-file' ? { vaultFile: a.place } : a.kind === 'override' ? { override: overrideKey(a) } : { permission: a.permission };
      const [key, value] = Object.entries(what)[0];
      const kept = declines().filter((d) => fresh(d) && !(d.botId === a.botId && d[key] === value));
      fs.writeFileSync(declinedFile, JSON.stringify([...kept, { botId: a.botId, ...what, at: new Date().toISOString() }], null, 2));
    }
    changed();
    return a;
  }

  // The owner answered `a`, which take() has removed. A run that waited for it may wait for another ask too:
  // that ask keeps this answer for it. Returns the runs that got their last answer with this one, each with
  // everything it was allowed and declined, in the owner's words: [{ id, at, allowed, declined }].
  function answered(a, yes) {
    const what = grantWords(a);
    const list = load();
    const done = [];
    let kept = false;
    for (const r of a.runs || []) {
      const allowed = [...(r.allowed || []), ...(yes ? what : [])];
      const declined = [...(r.declined || []), ...(yes ? [] : what)];
      const elsewhere = list.flatMap((x) => (x.runs || []).filter((e) => e.id === r.id));
      for (const e of elsewhere) { e.allowed = allowed; e.declined = declined; kept = true; }
      if (!elsewhere.length) done.push({ id: r.id, at: r.at, allowed, declined });
    }
    if (kept) save(list);
    return done;
  }

  // The asks that match go, unanswered: nobody said yes or no. Returns them.
  function drop(match) {
    const list = load();
    const gone = list.filter(match);
    if (gone.length) { save(list.filter((a) => !gone.includes(a))); changed(); }
    return gone;
  }
  // The asks that match get these fields, as one change. Returns them as they are now.
  function mark(match, fields) {
    const list = load();
    const marked = list.filter(match);
    if (marked.length) { for (const a of marked) Object.assign(a, fields); save(list); changed(); }
    return marked;
  }
  // Cards of what every bot has (`given`) that wait in the file are answered yes: each is taken out of the file first,
  // so that it is answered once, and then `carryOn(ask, true)` (lib/routes/shared.js carryOnAfter) carries on what
  // waited for it, as the owner's yes would have. Called once the bots and the runner are there (server.js, at start).
  // Tested in test/one-card.test.js, 'settleGiven: old commands/helpers cards at the first start (ADR 268)'.
  function settleGiven(carryOn) {
    let all = stored();
    const old = all.filter(given);
    if (all.some(mixed)) {
      all = all.map((a) => {
        if (!mixed(a)) return a;
        const { allowedTools, ...changes } = a.changes;
        const { allowedTools: had, ...before } = a.before || {};
        return { ...a, changes, before };
      });
      save(all);
    }
    if (!old.length) { if (all.some((a) => a.kind === 'bot-change')) changed(); return []; }
    save(all.filter((a) => !given(a)));
    for (const a of old) {
      try { carryOn(a, true); } catch (e) { console.error(`[asks] the card ${a.id} of what every bot has: ${e.message}`); }
    }
    changed();
    return old;
  }
  // A bot that's deleted can't use what it asked for.
  const forgetBot = (botId) => { drop((a) => a.botId === botId); };

  return { list: load, add, take, answered, settleGiven, drop, mark, forgetBot, declinedRecently, toolDeclined, switchDeclined, removeDeclined, saveDeclined, fileDeclined, overrideDeclined, connectDeclined, loginDeclined, declineLogin, ownerWrote, forgetLoginDeclines, changeHolds };
}

// ---------- a changed bot, in the owner's words ----------

// The permissions a waiting change to a bot would give it: 'web', 'commands'. A tool it adds counts by its name,
// also where the rule is narrower ("Bash(git log:*)"), as the words of bot-changes.js count it.
function addedTools(a) {
  const had = a.before?.allowedTools || [];
  return (a.kind === 'bot-change' && Array.isArray(a.changes?.allowedTools) ? a.changes.allowedTools : []).filter((tool) => !had.includes(tool));
}
const permissionOf = (tool) => TOOL_PERMISSION[String(tool).replace(/\(.*$/s, '')];
const heldPermissions = (a) => Object.keys(PERMISSIONS).filter((p) => addedTools(a).some((tool) => permissionOf(tool) === p));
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

// A download's size as the card says it: "14 MB", "650 kB".
const sizeText = (bytes) => (bytes >= 1e6 ? `${Math.max(1, Math.round(bytes / 1e6))} MB` : `${Math.max(1, Math.round(bytes / 1e3))} kB`);
const toolSource = (lang) => tr(lang, "botdot's registry (conda-forge), checksum verified");
// A tool from a link: what the card warns of, in the owner's words (their test of Milestone 4, TOOL-010), and
// what it says of the program in place of the registry's summary.
const linkWarning = (lang) => tr(lang, 'Not from the approved list. Make sure you trust the source.');
const linkUnchecked = (lang) => tr(lang, 'botdot has not checked what this program does.');

// What a held request's rows show of its body (ADR 247): every bot the Chief names by its id, by its name now
// (nameOf: id -> name or null). The same object when it names no bot, so the yes and its checks keep the body.
const BOT_REF = /^[a-z0-9][a-z0-9_-]{0,79}$/;
function byName(v, nameOf, depth = 0) {
  if (typeof v === 'string') return (BOT_REF.test(v) && nameOf(v)) || v;
  if (!v || typeof v !== 'object' || depth > DEEP) return v;
  const keys = Object.keys(v);
  const out = keys.map((k) => byName(v[k], nameOf, depth + 1));
  if (out.every((x, i) => x === v[keys[i]])) return v;
  return Array.isArray(v) ? out : Object.fromEntries(keys.map((k, i) => [k, out[i]]));
}
// What a card shows, as data the apps only draw (ADR 003). botName: the bot as it is called now. appName: an
// app's name by its slug, where the server knows it. short: for the feed's entry, where a connected-app action
// has the start of its rows and says where it was cut. lang: the language it is drawn in (ADR 108); a bot's or the
// Chief's own words in it (a reason, a rule, a summary) stay as they wrote them.
function proposalView(a, botName = a.botName || 'this bot', { appName = appWord, short = false, lang = 'en', botNameOf = () => null, now = Date.now() } = {}) {
  if (a.kind === 'update') return updateView(a, { lang, now });
  if (a.kind === 'tool') {
    // The wording of the approved prototype (Milestone 4).
    const t = a.tool;
    const asked = a.askedBy && a.askedBy !== 'chief' ? tr(lang, '{bot} asked the Chief', { bot: botName }) : tr(lang, 'asked by the Chief');
    const version = { label: tr(lang, 'Version'), value: t.replaces ? tr(lang, '{version} (now {before})', { version: t.version, before: t.replaces }) : t.version };
    const why = a.reason ? tr(lang, 'Why: {reason}', { reason: a.reason }) : '';
    const runsAs = { label: tr(lang, 'Runs as'), value: tr(lang, '{bot} only', { bot: botName }) };
    if (t.source?.type === 'link') {
      // A tool from a link: the warning, whose link it is, and the facts the owner can check it by.
      const { source, file } = linkParts(t.source.url);
      return {
        title: tr(lang, 'Install {tool} for {bot}?', { tool: t.name, bot: botName }),
        meta: `${t.source.from === 'owner' ? tr(lang, 'from a link you gave') : tr(lang, 'from a link the Chief proposed')} · ${asked}`,
        body: [[t.summary ? tr(lang, '{summary}, as described on its page.', { summary: t.summary }) : '', linkUnchecked(lang)].filter(Boolean).join(' '), why].filter(Boolean).join('\n\n'),
        warning: linkWarning(lang),
        facts: [
          ...(t.version ? [version] : []),
          { label: tr(lang, 'Source'), value: source },
          { label: tr(lang, 'File'), value: file },
          { label: tr(lang, 'Checksum'), value: `sha256 ${t.source.sha256.slice(0, 4)}…${t.source.sha256.slice(-4)}` },
          { label: tr(lang, 'Size'), value: sizeText(t.size) },
          runsAs,
        ],
      };
    }
    return {
      title: tr(lang, 'Install {tool} for {bot}?', { tool: t.name, bot: botName }),
      meta: asked,
      body: [t.summary, why].filter(Boolean).join('\n\n'),
      facts: [
        version,
        { label: tr(lang, 'Source'), value: toolSource(lang) },
        { label: tr(lang, 'Size'), value: sizeText(t.size) },
        runsAs,
        { label: tr(lang, 'Stays'), value: tr(lang, 'across botdot updates') },
      ],
    };
  }
  if (a.kind === 'bot-change') {
    // `details` is what an app from before `parts` shows.
    const labels = { prompt: 'Main assignment', systemPrompt: 'Rules', allowedTools: 'Tools', computer: 'Computer', connectors: 'Connected apps', mayMessage: 'May message' };
    const value = (v) => Array.isArray(v) ? v.join(', ') || 'None' : String(v ?? 'None');
    // `yes`: what the yes button reads where "Approve" is not the word: a change that only gives permissions is allowed.
    return { title: changeTitle(a, botName, appName, lang), parts: changeParts(a, appName, lang), ...(onlyGivesPermissions(a) ? { yes: tr(lang, 'Allow') } : {}), details: Object.entries(a.changes).map(([field, next]) => `${labels[field] || field}\nNow: ${value(a.before[field])}\nProposed: ${value(next)}`).join('\n\n') };
  }
  if (a.kind === 'vault-switch') {
    // Every word is the server's: the login by its name and address, the switch by the name the Vault's form gives it.
    const sw = VAULT_SWITCHES[a.vaultSwitch];
    const login = oneLine(a.loginName);
    return {
      title: sw.title(botName, login, lang),
      parts: [
        { label: tr(lang, 'Login'), now: a.site ? `${login} (${oneLine(a.site)})` : login },
        { label: tr(lang, 'Switch'), now: switchName(a.vaultSwitch, lang) },
        { label: tr(lang, 'Only for'), now: tr(lang, 'this login, for every bot it is shared with') },
      ],
      ...(sw.warning ? { warning: sw.warning(botName, lang) } : {}),
      yes: tr(lang, 'Allow'),
    };
  }
  if (a.kind === 'vault-save') {
    // The entry by its name and address, where the secret comes from, and who may use it. The secret itself is not
    // in the rows: the apps read it on the owner's Show (GET /api/asks/:id/secret), in `secret`'s words.
    const entry = oneLine(a.name);
    return {
      title: a.itemId ? tr(lang, 'Let {bot} replace the secret of “{entry}”?', { bot: botName, entry }) : tr(lang, 'Let {bot} save “{entry}” in Passwords?', { bot: botName, entry }),
      parts: [
        { label: tr(lang, 'Entry'), now: a.site ? `${entry} (${oneLine(a.site)})` : entry },
        ...(a.username ? [{ label: tr(lang, 'Username'), now: oneLine(a.username) }] : []),
        { label: tr(lang, 'Source'), now: a.from === 'generate' ? tr(lang, 'made by botdot') : tr(lang, '{path} on its computer', { path: oneLine(a.path) }) },
        { label: tr(lang, 'Shared with'), now: botName },
      ],
      secret: { label: tr(lang, 'Secret'), show: tr(lang, 'Show'), hide: tr(lang, 'Hide') },
      yes: tr(lang, 'Save'),
    };
  }
  if (a.kind === 'vault-file') {
    // The secrets by their names, where the file goes, and who can read it there. The bot never sees the values.
    return {
      title: tr(lang, 'Let {bot} keep {secrets} in a file?', { bot: botName, secrets: fileNames(a, lang) }),
      parts: [
        { label: (a.entries || []).length > 1 ? tr(lang, 'Secrets') : tr(lang, 'Secret'), now: fileNames(a, lang) },
        { label: tr(lang, 'File'), now: fileWhere(a, lang) },
        { label: tr(lang, 'Mode'), now: a.owner ? tr(lang, '{mode}, owned by {owner}', { mode: a.mode, owner: oneLine(a.owner, 40) }) : `${a.mode}` },
        ...(a.template ? [{ label: tr(lang, 'Text'), now: a.template }] : []),
        { label: tr(lang, 'Written by'), now: tr(lang, 'botdot, again when it changes in Passwords; you can remove it from Passwords page') },
      ],
      warning: fileWarning(botName, a.target, lang),
      yes: tr(lang, 'Allow'),
    };
  }
  if (a.kind === 'override') {
    // The rule and the action in the bot's own words, and the two ways to allow it.
    return {
      title: tr(lang, 'Let {bot} do this, though its rules say no?', { bot: botName }),
      parts: [
        { label: tr(lang, 'Its rule'), now: a.rule },
        { label: tr(lang, 'What it would do'), now: a.action },
      ],
      warning: tr(lang, 'Only you can lift a rule. “{always}” lets {bot} do exactly this in every run, until you take it back in its settings.', { always: overrideAlways(lang), bot: botName }),
      yes: overrideOnce(lang),
      always: overrideAlways(lang),
    };
  }
  if (a.kind === 'computer-step') {
    // An irreversible step on the bot's computer (ADR 107): the site, the control and what the page says of it, in the
    // page's own words, drawn as text. Its one yes is for this step, once, in the run that waits.
    return {
      title: tr(lang, 'Let {bot} click “{control}” on {site}?', { bot: botName, control: clipTo(oneLine(a.control), 80), site: clipTo(oneLine(a.site), 80) }),
      parts: [
        { label: tr(lang, 'Site'), now: clipTo(oneLine(a.site), 200) },
        { label: tr(lang, 'It would click'), now: clipTo(oneLine(a.control), 200) },
        { label: tr(lang, 'The page says'), now: clipTo(oneLine(a.says), 300) },
      ],
      warning: tr(lang, 'The page says this cannot be undone. A yes lets this one step through once, in the run that waits for it. Taking control of its screen counts as a no.'),
      yes: overrideOnce(lang),
    };
  }
  if (a.kind === 'vault-remove') {
    // The entry by its name and address, the bot that asks, and where a yes moves it: Bitwarden's Trash, never gone for good.
    // The Chief's ask (#183) has no bot.
    const entry = oneLine(a.loginName);
    const asker = a.botId ? botName : tr(lang, 'the Chief');
    return {
      title: tr(lang, 'Let {bot} remove “{entry}” from Passwords?', { bot: asker, entry }),
      parts: [
        { label: tr(lang, 'Entry'), now: a.site ? `${entry} (${oneLine(a.site)})` : entry },
        { label: tr(lang, 'Asked by'), now: asker },
        { label: tr(lang, 'Goes to'), now: tr(lang, "Bitwarden's Trash, where you can restore it for 30 days") },
      ],
      yes: tr(lang, 'Allow'),
    };
  }
  if (a.kind === 'room-tool') {
    // A tool a run its owner's mention in a shared room started wants to use (ADR 067): the tool and its input, a row
    // per field, every field in full. A yes lets this one call through; nothing is kept for another.
    const room = oneLine(a.room?.name);
    return { title: tr(lang, 'Let {bot} use {tool}?', { bot: botName || tr(lang, 'the bot'), tool: clipTo(oneLine(a.tool), 80) }), meta: tr(lang, 'For your message in the shared room “{room}”. Every tool it uses there waits for your OK, one call at a time.', { room }), ...actionRows(a.input, { short, lang }), ...(roomTooLong(a) ? { more: true } : {}), yes: tr(lang, 'Allow') };
  }
  if (a.kind === 'room-post') {
    // What would go to a shared room (ADR 067): its reply to the owner's mention there, or a message it wrote with
    // post_to_room. The text in full: people of other accounts read it after a yes.
    const room = oneLine(a.room?.name);
    return {
      title: a.from === 'mention' ? tr(lang, "Post {bot}'s reply in “{room}”?", { bot: botName || tr(lang, 'the bot'), room }) : tr(lang, 'Let {bot} write in “{room}”?', { bot: botName || tr(lang, 'the bot'), room }),
      meta: tr(lang, 'People of other accounts in the room read it. Nothing goes there until you post it.'),
      ...actionRows({ room, text: a.text }, { short, lang }),
      yes: tr(lang, 'Post'),
    };
  }
  if (a.kind === 'chief-action') {
    // What the Chief sent, a row per field, every field in full, as an action in a connected app shows its arguments:
    // the yes does exactly that. `meta`: why it waits, or what a card the Chief asks for by name does (#107).
    // A request of a type the owner may let through for good (#280) has a second yes, `always`, and what it means as
    // `warning`. A card the Chief asks for by name (`meta`, a reset) has none.
    const type = !a.meta && afterWebType(a.method, a.path, a.body);
    const shown = byName(a.body, botNameOf); // a bot by its name, never its id (ADR 247); the yes still sends the body as it is
    const always = type ? { always: afterWebAlways(type, lang), warning: tr(lang, '“{always}” lets the Chief {does} also after it read the web, without a card, until you ask it to stop.', { always: afterWebAlways(type, lang), does: afterWebWords(type, lang).does }) } : {};
    return { title: a.title, meta: a.meta || chiefActionMeta(lang), ...actionRows(jobFields(a.path, shown, lang) || shown, { short, lang }), ...always, details: JSON.stringify(a.body, null, 2) };
  }
  if (a.kind === 'connect-app') {
    // A missing app (ADR 168): its title and buttons, no more. `act` says what its main button does, by a verb the apps
    // know (connect: the app's sign-in page through POST /api/asks/:id/connect; open: a screen of the app's own), so
    // that the next card of this sort needs no new app. `no` is Not now. Composio's words of why it can't be connected
    // yet are `body`. The bot's reason is in `reason`, as on every card.
    const app = oneLine(a.name) || appWord(a.app, lang);
    // The Chief's proposal of a remote MCP server of the owner's (ADR 266): its name and address; the owner adds it, and
    // pastes its key if it needs one, on the Apps page, which its button opens.
    if (a.mode === 'server') return { title: tr(lang, 'Add the MCP server {app}?', { app }), act: { verb: 'open', screen: 'connectors', label: tr(lang, 'Open Apps') }, no: tr(lang, 'Not now'), body: clipTo(oneLine(a.serverUrl || ''), 300) };
    const [title, act] = a.mode === 'setup'
      ? [a.key ? tr(lang, 'Add your Composio key') : tr(lang, 'Set up {app} in Composio', { app }), { verb: 'open', screen: 'connectors', label: tr(lang, 'Open Apps') }]
      : a.mode === 'reconnect' ? [tr(lang, 'Reconnect {app}', { app }), { verb: 'connect', label: tr(lang, 'Reconnect') }]
      : a.mode === 'another' ? [a.botId ? tr(lang, 'Connect another {app} account for {bot}', { app, bot: botName }) : tr(lang, 'Connect another {app} account', { app }), { verb: 'connect', label: tr(lang, 'Connect') }]
        : [a.botId ? tr(lang, 'Connect {app} for {bot}', { app, bot: botName }) : tr(lang, 'Connect {app}', { app }), { verb: 'connect', label: tr(lang, 'Connect') }];
    return { title, act, no: tr(lang, 'Not now'), ...(a.mode === 'setup' && a.error ? { body: a.error } : {}) };
  }
  if (a.kind === 'connector-action') {
    // `details` is what an app from before `rows` shows: the rule of the two answers, and the arguments as they were sent.
    // The Chief's (ADR 047) is said of its reply and of the Chief.
    const [where, starts, to] = a.chief ? ["the Chief's reply", 'the reply', 'to the Chief from now on'] : ['the run', 'the run', 'for this bot in future runs'];
    const details = `Allow once applies to this action with exactly ${a.items ? 'these items' : 'these arguments'}, once: in ${where} that waits for your answer or, when it has stopped waiting, in ${starts} your answer starts. Always allow grants this action ${to}, with any arguments.\n\n${JSON.stringify(a.items || a.arguments, null, 2)}`;
    // The second yes, `always`, and what it lets through as `warning`, a sentence to ask before it (#474): the action with
    // any arguments, for this bot or the Chief, until it is revoked in its settings.
    const [whoDoes, where2] = a.chief ? [tr(lang, 'the Chief'), tr(lang, "the Chief's settings")] : [botName, tr(lang, 'its settings')];
    const warning = tr(lang, '“{always}” lets {bot} {action} from now on, whatever the details, until you revoke it in {where}.', { always: tr(lang, 'Always allow'), bot: whoDoes, action: actionPhrase(a, appName, lang), where: where2 });
    // A bot's action that reaches no one may be always allowed for every bot too (ADR 201): "Always allow" then asks whom.
    const everyBot = !a.chief && a.botId && !isCustomApp(a.app) && forEveryBot(a.action) ? {
      question: tr(lang, 'Who may {action} from now on, whatever the details?', { action: actionPhrase(a, appName, lang) }),
      note: tr(lang, 'Only {bot}, or every bot you have and make. You can revoke it on the Apps page.', { bot: botName }),
      only: tr(lang, 'Only {bot}', { bot: botName }), all: tr(lang, 'All bots'),
    } : null;
    return { title: actionTitle(a, a.account ? (slug) => `${appName(slug) || slug} (${a.account})` : appName, lang), ...actionShown(a, { short, lang }), held: !a.stoppedAt, always: tr(lang, 'Always allow'), warning, ...(everyBot ? { everyBot } : {}), details };
  }
  return {};
}

// An action that reaches people, removes or pays is always allowed bot by bot (ADR 201): the owner trusts one bot to send
// for them, not every bot they will make. Told by the words of its name, as Composio names its actions (GMAIL_SEND_EMAIL).
const REACHES = new Set(['SEND', 'SENDS', 'POST', 'POSTS', 'REPLY', 'FORWARD', 'PUBLISH', 'TWEET', 'INVITE', 'SHARE', 'COMMENT', 'MESSAGE', 'DELETE', 'REMOVE', 'TRASH', 'PAY', 'TRANSFER', 'CHARGE', 'REFUND']);
const forEveryBot = (action) => !String(action || '').toUpperCase().split(/[^A-Z0-9]+/).some((w) => REACHES.has(w));

// The two yes buttons of a card that lifts a bot's rule (#253); the first also of an irreversible step (ADR 107).
const overrideOnce = (lang = 'en') => tr(lang, 'Allow once');
const overrideAlways = (lang = 'en') => tr(lang, 'Allow always for this bot');

// A job the Chief adds or changes, as its card's rows read it (#710): its schedule in words, not the expression, and
// its kind as what it does. Its other fields as they were sent. null for a request that is no job's.
const JOB_PATH = /^(bots\/[^/]+|chief)\/jobs(\/[^/]+)?$/;
function jobFields(where, body, lang = 'en') {
  if (!JOB_PATH.test(String(where || '')) || !body || typeof body !== 'object') return null;
  // A one-time job's local date and time ("2026-10-02T09:00") in the words of its day: "2 Oct at 09:00".
  const once = (at) => { const m = String(at).match(/^\d{4}-(\d{2})-(\d{2})T(\d{2}):(\d{2})/); return m ? cronWords.describe(`${+m[4]} ${+m[3]} ${+m[2]} ${+m[1]} *`, lang) : String(at); };
  const shown = {
    name: (v) => [tr(lang, 'Name'), v],
    kind: (v) => [tr(lang, 'Kind'), v === 'script' ? tr(lang, 'A script, no AI') : v === 'ai' ? tr(lang, 'A run of the bot, with AI') : v],
    cron: (v) => [tr(lang, 'When'), cronWords.describe(String(v), lang, { around: body.around === true })],
    at: (v) => [tr(lang, 'When'), v ? once(v) : v],
    // A job that starts when a file arrives (ADR 302): its folder and names, in the words its line has.
    folder: (v) => [tr(lang, 'When'), require('./jobs').scheduleWords({ folder: String(v), names: body.names, root: body.root }, lang)],
    prompt: (v) => [tr(lang, 'Task'), v],
    task: (v) => [tr(lang, 'Task'), v],
    script: (v) => [tr(lang, 'Script'), v],
    aiWhen: (v) => [tr(lang, 'Then ask the AI'), { output: tr(lang, 'Only when it prints something'), failed: tr(lang, 'Only when it fails'), always: tr(lang, 'Every time it runs'), never: tr(lang, 'Never, just show its output') }[v] ?? v],
    timeoutSeconds: (v) => [tr(lang, 'Script time limit (seconds)'), v],
    assessment: (v) => [tr(lang, 'Why this kind'), v],
    enabled: (v) => [tr(lang, 'Turned on'), v],
  };
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (k === 'around' || ((k === 'names' || k === 'root') && body.folder) || (k === 'folder' && !v)) continue; // said in the words of its When
    const [label, value] = shown[k] ? shown[k](v) : [k, v];
    out[label in out ? k : label] = value;
  }
  return out;
}

// Why a request of the Chief's waits, under its card's title.
const chiefActionMeta = (lang = 'en') => tr(lang, 'The Chief read the web in this chat, so this waits for your OK. A yes does exactly this.');
const CHIEF_ACTION_META = chiefActionMeta();

// ---------- a connected-app action, in the owner's words (docs/api.md, "An action in a connected app") ----------

// An action and its app as they stand after "Wants to": "send email with Gmail". The action in lowercase words
// from its name alone, the app by its name where the server knows it.
const actionPhrase = (a, appName = appWord, lang = 'en') => tr(lang, '{action} with {app}', { action: clipTo(actionWords(a.action, a.app), 80), app: clipTo(oneLine(appName(a.app) || appWord(a.app)), 60) });
// A lasting grant "<app>:<ACTION>" as the owner reads it in settings: { action, label: "Send email with Gmail" }.
const grantView = (action, appName = appWord) => {
  const at = action.indexOf(':');
  const words = actionPhrase({ app: action.slice(0, at), action: action.slice(at + 1) }, appName);
  return { action, label: words[0].toUpperCase() + words.slice(1) };
};
// Its card's title: "Send email with Gmail?".
// A series of the same action (#1254) says how many items its one card covers: "Delete event with Google Calendar, 4 times?".
const actionTitle = (a, appName, lang = 'en') => { const p = actionPhrase(a, appName, lang); const s = `${upper(lang, p[0])}${p.slice(1)}`; return a.items ? tr(lang, '{action}, {n} times?', { action: s, n: a.items.length }) : `${s}?`; };
// The usual names of a recipient, a subject and a body, as a letter has them. Gmail's own is recipient_email.
const USUAL_ARGUMENTS = new Map(Object.entries({ to: 'To', recipient: 'To', recipients: 'To', recipient_email: 'To', subject: 'Subject', body: 'Text', text: 'Text', message: 'Text' }));
// What the feed's entry holds of an action (the short form): this much of one label and of one value, and this
// many rows.
const LABEL_MAX = 60;
const ROW_MAX = 500;
const ROWS_MAX = 30;
// What a card of the list holds of an action: this many rows, and this many characters of labels and values
// together. A card is drawn whole, by an app and on a phone: what a bot sends must not make one too large to draw.
const CARD_ROWS = 200;
const CARD_CHARS = 100_000;
// A name's words, in lowercase: its letters and digits in any script, with the marks that belong to them, split
// where anything else stands between them and where a small letter or a digit meets a capital. A character that
// draws nothing (a filler, a variation selector) is no letter here, though Unicode files some as one: two names
// that differ only by it read the same, and get their numbers as two that are spelled the same do.
const nameWords = (name) => String(name ?? '').replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').split(/(?:[^\p{L}\p{M}\p{N}]|\p{Default_Ignorable_Code_Point})+/u).filter(Boolean).map((w) => w.toLowerCase());
// An argument's own name in words, every letter and digit of it: is_html is "Is html", replyTo "Reply to", Imię
// "Imię". Never clipped: two names that differ at their end are two labels. "Value" for a name without either,
// also one of marks alone: an accent with no letter under it is no name to read.
function ownLabel(name, lang = 'en') {
  const s = nameWords(name).join(' ');
  if (!/[\p{L}\p{N}]/u.test(s)) return tr(lang, 'Value');
  const first = String.fromCodePoint(s.codePointAt(0));
  const capital = first.toUpperCase(); // an argument's name is an identifier, which the card's Allow sends back: the same in every language
  return (capital.length === first.length ? capital : first) + s.slice(first.length); // ß stays ß, not "SS"
}
// The labels of arguments that stand side by side, each once, so that no two rows of a card read the same: an
// argument reads by its usual name ("To", "Subject", "Text") while that is free, else by its own name, and where
// that is taken too, by its own name and a number: "Text (2)". A name in words has no bracket, so a numbered
// label is never another argument's: the next number of a name is counted, not searched for, however many
// arguments read the same.
function argumentLabels(names, lang = 'en') {
  const taken = new Set();
  const count = new Map(); // an own name -> how many numbered labels it has
  const usual = { To: tr(lang, 'To'), Subject: tr(lang, 'Subject'), Text: tr(lang, 'Text') };
  return names.map((name) => {
    const own = ownLabel(name, lang);
    let label = [usual[USUAL_ARGUMENTS.get(nameWords(name).join('_'))], own].find((l) => l && !taken.has(l));
    if (!label) {
      const n = (count.get(own) || 1) + 1;
      count.set(own, n);
      label = `${own} (${n})`;
    }
    taken.add(label);
    return label;
  });
}
// An argument's value as text, all of it: a list joined with commas, a nested value as "Name: value" pairs, a file
// by its name. Nothing is left out however deep it is nested: past DEEP levels, which no action's description
// asks for, what is left is written as it was sent, so that neither a word is lost nor the card fails to be made.
const DEEP = 50;
function argumentText(v, depth = 0, lang = 'en') {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? tr(lang, 'yes') : tr(lang, 'no');
  if (typeof v !== 'object') return String(v).trim();
  if (depth > DEEP) return JSON.stringify(v);
  if (Array.isArray(v)) return v.map((x) => argumentText(x, depth + 1, lang)).filter((t) => t !== '').join(', ');
  const keys = Object.keys(v);
  if (keys.length === 1 && typeof v.$file === 'string') return tr(lang, 'the file {name}', { name: v.$file.trim() }); // botdot puts the file in (connectors.js)
  const labels = argumentLabels(keys, lang);
  const pairs = keys.map((k, i) => `${labels[i]}: ${argumentText(v[k], depth + 1, lang)}`).join(', ');
  return depth ? `(${pairs})` : pairs;
}
// Its card's body: one row per argument, in the order the bot gave them, every argument and every value in full.
// The owner's yes sends the stored arguments, so the card that asks for it leaves none of them out.
// An action of more than CARD_ROWS arguments, or whose rows hold more than CARD_CHARS characters together, is too
// long to show in full: its rows are the first that fit both limits, each whole, with `more: true` beside them.
// "Allow once" would send what no card shows, so such an action cannot be allowed once (server.js allowAction).
// short: the feed's entry. A label and a value are clipped and rows are left out, and each cut is marked with
// `more: true`, on the row whose label or value was clipped and beside the rows when some were left out: a card
// drawn from it is not all the yes approves. The list's labels stay whole. Returns { rows, more? }.
function actionRows(args, { short = false, lang = 'en' } = {}) {
  const all = args && typeof args === 'object' ? Object.entries(args) : [];
  // Neither form reads more arguments than it can show: a label depends only on the arguments before it.
  const shown = all.slice(0, short ? ROWS_MAX : CARD_ROWS);
  return fitRows(all.length, argumentLabels(shown.map(([name]) => name), lang), shown.map(([, value]) => value), { short, lang });
}
// A series of one action (#1254): a row per item, in the bot's order: its label (what it is and its date, the bot's
// words) over all its arguments (an id among them). The same limits as one action's rows: the yes runs every item.
function seriesRows(items, { short = false, lang = 'en' } = {}) {
  const all = Array.isArray(items) ? items : [];
  const shown = all.slice(0, short ? ROWS_MAX : CARD_ROWS);
  return fitRows(all.length, shown.map((it, i) => oneLine(it?.label) || `${i + 1}`), shown.map((it) => it?.arguments), { short, lang });
}
// The rows of a card of an action in a connected app: its arguments, or the items of its series.
const actionShown = (a, opts) => (a.items ? seriesRows(a.items, opts) : actionRows(a.arguments, opts));
// Rows of these labels and values, of `total` in all, within the card's limits (above).
function fitRows(total, labels, values, { short, lang }) {
  if (!short) {
    const rows = [];
    let room = CARD_CHARS;
    for (const [i, value] of values.entries()) {
      const row = { label: labels[i], value: argumentText(value, 0, lang) };
      room -= row.label.length + row.value.length;
      if (room < 0) break; // this row and every row after it: no value is cut in the middle
      rows.push(row);
    }
    return rows.length < total ? { rows, more: true } : { rows };
  }
  const rows = values.map((value, i) => ({ label: labels[i], value: argumentText(value, 0, lang) }));
  const start = rows.map((r) => (r.label.length > LABEL_MAX || r.value.length > ROW_MAX ? { label: clipTo(r.label, LABEL_MAX), value: clipTo(r.value, ROW_MAX), more: true } : r));
  return total > ROWS_MAX ? { rows: [...start, { label: tr(lang, 'More'), value: tr(lang, '{n} more that this card does not show', { n: total - ROWS_MAX }) }], more: true } : { rows: start };
}
// `then` of such an ask once its run stopped waiting (ADR 010): one sentence, whoever started that run.
const actionThen = (lang = 'en') => ({ who: 'bot', text: tr(lang, 'It carries on when you allow it.') });
const ACTION_THEN = actionThen();

// ---------- the line a notification shows ----------

// What waits for the owner, as one line that can stand under the bot's name: `text` of every ask and of every
// waiting job and tile (docs/api.md). Worded here, beside the cards, and only shown by the apps. A line never
// holds a script or an argument of an action, and never more than TEXT_MAX characters.
const TEXT_MAX = 160;
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const clipTo = (s, max) => (s.length > max ? `${s.slice(0, Math.max(max - 1, 0))}…` : s);
// "A", "A and B", "A, B and C".
const listed = (items, lang = 'en') => (items.length < 2 ? items.join('') : tr(lang, '{items} and {last}', { items: items.slice(0, -1).join(', '), last: items.at(-1) }));
// A sentence around a name the owner or a bot chose: the name gives way, clipped with "…", so the line fits.
function around(name, say) {
  const clean = oneLine(name);
  return clipTo(say(clipTo(clean, Math.max(TEXT_MAX - say('').length, 1))), TEXT_MAX);
}
// The words of the card of a new version that waits for the account (#1690, lib/update-offer.js, ADR 271): its title, what
// it says of when the account moves, and its buttons by verb, `update-now` and `update-tonight`, which the apps draw by the
// verb and send to the front door's own routes. "Tonight" only while the owner's "When I say" decides and they have not
// pressed it, and not past the deadline, when their choice no longer counts. While it moves there are none.
function updateWords(a, { lang = 'en', now = Date.now() } = {}) {
  if (a.state === 'moving') return { title: tr(lang, 'Moving to the new version'), body: tr(lang, 'Your bots restart in a minute or two.'), acts: [] };
  const late = Date.parse(a.deadline) <= now;
  const night = a.when === 'night' || a.plan === 'night';
  let day = '';
  try { day = new Intl.DateTimeFormat(languageInfo(cleanLanguage(lang)).date, { day: 'numeric', month: 'long', timeZone: a.timeZone || 'UTC' }).format(new Date(a.deadline)); } catch { day = ''; }
  const body = late || a.when === 'ready' ? tr(lang, 'Your account moves to it as soon as your bots are idle.')
    : night ? tr(lang, 'Your account moves to it tonight, when your bots are idle.')
      : tr(lang, 'Your account moves to it when you say, or by itself on {day}.', { day });
  const acts = [{ verb: 'update-now', label: tr(lang, 'Now') }, ...(a.when === 'manual' && a.plan !== 'night' && !late ? [{ verb: 'update-tonight', label: tr(lang, 'Tonight') }] : [])];
  return { title: tr(lang, 'A new version is ready'), body, acts };
}
// The card as the apps draw it: `act` is its first button, or, with none, the verb that says it only tells (a card with no
// `act` would be drawn as a skill to install); `busy` only when the front door could ask the account.
function updateView(a, opts) {
  const w = updateWords(a, opts);
  return { title: w.title, body: w.body, act: w.acts[0] || { verb: 'update-moving' }, acts: w.acts, ...(typeof a.busy === 'boolean' ? { busy: a.busy } : {}) };
}
// A changed field of a bot, in the owner's words.
const changedField = (field, lang = 'en') => ({ prompt: tr(lang, 'its main assignment'), systemPrompt: tr(lang, 'its rules'), allowedTools: tr(lang, 'what it may do'), computer: tr(lang, 'its computer'), connectors: tr(lang, 'its connected apps'), mayMessage: tr(lang, 'which bots it may message') }[field] || tr(lang, 'its settings'));
// An app as it is called when its name is not at hand: "gmail" is "Gmail".
const appWord = (slug, lang = 'en') => { const s = oneLine(String(slug ?? '').replace(/[_-]+/g, ' ')); return s ? s[0].toUpperCase() + s.slice(1) : tr(lang, 'an app'); };
// An action of a connected app in lowercase words, from its name alone: GMAIL_SEND_EMAIL of gmail is "send email".
function actionWords(action, app) {
  const words = String(action ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const own = String(app ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  // The app's own name leads the action's: one word, or several ("GOOGLE_CALENDAR_…" of googlecalendar).
  for (let n = 1; own && n < words.length; n++) if (words.slice(0, n).join('') === own) return words.slice(n).join(' ');
  return words.join(' ') || 'do something';
}

// appName: an app's name by its slug, where the server knows it. lang: the language the line is said in (ADR 108).
function askText(a, { appName = () => null, lang = 'en' } = {}) {
  if (a.kind === 'permission') return clipTo(tr(lang, 'Asks to {what}', { what: oneLine(permissionLabel(a.permission, lang)) }), TEXT_MAX);
  // A proposal of the Chief's memory review (lib/chief-review.js): a skill from notes, or a bot's skill for others.
  if (a.kind === 'skill' && a.written?.from === 'review') {
    const names = listed((a.written.names || []).map((n) => oneLine(n)), lang);
    return around(a.written.name, (name) => (a.written.share ? tr(lang, 'Proposes giving the skill “{name}” to {bots}', { name, bots: names }) : tr(lang, 'Proposes a skill for {bots}: “{name}”', { name, bots: names })));
  }
  if (a.kind === 'skill' && a.written) return around(a.skill?.name, (name) => (a.skill?.exists ? tr(lang, 'Wants to change its skill “{name}”', { name }) : tr(lang, 'Wants to keep a skill it wrote: “{name}”', { name })));
  if (a.kind === 'skill') return around(a.skill?.name, (name) => tr(lang, 'Asks to install the skill “{name}”', { name }));
  if (a.kind === 'tool') return around(a.tool?.name, (name) => (a.tool?.source?.type === 'link' ? tr(lang, 'Asks to install {name} from a link', { name }) : tr(lang, 'Asks to install {name}', { name })));
  if (askedSetting(a)) return clipTo(tr(lang, 'Asks to {what}', { what: settingWords(a, lang) }), TEXT_MAX);
  if (a.kind === 'bot-change') {
    const what = listed([...new Set(Object.keys(a.changes || {}).map((field) => changedField(field, lang)))], lang) || tr(lang, 'its settings');
    return a.by === 'bot' ? clipTo(tr(lang, 'Wants to change {what}', { what }), TEXT_MAX) : clipTo(tr(lang, 'The Chief wants to change {what}', { what }), TEXT_MAX);
  }
  // A card the Chief asks for by name (a reset of the account's computer, #107) has its own words.
  if (a.kind === 'chief-action') return a.text ? clipTo(oneLine(a.text), TEXT_MAX) : around(a.title, (title) => tr(lang, 'After reading the web: {title}', { title }));
  if (a.kind === 'update') return updateWords(a, { lang }).title;
  if (a.kind === 'connect-app' && a.mode === 'server') return around(oneLine(a.name) || appWord(a.app, lang), (app) => tr(lang, 'Wants to add the MCP server {app}', { app }));
  if (a.kind === 'connect-app') return around(oneLine(a.name) || appWord(a.app, lang), (app) => (a.mode === 'reconnect' ? tr(lang, 'Needs {app} reconnected', { app }) : a.mode === 'setup' && a.key ? tr(lang, 'Needs your Composio key for {app}', { app }) : tr(lang, 'Needs {app} connected', { app })));
  if (a.kind === 'connector-action') return around(appName(a.app) || appWord(a.app, lang), (app) => (a.items ? tr(lang, 'Wants to {action} with {app}, {n} times', { action: clipTo(actionWords(a.action, a.app), 80), app, n: a.items.length }) : tr(lang, 'Wants to {action} with {app}', { action: clipTo(actionWords(a.action, a.app), 80), app })));
  if (a.kind === 'vault-switch') return around(a.loginName, (login) => tr(lang, 'Asks to turn on “{switch}” for “{login}”', { switch: switchName(a.vaultSwitch, lang), login }));
  if (a.kind === 'vault-remove') return around(a.loginName, (entry) => tr(lang, 'Asks to remove “{entry}” from Passwords', { entry }));
  if (a.kind === 'vault-save') return around(a.name, (entry) => (a.itemId ? tr(lang, 'Asks to replace the secret of “{entry}”', { entry }) : tr(lang, 'Asks to save “{entry}” in Passwords', { entry })));
  if (a.kind === 'vault-file') return clipTo(tr(lang, 'Asks to keep {secrets} in a file at {where}', { secrets: fileNames(a, lang), where: fileWhere(a, lang) }), TEXT_MAX);
  if (a.kind === 'override') return clipTo(tr(lang, 'Asks to lift a rule: {action}', { action: oneLine(a.action) }), TEXT_MAX);
  if (a.kind === 'computer-step') return around(a.control, (control) => tr(lang, 'Wants to click “{control}” on {site}, which cannot be undone', { control, site: clipTo(oneLine(a.site), 60) }));
  if (a.kind === 'room-tool') return around(a.room?.name, (room) => tr(lang, 'Wants to use {tool} for your message in “{room}”', { tool: clipTo(oneLine(a.tool), 40), room }));
  if (a.kind === 'room-post') return around(a.room?.name, (room) => (a.from === 'mention' ? tr(lang, 'Has a reply for “{room}”', { room }) : tr(lang, 'Wants to write in “{room}”', { room })));
  return '';
}
// A job that waits for the owner's OK. when: its schedule in words (lib/cron-words.js).
const jobText = (job, when, lang = 'en') => around(job.name, (name) => (job.kind === 'script' ? tr(lang, 'Wants to add a script: {name}, {when}', { name, when: oneLine(when) }) : tr(lang, 'Wants to add a job: {name}, {when}', { name, when: oneLine(when) })));
// What the no on a job or a tile that was never approved says, and what its card reads after it: the no removes it.
// The server's words, the same on the web page, on Android and in the notification (docs/api.md, "Decline").
const declineNew = (lang = 'en') => tr(lang, 'Decline and remove');
const declinedNew = (lang = 'en') => tr(lang, 'Declined and removed');
const DECLINE_NEW = declineNew();
const DECLINED_NEW = declinedNew();
// A tile that waits for the owner's OK: it waits because it runs a script.
const tileText = (tile, lang = 'en') => around(tile.title, (title) => tr(lang, 'Wants to put “{title}” on your Board', { title }));
// A change that waits beside an approved job or tile (ADR 013; docs/api.md, "A change that waits"): the line of
// its notification, what its two buttons read, and what its card reads after the answer. Its no removes nothing.
// job: the job as proposed, with the name it has; when: the proposed schedule in words.
const jobChangeText = (job, when, lang = 'en') => around(job.name, (name) => (job.kind === 'script' ? tr(lang, 'Wants to change a script: {name}, {when}', { name, when: oneLine(when) }) : tr(lang, 'Wants to change a job: {name}, {when}', { name, when: oneLine(when) })));
const tileChangeText = (tile, lang = 'en') => around(tile.title, (title) => tr(lang, 'Wants to change “{title}” on your Board', { title }));
const keep = (lang = 'en') => tr(lang, 'Keep as it is');
const approveChange = (lang = 'en') => tr(lang, 'Approve the change');
const KEEP = keep();
const APPROVE_CHANGE = approveChange();
const changedWords = (when, lang = 'en') => clipTo(tr(lang, 'Changed: {what}', { what: oneLine(when) }), TEXT_MAX);
const keptWords = (when, lang = 'en') => clipTo(tr(lang, 'Kept as it was: {what}', { what: oneLine(when) }), TEXT_MAX);

// ---------- one card per run (#277, ADR 056) ----------

// Everything one bot run, or the Chief in one chat, waits on is one card in Needs you, with "Allow all" and
// "Decline all" beside each ask's own buttons. Where an ask was asked: the bot's run that waits for it
// (`run-<id>`), else the Chief chat it was asked in (`chat-<id>`); null for one asked from neither (a weekly review's
// proposal, a skill asked for by a tools server from before chats), which stays a card of its own.
// runOf: the run an ask was asked in (lib/routes/shared.js runOfAsk).
function batchKey(a, runOf) {
  // A missing app is a card of its own (ADR 168): its yes is a sign-in, which no "Allow all" gives.
  if (a.kind === 'connect-app' || a.kind === 'update') return null;
  const run = a.botId ? runOf(a) : null;
  if (run) return `run-${run}`;
  return a.chatId ? `chat-${a.chatId}` : null;
}
// A yes that "Allow all" never gives: a secret of the Vault (a switch of a saved login, a secret saved or kept in a
// file), which each needs the owner's own yes on its own buttons, and an action too long to show in full, which can't
// be allowed once. Its no is given with "Decline all" as any other. An entry removed from the Vault is not one: it
// goes to Bitwarden's Trash, where the owner restores it for 30 days, and its card shows all a yes does.
// A tool of a run from a shared room and what goes to a room (ADR 067): each on its own yes, as the owner decided.
// An irreversible step on a bot's computer too (ADR 107).
// A missing app's sign-in too (ADR 168).
const OWN_YES = ['vault-switch', 'vault-save', 'vault-file', 'room-tool', 'room-post', 'computer-step', 'connect-app'];
function ownYes(a) {
  if (OWN_YES.includes(a.kind)) return true;
  if (a.kind === 'connector-action') return !!actionShown(a).more;
  if (a.kind === 'chief-action') return !!actionRows(a.body).more;
  return false;
}
// Whether a yes on it would approve more than its card can show (ADR 067): a room's ask is then declined only.
const roomTooLong = (a) => (a.kind === 'room-tool' ? !!a.input?.cut || !!actionRows(a.input).more : a.kind === 'room-post' ? !!actionRows({ room: a.room?.name, text: a.text }).more : false);
// The cards of several asks: { <ask id>: { id, title, count, own? } } for every ask that shares where it was asked
// with at least one other in `list`. An ask alone where it was asked gets none, and is drawn as before.
// title(key, asks): the card's title, in the server's words (server.js). `own`: "Allow all" leaves this ask's yes to
// its own buttons.
function batchesOf(list, { runOf, title }) {
  const byKey = new Map();
  for (const a of list) {
    const key = batchKey(a, runOf);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(a);
  }
  const out = {};
  for (const [key, asks] of byKey) {
    if (asks.length < 2) continue;
    const words = title(key, asks);
    for (const a of asks) out[a.id] = { id: key, title: words, count: asks.length, ...(ownYes(a) ? { own: true } : {}) };
  }
  return out;
}
// The title of such a card: "Proton Triage wants 3 things for “Reply to the landlord”", "The Chief wants 2 things in
// “Trip to Lisbon”". who: the bot's name, or null for the Chief; task: the run's request or job, the chat's title.
function batchTitle(who, count, task, lang = 'en') {
  const vars = { who: who || tr(lang, 'The Chief'), n: count };
  const where = oneLine(task);
  if (!where) return clipTo(tr(lang, '{who} wants {n} things at once', vars), TEXT_MAX);
  return around(where, (t) => (who ? tr(lang, '{who} wants {n} things for “{task}”', { ...vars, task: t }) : tr(lang, '{who} wants {n} things in “{task}”', { ...vars, task: t })));
}

// ---------- what carries on after a yes (ADR 009) ----------

// What a yes gives a run that waited for it, each as it stands after "may now" and "allowed you to": "browse the
// web", "use the skill “pdf”". A changed bot gives the permissions it holds; one it gives in part is said with
// the rules it adds, "run commands (only Bash(git log:*))", so the run is not told more than it got.
function grantWords(a) {
  // What a bot proposed in a run and the owner answered (a job, a tile, its instructions): in the words it was handed in.
  if (a.kind === 'proposal') return a.words || [];
  if (askedSetting(a)) return [settingWords(a)];
  if (a.kind === 'bot-change' && a.by === 'bot') return Object.keys(a.changes || {}).map((field) => `change ${field === 'prompt' ? 'your main assignment' : field === 'systemPrompt' ? 'your rules' : 'your settings'}`);
  if (a.kind === 'skill') return [`use the skill “${oneLine(a.skill?.name)}”`];
  // A missing app the owner connected (ADR 168): the bot has it now.
  if (a.kind === 'connect-app') return [`use ${oneLine(a.name) || appWord(a.app)}`];
  if (a.kind === 'vault-switch') return [VAULT_SWITCHES[a.vaultSwitch].grant(oneLine(a.loginName))];
  if (a.kind === 'vault-remove') return [`remove “${oneLine(a.loginName)}” from Passwords (it is in Bitwarden's Trash now)`];
  if (a.kind === 'vault-save') return [`save “${oneLine(a.name)}” in Passwords (it is there now, shared with you: use it by that name)`];
  if (a.kind === 'vault-file') return [`keep ${fileNames(a)} in the file ${fileWhere(a)} with place_secret_file`];
  if (a.kind === 'override') return [`${oneLine(a.action)}${a.always ? ', in this and every later run' : ', once, in this run'}, though your rule “${oneLine(a.rule)}” says otherwise`];
  if (a.kind === 'bot-change') return heldPermissions(a).map((p) => {
    const rules = addedTools(a).filter((tool) => permissionOf(tool) === p);
    return PERMISSIONS[p].tools.every((tool) => rules.includes(tool)) ? PERMISSIONS[p].label : `${PERMISSIONS[p].label} (only ${oneLine(rules.join(', '))})`;
  });
  return [oneLine(PERMISSIONS[a.permission]?.label || a.permission)];
}

// The owner's answer on what the Chief asked for in a chat, as botdot says it there (ADR 009). what: what stands
// after "Approved:" and "Declined:"; done: one plain line of what is true after a yes. Of a changed bot or a
// skill (an ask), a script job ({ job }) or a Board tile ({ tile }), and of a permission that a run the Chief
// started asked for. botName: the bot as it is called now.
const PERMISSION_NOUN = { web: 'web access', files: 'changing files', commands: 'commands', helpers: 'helpers' }; // as a changed bot's words have them
function answerWords(thing, { botName = 'the bot', appName = appWord } = {}) {
  const name = (s) => clipTo(oneLine(s), 60);
  // A permission a run asked for, where botdot says in a Chief chat that it was approved: "web access for Scout".
  if (askedSetting(thing)) return { what: `letting ${botName} ${settingWords(thing)}`, done: `${botName} can ${settingWords(thing)} now.` };
  if (thing.kind === 'permission') {
    const label = oneLine(PERMISSIONS[thing.permission]?.label || thing.permission);
    return { what: `${PERMISSION_NOUN[thing.permission] || label} for ${botName}`, done: `${botName} can ${label} now.` };
  }
  // A call turned on (ADR 026): the Chief writes the call address and where the key is next.
  // A notify address approved (#37): the Chief writes where the secret is next. With a call too, the call's words.
  if (thing.job && thing.change && thing.notifyOn && !thing.callOn) return { what: `telling ${thing.notifyOn} when a run of the ${thing.job.kind === 'script' ? 'script' : 'job'} “${name(thing.job.name)}” of ${botName} ends`, done: `The ${thing.job.kind === 'script' ? 'script' : 'job'} “${name(thing.job.name)}” of ${botName} tells ${thing.notifyOn} when a run ends now. Its signing secret is in Passwords; use job_call for the item's name.` };
  // A signed call (#37): its secret, not a key.
  if (thing.job && thing.change && thing.callOn && thing.callMode === 'signed') return { what: `signed calls to the ${thing.job.kind === 'script' ? 'script' : 'job'} “${name(thing.job.name)}” of ${botName}`, done: `The ${thing.job.kind === 'script' ? 'script' : 'job'} “${name(thing.job.name)}” of ${botName} takes signed calls now. Its secret is in Passwords; use job_call for its address and the item's name.` };
  if (thing.job && thing.change && thing.callOn) return { what: `calls to the ${thing.job.kind === 'script' ? 'script' : 'job'} “${name(thing.job.name)}” of ${botName}`, done: `The ${thing.job.kind === 'script' ? 'script' : 'job'} “${name(thing.job.name)}” of ${botName} takes calls now. Its key is in Passwords; use job_call for its address and the item's name.` };
  if (thing.job && thing.change) return { what: `the change to the ${thing.job.kind === 'script' ? 'script' : 'job'} “${name(thing.job.name)}” of ${botName}`, done: `The ${thing.job.kind === 'script' ? 'script' : 'job'} “${name(thing.job.name)}” of ${botName} is changed now.` };
  if (thing.tile && thing.change) return { what: `the change to the tile “${name(thing.tile.title)}” on your Board`, done: `“${name(thing.tile.title)}” on your Board is changed now.` };
  if (thing.job) return { what: `the ${thing.job.kind === 'script' ? 'script' : 'job'} “${name(thing.job.name)}” for ${botName}`, done: `${botName} has the ${thing.job.kind === 'script' ? 'script' : 'job'} “${name(thing.job.name)}” now.` };
  if (thing.tile) return { what: `the tile “${name(thing.tile.title)}” on your Board`, done: `“${name(thing.tile.title)}” is on your Board now.` };
  if (thing.kind === 'chief-action') return { what: name(thing.title), done: `Done: ${name(thing.title)}.` };
  if (thing.kind === 'connect-app' && thing.mode === 'server') return { what: `adding the MCP server ${name(thing.name)}`, done: `${name(thing.name)} is added now.` };
  if (thing.kind === 'connect-app') {
    const app = name(thing.name) || appWord(thing.app);
    return thing.botId ? { what: `connecting ${app} for ${botName}`, done: `${app} is connected, and ${botName} has it now.` } : { what: `connecting ${app}`, done: `${app} is connected now.` };
  }
  if (thing.kind === 'skill') return { what: `the skill “${name(thing.skill?.name)}”`, done: `The skill “${name(thing.skill?.name)}” is installed.` };
  if (thing.kind === 'vault-switch') {
    const sw = VAULT_SWITCHES[thing.vaultSwitch];
    return { what: `“${sw.name}” on “${name(thing.loginName)}” for ${botName}`, done: `“${sw.name}” is on for the login “${name(thing.loginName)}” now.` };
  }
  if (thing.kind === 'vault-file') return { what: `keeping ${fileNames(thing)} in a file for ${botName}`, done: `${botName} may keep ${fileNames(thing)} in ${fileWhere(thing)} now.` };
  if (thing.kind === 'override') return { what: `lifting a rule of ${botName}'s`, done: `${botName} may now: ${name(thing.action)}.` };
  if (thing.kind === 'vault-remove') return { what: `removing “${name(thing.loginName)}” from Passwords`, done: `“${name(thing.loginName)}” is in Bitwarden's Trash now.` };
  if (thing.kind === 'vault-save') return { what: `saving “${name(thing.name)}” in Passwords for ${botName}`, done: `“${name(thing.name)}” is in Passwords now.` };
  const words = listed(changeWords(thing, appName)) || 'its settings';
  const [permission, more] = heldPermissions(thing);
  const one = permission && !more && Object.keys(thing.changes || {}).length === 1;
  return { what: `${words} for ${botName}`, done: one ? `${botName} can ${PERMISSIONS[permission].label} now.` : `Changed ${botName}: ${words}.` };
}

// Who started a run, which decides what follows the owner's yes: 'owner' (their message, or their tap on a tile
// of the Board), 'chief', 'teammate' (another bot's message) or 'job' (at its time, "Run now", or a call). null for a run
// that nothing carries on from: a follow-up after teammates' answers, a memory review.
function starterOf(run) {
  if (!run) return null;
  // Only ordered steps pass the persisted review guard in bots.js. Ordinary project work is unchanged.
  if (run.trigger === 'project' && run.dispatchRun && run.dispatchProject) return 'project';
  if (run.startedBy === 'chief') return 'chief';
  if (run.trigger === 'bot') return run.fromBot?.id ? 'teammate' : null;
  if (run.jobId) return ['schedule', 'manual', 'call', 'file'].includes(run.trigger) ? 'job' : null;
  return run.trigger === 'manual' ? 'owner' : null;
}
// What a bot itself proposed in a run, for the owner to approve: a job, a tile of the Board, or a change to its
// instructions. After the yes the bot carries on with the request of that run, where the owner or a teammate
// started it; a job's own run is not repeated for it, and a run the Chief started is not handed back.
const proposed = (ask) => !!ask && (ask.proposal === true || ask.kind === 'proposal' || (ask.kind === 'bot-change' && ask.by === 'bot'));
// The owner wrote, in the chat this run is in: their message to the bot, or their message to a group that gave
// this turn. Not a job's "Run now", not the Chief's task, not a run botdot started, and not a turn in a group that
// a member handed on (`handedBy`, ADR 020): a bot named this one, the owner wrote nothing. Which chat it is in is
// asked beside it (sameChat). Not lib/read.js ownChatMessage, which is the bot's own chat alone.
const ownerWroteThere = (run) => starterOf(run) === 'owner' && !run.continues && !run.handedBy;
// Whether two runs are in one chat: the bot's own, or the same group (`groupId` on a turn there, ADR 018).
const sameChat = (a, b) => (a.groupId || null) === (b.groupId || null);
// A bot whose jobs are all switched off is paused: its face says so (server.js botStates). After a yes that stops
// a job's run from being repeated, and nothing else: what the owner, the Chief or a teammate asked of it carries on.
const paused = (bot) => (bot.jobs || []).length > 0 && !bot.jobs.some((j) => j.enabled);

// The rules of what a yes starts, in one place: the card's `then`, the yes itself and the queued work as it
// starts all ask here, so they cannot disagree. Pure: everything it decides from is handed in.
//   ask: `at` is when it was made, and its `runs` are the runs that wait for it, each with `at`, when it asked
//     (the queued work as it starts hands in the moment since when a message of the owner counts for it:
//     lib/bots.js startQueued); they count from `runsAt` where the card is older than its first run (a changed bot). `chatId`: the Chief chat that asked for it, at
//     `chatAt`, or when the ask was made. A waiting job and a waiting tile are handed in as { chatId, at }.
//     `startsBot`: its yes starts the bot itself also from a run the Chief started (a late yes on an action in a
//     connected app, ADR 010): the Chief gets no turn, so what the owner wrote in its chat does not count.
//   bot: the ask's bot as it is now, or null when it is gone.
//   stopped: { <run id>: the record of that waiting run }; a run that is missing here is no longer found.
//   later: records of the bot's runs that started since the ask was made, or since the oldest waiting run started,
//     and, as { trigger: 'manual', sentAt, startedAt }, each message of the owner that still waits for the bot.
//   chats: { <run id>: { id, title, wroteAt } }, the Chief chat whose reply started that run, and when the owner
//     last wrote in it.
//   chat: where botdot tells the Chief of an answer on what it asked for in `chatId`: that chat, { id, title,
//     wroteAt } (when the owner last wrote in it), or the one it tells in its place when that chat is gone; null
//     when a new chat would be made.
// The Chief carries on with what it asked for in a chat for a week (CARRY_HOURS), and not once the owner wrote in
// that chat after it asked: they have taken it up themselves. It comes first of what carries on.
// Of the runs, nothing carries on when the bot is gone, or a week after the first of them asked. Each then
// carries on unless its record is gone, the owner stopped it, a run already carried on from it, or a later request
// of the owner's, sent after that run asked (its own `at` among the ask's runs) in the chat that run is in (the
// bot's own chat, or the group the run is a turn in, ADR 020), waits for this same card: that request stands for
// what they want now. So of two requests that were refused the same and wait for one card the later carries on, and
// a job's run does not once the owner's request joined its card. A later message that is on no card no longer
// drops the work (ADR 180): the run carries on, with `since`, the ids of what the owner sent there since, so that
// it is told of them and does not do again what they replaced or got done. A run that asks after that message counts for itself, as
// does one the owner's message was sent before it asked, while it was still going. A job runs again once: for the
// latest of its runs, while the job is there, approved and, for a run at its time, switched on (a one-time job is
// gone as its run starts, and still runs), not when it ran again since, and not while the bot is paused: that
// holds for a job's run alone. A run the Chief started needs the
// chat that started it, and carries on once: of the runs it started from one chat only the latest counts, not
// once the Chief was told to start it again (`handedBackAt` on its record), and, where the Chief would get the
// turn, not once the owner wrote in that chat after that run asked (its own `at` among the ask's runs): then they
// have taken the work up there. Counted for each run from the moment it asked itself, not from when the card was
// made: a run can join a card that is older than the owner's request that led to it, and that request, like
// anything they wrote while the run was still going, is not the owner taking up what stopped. Returns what carries on,
// the Chief's own turn first, then the run that asked last:
// [{ who: 'chief', asker: true, chat: { id, title } | null, asked }] and
// [{ run, who: 'owner' | 'chief' | 'teammate' | 'job', at, asked, job?, chat?, since? }]; asked: when it was asked for.
function whatCarriesOn({ ask, bot, stopped = {}, later = [], chats = {}, chat = null, now = Date.now() }) {
  if (!ask) return [];
  const out = [];
  const inChat = ask.chatId ? ask.chatAt || ask.at : null;
  const wroteSince = !!inChat && !!chat && chat.id === ask.chatId && Date.parse(chat.wroteAt) > Date.parse(inChat);
  if (inChat && stillWaits({ at: inChat }, now) && !wroteSince) out.push({ who: 'chief', asker: true, chat: chat ? { id: chat.id, title: chat.title } : null, asked: inChat });
  return [...out, ...runsThatCarryOn({ ask, bot, stopped, later, chats, now }).carry];
}
// The Chief chats in which a run that waits for this ask would carry on, had the owner not written there after
// that run asked: [{ id, title }], each once. A yes changes the setting, and botdot says so there in one line.
// Takes what whatCarriesOn takes.
function chatsTakenUp({ ask, bot, stopped = {}, later = [], chats = {}, now = Date.now() }) {
  return ask ? runsThatCarryOn({ ask, bot, stopped, later, chats, now }).takenUp : [];
}
// The newest first: the run that asked last, and of two that asked in one moment the one that started last.
const newestFirst = (a, b) => String(b.at).localeCompare(String(a.at)) || String(b.run.startedAt).localeCompare(String(a.run.startedAt));
function runsThatCarryOn({ ask, bot, stopped, later, chats, now }) {
  const asked = ask.runsAt || ask.at;
  if (!bot || !ask.runs?.length || !stillWaits({ at: asked }, now)) return { carry: [], takenUp: [] };
  const waiting = ask.runs.map((entry) => ({ run: stopped[entry.id], at: entry.at })).filter((w) => w.run && w.run.botId === bot.id).sort(newestFirst);
  const onCard = new Set(ask.runs.map((entry) => entry.id));
  // Of the runs the Chief started from one chat, the latest is the one that counts, whatever became of it.
  const latestOf = new Map();
  for (const w of waiting) if (starterOf(w.run) === 'chief' && chats[w.run.id] && !latestOf.has(chats[w.run.id].id)) latestOf.set(chats[w.run.id].id, w.run.id);
  const carry = [];
  const takenUp = [];
  for (const { run, at } of waiting) {
    if (run.status === 'stopped' || run.handedBackAt) continue;
    const who = starterOf(run);
    if (!who || later.some((r) => r.continues === run.id)) continue;
    if (proposed(ask) && (who === 'job' || who === 'chief')) continue;
    // What the owner sent the bot after this run asked, in the chat that run is in (ADR 020): what they wrote to a
    // group is about that group, what they wrote in the bot's own chat takes up nothing in a group. A message that
    // waited its turn counts from when it was sent (`sentAt`, ADR 011), not from when its run started.
    // A later request that waits for this same card stands for what they want now, and carries on in its place.
    // Any other later message no longer drops the work (ADR 180): it carries on, and is told what the owner wrote
    // since (`since`), so the bot itself does not do again what that message replaced or already got done.
    const since = later.filter((r) => ownerWroteThere(r) && sameChat(r, run) && Date.parse(r.sentAt || r.startedAt) > Date.parse(at));
    if (since.some((r) => onCard.has(r.id))) continue;
    const found = { run, who, at, asked, ...(since.length ? { since: since.map((r) => r.id) } : {}) };
    if (who === 'job') {
      const job = (bot.jobs || []).find((j) => j.id === run.jobId) || null;
      if (paused(bot) || (job ? !job.approved || (['schedule', 'call', 'file'].includes(run.trigger) && !job.enabled) : !run.oneTime)) continue;
      if (later.some((r) => r.id !== run.id && r.jobId === run.jobId && r.startedAt > run.startedAt)) continue;
      if (job) found.job = job;
    }
    if (who === 'chief') {
      const chat = chats[run.id];
      if (!chat || latestOf.get(chat.id) !== run.id) continue;
      found.chat = { id: chat.id, title: chat.title };
      // The owner wrote in that chat after this run asked: they have taken the work up there themselves.
      if (!ask.startsBot && Date.parse(chat.wroteAt) > Date.parse(at)) { takenUp.push(found.chat); continue; }
    }
    carry.push(found);
  }
  return { carry, takenUp };
}

// `then` of an ask (docs/api.md): one sentence for its card about what a yes starts, from the first of what
// carries on. Nothing when a yes only changes the setting.
const REQUEST_MAX = 80;
function thenOf(found, lang = 'en') {
  const first = found[0];
  if (!first) return null;
  const { run, who } = first;
  // No chat is left to carry on in (the one that asked is gone, and there is no other): a new one is made.
  if (who === 'chief' && !first.chat) return { who: 'chief', text: tr(lang, 'The Chief carries on in a new chat when you allow it.') };
  if (who === 'chief') return { who: 'chief', text: tr(lang, 'The Chief carries on in “{chat}” when you allow it.', { chat: oneLine(first.chat.title) }), chatId: first.chat.id, here: tr(lang, 'The Chief carries on in this chat when you allow it.') };
  if (who === 'job') return { who: 'bot', text: tr(lang, 'It runs “{job}” again when you allow it.', { job: oneLine(first.job?.name || run.jobName) }) };
  if (who === 'teammate') return { who: 'bot', text: tr(lang, "It carries on with {bot}'s request when you allow it.", { bot: oneLine(run.fromBot.name) }) };
  return { who: 'bot', text: tr(lang, 'It carries on with “{request}” when you allow it.', { request: clipTo(oneLine(run.prompt), REQUEST_MAX) }) };
}

module.exports = { permissionWords, actionThen, chiefActionMeta, declineNew, declinedNew, keep, approveChange, overrideOnce, overrideAlways, batchKey, batchesOf, batchTitle, ownYes, roomTooLong, AFTER_WEB_TYPES, afterWebType, afterWebAlways, OVERRIDE_ONCE, OVERRIDE_ALWAYS, actionWords, CHIEF_ACTION_META, DECLINE_NEW, DECLINED_NEW, KEEP, APPROVE_CHANGE, changedWords, keptWords, jobChangeText, tileChangeText, proposed, create, proposalView, updateWords, sizeText, askText, jobText, tileText, listed, appWord, actionPhrase, forEveryBot, grantView, actionRows, actionShown, ACTION_THEN, grantWords, heldPermissions, staleChange, answerWords, starterOf, paused, stillWaits, whatCarriesOn, chatsTakenUp, thenOf, PERMISSIONS, SETTING_ASKS, CONNECT_MODES, CONNECT_HOLD_HOURS, appKey, TOOL_PERMISSION, VAULT_SWITCHES, DECLINE_DAYS, CARRY_HOURS, TEXT_MAX };
