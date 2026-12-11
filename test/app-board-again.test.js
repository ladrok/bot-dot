// A failed app build can be tried again (#2249): the owner's Try again builds it anew with the same ask and answers, a failure
// that passes (too long, no answer, network, busy) is built again once by itself before the owner hears of it, and a build that
// a restart stopped goes back in the line. lib/app-board.js made with fakes; the HTTP and the chat are test/app-builds-chat.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const apps = require('../lib/app-builds');
const appBoard = require('../lib/app-board');

const timeout = () => Object.assign(new Error('timed out'), { timeout: true });

function made(t, { runs = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-board-')), resumeMs = 0 } = {}) {
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const builds = apps.create({ dataDir: dir, emit() {} });
  const said = [];
  const ran = [];
  const board = appBoard.create({
    builds, dataDir: dir, resumeMs,
    askClaude: async () => '{"title":"Timer","questions":[]}',
    // Each run takes the next outcome: a function that throws, or the words it ends with.
    runApp: async (run) => { ran.push(run.build); const next = runs.shift(); if (typeof next === 'function') return next(run); return next ?? 'FAILED: nothing to run'; },
    pages: {}, board: {}, findPage: () => null, kit: { files: () => [] }, appData: { get: () => null },
    say: (chatId, text, extra) => said.push({ chatId, text, extra }),
  });
  return { builds, board, said, ran, dir };
}
const settled = (fn, what) => new Promise((resolve, reject) => {
  const started = Date.now();
  const tick = () => { const v = fn(); if (v) return resolve(v); if (Date.now() - started > 3000) return reject(new Error(`waited for ${what}`)); setTimeout(tick, 5); };
  tick();
});

test('a failure that passes is built again once by itself, and only the second failure is said', async (t) => {
  const { builds, board, said, ran } = made(t, { runs: [() => { throw timeout(); }, () => { throw timeout(); }] });
  const { build } = await board.begin({ ask: 'A timer', chatId: 'c1' });
  const failed = await settled(() => builds.get(build.id)?.state === 'failed' && builds.get(build.id), 'the build to fail');
  assert.equal(ran.length, 2, 'built twice: once, and once again by itself');
  assert.equal(failed.error, 'Took too long');
  assert.equal(said.length, 1, 'the owner hears of it once');
  assert.deepEqual(said[0].extra, { app: null, retry: build.id }, 'the message offers Try again');
});

test('a failure that does not pass, and the model\'s own FAILED, are said at once', async (t) => {
  const limit = Object.assign(new Error("Claude AI usage limit reached|1700000000"), {});
  const { builds, board, ran } = made(t, { runs: [() => { throw limit; }] });
  const { build } = await board.begin({ ask: 'A timer', chatId: null });
  await settled(() => builds.get(build.id)?.state === 'failed', 'the build to fail');
  assert.equal(ran.length, 1);
  const other = made(t, { runs: ['FAILED: it needs a camera'] });
  const second = await other.board.begin({ ask: 'A scanner', chatId: null });
  const f = await settled(() => other.builds.get(second.build.id)?.state === 'failed' && other.builds.get(second.build.id), 'the build to fail');
  assert.equal(f.error, 'it needs a camera');
  assert.equal(other.ran.length, 1);
});

test("the owner's Try again builds it anew with the same ask and answers, and its automatic try is there again", async (t) => {
  const { builds, board, said, ran } = made(t, { runs: ['FAILED: no', () => { throw timeout(); }, () => { throw timeout(); }] });
  const b = builds.add({ ask: 'A to-do list', chatId: 'c1' });
  builds.questions(b.id, { title: 'To-do', questions: [{ q: 'One list?', choices: ['Yes', 'No'] }] });
  board.answered(b.id, [{ q: 'One list?', a: 'Yes' }]);
  await settled(() => builds.get(b.id)?.state === 'failed', 'the first build to fail');
  assert.throws(() => board.again('nope'), (e) => e.status === 404);
  const now = board.again(b.id);
  assert.equal(now.state, 'building');
  assert.equal(now.error, undefined);
  assert.throws(() => board.again(b.id), (e) => e.status === 409, 'only a failed one');
  const end = await settled(() => builds.get(b.id)?.state === 'failed' && ran.length === 3 && builds.get(b.id), 'the second try to fail');
  assert.deepEqual(ran.map((x) => [x.ask, x.answers]), Array(3).fill(['A to-do list', [{ q: 'One list?', a: 'Yes' }]]));
  assert.equal(end.error, 'Took too long');
  assert.equal(said.length, 2);
});

test('a build that a restart stopped goes back in the line and is built, not failed', async (t) => {
  const first = made(t);
  const b = first.builds.add({ ask: 'A counter', chatId: null });
  first.builds.questions(b.id, { title: 'Counter', questions: [] }); // building, with no run behind it: botdot stops here
  const again = made(t, { dir: first.dir, runs: [() => { throw timeout(); }, 'FAILED: no'] });
  assert.equal(again.builds.get(b.id).state, 'building');
  again.board.resume();
  await settled(() => again.ran.length === 2, 'the build to run after the restart, and once more by itself');
  assert.equal(again.builds.get(b.id).state, 'failed', 'a restart counts as no try of its own');
});

// A run that its own clock ended (ADR 360, lib/chief.js buildApp): silent too long (`endedBy: idle`) or too long in all
// (`limit`) is a failure that passes too. Its kind is `too-long`, not `limit`, which is a usage limit's and is said at once.
const ended = (endedBy) => () => { throw Object.assign(new Error(`ended: ${endedBy}`), { timeout: true, endedBy, elapsedMs: 301_000, model: 'deepseek-v4.1-flash', stderr: 'still thinking' }); };

test('a build that stopped making progress, or took too long in all, is built again once, then failed with its own line', async (t) => {
  for (const [endedBy, kind, line] of [['idle', 'idle', 'It stopped making progress'], ['limit', 'too-long', 'Took too long']]) {
    const { builds, board, said, ran, dir } = made(t, { runs: [ended(endedBy), ended(endedBy)] });
    const errors = [];
    t.mock.method(console, 'error', (m) => errors.push(String(m)));
    const { build } = await board.begin({ ask: 'A timer', chatId: 'c1' });
    const failed = await settled(() => builds.get(build.id)?.state === 'failed' && builds.get(build.id), 'the build to fail');
    t.mock.restoreAll();
    assert.equal(ran.length, 2, `${endedBy}: built twice`);
    assert.deepEqual([failed.error, failed.kind, failed.tries, failed.elapsedMs, failed.model], [line, kind, 1, 301_000, 'deepseek-v4.1-flash']);
    assert.equal(said.length, 1, 'said once, after the second try');
    assert.deepEqual(said[0].extra, { app: null, retry: build.id });
    assert.equal(errors.filter((e) => e.includes(`: ${kind}: `)).length, 2, 'each try is in botdot\'s log');
    assert.match(errors[0], /\(trying again\)$/);
    // Both tries are in the build's one log, each with its first and last line.
    const log = fs.readFileSync(path.join(dir, 'app-build-logs', `${build.id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(log.filter((l) => l.build).length, 2);
    assert.deepEqual(log.filter((l) => l.end).map((l) => [l.end, l.kind, !!l.again]), [['failed', kind, true], ['failed', kind, false]]);
  }
});

test("a usage limit is said at once, though failureOf calls it `limit` and the run's clock calls the total `limit`", async (t) => {
  const usage = () => { throw new Error('Claude AI usage limit reached|1700000000'); };
  const { builds, board, ran } = made(t, { runs: [usage] });
  const { build } = await board.begin({ ask: 'A timer', chatId: null });
  const failed = await settled(() => builds.get(build.id)?.state === 'failed' && builds.get(build.id), 'the build to fail');
  assert.equal(ran.length, 1);
  assert.equal(failed.kind, 'limit');
});

test("the owner's Try again forgets the last failure: its line, how long it ran and what it did now", async (t) => {
  const { builds, board } = made(t, { runs: ['FAILED: no', new Promise(() => {})] });
  const { build } = await board.begin({ ask: 'A timer', chatId: null });
  const failed = await settled(() => builds.get(build.id)?.state === 'failed' && builds.get(build.id), 'the build to fail');
  assert.equal(failed.kind, 'failed');
  board.again(build.id);
  const now = builds.get(build.id);
  for (const k of ['error', 'elapsedMs', 'model', 'kind', 'detail', 'steps']) assert.equal(now[k], undefined, k);
});
