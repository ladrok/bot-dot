// The answer to an invitation as a prepared action (ADR 308, #1942): a look that read the owner's calendar may end its
// message with one block naming an invitation the owner has not answered and the answer it proposes:
//   [[invite]]
//   Event: the event's id, as the calendar returned it
//   Answer: accept
//   [[/invite]]
// The card is made by the server from what the calendar handed that look, never from the block's words: the block names
// only an id, and an id the look's own read did not return is refused. The look reads through a session of its own
// (ADR 070): every calendar read it makes is noted here under that session's token (`note`), the invitations of it that the
// owner has not answered and that have not started, and `take` gives them back when the look ends. Only Google Calendar
// and Outlook are read, only the owner's primary calendar, and only timed events with another person as organiser.
const { outlookTime } = require('./app-signals');
const { tr, info } = require('./i18n');

const NAMES = { googlecalendar: 'Google Calendar', outlook: 'Outlook' };
const GOOGLE_EVENT_ID = /^[\w-]{1,200}$/;
const OUTLOOK_ID = /^[\w=+/.-]{1,300}$/;
const MAX_HANDED = 100; // what one look is handed; a look reads a day or two of events
const ANSWERS = ['accept', 'decline'];

// What the owner sees comes from a calendar anyone may have written into: one line, without the characters that reorder
// or hide what is shown, cut. It is drawn as text by the apps (ADR 004), so nothing is made inert here.
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff]/g;
const plain = (text, max) => {
  const t = String(text ?? '').replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…` : t;
};

// The events a calendar's answer holds, whichever action it came from: a list under `items` (Google), `value` (Outlook) or
// `events`, at the top or inside `response_data` or `data`, or one event.
function eventsIn(data) {
  const out = [];
  const layers = [data, data?.response_data, data?.data].filter((d) => d && typeof d === 'object');
  for (const d of layers) for (const key of ['items', 'value', 'events']) if (Array.isArray(d[key])) out.push(...d[key]);
  if (!out.length && data && typeof data === 'object' && !Array.isArray(data) && typeof data.id === 'string') out.push(data);
  return out.filter((e) => e && typeof e === 'object');
}

// A Google event the owner is invited to and has not answered, or null: another person is the organiser, the owner's own
// entry (`self`) says needsAction, it is an ordinary timed event (the action does not answer a focus time or a birthday),
// it was not cancelled, it is not the master of a recurring series (an answer there is for every occurrence; one occurrence of it is offered), and it has not started.
function googleInvitation(e, now) {
  if (e.status === 'cancelled' || (e.eventType && e.eventType !== 'default')) return null;
  if (Array.isArray(e.recurrence) && e.recurrence.length) return null; // a series' master: an answer on it is for every occurrence
  const me = (Array.isArray(e.attendees) ? e.attendees : []).find((a) => a && a.self === true);
  if (!me || me.responseStatus !== 'needsAction') return null;
  if (!e.organizer || typeof e.organizer !== 'object' || e.organizer.self === true) return null;
  const start = Date.parse(e.start?.dateTime || '');
  const end = Date.parse(e.end?.dateTime || '');
  if (!GOOGLE_EVENT_ID.test(String(e.id || '')) || !Number.isFinite(start) || !Number.isFinite(end) || start <= now) return null;
  return { app: 'googlecalendar', id: String(e.id), title: plain(e.summary || '', 120), start, end, organiser: { name: plain(e.organizer.displayName || e.organizer.email || '', 80), address: plain(e.organizer.email || '', 120) } };
}

// The same for an Outlook event (Microsoft Graph): the owner is not the organiser (`isOrganizer` false, which an answer that
// leaves it out is not trusted to mean) and has not responded.
function outlookInvitation(e, now) {
  if (e.type === 'seriesMaster') return null; // an answer on a series' master is for every occurrence
  if (e.isCancelled === true || e.isAllDay === true || e.isOrganizer !== false || e.responseStatus?.response !== 'notResponded') return null;
  const start = outlookTime(e.start);
  const end = outlookTime(e.end);
  if (!OUTLOOK_ID.test(String(e.id || '')) || !Number.isFinite(start) || !Number.isFinite(end) || start <= now) return null;
  const from = e.organizer?.emailAddress || {};
  return { app: 'outlook', id: String(e.id), title: plain(e.subject || '', 120), start, end, organiser: { name: plain(from.name || from.address || '', 80), address: plain(from.address || '', 120) } };
}

// The invitations a calendar read answered with, as { app, id, title, start, end, organiser: { name, address } } (ms).
function invitationsOf(app, data, now = Date.now()) {
  const make = app === 'googlecalendar' ? googleInvitation : app === 'outlook' ? outlookInvitation : null;
  return make ? eventsIn(data).map((e) => make(e, now)).filter(Boolean) : [];
}

// ---------- what a look was handed ----------

const handed = new Map(); // a look's session token → Map of `${app}:${id}` → its invitation

// Note what a read of the look's session answered with. args: the read's own arguments: a read of any calendar but the
// primary one is not noted, since the answer is given on the primary one.
function note(token, app, args, data, now = Date.now()) {
  if (typeof token !== 'string' || !(app in NAMES)) return;
  const other = args?.calendarId ?? args?.calendar_id;
  if (other !== undefined && other !== null && other !== '' && other !== 'primary') return;
  const found = invitationsOf(app, data, now);
  if (!found.length) return;
  const mine = handed.get(token) || handed.set(token, new Map()).get(token);
  for (const inv of found) if (mine.size < MAX_HANDED || mine.has(`${inv.app}:${inv.id}`)) mine.set(`${inv.app}:${inv.id}`, inv);
}
// The invitations noted for a session, which are forgotten: the list, or none.
function take(token) {
  const mine = handed.get(token);
  handed.delete(token);
  return mine ? [...mine.values()] : [];
}

// ---------- the block ----------

const BLOCK = /^[ \t]*\[\[\s*invite\s*\]\][ \t]*\n([\s\S]*?)\n?[ \t]*\[\[\s*\/\s*invite\s*\]\][ \t]*$/gim;
function parseBlock(inner) {
  const head = {};
  for (const line of inner.replace(/\r/g, '').split('\n')) {
    const m = line.match(/^\s*(event|answer)\s*:\s*(.*)$/i);
    if (m) head[m[1].toLowerCase()] = m[2].trim();
  }
  const event = head.event || '';
  const answer = String(head.answer || '').toLowerCase();
  return OUTLOOK_ID.test(event) && ANSWERS.includes(answer) ? { event, answer } : null;
}
// { text, invite }: the message without its blocks (every one goes, whatever it holds), and the last one that names an
// event and an answer; null when none does.
function split(text) {
  if (typeof text !== 'string') return { text, invite: null };
  let invite = null;
  const rest = text.replace(BLOCK, (_, inner) => { invite = parseBlock(inner) || invite; return ''; });
  return invite === null && rest === text ? { text, invite: null } : { text: rest.replace(/\n{3,}/g, '\n\n').trim(), invite };
}

// ---------- the card ----------

// The day and the time of an event as the owner reads them, in their language and time zone: "Thu, 12 Dec · 15:00–16:00".
function when(start, end, language, zone) {
  const locale = info(language).browser;
  const fmt = (opts) => new Intl.DateTimeFormat(locale, { timeZone: zone, ...opts });
  const day = (ms) => fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(ms);
  const time = (ms) => fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
  return `${day(start)} · ${time(start)}–${day(end) === day(start) ? '' : `${day(end)} `}${time(end)}`;
}

// The card made of an invitation the look was handed, or why there is none. invite: the block's { event, answer }; list:
// what the look was handed; now: ms. { contents, lines } on success: the contents the server keeps, and the lines the card
// shows (the event's title, its day and time, who invited the owner, and that the organiser is told). { refused }
// otherwise: an id the look was not handed (or two events of two apps with it), or an event that has started.
function resolve(invite, list, now = Date.now(), { language = 'en', zone = 'UTC' } = {}) {
  if (!invite || !ANSWERS.includes(invite.answer)) return { refused: 'no answer' };
  const found = (Array.isArray(list) ? list : []).filter((x) => x.id === invite.event);
  if (found.length !== 1) return { refused: found.length ? 'the id is in two calendars' : 'the look was not handed that event' };
  const ev = found[0];
  if (!(ev.start > now)) return { refused: 'the event has started' };
  const who = ev.organiser.name || ev.organiser.address;
  return {
    contents: { app: ev.app, eventId: ev.id, title: ev.title, start: ev.start, end: ev.end, organiser: ev.organiser, proposed: invite.answer },
    lines: [
      ev.title || tr(language, '(no title)'),
      when(ev.start, ev.end, language, zone),
      ...(who ? [tr(language, 'Invited by {name}', { name: who })] : []),
      tr(language, 'The organiser is told your answer.'),
    ],
  };
}

// The look's rule: what it may prepare, and how. Joined to a plain look's prompt when it reads apps.
const RULE = `- An invitation to an event in the owner's calendar that they have not answered (in the event as the calendar returned it, the owner's own entry in the attendees says needsAction, or in Outlook they have not responded) and that has not started yet, with someone else as the organiser. When it is your message, name the event, its day and time and who invited the owner, and propose an answer. You may end the message with one block:\n[[invite]]\nEvent: the event's id, exactly as the calendar returned it\nAnswer: accept\n[[/invite]]\n(Answer: accept or decline.) The owner sees the block as a card with Accept, Decline and Not now, and their tap tells the organiser: never ask in words whether to accept, and no [[choices: …]] in that message. Only for an event of the owner's main calendar that you read in this look, and never one that is answered or has started. Only one block, and no draft in the same message.`;

module.exports = { NAMES, ANSWERS, RULE, split, resolve, note, take, invitationsOf, when };
