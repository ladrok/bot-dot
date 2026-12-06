// A card's questions reach the owner in Needs you (#1885, ADR 245/252): a board card in `asking` whose next question waits
// is one asks row of the project's overview, which the apps, the Project Manager's board note and the attention signal read.
// The add/change tools wait (bounded) for the questions and say them. Answering stays the owner's alone (ADR 123).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const companyLib = require('../lib/company');
const cardsLib = require('../lib/project-cards');
const boardLib = require('../lib/project-board');
const { overview, asksOf } = require('../lib/project-overview');
const { boardNote } = require('../lib/project-board-note');
const attention = require('../lib/attention');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-card-asks-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

let n = 0;
const t0 = new Date('2026-12-01T10:00:00Z');
function world({ answer = async () => JSON.stringify({ title: 'Card', questions: [] }), settleMs } = {}) {
  const w = { at: t0 };
  w.projects = companyLib.create({ file: path.join(dir, `company-${++n}.json`), now: () => w.at });
  w.cards = cardsLib.create({ file: path.join(dir, `cards-${n}.json`), now: () => w.at });
  w.board = boardLib.create({
    cards: w.cards, projects: w.projects, askClaude: (...a) => answer(...a), buildCard: () => new Promise(() => {}), deadlineMs: () => 5000,
    now: () => w.at, ...(settleMs ? { settleMs } : {}),
  });
  w.pid = w.projects.start({ start: `project${n}.app` }).id;
  return w;
}
const waiting = (w, ask = 'Open PRs', qs = [{ q: 'Which repository?', choices: ['acme/api', 'acme/web'] }]) => {
  const k = w.cards.add(w.pid, { ask });
  w.at = new Date('2026-12-01T11:00:00Z');
  w.cards.questions(w.pid, k.id, { title: ask, questions: qs });
  return w.cards.get(w.pid, k.id);
};
const project = { id: 'p1', teams: [], todos: [] };

test('the time the questions came is kept on an asking card, and is the server\'s alone', () => {
  const w = world();
  const k = waiting(w);
  assert.equal(k.askedAt, '2026-12-01T11:00:00.000Z');
  assert.equal('askedAt' in w.cards.views(w.pid)[0], false, 'the apps get it in the overview row, not on the card');
  w.at = new Date('2026-12-01T12:00:00Z');
  w.cards.answer(w.pid, k.id, 'acme/api');
  w.cards.built(w.pid, k.id, { body: { show: 'number', value: '1' } });
  assert.equal('askedAt' in w.cards.get(w.pid, k.id), false, 'a card that is no longer asking holds no time');
  w.at = new Date('2026-12-01T13:00:00Z');
  w.cards.reask(w.pid, k.id, { ask: 'Only bugs' });
  assert.equal('askedAt' in w.cards.get(w.pid, k.id), false, 'a change asks anew');
  w.cards.questions(w.pid, k.id, { questions: [{ q: 'Which label?', choices: [] }] });
  assert.equal(w.cards.get(w.pid, k.id).askedAt, '2026-12-01T13:00:00.000Z');
});

test('a card whose next question waits is one asks row; a card with none waiting is none', () => {
  const w = world();
  const open = waiting(w, 'Open PRs of acme/api');
  const cards = w.cards.list(w.pid);
  const rows = asksOf(cards);
  assert.deepEqual(rows, [{ id: `card:${open.id}`, cardId: open.id, name: 'Open PRs of acme/api', state: 'asks', text: 'Which repository?', choices: ['acme/api', 'acme/web'], at: '2026-12-01T11:00:00.000Z' }]);
  // Answered the first of two: the next one is the row's text.
  const two = waiting(w, 'Signups', [{ q: 'Which period?', choices: ['week'] }, { q: 'Which source?', choices: [] }]);
  w.cards.answer(w.pid, two.id, 'week');
  const next = asksOf(w.cards.list(w.pid)).find((x) => x.cardId === two.id);
  assert.deepEqual([next.text, next.choices], ['Which source?', []]);
  // None to be had, every question answered, ready, building: no row.
  const none = w.cards.add(w.pid, { ask: 'No questions' });
  assert.equal(asksOf(w.cards.list(w.pid)).some((x) => x.cardId === none.id), false, 'its questions are not made yet');
  w.cards.questions(w.pid, none.id, { questions: [] });
  assert.equal(asksOf(w.cards.list(w.pid)).some((x) => x.cardId === none.id), false, 'it has none');
  w.cards.answer(w.pid, two.id, 'github');
  assert.equal(asksOf(w.cards.list(w.pid)).some((x) => x.cardId === two.id), false, 'every question answered');
});

test('the overview lists a card\'s question in blockers as an ask, after the failures and before nothing is lost', () => {
  const w = world();
  const k = waiting(w, 'Open PRs');
  const snap = overview(project, { cards: w.cards.list(w.pid), now: '2026-12-01T12:00:00Z' });
  const row = snap.blockers.find((x) => x.id === `card:${k.id}`);
  assert.deepEqual(row, { id: `card:${k.id}`, cardId: k.id, name: 'Open PRs', state: 'asks', text: 'Which repository?', choices: ['acme/api', 'acme/web'], at: '2026-12-01T11:00:00.000Z' });
  assert.equal(overview(project, { now: '2026-12-01T12:00:00Z' }).blockers.length, 0, 'no cards given, none shown');
  // A question is text, never markup (the card's own store keeps it to 120 characters).
  const odd = waiting(w, 'Odd', [{ q: '<b>Which one?</b>', choices: [] }]);
  assert.equal(overview(project, { cards: [w.cards.get(w.pid, odd.id)] }).blockers[0].text, '<b>Which one?</b>');
});

test('the Project Manager\'s board note lists the card\'s question under Needs you', () => {
  const w = world();
  const k = waiting(w, 'Open PRs');
  const snapshot = overview({ ...project, board: ['needs', 'work'], objectives: [], phase: 'running', events: [] }, { cards: w.cards.list(w.pid), now: '2026-12-01T12:00:00Z' });
  const note = boardNote({ ...project, board: ['needs', 'work'], objectives: [], phase: 'running', events: [] }, { snapshot, cards: w.cards.list(w.pid), now: '2026-12-01T12:00:00Z' });
  assert.match(note, new RegExp(`- Open PRs \\(asks, 1 h ago\\): Which repository\\?`));
  assert.ok(k.id);
});

test('a card question waiting 12 hours is the attention signal of a card in Needs you, with no new kind', () => {
  const w = world();
  const k = waiting(w, 'Open PRs');
  const asks = asksOf(w.cards.list(w.pid)).map((a) => ({ id: a.id, at: a.at, text: `${a.name}: ${a.text}` }));
  const soon = attention.signals({ asks, now: new Date('2026-12-01T20:00:00Z') });
  assert.deepEqual(soon, [], 'not yet 12 hours');
  const late = attention.signals({ asks, now: new Date('2026-12-02T12:00:00Z') });
  assert.deepEqual(late.map((s) => [s.key, s.kind, s.weight]), [[`card:card:${k.id}`, 'card', 2]]);
  assert.match(late[0].text, /Open PRs: Which repository\?/);
});

test('a card\'s questions are waited for, bounded: settled returns the card once they are asked, or when the wait ends', async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const w = world({ answer: async () => { await slow; return JSON.stringify({ title: 'Open PRs', questions: [{ q: 'Which repository?', choices: ['acme/api'] }] }); }, settleMs: 40 });
  const k = w.board.add(w.pid, 'Open PRs', true, { by: 'chief' });
  const early = await w.board.settled(w.pid, k.id);
  assert.equal(early.questions, undefined, 'past the bound the card simply waits, as before');
  assert.equal(early.state, 'asking');
  release();
  const done = await w.board.settled(w.pid, k.id, 2000);
  assert.deepEqual(done.questions, [{ q: 'Which repository?', choices: ['acme/api'] }]);
  const again = await w.board.settled(w.pid, k.id, 5);
  assert.equal(again.id, k.id, 'a card with nothing pending is returned as it is, at once');
});

test('a change is waited for too, and the card that went meanwhile is null', async () => {
  const w = world({ answer: async () => JSON.stringify({ questions: [{ q: 'Which label?', choices: ['bug'] }] }) });
  const k = waiting(w, 'Open PRs');
  w.cards.answer(w.pid, k.id, 'acme/api');
  const changed = w.board.change(w.pid, k.id, 'only bugs', { by: 'chief' });
  const got = await w.board.settled(w.pid, changed.id, 2000);
  assert.deepEqual(got.questions, [{ q: 'Which label?', choices: ['bug'] }]);
  w.board.remove(w.pid, k.id);
  assert.equal(await w.board.settled(w.pid, k.id, 5), null);
});

test('what a bot or the Chief is told says built at once, or the questions with their choices and the card\'s id', () => {
  const w = world();
  assert.match(cardsLib.askedNote(null), /^$/);
  const fresh = w.cards.add(w.pid, { ask: 'Open PRs' });
  assert.match(cardsLib.askedNote(fresh), /not ready yet.*wait on the board for the owner/);
  w.cards.questions(w.pid, fresh.id, { questions: [] });
  assert.match(cardsLib.askedNote(w.cards.get(w.pid, fresh.id)), /no question: the Chief builds it at once/);
  const k = waiting(w, 'Signups', [{ q: 'Which period?', choices: ['week', 'month'] }, { q: 'Which source?', choices: [] }]);
  const note = cardsLib.askedNote(k);
  assert.match(note, new RegExp(`by its id ${k.id}`));
  assert.match(note, /"Which period\?" \(week \/ month\)/);
  assert.match(note, /"Which source\?"/);
  assert.match(note, /Ask the owner/);
  assert.match(note, /only the owner answers/i);
});

// The add/change tools wait for the questions up to SETTLE_MS; their own HTTP call must outlast that, or it is aborted
// though the card was made (and a retry is refused as a duplicate).
test('a tool\'s call to botdot outlasts the wait for the card\'s questions: the same constants on both sides', () => {
  const wait = require('../lib/card-wait');
  assert.ok(wait.SETTLE_MS > wait.ASK_MS, 'the server waits for the questions call to end');
  assert.ok(wait.CALL_MS > wait.SETTLE_MS, 'the tool call is not aborted before the wait ends');
  const board = fs.readFileSync(path.join(__dirname, '..', 'lib', 'project-board.js'), 'utf8');
  assert.match(board, /settleMs = SETTLE_MS/, 'the board waits by the shared constant');
  assert.match(board, /ms: ASK_MS/, 'and the questions call is limited by it');
  const self = fs.readFileSync(path.join(__dirname, '..', 'lib', 'self-mcp.js'), 'utf8');
  for (const action of ['add', 'change']) assert.match(self, new RegExp(`call\\('/cards', \\{ action: '${action}', \\.\\.\\.body \\}, CARD_CALL_MS\\)`), `a bot's ${action} uses the long timeout`);
  // The Chief's tools call botdot with no timeout of their own (api() has within(signal) alone).
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'lib', 'mcp-server.js'), 'utf8'), /within\(signal\)/);
});
