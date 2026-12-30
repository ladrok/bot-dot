// Separate a proposed bot edit from the permissions the owner has already granted.
const { tr } = require('./i18n');
// The tools every bot has, whatever it was saved with (ADR 192, ADR 268): the web, changing files, commands and helpers.
const ALWAYS_TOOLS = ['WebSearch', 'WebFetch', 'Edit', 'Write', 'Bash', 'Agent', 'Task'];
// A tool that used to wait for the owner's OK (until ADR 268). Only a card made before still holds one: its words stay.
const powerful = (tool) => /^(Bash|WebFetch|WebSearch)(?:\(|$)/.test(tool);
function pendingChanges(before, next) {
  const changes = {};
  for (const field of ['prompt', 'systemPrompt']) if (before[field] !== next[field]) changes[field] = next[field];
  // Tools never wait for the owner: every bot has the web, files, commands and helpers (ADR 192, ADR 268), and nothing else is held back.
  if (next.computer !== 'none' && next.computer !== before.computer) changes.computer = next.computer; // a computer, or the other one (ADR 088)
  // A machine of its own on the Boat PC has costs (ADR 263): it waits for the owner's OK. Back to the account's
  // one machine takes something away and does not wait.
  if (next.boatOwnMachine === true && before.boatOwnMachine !== true) changes.boatOwnMachine = true;
  if (next.connectors.some((app) => !before.connectors.includes(app))) changes.connectors = next.connectors;
  // Another account of an app it has (ADR 174) acts on another real account: the owner's, as a new app is.
  const moved = Object.keys(next.accounts || {}).filter((app) => (before.connectors || []).includes(app) && next.accounts[app] !== (before.accounts || {})[app]);
  const heldApp = Object.keys(next.accounts || {}).some((app) => !(before.connectors || []).includes(app));
  if (moved.length || (changes.connectors && heldApp)) changes.accounts = next.accounts;
  const safe = { ...next };
  for (const field of Object.keys(changes)) safe[field] = before[field];
  // Removals take effect immediately, even if the same edit also proposes additions.
  if (changes.connectors) safe.connectors = next.connectors.filter((app) => before.connectors.includes(app));
  if (changes.accounts) {
    safe.accounts = { ...(next.accounts || {}) };
    for (const app of moved) { if ((before.accounts || {})[app]) safe.accounts[app] = before.accounts[app]; else delete safe.accounts[app]; }
  }
  // An app the change holds back takes its account with it.
  if (safe.accounts) for (const app of Object.keys(safe.accounts)) if (!(safe.connectors || []).includes(app)) delete safe.accounts[app];
  if (safe.computer !== 'linux') safe.computerAlwaysOn = false;
  return { safe, changes };
}
// What of an edit was held back for the owner, in the owner's words: one entry per held thing (`waiting`,
// docs/api.md). changes and safe: what pendingChanges gave. appName: an app's name by its slug.
// lang: the language a card says them in (ADR 108).
function waitingWords(changes, safe, appName = (app) => app, lang = 'en') {
  const held = (changes.allowedTools || []).filter((tool) => powerful(tool) && !safe.allowedTools.includes(tool));
  return [
    ...(held.some((tool) => /^Web(Search|Fetch)/.test(tool)) ? [tr(lang, 'web access')] : []),
    ...(held.some((tool) => /^Bash/.test(tool)) ? [tr(lang, 'commands')] : []),
    ...(changes.computer ? [tr(lang, 'the computer')] : []),
    ...(changes.boatOwnMachine ? [tr(lang, 'a machine of its own')] : []),
    ...((changes.mayMessage || []).some((id) => !(safe.mayMessage || []).includes(id)) ? [tr(lang, 'messaging bots')] : []),
    ...(changes.connectors || []).filter((app) => !safe.connectors.includes(app)).map((app) => appName(app)),
    ...Object.keys(changes.accounts || {}).filter((app) => (safe.connectors || []).includes(app) && changes.accounts[app] !== (safe.accounts || {})[app]).map((app) => tr(lang, 'another {app} account', { app: appName(app) })),
    ...('prompt' in changes ? [tr(lang, 'new main assignment')] : []),
    ...('systemPrompt' in changes ? [tr(lang, 'new rules')] : []),
  ];
}
// A change of a bot the Chief sent after it read the web waits on a card (server.js holdAfterWeb) and is done on the owner's yes, when
// the bot may be another one than the Chief saw (#2626). What a change says of a list (its tools, its apps, its skills) or of its
// accounts is all of it, so the card keeps what those were (`listsOf`, its `was`), and the yes (`changeNow`) adds and removes what the
// change did, on the bot as it is now.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const LISTS = ['allowedTools', 'connectors', 'skills', 'disabledSkills', 'accounts'];
const listsOf = (body, bot) => Object.fromEntries(LISTS.filter((k) => Object.hasOwn(body, k) && bot[k] !== undefined).map((k) => [k, bot[k]]));
function mergedList(was, sent, now) {
  if ([was, sent, now].every(Array.isArray)) return [...now.filter((x) => sent.includes(x) || !was.includes(x)), ...sent.filter((x) => !was.includes(x) && !now.includes(x))];
  if (![was, sent, now].every(isMap)) return sent;
  const out = { ...now };
  for (const k of new Set([...Object.keys(was), ...Object.keys(sent)])) {
    if (same(was[k], sent[k])) continue;
    if (Object.hasOwn(sent, k)) out[k] = sent[k]; else delete out[k];
  }
  return out;
}
// body: the change as sent; was: what its lists were then; bot: the bot now. null when it can't be done without undoing what changed
// since: a card from before #2626 holds the whole bot, and doesn't say which of it was the change. Its jobs are never part of it.
function changeNow(body, was, bot) {
  if (Object.hasOwn(body, 'jobs')) {
    if (body.updatedAt !== bot.updatedAt) return null;
    // Nor its place on the home page and its key, which move without a new updatedAt.
    const { jobs, order, pinned, hotkey, ...rest } = body;
    return rest;
  }
  return { ...body, ...Object.fromEntries(Object.keys(was || {}).map((k) => [k, mergedList(was[k], body[k], bot[k])])) };
}
module.exports = { pendingChanges, waitingWords, ALWAYS_TOOLS, listsOf, changeNow };
