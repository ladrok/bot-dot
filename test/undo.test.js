// The one hold behind every "· Undo" line of the web page (#1882, public/undo.js): something is done on the page at
// once, its send waits a few seconds, and Undo before then sends nothing at all. Used by the chat's "Answers hidden",
// by a to-do's "Done" and "Deleted" and by a card's "Removed".
const test = require('node:test');
const assert = require('node:assert/strict');
const { holds } = require('../public/undo.js');

// A clock the test moves: timers fire in order when it passes their time.
function clock() {
  let now = 0;
  let next = 1;
  const due = new Map();
  return {
    set: (fn, ms) => { const id = next++; due.set(id, { at: now + ms, fn }); return id; },
    clear: (id) => { due.delete(id); },
    tick(ms) {
      now += ms;
      for (const [id, t] of [...due].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now && due.has(id)) { due.delete(id); t.fn(); }
    },
    get pending() { return due.size; },
  };
}
const make = (ms = 5000) => { const timers = clock(); return { timers, h: holds({ ms, timers }) }; };

test('a held key runs its send after the time, once', () => {
  const { h, timers } = make();
  const sent = [];
  h.start('t1', () => sent.push('DELETE t1'));
  assert.equal(h.has('t1'), true);
  timers.tick(4999);
  assert.deepEqual(sent, [], 'not before the time');
  timers.tick(1);
  assert.deepEqual(sent, ['DELETE t1']);
  assert.equal(h.has('t1'), false, 'no Undo any more');
  timers.tick(60_000);
  assert.deepEqual(sent, ['DELETE t1'], 'never twice');
});

test('Undo before the time sends nothing and clears the key', () => {
  const { h, timers } = make();
  const sent = [];
  h.start('t1', () => sent.push('x'));
  assert.equal(h.cancel('t1'), true);
  assert.equal(h.has('t1'), false);
  assert.equal(timers.pending, 0, 'its timer is gone');
  timers.tick(60_000);
  assert.deepEqual(sent, []);
  assert.equal(h.cancel('t1'), false, 'nothing to take back a second time');
});

test('Undo after the send went is too late: it says so', () => {
  const { h, timers } = make();
  h.start('t1', () => {});
  timers.tick(5000);
  assert.equal(h.cancel('t1'), false);
});

test('each key has its own time, and a second start of a key starts its time again', () => {
  const { h, timers } = make();
  const sent = [];
  h.start('a', () => sent.push('a'));
  timers.tick(3000);
  h.start('b', () => sent.push('b'));
  h.start('a', () => sent.push('a again'));
  timers.tick(4999);
  assert.deepEqual(sent, [], "a was started again at 3000, so its first time (5000) did not run it, and b's is 8000");
  timers.tick(1);
  assert.deepEqual(sent.sort(), ['a again', 'b'], 'the first send of a never ran');
});

test('busy is true while it waits and while its send is in the air; has only while it waits', async () => {
  const { h, timers } = make();
  let answer;
  const air = new Promise((r) => { answer = r; });
  h.start('t1', () => air);
  assert.deepEqual([h.has('t1'), h.busy('t1')], [true, true]);
  timers.tick(5000);
  assert.deepEqual([h.has('t1'), h.busy('t1')], [false, true], 'sent, not answered');
  answer();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.busy('t1'), false);
});

test('a send that fails does not stop the others, and the key is free again', async () => {
  const { h, timers } = make();
  const sent = [];
  h.start('a', () => Promise.reject(new Error('refused')));
  h.start('b', () => { sent.push('b'); });
  timers.tick(5000);
  assert.deepEqual(sent, ['b']);
  await new Promise((r) => setImmediate(r));
  assert.equal(h.busy('a'), false);
});

test('a send that throws at once is caught: the page never sees an uncaught error', () => {
  const { h, timers } = make();
  h.start('a', () => { throw new Error('boom'); });
  assert.doesNotThrow(() => timers.tick(5000));
  assert.equal(h.busy('a'), false);
});

test('flush sends everything held now, as the page is left (leaving: true), and clears the times', async () => {
  const { h, timers } = make();
  const sent = [];
  h.start('a', (how) => { sent.push(['a', how.leaving]); });
  h.start('b', (how) => { sent.push(['b', how.leaving]); });
  await h.flush();
  assert.deepEqual(sent, [['a', true], ['b', true]]);
  assert.equal(timers.pending, 0);
  assert.equal(h.has('a'), false);
  timers.tick(60_000);
  assert.equal(sent.length, 2, 'not sent a second time');
});

test('a send run by its time says it is not leaving', () => {
  const { h, timers } = make();
  let how;
  h.start('a', (x) => { how = x; });
  timers.tick(5000);
  assert.deepEqual(how, { leaving: false });
});

test('keys lists what waits, for the lines to draw', () => {
  const { h } = make();
  h.start('a', () => {});
  h.start('b', () => {});
  assert.deepEqual(h.keys().sort(), ['a', 'b']);
  h.cancel('a');
  assert.deepEqual(h.keys(), ['b']);
});
