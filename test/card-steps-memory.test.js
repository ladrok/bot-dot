// A card build's live steps stay in memory (lib/project-cards.js, ADR 123, docs/api.md "Cards made by Claude"). A step is
// not worth a rewrite of project-cards.json nor a full-project broadcast on the feed: it is lost with the run anyway, so
// the store keeps it beside the file, the apps get it with every view of the card, and the feed hears of it at most once
// in a while (the newest step, leading and trailing). The file is written when a build starts and when it ends.
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cards = require('../lib/project-cards');

const read = (what) => ({ kind: 'read', what });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 2000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await sleep(10); } return false; };

// A store on a file of its own and a card that is built: [store, file, events, card id]. `at` is the store's clock.
function setup({ throttleMs = 60, at = () => new Date('2026-10-01T09:00:00Z') } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-steps-'));
  const file = path.join(dir, 'cards.json');
  const events = [];
  const store = cards.create({ file, now: at, emit: (e) => events.push(e), throttleMs });
  let c = store.add('p1', { ask: 'Open bugs' });
  c = store.questions('p1', c.id, { title: 'Open bugs', questions: [] });
  return { store, file, events, id: c.id, dir, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('a build of 20 steps writes the cards file for its start and its end, and the feed hears the newest step a few times', async () => {
  const t = setup();
  const writes = [];
  const rename = fs.renameSync;
  mock.method(fs, 'renameSync', (from, to, ...rest) => { if (to === t.file) writes.push(to); return rename(from, to, ...rest); });
  try {
    t.store.building('p1', t.id);
    assert.equal(writes.length, 1, 'the start of the build is written');
    await sleep(80); // its own event opened a pause: the steps are sent after it
    const heard = t.events.length;
    let last;
    for (let i = 1; i <= 20; i++) last = t.store.step('p1', t.id, read(`site-${i}.com`));
    assert.equal(writes.length, 1, 'no step is written');
    // The card as the step returns it, and as every view and list carries it, has the newest step.
    assert.deepEqual(last.step, read('site-20.com'));
    assert.equal(last.steps, 20);
    assert.match(last.stepAt, /^2026-10-01T09:00:00/);
    const shown = t.store.views('p1')[0];
    assert.deepEqual([shown.state, shown.step, shown.steps, shown.stepAt], ['building', read('site-20.com'), 20, last.stepAt], 'GET /api/company carries step, steps and stepAt as before');
    assert.deepEqual(t.store.list('p1')[0].step, read('site-20.com'));
    assert.deepEqual(t.store.get('p1', t.id).step, read('site-20.com'));
    // The file holds the card building and no step.
    const kept = JSON.parse(fs.readFileSync(t.file, 'utf8')).p1[0];
    assert.equal(kept.state, 'building');
    assert.ok(kept.startedAt);
    assert.deepEqual([kept.step, kept.steps, kept.stepAt], [undefined, undefined, undefined]);
    // 20 steps at once: the first is sent at once, the newest after the pause, and nothing between.
    assert.equal(t.events.length - heard, 1, 'the leading one');
    assert.ok(await waitFor(() => t.events.length - heard === 2), 'the trailing one');
    await sleep(150);
    assert.equal(t.events.length - heard, 2, 'two events for twenty steps');
    assert.equal(t.events.at(-1).project, 'p1');
    assert.deepEqual(t.events.at(-1).cards[0].step, read('site-20.com'), 'the trailing event has the newest step');
    // The end of the build is written, and sent at once; no step is left.
    const before = t.events.length;
    const built = t.store.built('p1', t.id, cards.cardOf('```card\n{"title":"Open bugs","value":"7","how":"Read it."}\n```'));
    assert.equal(writes.length, 2, 'the end of the build is written');
    assert.equal(t.events.length - before, 1);
    assert.deepEqual([built.state, built.step, built.steps, built.stepAt], ['ready', undefined, undefined, undefined]);
    assert.deepEqual([t.store.views('p1')[0].step, t.store.views('p1')[0].steps], [undefined, undefined]);
  } finally { mock.restoreAll(); t.done(); }
});

test('a step later than the pause is sent at once, one inside it waits, and nothing is sent after the build ended', async () => {
  const t = setup({ throttleMs: 80 });
  t.store.building('p1', t.id);
  await sleep(120);
  let heard = t.events.length;
  t.store.step('p1', t.id, read('a.com'));
  assert.equal(t.events.length - heard, 1);
  await sleep(120);
  heard = t.events.length;
  t.store.step('p1', t.id, read('b.com'));
  assert.equal(t.events.length - heard, 1, 'after the pause, at once');
  t.store.step('p1', t.id, read('c.com'));
  assert.equal(t.events.length - heard, 1, 'inside it, it waits');
  // The build ends before the waiting event is due: its own event says all, and none comes after it.
  t.store.built('p1', t.id, { error: 'Stopped' });
  heard = t.events.length;
  await sleep(150);
  assert.equal(t.events.length, heard, 'no event after the end of the build');
  t.done();
});

test('a step of a card that is not building is not kept, and one of a card that is gone says so', () => {
  const t = setup();
  const idle = t.store.step('p1', t.id, read('a.com')); // asking: not being built
  assert.equal(idle.step, undefined);
  assert.equal(t.store.views('p1')[0].steps, undefined);
  t.store.building('p1', t.id);
  t.store.step('p1', t.id, read('a.com'));
  t.store.step('p1', t.id, read('b.com'));
  // A new build starts the count again.
  t.store.building('p1', t.id);
  assert.deepEqual([t.store.views('p1')[0].step, t.store.views('p1')[0].steps], [undefined, undefined]);
  t.store.step('p1', t.id, read('c.com'));
  assert.equal(t.store.views('p1')[0].steps, 1);
  // A change, a removal and a drop of the project clear it, so a later build does not show an earlier build's step.
  t.store.reask('p1', t.id, { ask: 'Open issues' });
  t.store.questions('p1', t.id, { title: 'Open issues', questions: [] });
  t.store.building('p1', t.id);
  assert.equal(t.store.views('p1')[0].step, undefined);
  t.store.step('p1', t.id, read('d.com'));
  t.store.remove('p1', t.id);
  assert.throws(() => t.store.step('p1', t.id, read('e.com')), /gone/);
  const again = t.store.add('p1', { ask: 'Another' });
  t.store.building('p1', again.id);
  t.store.step('p1', again.id, read('f.com'));
  t.store.drop('p1');
  assert.deepEqual(t.store.views('p1'), []);
  t.done();
});

test('the stuck rule counts from the newest step in memory, and from the start after a restart', () => {
  let now = new Date('2026-10-01T09:00:00Z');
  const t = setup({ at: () => now });
  t.store.building('p1', t.id);
  now = new Date('2026-10-01T09:10:00Z');
  t.store.step('p1', t.id, read('a.com'));
  const stuck = (store, at) => store.due(['p1'], new Date(at)).map((x) => x.card.id);
  assert.deepEqual(stuck(t.store, '2026-10-01T09:20:00Z'), [], '10 min after its step, 20 after its start');
  assert.deepEqual(stuck(t.store, '2026-10-01T09:26:00Z'), [t.id], '16 min after its step');
  // After a restart no step is left, so the start counts: the run is gone with the process (interrupted).
  const restarted = cards.create({ file: t.file, now: () => now });
  assert.equal(restarted.views('p1')[0].step, undefined);
  assert.deepEqual(stuck(restarted, '2026-10-01T09:14:00Z'), []);
  assert.deepEqual(stuck(restarted, '2026-10-01T09:16:00Z'), [t.id], '16 min after the start');
  t.done();
});

test('a file from before still shows the step it kept, until the card is built again', () => {
  const t = setup();
  const data = JSON.parse(fs.readFileSync(t.file, 'utf8'));
  Object.assign(data.p1[0], { state: 'building', startedAt: '2026-10-01T09:00:00.000Z', step: read('old.com'), steps: 3, stepAt: '2026-10-01T09:05:00.000Z' });
  fs.writeFileSync(t.file, JSON.stringify(data));
  const restarted = cards.create({ file: t.file, now: () => new Date('2026-10-01T09:06:00Z') });
  const shown = restarted.views('p1')[0];
  assert.deepEqual([shown.step, shown.steps, shown.stepAt], [read('old.com'), 3, '2026-10-01T09:05:00.000Z']);
  restarted.building('p1', t.id);
  assert.equal(JSON.parse(fs.readFileSync(t.file, 'utf8')).p1[0].stepAt, undefined, 'a build starting writes none of them');
  t.done();
});
