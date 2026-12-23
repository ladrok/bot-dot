// A card's run that ignores the end it is asked for is killed, as a chat's run is (#1869, ADR 123): runLook stops a
// look, a page's run or a card's run with SIGTERM at LOOK_TIMEOUT_MS and with SIGKILL KILL_AFTER_MS later, so a Claude
// Code or a tool server that ignores SIGTERM no longer holds the one slot of card runs for good. The stand-in Claude
// (fixtures/fake-claude.js) holds a run and, with `ignore-term`, does not end when asked.
// The time of both limits passes when a test says so (fixtures/timers-by-hand.js): a limit of 1.5 s ended a run on a busy
// machine before its stand-in had started (#2604).
const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-card-killed-'));
const data = path.join(dir, 'data');
const out = path.join(dir, 'fake');
for (const d of [data, out, path.join(dir, 'home'), path.join(data, 'chief')]) fs.mkdirSync(d, { recursive: true });
const MIN = 60_000;
const LOOK = 10 * MIN;
const KILL_AFTER = MIN;
Object.assign(process.env, {
  BOT_DOT_DATA: data, BOT_DOT_VAULT_KEY_FILE: path.join(dir, 'vault.key'), BOT_DOT_SEPARATE_USERS: '0', BOT_DOT_MCP: 'stdio',
  CLAUDE_BIN: path.join(__dirname, 'fixtures', 'fake-claude.js'), FAKE_OUT: out, HOME: path.join(dir, 'home'),
  BOT_DOT_LOOK_TIMEOUT_MS: String(LOOK), BOT_DOT_KILL_AFTER_MS: String(KILL_AFTER),
});

const { test, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const timers = require('./fixtures/timers-by-hand').takeOver([LOOK, KILL_AFTER]);
const { waitFor } = require('./helpers');
// Claude Code as each run started it, the last one last: its process, what it wrote and the signals botdot sent it.
const claudes = [];
const { spawn } = childProcess;
childProcess.spawn = (...args) => {
  const child = spawn(...args);
  const it = { child, stdout: '', stderr: '', signals: [] };
  child.stdout?.on('data', (c) => { it.stdout += c; });
  child.stderr?.on('data', (c) => { it.stderr += c; });
  const kill = child.kill.bind(child);
  child.kill = (signal) => { it.signals.push(signal); return kill(signal); };
  claudes.push(it);
  return child;
};
const chief = require('../lib/chief');

after(() => fs.rmSync(dir, { recursive: true, force: true }));
// Whatever a test left, also one that failed: no held run, and no file that makes the next test's runs hang.
afterEach(async () => {
  for (const f of fs.readdirSync(out)) fs.rmSync(path.join(out, f), { force: true });
  const left = claudes.splice(0).map((c) => c.child).filter((c) => c.exitCode === null && c.signalCode === null);
  await Promise.all(left.map((c) => { const gone = new Promise((r) => c.once('close', r)); c.kill('SIGKILL'); return gone; }));
});

const put = (...names) => { for (const name of names) fs.writeFileSync(path.join(out, name), ''); };
const records = () => fs.readdirSync(out).filter((f) => /^run-.*\.json$/.test(f)).length;
const build = (ask) => chief.buildCard({ card: { ask, answers: [] }, project: 'Fernhill' });
// A held card's run, once its stand-in is there: { run, child, signals, ... }.
async function going(ask) {
  const before = records();
  let over = false;
  const run = build(ask);
  run.catch(() => {}).then(() => { over = true; });
  await waitFor(() => records() > before || over, { what: 'the stand-in to start' });
  assert.equal(over, false, 'it is held');
  return Object.assign(claudes.at(-1), { run });
}
// It still works: it says once more that it thinks (`beat`).
const works = async (claude) => {
  const { length } = claude.stdout;
  await waitFor(() => claude.stdout.length > length, { what: 'it to say once more that it thinks' });
};

test('a card run that ignores SIGTERM is killed after KILL_AFTER_MS, and its build rejects', async () => {
  put('hold', 'ignore-term', 'beat');
  const claude = await going('A card that hangs');
  timers.pass(LOOK - 1);
  assert.deepEqual(claude.signals, [], 'not before its limit');
  timers.pass(1);
  assert.deepEqual(claude.signals, ['SIGTERM']);
  await works(claude);
  timers.pass(KILL_AFTER - 1);
  assert.deepEqual(claude.signals, ['SIGTERM'], 'not before KILL_AFTER_MS');
  assert.equal(chief.cardRunning(), true);
  timers.pass(1);
  assert.deepEqual(claude.signals, ['SIGTERM', 'SIGKILL']);
  await assert.rejects(claude.run, /a card failed/);
  assert.equal(claude.child.signalCode, 'SIGKILL');
  assert.equal(chief.cardRunning(), false, 'its slot is free');
});

test("a late close of a run that was given up on does not free the next card's run", async () => {
  put('hold', 'ignore-term');
  const first = await going('The first card');
  timers.pass(LOOK);
  assert.deepEqual(first.signals, ['SIGTERM']);
  const second = await going('The second card'); // it starts while the first one is still at its end (botdot gave up on it)
  timers.pass(KILL_AFTER);
  await assert.rejects(first.run, /a card failed/);
  assert.equal(chief.cardRunning(), true, "the first run's close left the second run's slot alone");
  assert.deepEqual(second.signals, []);
  assert.equal(chief.stopCard(), true);
  timers.pass(KILL_AFTER);
  await assert.rejects(second.run, /a card failed/);
  assert.equal(chief.cardRunning(), false);
  assert.equal(chief.stopCard(), false, 'nothing runs');
});

test('stopCard ends the run asked, then kills it when it ignores that', async () => {
  put('hold', 'ignore-term', 'beat');
  const claude = await going('A card to stop');
  assert.equal(chief.stopCard(), true);
  assert.deepEqual(claude.signals, ['SIGTERM']);
  await works(claude);
  timers.pass(KILL_AFTER); // far from the look's limit
  await assert.rejects(claude.run, /a card failed/);
  assert.deepEqual(claude.signals, ['SIGTERM', 'SIGKILL']);
  assert.equal(chief.cardRunning(), false);
});

// #1874: a card's run holds the owner's private data (its project's folder, its logins) or reads web pages, never both,
// for a URL carries that data anywhere (look.js).
const lastRun = () => { const f = fs.readdirSync(out).filter((x) => /^run-.*\.json$/.test(x)).map((x) => path.join(out, x)).sort((p, q) => fs.statSync(p).mtimeMs - fs.statSync(q).mtimeMs).at(-1); return JSON.parse(fs.readFileSync(f, 'utf8')); };
const flag = (args, name) => { const i = args.indexOf(name); const rest = args.slice(i + 1); const end = rest.findIndex((x) => x.startsWith('--')); return i < 0 ? [] : rest.slice(0, end < 0 ? undefined : end); };
test("a card that reads the web gets web pages and neither the folder nor the logins; one that reads the project, the reverse", async () => {
  fs.writeFileSync(path.join(out, 'result.txt'), 'FAILED: a test');
  const logins = [{ name: 'Mealie', site: 'https://food.home.ts.net' }];
  await chief.buildCard({ card: { ask: 'Bitcoin price', answers: [] }, project: 'Fernhill', files: 'key-1', logins });
  let run = lastRun();
  assert.deepEqual(flag(run.args, '--tools'), ['WebSearch', 'WebFetch']);
  assert.deepEqual(flag(run.args, '--allowedTools').filter((t) => t.startsWith('mcp__botdot__')), [], 'no folder, no login');
  await chief.buildCard({ card: { ask: "This week's Mealie plan", answers: [] }, project: 'Fernhill', files: 'key-2', logins });
  run = lastRun();
  assert.deepEqual(flag(run.args, '--tools'), ['WebSearch'], 'no web pages');
  assert.deepEqual(flag(run.args, '--allowedTools').filter((t) => t.startsWith('mcp__botdot__')), ['mcp__botdot__list_project_files', 'mcp__botdot__read_project_file', 'mcp__botdot__api_request']);
  await chief.buildCard({ card: { ask: 'Pages drafted', answers: [], reads: 'own' }, project: 'Fernhill', files: 'key-3' });
  assert.deepEqual(flag(lastRun().args, '--tools'), ['WebSearch'], 'the questions call chose the project');
});

test('a card run that stopAll ended says who ended it; one that timed out does not (#1880)', async () => {
  put('hold');
  const owner = await going('A card the owner stops');
  chief.stopAll('owner');
  await assert.rejects(owner.run, (e) => e.stopped === 'owner' && /a card failed/.test(e.message));
  const signout = await going('A card Claude signing out stops');
  chief.stopAll('signout', 'claude');
  await assert.rejects(signout.run, (e) => e.stopped === 'signout');
  const slow = await going('A card that takes too long');
  timers.pass(LOOK);
  await assert.rejects(slow.run, (e) => e.stopped === undefined && e.timeout === true && /a card failed/.test(e.message));
});

test('a run that timed out after writing to stderr is tagged `timeout`, though its stderr is what its message says (#1880)', async () => {
  put('hold', 'stderr-noise');
  const slow = await going('A card that warns and takes too long');
  await waitFor(() => slow.stderr, { what: 'its warning' });
  timers.pass(LOOK);
  await assert.rejects(slow.run, (e) => e.timeout === true && e.stopped === undefined && /Warning: the connection is slow/.test(e.message) && !/exit code/.test(e.message));
  // A run that fails by itself is no timeout.
  for (const name of ['hold', 'stderr-noise']) fs.rmSync(path.join(out, name));
  fs.writeFileSync(path.join(out, 'fail.txt'), 'API Error: 529 overloaded_error');
  await assert.rejects(build('A card Claude failed'), (e) => e.timeout === undefined && e.stopped === undefined && /529/.test(e.message));
});
