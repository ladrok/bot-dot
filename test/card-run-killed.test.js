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
