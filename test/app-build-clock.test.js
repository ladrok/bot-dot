// An app's build has its own clock, not a look's (#2248, ADR 360): it is ended when it is silent for BUILD_IDLE_MS (no
// line from Claude Code, a thinking event included), and at BUILD_LIMIT_MS from its start however it works. A look keeps
// LOOK_TIMEOUT_MS. The stand-in Claude (fixtures/fake-claude.js) holds a run, and while `beat` exists says it is thinking.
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
  // A look's limit is 2.5 s here; a build's silence 800 ms and its whole 6 s.
  BOT_DOT_LOOK_TIMEOUT_MS: '2500', BOT_DOT_BUILD_IDLE_MS: '800', BOT_DOT_BUILD_LIMIT_MS: '6000', BOT_DOT_KILL_AFTER_MS: '300',
});

const { test, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const chief = require('../lib/chief');

after(() => fs.rmSync(dir, { recursive: true, force: true }));
afterEach(() => { for (const f of ['hold', 'beat']) fs.rmSync(path.join(out, f), { force: true }); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const build = (events = []) => chief.buildApp({ build: { id: 'b1', ask: 'a to-do list', answers: [] }, key: 'k1', onEvent: (ev) => events.push(ev) });

test('a build that keeps saying it thinks goes on past a look\'s limit, and ends when it falls silent', async () => {
  fs.writeFileSync(path.join(out, 'hold'), '');
  fs.writeFileSync(path.join(out, 'beat'), '');
  const events = [];
  const started = Date.now();
  const run = build(events);
  let ended = null;
  run.catch((e) => { ended = e; });
  await sleep(3200); // past the look's 2.5 s and the build's 800 ms of silence, thinking all the while
  assert.equal(ended, null, 'a build that works is not ended');
  assert.equal(chief.appRunning(), true);
  assert.ok(events.some((e) => e.type === 'system' && e.subtype === 'thinking_tokens'), 'its events reach the caller');
  fs.rmSync(path.join(out, 'beat'));
  const e = await run.then(() => assert.fail('it ended'), (x) => x);
  const took = Date.now() - started;
  assert.equal(e.endedBy, 'idle');
  assert.equal(e.timeout, true);
  assert.ok(took >= 3200 + 800 - 100 && took < 3200 + 800 + 2000, `ended at the silence (${took} ms)`);
  assert.ok(e.elapsedMs >= 3900, 'it says how long it ran');
  assert.equal(typeof e.model, 'string');
  assert.equal(chief.appRunning(), false);
});

test('a silent build is ended after its silence, not at a look\'s limit', async () => {
  fs.writeFileSync(path.join(out, 'hold'), '');
  const started = Date.now();
  const e = await build().then(() => assert.fail('it ended'), (x) => x);
  const took = Date.now() - started;
  assert.equal(e.endedBy, 'idle');
  assert.ok(took < 2500, `ended at 800 ms of silence, before the look's 2.5 s (${took} ms)`);
});

test('a build that works on for ever is ended at its limit', async () => {
  fs.writeFileSync(path.join(out, 'hold'), '');
  fs.writeFileSync(path.join(out, 'beat'), '');
  const started = Date.now();
  const e = await build().then(() => assert.fail('it ended'), (x) => x);
  const took = Date.now() - started;
  assert.equal(e.endedBy, 'limit');
  assert.ok(took >= 6000 - 100 && took < 6000 + 2000, `ended at the limit (${took} ms)`);
});

test('a build runs with partial messages, so the Building card sees a call as it is written', async () => {
  fs.writeFileSync(path.join(out, 'result.txt'), 'Done.');
  await build();
  const f = fs.readdirSync(out).filter((x) => /^run-.*\.json$/.test(x)).map((x) => path.join(out, x)).sort((p, q) => fs.statSync(p).mtimeMs - fs.statSync(q).mtimeMs).at(-1);
  assert.ok(JSON.parse(fs.readFileSync(f, 'utf8')).args.includes('--include-partial-messages'));
  fs.rmSync(path.join(out, 'result.txt'));
});

test("a card's run keeps a look's limit", async () => {
  fs.writeFileSync(path.join(out, 'hold'), '');
  fs.writeFileSync(path.join(out, 'beat'), '');
  const started = Date.now();
  const e = await chief.buildCard({ card: { ask: 'A card', answers: [] }, project: 'Fernhill' }).then(() => assert.fail('it ended'), (x) => x);
  const took = Date.now() - started;
  assert.equal(e.timeout, true);
  assert.equal(e.endedBy, undefined);
  assert.ok(took >= 2500 - 100 && took < 2500 + 2000, `at the look's limit though it thinks (${took} ms)`);
});
