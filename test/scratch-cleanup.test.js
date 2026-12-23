// A test server's scratch folder is removed when its test file ends, and npm test sweeps the ones a killed
// process left (test/helpers.js, test/run.js): left behind they filled the disk, 33 MB a server.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');
const { spawn, spawnSync } = require('child_process');
const { fakeDocker } = require('./helpers');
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

// A test file of its own whose test starts a server as `start` says (it leaves the server's pid in `pid`), after a cleanup that
// fails. standIns: how many stand-in servers it leaves open too.
function endsAfterFailedCleanup(helpers, start, standIns = 0) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'failed-cleanup-'));
  const pidFile = path.join(root, 'pid');
  const file = path.join(root, 'fails.test.js');
  fs.writeFileSync(file, `
    const { test } = require('node:test');
    const helpers = require(${JSON.stringify(path.join(__dirname, helpers))});
    test('its first cleanup fails, so its server is never stopped', async (t) => {
      t.after(() => { throw new Error('ENOTEMPTY'); });
      let pid;
      ${start}
      require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(pid));
    });`);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  let pid = 0;
  try {
    const { NODE_TEST_CONTEXT: _, ...env } = process.env; // a test run of its own, not a part of this one
    const r = spawnSync(process.execPath, ['--test', file], { encoding: 'utf8', timeout: 60_000, env });
    pid = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.ok(pid > 0, 'its server had started');
    assert.strictEqual(r.error, undefined, `the file never ended: ${r.error?.message}`);
    assert.strictEqual(r.status, 1, r.stdout);
    assert.match(r.stdout, /ENOTEMPTY/, 'the failed cleanup is still told as a failure');
    assert.match(r.stdout + r.stderr, /fails\.test\.js left 1 server\(s\) running: killed/);
    assert.strictEqual(Number(/left (\d+) stand-in server\(s\) open/.exec(r.stdout + r.stderr)?.[1] || 0), standIns, 'the stand-ins left open are told');
    for (let i = 0; i < 100 && alive(pid); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); // killed as the file ended: it is gone in a moment
    assert.strictEqual(alive(pid), false, 'its server was left running');
  } finally {
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('a test whose cleanup fails leaves no server running, and its file still ends', () => {
  endsAfterFailedCleanup('helpers.js', `
      const srv = await helpers.startServer();
      t.after(() => srv.stop());
      pid = srv.pid;
      await helpers.feed(srv); // and a stream nobody closes`);
});

test('nor a front door, with a stand-in botdot server behind it that nobody closes (#2566)', () => {
  endsAfterFailedCleanup('front-door-helpers.js', `
      const door = await helpers.startFrontDoor();
      t.after(() => door.stop());
      pid = door.pid;
      const stand = await helpers.standIn(door, 'anna');
      t.after(() => stand.close());`, 1);
});

test('nor the stand-ins of the connected apps and of the model that nobody closes', () => {
  endsAfterFailedCleanup('helpers.js', `
      const srv = await helpers.startServer();
      t.after(() => srv.stop());
      pid = srv.pid;
      const app = await helpers.fakeConnectedApp({ connected: ['gmail'] });
      t.after(() => app.close());
      const model = await require(${JSON.stringify(path.join(__dirname, 'fixtures', 'mistral-api-key.js'))}).mistralProvider();
      t.after(() => model.close());`, 2);
});

test('the docker stand-in goes away while a call of it still writes', async (t) => {
  const docker = fakeDocker();
  // Writes as late calls do, until the folder is gone.
  const writer = spawn(process.execPath, ['-e', `
    const fs = require('fs');
    for (let i = 0; ; i++) {
      try { fs.appendFileSync(process.argv[1] + '/late-' + i, 'x'); } catch (e) { process.exit(e.code === 'ENOENT' ? 0 : 1); }
      if (i === 100) console.log('writing');
    }`, path.join(docker.dir, 'out')], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => writer.kill('SIGKILL'));
  const ended = once(writer, 'exit');
  await once(writer.stdout, 'data');
  docker.remove();
  assert.deepStrictEqual(await ended, [0, null], 'the late call found no folder');
  const left = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith(path.basename(docker.dir)));
  assert.deepStrictEqual(left, []);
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

test('what a failed test left for the stand-in Claude does not fail the tests after it; what a passed one left stays (#2604)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'failed-hold-'));
  const file = path.join(root, 'holds.test.js');
  fs.writeFileSync(file, `
    const { test, before, after } = require('node:test');
    const assert = require('node:assert/strict');
    const fs = require('fs');
    const { startServer } = require(${JSON.stringify(path.join(__dirname, 'helpers.js'))});
    let srv;
    const inOut = () => fs.readdirSync(srv.out).sort();
    before(async () => { srv = await startServer({ wait: false }); fs.mkdirSync(srv.out, { recursive: true }); srv.reply('for the whole file'); });
    after(() => srv.stop());
    test('passes and leaves a hold', () => srv.hold());
    test('sees that hold', () => { assert.ok(inOut().includes('hold')); srv.unhold(); });
    test('fails before its last line', () => {
      srv.hold();
      fs.writeFileSync(srv.out + '/fail.txt', 'x');
      fs.writeFileSync(srv.out + '/run-1766480000000-1.json', '{}');
      assert.fail('as it should');
      srv.unhold();
    });
    test('starts clean', () => assert.deepEqual(inOut().filter((f) => !f.startsWith('auth')), ['result.txt', 'run-1766480000000-1.json']));`);
  try {
    const { NODE_TEST_CONTEXT: _, ...env } = process.env; // a test run of its own, not a part of this one
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { encoding: 'utf8', timeout: 60_000, env });
    assert.deepStrictEqual(r.stdout.match(/^(not ok|ok) \d/gm), ['ok 1', 'ok 2', 'not ok 3', 'ok 4'], r.stdout + r.stderr);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
