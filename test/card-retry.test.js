// A card that failed tries again by itself (#1880, ADR 123): a first build that failed is read again a day on, as any card
// is; a failure that is Claude's or the network's (`transient`) is tried again after 15 minutes, then an hour, then 6
// hours, then by the daily rule; a card that needs a login waits for the project's logins to change. The store's rule,
// with its clock set here; the board's classification of what a run threw is in project-board-module.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const cardsLib = require('../lib/project-cards');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-card-retry-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const MIN = 60_000;
const HOUR = 60 * MIN;
let n = 0;
function world() {
  const w = { at: new Date('2026-12-01T10:00:00Z') };
  w.store = cardsLib.create({ file: path.join(dir, `cards-${++n}.json`), now: () => w.at });
  w.later = (ms) => { w.at = new Date(w.at.getTime() + ms); return w.at; };
  // A card asked, built once at `w.at` and failed with `got`; returns its id.
  w.failed = (got, { first = true } = {}) => {
    const c = w.store.add('p1', { ask: 'Open bugs' });
    w.store.questions('p1', c.id, { title: 'Bugs', questions: [] });
    if (!first) {
      w.store.building('p1', c.id);
      w.store.built('p1', c.id, cardsLib.cardOf('```card\n{"title":"Bugs","value":"7","how":"Read it."}\n```'));
      w.later(cardsLib.EVERY_MS);
    }
    w.store.building('p1', c.id);
    w.store.built('p1', c.id, got);
    return c.id;
  };
  w.fail = (id, got) => { w.store.building('p1', id); w.store.built('p1', id, got); };
  w.dueIds = (loginsAt) => w.store.due(['p1'], w.at, loginsAt).map((x) => x.card.id);
  return w;
}

test('a card that failed its first build is read again a day after, as the ADR says: it has no `how` yet', () => {
  const w = world();
  const id = w.failed({ error: 'the answer held no card' });
  assert.equal(w.store.get('p1', id).how, undefined);
  w.later(cardsLib.EVERY_MS - MIN);
  assert.deepEqual(w.dueIds(), [], 'not before a day');
  w.later(2 * MIN);
  assert.deepEqual(w.dueIds(), [id], 'a day after its last try');
});

test('a transient failure is tried again after 15 minutes, then an hour, then 6 hours, then a day', () => {
  const w = world();
  const id = w.failed({ error: 'Took too long', transient: true });
  assert.deepEqual([w.store.get('p1', id).transient, w.store.get('p1', id).tries], [true, 1]);
  w.later(15 * MIN - 1000);
  assert.deepEqual(w.dueIds(), [], 'not yet at 15 minutes');
  w.later(2000);
  assert.deepEqual(w.dueIds(), [id], '15 minutes after the first try');
  w.fail(id, { error: 'Took too long', transient: true });
  assert.equal(w.store.get('p1', id).tries, 2);
  w.later(HOUR - 1000);
  assert.deepEqual(w.dueIds(), []);
  w.later(2000);
  assert.deepEqual(w.dueIds(), [id], 'an hour after the second');
  w.fail(id, { error: 'Took too long', transient: true });
  w.later(6 * HOUR - 1000);
  assert.deepEqual(w.dueIds(), []);
  w.later(2000);
  assert.deepEqual(w.dueIds(), [id], '6 hours after the third');
  w.fail(id, { error: 'Took too long', transient: true });
  assert.equal(w.store.get('p1', id).tries, 4);
  w.later(6 * HOUR + HOUR);
  assert.deepEqual(w.dueIds(), [], 'after the third retry the daily rule: not at 7 hours');
  w.later(cardsLib.EVERY_MS - 7 * HOUR);
  assert.deepEqual(w.dueIds(), [id], 'a day after its last try');
});

test('a retry of a card that had built keeps what it showed, and a build that works clears the retries', () => {
  const w = world();
  const id = w.failed({ error: 'Took too long', transient: true }, { first: false });
  const k = w.store.get('p1', id);
  assert.equal(k.state, 'failed');
  assert.equal(k.body.value, '7', 'its old body stays');
  w.later(15 * MIN);
  w.store.building('p1', id);
  assert.equal(w.store.get('p1', id).tries, 1, 'a build under way keeps the count');
  w.store.built('p1', id, cardsLib.cardOf('```card\n{"title":"Bugs","value":"8","how":"Read it."}\n```'));
  const ok = w.store.get('p1', id);
  assert.equal(ok.state, 'ready');
  assert.equal(ok.transient, undefined);
  assert.equal(ok.tries, undefined);
});

test('a failure that is not transient, a FAILED answer or a malformed one, clears the retries and waits for the day', () => {
  const w = world();
  const id = w.failed({ error: 'Took too long', transient: true });
  w.later(15 * MIN);
  w.fail(id, cardsLib.cardOf('FAILED: the repository is private'));
  const k = w.store.get('p1', id);
  assert.equal(k.transient, undefined);
  assert.equal(k.tries, undefined);
  w.later(7 * HOUR);
  assert.deepEqual(w.dueIds(), [], 'not retried after hours');
  w.later(cardsLib.EVERY_MS);
  assert.deepEqual(w.dueIds(), [id]);
  w.fail(id, cardsLib.cardOf('Here it is: 23'));
  assert.equal(w.store.get('p1', id).transient, undefined, 'a malformed answer is never transient');
});

test("the owner's Refresh and Change clear the retries", () => {
  const w = world();
  const id = w.failed({ error: 'Took too long', transient: true });
  w.fail(id, { error: 'Took too long', transient: true });
  assert.equal(w.store.get('p1', id).tries, 2);
  w.store.retry('p1', id);
  assert.equal(w.store.get('p1', id).tries, undefined);
  assert.equal(w.store.get('p1', id).transient, undefined);
  assert.equal(w.store.get('p1', id).state, 'failed', 'nothing else changes');
  w.fail(id, { error: 'Took too long', transient: true });
  w.store.reask('p1', id, { ask: 'Open bugs in acme/api' });
  assert.equal(w.store.get('p1', id).tries, undefined);
  assert.equal(w.store.get('p1', id).transient, undefined);
});

test('the apps are handed transient and tries, which they may ignore; they are kept only as a number and a flag', () => {
  const w = world();
  const id = w.failed({ error: 'Took too long', transient: true });
  const shown = w.store.views('p1').find((c) => c.id === id);
  assert.equal(shown.transient, true);
  assert.equal(shown.tries, 1);
  assert.equal(cardsLib.view({ id: 'x', state: 'ready', transient: undefined, tries: undefined }).tries, undefined);
});

test("a card that needs a login is not read again a day on: it waits until the project's logins change after its last try", () => {
  const w = world();
  const id = w.failed(cardsLib.cardOf('NEEDS LOGIN: pve.home.ts.net'), { first: false });
  assert.equal(w.store.get('p1', id).needsLogin, 'pve.home.ts.net');
  w.later(3 * cardsLib.EVERY_MS);
  assert.deepEqual(w.dueIds(), [], 'days on, and no login was added');
  assert.deepEqual(w.dueIds(() => undefined), []);
  const tried = Date.parse(w.store.get('p1', id).triedAt);
  assert.deepEqual(w.dueIds(() => new Date(tried - 1000).toISOString()), [], 'the logins changed before its last try');
  assert.deepEqual(w.dueIds(() => new Date(tried + 1000).toISOString()), [id], 'the logins changed after it: at once, not a day on');
  assert.deepEqual(w.store.due(['p2'], w.at, () => new Date(tried + 1000).toISOString()), [], 'only for the projects it is asked of');
});
