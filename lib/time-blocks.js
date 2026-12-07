// A block of time in the owner's own calendar as a prepared action (ADR 318, #1944; the shape is ADR 291's, the second kind's
// way of drawing is ADR 308's): a look that read the owner's calendar may end its message with one block naming a title, a
// day, a start and an end:
//   [[block]]
//   Title: Write the report
//   Day: 2026-12-09
//   Start: 14:00
//   End: 16:00
//   [[/block]]
// The card says that nobody is invited, and its tap makes one event in the owner's main calendar with no attendees. The
// block holds nothing that could invite someone: a block that names a person (a line that is not one of these four, or
// any address) is refused when it is parsed, and the call the server makes is built from the title and the time alone.
// The time is the owner's own day and clock, at most 4 hours and not in the past. What the card says of the calendar is
// what the look's own reads returned: the server notes, under the look's session token, every read of the owner's primary
// calendar that is a plain list of its window, with the window it asked for (`note`), and gives them back when the look ends (`take`). A block is made into a
// card only when one read covered its whole time, and that read's events at that time are listed on the card, so a card
// never says "free" about a time nobody read.
const { eventsOf, outlookEventsOf, zoneOffset } = require('./app-signals');
const invitations = require('./invitations');
const { tr, info } = require('./i18n');

const NAMES = invitations.NAMES;
const MAX_MIN = 240; // a block is at most 4 hours
const MAX_READS = 20; // what one look is handed
const MAX_EVENTS = 300; // of one read
const SHOWN = 3; // the events at that time a card names

// What the owner sees is built from text a calendar and a model wrote: one line, without the characters that reorder or
// hide what is shown, cut. It is drawn as text by the apps (ADR 004).
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff]/g;
const plain = (text, max) => {
  const t = String(text ?? '').replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…` : t;
};

// ---------- what a look read ----------

// The window a read asked for, as ms, or null: Google's arguments are `timeMin` and `timeMax`, Outlook's calendar view's
// `start_datetime` and `end_datetime`, both with an offset (a time with none is a time of some zone that is not told).
const OFFSET = /(Z|[+-]\d\d:?\d\d)$/i;
function windowOf(app, args) {
  const [a, b] = app === 'googlecalendar' ? [args?.timeMin, args?.timeMax] : [args?.start_datetime, args?.end_datetime];
  if (typeof a !== 'string' || typeof b !== 'string' || !OFFSET.test(a.trim()) || !OFFSET.test(b.trim())) return null;
  const from = Date.parse(a);
  const to = Date.parse(b);
  return Number.isFinite(from) && Number.isFinite(to) && to > from ? { from, to } : null;
}
// What counts as a read of everything in its window: the list action of each app, asked for nothing else than the window (a filter such as
// `q`, a page after the first, or a list not expanded into its occurrences would leave events out), with Google's recurring events expanded
// (`singleEvents`), and answered with the whole list: no further page, and fewer events than the limit it asked for.
const LIST_ACTIONS = { googlecalendar: 'GOOGLECALENDAR_EVENTS_LIST', outlook: 'OUTLOOK_GET_CALENDAR_VIEW' };
const PLAIN_ARGS = {
  googlecalendar: ['calendarId', 'calendar_id', 'timeMin', 'timeMax', 'singleEvents', 'orderBy', 'maxResults', 'timeZone', 'time_zone', 'maxAttendees'],
  outlook: ['calendar_id', 'start_datetime', 'end_datetime', 'top', 'orderby', 'timezone', 'time_zone'],
};
const layersOf = (data) => [data, data?.response_data, data?.data].filter((d) => d && typeof d === 'object');
// The list of events an answer holds, as the calendar gave them (Google's under `items`, Outlook's under `value`, at the top or inside
// `response_data` or `data`, as app-signals reads them), or null when it holds none: an answer in another shape is not an empty calendar.
const KEY = { googlecalendar: 'items', outlook: 'value' };
const rawList = (app, data) => layersOf(data).map((d) => d[KEY[app]]).find(Array.isArray) || null;
// Events the parsers leave out on purpose, which the card cannot be wrong about: an all-day one, a cancelled one.
const skippable = (app, e) => (app === 'googlecalendar' ? e?.status === 'cancelled' || !e?.start?.dateTime : e?.isAllDay === true || e?.isCancelled === true);
const MORE = ['nextPageToken', 'next_page_token', '@odata.nextLink', 'nextLink'];
function wholeList(app, action, args, data, count) {
  if (String(action || '').toUpperCase() !== LIST_ACTIONS[app]) return false;
  if (Object.keys(args || {}).some((k) => !PLAIN_ARGS[app].includes(k))) return false;
  if (app === 'googlecalendar' && args?.singleEvents !== true) return false;
  if (layersOf(data).some((d) => MORE.some((k) => d[k]))) return false;
  const limit = Number(app === 'googlecalendar' ? args?.maxResults : args?.top);
  return !(limit > 0 && count >= limit);
}
const reads = new Map(); // a look's session token → what its calendar reads returned: [{ app, from, to, events: [{ title, start, end }] }]

// Note a read of the look's session. action, args: the read's own: a read of another calendar than the primary one is not
// noted (the event is made in the primary one), nor is one that is not a plain list of its window (wholeList), has no window it can be
// trusted to cover or has no list in its answer.
function note(token, app, action, args, data) {
  if (typeof token !== 'string' || !(app in NAMES)) return;
  const other = args?.calendarId ?? args?.calendar_id;
  if (other !== undefined && other !== null && other !== '' && other !== 'primary') return;
  const window = windowOf(app, args);
  const raw = rawList(app, data);
  if (!window || !raw || !wholeList(app, action, args, data, raw.length)) return;
  // Every event of the list is read, or one the parsers leave out on purpose: an event that could not be read (a time in a zone botdot
  // cannot read, an id of another shape) might be the one in the block's way, so such a read covers nothing.
  const parsed = (app === 'googlecalendar' ? eventsOf : outlookEventsOf)(data).filter((e) => Number.isFinite(e.end));
  if (parsed.length > MAX_EVENTS || parsed.length + raw.filter((e) => skippable(app, e)).length !== raw.length) return;
  const events = parsed.filter((e) => !e.declined).map((e) => ({ title: plain(e.title, 80), start: e.start, end: e.end }));
  const mine = reads.get(token) || reads.set(token, []).get(token);
  if (mine.length < MAX_READS) mine.push({ app, ...window, events });
}
// The reads noted for a session, which are forgotten: the list, or none.
function take(token) {
  const mine = reads.get(token);
  reads.delete(token);
  return mine || [];
}

// ---------- the block ----------

const BLOCK = /^[ \t]*\[\[\s*block\s*\]\][ \t]*\n([\s\S]*?)\n?[ \t]*\[\[\s*\/\s*block\s*\]\][ \t]*$/gim;
const KEYS = ['title', 'day', 'start', 'end'];
const ADDRESS = /[^\s@]+@[^\s@]+\.[^\s@]+/;
// { title, day, start, end } (strings), or null: a block of other lines than the four (an "Attendees:", "With:" or "Invite:" line
// among them), one with an address anywhere, and one that lacks a part.
function parseBlock(inner) {
  const head = {};
  for (const line of inner.replace(/\r/g, '').split('\n')) {
    const m = line.match(/^\s*([A-Za-z][\w -]{0,30}?)\s*:\s*(.*)$/);
    if (!m) { if (line.trim()) return null; continue; } // a line that is no "Key: value" is another line than the four
    const key = m[1].toLowerCase();
    if (!KEYS.includes(key) || key in head) return null;
    head[key] = m[2].trim();
  }
  if (ADDRESS.test(inner) || KEYS.some((k) => !head[k])) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(head.day) && /^\d{1,2}:\d{2}$/.test(head.start) && /^\d{1,2}:\d{2}$/.test(head.end) ? head : null;
}
// { text, block }: the message without its blocks (every one goes, whatever it holds), and the last one that parses; null when none does.
function split(text) {
  if (typeof text !== 'string') return { text, block: null };
  let block = null;
  const rest = text.replace(BLOCK, (_, inner) => { block = parseBlock(inner) || block; return ''; });
  return block === null && rest === text ? { text, block: null } : { text: rest.replace(/\n{3,}/g, '\n\n').trim(), block };
}

// ---------- the card ----------

// A wall-clock day and time of a zone as ms, or NaN: for a day that is no day, an hour that is no hour, and a time the zone skips
// (the hour that the spring change leaves out).
function zonedMs(day, time, zone) {
  const [h, m] = time.split(':').map(Number);
  if (!(h >= 0 && h < 24 && m >= 0 && m < 60)) return NaN;
  const wall = Date.parse(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
  if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0, 10) !== day) return NaN;
  try {
    const ms = wall - zoneOffset(wall - zoneOffset(wall, zone), zone);
    return ms + zoneOffset(ms, zone) === wall ? ms : NaN;
  } catch { return NaN; }
}

const clock = (ms, language, zone) => new Intl.DateTimeFormat(info(language).browser, { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);

// The card made of a block, or why there is none. block: { title, day, start, end }; list: what the look's calendar reads
// returned (`take`); now: ms. { contents, lines } on success: the contents the server keeps, and the lines the card shows (the
// title, the day and time, that nobody is invited, and what else is in the calendar then). { refused } otherwise.
function resolve(block, list, now = Date.now(), { language = 'en', zone = 'UTC' } = {}) {
  const title = plain(block?.title, 120);
  if (!title) return { refused: 'it has no title' };
  const start = zonedMs(block.day, block.start, zone);
  const end = zonedMs(block.day, block.end, zone);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { refused: 'its day or time is not one' };
  if (!(end > start)) return { refused: 'it ends before it starts' };
  if (end - start > MAX_MIN * 60e3) return { refused: 'it is longer than 4 hours' };
  if (!(start > now)) return { refused: 'it is in the past' };
  const covering = (Array.isArray(list) ? list : []).filter((r) => r.from <= start && r.to >= end);
  if (!covering.length) return { refused: 'the look read no calendar of that time' };
  const apps = [...new Set(covering.map((r) => r.app))];
  if (apps.length > 1) return { refused: 'two calendars were read' };
  const seen = new Set();
  const busy = covering.flatMap((r) => r.events).filter((e) => e.start < end && e.end > start).sort((a, b) => a.start - b.start)
    .filter((e) => { const k = `${e.start}|${e.end}|${e.title}`; return !seen.has(k) && seen.add(k); });
  const named = busy.slice(0, SHOWN).map((e) => `${e.title || tr(language, '(no title)')} (${clock(e.start, language, zone)}–${clock(e.end, language, zone)})`);
  return {
    contents: { app: apps[0], title, start, end, zone },
    lines: [
      title,
      invitations.when(start, end, language, zone),
      tr(language, 'Nobody is invited.'),
      ...(busy.length ? [tr(language, 'Already in your calendar then: {events}', { events: `${named.join(', ')}${busy.length > SHOWN ? `, +${busy.length - SHOWN}` : ''}` })] : []),
    ],
  };
}

// The call that makes the event: the app's action and its arguments. Only a title and a time: no attendees, no invitation
// mail (`send_updates`), no meeting link (`create_meeting_room`, which Google's action turns on unless it is told not to).
function call(c) {
  const mins = Math.round((c.end - c.start) / 60000);
  const at = (ms, zone) => new Date(ms + zoneOffset(ms, zone)).toISOString().slice(0, 19);
  if (c.app === 'googlecalendar') {
    return { app: c.app, action: 'GOOGLECALENDAR_CREATE_EVENT', args: { calendar_id: 'primary', summary: c.title, start_datetime: at(c.start, c.zone), timezone: c.zone, event_duration_hour: Math.floor(mins / 60), event_duration_minutes: mins % 60, send_updates: 'none', create_meeting_room: false } };
  }
  return { app: c.app, action: 'OUTLOOK_CALENDAR_CREATE_EVENT', args: { subject: c.title, start_datetime: at(c.start, 'UTC'), end_datetime: at(c.end, 'UTC'), time_zone: 'UTC' } };
}

// What a standing order's Undo needs (ADR 322): the id of the event the step made, as the app's answer holds it, and the call that deletes
// that one event: the one botdot made, with nobody invited, so nobody is told. No id in the answer: nothing to take back by.
function eventIdOf(answer) {
  for (const v of [answer?.id, answer?.event_id, answer?.response_data?.id, answer?.data?.id, answer?.event?.id]) if (typeof v === 'string' && /^[\w=.+/-]{1,1024}$/.test(v)) return v;
  return null;
}
function undoCall(c, id) {
  if (c.app === 'googlecalendar') return { app: c.app, action: 'GOOGLECALENDAR_DELETE_EVENT', args: { calendar_id: 'primary', event_id: id } };
  return { app: c.app, action: 'OUTLOOK_DELETE_EVENT', args: { event_id: id } };
}

// The card as data, in the owner's language (ADR 003, ADR 308): the apps draw this and know nothing of the kind. p: the prepared action as shown.
function card(p, language) {
  const open = ['ready', 'failed'].includes(p.state);
  const status = p.state === 'sent' ? tr(language, 'Blocked')
    : p.state === 'sending' ? tr(language, 'Blocking…')
      : p.state === 'unknown' ? tr(language, 'Maybe blocked')
        : tr(language, 'Not blocked');
  const buttons = open ? [{ answer: 'block', label: tr(language, 'Block it'), primary: true }, { answer: 'no', label: tr(language, 'Not now') }] : [];
  return { title: tr(language, 'Time block'), status, ...(p.state === 'declined' ? { folded: true } : {}), buttons };
}

// The look's rule: what it may prepare, and how. Joined to a plain look's prompt when it reads apps.
const RULE = `- A block of time in the owner's own calendar, when you see that they need it (tomorrow has no gap before a deadline, a day of meetings with no room for the work that is due) and you read their calendar for that day in this look. You may end the message with one block:\n[[block]]\nTitle: what the time is for, in a few words\nDay: YYYY-MM-DD\nStart: HH:MM\nEnd: HH:MM\n[[/block]]\n(The owner's own day and clock; at most 4 hours; not in the past; a time that is free in the calendar you read, for the whole of it. Read that day as a plain list of its window, with no search or filter: Google's events list with timeMin, timeMax and singleEvents true; Outlook's calendar view with start_datetime and end_datetime. Both ends of the window are times with an offset or Z, such as 2026-12-09T00:00:00Z, never a plain wall-clock time. A read that is filtered, expanded wrongly or cut short gives no card.) It is shown as a card that says nobody is invited, with Block it and Not now, and the owner's tap makes the event in their main calendar: never ask in words whether to block it, and no [[choices: …]] in that message. The block holds those four lines and no one else: a block that names a person is thrown away. Only one block, and no draft, [[invite]] or [[todo]] in the same message (a block next to one of them is thrown away).`;

module.exports = { NAMES, MAX_MIN, RULE, split, resolve, call, undoCall, eventIdOf, card, note, take, zonedMs };
