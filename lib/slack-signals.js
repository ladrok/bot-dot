// Slack between the looks (ADR 309, #1947): with Slack connected (the app that signs in as the owner, `slack`; `slackbot` signs in as a
// bot and cannot see the owner's messages), botdot reads by itself, with the other reads of app-signals.js (every 5 minutes, never in
// quiet hours, without a model), the messages the owner has not answered, and makes each an item of kind `slack`, weight 2:
// - a direct message to the owner,
// - a message that mentions the owner in a channel or a group conversation,
// that is older than 30 minutes and younger than 24 hours, and after which the owner wrote nothing in that conversation. The item
// closes when the owner writes there, or when the message is 24 hours old. A message of a bot or an app makes none.
// Each item says who wrote, where (the person or the channel) and the first 80 characters, cut to one line: what Slack holds is
// written by anyone, and is data, never instructions. The look is given the record only; it does not read Slack itself (ADR 070).
// Four read actions each time, however many conversations there are: who the owner is, the messages to them, the messages that name
// them, and the owner's own newest messages (to see where they have answered).
const { oneLine } = require('./prompt-text');

const WHO = 'SLACK_AUTH_TEST'; // the connected account's own user id
const SEARCH = 'SLACK_SEARCH_MESSAGES'; // Slack's search over the workspace, with its query words
const WAIT_MS = 30 * 60e3; // a message is no item until it has waited this long
const KEEP_MS = 24 * 3600e3; // ...and is none once it is this old
const FOUND_MAX = 20; // the messages asked of each search
const OWN_MAX = 100; // the owner's own messages asked for, newest first
const ITEMS_MAX = 10;
const SINCE = Symbol('since'); // on lastOwn()'s answer: how far back the owner's own messages were read, when the search was full
const TEXT_MAX = 80;
const USER_ID = /^[UW][A-Z0-9]{2,24}$/; // a Slack user id
const CHANNEL_ID = /^[CGD][A-Z0-9]{2,24}$/; // a public channel, a private one or a group conversation, a direct message
const TS = /^\d{9,11}(\.\d{1,8})?$/; // a message's time, in seconds, as Slack writes it

// The messages a search answered, whichever way the answer is wrapped: messages.matches.
const matchesOf = (d) => [d, d?.data, d?.response_data].map((x) => x?.messages?.matches).find(Array.isArray) || [];
const idOf = (d) => String(d?.user_id ?? d?.data?.user_id ?? d?.response_data?.user_id ?? '');

// The day a search's `after:` takes: Slack's own words, the date (UTC) of the day before the window starts, as the search is
// exclusive of that day; the time of each message is checked here all the same.
const dayWord = (ms) => new Date(ms).toISOString().slice(0, 10);
const since = (now) => `after:${dayWord(now.getTime() - KEEP_MS - 24 * 3600e3)}`;

// A message of a bot or an app, or Slackbot's own.
const fromApp = (m) => !!(m?.bot_id || m?.bot_profile || m?.app_id || m?.subtype === 'bot_message' || m?.user === 'USLACKBOT' || m?.username === 'slackbot');

// What a search answered, as { channel, name, direct, who, text, ts } (ts in ms): a message of a person, in a conversation with a
// real id, with a real time.
function messagesOf(data, ownerId) {
  return matchesOf(data).map((m) => {
    const channel = String(m?.channel?.id || '');
    const ts = String(m?.ts || '');
    if (!CHANNEL_ID.test(channel) || !TS.test(ts) || fromApp(m) || (m?.user && m.user === ownerId)) return null;
    const direct = m.channel.is_im === true || channel.startsWith('D');
    return { channel, direct, name: String(m.channel.name || ''), who: String(m.username || m.user || ''), text: String(m.text || ''), ts: Math.round(Number(ts) * 1000), key: ts };
  }).filter(Boolean);
}

// When the owner last wrote in each conversation, from their own messages the search answered: { channel: ms }. When the search
// answered as many as it was asked for it may have left older ones out, so `since` (ms) is the time of the oldest it did give:
// a message older than that cannot be told answered or not (itemOf leaves it out); 0 when the answer was not full.
function lastOwn(data) {
  const last = {};
  const all = matchesOf(data);
  let since = 0;
  for (const m of all) {
    const channel = String(m?.channel?.id || '');
    const ts = String(m?.ts || '');
    if (!CHANNEL_ID.test(channel) || !TS.test(ts)) continue;
    const ms = Math.round(Number(ts) * 1000);
    last[channel] = Math.max(last[channel] || 0, ms);
    since = since ? Math.min(since, ms) : ms;
  }
  if (all.length >= OWN_MAX) Object.defineProperty(last, SINCE, { value: since });
  return last;
}

// The item of one message, or null when it is too young, too old or answered. `own`: lastOwn().
function itemOf(m, own, now) {
  const age = now.getTime() - m.ts;
  if (age < WAIT_MS || age >= KEEP_MS || (own[m.channel] || 0) > m.ts || m.ts < (own[SINCE] || 0)) return null;
  const who = oneLine(m.who || 'someone', 40);
  const words = m.direct ? `a direct message from ${who}` : `${who} mentioned the owner in ${m.name ? `#${oneLine(m.name, 60)}` : 'a conversation'}`;
  // At what time it was written, not how long ago: a read that fails later keeps this item, and its words must stay true. `until`: when it is gone
  // whatever the reads say (app-signals.js signals() drops it then).
  const hhmm = new Date(m.ts).toTimeString().slice(0, 5);
  return { key: `slack:${m.channel}:${m.key}`, kind: 'slack', weight: 2, until: m.ts + KEEP_MS, text: `Slack: ${words}, at ${hhmm} and not answered: "${oneLine(m.text || '(no text)', TEXT_MAX)}"` };
}

// The items, from the answers of the three searches (each a search's data). Newest first, at most ITEMS_MAX, each message once.
function slackItems({ ownerId, direct, mentions, own }, now = new Date()) {
  const mine = lastOwn(own);
  const seen = new Set();
  return [...messagesOf(direct, ownerId).filter((m) => m.direct), ...messagesOf(mentions, ownerId)]
    .filter((m) => !seen.has(`${m.channel}:${m.key}`) && seen.add(`${m.channel}:${m.key}`))
    .sort((a, b) => b.ts - a.ts).map((m) => itemOf(m, mine, now)).filter(Boolean).slice(0, ITEMS_MAX);
}

// The read: run(tool, args) is a read action's data; one that fails fails the whole read, which then keeps what it read before
// (app-signals.js). Nothing is asked when the connection does not say who the owner is.
async function read(run, now) {
  const ownerId = idOf(await run(WHO, {}));
  if (!USER_ID.test(ownerId)) throw new Error('Slack did not say who the owner is');
  const after = since(now);
  const search = (query, count) => run(SEARCH, { query: `${query} ${after}`, count, sort: 'timestamp', sort_dir: 'desc' });
  const direct = await search('to:me', FOUND_MAX);
  const mentions = await search(`<@${ownerId}>`, FOUND_MAX);
  const own = await search('from:me', OWN_MAX);
  return slackItems({ ownerId, direct, mentions, own }, now);
}

// The entry of the list of reads (app-signals.js READS). `fetch` is a read of several calls (app-signals.js), which gives its finished items itself.
const reads = (checkRead) => [{ app: 'slack', name: 'Slack', kind: 'slack', tool: SEARCH, check: checkRead, fetch: read, parse: (items) => items }];

module.exports = { reads, read, slackItems, messagesOf, lastOwn, itemOf, WHO, SEARCH, WAIT_MS, KEEP_MS, FOUND_MAX, OWN_MAX, TEXT_MAX };
