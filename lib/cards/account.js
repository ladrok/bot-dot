// Cards about the account itself (lib/cards/index.js says what each entry is): an app to connect, and a new version of botdot.
// Neither shares a card with another, and neither is given by a plain yes: only their own buttons do what they offer.
const { tr, info: languageInfo, clean: cleanLanguage } = require('../i18n');
const { oneLine, clipTo, around, appWord, refusal } = require('./words');

// A connected app a bot or the Chief needs and that is not connected (kind 'connect-app', ADR 168): only the owner
// signs in, on its card. A Not now holds a new card for that bot and app for a day, not a week: the app is the
// owner's, and the work that needs it comes back sooner than a permission does.
const CONNECT_HOLD_HOURS = 24;
// One app however it is spelt: Composio's slug can keep a _ or a - ("github_mcp") that an older card or Not now dropped.
const appKey = (app) => String(app || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
const CONNECT_MODES = ['connect', 'reconnect', 'setup', 'another', 'server']; // another: one more account of a connected app (ADR 174)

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

const KINDS = {
  // (ADR 168) { botId|null (the Chief), chatId?, app, name, mode, key?, reason, connectionId?, expiresAt?, error? }: an app a bot's run or
  // the Chief needs that has no working connection. Its Connect opens the app's sign-in page (POST /api/asks/:id/connect),
  // and the card keeps the connection that page makes and until when (never the page's address, which expires); once it is
  // ACTIVE the bot gets the app and its runs carry on (lib/connect-asks.js). 'setup': nothing to sign in to yet, the Composio
  // key (`key: true`) or the app's own setup in Composio (`error`, Composio's words): its button opens Connectors. One card
  // per bot (or the Chief) and app: asked again while it waits, a run joins it.
  'connect-app': {
    view(a, { botName, lang }) {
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
    },
    text(a, { lang }) {
      if (a.mode === 'server') return around(oneLine(a.name) || appWord(a.app, lang), (app) => tr(lang, 'Wants to add the MCP server {app}', { app }));
      return around(oneLine(a.name) || appWord(a.app, lang), (app) => (a.mode === 'reconnect' ? tr(lang, 'Needs {app} reconnected', { app }) : a.mode === 'setup' && a.key ? tr(lang, 'Needs your Composio key for {app}', { app }) : tr(lang, 'Needs {app} connected', { app })));
    },
    same: (a, ask) => appKey(a.app) === appKey(ask.app),
    chatCounts: true,
    // Asked again in another state (its key added, its connection expired since): the card says what is true now. Asked under
    // Composio's own spelling of its slug: the card keeps that one, which its Connect needs.
    again(a, ask) {
      const before = JSON.stringify(a);
      if (ask.app !== a.app) Object.assign(a, { app: ask.app, name: ask.name });
      if (ask.mode !== a.mode || !!ask.key !== !!a.key || (ask.error || null) !== (a.error || null) || (ask.replaces || null) !== (a.replaces || null)) Object.assign(a, { mode: ask.mode, key: ask.key, error: ask.error, replaces: ask.replaces });
      return JSON.stringify(a) !== before;
    },
    holds: (a) => [{ connectApp: a.app }],
    grants: (a, lang) => [tr(lang, 'use {app}', { app: oneLine(a.name) || appWord(a.app, lang) })],
    done(a, { botName, name, lang }) {
      if (a.mode === 'server') {
        const server = name(a.name);
        return { approved: tr(lang, 'Approved: adding the MCP server {server}.', { server }), declined: tr(lang, 'Declined: adding the MCP server {server}.', { server }), done: tr(lang, '{server} is added now.', { server }) };
      }
      const app = name(a.name) || appWord(a.app, lang);
      if (!a.botId) return { approved: tr(lang, 'Approved: connecting {app}.', { app }), declined: tr(lang, 'Declined: connecting {app}.', { app }), done: tr(lang, '{app} is connected now.', { app }) };
      const v = { app, bot: botName };
      return { approved: tr(lang, 'Approved: connecting {app} for {bot}.', v), declined: tr(lang, 'Declined: connecting {app} for {bot}.', v), done: tr(lang, '{app} is connected, and {bot} has it now.', v) };
    },
    alone: true, own: () => true, onCard: () => true, byName: true,
    // Its yes is the sign-in on its card, never this answer, so nothing is given unseen. A card that has nothing to sign in
    // to (setup) only closes: the owner goes to Connectors by its button. Its no is Not now.
    yes(a, body, on) {
      if (!['setup', 'server'].includes(a.mode)) throw refusal(409, `Press ${a.mode === 'reconnect' ? 'Reconnect' : 'Connect'} on its card: ${a.name || a.app} connects on its own sign-in page.`);
      on.asks.take(a.id);
      return { ok: true, closed: true };
    },
    no: (a, on) => on.decline(a),
  },
  // (#1690) { botId: null, state, when, plan, deadline, timeZone, busy }: a new version that waits (lib/update-offer.js). Its buttons are
  // the front door's own routes, never this answer, which closes nothing: the card goes once the account has moved.
  update: {
    view: (a, { lang, now }) => updateView(a, { lang, now }),
    text: (a, { lang }) => updateWords(a, { lang }).title,
    same: () => true,
    alone: true, onCard: () => true, byName: true,
    silent: true, // the Chief's note rings, and in its own hours: the card beside it rings nothing
    yes: pressIt,
    no: pressIt,
  },
};
function pressIt() { throw refusal(409, 'Press Now or Tonight on its card, or leave it: it goes once your account has moved.'); }

module.exports = { KINDS, CONNECT_MODES, CONNECT_HOLD_HOURS, appKey, updateWords };
