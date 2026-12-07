// A block of time in the owner's calendar (ADR 318, #1944): the block as the look writes it, the card made of it and what it
// does not hold. The server's side through a look is test/time-block-card.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const tb = require('../lib/time-blocks');

const NOW = Date.parse('2026-12-07T08:00:00Z');
const block = (over = {}) => ({ title: 'Write the report', day: '2026-12-09', start: '14:00', end: '16:00', ...over });
const read = (over = {}) => ({ app: 'googlecalendar', from: Date.parse('2026-12-09T00:00:00Z'), to: Date.parse('2026-12-10T00:00:00Z'), events: [], ...over });
const text = (inner) => `Said.\n[[block]]\n${inner}\n[[/block]]`;
const FULL = 'Title: Deep work\nDay: 2026-12-09\nStart: 9:00\nEnd: 10:30';

test('split: a block of its four lines is taken off the message; the same with spaces and capitals', () => {
  assert.deepEqual(tb.split(text(FULL)), { text: 'Said.', block: { title: 'Deep work', day: '2026-12-09', start: '9:00', end: '10:30' } });
  assert.equal(tb.split('Said.\n[[ Block ]]\nTITLE: Deep work\nday: 2026-12-09\nStart :9:00\nEND: 10:30\n[[ /block ]]').block?.title, 'Deep work');
  assert.deepEqual(tb.split('No block here.'), { text: 'No block here.', block: null });
  assert.deepEqual(tb.split(undefined), { text: undefined, block: null });
});

test('split: a block that names a person, has another line, repeats one, lacks one or holds an address is refused, and still taken off the message', () => {
  for (const inner of [`${FULL}\nAttendees: Anna`, `${FULL}\nWith: Anna`, `${FULL}\nInvite: anna`, `${FULL}\nGuests: Anna`, `${FULL}\nAttendee: a@example.com`, `${FULL}\nTitle: Another`,
    'Title: Deep work\nDay: 2026-12-09\nStart: 9:00', FULL.replace('Deep work', 'Talk to anna@example.com'), `${FULL}\nanna@example.com`, FULL.replace('2026-12-09', 'tomorrow'), FULL.replace('9:00', 'morning'), `${FULL}\nInvite Anna Kowalska`, `${FULL}\nAttendees - Anna, Piotr`]) {
    assert.deepEqual(tb.split(text(inner)), { text: 'Said.', block: null }, inner);
  }
});

test('zonedMs: the owner\'s wall clock, and no time for one the zone skips or a day that is not one', () => {
  assert.equal(tb.zonedMs('2026-12-09', '14:00', 'Europe/Warsaw'), Date.parse('2026-12-09T13:00:00Z'));
  assert.equal(tb.zonedMs('2026-07-09', '14:00', 'Europe/Warsaw'), Date.parse('2026-07-09T12:00:00Z'));
  assert.equal(tb.zonedMs('2026-12-09', '14:00', 'America/New_York'), Date.parse('2026-12-09T19:00:00Z'));
  assert.ok(Number.isNaN(tb.zonedMs('2026-03-29', '02:30', 'Europe/Warsaw')), 'the hour the spring change skips');
  assert.equal(tb.zonedMs('2026-03-29', '03:30', 'Europe/Warsaw'), Date.parse('2026-03-29T01:30:00Z'));
  assert.ok(Number.isNaN(tb.zonedMs('2026-02-30', '10:00', 'UTC')));
  assert.ok(Number.isNaN(tb.zonedMs('2026-12-09', '24:00', 'UTC')));
  assert.ok(Number.isNaN(tb.zonedMs('2026-12-09', '10:00', 'Not/AZone')));
});

test('resolve: the card\'s lines and the contents the server keeps, in the owner\'s zone', () => {
  const r = tb.resolve(block(), [read({ from: Date.parse('2026-12-08T00:00:00Z') })], NOW, { zone: 'Europe/Warsaw' });
  assert.deepEqual(r.contents, { app: 'googlecalendar', title: 'Write the report', start: Date.parse('2026-12-09T13:00:00Z'), end: Date.parse('2026-12-09T15:00:00Z'), zone: 'Europe/Warsaw' });
  assert.deepEqual(r.lines, ['Write the report', 'Wed, Dec 9 · 14:00–16:00', 'Nobody is invited.']);
});

test('resolve: a title is one line, cut, and without the characters that hide what is shown', () => {
  const r = tb.resolve(block({ title: `Plan‮\n  the   ${'x'.repeat(200)}` }), [read()], NOW);
  assert.match(r.contents.title, /^Plan the x+…$/);
  assert.equal(r.contents.title.length, 120);
  assert.doesNotMatch(r.contents.title, /[‮\n]/);
});

test('resolve: at most 4 hours, never in the past, never before it starts, and at least a minute', () => {
  assert.ok(tb.resolve(block({ start: '09:00', end: '13:00' }), [read()], NOW, { zone: 'UTC' }).contents);
  assert.equal(tb.resolve(block({ start: '09:00', end: '13:01' }), [read()], NOW, { zone: 'UTC' }).refused, 'it is longer than 4 hours');
  assert.equal(tb.resolve(block(), [read()], Date.parse('2026-12-09T14:00:00Z'), { zone: 'UTC' }).refused, 'it is in the past');
  assert.ok(tb.resolve(block(), [read()], Date.parse('2026-12-09T13:59:00Z'), { zone: 'UTC' }).contents);
  assert.equal(tb.resolve(block({ start: '16:00', end: '14:00' }), [read()], NOW).refused, 'it ends before it starts');
  assert.ok(tb.resolve(block({ start: '14:00', end: '14:01' }), [read()], NOW, { zone: 'UTC' }).contents);
});

test('resolve: a read that covers the whole time is needed; two apps that did are not guessed between', () => {
  const none = 'the look read no calendar of that time';
  assert.equal(tb.resolve(block(), [], NOW, { zone: 'UTC' }).refused, none);
  assert.equal(tb.resolve(block(), undefined, NOW, { zone: 'UTC' }).refused, none);
  assert.equal(tb.resolve(block(), [read({ to: Date.parse('2026-12-09T15:59:00Z') })], NOW, { zone: 'UTC' }).refused, none);
  assert.equal(tb.resolve(block(), [read({ from: Date.parse('2026-12-09T14:01:00Z') })], NOW, { zone: 'UTC' }).refused, none);
  assert.ok(tb.resolve(block(), [read({ from: Date.parse('2026-12-09T14:00:00Z'), to: Date.parse('2026-12-09T16:00:00Z') })], NOW, { zone: 'UTC' }).contents, 'a window that is the time exactly');
  assert.equal(tb.resolve(block(), [read(), read({ app: 'outlook' })], NOW, { zone: 'UTC' }).refused, 'two calendars were read');
  assert.equal(tb.resolve(block(), [read(), read()], NOW, { zone: 'UTC' }).contents.app, 'googlecalendar', 'two reads of one app are one');
  assert.equal(tb.resolve(block(), [read({ app: 'outlook', to: Date.parse('2026-12-09T10:00:00Z') }), read()], NOW, { zone: 'UTC' }).contents.app, 'googlecalendar', 'a read that did not cover it does not count');
});

test('resolve: what is in the way is named, up to three, once each, in the order of the day; what only touches or lies elsewhere is not', () => {
  const ev = (title, from, to) => ({ title, start: Date.parse(`2026-12-09T${from}:00Z`), end: Date.parse(`2026-12-09T${to}:00Z`) });
  const r = tb.resolve(block({ start: '14:00', end: '18:00' }), [read({ events: [ev('D', '17:00', '17:30'), ev('A', '13:00', '14:30'), ev('Before', '12:00', '14:00'), ev('After', '18:00', '19:00'), ev('B', '15:00', '15:30'), ev('C', '16:00', '16:30'), ev('A', '13:00', '14:30')] }), read({ events: [ev('B', '15:00', '15:30'), ev('', '14:10', '14:20')] })], NOW, { zone: 'UTC' });
  assert.equal(r.lines.at(-1), 'Already in your calendar then: A (13:00–14:30), (no title) (14:10–14:20), B (15:00–15:30), +2');
});

test('call: Google\'s event has a title, a start, a length and nothing that invites; Outlook\'s a subject and two times in UTC', () => {
  const c = { app: 'googlecalendar', title: 'Write', start: Date.parse('2026-12-09T13:00:00Z'), end: Date.parse('2026-12-09T14:45:00Z'), zone: 'Europe/Warsaw' };
  assert.deepEqual(tb.call(c), { app: 'googlecalendar', action: 'GOOGLECALENDAR_CREATE_EVENT', args: { calendar_id: 'primary', summary: 'Write', start_datetime: '2026-12-09T14:00:00', timezone: 'Europe/Warsaw', event_duration_hour: 1, event_duration_minutes: 45, send_updates: 'none', create_meeting_room: false } });
  assert.deepEqual(tb.call({ ...c, app: 'outlook' }), { app: 'outlook', action: 'OUTLOOK_CALENDAR_CREATE_EVENT', args: { subject: 'Write', start_datetime: '2026-12-09T13:00:00', end_datetime: '2026-12-09T14:45:00', time_zone: 'UTC' } });
  for (const app of ['googlecalendar', 'outlook']) assert.ok(!Object.keys(tb.call({ ...c, app }).args).some((k) => /attendee|online/i.test(k)));
});

test('note and take: a plain list of the window, asked of the list action, is kept for its session, once, and a declined event is left out', () => {
  const window = { timeMin: '2026-12-09T00:00:00Z', timeMax: '2026-12-10T00:00:00Z', singleEvents: true };
  const LIST = 'GOOGLECALENDAR_EVENTS_LIST';
  const items = [{ id: 'a', summary: 'Keep', start: { dateTime: '2026-12-09T10:00:00Z' }, end: { dateTime: '2026-12-09T11:00:00Z' } }, { id: 'b', summary: 'Declined', start: { dateTime: '2026-12-09T12:00:00Z' }, end: { dateTime: '2026-12-09T13:00:00Z' }, attendees: [{ self: true, responseStatus: 'declined' }] }, { id: 'c', summary: 'All day', start: { date: '2026-12-09' }, end: { date: '2026-12-10' } }];
  tb.note('tok', 'googlecalendar', LIST, { calendarId: 'primary', ...window }, { items });
  tb.note('tok', 'googlecalendar', LIST.toLowerCase(), { ...window }, { data: { items: [] } }); // no calendarId means the primary one; the answer inside `data`; the action's case does not matter
  const refused = [
    ['another calendar', LIST, { calendarId: 'other', ...window }, { items }],
    ['no window', LIST, { calendarId: 'primary', singleEvents: true }, { items }],
    ['no list in the answer', LIST, { ...window }, { nothing: 1 }],
    ['another app', LIST, { ...window }, { items }, 'gmail'],
    ['another action', 'GOOGLECALENDAR_FIND_EVENT', { ...window }, { items }],
    ['a search', LIST, { ...window, q: 'x' }, { items }],
    ['recurring events not expanded', LIST, { timeMin: window.timeMin, timeMax: window.timeMax }, { items }],
    ['a later page asked for', LIST, { ...window, pageToken: 't' }, { items }],
    ['a further page to come', LIST, { ...window }, { items, nextPageToken: 't' }],
    ['a list cut at its limit', LIST, { ...window, maxResults: 3 }, { items }],
  ];
  for (const [, action, args, data, app = 'googlecalendar'] of refused) tb.note('tok', app, action, args, data);
  tb.note('tok', 'googlecalendar', LIST, { ...window, maxResults: 4 }, { items }); // under its limit: all of it
  tb.note('tok', 'outlook', 'OUTLOOK_GET_CALENDAR_VIEW', { start_datetime: window.timeMin, end_datetime: window.timeMax }, { value: [] });
  tb.note('tok', 'outlook', 'OUTLOOK_GET_CALENDAR_VIEW', { start_datetime: window.timeMin, end_datetime: window.timeMax, filter: 'x' }, { value: [] });
  tb.note('tok', 'outlook', 'OUTLOOK_GET_CALENDAR_VIEW', { start_datetime: window.timeMin, end_datetime: window.timeMax }, { value: [], '@odata.nextLink': 'n' });
  // An event that could not be read might be the one in the block's way: such a read covers nothing.
  const OLIST = 'OUTLOOK_GET_CALENDAR_VIEW';
  const owin = { start_datetime: window.timeMin, end_datetime: window.timeMax };
  const outlookEvent = (over) => ({ id: 'AAMk1', subject: 'Sync', isAllDay: false, isCancelled: false, start: { dateTime: '2026-12-09T14:30:00', timeZone: 'UTC' }, end: { dateTime: '2026-12-09T15:00:00', timeZone: 'UTC' }, ...over });
  tb.note('unreadable', 'outlook', OLIST, owin, { value: [outlookEvent({ start: { dateTime: '2026-12-09T14:30:00', timeZone: 'W. Europe Standard Time' }, end: { dateTime: '2026-12-09T15:00:00', timeZone: 'W. Europe Standard Time' } })] });
  tb.note('unreadable', 'outlook', OLIST, owin, { value: [outlookEvent({ id: 'bad id with spaces' })] });
  tb.note('unreadable', 'googlecalendar', LIST, { ...window }, { items: [{ id: 'bad id', summary: 'X', start: { dateTime: '2026-12-09T10:00:00Z' }, end: { dateTime: '2026-12-09T11:00:00Z' } }] });
  tb.note('unreadable', 'googlecalendar', LIST, { ...window }, { items: [{ id: 'a', summary: 'No end', start: { dateTime: '2026-12-09T10:00:00Z' } }] });
  tb.note('unreadable', 'googlecalendar', LIST, { ...window }, { events: [] }); // another shape than Google's `items`
  tb.note('unreadable', 'outlook', OLIST, owin, { items: [] }); // another shape than Graph's `value`
  assert.deepEqual(tb.take('unreadable'), []);
  // What the parsers leave out on purpose does not spoil a read: an all-day event, a cancelled one.
  tb.note('fine', 'outlook', OLIST, owin, { response_data: { value: [outlookEvent(), outlookEvent({ id: 'AAMk2', isAllDay: true }), outlookEvent({ id: 'AAMk3', isCancelled: true })] } });
  tb.note('fine', 'googlecalendar', LIST, { ...window }, { items: [...items, { id: 'x', status: 'cancelled' }] });
  assert.deepEqual(tb.take('fine').map((r) => r.events.length), [1, 1]);
  tb.note('other', 'googlecalendar', LIST, window, { items });
  const mine = tb.take('tok');
  assert.deepEqual(mine.map((r) => r.app), ['googlecalendar', 'googlecalendar', 'googlecalendar', 'outlook']);
  assert.deepEqual(mine[0].events, [{ title: 'Keep', start: Date.parse('2026-12-09T10:00:00Z'), end: Date.parse('2026-12-09T11:00:00Z') }]);
  assert.deepEqual(tb.take('tok'), []);
  assert.equal(tb.take('other').length, 1);
  assert.deepEqual(tb.take('nobody'), []);
});

test('card: the words of each state in the owner\'s language, with Block it only while it can be tapped', () => {
  assert.deepEqual(tb.card({ state: 'ready' }, 'en'), { title: 'Time block', status: 'Not blocked', buttons: [{ answer: 'block', label: 'Block it', primary: true }, { answer: 'no', label: 'Not now' }] });
  assert.deepEqual(tb.card({ state: 'failed' }, 'en').buttons.map((b) => b.answer), ['block', 'no']);
  for (const [state, status] of [['sent', 'Blocked'], ['sending', 'Blocking…'], ['unknown', 'Maybe blocked']]) assert.deepEqual([tb.card({ state }, 'en').status, tb.card({ state }, 'en').buttons], [status, []]);
  assert.equal(tb.card({ state: 'declined' }, 'en').folded, true);
  assert.equal(tb.card({ state: 'ready' }, 'pl').title, 'Blok czasu');
});
