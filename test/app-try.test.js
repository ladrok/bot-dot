// A Board app's scripts are started once before the app is published (ADR 354), by the privilege broker (ADR 379).
// Tried with the real broker, server and users.
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const path = require('node:path');
const { test, before, after } = require('node:test');
const { startServer } = require('./helpers');

const CAN = process.platform === 'linux' && process.getuid?.() === 0;
const SKIP = { skip: !CAN && 'needs isolated Linux root', timeout: 60_000 };
const ROOT = path.join(__dirname, '..');
const BROKER_SOCKET = '/run/botdot-privilege/broker.sock';
let srv;
before(async () => { if (CAN) srv = await startServer({ broker: true, env: { BOT_DOT_SEPARATE_USERS: '1' } }); });
after(() => srv?.stop());

// The check of an app of one script, made where botdot makes it: in a process of the server's user, beside the running server.
function check(script) {
  const files = `[{ path: 'index.html', data: Buffer.from('<script src="app.js"></script>') }, { path: 'app.js', data: Buffer.from(${JSON.stringify(script)}) }]`;
  const code = `require('./lib/app-builds').check(${files}).then((r) => { process.stdout.write(JSON.stringify({ ...r, pid: process.pid })); });`;
  return new Promise((resolve, reject) => {
    cp.execFile(process.execPath, ['-e', code], { cwd: ROOT, uid: 60000, gid: 60000, env: { PATH: process.env.PATH, BOT_DOT_PRIVILEGE_SOCKET: BROKER_SOCKET } }, (e, out, err) => {
      try { resolve(JSON.parse(out)); } catch { reject(new Error(`the check ended without an answer: ${e?.signal || err}`)); }
    });
  });
}

test('an honest app starts, and one that throws is told what threw', SKIP, async () => {
  const good = await check('botdot.load().then(() => botdot.save({}));');
  assert.deepEqual([good.problems, good.notes, good.started], [[], [], true]);
  const bad = await check('botdot.save(state.items);');
  assert.match(bad.problems.join(' '), /app\.js threw when it started with nothing saved: ReferenceError: state is not defined/);
  const never = await check('(async function again() { for (;;) await null; })();');
  assert.match(never.problems.join(' '), /never settled/);
});
