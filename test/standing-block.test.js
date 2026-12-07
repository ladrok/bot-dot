// A standing order for the time block's card (ADR 322, #1950), through the real server: three yeses to Block it, the question once, a yes, then
// botdot makes the event in the owner's own calendar by itself with one line and an Undo, which deletes that one event, by the id the app
// answered with, and nothing else; an answer with no id leaves Undo with nothing to take back by, and says so. Never an invitation: the event
// holds no attendees, and the check on the words of its action stands. The stand-in for Claude and the stand-in connected app stand in.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, fakeConnectedApp, waitFor, feed } = require('./helpers');
const { rpcClient } = require('./memory-helpers');

const fails = {};
const answers = {};
let app, srv;
before(async () => {
  app = await fakeConnectedApp({ connected: ['googlecalendar', 'outlook'], fails, answers, authed: ['GOOGLECALENDAR_CREATE_EVENT', 'OUTLOOK_CALENDAR_CREATE_EVENT', 'GOOGLECALENDAR_DELETE_EVENT', 'OUTLOOK_DELETE_EVENT'] });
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


const DELETES = /^(GOOGLECALENDAR_DELETE_EVENT|OUTLOOK_DELETE_EVENT)$/;
const deleted = () => app.executed.filter((e) => DELETES.test(e.action));
const offersFile = () => { try { return JSON.parse(fs.readFileSync(path.join(srv.data, 'offers.json'), 'utf8')).offers; } catch { return []; } };
const orders = async () => (await srv.api('/settings/standing-orders')).data;
const stepDone = (chatId, index) => waitFor(async () => { const m = (await chatOf(chatId)).messages[index]; return m.prepared.state === 'sent' ? m : null; }, { what: 'the step by itself' });
let nth = 0;
const hour = () => { const h = 8 + (nth++ % 10); return [`${String(h).padStart(2, '0')}:00`, `${String(h).padStart(2, '0')}:30`]; };
// A look that reads the calendar and ends with a block of time of its own title, at the next free half hour of tomorrow.
async function blockLook(t, title, lead = 'A quiet hour.') {
  const [start, end] = hour();
  return look(t, `${lead}\n\n${BLOCK({ title, start, end })}`);
}
async function plainLook(reply) {
  freshDay();
  srv.hold();
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const rec = await srv.nextRun(isLook, 'the look');
  srv.reply(reply);
  srv.unhold();
  srv.release(rec);
  const r = (await looking).data;
  const chat = r.posted ? await chatOf(r.chatId) : null;
  return { rec, chatId: r.chatId, index: chat ? chat.messages.length - 1 : -1, message: chat?.messages.at(-1) };
}

test('the time block is a kind that reaches no one, and the check on the words of its call refuses a step that would', () => {
  const { KINDS } = require('../lib/prepared-actions');
  const so = require('../lib/standing-orders');
  assert.deepEqual(Object.keys(KINDS).filter((k) => so.standable(KINDS, k)).sort(), ['block', 'todo']);
  const c = { app: 'googlecalendar', title: 'x', start: Date.now() + 36e5, end: Date.now() + 72e5, zone: 'UTC' };
  assert.deepEqual(KINDS.block.standing.actions(c), ['GOOGLECALENDAR_CREATE_EVENT']);
  assert.deepEqual(KINDS.block.standing.actions({ ...c, app: 'outlook' }), ['OUTLOOK_CALENDAR_CREATE_EVENT']);
  const { forEveryBot } = require('../lib/asks');
  for (const k of ['GOOGLECALENDAR_CREATE_EVENT', 'OUTLOOK_CALENDAR_CREATE_EVENT']) assert.equal(forEveryBot(k), true, `${k} is no word that reaches people`);
  assert.equal(KINDS.block.call(c).args.send_updates, 'none', 'nobody is told');
  assert.equal(KINDS.block.call(c).args.attendees, undefined, 'nobody is invited');
});

test('three yeses to Block it, the question, a yes, then botdot blocks the time by itself and Undo deletes that one event', async (t) => {
  // the app answers the create with the id of the event it made
  answers.GOOGLECALENDAR_CREATE_EVENT = { id: 'evt-made-1' };
  for (const title of ['First block', 'Second block', 'Third block']) {
    const c = await blockLook(t, title);
    assert.equal(c.message.prepared.standing, undefined, 'no order yet: a card');
    assert.equal((await tap(c.chatId, c.index, 'block')).data.state, 'sent');
  }
  assert.deepEqual(offersFile().filter((o) => o.kind === 'block').map((o) => [o.answer, o.source]), [['yes', 'card'], ['yes', 'card'], ['yes', 'card']]);

  const q = await plainLook('Anything.\n[[standing: block]]');
  assert.match(q.rec.stdin, /- block: blocking time in your calendar/);
  assert.deepEqual(q.message.standing, { kind: 'block' });
  assert.match(q.message.text, /^You keep saying yes to this kind of step: blocking time in your calendar\. Shall I do this by myself from now on\?/);
  assert.deepEqual(q.message.choices, ['Yes', 'No']);
  srv.reply('Done.');
  await srv.api(`/chief/chats/${q.chatId}/messages`, { method: 'POST', body: { text: 'Yes' } });
  await quiet(q.chatId);
  assert.deepEqual((await orders()).standingOrders.map((o) => o.kind), ['block']);

  // the step: the event is made, no card, one line, Undo
  const before = { made: made().length, turns: chiefTurns() };
  answers.GOOGLECALENDAR_CREATE_EVENT = { id: 'evt-by-itself' };
  const s = await blockLook(t, 'By itself');
  assert.equal(s.message.prepared.standing, true);
  const done = await stepDone(s.chatId, s.index);
  assert.match(done.text, /^By myself, as you allowed: "By itself"/, 'the line says it was done once it was');
  assert.match(done.text, /\n\nA quiet hour\.$/, 'and what the look wrote besides its block is kept after it');
  assert.equal(done.prepared.standing, true);
  assert.deepEqual(done.prepared.card.buttons, [{ answer: 'undo', label: 'Undo' }]);
  assert.equal(made().length, before.made + 1);
  const call = made().at(-1);
  assert.equal(call.args.summary, 'By itself');
  assert.equal(call.args.send_updates, 'none');
  assert.equal(call.args.attendees, undefined);
  assert.equal(chiefTurns(), before.turns, 'no model ran');
  assert.deepEqual(deleted(), []);
  assert.equal(offersFile().filter((o) => o.kind === 'block').length, 3, 'a step botdot took is no yes of the owner');

  // Undo deletes the event the step made, by its id, and nothing else
  const u = await tap(s.chatId, s.index, 'undo');
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.equal(u.data.state, 'undone');
  assert.deepEqual(u.data.message.prepared.card, { title: 'Time block', status: 'Taken back', buttons: [] });
  assert.deepEqual(deleted().map((e) => [e.action, e.args]), [['GOOGLECALENDAR_DELETE_EVENT', { calendar_id: 'primary', event_id: 'evt-by-itself' }]]);
  assert.equal((await tap(s.chatId, s.index, 'undo')).status, 409);
  assert.equal(deleted().length, 1, 'once');

  // an answer with no id: the step was done, and Undo has nothing to take back by: it says so and deletes nothing
  answers.GOOGLECALENDAR_CREATE_EVENT = { done: true };
  const n = await blockLook(t, 'No id');
  await stepDone(n.chatId, n.index);
  const fail = await tap(n.chatId, n.index, 'undo');
  assert.equal(fail.status, 409);
  assert.equal(fail.data.error, "botdot couldn't take it back.");
  assert.equal(deleted().length, 1);
  assert.equal((await chatOf(n.chatId)).messages[n.index].prepared.state, 'sent', 'it still stands as done');

  // the owner ends it: the card comes again
  assert.equal((await srv.api('/settings/standing-orders/block', { method: 'DELETE' })).status, 200);
  const after = await blockLook(t, 'After the end');
  assert.equal(after.message.prepared.state, 'ready');
});

test('a time block of Outlook is made by itself and taken back through Outlook', async (t) => {
  assert.equal((await srv.api('/settings/standing-orders', { method: 'PUT', body: { allow: 'block' } })).status, 200);
  fs.writeFileSync(path.join(srv.data, 'standing-orders.json'), JSON.stringify({ day: '1970-01-01', steps: 0 }));
  answers.OUTLOOK_CALENDAR_CREATE_EVENT = { id: 'AAMkOutlookMade=' };
  const [start, end] = hour();
  const c = await look(t, `Quiet.\n\n${BLOCK({ title: 'Outlook block', start, end })}`, [OREAD()]);
  const m = await stepDone(c.chatId, c.index);
  assert.equal(m.prepared.standing, true);
  assert.equal((await tap(c.chatId, c.index, 'undo')).data.state, 'undone');
  assert.deepEqual([deleted().at(-1).action, deleted().at(-1).args], ['OUTLOOK_DELETE_EVENT', { event_id: 'AAMkOutlookMade=' }]);
});

test('a step that fails is no "done" line: the message keeps the look\'s words, the card says why with its own buttons, the owner is told no step was done, and the day\'s step is given back', async (t) => {
  assert.equal((await srv.api('/settings/standing-orders', { method: 'PUT', body: { allow: 'block' } })).status, 200);
  fs.writeFileSync(path.join(srv.data, 'standing-orders.json'), JSON.stringify({ day: '1970-01-01', steps: 0 }));
  const f = await feed(srv);
  t.after(() => f.close());
  const sent = f.events.length;
  fails.GOOGLECALENDAR_CREATE_EVENT = 'HTTP 429 too many requests';
  const before = made().length;
  const c = await blockLook(t, 'Fails by itself', 'Time for the report.');
  const m = await waitFor(async () => { const x = (await chatOf(c.chatId)).messages[c.index]; return x.prepared.state === 'failed' ? x : null; }, { what: 'the failed step' });
  delete fails.GOOGLECALENDAR_CREATE_EVENT;
  assert.equal(m.text, 'Time for the report.', 'the look\'s own words, never "By myself"');
  assert.doesNotMatch(JSON.stringify(m), /By myself/);
  assert.deepEqual(m.prepared.card.buttons.map((b) => b.answer), ['block', 'no'], 'the card as it is when a tap failed: it can be tapped again');
  assert.ok(m.prepared.error, 'it says why');
  assert.equal(made().length, before + 1, 'it tried once and the app refused it: botdot did not try again by itself');
  assert.equal((await orders()).stepsToday, 0, 'the day\'s step is given back');
  // the owner was told once, in the look\'s words, and nowhere that it was done
  await waitFor(() => f.events.slice(sent).find((e) => e.type === 'chief_reply' && e.data.chatId === c.chatId), { what: 'the notification' });
  const told = f.events.slice(sent).filter((e) => e.type === 'chief_reply' && e.data.chatId === c.chatId);
  assert.deepEqual(told.map((e) => e.data.text), ['Time for the report.']);
  // the owner may tap it themselves, and that is their step, not botdot's: no Undo
  const tapped = await tap(c.chatId, c.index, 'block');
  assert.equal(tapped.data.state, 'sent', JSON.stringify(tapped.data));
  assert.deepEqual(tapped.data.message.prepared.card.buttons, [], 'the owner\'s own tap is not a step to Undo');
  assert.equal(tapped.data.message.prepared.standing, undefined);
  assert.equal((await tap(c.chatId, c.index, 'undo')).status, 409);
  assert.equal((await srv.api('/settings/standing-orders/block', { method: 'DELETE' })).status, 200);
});

test('Not now on a standing step that failed puts the card away as any card: the Chief is told that, not that it is not known whether it went', async (t) => {
  assert.equal((await srv.api('/settings/standing-orders', { method: 'PUT', body: { allow: 'block' } })).status, 200);
  fs.writeFileSync(path.join(srv.data, 'standing-orders.json'), JSON.stringify({ day: '1970-01-01', steps: 0 }));
  fails.GOOGLECALENDAR_CREATE_EVENT = 'HTTP 429 too many requests';
  const c = await blockLook(t, 'Put away after failing', 'Time for the notes.');
  await waitFor(async () => (await chatOf(c.chatId)).messages[c.index].prepared.state === 'failed', { what: 'the failed step' });
  delete fails.GOOGLECALENDAR_CREATE_EVENT;
  assert.equal((await srv.api('/settings/standing-orders/block', { method: 'DELETE' })).status, 200);
  const r = await tap(c.chatId, c.index, 'no');
  assert.equal(r.data.state, 'declined');
  assert.equal(r.data.message.prepared.standing, undefined, 'it left the standing path');
  assert.deepEqual(r.data.message.prepared.card.buttons, []);
  srv.reply('ok');
  await srv.api(`/chief/chats/${c.chatId}/messages`, { method: 'POST', body: { text: 'thanks' } });
  await quiet(c.chatId);
  const told = srv.runs().filter(isChief).at(-1).stdin;
  assert.match(told, /I tapped Not now on the card of the time block "Put away after failing"/);
  assert.doesNotMatch(told, /not known whether it went/);
});

test('a step that is done tells the owner once, in the line that says what it did', async (t) => {
  assert.equal((await srv.api('/settings/standing-orders', { method: 'PUT', body: { allow: 'block' } })).status, 200);
  fs.writeFileSync(path.join(srv.data, 'standing-orders.json'), JSON.stringify({ day: '1970-01-01', steps: 0 }));
  const f = await feed(srv);
  t.after(() => f.close());
  const sent = f.events.length;
  answers.GOOGLECALENDAR_CREATE_EVENT = { id: 'evt-told' };
  const c = await blockLook(t, 'Told once');
  await stepDone(c.chatId, c.index);
  const told = f.events.slice(sent).filter((e) => e.type === 'chief_reply' && e.data.chatId === c.chatId);
  assert.equal(told.length, 1);
  assert.match(told[0].data.text, /^By myself, as you allowed: "Told once"/);
  assert.match(told[0].data.text, /A quiet hour\.$/, 'the notification keeps the look\'s words too');
  assert.equal((await orders()).stepsToday, 1);
  assert.equal((await srv.api('/settings/standing-orders/block', { method: 'DELETE' })).status, 200);
});
