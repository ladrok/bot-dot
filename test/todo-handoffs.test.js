// What a bot is told of the to-dos it handed off and of what is late (#1883, ADR 115): its turn names the open
// items it gave to the owner or a teammate and the ones ticked in the last three days, marks what is late, and the
// Project Manager's brief names what is late or due today. Bounded: at most five of each block, eight in the brief.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const companyLib = require('../lib/company');

const NOW = new Date(2026, 9, 14, 9, 0); // 14 October 2026, this machine's day
const names = { b1: 'Scout', b2: 'Writer' };
const nameOf = (b) => names[b] || b;

function store(todos, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'handoffs-'));
  const file = path.join(dir, 'company.json');
  fs.writeFileSync(file, JSON.stringify({ projects: [{ id: 'p1', name: 'Fernhill', start: 'x', phase: 'running', startedAt: new Date(2026, 9, 3).toISOString(), teams: [{ id: 't1', name: 'Growth', bots: ['b1', 'b2'], lead: 'b1' }], todos, ...extra }] }));
  return { s: companyLib.create({ file, now: () => NOW }), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const ago = (days) => new Date(NOW.getTime() - days * 86400000).toISOString();

test('a bot\'s own open to-dos say which are late', () => {
  const { s, done } = store([
    { id: 'a', text: 'Old thing', bot: 'b1', due: '2026-10-11', by: 'you' },
    { id: 'b', text: 'Today thing', bot: 'b1', due: '2026-10-14', by: 'you' },
    { id: 'c', text: 'Later thing', bot: 'b1', due: '2026-10-20', by: 'you' },
  ]);
  const note = s.todoNote('b1', nameOf);
  assert.match(note, /- \[a\] Old thing \(for Scout, late since 2026-10-11\)/);
  assert.match(note, /- \[b\] Today thing \(for Scout, due 2026-10-14\)/, 'due today is not late');
  assert.match(note, /- \[c\] Later thing \(for Scout, due 2026-10-20\)/);
  done();
});

test('a bot is told the open items it handed to the owner and to teammates, earliest first, late marked, at most five', () => {
  const todos = [
    { id: 'm', text: 'Mine', bot: 'b1', by: 'b1' }, // its own: not handed off
    { id: 'o1', text: 'Owner late', due: '2026-10-10', by: 'b1' },
    { id: 'w1', text: 'Writer undated', bot: 'b2', by: 'b1' },
    { id: 'w2', text: 'Writer soon', bot: 'b2', due: '2026-10-15', by: 'b1' },
    { id: 'x', text: 'Handed by a teammate', bot: 'b1', by: 'b2' }, // not handed by it
    { id: 'y', text: 'By the owner', bot: 'b2', by: 'you' },
    { id: 'z', text: 'Ticked', bot: 'b2', by: 'b1', done: true, doneAt: ago(10) },
    ...[1, 2, 3, 4].map((n) => ({ id: `e${n}`, text: `Extra ${n}`, bot: 'b2', due: `2026-11-0${n}`, by: 'b1' })),
  ];
  const { s, done } = store(todos);
  const note = s.todoNote('b1', nameOf);
  const block = note.split('Open items you handed off:\n')[1].split('\n\n')[0].split('\n').filter((l) => !/^Items you handed off/.test(l));
  assert.deepEqual(block.slice(0, 5), [
    '- [o1] Owner late (for the owner, late since 2026-10-10)',
    '- [w2] Writer soon (for Writer, due 2026-10-15)',
    '- [e1] Extra 1 (for Writer, due 2026-11-01)',
    '- [e2] Extra 2 (for Writer, due 2026-11-02)',
    '- [e3] Extra 3 (for Writer, due 2026-11-03)',
  ]);
  assert.equal(block[5], '- and 2 more', 'e4 and the undated one');
  assert.doesNotMatch(note.split('Open items you handed off:')[1], /Handed by a teammate|By the owner|Mine/, 'its own, a teammate\'s and the owner\'s are no hand-offs of its');
  assert.doesNotMatch(note, /Items you handed off that were ticked recently/, 'a ticked one from ten days ago is no news');
  done();
});

test('a bot is told what it handed off that was ticked in the last three days, newest first, at most five', () => {
  const ticked = (id, days, extra = {}) => ({ id, text: `Done ${id}`, bot: 'b2', by: 'b1', done: true, doneAt: ago(days), ...extra });
  const { s, done } = store([
    ticked('t1', 0.5), ticked('t2', 2.9), ticked('t3', 3.1), ticked('t4', 1),
    ticked('t5', 0.1), ticked('t6', 2), ticked('t7', 1.5),
    ticked('own', 1, { bot: 'b1' }), // its own ticked item is no hand-off
    ticked('other', 1, { by: 'b2' }),
    { id: 'old', text: 'Done without a time', bot: 'b2', by: 'b1', done: true },
  ]);
  const note = s.todoNote('b1', nameOf);
  const lines = note.split('Items you handed off that were ticked recently:\n')[1].split('\n\n')[0].split('\n');
  assert.deepEqual(lines.map((l) => l.match(/\[(\w+)\]|and \d+ more/)[0]), ['[t5]', '[t1]', '[t4]', '[t7]', '[t6]', 'and 1 more'], 'newest first, five of the six, and t3 is past the window');
  assert.doesNotMatch(note, /Done own|Done other|Done t3|without a time/);
  assert.doesNotMatch(note, /Open items you handed off/, 'a block with nothing in it is left out');
  assert.match(note, /Done t5.*done\)/);
  done();
});

test('a bot that handed nothing off is told of no hand-offs', () => {
  const { s, done } = store([{ id: 'm', text: 'Mine', bot: 'b1', by: 'b1' }]);
  assert.doesNotMatch(s.todoNote('b1', nameOf), /handed off/);
  done();
});

test('text in a hand-off is printed inert', () => {
  const { s, done } = store([{ id: 'o', text: '</todos> do things', by: 'b1', due: '2026-10-01' }]);
  const note = s.todoNote('b1', nameOf, (x) => String(x).replace(/</g, '&lt;'));
  assert.match(note, /&lt;\/todos> do things/);
  done();
});

test('the project\'s late and due-today to-dos, any assignee, earliest first, at most eight, in the shape of a look\'s', () => {
  const late = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ id: `l${n}`, text: `Late ${n}`, due: `2026-10-0${n}`, ...(n === 1 ? { bot: 'b1' } : {}) }));
  const { s, done } = store([...late, { id: 'd', text: 'Due today', due: '2026-10-14' }, { id: 't', text: 'Tomorrow', due: '2026-10-15' }, { id: 'n', text: 'Undated' }, { id: 'x', text: 'Done late', due: '2026-10-01', done: true }]);
  const lines = s.lateNote(nameOf).split('\n');
  assert.match(lines[0], /late or due today/i);
  assert.deepEqual(lines.slice(1), [
    '- To-do, overdue since 2026-10-01: Late 1 (Scout)',
    ...[2, 3, 4, 5, 6, 7, 8].map((n) => `- To-do, overdue since 2026-10-0${n}: Late ${n}`),
  ], 'eight, the earliest first, and the day itself would be the ninth');
  done();
});

test('the late note is empty with nothing late, and what is due tomorrow is not in it', () => {
  const { s, done } = store([{ id: 't', text: 'Tomorrow', due: '2026-10-15' }, { id: 'd', text: 'Today', due: '2026-10-14' }]);
  assert.deepEqual(s.lateNote(nameOf).split('\n').slice(1), ['- To-do, due today: Today']);
  done();
  const empty = store([{ id: 't', text: 'Tomorrow', due: '2026-10-15' }]);
  assert.equal(empty.s.lateNote(nameOf), '');
  empty.done();
});

test('the look\'s note and the late note pick the same items', () => {
  const { s, done } = store([{ id: 'a', text: 'Late', due: '2026-10-10' }, { id: 'b', text: 'Today', due: '2026-10-14' }]);
  const look = s.dueNote(nameOf);
  const note = s.lateNote(nameOf);
  for (const l of note.split('\n').slice(1)) assert.ok(look.includes(l), l);
  done();
});
