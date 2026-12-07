// The answer to an invitation as a prepared action (ADR 308, #1942), the pieces without a server: which events a look's
// calendar read hands it, the block it ends its message with, and the card made only from what it was handed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const inv = require('../lib/invitations');
const prepared = require('../lib/prepared-actions');

const NOW = Date.parse('2026-12-07T08:00:00Z');
const at = (h) => new Date(NOW + h * 3600e3).toISOString();
const google = (over = {}) => ({
  id: 'evt1', summary: "Anna's workshop", status: 'confirmed', eventType: 'default',
  start: { dateTime: at(30) }, end: { dateTime: at(31) },
  organizer: { email: 'anna@example.com', displayName: 'Anna Kowalska' },
  attendees: [{ email: 'anna@example.com', organizer: true, responseStatus: 'accepted' }, { email: 'me@example.com', self: true, responseStatus: 'needsAction' }],
  ...over,
});
const outlook = (over = {}) => ({
  id: 'AAMkAGI2', subject: 'Budget review', isOrganizer: false, isCancelled: false, isAllDay: false,
  responseStatus: { response: 'notResponded' }, organizer: { emailAddress: { name: 'Bea Nowak', address: 'bea@example.com' } },
  start: { dateTime: at(30).replace('Z', ''), timeZone: 'UTC' }, end: { dateTime: at(31).replace('Z', ''), timeZone: 'UTC' },
  ...over,
});

test('a Google event the owner has not answered, from another organiser, that has not started, is an invitation', () => {
  const [one] = inv.invitationsOf('googlecalendar', { items: [google()] }, NOW);
  assert.deepEqual(one, { app: 'googlecalendar', id: 'evt1', title: "Anna's workshop", start: Date.parse(at(30)), end: Date.parse(at(31)), organiser: { name: 'Anna Kowalska', address: 'anna@example.com' } });
});

test('what is not an unanswered invitation is not handed: answered, own, past, cancelled, not an ordinary event, no organiser, the master of a series', () => {
  const me = (responseStatus) => [{ email: 'me@example.com', self: true, responseStatus }];
  for (const [what, e] of Object.entries({
    accepted: google({ attendees: me('accepted') }),
    declined: google({ attendees: me('declined') }),
    tentative: google({ attendees: me('tentative') }),
    'the owner organises it': google({ organizer: { email: 'me@example.com', self: true } }),
    'it started': google({ start: { dateTime: at(-1) } }),
    cancelled: google({ status: 'cancelled' }),
    'a focus time': google({ eventType: 'focusTime' }),
    'no organiser': google({ organizer: undefined }),
    'the owner is not among the attendees': google({ attendees: [{ email: 'anna@example.com' }] }),
    'an all-day event': google({ start: { date: '2026-12-09' }, end: { date: '2026-12-10' } }),
    'an id that is no id': google({ id: 'a b/c' }),
    'the master of a recurring series': google({ recurrence: ['RRULE:FREQ=WEEKLY'] }),
  })) assert.deepEqual(inv.invitationsOf('googlecalendar', { items: [e] }, NOW), [], what);
  for (const [what, e] of Object.entries({
    responded: outlook({ responseStatus: { response: 'accepted' } }),
    'the owner organises it': outlook({ isOrganizer: true }),
    'it does not say who organises it': outlook({ isOrganizer: undefined }),
    cancelled: outlook({ isCancelled: true }),
    'all day': outlook({ isAllDay: true }),
    'it started': outlook({ start: { dateTime: at(-1).replace('Z', ''), timeZone: 'UTC' } }),
    'the master of a recurring series': outlook({ type: 'seriesMaster' }),
  })) assert.deepEqual(inv.invitationsOf('outlook', { value: [e] }, NOW), [], what);
  assert.equal(inv.invitationsOf('googlecalendar', { items: [google({ id: 'evt1_20261209T090000Z', recurringEventId: 'evt1' })] }, NOW).length, 1, 'one occurrence of a series is an invitation');
  assert.equal(inv.invitationsOf('outlook', { value: [outlook({ type: 'occurrence' })] }, NOW).length, 1, 'so is an Outlook occurrence');
  assert.deepEqual(inv.invitationsOf('gmail', { items: [google()] }, NOW), [], 'only a calendar hands an invitation');
});

test('the answers of Composio are read whether the list is at the top, in response_data or in data, and one event alone', () => {
  const ids = (data) => inv.invitationsOf('googlecalendar', data, NOW).map((x) => x.id);
  assert.deepEqual(ids({ items: [google()] }), ['evt1']);
  assert.deepEqual(ids({ response_data: { items: [google()] } }), ['evt1']);
  assert.deepEqual(ids({ data: { items: [google({ id: 'e2' })] } }), ['e2']);
  assert.deepEqual(ids(google({ id: 'e3' })), ['e3']);
  assert.deepEqual(ids({ done: true }), []);
  assert.deepEqual(ids(null), []);
  assert.equal(inv.invitationsOf('outlook', { value: [outlook()] }, NOW)[0].organiser.name, 'Bea Nowak');
});

test('what the card shows is one line of plain text: no control or reordering characters, cut, and no "<" turned into an entity', () => {
  const [one] = inv.invitationsOf('googlecalendar', { items: [google({ summary: `Plans <b>\n‮evil​ ${'x'.repeat(300)}` })] }, NOW);
  assert.match(one.title, /^Plans <b> evil x+…$/);
  assert.ok(one.title.length <= 120);
});

test('a look is handed what its session read, and only the primary calendar; take gives it back once', () => {
  inv.note('tok1', 'googlecalendar', { calendarId: 'primary' }, { items: [google()] }, NOW);
  inv.note('tok1', 'googlecalendar', {}, { items: [google({ id: 'e2' })] }, NOW);
  inv.note('tok1', 'googlecalendar', { calendarId: 'team@group.calendar.google.com' }, { items: [google({ id: 'other' })] }, NOW);
  inv.note('tok1', 'googlecalendar', { calendar_id: 'x' }, { items: [google({ id: 'other2' })] }, NOW);
  inv.note('tok1', 'gmail', {}, { items: [google({ id: 'mail' })] }, NOW);
  inv.note('tok2', 'outlook', {}, { value: [outlook()] }, NOW);
  assert.deepEqual(inv.take('tok1').map((x) => x.id), ['evt1', 'e2']);
  assert.deepEqual(inv.take('tok1'), [], 'gone once taken');
  assert.deepEqual(inv.take('tok2').map((x) => x.id), ['AAMkAGI2']);
  assert.deepEqual(inv.take('never'), []);
});

test('the block names an event and an answer; the last good one counts, and every block leaves the text', () => {
  const block = (event, answer) => `[[invite]]\nEvent: ${event}\nAnswer: ${answer}\n[[/invite]]`;
  assert.deepEqual(inv.split(`Anna asked you to her workshop.\n\n${block('evt1', 'accept')}`), { text: 'Anna asked you to her workshop.', invite: { event: 'evt1', answer: 'accept' } });
  assert.deepEqual(inv.split(`Text.\n\n${block('evt1', 'Decline')}`).invite, { event: 'evt1', answer: 'decline' });
  assert.deepEqual(inv.split(`Text.\n\n${block('a', 'accept')}\n\n${block('b', 'decline')}`).invite, { event: 'b', answer: 'decline' });
  assert.deepEqual(inv.split(`Text.\n\n${block('a', 'accept')}\n\n${block('b', 'maybe')}`), { text: 'Text.', invite: { event: 'a', answer: 'accept' } });
  assert.deepEqual(inv.split(`Text.\n\n${block('evt 1', 'accept')}`), { text: 'Text.', invite: null }, 'an id that is no id: no card, and no block in the text');
  assert.deepEqual(inv.split('Nothing here.'), { text: 'Nothing here.', invite: null });
  assert.deepEqual(inv.split(undefined), { text: undefined, invite: null });
});

test('the card is made from what the look was handed: the event, when, who invited, and that the organiser is told', () => {
  const list = inv.invitationsOf('googlecalendar', { items: [google()] }, NOW);
  const r = inv.resolve({ event: 'evt1', answer: 'accept' }, list, NOW, { language: 'en', zone: 'UTC' });
  assert.deepEqual(r.contents, { app: 'googlecalendar', eventId: 'evt1', title: "Anna's workshop", start: Date.parse(at(30)), end: Date.parse(at(31)), organiser: { name: 'Anna Kowalska', address: 'anna@example.com' }, proposed: 'accept' });
  assert.deepEqual(r.lines, ["Anna's workshop", 'Tue, Dec 8 · 14:00–15:00', 'Invited by Anna Kowalska', 'The organiser is told your answer.']);
  assert.equal(inv.resolve({ event: 'evt1', answer: 'decline' }, list, NOW, { language: 'pl', zone: 'Europe/Warsaw' }).lines[1], 'wt., 8 gru · 15:00–16:00');
});

test('an event the look was not handed, a block with no answer and an event that has started get no card', () => {
  const list = inv.invitationsOf('googlecalendar', { items: [google()] }, NOW);
  assert.match(inv.resolve({ event: 'other', answer: 'accept' }, list, NOW).refused, /not handed/);
  assert.match(inv.resolve({ event: 'evt1', answer: 'accept' }, [], NOW).refused, /not handed/);
  assert.match(inv.resolve({ event: 'evt1', answer: 'accept' }, undefined, NOW).refused, /not handed/);
  assert.ok(inv.resolve({ event: 'evt1', answer: 'maybe' }, list, NOW).refused);
  assert.ok(inv.resolve(null, list, NOW).refused);
  assert.match(inv.resolve({ event: 'evt1', answer: 'accept' }, list, Date.parse(at(30)) + 1).refused, /started/);
  const twice = [...list, { ...list[0], app: 'outlook' }];
  assert.match(inv.resolve({ event: 'evt1', answer: 'accept' }, twice, NOW).refused, /two calendars/, 'an id of two apps is not guessed');
});

test('an answer sets the owner\'s own answer and nothing else: Google by rsvp_response alone, Outlook by its accept and decline', () => {
  const c = (app) => ({ app, eventId: 'evt1' });
  assert.deepEqual(prepared.KINDS.invite.call(c('googlecalendar'), 'accept'), { app: 'googlecalendar', action: 'GOOGLECALENDAR_PATCH_EVENT', args: { calendar_id: 'primary', event_id: 'evt1', rsvp_response: 'accepted', send_updates: 'all' } });
  assert.equal(prepared.KINDS.invite.call(c('googlecalendar'), 'decline').args.rsvp_response, 'declined');
  assert.ok(!('attendees' in prepared.KINDS.invite.call(c('googlecalendar'), 'accept').args), 'never the list of attendees: it replaces the whole of it');
  assert.deepEqual(prepared.KINDS.invite.call(c('outlook'), 'accept'), { app: 'outlook', action: 'OUTLOOK_ACCEPT_EVENT', args: { event_id: 'evt1', response_type: 'accept', send_response: true } });
  assert.deepEqual(prepared.KINDS.invite.call(c('outlook'), 'decline'), { app: 'outlook', action: 'OUTLOOK_DECLINE_EVENT', args: { event_id: 'evt1', send_response: true } });
});

test('perform answers once, through the account it was read through, and an event that is over is not answered', async () => {
  const ran = [];
  const connectors = {
    connections: async () => [{ id: 'c1', toolkit: 'googlecalendar', status: 'ACTIVE', label: 'me@example.com' }, { id: 'c2', toolkit: 'googlecalendar', status: 'ACTIVE', label: 'work@example.com', createdAt: '2026-01-01' }],
    execute: async (app, action, args, file, authorize, opts) => { await authorize({ slug: action, toolkit: { slug: app }, input_parameters: { properties: { calendar_id: {}, event_id: {}, rsvp_response: {}, send_updates: {} } } }); ran.push({ app, action, args, opts }); },
  };
  const contents = { app: 'googlecalendar', eventId: 'evt1', title: 'T', start: NOW + 1e6, end: NOW + 2e6, organiser: {}, proposed: 'accept' };
  await prepared.perform('invite', contents, { connectors, language: 'en', account: { id: 'c2', label: 'work@example.com' }, answer: 'decline', now: () => NOW });
  assert.deepEqual(ran, [{ app: 'googlecalendar', action: 'GOOGLECALENDAR_PATCH_EVENT', args: { calendar_id: 'primary', event_id: 'evt1', rsvp_response: 'declined', send_updates: 'all' }, opts: { account: 'c2' } }]);
  // two accounts and a card made for none: not known which, so nothing goes
  await assert.rejects(prepared.perform('invite', contents, { connectors, language: 'en', answer: 'accept', now: () => NOW }), (e) => /which of your Google Calendar accounts/.test(e.words) && !e.unknown);
  // the account is gone
  await assert.rejects(prepared.perform('invite', contents, { connectors, language: 'en', account: { id: 'gone', label: 'old@example.com' }, answer: 'accept', now: () => NOW }), (e) => /not connected any more/.test(e.words));
  // over
  await assert.rejects(prepared.perform('invite', { ...contents, end: NOW - 1 }, { connectors, language: 'en', account: { id: 'c1' }, answer: 'accept', now: () => NOW }), (e) => e.words === 'That event is over, so nothing was done.');
  // no answer is no call
  await assert.rejects(prepared.perform('invite', contents, { connectors, language: 'en', account: { id: 'c1' }, answer: 'no', now: () => NOW }));
  assert.equal(ran.length, 1, 'only the first reached the app');
});

test('a changed action is refused: the permission is for fields the action still has, and for one use', async () => {
  const connectors = { connections: async () => [], execute: async (app, action, args, f, authorize) => authorize({ slug: action, toolkit: { slug: app }, input_parameters: { properties: { event_id: {}, calendar_id: {}, rsvp_response: {} } } }) };
  await assert.rejects(prepared.perform('invite', { app: 'googlecalendar', eventId: 'e', end: Date.now() + 1e6 }, { connectors, language: 'en', answer: 'accept' }), (e) => /send_updates/.test(e.detail) && !e.unknown);
});
