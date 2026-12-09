const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { prepare, prune, refresh } = require('../lib/carried-effects');

test('a continuation can repeat a workspace command once every earlier call returned', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-carried-effects-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const command = (run) => prepare(dir, { root: 'original', run }, 'workspace/command', 'git status', { pendingOnly: true });
  const first = command('original')();
  const second = command('original')();

  assert.throws(() => command('continuation'), /outcome is unknown/);
  first();
  first();
  assert.throws(() => command('continuation'), /outcome is unknown/);
  second();
  const repeated = command('continuation')();
  repeated();
  assert.deepEqual(fs.readdirSync(path.join(dir, 'carried-effects')), []);
});

test('pruning removes expired receipts and keeps pending or recently continued work', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-carried-effects-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pending = new Set(['queued']);
  const before = Date.now() - 7 * 86400_000;
  const keep = (root, modified) => pending.has(root) || modified >= before;
  prune(dir, keep);
  for (const root of ['expired', 'queued', 'continued']) {
    const sent = prepare(dir, { root, run: root }, 'send-mail', { subject: 'Friday' })();
    sent();
    const old = new Date(before - 86400_000);
    fs.utimesSync(path.join(dir, 'carried-effects', `${root}.json`), old, old);
  }
  refresh(dir, 'continued');
  prune(dir, keep);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'carried-effects')).sort(), ['continued.json', 'queued.json']);
});
