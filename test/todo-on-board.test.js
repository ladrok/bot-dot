// The To-do piece appears with the first item (#1870): a to-do the Chief or a bot adds to a project whose board has
// no To-do puts it there, once. `todoOn` records that, so a piece the owner took off stays off (the 2026-10-29
// decision "a new project's board starts empty", narrowed for this case).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { startServer, writeData } = require('./helpers');

let srv;
const at = (p, id) => `${p}?project=${encodeURIComponent(id)}`;
const project = (id, more = {}) => ({ id, name: id, start: 'x', kind: 'idea', phase: 'running', startedAt: '2026-10-01T00:00:00.000Z', ...more });
const board = async (id) => (await srv.api(at('/company', id))).data.company;
before(async () => {
  srv = await startServer();
  writeData(path.join(srv.data, 'company.json'), { projects: [project('fresh', { board: [] }), project('hidden', { board: ['calendar'] }), project('legacy')] });
});
after(() => srv.stop());

test('the first item on an empty board puts To-do on it; the second adds nothing', async () => {
  assert.deepEqual((await board('fresh')).board, ['needs', 'work', 'blockers', 'replies', 'files']);
  let r = await srv.asChief(at('/company/todos', 'fresh'), { method: 'POST', body: { text: 'Call Ann on Friday' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual(r.data.board, ['needs', 'work', 'blockers', 'replies', 'files', 'todo']);
  assert.equal(r.data.todoOn, true);
  r = await srv.asChief(at('/company/todos', 'fresh'), { method: 'POST', body: { text: 'And Bob' } });
  assert.deepEqual(r.data.board, ['needs', 'work', 'blockers', 'replies', 'files', 'todo'], 'once');
});

test('a To-do the owner took off stays off when the next item comes', async () => {
  let r = await srv.api(at('/company/layout', 'fresh'), { method: 'PUT', body: { hide: 'todo' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await board('fresh')).board.includes('todo'), false);
  r = await srv.asChief(at('/company/todos', 'fresh'), { method: 'POST', body: { text: 'A third one' } });
  assert.equal(r.status, 201);
  assert.equal(r.data.board.includes('todo'), false, 'the owner took it off');
});

test('a board the owner arranged without To-do keeps it off, and one they gave it keeps it', async () => {
  // PATCH { board } marks the board as the owner's own: the first item does not add the piece.
  let r = await srv.api(at('/company', 'hidden'), { method: 'PATCH', body: { board: ['calendar'] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.todoOn, true);
  r = await srv.asChief(at('/company/todos', 'hidden'), { method: 'POST', body: { text: 'Order flowers' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.board.includes('todo'), false);
});

test('showing the piece by chat or by hand counts too: a later hide sticks', async () => {
  writeData(path.join(srv.data, 'company.json'), project('shown', { board: [] }));
  let r = await srv.api(at('/company/layout', 'shown'), { method: 'PUT', body: { show: 'goals' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.todoOn, true);
  r = await srv.asChief(at('/company/todos', 'shown'), { method: 'POST', body: { text: 'Not on the board' } });
  assert.equal(r.data.board.includes('todo'), false);
});

test('a project saved before todoOn, with items and To-do hidden, keeps it hidden when a bot adds one', async () => {
  const items = [1, 2, 3].map((n) => ({ id: `t${n}`, text: `Old ${n}`, done: n === 1, at: '2026-11-01T00:00:00.000Z', by: 'you' }));
  writeData(path.join(srv.data, 'company.json'), project('before', { board: ['goals'], todos: items }));
  const r = await srv.asChief(at('/company/todos', 'before'), { method: 'POST', body: { text: 'Remind me to call Ann' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.board.includes('todo'), false, 'the owner hid it before this change');
  assert.equal('todoOn' in r.data, false);
});

test('a project from before boards (no board) is untouched: it shows every piece already', async () => {
  writeData(path.join(srv.data, 'company.json'), project('legacy'));
  const r = await srv.asChief(at('/company/todos', 'legacy'), { method: 'POST', body: { text: 'Old project item' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal('board' in r.data, false);
  assert.equal('todoOn' in r.data, false);
});
