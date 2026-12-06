// The board's side of a card's own rhythm (#1886, ADR 285): the sweep reads a project's cards only while it was seen, the
// owner's look reads the ones older than their period at once, and the Chief's or a bot's refresh asks at most once an
// hour and never while the card asks or builds. lib/project-board.js with the real stores on temporary files and fakes
// for Claude, the build and the clock; the store's rule is in card-cadence.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const companyLib = require('../lib/company');
const cardsLib = require('../lib/project-cards');
const seenLib = require('../lib/project-seen');
const boardLib = require('../lib/project-board');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-card-cadence-board-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const waitFor = async (fn, what, timeout = 3000) => {
  const until = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};
const shown = (title, value = '1') => `\`\`\`card\n{"title":"${title}","show":"number","value":"${value}","how":"Read it."}\n\`\`\``;

let n = 0;
let world;
function makeWorld() {
  const files = { company: path.join(dir, `company-${++n}.json`), cards: path.join(dir, `cards-${n}.json`), seen: path.join(dir, `seen-${n}.json`) };
  const w = { calls: [], at: new Date('2026-12-01T10:00:00Z') };
  w.projects = companyLib.create({ file: files.company, now: () => w.at });
  w.cards = cardsLib.create({ file: files.cards, now: () => w.at });
  w.seen = seenLib.create({ file: files.seen, now: () => w.at });
  w.board = boardLib.create({
    cards: w.cards,
    projects: w.projects,
    seen: w.seen,
    askClaude: async () => JSON.stringify({ title: 'Card', questions: [] }),
    buildCard: ({ card }) => new Promise((resolve, reject) => { w.calls.push({ ask: card.ask, resolve, reject, settled: false }); }),
    deadlineMs: () => 5000,
    now: () => w.at,
  });
  w.later = (ms) => { w.at = new Date(w.at.getTime() + ms); };
  w.pending = () => w.calls.filter((c) => !c.settled);
  // Builds the oldest waiting call with a card, so the next may start.
  w.finish = (value = '1') => { const c = w.pending()[0]; c.settled = true; c.resolve(shown(c.ask, value)); };
  return w;
}
beforeEach(() => {
  if (world) for (const c of world.calls) if (!c.settled) c.reject(new Error('over'));
  world = makeWorld();
});
const projectOf = () => world.projects.start({ start: `project${++n}.app` }).id;
// A card built once at the clock now, with the period its questions gave.
async function builtCard(pid, ask, every) {
  const k = world.cards.add(pid, { ask });
  world.cards.questions(pid, k.id, { title: ask, questions: [], ...(every ? { every } : {}) });
  world.board.queue(pid, k.id);
  await waitFor(() => world.pending().length, `the build of ${ask}`);
  world.finish();
  await waitFor(() => world.cards.get(pid, k.id).state === 'ready', `${ask} built`);
  await waitFor(() => !world.board.building(), 'the slot to be free');
  return k.id;
}
const idle = () => new Promise((r) => setTimeout(r, 40));

test('the sweep reads a card after its own period, and only in a project seen in the last 7 days', async () => {
  const pid = projectOf();
  world.seen.mark(pid);
  const day = await builtCard(pid, 'Daily one');
  const week = await builtCard(pid, 'Weekly one', 'week');
  world.later(2 * DAY);
  world.seen.mark(pid);
  world.board.due();
  await waitFor(() => world.pending().length === 1, 'the daily card');
  assert.equal(world.pending()[0].ask, 'Daily one');
  world.finish();
  await waitFor(() => world.cards.get(pid, day).triedAt === world.at.toISOString(), 'it built');
  await idle();
  assert.equal(world.pending().length, 0, 'the weekly card is not due yet');
  // Nobody looks for eight days: nothing is read, whatever its period.
  world.later(8 * DAY);
  world.board.due();
  await idle();
  assert.equal(world.pending().length, 0, 'an unseen project costs no run');
  assert.equal(world.cards.get(pid, week).triedAt < world.at.toISOString(), true);
  // A look: the cards older than their period are read at once, the one that is not due is left.
  world.board.looked(pid);
  await waitFor(() => world.pending().length === 1, 'the first card read on open');
  const asks = [world.pending()[0].ask];
  world.finish();
  await waitFor(() => world.pending().length === 1, 'the second card read on open');
  asks.push(world.pending()[0].ask);
  assert.deepEqual(asks.sort(), ['Daily one', 'Weekly one']);
});

test('a look reads no manual card, no card of an archived project, and one not yet due', async () => {
  const pid = projectOf();
  world.seen.mark(pid);
  const manual = await builtCard(pid, 'Manual one', 'manual');
  const fresh = await builtCard(pid, 'Fresh one');
  world.later(20 * DAY);
  world.board.looked(pid);
  await waitFor(() => world.pending().length === 1, 'the fresh one is now a day old');
  assert.equal(world.pending()[0].ask, 'Fresh one');
  assert.equal(world.cards.get(pid, manual).state, 'ready');
  world.finish();
  await waitFor(() => world.cards.get(pid, fresh).triedAt === world.at.toISOString(), 'built');
  await idle();
  assert.equal(world.pending().length, 0);
  // An archived project does not run: looking at it reads nothing.
  world.projects.of(pid).patch({ archived: true });
  world.later(3 * DAY);
  world.board.looked(pid);
  await idle();
  assert.equal(world.pending().length, 0);
});

test('a look is told to the seen store, a project it does not know is not', () => {
  const pid = projectOf();
  assert.equal(world.seen.at(pid), undefined);
  world.board.looked(pid);
  assert.equal(world.seen.at(pid), world.at.toISOString());
  world.board.looked('gone');
  assert.equal(world.seen.at('gone'), undefined);
});

test('a restart gives the projects with no record a week to be looked at', () => {
  const pid = projectOf();
  world.board.resume();
  assert.equal(world.seen.at(pid), world.at.toISOString());
});

test("a tool's refresh builds the card and says so; another within the hour is refused, and so is one while it builds", async () => {
  const pid = projectOf();
  world.seen.mark(pid);
  const id = await builtCard(pid, 'Open bugs');
  world.later(HOUR + MIN);
  const card = world.board.refreshBy(pid, 'Open bugs');
  assert.equal(card.id, id);
  await waitFor(() => world.pending().length === 1, 'the refresh');
  // Under way: not again.
  assert.throws(() => world.board.refreshBy(pid, id), (e) => e.status === 409 && /being built/.test(e.message));
  world.finish('2');
  await waitFor(() => world.cards.get(pid, id).body.value === '2', 'refreshed');
  // It was tried just now: not for another hour.
  world.later(59 * MIN);
  assert.throws(() => world.board.refreshBy(pid, id), (e) => e.status === 429 && /at most once an hour/.test(e.message) && /1 min/.test(e.message));
  world.later(2 * MIN);
  assert.equal(world.board.refreshBy(pid, id).id, id, 'an hour after it was tried');
  await waitFor(() => world.pending().length === 1, 'the second refresh');
});

test("a tool's refresh of a card that waits in the line is refused, one that asks is refused, a missing one is said", async () => {
  const pid = projectOf();
  world.seen.mark(pid);
  const a = await builtCard(pid, 'First');
  const b = await builtCard(pid, 'Second');
  world.later(2 * HOUR);
  world.board.refreshBy(pid, a); // under way
  await waitFor(() => world.pending().length === 1, 'the first');
  world.board.refreshBy(pid, b); // waits behind it
  assert.throws(() => world.board.refreshBy(pid, b), (e) => e.status === 409 && /being built|waits/.test(e.message), 'in the line');
  const asking = world.cards.add(pid, { ask: 'Still asking' });
  assert.throws(() => world.board.refreshBy(pid, asking.id), (e) => e.status === 409 && e.state === 'asking' && /owner/.test(e.message));
  assert.throws(() => world.board.refreshBy(pid, 'Nothing like it'), (e) => e.status === 404);
});

test("a tool's refresh may follow a failure at once after the hour, and a manual card is refreshed the same way", async () => {
  const pid = projectOf();
  world.seen.mark(pid);
  const id = await builtCard(pid, 'Only when asked', 'manual');
  world.later(HOUR + MIN);
  world.board.refreshBy(pid, id);
  await waitFor(() => world.pending().length === 1, 'built on request');
  const call = world.pending()[0];
  call.settled = true;
  call.resolve('FAILED: no data');
  await waitFor(() => world.cards.get(pid, id).state === 'failed', 'failed');
  await waitFor(() => !world.board.building(), 'the slot');
  assert.throws(() => world.board.refreshBy(pid, id), (e) => e.status === 429, 'it was tried a moment ago');
  world.later(HOUR);
  assert.doesNotThrow(() => world.board.refreshBy(pid, id));
});

test('a refresh by the owner is not limited', async () => {
  const pid = projectOf();
  const id = await builtCard(pid, 'Open bugs');
  world.board.refresh(pid, id);
  await waitFor(() => world.pending().length === 1, 'the owner’s refresh right after the build');
});
