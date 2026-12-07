// Mail and calendar as signals (ADR 175, P7, ADR 293): the owner's new mail and their next meetings, read from their
// connected Gmail, Google Calendar and Outlook by the server itself, without a model, every few minutes, and handed to
// attention.js as signals like the projects' own. A new mail is a weight-2 item: Jev, when the admin chose it, answers
// whether the owner needs it before the next look (attention.js wake), and otherwise the next look reads it in the
// agenda. A meeting starts a look an hour before, as a project's event does. Only reads, never a write. The calendar is
// read for today and tomorrow, so care.js sees how full the day is and how early tomorrow starts (ADR 212). A meeting with
// another person in it that ended a moment ago is an item of kind `ended`, which the next look may follow up (ADR 294). A meeting
// with another person in it that starts soon is marked `withOthers`, and the look it starts is a prep (ADR 295).
// The reads are one list (READS): each entry names its app, its read action, its arguments at a given time, how its
// answer is parsed and what it makes (mail or calendar items). Adding an app is adding an entry.
// What the apps hold is data, never instructions: each line is cut to one line and says whose it is.
// Slack's reads (ADR 309, slack-signals.js) make items of kind `slack` themselves: a direct message or a mention the owner has not answered.
const { oneLine } = require('./prompt-text');
const slack = require('./slack-signals');

const EVERY_MS = 5 * 60 * 1000; // how often the apps are read
const MAIL_QUERY = 'is:unread in:inbox category:primary newer_than:1d'; // what counts as new mail (Gmail)
const MAIL_DAY_MS = 24 * 3600e3; // ...and for the others: unread, in the inbox, from the last day
const MAIL_MAX = 10;
const CALENDAR_MAX = 50; // today's and tomorrow's events
const SOON_MIN = 120; // a meeting is a signal from this long before it starts
const NOW_MIN = 60; // ...and needs the owner within the hour from this long before
const ENDED_MIN_MS = 15 * 60e3; // a meeting is followed up when it lasted this long or longer (ADR 294)...
const ENDED_NEW_MS = 30 * 60e3; // ...and ended no longer ago than this when botdot first sees it,
const ENDED_KEEP_MS = 3 * 3600e3; // ...and the item closes this long after the end
const ENDED_NAMES = 4; // of the people who were there, this many are named

// An id as Gmail and Google Calendar make them, and as Outlook's do (base64 with "=" and "-").
const GOOGLE_ID = /^[\w-]{1,100}$/;
const GOOGLE_EVENT_ID = /^[\w-]{1,200}$/;
const OUTLOOK_ID = /^[\w=+/.-]{1,300}$/;

const listOf = (d, key) => (Array.isArray(d?.[key]) ? d[key] : Array.isArray(d?.response_data?.[key]) ? d.response_data[key] : Array.isArray(d?.data?.[key]) ? d.data[key] : []);
// "Anna Kowalska <anna@example.com>" -> "Anna Kowalska"; an address alone stays as it is.
const senderOf = (s) => { const t = String(s || '').trim(); const m = t.match(/^"?([^"<]+?)"?\s*<[^>]+>$/); return m ? m[1].trim() : t; };

// The mail Composio's GMAIL_FETCH_EMAILS answered with, as { id, from, subject }.
function mailOf(data) {
  return listOf(data, 'messages').map((m) => ({ id: String(m?.messageId || m?.id || ''), from: senderOf(m?.sender || m?.from), subject: String(m?.subject || m?.preview?.subject || '') }))
    .filter((m) => GOOGLE_ID.test(m.id));
}
// The other people of a Google event, as { name, address, declined }: not the owner (`self`), not a room (`resource`). Google answers
// every attendee of the event (maxAttendees only limits it); a person with no display name is named by their address, and one
// with neither is no one. The address is what a prep (ADR 295) searches the mail by; it is kept in memory and nowhere else.
const googleAttendeesOf = (list) => (Array.isArray(list) ? list : []).filter((a) => a && typeof a === 'object' && !a.self && !a.resource)
  .map((a) => ({ name: String(a.displayName || a.email || '').trim(), address: String(a.email || '').trim(), declined: a.responseStatus === 'declined' })).filter((a) => a.name);
// The events GOOGLECALENDAR_EVENTS_LIST answered with, as { id, title, start, end, uid, attendees, declined } (ms), timed ones
// only. attendees: the other people ({ name, address, declined }); declined: the owner turned the invitation down.
function eventsOf(data) {
  return listOf(data, 'items').map((e) => ({ id: String(e?.id || ''), title: String(e?.summary || ''), start: Date.parse(e?.start?.dateTime || ''), end: Date.parse(e?.end?.dateTime || ''), uid: String(e?.iCalUID || ''), attendees: googleAttendeesOf(e?.attendees), declined: (Array.isArray(e?.attendees) ? e.attendees : []).some((a) => a?.self && a.responseStatus === 'declined'), status: e?.status }))
    .filter((e) => GOOGLE_EVENT_ID.test(e.id) && Number.isFinite(e.start) && e.status !== 'cancelled')
    .map(({ status, ...e }) => e);
}

// Outlook (Microsoft Graph, through Composio): a message is { id, subject, isRead, receivedDateTime, from: { emailAddress:
// { name, address } } }, an event { id, subject, start: { dateTime, timeZone }, end, isAllDay, isCancelled, iCalUId }, in `value`.
// Its ids carry the app's name in front, so one of Outlook's never collides with one of Gmail's or Google Calendar's.
const outlookId = (id) => `outlook:${id}`;
function outlookMailOf(data, now = new Date()) {
  return listOf(data, 'value').filter((m) => m?.isRead !== true && !(Date.parse(m?.receivedDateTime) < now.getTime() - MAIL_DAY_MS)) // the filter asked for these; a read that ignored it is not trusted
    .map((m) => ({ id: String(m?.id || ''), from: String(m?.from?.emailAddress?.name || m?.from?.emailAddress?.address || ''), subject: String(m?.subject || '') }))
    .filter((m) => OUTLOOK_ID.test(m.id)).map((m) => ({ ...m, id: outlookId(m.id) }));
}
// How far a time zone is ahead of UTC at `ms`, in ms; throws for a zone that is not an IANA name.
function zoneOffset(ms, zone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(ms / 1000) * 1000;
}
// A time Graph answers as { dateTime, timeZone }: the wall clock of that zone, with no offset. UTC (the default) and an
// IANA name are read; a zone botdot cannot read (a Windows name) is NaN, so its event is left out and never put at a wrong hour.
function outlookTime(t) {
  const text = String(t?.dateTime || '');
  if (/(Z|[+-]\d\d:?\d\d)$/i.test(text)) return Date.parse(text);
  const wall = Date.parse(`${text}Z`);
  const zone = String(t?.timeZone || 'UTC');
  if (!Number.isFinite(wall) || /^(utc|gmt|etc\/utc)$/i.test(zone)) return wall;
  try { return wall - zoneOffset(wall - zoneOffset(wall, zone), zone); } catch { return NaN; }
}
// The other people of an Outlook event, as { name, address, declined }: the invitees (not a room) when the owner organised it; when
// someone else did, the organiser, who is no one of the owner's, and the invitees (the owner among them: Graph does not say which).
function outlookAttendeesOf(e) {
  const name = (p) => String(p?.emailAddress?.name || p?.emailAddress?.address || '').trim();
  const address = (p) => String(p?.emailAddress?.address || '').trim();
  const invited = (Array.isArray(e?.attendees) ? e.attendees : []).filter((a) => a && typeof a === 'object' && a.type !== 'resource').map((a) => ({ name: name(a), address: address(a), declined: a.status?.response === 'declined' }));
  const organiser = e?.isOrganizer === false && e?.organizer ? [{ name: name(e.organizer), address: address(e.organizer), declined: false }] : [];
  const seen = new Set();
  return [...organiser, ...invited].filter((a) => a.name && !seen.has(a.name.toLowerCase()) && seen.add(a.name.toLowerCase()));
}
function outlookEventsOf(data) {
  return listOf(data, 'value').filter((e) => e?.isAllDay !== true && e?.isCancelled !== true)
    .map((e) => ({ id: String(e?.id || ''), title: String(e?.subject || ''), start: outlookTime(e?.start), end: outlookTime(e?.end), uid: String(e?.iCalUId || ''), attendees: outlookAttendeesOf(e), declined: e?.responseStatus?.response === 'declined' }))
    .filter((e) => OUTLOOK_ID.test(e.id) && Number.isFinite(e.start)).map((e) => ({ ...e, id: outlookId(e.id) }));
}

// Today from its start and tomorrow: this machine's calendar is the owner's.
function dayWindow(now) {
  const from = new Date(now); from.setHours(0, 0, 0, 0);
  const to = new Date(from); to.setDate(to.getDate() + 2);
  return { from, to };
}
// An action Composio describes as a plain read, and as nothing that creates, changes or deletes. Missing or conflicting
// metadata is no read (connector-approvals.js reads an action the same way).
const plainRead = (tool) => {
  const tags = Array.isArray(tool?.tags) ? tool.tags : [];
  return tags.includes('readOnlyHint') && !tags.some((tag) => ['createHint', 'updateHint', 'destructiveHint'].includes(tag));
};
const checkRead = (tool) => { if (!plainRead(tool)) throw new Error(`${tool?.slug || 'This action'} isn't described as a plain read`); };

// The list of reads. app: the connected app's slug. name: how a failed read is logged, and what its answer is kept by. kind: what it
// makes, 'mail' or 'calendar', or the kind of the finished items its parse gives (`slack`). tool: the read action. args(now): its
// arguments at `now`. parse(data, now): its answer as items. Or read(run, now) in place of tool's call: a read of several calls,
// run(tool, args) each, that gives its items itself.
// check: asked with the action as Composio describes it, before it runs; it throws when it is no plain read. Gmail and
// Google Calendar have none, as they were never checked; what is new is checked.
const READS = [
  { app: 'gmail', name: 'Gmail', kind: 'mail', tool: 'GMAIL_FETCH_EMAILS', args: () => ({ query: MAIL_QUERY, max_results: MAIL_MAX, include_payload: false, verbose: false }), parse: mailOf },
  {
    app: 'googlecalendar', name: 'Google Calendar', kind: 'calendar', tool: 'GOOGLECALENDAR_EVENTS_LIST', parse: eventsOf,
    args: (now) => { const { from, to } = dayWindow(now); return { calendarId: 'primary', timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: CALENDAR_MAX }; },
  },
  {
    app: 'outlook', name: 'Outlook mail', kind: 'mail', tool: 'OUTLOOK_QUERY_EMAILS', parse: outlookMailOf, check: checkRead,
    args: (now) => ({ folder: 'inbox', filter: `isRead eq false and receivedDateTime ge ${new Date(now.getTime() - MAIL_DAY_MS).toISOString().replace(/\.\d+Z$/, 'Z')}`, top: MAIL_MAX, orderby: 'receivedDateTime desc' }),
  },
  {
    app: 'outlook', name: 'Outlook calendar', kind: 'calendar', tool: 'OUTLOOK_GET_CALENDAR_VIEW', parse: outlookEventsOf, check: checkRead,
    args: (now) => { const { from, to } = dayWindow(now); return { start_datetime: from.toISOString(), end_datetime: to.toISOString(), top: CALENDAR_MAX }; },
  },
  ...slack.reads(checkRead),
];
// The kinds whose items signals() makes from what was read; any other kind's parse gives finished items.
const READ_KINDS = ['mail', 'calendar'];

// The same mail or meeting in two apps (the owner has Google and Outlook): the first app of READS keeps it. Within one
// app nothing is merged. A meeting is the same by its invitation's id, or by its title and start; a mail by its sender and subject.
const mailSign = (m) => `${m.from}|${m.subject}`.toLowerCase();
const eventSign = (e) => `${e.start}|${e.title}`.toLowerCase();
function once(groups, signOf, uidOf = () => '') {
  const seen = new Set();
  const out = [];
  for (const group of groups) {
    const fresh = group.filter((x) => !seen.has(signOf(x)) && !(uidOf(x) && seen.has(`uid:${uidOf(x)}`)));
    for (const x of group) { seen.add(signOf(x)); if (uidOf(x)) seen.add(`uid:${uidOf(x)}`); }
    out.push(...fresh);
  }
  return out;
}

// The other people in a meeting, who did not decline it, as { name, address, declined: false }; none when the owner declined it.
const othersOf = (e) => (e.declined ? [] : (e.attendees || []).filter((a) => !a.declined));

// The item of a meeting that ended a moment ago (ADR 294), or null: the owner was not alone in it (another person who did not
// decline), it lasted 15 minutes or more, and it ended no more than 3 hours ago, when the item closes. `newUntil` is when it
// stops being new: the agenda takes it on only until then, so a meeting botdot first sees an hour after its end is no item.
function endedItem(e, now) {
  const left = now.getTime() - e.end;
  const others = othersOf(e).map((a) => a.name);
  if (!Number.isFinite(e.end) || left < 0 || left > ENDED_KEEP_MS || e.end - e.start < ENDED_MIN_MS || e.declined || !others.length) return null;
  const named = others.slice(0, ENDED_NAMES).map((n) => oneLine(n, 40));
  const more = others.length - named.length;
  const who = more > 0 ? `${named.join(', ')} and ${more} more` : named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0];
  const hhmm = new Date(e.end).toTimeString().slice(0, 5);
  return { key: `ended:${e.id}:${e.start}`, kind: 'ended', weight: 2, newUntil: new Date(e.end + ENDED_NEW_MS).toISOString(), text: `Meeting ended: "${oneLine(e.title || 'A meeting', 120)}" at ${hhmm} (${Math.round((e.end - e.start) / 60000)} min), with ${who}` };
}

// connected(): the apps connected now (connectors.knownApps). execute(app, tool, args, check): a read action's data
// (connectors.execute; `check` is the entry's check, or undefined). quiet(now): quiet hours, when nothing is read.
function create({ connected = () => [], execute, quiet = () => false, every = EVERY_MS, log = (line) => console.error(line) } = {}) {
  const got = new Map(); // what each read answered last, by its name: a read that fails keeps its own
  let readAt = 0;
  let reading = null;

  // Read the apps when it is time: at most once per `every`, never twice at once, and not in quiet hours. A failure
  // keeps what that read answered before and is logged; the next read tries again.
  async function read(now = new Date()) {
    if (reading || now.getTime() - readAt < every || quiet(now)) return reading;
    readAt = now.getTime();
    const apps = connected() || [];
    reading = (async () => {
      for (const r of READS) {
        if (!apps.includes(r.app)) { got.delete(r.name); continue; }
        try {
          got.set(r.name, r.read ? await r.read((tool, args) => execute(r.app, tool, args, r.check), now) : r.parse(await execute(r.app, r.tool, r.args(now), r.check), now));
        } catch (e) { log(`[attention] ${r.name} wasn't read (${e.message})`); }
      }
    })().finally(() => { reading = null; });
    return reading;
  }

  // What was read of one kind, in the order of READS, each item once.
  const itemsOf = (kind) => READS.filter((r) => r.kind === kind).map((r) => got.get(r.name) || []);
  const mailNow = () => once(itemsOf('mail'), mailSign);
  const eventsNow = () => once(itemsOf('calendar'), eventSign, (e) => e.uid);

  // What was read, as attention.js signals at `now`.
  function signals(now = new Date()) {
    const out = [];
    for (const e of eventsNow()) {
      const mins = Math.round((e.start - now.getTime()) / 60000);
      if (mins < 0 || mins > SOON_MIN) continue;
      const hhmm = new Date(e.start).toTimeString().slice(0, 5);
      // withOthers: another person is in it, so the look it starts is a prep (ADR 295). A flag and no name: the item's text is
      // what an outside service (Jev) is asked about, and the people stay on this machine.
      out.push({ key: `calendar:${e.id}:${e.start}`, kind: 'calendar', weight: mins <= NOW_MIN ? 3 : 2, ...(othersOf(e).length ? { withOthers: true } : {}), text: `Calendar: "${oneLine(e.title || 'A meeting', 120)}" starts at ${hhmm}, in ${mins} min` });
    }
    for (const e of eventsNow()) {
      const ended = endedItem(e, now);
      if (ended) out.push(ended);
    }
    for (const m of mailNow()) out.push({ key: `mail:${m.id}`, kind: 'mail', weight: 2, text: `New mail from ${oneLine(m.from || 'someone', 60)}: "${oneLine(m.subject || '(no subject)', 160)}"` });
    for (const r of READS) if (!READ_KINDS.includes(r.kind)) out.push(...(got.get(r.name) || []).filter((i) => !(i.until <= now.getTime())).map(({ until, ...i }) => i)); // an item with an `until` (ms) is gone after it, whatever the last read says: a read that keeps failing keeps its items
    return out;
  }

  // The meeting a calendar item (its key) is about, as read a moment ago: { title, start, attendees: [{ name, address }] } (the people
  // who did not decline), or null. For the prep's prompt (ADR 295); held in memory only, never in the agenda.
  function meeting(key) {
    const e = eventsNow().find((x) => `calendar:${x.id}:${x.start}` === key);
    return e ? { title: e.title, start: e.start, attendees: othersOf(e).map(({ name, address }) => ({ name, address })) } : null;
  }

  // Today's and tomorrow's timed events as read, for care.js.
  return { read, signals, events: eventsNow, meeting };
}

module.exports = { create, mailOf, eventsOf, outlookMailOf, outlookEventsOf, outlookTime, senderOf, plainRead, READS, MAIL_QUERY, EVERY_MS };
