// The line of messages that wait for someone busy (lib/waiting-line.js, ADR 374): each is on disk before it counts, and read once.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const waitingLine = require('../lib/waiting-line');

const message = (id) => ({ id, text: `message ${id}` });
function setup(items = []) {
  const lines = new Map(items.length ? [['bot', items]] : []);
  const disk = { fails: false, saved: null };
  const save = () => { if (disk.fails) throw new Error('disk full'); disk.saved = JSON.stringify(Object.fromEntries(lines)); };
  const line = waitingLine.create({ lines, save, idOf: (x) => x.id, label: 'test' });
  const holder = { read: [] }; // the run at work, with its record
  const record = () => { const before = holder.read; holder.read = [...before, ...line.of('bot').filter((x) => x.steering).map((x) => x.id)]; return () => { holder.read = before; }; };
  return { lines, disk, line, holder, record, ids: () => line.of('bot').map((x) => x.id) };
}
const quiet = (t) => t.mock.method(console, 'error', () => {});

test('an item that can’t be written does not wait in memory either', () => {
  const { lines, disk, line, ids } = setup();
  line.add('bot', message('a'));
  assert.match(disk.saved, /message a/);
  disk.fails = true;
  assert.throws(() => line.add('bot', message('b')), /disk full/);
  assert.throws(() => line.add('other', message('c')), /disk full/);
  assert.deepEqual(ids(), ['a']);
  assert.ok(!lines.has('other'), 'no empty line is left');
  const [a] = line.of('bot');
  assert.throws(() => line.mark(a, 'run1'), /disk full/);
  assert.ok(!('steering' in a), 'not marked');
});

test('a mark goes when the run it was for ends without reading it', (t) => {
  const { disk, line } = setup([message('a'), message('b')]);
  const [a, b] = line.of('bot');
  line.mark(a, 'run1');
  line.mark(b, 'run2');
  quiet(t);
  disk.fails = true;
  assert.deepEqual(line.unmark('bot', (x) => x.steering === 'run1'), [a], 'also when it can’t be saved: the start of botdot drops marks');
  assert.ok(!a.steering);
  assert.equal(b.steering, 'run2');
  assert.deepEqual(line.unmark('nobody', () => true), []);
});

test('what is handed over is on the record and out of the line, at once and once', () => {
  const { disk, line, holder, record, ids } = setup([message('a'), message('b')]);
  const [a] = line.of('bot');
  line.mark(a, 'run1');
  assert.equal(line.handOver('bot', holder, [a], { record }), true);
  assert.deepEqual(holder.read, ['a']);
  assert.deepEqual(ids(), ['b']);
  assert.doesNotMatch(disk.saved, /message a/);
  assert.equal(line.pull((x) => x.id === 'a', 'bot'), null, 'too late to take it back');
});

test('a hand-over that can’t be saved is undone, and one whose record fails never touched the line', () => {
  const { disk, line, holder, record, ids } = setup([message('a')]);
  const [a] = line.of('bot');
  line.mark(a, 'run1');
  disk.fails = true;
  assert.throws(() => line.handOver('bot', holder, [a], { record }), /disk full/);
  assert.deepEqual([holder.read, ids()], [[], ['a']]);
  disk.fails = false;
  assert.throws(() => line.handOver('bot', holder, [a], { record: () => { throw new Error('no record'); } }), /no record/);
  assert.deepEqual(ids(), ['a']);
});

test('a Take back during a delivery waits for how it ends', async () => {
  for (const taken of [true, false]) {
    const { line, holder, record, ids } = setup([message('a')]);
    const [a] = line.of('bot');
    line.mark(a, 'run1');
    const delivery = Promise.withResolvers();
    const handed = line.handOver('bot', holder, [a], { record, deliver: () => delivery.promise });
    assert.ok(line.isTaking(holder), 'it takes nothing else meanwhile');
    assert.deepEqual([holder.read, ids()], [[], ['a']], 'nothing changed yet');
    const back = line.inFlight('a').then(() => line.pull((x) => x.id === 'a', 'bot')?.item || null);
    assert.equal(line.inFlight('b'), null);
    delivery.resolve(taken);
    assert.equal(await handed, taken);
    assert.equal(await back, taken ? null : a, taken ? 'it was read' : 'it comes back');
    assert.deepEqual(holder.read, taken ? ['a'] : []);
    assert.ok(!line.isTaking(holder));
    assert.equal(line.inFlight('a'), null);
  }
});

test('a delivery that failed, or came after the run ended, leaves the message waiting', async () => {
  const { line, holder, record, ids } = setup([message('a')]);
  const items = line.of('bot');
  await assert.rejects(line.handOver('bot', holder, items, { record, deliver: () => { throw new Error('pipe closed'); } }), /pipe closed/);
  assert.equal(await line.handOver('bot', holder, items, { record, deliver: () => true, going: () => false }), false);
  assert.deepEqual([holder.read, ids(), line.isTaking(holder)], [[], ['a'], false]);
});

test('what was delivered stays read when the line can’t be saved', async (t) => {
  const { disk, line, holder, record, ids } = setup([message('a')]);
  const [a] = line.of('bot');
  line.mark(a, 'run1');
  quiet(t);
  disk.fails = true;
  assert.equal(await line.handOver('bot', holder, [a], { record, deliver: () => true }), true);
  assert.deepEqual([holder.read, ids()], [['a'], []]);
});

test('a message that arrives during a delivery keeps its place', async () => {
  const { line, holder, record, ids } = setup([message('a')]);
  const [a] = line.of('bot');
  await line.handOver('bot', holder, [a], { record, deliver: () => { line.add('bot', message('b')); return true; } });
  assert.deepEqual(ids(), ['b']);
});

test('an item whose removal can’t be saved still waits, in its place', () => {
  const { disk, line, ids } = setup([message('a'), message('b')]);
  disk.fails = true;
  assert.throws(() => line.pull((x) => x.id === 'a', 'bot'), /disk full/);
  assert.deepEqual(ids(), ['a', 'b']);
  disk.fails = false;
  assert.equal(line.pull((x) => x.id === 'a', 'bot').item.id, 'a');
  assert.deepEqual(ids(), ['b']);
});

test('pull takes the first that matches, of one line or of any', () => {
  const { line, lines } = setup([message('a')]);
  line.add('other', message('b'));
  assert.equal(line.pull((x) => x.id === 'b', 'bot'), null);
  assert.deepEqual(line.pull((x) => x.id === 'b'), { id: 'other', item: message('b') });
  assert.ok(!lines.has('other'));
});
