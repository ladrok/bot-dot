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
