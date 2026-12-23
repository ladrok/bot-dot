// The card build queue never gets stuck (#1869, ADR 123): a build that hangs is given up on, a Change or a Remove made
// during a build ends that run and loses neither the questions nor the card, a card that waited in line when botdot
// restarted is built, and a refresh never renames the card. The build itself is a stand-in (chief.buildCard) that the
// tests answer by hand, so the queue, the Change paths and the restart are tested without a Claude run.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-card-queue-'));
const data = path.join(dir, 'data');
for (const d of [data, path.join(dir, 'home'), path.join(data, 'chief')]) fs.mkdirSync(d, { recursive: true });
Object.assign(process.env, {
  BOT_DOT_DATA: data, BOT_DOT_VAULT_KEY_FILE: path.join(dir, 'vault.key'), BOT_DOT_SEPARATE_USERS: '0', BOT_DOT_MCP: 'stdio',
  CLAUDE_BIN: path.join(__dirname, 'fixtures', 'fake-claude.js'), HOME: path.join(dir, 'home'),
  BOT_DOT_LOOK_TIMEOUT_MS: '300000', BOT_DOT_KILL_AFTER_MS: '5000',
});

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
// A build's deadline: a look's 5 minutes and three times the 5 s of a kill. It passes when a test says so: one of half a second
// gave up on a build of a test that was itself slow (#2604).
const DEADLINE = 315_000;
const timers = require('./fixtures/timers-by-hand').takeOver([DEADLINE]);
const chief = require('../lib/chief');
const dresser = require('../lib/dresser');
const co = require('../lib/routes/company');

after(() => fs.rmSync(dir, { recursive: true, force: true }));

// The stand-in build: each call waits for the test to answer it, as the run would. `stopped`/`killed` count the ends
// asked for; stopCard ends the pending build of the card at once as the real child's close would (a killed run fails).
let calls = [];
let stopped = 0;
let killed = 0;
let stopEnds = true;
// A build of the test before that starts only now ends at once: else it holds the one slot until its deadline, which here
// passes only when a test says so (#2604).
chief.buildCard = ({ card, files, project: name }) => new Promise((resolve, reject) => {
  const mine = co.store.list().find((c) => c.id === pid);
  if (name !== (mine.name || mine.start)) return reject(new Error('over'));
  const call = { ask: card.ask, answers: card.answers, how: card.how, files, resolve, reject, settled: false };
  calls.push(call);
  for (const k of ['resolve', 'reject']) { const f = call[k]; call[k] = (v) => { call.settled = true; f(v); }; }
});
chief.stopCard = () => { stopped++; const call = calls.find((x) => !x.settled); if (call && stopEnds) call.reject(new Error('a card failed: killed')); return !!call; };
chief.killCard = () => { killed++; const call = calls.find((x) => !x.settled); if (call) call.reject(new Error('a card failed: killed')); return !!call; };
// The Chief's questions call: what the next ask is given.
let questions = { title: 'Card', questions: [] };
dresser.askClaude = async () => JSON.stringify(questions);

const waitFor = async (fn, what, timeout = 5000) => {
  const until = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};
const shown = (title, value = '1') => `\`\`\`card\n{"title":"${title}","show":"number","value":"${value}","how":"Read it."}\n\`\`\``;
let project = 0;
let pid;
beforeEach(async () => {
  // The board is shared by every test: the project of the test before is put away, or its cards that failed (a first build
  // that failed is read again, and a failure that passes sooner, #1880) are built by this test's sweep.
  if (pid) co.store.of(pid).patch({ archived: true });
  pid = co.store.start({ start: `project${++project}.app` }).id;
  // Nothing of the test before is left going: a build that has begun ends here, one that has not in the stand-in.
  for (const call of calls) if (!call.settled) call.reject(new Error('over'));
  await new Promise((r) => setTimeout(r, 30));
  calls = []; stopped = 0; killed = 0; stopEnds = true;
  questions = { title: 'Card', questions: [] };
});
const card = (cid) => co.board.cards.get(pid, cid);
// A card as the owner's New card makes it, its questions asked: none, or the ones given.
function newCard(ask, qs = []) {
  const k = co.board.cards.add(pid, { ask });
  co.board.cards.questions(pid, k.id, { title: ask, questions: qs.map((q) => ({ q, choices: [] })) });
  return k.id;
}
const pending = () => calls.filter((c) => !c.settled);

test('a build that never ends is given up on at its deadline: the card fails, the run is killed, the next card is built', async () => {
  const hung = newCard('A card that hangs');
  const next = newCard('The next card');
  co.board.queue(pid, hung);
  co.board.queue(pid, next);
  await waitFor(() => calls.length === 1, 'the first build');
  stopEnds = false; // the stand-in never answers: it ignores everything but the kill below
  timers.pass(DEADLINE - 1);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(card(hung).state, 'building', 'not before its deadline');
  assert.equal(killed, 0);
  timers.pass(1);
  await waitFor(() => card(hung).state === 'failed', 'the hung card to fail');
  assert.equal(killed, 1, 'its run was killed');
  assert.match(card(hung).error, /too long/);
  await waitFor(() => calls.length === 2, 'the next card to be built');
  assert.equal(calls[1].ask, 'The next card');
  calls[1].resolve(shown('Next'));
  await waitFor(() => card(next).state === 'ready', 'the next card built');
});

test('a Change made during the card\'s own build, with no question, builds the card from the new ask once the old run ends', async () => {
  const id = newCard('Open bugs');
  co.board.queue(pid, id);
  await waitFor(() => calls.length === 1, 'the build');
  stopEnds = false; // the old run is still ending when the questions are in
  co.board.change(pid, id, 'Open bugs of acme/api');
  assert.equal(stopped, 1, 'the run of the old card is ended at the Change');
  await waitFor(() => card(id).questions, 'the change\'s questions (none)');
  calls[0].resolve(shown('Old')); // the old run's answer comes late: dropped
  await waitFor(() => calls.length === 2, 'the build of the change');
  assert.equal(calls[1].ask, 'Open bugs of acme/api');
  assert.notEqual(card(id).state, 'ready', 'the old answer was not kept');
  calls[1].resolve(shown('New', '2'));
  const built = await waitFor(() => card(id).state === 'ready' && card(id), 'the changed card built');
  assert.equal(built.body.value, '2');
});

test('the same with one question, answered while the old run ends', async () => {
  const id = newCard('Open bugs');
  co.board.queue(pid, id);
  await waitFor(() => calls.length === 1, 'the build');
  stopEnds = false;
  questions = { title: 'Bugs', questions: [{ q: 'Which repository?' }] };
  co.board.change(pid, id, 'Open bugs of acme');
  await waitFor(() => card(id).questions?.length === 1, 'the question');
  assert.equal(card(id).state, 'asking');
  co.board.cards.answer(pid, id, 'acme/api');
  co.board.queue(pid, id); // the answer route queues a card whose questions are answered: its own run is still at work
  calls[0].reject(new Error('a card failed: killed'));
  await waitFor(() => calls.length === 2, 'the build of the answered card');
  assert.deepEqual(calls[1].answers, [{ q: 'Which repository?', a: 'acme/api' }]);
  calls[1].resolve(shown('Bugs', '3'));
  await waitFor(() => card(id).state === 'ready', 'the card built');
});

test('a Change made while the card waits behind another build is not built without its questions; Close puts the old card back', async () => {
  const first = newCard('First');
  const second = newCard('Second');
  co.board.queue(pid, first);
  co.board.queue(pid, second);
  await waitFor(() => calls.length === 1, 'the first build');
  // Make the second card a built one, as a daily refresh would queue it.
  co.board.cards.building(pid, second);
  co.board.cards.built(pid, second, { title: 'Second', body: { show: 'number', value: '5' }, how: 'Read it.' });
  questions = { title: 'Second', questions: [{ q: 'Which?' }] };
  co.board.change(pid, second, 'Second, changed');
  await waitFor(() => card(second).questions?.length === 1, 'the question');
  calls[0].resolve(shown('First'));
  await waitFor(() => card(first).state === 'ready', 'the first card built');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(calls.length, 1, 'the second card is not built without its answer');
  assert.equal(card(second).state, 'asking');
  assert.ok(card(second).was, 'what it was stays for Close');
  // Its answer builds it.
  co.board.cards.answer(pid, second, 'This');
  co.board.queue(pid, second);
  await waitFor(() => calls.length === 2, 'the build once answered');
  assert.deepEqual(calls[1].answers, [{ q: 'Which?', a: 'This' }]);
  calls[1].resolve(shown('Second', '6'));
  await waitFor(() => card(second).state === 'ready' && card(second).body.value === '6', 'the changed card built');
  // Close, with the card changed again behind a build.
  const third = newCard('Third');
  co.board.queue(pid, third);
  await waitFor(() => calls.length === 3, 'the third build');
  co.board.cards.building(pid, second);
  co.board.cards.built(pid, second, { title: 'Second', body: { show: 'number', value: '7' }, how: 'Read it.' });
  co.board.queue(pid, second);
  questions = { title: 'Second', questions: [{ q: 'Which?' }] };
  co.board.change(pid, second, 'Second, changed again');
  await waitFor(() => card(second).questions?.length === 1, 'the question');
  const closed = co.board.close(pid, second);
  assert.equal(closed.state, 'ready');
  assert.equal(closed.ask, 'Second, changed');
  assert.equal(closed.body.value, '7');
  assert.equal(closed.was, undefined);
  calls[2].resolve(shown('Third'));
  await waitFor(() => card(third).state === 'ready', 'the third card built');
});

test('Remove during a build ends the run at once and the next card starts', async () => {
  const going = newCard('Going');
  const next = newCard('Next');
  co.board.queue(pid, going);
  co.board.queue(pid, next);
  await waitFor(() => calls.length === 1, 'the build');
  co.board.remove(pid, going);
  assert.equal(stopped, 1, 'its run was ended');
  assert.equal(card(going), null);
  await waitFor(() => calls.length === 2, 'the next card to be built');
  assert.equal(calls[1].ask, 'Next');
  calls[1].resolve(shown('Next'));
  await waitFor(() => card(next).state === 'ready', 'the next card built');
});

test('a card removed while it waits is passed over; a project taken off the board ends its card\'s run', async () => {
  const going = newCard('Going');
  const gone = newCard('Gone');
  const after = newCard('After');
  co.board.queue(pid, going);
  co.board.queue(pid, gone);
  co.board.queue(pid, after);
  await waitFor(() => calls.length === 1, 'the build');
  co.board.remove(pid, gone);
  stopEnds = false;
  co.board.cards.drop(pid); // the project is deleted: its cards go with it
  co.board.endBuild(pid);
  assert.equal(stopped, 1);
  calls[0].reject(new Error('a card failed: killed'));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(calls.length, 1, 'neither the removed card nor a card of a deleted project is built');
  assert.equal(card(gone), null);
  void after;
});

test('Close after a Change made during a build never leaves the card building with no run, and it is built again', async () => {
  const id = newCard('Open bugs');
  co.board.queue(pid, id);
  await waitFor(() => calls.length === 1, 'the build');
  calls[0].resolve(shown('Open bugs'));
  await waitFor(() => card(id).state === 'ready', 'the first build');
  co.board.queue(pid, id); // a Refresh
  await waitFor(() => calls.length === 2, 'the refresh');
  assert.equal(card(id).state, 'building');
  questions = { title: 'Bugs', questions: [{ q: 'Which?' }] };
  co.board.change(pid, id, 'Open bugs, changed');
  await waitFor(() => card(id).questions?.length === 1, 'the question');
  assert.equal(card(id).was.state, 'building');
  const closed = co.board.close(pid, id);
  assert.equal(closed.state, 'ready', 'as it showed before, not building');
  await waitFor(() => calls.length === 3, 'the card built again');
  assert.equal(calls[2].ask, 'Open bugs');
  calls[2].resolve(shown('Open bugs', '4'));
  await waitFor(() => card(id).state === 'ready' && card(id).body.value === '4', 'built again');
});

test('a card still building is not queued again by a refresh or the sweep', async () => {
  const id = newCard('Busy');
  co.board.queue(pid, id);
  await waitFor(() => calls.length === 1, 'the build');
  co.board.queue(pid, id);
  co.board.due(new Date(Date.now() + 60 * 60 * 1000));
  calls[0].resolve(shown('Busy'));
  await waitFor(() => card(id).state === 'ready', 'built');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(calls.length, 1, 'one build');
});

test('after a restart a card left building, a card answered and a starter card are built; one still asking is not', async () => {
  const building = newCard('Was building');
  co.board.cards.building(pid, building);
  const answered = newCard('Answered', ['Which?']);
  co.board.cards.answer(pid, answered, 'This');
  const starter = newCard('Starter card'); // questions [], never queued: botdot ended first
  const open = newCard('Open question', ['Which?']);
  co.board.resume();
  const asks = [];
  for (let i = 1; i <= 3; i++) {
    await waitFor(() => calls.length === i, `build ${i}`);
    asks.push(calls[i - 1].ask);
    calls[i - 1].resolve(shown(`Card ${i}`));
    await waitFor(() => calls[i - 1].settled && !pending().length, 'it to end');
  }
  assert.deepEqual(asks.sort(), ['Answered', 'Starter card', 'Was building']);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(calls.length, 3);
  for (const id of [building, answered, starter]) await waitFor(() => card(id).state === 'ready', 'ready');
  assert.equal(card(open).state, 'asking');
});

test('the sweep asks again only the cards of projects that run: an archived project\'s card waits for it', async () => {
  const k = co.board.cards.add(pid, { ask: 'Never asked' }); // botdot restarted before its questions
  co.store.of(pid).patch({ archived: true });
  let asked = 0;
  const was = dresser.askClaude;
  dresser.askClaude = async (...a) => { asked++; return was(...a); };
  try {
    co.board.due();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(asked, 0);
    co.store.of(pid).patch({ archived: false });
    co.board.due();
    await waitFor(() => card(k.id).questions, 'its questions');
    assert.equal(asked, 1);
  } finally { dresser.askClaude = was; }
});

test("a card that reads the web is built with no key of the project's folder and logins; one that reads the project, with one (#1874)", async () => {
  const web = newCard('Bitcoin price');
  co.board.queue(pid, web);
  await waitFor(() => calls.length === 1, 'the web card built');
  assert.equal(calls[0].files, null);
  calls[0].resolve(shown('BTC'));
  questions = { title: 'Drafts', questions: [], reads: 'own' };
  const own = co.board.add(pid, 'Pages drafted this week', true, { by: 'owner' }).id;
  await waitFor(() => calls.length === 2, 'the project card built');
  assert.match(calls[1].files, /^[0-9a-f]{48}$/);
  assert.equal(card(own).reads, 'own');
  calls[1].resolve(shown('Drafts'));
});
