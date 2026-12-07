// A to-do in the owner's own Todoist or Google Tasks under a standing order (ADR 322, ADR 321, #1950, #1958), through the real server: with the
// order for the to-do kind, botdot makes the task by itself in place of the card, with one line and an Undo, which deletes that one task, by the
// id the app answered with, through the account it was made in, and nothing else; an answer with no id leaves Undo with nothing to take back by,
// and says so. The step's action is checked on its words, as a block's is. The stand-in for Claude and the stand-in connected app stand in.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, fakeConnectedApp, waitFor } = require('./helpers');
const { rpcClient } = require('./memory-helpers');
const mailTodos = require('../lib/mail-todos');
const { KINDS } = require('../lib/prepared-actions');
const { forEveryBot } = require('../lib/asks');

const answers = {};
let app, srv;
before(async () => {
  app = await fakeConnectedApp({ connected: ['gmail', 'todoist'], answers, authed: ['TODOIST_CREATE_TASK', 'TODOIST_DELETE_TASK', 'GOOGLETASKS_INSERT_TASK', 'GOOGLETASKS_DELETE_TASK'] });
  srv = await startServer({ env: { ...app.env, BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await app.connect(srv);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  await srv.api('/settings', { method: 'PUT', body: { unaskedPerDay: 10 } });
  assert.equal((await srv.api('/settings/standing-orders', { method: 'PUT', body: { allow: 'todo' } })).status, 200);
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); app.close(); });

const isLook = (x) => x.args.includes('🧭 Chief of Staff · look');
const isChief = (x) => x.args.includes('🧭 Chief of Staff');
const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const tap = (chatId, index, answer) => srv.api(`/chief/chats/${chatId}/messages/${index}/prepared`, { method: 'POST', body: { answer } });
const writes = (re) => app.executed.filter((e) => re.test(e.action));
const created = () => writes(/^(TODOIST_CREATE_TASK|GOOGLETASKS_INSERT_TASK)$/);
const deleted = () => writes(/^(TODOIST_DELETE_TASK|GOOGLETASKS_DELETE_TASK)$/);
const freshDay = () => {
  const f = path.join(srv.data, 'looks.json');
  const s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  fs.writeFileSync(f, JSON.stringify({ ...s, posted: 0, bots: 0, overDay: undefined }));
  fs.writeFileSync(path.join(srv.data, 'standing-orders.json'), JSON.stringify({ day: '1970-01-01', steps: 0 })); // the day's five
};
const connectOnly = async (...apps) => { app.connected.splice(0, app.connected.length, 'gmail', ...apps); await srv.api('/connectors'); };
const stepDone = (chatId, index) => waitFor(async () => { const m = (await chatOf(chatId)).messages[index]; return m.prepared.state === 'sent' ? m : null; }, { what: 'the step by itself' });
const day = () => mailTodos.dayOf(Date.now() + 3 * 86400e3, 'UTC');

async function look(t, text) {
  freshDay();
  srv.hold();
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const rec = await srv.nextRun(isLook, 'the look');
  answers.GMAIL_FETCH_EMAILS = { messages: [{ messageId: 'm100', threadId: 't100', sender: 'Anna Kowalska <anna@example.com>', subject: 'Contract for Friday' }] };
  const r = await rpcClient(t, 'connectors-mcp.js', rec.connectors.env).call('connector_run', { app: 'gmail', action: 'GMAIL_FETCH_EMAILS', arguments: { query: 'is:unread' } });
  assert.ok(!r.isError, JSON.stringify(r));
  srv.reply(`Anna wants it.\n\n[[todo]]\nText: ${text}\nDay: ${day()}\nMail: m100\n[[/todo]]`);
  srv.unhold();
  srv.release(rec);
  const done = (await looking).data;
  assert.deepEqual([done.looked, done.posted], [true, true], JSON.stringify(done));
  const chat = await chatOf(done.chatId);
  return { chatId: done.chatId, index: chat.messages.length - 1, message: chat.messages.at(-1) };
}

test('a task in the owner\'s own list stands as a step that reaches no one: its action is checked on its words, and so is nothing else it may do', () => {
  const c = (app) => ({ text: 'x', day: null, project: null, list: { app, name: app }, mail: { app: 'gmail', id: 'm1', from: 'A', subject: 'S', url: null } });
  assert.equal(KINDS.todo.reachesNoOne, true);
  assert.deepEqual(KINDS.todo.standing.actions(c('todoist')), ['TODOIST_CREATE_TASK']);
  assert.deepEqual(KINDS.todo.standing.actions(c('googletasks')), ['GOOGLETASKS_INSERT_TASK']);
  assert.deepEqual(KINDS.todo.standing.actions({ ...c('todoist'), list: undefined }), [], 'a project to-do or a reminder calls no app');
  for (const a of ['TODOIST_CREATE_TASK', 'GOOGLETASKS_INSERT_TASK']) assert.equal(forEveryBot(a), true, `${a} is no word that reaches people`);
  const args = KINDS.todo.call(c('todoist'), 'en').args;
  assert.equal(args.assignee_id, undefined, 'nobody is assigned');
  assert.equal(args.project_id, undefined, 'no project');
  assert.deepEqual(mailTodos.undoCall('todoist', 't1'), { app: 'todoist', action: 'TODOIST_DELETE_TASK', args: { task_id: 't1' } });
  assert.equal(mailTodos.taskIdOf({ data: { id: 'abc-1' } }), 'abc-1');
  assert.equal(mailTodos.taskIdOf({ done: true }), null);
  assert.equal(mailTodos.taskIdOf({ id: 'a b; drop' }), null, 'an id that is no id is not taken back by');
});

test('with the order, botdot makes the task in Todoist by itself, with one line and an Undo, and no card; Undo deletes that one task', async (t) => {
  await connectOnly('todoist');
  answers.TODOIST_CREATE_TASK = { id: 'task-by-itself' };
  const before = { created: created().length, turns: srv.runs().filter(isChief).length };
  const s = await look(t, 'Send the signed contract');
  assert.equal(s.message.prepared.standing, true);
  const done = await stepDone(s.chatId, s.index);
  assert.match(done.text, /^By myself, as you allowed: "Send the signed contract"/);
  assert.deepEqual(done.prepared.card.buttons, [{ answer: 'undo', label: 'Undo' }]);
  assert.equal(done.prepared.card.status, 'Added to Todoist');
  assert.equal(created().length, before.created + 1);
  assert.equal(created().at(-1).action, 'TODOIST_CREATE_TASK');
  assert.equal(srv.runs().filter(isChief).length, before.turns, 'no model ran');
  assert.deepEqual(deleted(), []);

  const u = await tap(s.chatId, s.index, 'undo');
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.equal(u.data.state, 'undone');
  assert.deepEqual(u.data.message.prepared.card, { title: 'To-do', status: 'Taken back', buttons: [] });
  assert.deepEqual(deleted().map((e) => [e.action, e.args, e.account]), [['TODOIST_DELETE_TASK', { task_id: 'task-by-itself' }, 'ca_todoist']]);
  assert.equal((await tap(s.chatId, s.index, 'undo')).status, 409);
  assert.equal(deleted().length, 1, 'once');
});

test('the same with Google Tasks: the task is made in the default list and taken back from it', async (t) => {
  await connectOnly('googletasks');
  answers.GOOGLETASKS_INSERT_TASK = { id: 'gt-made' };
  const s = await look(t, 'Fill in the form');
  await stepDone(s.chatId, s.index);
  assert.equal(created().at(-1).action, 'GOOGLETASKS_INSERT_TASK');
  assert.equal((await tap(s.chatId, s.index, 'undo')).data.state, 'undone');
  assert.deepEqual([deleted().at(-1).action, deleted().at(-1).args], ['GOOGLETASKS_DELETE_TASK', { tasklist_id: '@default', task_id: 'gt-made' }]);
});

test('an answer with no id: the step was done, and Undo has nothing to take back by: it says so and deletes nothing', async (t) => {
  await connectOnly('todoist');
  answers.TODOIST_CREATE_TASK = { done: true };
  const n = deleted().length;
  const s = await look(t, 'No id for this one');
  await stepDone(s.chatId, s.index);
  const fail = await tap(s.chatId, s.index, 'undo');
  assert.equal(fail.status, 409);
  assert.equal(fail.data.error, "botdot couldn't take it back.");
  assert.equal(deleted().length, n);
  assert.equal((await chatOf(s.chatId)).messages[s.index].prepared.state, 'sent', 'it still stands as done');
});

test('Undo with the app disconnected deletes nothing and says so; with it connected again it takes the task back', async (t) => {
  await connectOnly('todoist');
  answers.TODOIST_CREATE_TASK = { id: 'task-late' };
  const s = await look(t, 'Taken back late');
  await stepDone(s.chatId, s.index);
  await connectOnly();
  const n = deleted().length;
  const fail = await tap(s.chatId, s.index, 'undo');
  assert.equal(fail.status, 409);
  assert.equal(deleted().length, n);
  await connectOnly('todoist');
  assert.equal((await tap(s.chatId, s.index, 'undo')).data.state, 'undone');
  assert.equal(deleted().at(-1).args.task_id, 'task-late');
});

test('a project to-do and a reminder still stand as before: no app is written to for them', async (t) => {
  await connectOnly();
  const n = created().length;
  const s = await look(t, 'A reminder by itself');
  const done = await stepDone(s.chatId, s.index);
  assert.equal(done.prepared.via, 'reminder');
  assert.equal(created().length, n);
  assert.equal((await tap(s.chatId, s.index, 'undo')).data.state, 'undone');
  assert.deepEqual(deleted().filter((e) => e.args.task_id === undefined), [], 'it took back from botdot, not from an app');
});
