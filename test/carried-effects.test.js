const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { prepare } = require('../lib/carried-effects');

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
});
