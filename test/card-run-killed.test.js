// A card's run that ignores the end it is asked for is killed, as a chat's run is (#1869, ADR 123): runLook stops a
// look, a page's run or a card's run with SIGTERM at LOOK_TIMEOUT_MS and with SIGKILL KILL_AFTER_MS later, so a Claude
// Code or a tool server that ignores SIGTERM no longer holds the one slot of card runs for good. The stand-in Claude
// (fixtures/fake-claude.js) holds a run and, with `ignore-term`, does not end when asked.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-card-killed-'));
const data = path.join(dir, 'data');
const out = path.join(dir, 'fake');
for (const d of [data, out, path.join(dir, 'home'), path.join(data, 'chief')]) fs.mkdirSync(d, { recursive: true });
Object.assign(process.env, {
  BOT_DOT_DATA: data, BOT_DOT_VAULT_KEY_FILE: path.join(dir, 'vault.key'), BOT_DOT_SEPARATE_USERS: '0', BOT_DOT_MCP: 'stdio',
  CLAUDE_BIN: path.join(__dirname, 'fixtures', 'fake-claude.js'), FAKE_OUT: out, HOME: path.join(dir, 'home'),
  BOT_DOT_LOOK_TIMEOUT_MS: '1500', BOT_DOT_KILL_AFTER_MS: '300',
});

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const chief = require('../lib/chief');

after(() => fs.rmSync(dir, { recursive: true, force: true }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const build = (ask) => chief.buildCard({ card: { ask, answers: [] }, project: 'Fernhill' });

test('a card run that ignores SIGTERM is killed after KILL_AFTER_MS, and its build rejects', async () => {
  fs.writeFileSync(path.join(out, 'hold'), '');
  fs.writeFileSync(path.join(out, 'ignore-term'), '');
  const started = Date.now();
  await assert.rejects(build('A card that hangs'), /a card failed/);
  const took = Date.now() - started;
  assert.ok(took >= 1500 + 300 - 100, `it ended at the SIGKILL, not before (${took} ms)`);
  assert.ok(took < 1500 + 300 + 3000, `it ended at the SIGKILL (${took} ms)`);
  assert.equal(chief.cardRunning(), false, 'its slot is free');
});

test("a late close of a run that was given up on does not free the next card's run", async () => {
  fs.writeFileSync(path.join(out, 'hold'), '');
  fs.writeFileSync(path.join(out, 'ignore-term'), '');
  const first = build('The first card');
  first.catch(() => {});
  await sleep(1000); // the next card's run starts while the first one is still at its end (botdot gave up on it)
  const second = build('The second card');
  second.catch(() => {});
  await assert.rejects(first, /a card failed/); // SIGKILL at about 1800 ms
  assert.equal(chief.cardRunning(), true, "the first run's close left the second run's slot alone");
  assert.equal(chief.stopCard(), true);
  await assert.rejects(second, /a card failed/);
  assert.equal(chief.cardRunning(), false);
  assert.equal(chief.stopCard(), false, 'nothing runs');
});

test('stopCard ends the run asked, then kills it when it ignores that', async () => {
  fs.writeFileSync(path.join(out, 'hold'), '');
  fs.writeFileSync(path.join(out, 'ignore-term'), '');
  const run = build('A card to stop');
  run.catch(() => {});
  await sleep(300);
  const started = Date.now();
  assert.equal(chief.stopCard(), true);
  await assert.rejects(run, /a card failed/);
  assert.ok(Date.now() - started < 1500, 'at the SIGKILL, not at the look timeout');
  assert.equal(chief.cardRunning(), false);
  fs.rmSync(path.join(out, 'hold'), { force: true });
  fs.rmSync(path.join(out, 'ignore-term'), { force: true });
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
  fs.rmSync(path.join(out, 'result.txt'), { force: true });
});

test('a card run that stopAll ended says who ended it; one that timed out does not (#1880)', async () => {
  fs.writeFileSync(path.join(out, 'hold'), '');
  fs.rmSync(path.join(out, 'ignore-term'), { force: true });
  const owner = build('A card the owner stops');
  owner.catch(() => {});
  await sleep(300);
  chief.stopAll('owner');
  await assert.rejects(owner, (e) => e.stopped === 'owner' && /a card failed/.test(e.message));
  const signout = build('A card Claude signing out stops');
  signout.catch(() => {});
  await sleep(300);
  chief.stopAll('signout', 'claude');
  await assert.rejects(signout, (e) => e.stopped === 'signout');
  const slow = build('A card that takes too long');
  await assert.rejects(slow, (e) => e.stopped === undefined && e.timeout === true && /a card failed/.test(e.message));
  fs.rmSync(path.join(out, 'hold'), { force: true });
});

test('a run that timed out after writing to stderr is tagged `timeout`, though its stderr is what its message says (#1880)', async () => {
  fs.writeFileSync(path.join(out, 'hold'), '');
  fs.writeFileSync(path.join(out, 'stderr-noise'), '');
  await assert.rejects(build('A card that warns and takes too long'), (e) => e.timeout === true && e.stopped === undefined && /Warning: the connection is slow/.test(e.message) && !/exit code/.test(e.message));
  fs.rmSync(path.join(out, 'hold'), { force: true });
  fs.rmSync(path.join(out, 'stderr-noise'), { force: true });
  // A run that fails by itself is no timeout.
  fs.writeFileSync(path.join(out, 'fail.txt'), 'API Error: 529 overloaded_error');
  await assert.rejects(build('A card Claude failed'), (e) => e.timeout === undefined && e.stopped === undefined && /529/.test(e.message));
  fs.rmSync(path.join(out, 'fail.txt'), { force: true });
});
