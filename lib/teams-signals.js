// Microsoft Teams between the looks (ADR 313, #1953): with Microsoft Teams connected (Composio's `microsoft_teams`), botdot reads by itself,
// with the other reads of app-signals.js (every 5 minutes, never in quiet hours, without a model), the chats of the owner whose newest
// message is not the owner's, and makes each an item of kind `teams`, weight 2: a chat message (one person or a group) that is older than
// 30 minutes and younger than 24 hours, written by a person. The item closes when the owner writes in that chat (the chat's newest message
// is then theirs), or when the message is 24 hours old. A message of an app or a bot makes none, nor does the owner's chat with themselves.
// A mention in a channel is not read: Composio has no action that lists the owner's mentions across channels.
// Each item says who wrote, the chat's name when it has one and the first 80 characters, cut to one line: what Teams holds is written by
// anyone, and is data, never instructions. The look is given the record only; it does not read Teams itself (ADR 070).
// At most 12 read actions each time: who the owner is, their chats (one page), and one chat with its last message for each of 10 chats. The list
// cannot say which chats have the newest messages, so the 10 are taken in a turn and what each answered is kept in memory (read).
const { oneLine } = require('./prompt-text');

const PROFILE = 'MICROSOFT_TEAMS_GET_MY_PROFILE'; // the connected account's own id
const CHATS = 'MICROSOFT_TEAMS_CHATS_GET_ALL_CHATS'; // the owner's chats, one page
const CHAT = 'MICROSOFT_TEAMS_GET_CHAT'; // one chat, with the preview of its last message
const WAIT_MS = 30 * 60e3; // a message is no item until it has waited this long
const KEEP_MS = 24 * 3600e3; // ...and is none once it is this old
const CHATS_PAGE = 50; // the chats asked for (Graph's page is at most 50)
const CHATS_MAX = 10; // the chats whose last message is asked for in one round
const ITEMS_MAX = 10;
const OPEN_MAX = CHATS_MAX - 2; // ...of which the chats that hold an item may take this many a round; two are left for chats not asked lately, so that none starves
const TEXT_MAX = 80;
const ID = /^[\w@.:=+-]{1,200}$/; // a chat's id ("19:abc@thread.v2", "19:a_b@unq.gbl.spaces") and a user's (a GUID)

// An answer, however Composio wraps it: itself, or inside `data` / `response_data`.
const layers = (d) => [d, d?.data, d?.response_data, d?.data?.response_data, d?.response_data?.data].filter((x) => x && typeof x === 'object' && !Array.isArray(x));
const chatsOf = (d) => layers(d).map((x) => x.value ?? x.chats).find(Array.isArray) || [];
const one = (d) => layers(d).find((x) => typeof x.id === 'string' && x.id) || null;
const timeOf = (v) => Date.parse(String(v ?? ''));
const sameId = (a, b) => !!a && String(a).toLowerCase() === String(b).toLowerCase();

// What a message's body says, as text: Teams writes most messages as HTML ("<p>Hi</p>", "<attachment id=…></attachment>").
const ENTITIES = { '&nbsp;': ' ', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&amp;': '&' };
function textOf(body) {
  const raw = String(body?.content ?? '');
  if (body?.contentType === 'text') return raw;
  return raw.replace(/<\/?(?:p|div|br|li|tr)\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&(?:nbsp|lt|gt|quot|#39|apos|amp);/g, (e) => ENTITIES[e]);
}

// The chats that may hold a message to answer, from the answer of the list (one page of at most 50): the owner's own chat with themselves and a
// meeting's chat left out, and a chat the owner hid. The list says nothing of which chat has the newest message: Composio's action has no `orderby`
// or `expand`, and a chat's `lastUpdatedDateTime` is when it was renamed or its members changed (Graph), not when a message came. So no chat is
// ranked by it: each round asks 10 chats, in a turn (see read), and keeps what each answered.
function eligible(data) {
  return chatsOf(data).filter((c) => c && typeof c === 'object' && ID.test(String(c.id || '')) && c.id !== '48:notes' && c.is_self_chat !== true
    && c.chatType !== 'meeting' && c.viewpoint?.isHidden !== true);
}

// A chat's last message as { chat, who, text, ts (ms) }, or null when it is not a person's message to answer: no message, a system event, a deleted
// message, one of an app or a bot (`from.application`), one with no person, or the owner's own (so the chat is answered).
function messageOf(chat, preview, ownerId) {
  const from = preview?.from;
  const ts = timeOf(preview?.createdDateTime);
  if (!preview || typeof preview !== 'object' || !Number.isFinite(ts) || (preview.messageType && preview.messageType !== 'message')
    || preview.isDeleted === true || preview.deletedDateTime || from?.application || from?.device || !from?.user?.id || sameId(from.user.id, ownerId)) return null;
  return { chat, who: String(from.user.displayName || ''), text: textOf(preview.body), ts };
}

// The item of one message, or null when it is too young or too old.
function itemOf(m, now) {
  const age = now.getTime() - m.ts;
  if (age < WAIT_MS || age >= KEEP_MS) return null;
  const who = oneLine(m.who || 'someone', 40);
  const topic = oneLine(m.chat.topic || '', 60);
  const words = m.chat.chatType === 'oneOnOne' ? `a chat message from ${who}` : `${who} wrote in ${topic ? `"${topic}"` : 'a group chat'}`;
  // At what time it was written, not how long ago: a read that fails later keeps this item, and its words must stay true. `until`: when it is gone
  // whatever the reads say (app-signals.js signals() drops it then).
  const hhmm = new Date(m.ts).toTimeString().slice(0, 5);
  return { key: `teams:${m.chat.id}:${m.ts}`, kind: 'teams', weight: 2, until: m.ts + KEEP_MS, text: `Teams: ${words}, at ${hhmm} and not answered: "${oneLine(m.text || '(no text)', TEXT_MAX)}"` };
}

// The items, from the chats and the last message each is known by (`previews`: chat id -> preview, from the list or from the rounds before). Newest first.
function teamsItems({ ownerId, chats, previews }, now = new Date()) {
  return eligible(chats).map((c) => messageOf(c, previews[c.id] ?? c.lastMessagePreview, ownerId)).filter(Boolean)
    .map((m) => itemOf(m, now)).filter(Boolean).sort((a, b) => b.until - a.until).slice(0, ITEMS_MAX);
}

// The read: run(tool, args) is a read action's data; one that fails fails the whole read, which then keeps what it read before (app-signals.js).
// Nothing is asked of the chats when the connection does not say who the owner is. `memory` is what this read keeps from round to round, in memory only.
// Each round asks at most CHATS_MAX chats for their last message, and what each answered is kept: a chat whose entry in the list carries its last message
// is not asked (and is kept as it is). A chat that cannot be asked is skipped for the round; if none of the chats asked can be, the read fails. Of the others, first the chats that now hold an item (8 at most, the asked longest ago first), to see whether the owner has answered, then
// those never asked, then those asked longest ago. So a chat that has a new message is found in at most a few rounds (50 chats take 5), wherever the list puts it.
async function read(run, now, memory = {}) {
  const ownerId = String(one(await run(PROFILE, { user_id: 'me' }))?.id || '');
  if (!ID.test(ownerId)) throw new Error('Microsoft Teams did not say who the owner is');
  const chats = await run(CHATS, { user_id: 'me', top: CHATS_PAGE });
  const list = eligible(chats);
  const kept = memory.kept || (memory.kept = new Map()); // chat id -> { preview, at }
  const here = new Set(list.map((c) => c.id));
  for (const id of [...kept.keys()]) if (!here.has(id)) kept.delete(id);
  const asked = [];
  for (const c of list) {
    if (c.lastMessagePreview && typeof c.lastMessagePreview === 'object') kept.set(c.id, { preview: c.lastMessagePreview, at: now.getTime() });
    else asked.push(c);
  }
  const holds = (c) => { const m = messageOf(c, kept.get(c.id)?.preview, ownerId); return !!m && now.getTime() - m.ts < KEEP_MS; };
  const turn = (cs) => cs.map((c, i) => ({ c, i, at: kept.get(c.id)?.at ?? -1 })).sort((a, b) => a.at - b.at || a.i - b.i).map((x) => x.c);
  const holding = turn(asked.filter(holds)); // the chats that hold an item come first: an answer of the owner closes it in the next round (with more than OPEN_MAX of them, in a turn)
  const open = holding.slice(0, OPEN_MAX);
  const rest = turn(asked.filter((c) => !open.includes(c)));
  const turnNow = [...open, ...rest].slice(0, CHATS_MAX);
  let failed = 0;
  let first = null;
  for (const c of turnNow) {
    try {
      kept.set(c.id, { preview: one(await run(CHAT, { chat_id: c.id, expand: ['lastMessagePreview'] }))?.lastMessagePreview ?? null, at: now.getTime() });
    } catch (e) {
      // One chat that cannot be read (a 403, a chat that is gone) must not stop the others: it is marked as asked, so it goes back in the turn, and keeps what it had.
      failed++; first ||= e;
      kept.set(c.id, { preview: kept.get(c.id)?.preview ?? null, at: now.getTime() });
    }
  }
  if (failed && failed === turnNow.length) throw first; // nothing could be read (a missing permission, an expired connection): the read fails and keeps its last answer
  return teamsItems({ ownerId, chats, previews: Object.fromEntries([...kept].map(([id, k]) => [id, k.preview])) }, now);
}

// The entry of the list of reads (app-signals.js READS). `read` is a read of several calls, which gives its items itself.
const reads = (checkRead) => [{ app: 'microsoft_teams', name: 'Microsoft Teams', kind: 'teams', tool: CHATS, check: checkRead, read }];

module.exports = { reads, read, teamsItems, eligible, messageOf, itemOf, textOf, PROFILE, CHATS, CHAT, WAIT_MS, KEEP_MS, CHATS_MAX, TEXT_MAX };
