// A test server's scratch folder is removed when its test file ends, and npm test sweeps the ones a killed
// process left (test/helpers.js, test/run.js): left behind they filled the disk, 33 MB a server.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { sweepScratch, STALE_MS, SCRATCH_PREFIX } = require('./run');

test("a test server's scratch folder is gone once its test file's process ends", () => {
  const script = `
    const { startServer } = require(${JSON.stringify(path.join(__dirname, 'helpers.js'))});
    startServer().then(async (srv) => { console.log(srv.dir); await srv.stop(); process.exit(0); });`;
  const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 60_000 });
  assert.strictEqual(r.status, 0, r.stderr);
  const dir = r.stdout.trim().split('\n').pop();
  assert.ok(path.basename(dir).startsWith(SCRATCH_PREFIX), dir);
  assert.strictEqual(fs.existsSync(dir), false, `${dir} was left`);
});

test('a test whose cleanup fails leaves no server running, and its file still ends', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'failed-cleanup-'));
  const pidFile = path.join(root, 'pid');
  const file = path.join(root, 'fails.test.js');
  fs.writeFileSync(file, `
    const { test } = require('node:test');
    const { startServer, feed } = require(${JSON.stringify(path.join(__dirname, 'helpers.js'))});
    test('its first cleanup fails, so its server is never stopped', async (t) => {
      t.after(() => { throw new Error('ENOTEMPTY'); });
      const srv = await startServer();
      t.after(() => srv.stop());
      require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(srv.pid));
      await feed(srv); // and a stream nobody closes
    });`);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  let pid = 0;
  try {
    const { NODE_TEST_CONTEXT: _, ...env } = process.env; // a test run of its own, not a part of this one
    const r = spawnSync(process.execPath, ['--test', file], { encoding: 'utf8', timeout: 60_000, env });
    pid = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.strictEqual(r.error, undefined, `the file never ended: ${r.error?.message}`);
    assert.strictEqual(r.status, 1, r.stdout);
    assert.match(r.stdout, /ENOTEMPTY/, 'the failed cleanup is still told as a failure');
    assert.match(r.stdout + r.stderr, /fails\.test\.js left 1 botdot server\(s\) running: killed/);
    for (let i = 0; i < 100 && alive(pid); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); // killed as the file ended: it is gone in a moment
    assert.strictEqual(alive(pid), false, 'its server was left running');
  } finally {
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('npm test sweeps the scratch folders older than six hours, and only those', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-sweep-'));
  try {
    const now = Date.now();
    const make = (name, ageMs) => {
      const d = path.join(root, name);
      fs.mkdirSync(path.join(d, 'data'), { recursive: true });
      const t = new Date(now - ageMs);
      fs.utimesSync(d, t, t);
      return d;
    };
    const stale = make(`${SCRATCH_PREFIX}aaaaaa`, STALE_MS + 60_000);
    const fresh = make(`${SCRATCH_PREFIX}bbbbbb`, 60_000);
    const other = make('botdot-vault-cccccc', STALE_MS + 60_000);
    assert.strictEqual(sweepScratch(root, now), 1);
    assert.strictEqual(fs.existsSync(stale), false);
    assert.ok(fs.existsSync(fresh), 'a running test keeps its folder');
    assert.ok(fs.existsSync(other), 'another prefix is not touched');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
