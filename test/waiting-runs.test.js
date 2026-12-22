// A run that waits for the owner's answer on a card (ADR 371): the mechanics the four callers share, without a server.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const waitingRuns = require('../lib/waiting-runs');
const feed = require('../lib/events');

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function ledger(options = {}) {
  const said = [];
  return { said, waits: waitingRuns.create({ say: (w, on, first) => said.push([w.runId, on, ...(on ? [first] : [])]), ...options }) };
}

test('a wait opens, is asked for in slices and is settled once; the last one of its run says the run waits no more', async () => {
  const { said, waits } = ledger();
  waits.open('a', { runId: 'r', botId: 'b' });
  waits.open('b', { runId: 'r', botId: 'b' });
  assert.equal(waits.open('a', { runId: 'r', botId: 'b' }), waits.get('a'), 'the same card is joined');
  assert.deepEqual(await waits.slice('a', 5), { status: 'waiting', text: null });
  const held = waits.slice('a', 5000);
  waits.settle('a', 'declined', 'No.');
  assert.deepEqual(await held, { status: 'declined', text: 'No.' });
  waits.settle('a', 'allowed');
  assert.deepEqual(await waits.slice('a'), { status: 'declined', text: 'No.' }, 'the first answer stands, and can be fetched again');
  assert.equal(waits.waitsFor('r'), true);
  waits.settle('b', 'allowed');
  assert.equal(waits.waitsFor('r'), false);
  assert.deepEqual(said, [['r', true, true], ['r', true, false], ['r', false]]);
  assert.equal(await waits.slice('nothing'), null);
});

test("a wait's time runs out in its caller's words; an answer after that changes only what a later call is told", async () => {
  const { waits } = ledger();
  waits.open('a', { runId: 'r', botId: 'b', ms: 5, giveUp: () => waits.settle('a', 'stopped', 'Too late.') });
  assert.deepEqual(await waits.slice('a', 5000), { status: 'stopped', text: 'Too late.' });
  waits.settle('a', 'declined', 'No.');
  assert.equal(waits.get('a').status, 'stopped');
  waits.settle('a', 'declined', 'No.', { late: true });
  assert.deepEqual(await waits.slice('a'), { status: 'declined', text: 'No.' });
});

test('a slice is its own run\'s only, and a session with no run gets none', async () => {
  const { waits } = ledger();
  waits.open('a', { runId: 'r', botId: 'b' });
  waits.open('chief', {});
  assert.equal(await waits.sliceOf({ runId: 'other' }, 'a', 5), null);
  assert.equal(await waits.sliceOf({}, 'chief', 5), null);
  assert.equal((await waits.sliceOf({ runId: 'r' }, 'a', 5)).status, 'waiting');
});

test('a run that ends tells whoever still waits in it, forgets its answers and says nothing on the feed', async () => {
  const { said, waits } = ledger();
  waits.open('a', { runId: 'r', botId: 'b' });
  waits.open('x', { runId: 's', botId: 'b' });
  const held = waits.slice('a', 5000);
  waits.endRun('r', 'Ended.');
  assert.deepEqual(await held, { status: 'stopped', text: 'Ended.' });
  assert.equal(waits.get('a'), null);
  assert.equal(waits.waitsFor('s'), true);
  assert.deepEqual(said.filter(([, on]) => !on), []);
});

test('a card its run gave up on can still be answered, and a later run can take it over', async () => {
  const { said, waits } = ledger();
  waits.open('a', { runId: 'r', botId: 'b' });
  const other = waits.slice('a', 5000); // the Chief waits for the same login
  waits.leave('a', { ms: 60_000, giveUp: () => {} });
  assert.equal(waits.waitsFor('r'), false);
  waits.open('a', { runId: 'r2', botId: 'b', ms: 0 });
  assert.equal(waits.waitsFor('r2'), true);
  waits.settle('a', 'saved');
  assert.equal((await other).status, 'saved');
  assert.deepEqual(said, [['r', true, true], ['r', false], ['r2', true, true], ['r2', false]]);
});

test('a slice ends sooner when the owner wrote to the run', async () => {
  const { waits } = ledger();
  waits.open('a', { runId: 'r', botId: 'b' });
  assert.equal((await waits.slice('a', 60_000, () => true)).status, 'waiting');
});

test('the feed: once as a run begins to wait, in its group, and no end while it still waits at another caller', async () => {
  const seen = [];
  const off = feed.subscribe((ev) => { if (/run_waits$/.test(ev.type)) seen.push([ev.type, ev.data.runId, ev.data.waitingFor || null]); });
  try {
    let elsewhere = true;
    const waits = waitingRuns.create({ say: waitingRuns.onFeed({ groupOfRun: (id) => (id === 'g' ? 'group1' : null), elsewhere: () => elsewhere }) });
    for (const id of ['a', 'b']) waits.open(id, { runId: 'r', botId: 'b' });
    for (const id of ['a', 'b']) waits.settle(id, 'allowed');
    waits.open('turn', { runId: 'chief-turn', botId: null });
    elsewhere = false;
    waits.open('c', { runId: 'g', botId: 'b' });
    waits.settle('c', 'allowed');
    await pause(0);
    assert.deepEqual(seen, [['run_waits', 'r', 'ok'], ['group_run_waits', 'g', 'ok'], ['group_run_waits', 'g', null]]);
  } finally { off(); }
});
