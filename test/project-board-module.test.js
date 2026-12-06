// The card lifecycle without the router (#1875, ADR 123/125/126): lib/project-board.js is made here with the real stores
// on temporary files and fakes for what reaches outside (Claude's questions, the build run, the Vault, the clock), so the
// queue, a Change during a build, a restart and a removed card's tile are tested with no HTTP route and no botdot.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const companyLib = require('../lib/company');
const cardsLib = require('../lib/project-cards');
const boardLib = require('../lib/project-board');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-project-board-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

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

// One world: the two stores on files of their own, and a board made over them. `again()` is a restart: a new board over
// the same files, with no memory of the line.
let n = 0;
let world;
function makeWorld(files = { company: path.join(dir, `company-${++n}.json`), cards: path.join(dir, `cards-${n}.json`) }) {
  const w = { files, calls: [], asked: [], stopped: 0, killed: 0, stopEnds: true, questions: { title: 'Card', questions: [] }, at: new Date('2026-12-01T10:00:00Z') };
  w.projects = companyLib.create({ file: files.company, now: () => w.at });
  w.cards = cardsLib.create({ file: files.cards, now: () => w.at });
  w.board = boardLib.create({
    cards: w.cards,
    projects: w.projects,
    askClaude: async (prompt) => { w.asked.push(prompt); return JSON.stringify(w.questions); },
    buildCard: ({ card, files: key }) => new Promise((resolve, reject) => {
      const call = { ask: card.ask, answers: card.answers, key, settled: false };
      for (const [k, f] of [['resolve', resolve], ['reject', reject]]) call[k] = (v) => { call.settled = true; f(v); };
      w.calls.push(call);
    }),
    stopCard: () => { w.stopped++; const call = w.calls.find((x) => !x.settled); if (call && w.stopEnds) call.reject(new Error('a card failed: killed')); return !!call; },
    killCard: () => { w.killed++; const call = w.calls.find((x) => !x.settled); if (call) call.reject(new Error('a card failed: killed')); return !!call; },
    deadlineMs: () => 5000,
    vault: () => null,
    appsConnected: async () => [],
    appsKnown: async () => {},
    appName: (slug) => slug,
    language: () => 'en',
    now: () => w.at,
  });
  w.again = () => makeWorld(files);
  w.pending = () => w.calls.filter((c) => !c.settled);
  return w;
}
beforeEach(() => {
  if (world) for (const c of world.calls) if (!c.settled) c.reject(new Error('over'));
  world = makeWorld();
});
const projectOf = () => world.projects.start({ start: `project${++n}.app` }).id;
// A card as the owner's New card makes it, its questions asked: none, or the ones given.
function newCard(pid, ask, qs = []) {
  const k = world.cards.add(pid, { ask });
  world.cards.questions(pid, k.id, { title: ask, questions: qs.map((q) => ({ q, choices: [] })) });
  return k.id;
}

test('a card whose questions were never asked is asked again after a restart, and built once they are answered', async () => {
  const pid = projectOf();
  const lost = world.cards.add(pid, { ask: 'Open bugs of acme/api' }); // botdot ended before Claude answered: asking, no questions
  const again = world.again();
  world.questions = { title: 'Bugs', questions: [] };
  again.questions = world.questions;
  again.board.due();
  await waitFor(() => again.calls.length === 1, 'the build after the questions');
  assert.equal(again.asked.length, 1, 'its questions are asked once');
  assert.match(again.asked[0], /Open bugs of acme\/api/);
  again.calls[0].resolve(shown('Bugs', '7'));
  await waitFor(() => again.cards.get(pid, lost.id).state === 'ready', 'the card built');
  assert.equal(again.cards.get(pid, lost.id).body.value, '7');
});

test('a card that is asked now is not asked a second time by a sweep', async () => {
  const pid = projectOf();
  world.cards.add(pid, { ask: 'Slow question' });
  let release;
  world.board = boardLib.create({
    cards: world.cards, projects: world.projects, deadlineMs: () => 5000, vault: () => null, appsConnected: async () => [], appsKnown: async () => {}, appName: (s) => s, language: () => 'en', now: () => world.at,
    askClaude: () => new Promise((resolve) => { world.asked.push('q'); release = () => resolve(JSON.stringify({ title: 'Card', questions: [] })); }),
    buildCard: () => new Promise(() => {}), stopCard: () => false, killCard: () => false,
  });
  world.board.due();
  world.board.due();
  await waitFor(() => world.asked.length === 1, 'the question');
  assert.equal(world.asked.length, 1);
  release();
});

test('a Change during a build ends its run at once; Cancel puts the old card back and it is built again', async () => {
  const pid = projectOf();
  const id = newCard(pid, 'Open bugs');
  world.board.queue(pid, id);
  await waitFor(() => world.calls.length === 1, 'the first build');
  world.stopEnds = false; // the run ends only when the test lets it: the Change must free the slot first
  world.questions = { title: 'Bugs', questions: [{ q: 'Which repository?', choices: [] }] };
  world.board.change(pid, id, 'Open bugs of acme');
  assert.equal(world.stopped, 1, 'the run that read the old card is ended');
  await waitFor(() => world.cards.get(pid, id).questions?.length === 1, 'the question about the change');
  assert.equal(world.cards.get(pid, id).state, 'asking');
  world.calls[0].reject(new Error('a card failed: killed'));
  await waitFor(() => !world.board.building(), 'the old run to be over');
  assert.notEqual(world.cards.get(pid, id).state, 'failed', 'the ended run did not fail the card');
  world.board.close(pid, id);
  await waitFor(() => world.calls.length === 2, 'the old card built again');
  assert.equal(world.calls[1].ask, 'Open bugs');
  world.calls[1].resolve(shown('Bugs', '3'));
  await waitFor(() => world.cards.get(pid, id).state === 'ready', 'the card built');
});

test('cards are built one at a time, in the order they were queued', async () => {
  const pid = projectOf();
  const ids = ['First', 'Second', 'Third'].map((a) => newCard(pid, a));
  for (const id of ids) world.board.queue(pid, id);
  world.board.queue(pid, ids[1]); // queued twice: still built once
  await waitFor(() => world.calls.length === 1, 'the first build');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(world.calls.length, 1, 'the second waits for the first');
  assert.equal(world.calls[0].ask, 'First');
  world.calls[0].resolve(shown('First'));
  await waitFor(() => world.calls.length === 2, 'the second build');
  assert.equal(world.calls[1].ask, 'Second');
  assert.equal(world.pending().length, 1);
  world.calls[1].resolve(shown('Second'));
  await waitFor(() => world.calls.length === 3, 'the third build');
  assert.equal(world.calls[2].ask, 'Third');
  world.calls[2].resolve(shown('Third'));
  await waitFor(() => ids.every((id) => world.cards.get(pid, id).state === 'ready'), 'every card built');
  assert.equal(world.calls.length, 3, 'one build each');
});

test('a card that is removed leaves its tile out of the layout, and out of the layout Tidy up keeps', async () => {
  const pid = projectOf();
  const gone = newCard(pid, 'Gone');
  const stays = newCard(pid, 'Stays');
  const one = world.projects.of(pid);
  one.setLayout({ tile: `card:${gone}`, x: 0, y: 900, w: 392, h: 220 });
  one.setLayout({ tile: `card:${stays}`, x: 400, y: 900, w: 392, h: 220 });
  one.keepLayout(); // the arrangement Tidy up goes back to holds the tile too
  assert.ok(one.read().layout[`card:${gone}`]);
  assert.ok(one.read().layoutBack[`card:${gone}`]);
  world.board.remove(pid, gone);
  const now = world.projects.of(pid).read();
  assert.equal(`card:${gone}` in now.layout, false, 'its tile is gone from the layout');
  assert.equal(`card:${gone}` in now.layoutBack, false, 'and from the one kept for Tidy up');
  assert.ok(now.layout[`card:${stays}`], 'the other card keeps its place');
  assert.equal(world.cards.get(pid, gone), null);
});

test('a removed card that was being built ends its run, and the next card is built', async () => {
  const pid = projectOf();
  const a = newCard(pid, 'A');
  const b = newCard(pid, 'B');
  world.board.queue(pid, a);
  world.board.queue(pid, b);
  await waitFor(() => world.calls.length === 1, 'the first build');
  world.board.remove(pid, a);
  assert.equal(world.stopped, 1);
  await waitFor(() => world.calls.length === 2, 'the next card built');
  assert.equal(world.calls[1].ask, 'B');
});

test('due() queues a card tried a day ago and one left building by a restart', async () => {
  const pid = projectOf();
  const id = newCard(pid, 'Daily');
  world.board.queue(pid, id);
  await waitFor(() => world.calls.length === 1, 'the build');
  world.calls[0].resolve(shown('Daily'));
  await waitFor(() => world.cards.get(pid, id).state === 'ready', 'built');
  world.board.due(world.at); // not yet a day
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(world.calls.length, 1);
  world.board.due(new Date(world.at.getTime() + cardsLib.EVERY_MS + 1000)); // a day on
  await waitFor(() => world.calls.length === 2, 'the daily refresh');
  world.calls[1].resolve(shown('Daily', '2'));
});

test('starter ticks the cards it was given: each is built at once from its ask, without questions', async () => {
  const pid = projectOf();
  world.board.starter(pid, { cards: [{ ask: 'Open issues', on: true, apps: [] }, { ask: 'Never', on: false }] });
  await waitFor(() => world.calls.length === 1, 'the starter card built');
  assert.equal(world.calls[0].ask, 'Open issues');
  assert.equal(world.cards.list(pid).length, 1, 'the unticked card is not made');
  assert.equal(world.asked.length, 0, 'no questions were asked');
});

test('a card that reads the project folder gets a key for its run only, and none once it ends', async () => {
  const pid = projectOf();
  const id = newCard(pid, 'Files');
  world.cards.questions(pid, id, { title: 'Files', questions: [], reads: 'own' });
  world.board.queue(pid, id);
  await waitFor(() => world.calls.length === 1, 'the build');
  const k = world.board.filesKey();
  if (world.calls[0].key) { assert.equal(k.key, world.calls[0].key); assert.equal(k.project, pid); } else assert.equal(k, null);
  world.calls[0].resolve(shown('Files'));
  await waitFor(() => world.board.filesKey() === null && !world.board.building(), 'the run to end');
});

