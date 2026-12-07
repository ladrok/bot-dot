// A standing order for the to-do card (ADR 322, #1950), through the real server: three yeses to Add, the question once, a yes, then botdot adds
// the to-do or sets the reminder by itself with one line and an Undo, which takes out what the step made and nothing else; five a day; ended by
// the owner; and a no holds the question for 90 days (a mail's and an invitation's order are refused in test/standing-orders-wiring.test.js). The stand-in for Claude and the stand-in connected app stand in for the rest.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, fakeConnectedApp, waitFor, writeData } = require('./helpers');
const { rpcClient } = require('./memory-helpers');
const mailTodos = require('../lib/mail-todos');

const answers = {};
let app, srv;
before(async () => {
  app = await fakeConnectedApp({ connected: ['gmail', 'outlook'], answers });
  srv = await startServer({ env: { ...app.env, BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await app.connect(srv);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
  await srv.api('/settings', { method: 'PUT', body: { unaskedPerDay: 10 } });
  writeData(path.join(srv.data, 'company.json'), { id: 'p1', name: 'Fernhill', start: 'fernhill.app', phase: 'running', startedAt: new Date().toISOString() });
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); app.close(); });

const isLook = (x) => x.args.includes('🧭 Chief of Staff · look');
const isChief = (x) => x.args.includes('🧭 Chief of Staff');
const chiefTurns = () => srv.runs().filter(isChief).length;
const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const quiet = (id) => waitFor(async () => { const c = await chatOf(id); return !c.busy && !c.queued.length && !c.messages.at(-1)?.pending ? c : null; }, { what: 'the Chief to finish' });
const tap = (chatId, index, answer) => srv.api(`/chief/chats/${chatId}/messages/${index}/prepared`, { method: 'POST', body: { answer } });
const cards = async () => (await srv.api('/asks')).data.filter((a) => a.kind === 'connector-action');
const todos = async () => (await srv.api('/company?project=p1')).data.company.todos;
const reminders = async () => (await srv.api('/chief/reminders')).data;
const WRITES = (e) => /SEND|CREATE|PATCH|UPDATE|DELETE|ACCEPT|DECLINE|REPLY|FORWARD/.test(e.action); // what the app was written to with, among the reads botdot makes on its own
const freshDay = () => { const f = path.join(srv.data, 'looks.json'); const s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; fs.writeFileSync(f, JSON.stringify({ ...s, posted: 0, bots: 0, overDay: undefined })); };

const zone = async () => (await srv.api('/settings/quiet-hours')).data.timeZone;
const ahead = async (days) => mailTodos.dayOf(Date.now() + days * 86400e3, await zone());
const gmail = (over = {}) => ({ messageId: 'm100', threadId: 't100', sender: 'Anna Kowalska <anna@example.com>', subject: 'Contract for Friday', ...over });
const outlookMail = (over = {}) => ({ id: 'AAMkMAIL1', subject: 'Budget form', from: { emailAddress: { name: 'Bea Nowak', address: 'bea@example.com' } }, receivedDateTime: new Date().toISOString(), webLink: 'https://outlook.office365.com/owa/?ItemID=AAMkMAIL1&exvsurl=1&viewmodel=ReadMessageItem', ...over });
const block = (fields) => `[[todo]]\n${Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join('\n')}\n[[/todo]]`;

// A plain look that reads mail (`read`: the app, its action, the arguments and what it answers with) and ends its message with
// `reply`. Returns the chat, the message's place and the message.
async function look(t, reply, read = { app: 'gmail', action: 'GMAIL_FETCH_EMAILS', args: { query: 'is:unread' }, answer: { messages: [gmail()] } }) {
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


const offersFile = () => { try { return JSON.parse(fs.readFileSync(path.join(srv.data, 'offers.json'), 'utf8')).offers; } catch { return []; } };
const orders = async () => (await srv.api('/settings/standing-orders')).data;
let n = 0;
// A look that reads one mail and ends with a to-do block for it (a reminder when no project): returns what look() does.
async function mailLook(t, fields, lead = 'Something to do.') {
  const id = `m9${++n}`;
  return look(t, `${lead}\n\n${block({ ...fields, Mail: id })}`, { app: 'gmail', action: 'GMAIL_FETCH_EMAILS', args: { query: 'is:unread' }, answer: { messages: [gmail({ messageId: id, subject: `Mail ${n}` })] } });
}
// A look that reads nothing and says `reply`, with what it was told.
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
  return { rec, posted: r.posted, chatId: r.chatId, index: chat ? chat.messages.length - 1 : -1, message: chat?.messages.at(-1) };
}
const stepDone = (chatId, index) => waitFor(async () => { const m = (await chatOf(chatId)).messages[index]; return m.prepared.state === 'sent' ? m : null; }, { what: 'the step by itself' });

test('the to-do and the reminder are kinds that reach no one; a mail and the answer to an invitation are not', () => {
  const { KINDS } = require('../lib/prepared-actions');
  const so = require('../lib/standing-orders');
  assert.deepEqual(Object.keys(KINDS).filter((k) => so.standable(KINDS, k)).sort(), ['block', 'todo']); // the time block's own steps are in test/standing-block.test.js
  assert.equal(KINDS.mail.reachesNoOne, false);
  assert.equal(KINDS.invite.reachesNoOne, false);
});

test('three yeses to Add, then one question, a yes, and botdot adds the to-do by itself, once, with Undo, up to five a day, and the owner ends it', async (t) => {
  const day = await ahead(6);
  // three yeses: the owner taps Add on a to-do, a reminder and a to-do
  for (const fields of [{ Text: 'First', Day: day, Project: 'Fernhill' }, { Text: 'Second', Day: day }, { Text: 'Third', Project: 'Fernhill' }]) {
    const c = await mailLook(t, fields);
    assert.equal(c.message.prepared.standing, undefined, 'no order yet: a card');
    assert.equal((await tap(c.chatId, c.index, 'add')).data.state, 'sent');
  }
  assert.deepEqual(offersFile().filter((o) => o.kind === 'todo').map((o) => [o.answer, o.source]), [['yes', 'card'], ['yes', 'card'], ['yes', 'card']]);
  assert.deepEqual((await orders()).standingOrders, []);

  // the next plain look is told of it, and its line is turned into the question; a made-up kind is not
  const q = await plainLook('Anything.\n[[standing: todo]]');
  assert.match(q.rec.stdin, /Standing orders on offer/);
  assert.match(q.rec.stdin, /- todo: adding a to-do or a reminder from a mail/);
  assert.match(q.rec.system, /\[\[standing: kind\]\]/);
  assert.deepEqual(q.message.standing, { kind: 'todo' });
  assert.equal(q.message.text, 'You keep saying yes to this kind of step: adding a to-do or a reminder from a mail. Shall I do this by myself from now on? I will tell you each time in one line, with an Undo button.');
  assert.deepEqual(q.message.choices, ['Yes', 'No']);
  // asked once: the next look is told nothing of it
  const again = await plainLook('NOTHING');
  assert.doesNotMatch(again.rec.stdin, /Standing orders on offer/);

  // the owner's yes sets it, in the server, and the Chief is told
  srv.reply('Done.');
  await srv.api(`/chief/chats/${q.chatId}/messages`, { method: 'POST', body: { text: 'Yes' } });
  await quiet(q.chatId);
  assert.deepEqual((await orders()).standingOrders.map((o) => [o.kind, o.what]), [['todo', 'adding a to-do or a reminder from a mail']]);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /botdot now takes this kind of step by itself/);
  assert.equal(offersFile().filter((o) => o.kind === 'todo').length, 3, 'the yes to the question is no yes to the card');

  // the step: a to-do in the project, no card, one line, one button
  const before = { todos: (await todos()).length, turns: chiefTurns() };
  const s = await mailLook(t, { Text: 'By itself', Day: day, Project: 'Fernhill' });
  const done = await stepDone(s.chatId, s.index);
  assert.match(done.text, /^By myself, as you allowed: "By itself"/, 'the line says it was done once it was');
  assert.match(done.text, /\n\nSomething to do\.$/, 'and what the look wrote besides its block is kept after it');
  assert.equal(done.prepared.standing, true);
  assert.deepEqual(done.prepared.card.buttons, [{ answer: 'undo', label: 'Undo' }]);
  const list = await todos();
  assert.equal(list.length, before.todos + 1);
  assert.deepEqual([list.at(-1).text, list.at(-1).by], ['By itself', 'chief']);
  assert.equal(chiefTurns(), before.turns, 'no model ran');
  assert.deepEqual(app.executed.filter(WRITES), [], 'no connected app was written to');
  assert.equal(offersFile().filter((o) => o.kind === 'todo').length, 3, 'a step botdot took is no yes of the owner');
  assert.equal((await orders()).stepsToday, 1);

  // Undo takes out that to-do and no other
  const u = await tap(s.chatId, s.index, 'undo');
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.equal(u.data.state, 'undone');
  assert.deepEqual(u.data.message.prepared.card, { title: 'To-do', status: 'Taken back', buttons: [] });
  assert.deepEqual((await todos()).map((x) => x.text), list.slice(0, -1).map((x) => x.text));
  assert.equal((await tap(s.chatId, s.index, 'undo')).status, 409);
  assert.equal((await tap(s.chatId, s.index, 'add')).status, 409);

  // a reminder is set by itself too, and Undo cancels it
  const r = await mailLook(t, { Text: 'Remind by itself', Day: day });
  await stepDone(r.chatId, r.index);
  assert.ok((await reminders()).some((x) => x.text === 'Remind by itself'));
  assert.equal((await tap(r.chatId, r.index, 'undo')).data.state, 'undone');
  assert.ok(!(await reminders()).some((x) => x.text === 'Remind by itself'));

  // five a day: the sixth is a card again
  for (const k of [1, 2, 3]) {
    const c = await mailLook(t, { Text: `More ${k}`, Project: 'Fernhill' });
    await stepDone(c.chatId, c.index);
  }
  assert.equal((await orders()).stepsToday, 5);
  const sixth = await mailLook(t, { Text: 'Sixth', Project: 'Fernhill' }, 'Anna wants the sixth.');
  assert.equal(sixth.message.prepared.state, 'ready', 'a card again');
  assert.equal(sixth.message.prepared.standing, undefined);
  assert.equal(sixth.message.text, 'Anna wants the sixth.');

  // the Chief is told of the steps and the Undo with the owner's next message
  srv.reply('ok');
  await srv.api(`/chief/chats/${s.chatId}/messages`, { method: 'POST', body: { text: 'thanks' } });
  await quiet(s.chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /I tapped Undo on the step "By itself"/);

  // the owner ends it by telling the Chief: the card comes again
  assert.equal((await srv.api('/settings/standing-orders/todo', { method: 'DELETE' })).status, 200);
  fs.writeFileSync(path.join(srv.data, 'standing-orders.json'), JSON.stringify({ day: '1970-01-01', steps: 0 }));
  const after = await mailLook(t, { Text: 'After the end', Project: 'Fernhill' });
  assert.equal(after.message.prepared.state, 'ready');
});

test('a no to the question holds it for 90 days: the look is not told of it again', async (t) => {
  fs.rmSync(path.join(srv.data, 'standing-orders.json'), { force: true });
  const day = await ahead(6);
  // three more yeses since the question was asked
  for (const k of [1, 2, 3]) {
    const c = await mailLook(t, { Text: `Again ${k}`, Day: day });
    assert.equal((await tap(c.chatId, c.index, 'add')).data.state, 'sent');
  }
  const q = await plainLook('Anything.\n[[standing: todo]]');
  assert.deepEqual(q.message.standing, { kind: 'todo' });
  srv.reply('Fine.');
  await srv.api(`/chief/chats/${q.chatId}/messages`, { method: 'POST', body: { text: 'No' } });
  await quiet(q.chatId);
  assert.deepEqual((await orders()).standingOrders, []);
  for (const k of [1, 2, 3]) {
    const c = await mailLook(t, { Text: `After no ${k}`, Day: day });
    await tap(c.chatId, c.index, 'add');
  }
  const next = await plainLook('NOTHING');
  assert.doesNotMatch(next.rec.stdin, /Standing orders on offer/, 'a no holds 90 days');
});

test('Undo works on a step botdot took by itself after the order was ended: ending it stops future steps and strands no past one', async (t) => {
  assert.equal((await srv.api('/settings/standing-orders', { method: 'PUT', body: { allow: 'todo' } })).status, 200);
  fs.writeFileSync(path.join(srv.data, 'standing-orders.json'), JSON.stringify({ day: '1970-01-01', steps: 0 }));
  const before = (await todos()).length;
  const s = await mailLook(t, { Text: 'Taken back after the end', Project: 'Fernhill' });
  await stepDone(s.chatId, s.index);
  assert.equal((await todos()).length, before + 1);
  assert.equal((await srv.api('/settings/standing-orders/todo', { method: 'DELETE' })).status, 200);
  assert.deepEqual((await orders()).standingOrders, []);
  const u = await tap(s.chatId, s.index, 'undo');
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.equal(u.data.state, 'undone');
  assert.equal((await todos()).length, before, 'the to-do it made is gone');
  assert.deepEqual((await orders()).standingOrders, [], 'and Undo did not set the order again');
  // the next card waits for the tap again
  const c = await mailLook(t, { Text: 'A card again', Project: 'Fernhill' });
  assert.equal(c.message.prepared.state, 'ready');
});
