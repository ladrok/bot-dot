// A repeat the Chief or a bot gives the owner's item for a bot starts no run on any item it makes (#1870, ADR 190):
// only the owner's own repeat, or their own move of the next item, starts the bot on its day.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const companyLib = require('../lib/company');

const RUNNING = { id: 'abc', start: 'x', phase: 'running', startedAt: '2026-10-01T09:00:00Z', teams: [{ id: 't1', name: 'Growth', bots: ['a'], lead: 'a' }] };
const MON = new Date(2026, 9, 26, 9); // Monday 2026-10-26
function storeAt(todos) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-todo-repeat-')), 'company.json');
  fs.writeFileSync(file, JSON.stringify({ ...RUNNING, todos }));
  return companyLib.create({ file, now: () => MON });
}
const owners = (id) => ({ id, text: 'Send the numbers', bot: 'a', by: 'you', done: false, at: '2026-10-20T09:00:00Z' });
const nextOf = (s, id) => s.read().todos.find((t) => t.id === s.read().todos.find((x) => x.id === id).next);

test("a repeat the Chief gives the owner's item: the items it makes start no run until the owner moves one", () => {
  const s = storeAt([owners('x1')]);
  s.setTodo('x1', { repeat: { every: 'day' } }, () => true, 'chief');
  assert.equal(s.read().todos[0].repeatBy, 'chief');
  assert.deepEqual(s.todosToStart('2026-10-26'), [], 'the item it was given to');
  s.setTodo('x1', { done: true });
  const next = nextOf(s, 'x1');
  assert.equal(next.due, '2026-10-27');
  assert.equal(next.repeatBy, 'chief', 'the next item keeps whose repeat it is');
  assert.deepEqual(s.todosToStart('2026-10-27'), [], 'its day');
  s.setTodo(next.id, { done: true });
  assert.deepEqual(s.todosToStart('2026-10-28'), [], 'and the one after it');
  const after = nextOf(s, next.id);
  s.setTodo(after.id, { due: '2026-10-29' }); // the owner moves it
  assert.equal(s.read().todos.find((t) => t.id === after.id).repeatBy, undefined);
  assert.deepEqual(s.todosToStart('2026-10-29').map((t) => t.id), [after.id]);
});

test("a repeat a bot gives it counts the same; the owner's own repeat starts the bot on each day", () => {
  const s = storeAt([owners('x1'), owners('x2')]);
  s.setTodo('x1', { repeat: { every: 'day' } }, () => true, 'some-bot');
  s.setTodo('x1', { done: true });
  assert.deepEqual(s.todosToStart('2026-10-27'), []);
  s.setTodo('x2', { repeat: { every: 'day' } });
  assert.equal(s.read().todos.find((t) => t.id === 'x2').repeatBy, undefined);
  s.setTodo('x2', { done: true });
  assert.deepEqual(s.todosToStart('2026-10-27').map((t) => t.id), [nextOf(s, 'x2').id]);
});

test("the owner sets the repeat themselves, or the same repeat again: it starts; the Chief changes it: it does not", () => {
  const s = storeAt([owners('x1')]);
  s.setTodo('x1', { repeat: { every: 'day' } }, () => true, 'chief');
  s.setTodo('x1', { repeat: { every: 'day' } }); // the same one, sent again by the owner's app
  assert.equal(s.read().todos[0].repeatBy, 'chief');
  s.setTodo('x1', { repeat: { every: 'week', days: [1] } }); // the owner's own
  assert.equal(s.read().todos[0].repeatBy, undefined);
  s.setTodo('x1', { repeat: { every: 'week', days: [2] } }, () => true, 'chief');
  assert.equal(s.read().todos[0].repeatBy, 'chief');
  s.setTodo('x1', { repeat: null });
  assert.equal(s.read().todos[0].repeatBy, undefined);
});
