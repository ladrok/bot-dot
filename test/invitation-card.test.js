// A look can prepare the answer to an invitation as a card (ADR 308, #1942): the look reads the owner's calendar in its
// read-only session, and its message may end with a block naming an invitation the owner has not answered and the answer
// it proposes. The server makes the card from what that read returned and refuses any other event; the owner's tap on
// Accept or Decline sets their own answer on that event and nothing else, with no Chief turn and no second card. Through
// the real server, the look's tools for connected apps, the stand-in for Claude and the stand-in connected app.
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
  app = await fakeConnectedApp({ connected: ['googlecalendar', 'outlook'], fails, answers, authed: ['GOOGLECALENDAR_PATCH_EVENT'] });
  srv = await startServer({ env: { ...app.env, BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await app.connect(srv);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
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
const answered = () => app.executed.filter((e) => /^(GOOGLECALENDAR_PATCH_EVENT|OUTLOOK_(ACCEPT|DECLINE)_EVENT)$/.test(e.action));
const freshDay = () => { const f = path.join(srv.data, 'looks.json'); const s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; fs.writeFileSync(f, JSON.stringify({ ...s, posted: 0, bots: 0, overDay: undefined })); };

const hours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
// Tomorrow at 10:00 UTC and 11:00: a future event that never crosses midnight, whatever the hour the tests run at (the
// card reads the day and time in the server's zone, UTC, and an event across midnight shows both days).
const DAY = 24 * 3600e3;
const tomorrowAt = (h) => new Date(Math.floor(Date.now() / DAY) * DAY + DAY + h * 3600e3).toISOString();
const google = (over = {}) => ({
  id: 'evt1', summary: "Anna's workshop", status: 'confirmed', eventType: 'default',
  start: { dateTime: tomorrowAt(10) }, end: { dateTime: tomorrowAt(11) },
  organizer: { email: 'anna@example.com', displayName: 'Anna Kowalska' },
  attendees: [{ email: 'anna@example.com', organizer: true, responseStatus: 'accepted' }, { email: 'me@example.com', self: true, responseStatus: 'needsAction' }],
  ...over,
});
const outlook = (over = {}) => ({
  id: 'AAMkAGI2', subject: 'Budget review', isOrganizer: false, isCancelled: false, isAllDay: false,
  responseStatus: { response: 'notResponded' }, organizer: { emailAddress: { name: 'Bea Nowak', address: 'bea@example.com' } },
  start: { dateTime: tomorrowAt(10).replace('Z', ''), timeZone: 'UTC' }, end: { dateTime: tomorrowAt(11).replace('Z', ''), timeZone: 'UTC' },
  ...over,
});
const BLOCK = (event, answer = 'accept') => `[[invite]]\nEvent: ${event}\nAnswer: ${answer}\n[[/invite]]`;

// A plain look that reads the calendar (`read`: the app, its action, the arguments and what it answers with) and ends its
// message with `reply`. Returns the chat, the message's place and the message.
async function look(t, reply, read = { app: 'googlecalendar', action: 'GOOGLECALENDAR_EVENTS_LIST', args: { calendarId: 'primary' }, answer: { items: [google()] } }) {
  freshDay();
  srv.hold();
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const rec = await srv.nextRun(isLook, 'the look');
  if (read) {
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

test('the look is told it may prepare the answer to an unanswered invitation, and the server announces the cards', async (t) => {
  assert.ok((await srv.api('/version')).data.features.includes('prepared-cards'));
  srv.hold();
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const rec = await srv.nextRun(isLook, 'the look');
  assert.match(rec.system, /An invitation to an event in the owner's calendar that they have not answered/);
  assert.match(rec.system, /\[\[invite\]\]\nEvent: the event's id, exactly as the calendar returned it\nAnswer: accept\n\[\[\/invite\]\]/);
  srv.reply('NOTHING');
  srv.unhold();
  srv.release(rec);
  await looking;
});

test('a block for an invitation the look read becomes a card: the event, when, who invited, that the organiser is told; Accept, Decline, Not now', async (t) => {
  const { message } = await look(t, `Anna invited you to her workshop on Tuesday.\n\n${BLOCK('evt1', 'accept')}`);
  assert.equal(message.text, 'Anna invited you to her workshop on Tuesday.', 'the block is not in the text');
  const p = message.prepared;
  assert.deepEqual([p.kind, p.state, p.proposed], ['invite', 'ready', 'accept']);
  assert.equal(p.lines[0], "Anna's workshop");
  assert.match(p.lines[1], /^\w{3}, \w{3} \d+ · \d\d:\d\d–\d\d:\d\d$/);
  assert.deepEqual(p.lines.slice(2), ['Invited by Anna Kowalska', 'The organiser is told your answer.']);
  assert.deepEqual(p.card, { title: 'Invitation', status: 'Not answered', buttons: [{ answer: 'accept', label: 'Accept', primary: true }, { answer: 'decline', label: 'Decline' }, { answer: 'no', label: 'Not now' }] });
  assert.equal(p.contents, undefined, 'the contents stay with the server');
  assert.equal(message.draft, undefined);
  assert.equal(message.choices, undefined, 'the card has its own buttons');
});

test('Accept sets the owner\'s own answer on that event and nothing else, with no Chief turn and no second card; the card says it was done', async (t) => {
  const { chatId, index } = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`);
  const before = { turns: chiefTurns(), done: answered().length };
  const r = await tap(chatId, index, 'accept');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.state, 'sent');
  assert.equal(answered().length, before.done + 1);
  assert.deepEqual(answered().at(-1), { action: 'GOOGLECALENDAR_PATCH_EVENT', args: { calendar_id: 'primary', event_id: 'evt1', rsvp_response: 'accepted', send_updates: 'all' }, account: 'ca_googlecalendar' });
  assert.equal(chiefTurns(), before.turns, 'no model ran between the tap and the answer');
  assert.deepEqual(await cards(), [], 'no second card');
  const m = (await chatOf(chatId)).messages[index];
  assert.deepEqual([m.prepared.state, m.prepared.answered], ['sent', 'accepted']);
  assert.deepEqual(m.prepared.card, { title: 'Invitation', status: 'Accepted', buttons: [] });
  assert.deepEqual(r.data.message.prepared, m.prepared);
});

test('Decline answers declined, whatever the look proposed; a second tap and a tap in another app answer nothing more', async (t) => {
  const { chatId, index } = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`);
  const n = answered().length;
  assert.equal((await tap(chatId, index, 'decline')).status, 200);
  assert.equal(answered().at(-1).args.rsvp_response, 'declined');
  assert.equal((await chatOf(chatId)).messages[index].prepared.card.status, 'Declined');
  const again = await tap(chatId, index, 'accept');
  assert.equal(again.status, 409);
  assert.equal(again.data.error, 'You answered it already.');
  assert.equal((await tap(chatId, index, 'no')).status, 409);
  assert.equal(answered().length, n + 1);
});

test('two taps at the same moment answer once', async (t) => {
  const { chatId, index } = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`);
  const n = answered().length;
  const both = await Promise.all([tap(chatId, index, 'accept'), tap(chatId, index, 'decline')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(answered().length, n + 1);
});

test('Not now answers nothing and puts the card away; the Chief is told with its next turn', async (t) => {
  const { chatId, index } = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'decline')}`);
  const n = answered().length;
  const r = await tap(chatId, index, 'no');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(answered().length, n);
  const m = (await chatOf(chatId)).messages[index];
  assert.deepEqual([m.prepared.state, m.prepared.card.folded, m.prepared.card.buttons], ['declined', true, []]);
  assert.equal((await tap(chatId, index, 'accept')).status, 409, 'a no is final for the card');
  srv.reply('Noted.');
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'Thanks' } });
  await quiet(chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /I tapped Not now on the card of the invitation "Anna's workshop" \(.+\): nothing was answered\./);
});

test('an event id the look was not handed is refused: the message is its text alone', async (t) => {
  const n = answered().length;
  const { message } = await look(t, `Anna invited you.\n\n${BLOCK('someone-elses-event', 'accept')}`);
  assert.equal(message.text, 'Anna invited you.');
  assert.equal(message.prepared, undefined);
  assert.equal(answered().length, n);
});

test('an event of a look that read nothing is refused, and so is one the look read in another look', async (t) => {
  const no = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`, null);
  assert.equal(no.message.prepared, undefined, 'it read no calendar in this look');
  const first = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`);
  assert.ok(first.message.prepared);
  const next = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`, null);
  assert.equal(next.message.prepared, undefined, 'what an earlier look was handed is not handed again');
});

test('an invitation already answered, one that has started, one the owner organises and one of another calendar get no card', async (t) => {
  const me = (responseStatus) => [{ email: 'me@example.com', self: true, responseStatus }];
  for (const [what, e, args] of [
    ['answered', google({ attendees: me('accepted') }), { calendarId: 'primary' }],
    ['started', google({ start: { dateTime: hours(-1) }, end: { dateTime: hours(1) } }), { calendarId: 'primary' }],
    ['organised by the owner', google({ organizer: { email: 'me@example.com', self: true } }), { calendarId: 'primary' }],
    ['another calendar', google(), { calendarId: 'team@group.calendar.google.com' }],
  ]) {
    const { message } = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`, { app: 'googlecalendar', action: 'GOOGLECALENDAR_EVENTS_LIST', args, answer: { items: [e] } });
    assert.equal(message.prepared, undefined, what);
    assert.equal(message.text, 'Anna invited you.', what);
  }
});

test('a failed answer says why on the card, can be tapped again, and the Chief is told once what is done', async (t) => {
  const { chatId, index } = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`);
  fails.GOOGLECALENDAR_PATCH_EVENT = 'HTTP 429 too many requests';
  const r = await tap(chatId, index, 'accept');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.state, 'failed');
  assert.equal(r.data.message.prepared.error, 'Google Calendar is busy. Try again in a minute.');
  assert.deepEqual(r.data.message.prepared.card.buttons.map((b) => b.answer), ['accept', 'decline', 'no'], 'it can be tapped again');
  delete fails.GOOGLECALENDAR_PATCH_EVENT;
  const n = answered().length;
  const again = await tap(chatId, index, 'decline');
  assert.equal(again.data.state, 'sent');
  assert.equal(answered().length, n + 1);
  srv.reply('Good.');
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'ok' } });
  await quiet(chatId);
  const told = srv.runs().filter(isChief).at(-1).stdin;
  assert.match(told, /I tapped Decline on the card of the invitation "Anna's workshop" \(.+\): botdot answered it itself, exactly as the card said, and the organiser was told\./);
});

test('an answer that may have gone through is not tapped again: no buttons, and the words say to look in the calendar', async (t) => {
  const { chatId, index } = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`);
  assert.equal((await tap(chatId, index, 'accept')).data.state, 'sent'); // a normal answer first: the next card is the one that is cut off
  const two = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`);
  fails.GOOGLECALENDAR_PATCH_EVENT = 'The request timed out';
  const cut = await tap(two.chatId, two.index, 'accept');
  delete fails.GOOGLECALENDAR_PATCH_EVENT;
  assert.equal(cut.data.state, 'unknown');
  assert.match(cut.data.message.prepared.error, /may or may not have gone through\. Look in your calendar/);
  assert.deepEqual([cut.data.message.prepared.card.status, cut.data.message.prepared.card.buttons], ['Maybe answered', []]);
  const more = await tap(two.chatId, two.index, 'accept');
  assert.equal(more.status, 409);
  assert.match(more.data.error, /look in your calendar first/);
});

test('a card takes the answers of its kind: an invitation not yes, and another message nothing', async (t) => {
  const { chatId, index } = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`);
  const bad = await tap(chatId, index, 'yes');
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error, 'Answer "accept", "decline" or "no".');
  assert.equal((await tap(chatId, index, 'maybe')).status, 400);
  assert.equal((await tap(chatId, 99, 'accept')).status, 404);
  assert.equal((await chatOf(chatId)).messages[index].prepared.state, 'ready');
});

test('Outlook: an invitation not responded to is answered with its accept and decline actions, telling the organiser', async (t) => {
  const read = { app: 'outlook', action: 'OUTLOOK_GET_CALENDAR_VIEW', args: { start_datetime: hours(0), end_datetime: hours(72) }, answer: { value: [outlook()] } };
  const a = await look(t, `Bea invited you to a budget review.\n\n${BLOCK('AAMkAGI2', 'accept')}`, read);
  assert.equal(a.message.prepared.lines[0], 'Budget review');
  assert.deepEqual((await tap(a.chatId, a.index, 'accept')).data.state, 'sent');
  assert.deepEqual(answered().at(-1), { action: 'OUTLOOK_ACCEPT_EVENT', args: { event_id: 'AAMkAGI2', response_type: 'accept', send_response: true } });
  const d = await look(t, `Bea invited you to a budget review.\n\n${BLOCK('AAMkAGI2', 'decline')}`, read);
  assert.deepEqual((await tap(d.chatId, d.index, 'decline')).data.state, 'sent');
  assert.deepEqual(answered().at(-1), { action: 'OUTLOOK_DECLINE_EVENT', args: { event_id: 'AAMkAGI2', send_response: true } });
});

test('the look still writes nothing: only reads reached the app before the tap', async (t) => {
  app.executed.length = 0;
  await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`);
  assert.deepEqual(app.executed.map((e) => e.action).filter((a) => !/EVENTS_LIST|GET_CALENDAR_VIEW/.test(a)), []);
});

test('the Chief that answers the owner in that chat is told the card is there, and that botdot answers it itself', async (t) => {
  const { chatId } = await look(t, `Anna invited you.\n\n${BLOCK('evt1', 'accept')}`);
  srv.reply('Sure.');
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'What time is it?' } });
  await quiet(chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /A card under it with Accept, Decline and Not now answers the invitation "Anna's workshop" \(.+\): it waits for my tap, and botdot sets my answer itself/);
});
