// A look can prepare a block of time in the owner's calendar as a card (ADR 318, #1944): the look reads the owner's calendar
// in its read-only session, and its message may end with a block of a title, a day, a start and an end. The server makes the card
// from the block and from what that read returned (the events at that time are named on it, and a time no read covered gets
// none); the owner's tap on Block it makes one event in the primary calendar with nobody invited, with no Chief turn and no
// second card. Through the real server, the look's tools for connected apps, the stand-in for Claude and the stand-in
// connected app.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, fakeConnectedApp, waitFor } = require('./helpers');
const { rpcClient } = require('./memory-helpers');

const fails = {};
const answers = {};
let app, srv;
before(async () => {
  app = await fakeConnectedApp({ connected: ['googlecalendar', 'outlook'], fails, answers, authed: ['GOOGLECALENDAR_CREATE_EVENT', 'OUTLOOK_CALENDAR_CREATE_EVENT'] });
  srv = await startServer({ env: { ...app.env, BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await app.connect(srv);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0, timeZone: 'UTC' } }); // the tests run at any hour, in one zone
  await srv.api('/settings', { method: 'PUT', body: { unaskedPerDay: 10 } });
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); app.close(); });

const isLook = (x) => x.args.includes('🧭 Chief of Staff · look');
const isChief = (x) => x.args.includes('🧭 Chief of Staff');
const chiefTurns = () => srv.runs().filter(isChief).length;
const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const quiet = (id) => waitFor(async () => { const c = await chatOf(id); return !c.busy && !c.queued.length && !c.messages.at(-1)?.pending ? c : null; }, { what: 'the Chief to finish' });
const tap = (chatId, index, answer) => srv.api(`/chief/chats/${chatId}/messages/${index}/prepared`, { method: 'POST', body: { answer } });
const cards = async () => (await srv.api('/asks')).data.filter((a) => a.kind === 'connector-action');
const CREATES = /^(GOOGLECALENDAR_CREATE_EVENT|OUTLOOK_CALENDAR_CREATE_EVENT)$/;
const made = () => app.executed.filter((e) => CREATES.test(e.action));
const freshDay = () => { const f = path.join(srv.data, 'looks.json'); const s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; fs.writeFileSync(f, JSON.stringify({ ...s, posted: 0, bots: 0, overDay: undefined })); };

// Tomorrow and the day before, in UTC (the account's zone here), as the block names them.
const dayOf = (offset) => new Date(Date.now() + offset * 24 * 3600e3).toISOString().slice(0, 10);
const TOMORROW = dayOf(1);
const at = (day, time) => `${day}T${time}:00Z`;
const BLOCK = (over = {}, extra = '') => {
  const b = { title: 'Write the report', day: TOMORROW, start: '14:00', end: '16:00', ...over };
  return `[[block]]\nTitle: ${b.title}\nDay: ${b.day}\nStart: ${b.start}\nEnd: ${b.end}${extra}\n[[/block]]`;
};
const google = (title, from, to, over = {}) => ({ id: `e-${title.replace(/\W/g, "")}`, summary: title, status: 'confirmed', start: { dateTime: at(TOMORROW, from) }, end: { dateTime: at(TOMORROW, to) }, ...over });
const outlook = (subject, from, to) => ({ id: `AAMk-${subject}`, subject, isAllDay: false, isCancelled: false, start: { dateTime: `${TOMORROW}T${from}:00`, timeZone: 'UTC' }, end: { dateTime: `${TOMORROW}T${to}:00`, timeZone: 'UTC' } });
// A read of the primary Google calendar over the day before and the day after tomorrow, which holds `items`.
const GREAD = (items = [], args = {}) => ({ app: 'googlecalendar', action: 'GOOGLECALENDAR_EVENTS_LIST', args: { calendarId: 'primary', timeMin: at(dayOf(0), '00:00'), timeMax: at(dayOf(3), '00:00'), singleEvents: true, ...args }, answer: { items } });
const OREAD = (value = []) => ({ app: 'outlook', action: 'OUTLOOK_GET_CALENDAR_VIEW', args: { start_datetime: at(dayOf(0), '00:00'), end_datetime: at(dayOf(3), '00:00') }, answer: { value } });

// A plain look that makes `reads` of the calendar and ends its message with `reply`. Returns the chat, the message's place and the message.
async function look(t, reply, reads = [GREAD()]) {
  freshDay();
  srv.hold();
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const rec = await srv.nextRun(isLook, 'the look');
  for (const read of reads) {
    answers[read.action] = read.answer;
    const tools = rpcClient(t, 'connectors-mcp.js', rec.connectors.env);
    const r = await tools.call('connector_run', { app: read.app, action: read.action, arguments: read.args });
    assert.ok(!r.isError, JSON.stringify(r));
  }
  srv.reply(reply);
  srv.unhold();
  srv.release(rec);
  const r = (await looking).data;
  assert.deepEqual([r.looked, r.posted], [true, true], JSON.stringify(r));
  const chat = await chatOf(r.chatId);
  return { chatId: r.chatId, index: chat.messages.length - 1, message: chat.messages.at(-1) };
}

test('the look is told it may prepare a block of time, with its four lines and what it may not put in it', async () => {
  srv.hold();
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const rec = await srv.nextRun(isLook, 'the look');
  assert.match(rec.system, /A block of time in the owner's own calendar/);
  assert.match(rec.system, /\[\[block\]\]\nTitle: what the time is for, in a few words\nDay: YYYY-MM-DD\nStart: HH:MM\nEnd: HH:MM\n\[\[\/block\]\]/);
  assert.match(rec.system, /at most 4 hours; not in the past/);
  assert.match(rec.system, /Both ends of the window are times with an offset or Z/);
  assert.match(rec.system, /a block that names a person is thrown away/);
  assert.match(rec.system, /no draft, \[\[invite\]\] or \[\[todo\]\] in the same message/);
  srv.reply('NOTHING');
  srv.unhold();
  srv.release(rec);
  await looking;
});

test('a block over a time the look read becomes a card: the title, when, that nobody is invited; Block it and Not now', async (t) => {
  const { message } = await look(t, `Tomorrow has no gap before the deadline.\n\n${BLOCK()}`);
  assert.equal(message.text, 'Tomorrow has no gap before the deadline.', 'the block is not in the text');
  const p = message.prepared;
  assert.deepEqual([p.kind, p.state], ['block', 'ready']);
  assert.equal(p.lines[0], 'Write the report');
  assert.match(p.lines[1], /^\w{3}, \w{3} \d+ · 14:00–16:00$/);
  assert.deepEqual(p.lines.slice(2), ['Nobody is invited.'], 'the calendar read shows nothing else then');
  assert.deepEqual(p.card, { title: 'Time block', status: 'Not blocked', buttons: [{ answer: 'block', label: 'Block it', primary: true }, { answer: 'no', label: 'Not now' }] });
  assert.equal(p.contents, undefined, 'the contents stay with the server');
  assert.equal(message.choices, undefined, 'the card has its own buttons');
});

test('the card says when something else is at that time, from what the look read: an overlap is named, a neighbour is not', async (t) => {
  const { message } = await look(t, `Tomorrow is full.\n\n${BLOCK()}`, [GREAD([
    google('Standup', '14:30', '15:00'),
    google('Lunch', '12:00', '14:00'), // ends when the block starts: not in the way
    google('Review', '15:30', '17:00'),
    google('Declined thing', '14:00', '15:00', { attendees: [{ self: true, responseStatus: 'declined' }] }),
  ])]);
  assert.deepEqual(message.prepared.lines.slice(2), ['Nobody is invited.', 'Already in your calendar then: Standup (14:30–15:00), Review (15:30–17:00)']);
  assert.equal(message.prepared.state, 'ready', 'it can still be blocked: the owner decides');
});

test('Block it makes one event in the primary calendar with no attendees, no invitation mail and no meeting link; the card says it was done', async (t) => {
  const { chatId, index } = await look(t, `Tomorrow has no gap.\n\n${BLOCK()}`);
  const before = { turns: chiefTurns(), done: made().length };
  const r = await tap(chatId, index, 'block');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.state, 'sent');
  assert.equal(made().length, before.done + 1);
  const call = made().at(-1);
  assert.deepEqual(call, { action: 'GOOGLECALENDAR_CREATE_EVENT', args: { calendar_id: 'primary', summary: 'Write the report', start_datetime: `${TOMORROW}T14:00:00`, timezone: 'UTC', event_duration_hour: 2, event_duration_minutes: 0, send_updates: 'none', create_meeting_room: false }, account: 'ca_googlecalendar' });
  assert.ok(!Object.keys(call.args).some((k) => /attendee/i.test(k)), 'nobody is invited');
  assert.equal(chiefTurns(), before.turns, 'no model ran between the tap and the event');
  assert.deepEqual(await cards(), [], 'no second card');
  const m = (await chatOf(chatId)).messages[index];
  assert.equal(m.prepared.state, 'sent');
  assert.deepEqual(m.prepared.card, { title: 'Time block', status: 'Blocked', buttons: [] });
  assert.deepEqual(r.data.message.prepared, m.prepared);
  const again = await tap(chatId, index, 'block');
  assert.equal(again.status, 409);
  assert.equal(again.data.error, 'You blocked it already.');
  assert.equal(made().length, before.done + 1, 'a second tap makes nothing');
});

test('two taps at the same moment make one event', async (t) => {
  const { chatId, index } = await look(t, `Tomorrow has no gap.\n\n${BLOCK()}`);
  const n = made().length;
  const both = await Promise.all([tap(chatId, index, 'block'), tap(chatId, index, 'block')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(made().length, n + 1);
});

test('Not now makes nothing and puts the card away; the Chief is told with its next turn', async (t) => {
  const { chatId, index } = await look(t, `Tomorrow has no gap.\n\n${BLOCK({ title: 'Deep work' })}`);
  const n = made().length;
  const r = await tap(chatId, index, 'no');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(made().length, n);
  const m = (await chatOf(chatId)).messages[index];
  assert.deepEqual([m.prepared.state, m.prepared.card.folded, m.prepared.card.buttons], ['declined', true, []]);
  assert.equal((await tap(chatId, index, 'block')).status, 409, 'a no is final for the card');
  srv.reply('Noted.');
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'Thanks' } });
  await quiet(chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /I tapped Not now on the card of the time block "Deep work" \(.+\): nothing was blocked\./);
});

test('a block that names a person, is too long, is in the past or is no time is refused: the message is its text alone and nothing is made', async (t) => {
  const n = made().length;
  for (const [what, reply] of [
    ['a With line', BLOCK({}, '\nWith: Anna')],
    ['an Attendees line', BLOCK({}, '\nAttendees: anna@example.com')],
    ['an address in the title', BLOCK({ title: 'Call anna@example.com' })],
    ['more than 4 hours', BLOCK({ start: '09:00', end: '13:01' })],
    ['yesterday', BLOCK({ day: dayOf(-1) })],
    ['an end before the start', BLOCK({ start: '16:00', end: '14:00' })],
    ['no length', BLOCK({ start: '14:00', end: '14:00' })],
    ['a day that is not one', BLOCK({ day: '2026-02-30' })],
    ['an hour that is not one', BLOCK({ start: '25:00', end: '26:00' })],
    ['no title', BLOCK({ title: '   ' })],
    ['a line with no key', BLOCK({}, '\nInvite Anna Kowalska')],
  ]) {
    const { message } = await look(t, `Tomorrow has no gap.\n\n${reply}`);
    assert.equal(message.prepared, undefined, what);
    assert.equal(message.text, 'Tomorrow has no gap.', what);
  }
  assert.equal(made().length, n);
});

test('exactly 4 hours is allowed, and a block of more than one in a message takes the last that parses', async (t) => {
  const { message } = await look(t, `Tomorrow has no gap.\n\n${BLOCK({ start: '09:00', end: '13:00' })}\n\n${BLOCK({ title: 'Second', start: '10:00', end: '11:00' })}`);
  assert.equal(message.prepared.lines[0], 'Second');
  assert.equal(message.text, 'Tomorrow has no gap.');
});

test('a time no read of the look covered gets no card: nothing read, another calendar, a window that stops short, no window, an answer in a shape the server does not read', async (t) => {
  for (const [what, reads] of [
    ['it read nothing', []],
    ['another calendar', [GREAD([], { calendarId: 'team@group.calendar.google.com' })]],
    ['a window that stops before the block', [GREAD([], { timeMax: at(TOMORROW, '15:00') })]],
    ['a window that starts after it', [GREAD([], { timeMin: at(TOMORROW, '14:30') })]],
    ['no window', [GREAD([], { timeMin: undefined, timeMax: undefined })]],
    ['a window with no offset', [GREAD([], { timeMin: `${dayOf(0)}T00:00:00`, timeMax: `${dayOf(3)}T00:00:00` })]],
    ['an answer with no list', [{ ...GREAD(), answer: { somethingElse: true } }]],
    ['a search (q)', [GREAD([], { q: 'deadline' })]],
    ['recurring events not expanded', [GREAD([], { singleEvents: undefined })]],
    ['a page after the first', [GREAD([], { pageToken: 'abc' })]],
    ['a further page to come', [{ ...GREAD(), answer: { items: [], nextPageToken: 'more' } }]],
    ['a list cut at its limit', [GREAD([google('A', '10:00', '11:00'), google('B', '11:00', '12:00')], { maxResults: 2 })]],
    ['Outlook: a meeting in a zone the server cannot read', [OREAD([{ ...outlook('Sync', '14:30', '15:00'), start: { dateTime: `${TOMORROW}T14:30:00`, timeZone: 'W. Europe Standard Time' }, end: { dateTime: `${TOMORROW}T15:00:00`, timeZone: 'W. Europe Standard Time' } }])]],
    ['Outlook: a filter', [{ ...OREAD(), args: { ...OREAD().args, filter: "contains(subject,'x')" } }]],
    ['Outlook: a further page to come', [{ ...OREAD(), answer: { value: [], '@odata.nextLink': 'https://graph/next' } }]],
  ]) {
    const { message } = await look(t, `Tomorrow has no gap.\n\n${BLOCK()}`, reads);
    assert.equal(message.prepared, undefined, what);
    assert.equal(message.text, 'Tomorrow has no gap.', what);
  }
});

test('a block does not carry over from one look to the next: what an earlier look read is not read again', async (t) => {
  const first = await look(t, `Tomorrow has no gap.\n\n${BLOCK()}`);
  assert.ok(first.message.prepared);
  const next = await look(t, `Tomorrow has no gap.\n\n${BLOCK()}`, []);
  assert.equal(next.message.prepared, undefined);
});

test('with two calendars read for that time the block is refused, not guessed', async (t) => {
  const { message } = await look(t, `Tomorrow has no gap.\n\n${BLOCK()}`, [GREAD(), OREAD()]);
  assert.equal(message.prepared, undefined);
});

test('Outlook: the event is made with its own action, a subject and a time in UTC, and no attendees', async (t) => {
  const a = await look(t, `Tomorrow has no gap.\n\n${BLOCK({ start: '08:00', end: '09:30' })}`, [OREAD([outlook('Sync', '09:00', '10:00')])]);
  assert.deepEqual(a.message.prepared.lines.slice(2), ['Nobody is invited.', 'Already in your calendar then: Sync (09:00–10:00)']);
  const r = await tap(a.chatId, a.index, 'block');
  assert.equal(r.data.state, 'sent', JSON.stringify(r.data));
  assert.deepEqual(made().at(-1), { action: 'OUTLOOK_CALENDAR_CREATE_EVENT', args: { subject: 'Write the report', start_datetime: `${TOMORROW}T08:00:00`, end_datetime: `${TOMORROW}T09:30:00`, time_zone: 'UTC' }, account: 'ca_outlook' });
});

test('a failed block says why on the card, can be tapped again, and the Chief is told once what is done', async (t) => {
  const { chatId, index } = await look(t, `Tomorrow has no gap.\n\n${BLOCK()}`);
  fails.GOOGLECALENDAR_CREATE_EVENT = 'HTTP 429 too many requests';
  const r = await tap(chatId, index, 'block');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.state, 'failed');
  assert.equal(r.data.message.prepared.error, 'Google Calendar is busy. Try again in a minute.');
  assert.deepEqual(r.data.message.prepared.card.buttons.map((b) => b.answer), ['block', 'no'], 'it can be tapped again');
  delete fails.GOOGLECALENDAR_CREATE_EVENT;
  const again = await tap(chatId, index, 'block');
  assert.equal(again.data.state, 'sent');
  srv.reply('Good.');
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'ok' } });
  await quiet(chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /I tapped Block it on the card of the time block "Write the report" \(.+\): botdot made the event itself in my calendar, exactly as the card said, with nobody invited\./);
});

test('a block that may have been made is not tapped again: no buttons, and the words say to look in the calendar', async (t) => {
  const { chatId, index } = await look(t, `Tomorrow has no gap.\n\n${BLOCK()}`);
  fails.GOOGLECALENDAR_CREATE_EVENT = 'The request timed out';
  const cut = await tap(chatId, index, 'block');
  delete fails.GOOGLECALENDAR_CREATE_EVENT;
  assert.equal(cut.data.state, 'unknown');
  assert.match(cut.data.message.prepared.error, /may or may not have been blocked\. Look in your calendar/);
  assert.deepEqual([cut.data.message.prepared.card.status, cut.data.message.prepared.card.buttons], ['Maybe blocked', []]);
  const more = await tap(chatId, index, 'block');
  assert.equal(more.status, 409);
  assert.match(more.data.error, /look in your calendar first/);
});

test('a card takes the answers of its kind: a block not yes, accept or decline', async (t) => {
  const { chatId, index } = await look(t, `Tomorrow has no gap.\n\n${BLOCK()}`);
  for (const answer of ['yes', 'accept', 'decline', 'maybe']) {
    const bad = await tap(chatId, index, answer);
    assert.equal(bad.status, 400, answer);
    assert.equal(bad.data.error, answer === 'maybe' ? 'Answer "yes" or "no".' : 'Answer "block" or "no".', answer);
  }
  assert.equal((await chatOf(chatId)).messages[index].prepared.state, 'ready');
});

test('a message with a block and an invitation has the invitation\'s card alone, and one with a mail draft no block', async (t) => {
  const invite = `[[invite]]\nEvent: evt1\nAnswer: accept\n[[/invite]]`;
  const read = GREAD([{ id: 'evt1', summary: "Anna's workshop", status: 'confirmed', eventType: 'default', start: { dateTime: new Date(Date.now() + 30 * 3600e3).toISOString() }, end: { dateTime: new Date(Date.now() + 31 * 3600e3).toISOString() }, organizer: { email: 'anna@example.com' }, attendees: [{ email: 'me@example.com', self: true, responseStatus: 'needsAction' }] }]);
  const both = await look(t, `Two things.\n\n${invite}\n\n${BLOCK()}`, [read]);
  assert.equal(both.message.prepared.kind, 'invite');
  assert.equal(both.message.text, 'Two things.');
  const mail = await look(t, `Reply to Anna.\n\n${BLOCK()}\n\n[[draft]]\nTo: anna@example.com\nSubject: Hi\n\nHello\n[[/draft]]`);
  assert.notEqual(mail.message.prepared?.kind, 'block');
});

test('the look still writes nothing: only reads reached the app before the tap', async (t) => {
  app.executed.length = 0;
  await look(t, `Tomorrow has no gap.\n\n${BLOCK()}`);
  assert.deepEqual(app.executed.map((e) => e.action).filter((a) => !/EVENTS_LIST|GET_CALENDAR_VIEW/.test(a)), []);
});

test('the Chief that answers the owner in that chat is told the card is there, and that botdot makes the event itself', async (t) => {
  const { chatId } = await look(t, `Tomorrow has no gap.\n\n${BLOCK()}`);
  srv.reply('Sure.');
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'What time is it?' } });
  await quiet(chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /A card under it with Block it and Not now holds the time "Write the report" \(.+\) in my calendar, with nobody invited: it waits for my tap, and botdot makes the event itself/);
});
