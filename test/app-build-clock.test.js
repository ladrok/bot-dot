// An app's build has its own clock, not a look's (#2248, ADR 360): it is ended when it is silent for BUILD_IDLE_MS (no
// line from Claude Code, a thinking event included), and at BUILD_LIMIT_MS from its start however it works. A look keeps
// LOOK_TIMEOUT_MS. The stand-in Claude (fixtures/fake-claude.js) holds a run, and says it is thinking when a test has it do so.
// The time of the three passes when a test says so (fixtures/timers-by-hand.js): a silence of under a second ended a build on
// a busy machine before its stand-in had started (#2601).
const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-build-clock-'));
const data = path.join(dir, 'data');
const out = path.join(dir, 'fake');
for (const d of [data, out, path.join(dir, 'home'), path.join(data, 'chief')]) fs.mkdirSync(d, { recursive: true });
Object.assign(process.env, {
  BOT_DOT_DATA: data, BOT_DOT_VAULT_KEY_FILE: path.join(dir, 'vault.key'), BOT_DOT_SEPARATE_USERS: '0', BOT_DOT_MCP: 'stdio',
  CLAUDE_BIN: path.join(__dirname, 'fixtures', 'fake-claude.js'), FAKE_OUT: out, HOME: path.join(dir, 'home'),
  // A look's limit is 10 minutes here, a build's silence 5 and its whole 30.
  BOT_DOT_LOOK_TIMEOUT_MS: '600000', BOT_DOT_BUILD_IDLE_MS: '300000', BOT_DOT_BUILD_LIMIT_MS: '1800000', BOT_DOT_KILL_AFTER_MS: '300',
});

const { test, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const MIN = 60_000;
const timers = require('./fixtures/timers-by-hand').takeOver([10 * MIN, 5 * MIN, 30 * MIN]);
const { waitFor } = require('./helpers');
// Claude Code as the last run started it: its process, and the lines it has written so far.
let claude = null;
const { spawn } = childProcess;
childProcess.spawn = (...args) => {
  const child = spawn(...args);
  const mine = { child, lines: 0 };
  child.stdout?.on('data', (c) => { mine.lines += String(c).split('\n').length - 1; });
  claude = mine;
  return child;
};
// A clock that is over asks the process to end at once, as the time passes.
const asked = () => claude.child.killed;
const chief = require('../lib/chief');

after(() => fs.rmSync(dir, { recursive: true, force: true }));
afterEach(() => { for (const f of fs.readdirSync(out)) fs.rmSync(path.join(out, f), { force: true }); });

const hold = () => fs.writeFileSync(path.join(out, 'hold'), '');
const recordOf = () => fs.readdirSync(out).find((f) => /^run-.*\.json$/.test(f));
// A held run, going: `ended` is what it was rejected with, null until then, and thinks() has it say once more that it thinks.
async function going(run) {
  const it = { ended: null };
  run.then(() => { it.ended = new Error('it succeeded'); }, (e) => { it.ended = e; });
  await waitFor(() => recordOf() || it.ended, { what: 'the stand-in to start' });
  assert.equal(it.ended, null);
  const said = [];
  it.thinks = () => {
    said.push({ type: 'system', subtype: 'thinking_tokens', estimated_tokens: said.length + 1 });
    fs.writeFileSync(path.join(out, recordOf().replace(/^run-/, 'events-')), JSON.stringify(said));
    return said.length;
  };
  it.end = () => waitFor(() => it.ended, { what: 'the run to end' });
  return it;
}
// The same for a build, whose lines reach `events`: heard() says it thinks and waits until that has arrived.
async function build() {
  const events = [];
  const it = await going(chief.buildApp({ build: { id: 'b1', ask: 'a to-do list', answers: [] }, key: 'k1', onEvent: (ev) => events.push(ev) }));
  it.heard = async () => {
    const n = it.thinks();
    await waitFor(() => events.some((e) => e.subtype === 'thinking_tokens' && e.estimated_tokens === n), { what: 'its events to reach the caller' });
  };
  await it.heard();
  return it;
}

test('a build that keeps saying it thinks goes on past a look\'s limit, and ends when it falls silent', async () => {
  hold();
  const before = Date.now();
  const run = await build();
  const working = Date.now();
  for (let i = 0; i < 3; i++) { timers.pass(4 * MIN); await run.heard(); } // 12 minutes: past the look's 10 and the build's 5 of silence
  assert.equal(asked(), false, 'a build that works is not ended');
  assert.equal(chief.appRunning(), true);
  timers.pass(5 * MIN - 1);
  assert.equal(asked(), false, 'not before it was silent that long');
  const silent = Date.now();
  timers.pass(1);
  const e = await run.end();
  assert.equal(e.endedBy, 'idle');
  assert.equal(e.timeout, true);
  assert.ok(e.elapsedMs >= silent - working && e.elapsedMs <= Date.now() - before, `it says how long it ran (${e.elapsedMs} ms)`);
  assert.equal(typeof e.model, 'string');
  assert.equal(chief.appRunning(), false);
});

test('a silent build is ended after its silence, not at a look\'s limit', async () => {
  hold();
  const run = await build();
  timers.pass(5 * MIN); // half a look's limit
  assert.equal((await run.end()).endedBy, 'idle');
});

test('a build that works on for ever is ended at its limit', async () => {
  hold();
  const run = await build();
  for (let i = 0; i < 7; i++) { timers.pass(4 * MIN); await run.heard(); }
  timers.pass(2 * MIN - 1);
  assert.equal(asked(), false, 'not before its 30 minutes');
  timers.pass(1);
  assert.equal((await run.end()).endedBy, 'limit');
});

test('a build runs with partial messages, so the Building card sees a call as it is written', async () => {
  fs.writeFileSync(path.join(out, 'result.txt'), 'Done.');
  await chief.buildApp({ build: { id: 'b1', ask: 'a to-do list', answers: [] }, key: 'k1' });
  assert.ok(JSON.parse(fs.readFileSync(path.join(out, recordOf()), 'utf8')).args.includes('--include-partial-messages'));
});

test("a card's run keeps a look's limit", async () => {
  hold();
  fs.writeFileSync(path.join(out, 'beat'), ''); // it says that it thinks all the while
  const run = await going(chief.buildCard({ card: { ask: 'A card', answers: [] }, project: 'Fernhill' }));
  timers.pass(10 * MIN - 1);
  assert.equal(asked(), false, 'not before the limit');
  const { lines } = claude;
  await waitFor(() => claude.lines > lines, { what: 'it to say once more that it thinks' });
  timers.pass(1);
  const e = await run.end();
  assert.equal(e.timeout, true);
  assert.equal(e.endedBy, undefined);
});
