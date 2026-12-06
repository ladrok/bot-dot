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
  const w = { files, calls: [], asked: [], stopped: 0, killed: 0, stopEnds: true, notified: [], questions: { title: 'Card', questions: [] }, at: new Date('2026-12-01T10:00:00Z') };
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
    notify: (pid) => w.notified.push(pid),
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

test('a whole layout keeps the tile of a card another app drew, and takes no tile of a card that is gone (#1884)', async () => {
  const pid = projectOf();
  const gone = newCard(pid, 'Gone');
  const stays = newCard(pid, 'Stays');
  const other = newCard(pid, 'Other app');
  const one = world.projects.of(pid);
  one.setLayout({ tile: `card:${other}`, x: 0, y: 1500, w: 392, h: 220 });
  world.board.remove(pid, gone);
  // An app that was drawn before the card went still sends it, and does not send the card the other app has.
  one.setLayout({ layout: { 'new-card': [0, 0, 392, 64], [`card:${stays}`]: [420, 0, 392, 220], [`card:${gone}`]: [840, 0, 392, 220] } });
  const l = world.projects.of(pid).read().layout;
  assert.equal(`card:${gone}` in l, false, 'no rectangle of a removed card, whoever sent it');
  assert.deepEqual(l[`card:${other}`], [0, 1500, 392, 220], 'the card the sender did not draw keeps its place');
  assert.deepEqual(l[`card:${stays}`], [420, 0, 392, 220]);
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


// ---------- a failed card heals itself (#1880) ----------

// A card queued, its run failing with `err`; the card once it has failed. An error is the run's: chief.js runLook's
// "a card failed: …", with `stopped` set when stopAll ended it.
async function failsWith(err, { first = true } = {}) {
  const pid = projectOf();
  const id = newCard(pid, 'Open bugs');
  if (!first) {
    world.board.queue(pid, id);
    await waitFor(() => world.calls.length === 1, 'the first build');
    world.calls[0].resolve(shown('Bugs'));
    await waitFor(() => world.cards.get(pid, id).state === 'ready', 'built');
    world.at = new Date(world.at.getTime() + cardsLib.EVERY_MS);
  }
  const before = world.calls.length;
  world.board.queue(pid, id);
  await waitFor(() => world.calls.length === before + 1, 'the build');
  world.calls[before].reject(err);
  const card = await waitFor(() => { const k = world.cards.get(pid, id); return k.state === 'failed' && k; }, 'the card to fail');
  return { pid, id, card };
}
const runError = (what, extra = {}) => Object.assign(new Error(`a card failed: ${what}`), extra);

// The plain line a failure that passes says once its quick retries are spent (the next try is a day away).
const PLAIN = { timeout: 'Took too long', 'no-answer': 'Claude gave no answer', network: "Couldn't reach Claude", busy: 'Claude was busy', 'signed-out': "Claude isn't signed in" };
test('a card that failed for a passing reason a fourth time says it with no "soon": its next try is a day away', async () => {
  for (const [what, line] of [['exit code 143', PLAIN.timeout], ['no answer', PLAIN['no-answer']], ['getaddrinfo ENOTFOUND api.anthropic.com', PLAIN.network], ['API Error: 529 overloaded_error', PLAIN.busy], ['Not logged in · Please run /login', PLAIN['signed-out']]]) {
    const pid = projectOf();
    const id = newCard(pid, `Card for ${what}`);
    for (let i = 0; i < 3; i++) world.cards.built(pid, id, { error: 'x', transient: true }); // three failures that passed
    world.board.queue(pid, id);
    await waitFor(() => world.pending().length === 1, 'the retry');
    world.pending()[0].reject(runError(what, what === 'exit code 143' ? { timeout: true } : {}));
    const k = await waitFor(() => { const x = world.cards.get(pid, id); return x.state === 'failed' && x.tries === 4 && x; }, 'the fourth failure');
    assert.equal(k.error, line);
    assert.equal(k.transient, true);
  }
});

const CLASSES = [
  // [what the run threw, the card's line, whether it is tried again soon]
  ['exit code 143', 'Took too long; trying again soon', true, { timeout: true }],
  ['Warning: the connection is slow', 'Took too long; trying again soon', true, { timeout: true }], // its stderr comes first in the text
  ['exit code 143', 'The build did not finish', false], // no timer, no signal and nobody's stop: not known to be one that passes
  ['no answer', 'Claude gave no answer; trying again soon', true],
  ['Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error"}}', "Claude isn't signed in", true],
  ['Not logged in · Please run /login', "Claude isn't signed in", true],
  ['getaddrinfo ENOTFOUND api.anthropic.com', "Couldn't reach Claude; trying again soon", true],
  ['API Error: Unable to connect to API (ECONNRESET)', "Couldn't reach Claude; trying again soon", true],
  ['API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}', 'Claude was busy; trying again soon', true],
  ["Claude AI usage limit reached|1764000000", "Claude's usage limit was reached", false],
  ['Reached max turns (30)', 'Took more steps than allowed', false],
  ['TypeError: cannot read properties of undefined (reading \'x\') at /srv/botdot/lib/x.js:12:3', 'The build did not finish', false],
];
for (const [what, line, transient, extra] of CLASSES) {
  test(`a run that threw "${what.slice(0, 40)}" fails its card as "${line}"${transient ? ', tried again soon' : ', not tried again soon'}`, async () => {
    const { card } = await failsWith(runError(what, extra));
    assert.equal(card.error, line);
    assert.equal(card.transient, transient ? true : undefined);
    assert.equal(card.tries, transient ? 1 : undefined);
    assert.ok(card.error.length <= cardsLib.MAX.error, 'one line of a card');
    assert.doesNotMatch(card.error, /a card failed|exit code|ENOTFOUND|API Error/, 'no raw error on the card');
  });
}

test('a build that took past its deadline fails its card as too long, tried again soon', async () => {
  const pid = projectOf();
  const id = newCard(pid, 'Slow');
  world.board = boardLib.create({
    cards: world.cards, projects: world.projects, askClaude: async () => '', deadlineMs: () => 20, vault: () => null, appsConnected: async () => [], appsKnown: async () => {}, appName: (s) => s, language: () => 'en', now: () => world.at,
    buildCard: () => new Promise(() => {}), stopCard: () => false, killCard: () => { world.killed++; return true; },
  });
  world.board.queue(pid, id);
  const card = await waitFor(() => { const k = world.cards.get(pid, id); return k.state === 'failed' && k; }, 'the deadline');
  assert.equal(card.error, 'Took too long; trying again soon');
  assert.equal(card.transient, true);
  assert.equal(world.killed, 1, 'its run is killed');
});

test('A run the owner had ended (stopAll) is not transient: the card says Stopped and waits for the daily rule, not 15 minutes', async () => {
  const { pid, id, card } = await failsWith(runError('exit code 143', { stopped: 'owner', timeout: true }));
  assert.equal(card.error, 'Stopped');
  assert.equal(card.transient, undefined);
  assert.equal(card.tries, undefined);
  world.board.due(new Date(world.at.getTime() + 7 * 3600e3));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(world.calls.length, 1, 'not tried again at 7 hours');
  world.board.due(new Date(world.at.getTime() + cardsLib.EVERY_MS + 1000));
  await waitFor(() => world.calls.length === 2, 'the daily rule');
  assert.equal(world.calls[1].ask, 'Open bugs');
  assert.equal(world.cards.get(pid, id).state, 'building');
});

test('a run that Claude being signed out stopped is transient: signed out is not the owner asking for a stop', async () => {
  const { card } = await failsWith(runError('exit code 143', { stopped: 'signout', timeout: true }));
  assert.equal(card.error, "Claude isn't signed in");
  assert.equal(card.transient, true);
});

test('a transient failure is built again by the sweep after 15 minutes, then an hour, then 6 hours, then a day', async () => {
  const { pid, id, card } = await failsWith(runError('no answer'));
  assert.equal(card.error, 'Claude gave no answer; trying again soon', 'the first failures say soon');
  const sweep = async (ms, built) => {
    world.board.due(new Date(world.at.getTime() + ms));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(world.calls.length, built, `${ms / 60_000} minutes on: ${built} builds`);
  };
  await sweep(14 * 60_000, 1);
  world.at = new Date(world.at.getTime() + 15 * 60_000);
  world.board.due(world.at);
  await waitFor(() => world.calls.length === 2, 'the first retry');
  world.calls[1].reject(runError('no answer'));
  await waitFor(() => world.cards.get(pid, id).tries === 2, 'its failure');
  await sweep(59 * 60_000, 2);
  world.at = new Date(world.at.getTime() + 60 * 60_000);
  world.board.due(world.at);
  await waitFor(() => world.calls.length === 3, 'the second retry');
  world.calls[2].reject(runError('no answer'));
  await waitFor(() => world.cards.get(pid, id).tries === 3, 'its failure');
  await sweep(5 * 3600e3, 3);
  world.at = new Date(world.at.getTime() + 6 * 3600e3);
  world.board.due(world.at);
  await waitFor(() => world.calls.length === 4, 'the third retry');
  world.calls[3].reject(runError('no answer'));
  await waitFor(() => world.cards.get(pid, id).tries === 4, 'its failure');
  assert.equal(world.cards.get(pid, id).error, 'Claude gave no answer', 'the three quick retries are spent: no "soon", the next try is a day away');
  await sweep(23 * 3600e3, 4);
  world.at = new Date(world.at.getTime() + cardsLib.EVERY_MS);
  world.board.due(world.at);
  await waitFor(() => world.calls.length === 5, 'the daily rule');
  world.calls[4].resolve(shown('Bugs', '3'));
  await waitFor(() => world.cards.get(pid, id).state === 'ready', 'built at last');
  const k = world.cards.get(pid, id);
  assert.equal(k.tries, undefined);
  assert.equal(k.transient, undefined);
});

test("a first build that failed with an answer of no card is built again a day on, and a real FAILED answer too: neither is transient", async () => {
  const pid = projectOf();
  const id = newCard(pid, 'Open bugs');
  world.board.queue(pid, id);
  await waitFor(() => world.calls.length === 1, 'the build');
  world.calls[0].resolve('Here it is: 23');
  await waitFor(() => world.cards.get(pid, id).state === 'failed', 'a malformed answer');
  assert.equal(world.cards.get(pid, id).transient, undefined);
  world.board.due(new Date(world.at.getTime() + 7 * 3600e3));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(world.calls.length, 1, 'not sooner');
  world.board.due(new Date(world.at.getTime() + cardsLib.EVERY_MS + 1000));
  await waitFor(() => world.calls.length === 2, 'a day on');
  world.calls[1].resolve('FAILED: the repository is private');
  const k = await waitFor(() => { const x = world.cards.get(pid, id); return x.state === 'failed' && x.error === 'the repository is private' && x; }, 'a FAILED answer');
  assert.equal(k.transient, undefined);
});

test("the owner's Refresh of a card that failed for a reason that passes starts its retries again", async () => {
  const { pid, id } = await failsWith(runError('no answer'));
  world.board.due(new Date(world.at.getTime() + 15 * 60_000));
  await waitFor(() => world.calls.length === 2, 'the first retry');
  world.calls[1].reject(runError('no answer'));
  await waitFor(() => world.cards.get(pid, id).tries === 2, 'its failure');
  world.board.refresh(pid, id);
  await waitFor(() => world.calls.length === 3, "the owner's build");
  world.calls[2].reject(runError('no answer'));
  await waitFor(() => world.cards.get(pid, id).state === 'failed', 'its failure');
  assert.equal(world.cards.get(pid, id).tries, 1, 'the count started again');
});

test('a card line is said in the account\'s language', async () => {
  const pid = projectOf();
  const id = newCard(pid, 'Open bugs');
  world.board = boardLib.create({
    cards: world.cards, projects: world.projects, askClaude: async () => '', deadlineMs: () => 5000, vault: () => null, appsConnected: async () => [], appsKnown: async () => {}, appName: (s) => s, language: () => 'pl', now: () => world.at,
    buildCard: () => Promise.reject(runError('no answer')), stopCard: () => false, killCard: () => false,
  });
  world.board.queue(pid, id);
  const card = await waitFor(() => { const k = world.cards.get(pid, id); return k.state === 'failed' && k; }, 'the failure');
  assert.notEqual(card.error, 'Claude gave no answer; trying again soon');
  assert.match(card.error, /Claude/);
});

test("a card that needs a login is not built again by the sweep until the project's logins change; adding one builds it at once", async () => {
  const { pid, id } = await failsWithNeedsLogin();
  world.board.due(new Date(world.at.getTime() + 3 * cardsLib.EVERY_MS));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(world.calls.length, 1, 'days on and no login added: no run');
  world.at = new Date(world.at.getTime() + 1000);
  world.projects.of(pid).patch({ logins: ['vault-1'] });
  assert.ok(world.projects.of(pid).read().loginsAt, 'the project says when its logins changed');
  world.board.loginsAdded(pid);
  await waitFor(() => world.calls.length === 2, 'the card built with the login');
  world.calls[1].resolve(shown('VMs', '4'));
  await waitFor(() => world.cards.get(pid, id).state === 'ready', 'built');
});

test("the sweep builds a card that needs a login once the project's logins changed after its last try, with no PATCH to queue it (a restart)", async () => {
  const { pid } = await failsWithNeedsLogin();
  world.at = new Date(world.at.getTime() + 1000);
  world.projects.of(pid).patch({ logins: ['vault-1'] });
  world.board.due(world.at);
  await waitFor(() => world.calls.length === 2, 'the build');
});

test('loginsAdded queues only the cards of that project that failed for a login', async () => {
  const { pid, id } = await failsWithNeedsLogin();
  const other = newCard(pid, 'Other');
  world.cards.building(pid, other);
  world.cards.built(pid, other, { error: 'FAILED: nothing' });
  world.board.loginsAdded(pid);
  await waitFor(() => world.calls.length === 2, 'the card with a login missing');
  assert.equal(world.calls[1].ask, 'Open bugs');
  assert.equal(world.cards.get(pid, id).state, 'building');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(world.calls.length, 2, "the other failed card is not built by it");
});

async function failsWithNeedsLogin() {
  const pid = projectOf();
  const id = newCard(pid, 'Open bugs');
  world.board.queue(pid, id);
  await waitFor(() => world.calls.length === 1, 'the build');
  world.calls[0].resolve('NEEDS LOGIN: pve.home.ts.net');
  await waitFor(() => world.cards.get(pid, id).state === 'failed', 'a card that needs a login');
  return { pid, id };
}

// ---------- a card waiting in the build queue says so (#1880) ----------

// Cards of two projects queued behind one build that is held: A's first card builds, the rest wait.
async function lineUp() {
  const a = projectOf();
  const b = projectOf();
  const ids = { a1: newCard(a, 'A1'), a2: newCard(a, 'A2'), b1: newCard(b, 'B1'), a3: newCard(a, 'A3') };
  world.board.queue(a, ids.a1);
  await waitFor(() => world.calls.length === 1, 'the first build');
  for (const [pid, id] of [[a, ids.a2], [b, ids.b1], [a, ids.a3]]) world.board.queue(pid, id);
  return { a, b, ids };
}
const queuedOf = (pid) => Object.fromEntries(world.board.views(pid).map((c) => [c.ask, c.queued]));

test('a card in the line is handed with its place: 0 starts next, and a build under way counts one ahead', async () => {
  const { a, b } = await lineUp();
  assert.deepEqual(queuedOf(a), { A1: undefined, A2: 1, A3: 3 }, 'A2 is first in the line behind the build, A3 third');
  assert.deepEqual(queuedOf(b), { B1: 2 });
  world.calls[0].resolve(shown('A1'));
  await waitFor(() => world.calls.length === 2, 'the next build');
  assert.deepEqual(queuedOf(a), { A1: undefined, A2: undefined, A3: 2 }, 'A2 builds now: it is in no line');
  assert.deepEqual(queuedOf(b), { B1: 1 });
});

test('with no build under way the first card of the line is 0: it starts next', () => {
  const pid = projectOf();
  const id = newCard(pid, 'Next');
  assert.equal(world.board.views(pid).find((c) => c.id === id).queued, undefined, 'not queued: no line');
  world.board.queue(pid, id); // the run starts on the next turn of the loop
  assert.equal(world.board.views(pid).find((c) => c.id === id).queued, 0);
});

test('a card of a ready or failed state that waits for a Refresh or its daily refresh is in the line too', async () => {
  const { a, ids } = await lineUp();
  world.cards.building(a, ids.a2);
  world.cards.built(a, ids.a2, { error: 'FAILED: nothing' });
  world.board.queue(a, ids.a2); // already waiting: not twice
  const failed = world.board.views(a).find((c) => c.id === ids.a2);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.queued, 1, 'a failed card waits its turn and says so');
});

test('a card that asks for more of the owner is in no line, though it was queued before a Change', async () => {
  const { a, ids } = await lineUp();
  world.cards.reask(a, ids.a2, { ask: 'A2, changed' });
  const k = world.board.views(a).find((c) => c.id === ids.a2);
  assert.equal(k.queued, undefined, 'it asks its questions first');
});

test('every project that still has a card in the line is told when the line moves, not only the one that changed', async () => {
  const { a, b } = await lineUp();
  const told = [...new Set(world.notified)];
  assert.ok(told.includes(a) && told.includes(b), 'queueing told both projects');
  world.notified.length = 0;
  world.calls[0].resolve(shown('A1'));
  await waitFor(() => world.calls.length === 2, 'the next build');
  assert.ok(world.notified.includes(b), "B1 moved up: B's board is told, though no card of B changed");
  assert.ok(world.notified.includes(a));
  world.notified.length = 0;
  world.calls[1].resolve(shown('A2'));
  await waitFor(() => world.calls.length === 3, 'B1 builds');
  world.calls[2].resolve(shown('B1'));
  await waitFor(() => world.calls.length === 4, 'A3 builds');
  world.notified.length = 0;
  world.calls[3].resolve(shown('A3'));
  await waitFor(() => !world.board.building(), 'the line to end');
  assert.equal(world.notified.includes(b), false, 'no card of B is in the line: nothing to tell it');
});

test("the owner's Refresh of a card that already waits in the line keeps its count of failures that passed", async () => {
  const { a, ids } = await lineUp();
  world.cards.building(a, ids.a2);
  world.cards.built(a, ids.a2, { error: 'x', transient: true });
  world.cards.built(a, ids.a2, { error: 'x', transient: true });
  assert.equal(world.cards.get(a, ids.a2).tries, 2);
  world.board.refresh(a, ids.a2); // A2 is in the line behind A1's build: nothing to start again
  assert.equal(world.cards.get(a, ids.a2).tries, 2, 'the count stays');
  assert.equal(world.cards.get(a, ids.a2).transient, true);
  world.board.refresh(a, ids.a1); // the card that is being built
  assert.equal(world.cards.get(a, ids.a1).state, 'building');
});
