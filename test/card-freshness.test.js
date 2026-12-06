// A card says how fresh its value is (#1881, ADR 123): `readAt` is the last try that drew a body, `triedAt` the last try,
// and a card is stale when its last refresh failed over a body it keeps. Bots, the Chief and the Project Manager read the
// card in one line (cardLine); it says when the value was read, so a bot never quotes a days-old number as current.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cards = require('../lib/project-cards');
const { boardNote } = require('../lib/project-board-note');

const NOW = new Date('2026-12-06T12:00:00Z');
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ready = (extra = {}) => ({ id: 'k1', ask: 'Sales', title: 'Sales', state: 'ready', answers: [], body: { show: 'number', value: '$12', sub: '+2' }, ...extra });

test('ageOf says how long ago in the words of a card line: minutes, hours, days; nothing for no time or a time to come', () => {
  assert.equal(cards.ageOf(ago(20 * 1000), NOW), 'just now');
  assert.equal(cards.ageOf(ago(5 * MIN), NOW), '5 min ago');
  assert.equal(cards.ageOf(ago(3 * HOUR), NOW), '3 h ago');
  assert.equal(cards.ageOf(ago(DAY), NOW), '1 day ago');
  assert.equal(cards.ageOf(ago(2 * DAY + 3 * HOUR), NOW), '2 days ago');
  assert.equal(cards.ageOf(undefined, NOW), '');
  assert.equal(cards.ageOf('not a time', NOW), '');
  assert.equal(cards.ageOf(new Date(NOW.getTime() + HOUR).toISOString(), NOW), '', 'a clock that ran ahead says nothing');
});

test('a card is stale when its last refresh failed over a body it keeps: failed, a body, tried after it was read', () => {
  const failed = ready({ state: 'failed', error: 'Took too long', readAt: ago(2 * DAY), triedAt: ago(HOUR) });
  assert.equal(cards.isStale(failed), true);
  assert.equal(cards.isStale({ ...failed, body: undefined }), false, 'no body: a failed card, not a stale one');
  assert.equal(cards.isStale({ ...failed, state: 'ready' }), false);
  assert.equal(cards.isStale({ ...failed, triedAt: failed.readAt }), false, 'tried at the time it was read');
  assert.equal(cards.isStale({ ...failed, readAt: undefined }), false);
  assert.equal(cards.isStale({ ...failed, triedAt: undefined }), false);
});

test("a ready card's line says when its value was read, before what it was asked, so the cut of a long line keeps it", () => {
  const k = ready({ readAt: ago(3 * HOUR), triedAt: ago(3 * HOUR) });
  assert.equal(cards.cardLineAt(k, NOW), 'card k1 "Sales" (ready, shows $12 (+2) as number, read 3 h ago; asked: Sales)');
  const line = cards.cardLineAt(ready({ ask: 'x'.repeat(200), readAt: ago(3 * HOUR) }), NOW);
  assert.ok(line.indexOf('read 3 h ago') < line.indexOf('; asked:'));
  assert.match(line.slice(0, 120), /read 3 h ago/, 'inside the first 120 characters, far from the 300 that board notes keep');
});

test('a card with no readAt says nothing of age, and neither does one that waits for answers', () => {
  assert.equal(cards.cardLineAt(ready(), NOW), 'card k1 "Sales" (ready, shows $12 (+2) as number; asked: Sales)');
  assert.doesNotMatch(cards.cardLineAt(ready({ state: 'asking', readAt: ago(DAY) }), NOW), /read /);
  assert.doesNotMatch(cards.cardLineAt({ id: 'k2', ask: 'Calls', state: 'failed', error: 'nothing to show', answers: [] }, NOW), /read /);
});

test('a stale card says it shows the value read days ago and that the last refresh failed, with why', () => {
  const k = ready({ state: 'failed', error: 'Took too long; trying again soon', readAt: ago(2 * DAY), triedAt: ago(HOUR) });
  assert.equal(cards.cardLineAt(k, NOW), 'card k1 "Sales" (failed, shows $12 (+2) as number; showing the value read 2 days ago; the last refresh failed: Took too long; trying again soon; asked: Sales)');
  // A card that failed with no body keeps its old line.
  assert.equal(cards.cardLineAt({ id: 'k2', ask: 'Calls', title: 'Calls', state: 'failed', error: 'nothing to show', answers: [] }, NOW), 'card k2 "Calls" (failed: nothing to show; asked: Calls)');
});

test('a card being refreshed says how old the value it still shows is', () => {
  assert.match(cards.cardLineAt(ready({ state: 'building', readAt: ago(25 * HOUR) }), NOW), /being built, shows \$12 \(\+2\) as number, read 1 day ago;/);
});

test('cardLine, as the tools call it on a list, reads the clock now and never takes the position in the list for a time', () => {
  const k = ready({ readAt: new Date(Date.now() - 3 * HOUR).toISOString() });
  assert.match(cards.cardLine(k), /read 3 h ago/);
  assert.match([k, k].map(cards.cardLine).join('\n'), /read 3 h ago[^\n]*\n[^\n]*read 3 h ago/);
});

test("the Project Manager's board note keeps the age of a card whose ask is long", () => {
  const k = ready({ ask: 'Open issues of the repository that holds every service we run at home and what they cost '.repeat(4).slice(0, 200), readAt: new Date(Date.now() - 2 * HOUR).toISOString() });
  const note = boardNote({ board: [], objectives: [], logins: [] }, { cards: [k] });
  assert.match(note, /Card tiles:\n- card k1 "Sales" \(ready, shows \$12 \(\+2\) as number, read 2 h ago/);
});

test('the store keeps readAt for a build with a body, triedAt for every try, and a failed refresh leaves readAt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-fresh-'));
  let at = new Date('2026-10-01T09:00:00Z');
  const store = cards.create({ file: path.join(dir, 'cards.json'), now: () => at });
  let c = store.add('p1', { ask: 'Sales' });
  c = store.questions('p1', c.id, { title: 'Sales', questions: [] });
  store.building('p1', c.id);
  c = store.built('p1', c.id, cards.cardOf('```card\n{"title":"Sales","value":"7","how":"Read."}\n```'));
  assert.equal(c.readAt, '2026-10-01T09:00:00.000Z');
  assert.equal(c.triedAt, c.readAt);
  assert.equal(cards.isStale(c), false);
  at = new Date('2026-10-03T09:00:00Z');
  store.building('p1', c.id);
  c = store.built('p1', c.id, { error: 'Stopped' });
  assert.equal(c.readAt, '2026-10-01T09:00:00.000Z', 'the value is still the one read on the 1st');
  assert.equal(c.triedAt, '2026-10-03T09:00:00.000Z');
  assert.equal(cards.isStale(c), true);
  assert.equal(store.views('p1')[0].readAt, c.readAt, 'the apps get both times, to draw the age');
  assert.equal(store.views('p1')[0].triedAt, c.triedAt);
  fs.rmSync(dir, { recursive: true, force: true });
});
