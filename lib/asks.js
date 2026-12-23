// What a bot (or the Chief) asks the owner for and can't give itself: a permission it lacks ("let me
// browse the web"), a skill to install from a link, or a tool to install on the botdot server for one bot
// (tools.js). Each waits in Needs you until the owner says yes or no there; nothing changes before that.
// Kept in the data folder, so a restart doesn't lose one. Here is what every card has in common: keeping it, one card for
// what is asked twice, several of one run on one card, and what carries on after a yes. What each kind of card says and does
// is its own entry in lib/cards/ (ADR 372).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const feed = require('./events');
const { tr } = require('./i18n');
const { KINDS, kindOf } = require('./cards');
const botCards = require('./cards/bot');
const actionCards = require('./cards/actions');
const { VAULT_SWITCHES, saveKey } = require('./cards/passwords');
const { CONNECT_MODES, CONNECT_HOLD_HOURS, appKey, updateWords } = require('./cards/account');
const { TEXT_MAX, oneLine, clipTo, listed, around, appWord, sizeText, actionRows } = require('./cards/words');

const DECLINE_DAYS = 7; // after a no, nobody asks for the same permission for that bot again for a week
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
  // A card for what every bot has now (ADR 268), waiting from before: the list never shows it. Its yes is as good as given:
  // settleGiven() carries on what waited for it, once.
  const given = (a) => !!kindOf(a)?.given?.(a);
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
  const overrideDeclined = (botId, rule, action) => declines().some((d) => d.botId === botId && d.override === actionCards.overrideKey({ rule, action }) && fresh(d));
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

  // ask: { kind, botId|null (the Chief), reason, … }, the rest as its kind has it (lib/cards/).
  // runId: the bot's run that asks (a permission or a skill). The ask keeps it in `runs`, [{ id, at }], oldest
  // first: the runs that wait for the owner's answer and may carry on after a yes (ADR 009). An entry can have
  // `allowed` and `declined`: what the owner already answered of that run's other asks (answered()).

  // Whether a changed bot waits that would give this bot this permission: a run that lacks it joins that card, also in the
  // week after a no to the permission. now: the bot as it is now. A change whose yes would be refused, because its bot
  // changed since (staleChange), gives nothing: the permission gets its own card.
  const changeHolds = (botId, permission, now = null) => load().some(KINDS.permission.standsIn({ botId, permission }, now));

  // One card per grant: while a changed bot that holds a permission waits, a run that asks for that permission
  // joins that card, and a changed bot takes over the permission's own card as it is made (heldPermissions).
  // The runs on a changed bot count from `runsAt`, when the first of them asked: the card itself may be older.
  // chatId: the Chief chat a changed bot or a skill was asked for in (ADR 009). Asked for again there, the card
  // counts from that moment (`chatAt`).
  // bot: the ask's bot as it is now, where the caller has it (a permission).
  function add(ask, { runId = null, bot: now = null } = {}) {
    const kind = kindOf(ask);
    if (!kind) throw new Error(`No such kind of card: ${ask.kind}`);
    const list = load();
    const at = new Date().toISOString();
    const joins = (a, runs, since) => {
      const fresh = runs.filter((r) => !(a.runs || []).some((x) => x.id === r.id));
      if (!fresh.length) return false;
      a.runs = [...(a.runs || []), ...fresh].sort((x, y) => String(x.at).localeCompare(String(y.at))).slice(-RUNS_MAX);
      if (kindOf(a)?.runsCount) a.runsAt = [a.runsAt, since].filter(Boolean).sort()[0];
      return true;
    };
    const holder = kind.standsIn ? list.find(kind.standsIn(ask, now)) : null;
    if (holder) {
      if (runId && joins(holder, [{ id: runId, at }], at)) { save(list); changed(); }
      return holder;
    }
    const same = list.find((a) => a.kind === ask.kind && a.botId === ask.botId && kind.same(a, ask));
    // A changed bot that gives a permission a card already asks for: that card goes, and its runs wait here.
    const takesOver = (a) => {
      const taken = kind.takesOver ? list.filter(kind.takesOver(a)) : [];
      for (const x of taken) { joins(a, x.runs || [], x.at); list.splice(list.indexOf(x), 1); }
      return taken.length > 0;
    };
    if (same) {
      // Asked already: one card is enough. A run that asks for it now waits for it too, and the card may say so.
      let news = !!runId && joins(same, [{ id: runId, at }], at);
      if (ask.chatId && kind.chatCounts) { Object.assign(same, { chatId: ask.chatId, chatAt: at }); news = true; }
      if (kind.again?.(same, ask)) news = true;
      if (takesOver(same)) news = true;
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
    for (const held of (declined && kindOf(a)?.holds?.(a)) || []) {
      const [key, value] = Object.entries(held)[0];
      const kept = declines().filter((d) => fresh(d) && !(d.botId === a.botId && d[key] === value));
      writeDeclines([...kept, { botId: a.botId, ...held, at: new Date().toISOString() }]);
    }
    changed();
    return a;
  }

  // The owner answered `a`, which take() has removed. A run that waited for it may wait for another ask too:
  // that ask keeps this answer for it. Returns the runs that got their last answer with this one, each with
  // everything it was allowed and declined: [{ id, at, allowed, declined, yeses }].
  // allowed and declined are English, for a prompt; `yeses` is the same of what was allowed as data (grantOf), so that botdot
  // can say it to the owner in their language when the last answer comes (#2578). One without words of a kind, or kept before
  // there were `yeses`, has its English text.
  function answered(a, yes) {
    const what = grantWords(a);
    const list = load();
    const done = [];
    let kept = false;
    for (const r of a.runs || []) {
      const allowed = [...(r.allowed || []), ...(yes ? what : [])];
      const declined = [...(r.declined || []), ...(yes ? [] : what)];
      const yeses = [...(r.yeses || (r.allowed || []).map((text) => ({ text }))), ...(yes ? grantOf(a) : [])];
      const elsewhere = list.flatMap((x) => (x.runs || []).filter((e) => e.id === r.id));
      for (const e of elsewhere) { e.allowed = allowed; e.declined = declined; e.yeses = yeses; kept = true; }
      if (!elsewhere.length) done.push({ id: r.id, at: r.at, allowed, declined, yeses });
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
    if (all.some(botCards.mixed)) {
      all = all.map((a) => {
        if (!botCards.mixed(a)) return a;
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

// What a card shows, as data the apps only draw (ADR 003). botName: the bot as it is called now. appName: an
// app's name by its slug, where the server knows it. short: for the feed's entry, where a connected-app action
// has the start of its rows and says where it was cut. lang: the language it is drawn in (ADR 108); a bot's or the
// Chief's own words in it (a reason, a rule, a summary) stay as they wrote them.
function proposalView(a, botName = a.botName || 'this bot', { appName = appWord, short = false, lang = 'en', botNameOf = () => null, now = Date.now() } = {}) {
  return kindOf(a)?.view(a, { botName, appName, short, lang, botNameOf, now }) || {};
}

// ---------- the line a notification shows ----------

// What waits for the owner, as one line that can stand under the bot's name: `text` of every ask and of every
// waiting job and tile (docs/api.md). Worded here, beside the cards, and only shown by the apps. A line never
// holds a script or an argument of an action, and never more than TEXT_MAX characters.
// The line of an ask. appName: an app's name by its slug, where the server knows it. lang: the language the line is said in (ADR 108).
function askText(a, { appName = () => null, lang = 'en' } = {}) {
  return kindOf(a)?.text(a, { appName, lang }) || '';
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
  if (kindOf(a)?.alone) return null;
  const run = a.botId ? runOf(a) : null;
  if (run) return `run-${run}`;
  return a.chatId ? `chat-${a.chatId}` : null;
}
// A yes that "Allow all" never gives (`own`, lib/cards/index.js). Its no is given with "Decline all" as any other.
const ownYes = (a) => !!kindOf(a)?.own?.(a);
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
// lang: the language to say it to the owner in; the bots and the Chief read the English.
function grantWords(a, lang = 'en') {
  // What a bot proposed in a run and the owner answered (a job, a tile, its instructions): in the words it was handed in.
  if (a.kind === 'proposal') return a.words || [];
  return kindOf(a)?.grants?.(a, lang) || [];
}
// What a bot proposed in a run, for the owner in another language than English; v: { name } or { title }, and an `address`.
// Where the bot is told more (a call's address, where a key is), the owner has that on the job's page.
const PROPOSED = {
  addJob: (lang, v) => tr(lang, 'add the job “{name}”', v),
  addScript: (lang, v) => tr(lang, 'add the script “{name}”', v),
  changeJob: (lang, v) => tr(lang, 'change the job “{name}”', v),
  changeScript: (lang, v) => tr(lang, 'change the script “{name}”', v),
  callsJob: (lang, v) => tr(lang, 'let the job “{name}” take calls', v),
  callsScript: (lang, v) => tr(lang, 'let the script “{name}” take calls', v),
  signedJob: (lang, v) => tr(lang, 'let the job “{name}” take signed calls', v),
  signedScript: (lang, v) => tr(lang, 'let the script “{name}” take signed calls', v),
  notifyJob: (lang, v) => tr(lang, 'tell {address} when a run of the job “{name}” ends', v),
  notifyScript: (lang, v) => tr(lang, 'tell {address} when a run of the script “{name}” ends', v),
  tile: (lang, v) => tr(lang, 'put the tile “{title}” on your Board', v),
};
// What a yes gave, as data to word later in the owner's language: the ask without what no word is made of (its runs, its
// reason, the text of a changed field). What a bot proposed is kept as its words, and as data (`did`, PROPOSED).
function grantOf(a) {
  if (a.kind === 'proposal') return (a.words || []).map((text, i) => ({ text, ...(a.did?.[i] ? { did: a.did[i] } : {}) }));
  if (!grantWords(a).length) return [];
  const { kind, by, asked, name, app, permission, action, rule, always, vaultSwitch, loginName, target, path: file } = a;
  return [{
    kind, by, asked, name, app, permission, action, rule, always, vaultSwitch, loginName, target, path: file,
    ...(a.bots ? { bots: a.bots.map((b) => ({ name: b.name })) } : {}),
    ...(a.entries ? { entries: a.entries.map((e) => ({ name: e.name })) } : {}),
    ...(a.skill ? { skill: { name: a.skill.name } } : {}),
    ...(a.changes ? { changes: Object.fromEntries(Object.entries(a.changes).map(([field, v]) => [field, field === 'allowedTools' ? v : true])), before: { allowedTools: a.before?.allowedTools || [] } } : {}),
  }];
}
// Everything a run was allowed (`yeses` of answered()), in `lang`.
const allowedWords = (yeses, lang) => (yeses || []).flatMap((y) => (y.text ? [lang !== 'en' && Object.hasOwn(PROPOSED, y.did?.line) ? PROPOSED[y.did.line](lang, y.did) : y.text] : grantWords(y, lang)));

// The owner's answer on what the Chief asked for in a chat, as botdot says it there (ADR 009), in `lang`: whole sentences,
// { approved, declined, done }. done: one plain line of what is true after a yes, which the Chief is told as well (in English).
// Of a changed bot or a skill (an ask), a script job ({ job }) or a Board tile ({ tile }), and of a permission that a run the
// Chief started asked for. botName: the bot as it is called now.
function answerWords(thing, { botName, appName = appWord, lang = 'en' } = {}) {
  const name = (s) => clipTo(oneLine(s), 60);
  const bot = botName || tr(lang, 'the bot');
  const kind = kindOf(thing);
  if (kind?.done) return kind.done(thing, { botName: bot, appName, name, lang });
  if (thing.job) return jobAnswer(thing, { name: name(thing.job.name), bot }, lang);
  if (thing.tile) {
    const v = { title: name(thing.tile.title) };
    return thing.change
      ? { approved: tr(lang, 'Approved: the change to the tile “{title}” on your Board.', v), declined: tr(lang, 'Declined: the change to the tile “{title}” on your Board.', v), done: tr(lang, '“{title}” on your Board is changed now.', v) }
      : { approved: tr(lang, 'Approved: the tile “{title}” on your Board.', v), declined: tr(lang, 'Declined: the tile “{title}” on your Board.', v), done: tr(lang, '“{title}” is on your Board now.', v) };
  }
  const what = tr(lang, 'its settings');
  return { approved: tr(lang, 'Approved: {what} for {bot}.', { what, bot }), declined: tr(lang, 'Declined: {what} for {bot}.', { what, bot }), done: tr(lang, 'Changed {bot}: {what}.', { bot, what }) };
}
// The same of a job or a script. v: { name, bot }.
function jobAnswer(thing, v, lang) {
  const script = thing.job.kind === 'script';
  // A notify address approved (#37): the Chief writes where the secret is next. With a call too, the call's words.
  if (thing.change && thing.notifyOn && !thing.callOn) {
    const n = { ...v, address: thing.notifyOn };
    return script
      ? { approved: tr(lang, 'Approved: telling {address} when a run of the script “{name}” of {bot} ends.', n), declined: tr(lang, 'Declined: telling {address} when a run of the script “{name}” of {bot} ends.', n), done: tr(lang, "The script “{name}” of {bot} tells {address} when a run ends now. Its signing secret is in Passwords; use job_call for the item's name.", n) }
      : { approved: tr(lang, 'Approved: telling {address} when a run of the job “{name}” of {bot} ends.', n), declined: tr(lang, 'Declined: telling {address} when a run of the job “{name}” of {bot} ends.', n), done: tr(lang, "The job “{name}” of {bot} tells {address} when a run ends now. Its signing secret is in Passwords; use job_call for the item's name.", n) };
  }
  // A signed call (#37): its secret, not a key.
  if (thing.change && thing.callOn && thing.callMode === 'signed') {
    return script
      ? { approved: tr(lang, 'Approved: signed calls to the script “{name}” of {bot}.', v), declined: tr(lang, 'Declined: signed calls to the script “{name}” of {bot}.', v), done: tr(lang, "The script “{name}” of {bot} takes signed calls now. Its secret is in Passwords; use job_call for its address and the item's name.", v) }
      : { approved: tr(lang, 'Approved: signed calls to the job “{name}” of {bot}.', v), declined: tr(lang, 'Declined: signed calls to the job “{name}” of {bot}.', v), done: tr(lang, "The job “{name}” of {bot} takes signed calls now. Its secret is in Passwords; use job_call for its address and the item's name.", v) };
  }
  // A call turned on (ADR 026): the Chief writes the call address and where the key is next.
  if (thing.change && thing.callOn) {
    return script
      ? { approved: tr(lang, 'Approved: calls to the script “{name}” of {bot}.', v), declined: tr(lang, 'Declined: calls to the script “{name}” of {bot}.', v), done: tr(lang, "The script “{name}” of {bot} takes calls now. Its key is in Passwords; use job_call for its address and the item's name.", v) }
      : { approved: tr(lang, 'Approved: calls to the job “{name}” of {bot}.', v), declined: tr(lang, 'Declined: calls to the job “{name}” of {bot}.', v), done: tr(lang, "The job “{name}” of {bot} takes calls now. Its key is in Passwords; use job_call for its address and the item's name.", v) };
  }
  if (thing.change) {
    return script
      ? { approved: tr(lang, 'Approved: the change to the script “{name}” of {bot}.', v), declined: tr(lang, 'Declined: the change to the script “{name}” of {bot}.', v), done: tr(lang, 'The script “{name}” of {bot} is changed now.', v) }
      : { approved: tr(lang, 'Approved: the change to the job “{name}” of {bot}.', v), declined: tr(lang, 'Declined: the change to the job “{name}” of {bot}.', v), done: tr(lang, 'The job “{name}” of {bot} is changed now.', v) };
  }
  return script
    ? { approved: tr(lang, 'Approved: the script “{name}” for {bot}.', v), declined: tr(lang, 'Declined: the script “{name}” for {bot}.', v), done: tr(lang, '{bot} has the script “{name}” now.', v) }
    : { approved: tr(lang, 'Approved: the job “{name}” for {bot}.', v), declined: tr(lang, 'Declined: the job “{name}” for {bot}.', v), done: tr(lang, '{bot} has the job “{name}” now.', v) };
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

module.exports = {
  KINDS, kindOf, create, proposalView, askText, grantWords, allowedWords, answerWords, batchKey, batchesOf, batchTitle, ownYes,
  jobText, tileText, jobChangeText, tileChangeText, declineNew, declinedNew, keep, approveChange, changedWords, keptWords, DECLINE_NEW, DECLINED_NEW, KEEP, APPROVE_CHANGE,
  proposed, starterOf, paused, stillWaits, whatCarriesOn, chatsTakenUp, thenOf, DECLINE_DAYS, CARRY_HOURS,
  // What a kind's own file knows and others ask for.
  PERMISSIONS: botCards.PERMISSIONS, TOOL_PERMISSION: botCards.TOOL_PERMISSION, SETTING_ASKS: botCards.SETTING_ASKS, permissionWords: botCards.permissionWords, heldPermissions: botCards.heldPermissions, staleChange: botCards.staleChange,
  AFTER_WEB_TYPES: actionCards.AFTER_WEB_TYPES, afterWebType: actionCards.afterWebType, afterWebAlways: actionCards.afterWebAlways, chiefActionMeta: actionCards.chiefActionMeta, CHIEF_ACTION_META: actionCards.CHIEF_ACTION_META,
  actionWords: actionCards.actionWords, actionPhrase: actionCards.actionPhrase, forEveryBot: actionCards.forEveryBot, grantView: actionCards.grantView,
  roomTooLong: actionCards.roomTooLong,
  VAULT_SWITCHES, CONNECT_MODES, CONNECT_HOLD_HOURS, appKey, updateWords,
  TEXT_MAX, listed, appWord, sizeText, actionRows,
};
