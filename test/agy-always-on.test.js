// Google sign-in is on for every account, self-hosted and managed alike, with no switch (ADR 359, #2243). Where the pinned Antigravity CLI
// can't run, the account is told why in words it can act on and nothing can be started; the broker downloads the CLI in the background
// and again after a failure, so a server whose download fails still starts. No `agy` runs here and nothing is downloaded.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { startServer } = require('./helpers');
const runtime = require('../lib/agy-runtime');
const install = require('../lib/agy-install');
const google = require('../lib/agy-google');

const ROUTE = '/setup/agy-google';
const scratch = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agy-on-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// The process's environment changed for one test and put back after it.
function withEnv(t, values) {
  const before = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  t.after(() => { for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
}
const root = process.getuid?.() === 0;

test('the reason follows the server: downloading, failed, root; an executable in place has none', (t) => {
  const dir = scratch(t);
  withEnv(t, { BOT_DOT_RUNTIME_DIR: dir, AGY_BIN: undefined, BOT_DOT_AGY_FETCHING: '1', BOT_DOT_AGY_ENABLED: undefined, BOT_DOT_MANAGED: '1' });
  if (root) { assert.equal(runtime.problem(), 'root'); return; }
  if (!runtime.asset()) { assert.equal(runtime.problem(), 'unsupported'); return; }
  assert.equal(runtime.problem(), 'downloading', 'a managed install is no exception');
  fs.mkdirSync(runtime.home(), { recursive: true });
  fs.writeFileSync(runtime.failedMarker(), 'offline\n');
  assert.equal(runtime.problem(), 'failed');
  process.env.BOT_DOT_AGY_FETCHING = '';
  fs.rmSync(runtime.failedMarker());
  assert.equal(runtime.problem(), 'missing', 'nothing fetches it: no wait for a download that never comes');
  const bin = path.join(dir, 'antigravity');
  fs.writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 });
  process.env.AGY_BIN = bin;
  assert.equal(runtime.problem(), '');
  assert.equal(runtime.accountAvailable(), true, 'on with no switch, managed included');
});

test('each reason is a sentence the owner can act on, in the account\'s language', () => {
  assert.equal(google.whyNot('en', ''), '');
  assert.match(google.whyNot('en', 'root'), /as root/);
  assert.match(google.whyNot('en', 'downloading'), /getting Google sign-in ready/);
  assert.match(google.whyNot('en', 'failed'), /github\.com/);
  assert.match(google.whyNot('en', 'unsupported'), /this machine's system/);
  assert.match(google.whyNot('en', 'missing'), /AGY_BIN/);
  for (const problem of ['root', 'downloading', 'failed', 'unsupported', 'missing']) assert.notEqual(google.whyNot('pl', problem), google.whyNot('en', problem), problem);
});

test('the download is kept trying in the background: a failure leaves the marker and tries again, a success removes it', async (t) => {
  const dir = scratch(t);
  const marker = path.join(dir, 'agy', '1.0.failed');
  const logged = [];
  let tries = 0;
  const kept = install.keep({ marker, retryMs: 20, log: (line) => logged.push(line),
    fetchIt: async () => { if (++tries < 3) throw new Error('getaddrinfo ENOTFOUND github.com'); return '/bin/agy'; } });
  t.after(() => kept.stop());
  await kept.first;
  assert.equal(fs.readFileSync(marker, 'utf8'), 'getaddrinfo ENOTFOUND github.com\n');
  assert.equal((fs.statSync(path.dirname(marker)).mode & 0o777), 0o755, 'the server\'s own user reads it');
  assert.match(logged[0], /not installed: getaddrinfo ENOTFOUND/);
  const deadline = Date.now() + 5000;
  while (fs.existsSync(marker) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(fs.existsSync(marker), false, 'the third try succeeded');
  assert.equal(tries, 3);
});

test('a server where agy can\'t run starts, lists Google for every owner, says why, and starts nothing', { timeout: 60_000 }, async (t) => {
  // An old .env's switch changes nothing, and a managed install is no exception.
  const srv = await startServer({ env: { AGY_BIN: '/nonexistent/antigravity', BOT_DOT_AGY_ENABLED: '0', BOT_DOT_MANAGED: '1' } });
  t.after(() => srv.stop());
  assert.ok((await srv.api('/version')).data.features.includes('agy-google'));
  const status = (await srv.api(ROUTE)).data;
  assert.equal(status.status, 'unavailable');
  assert.equal(status.reason, google.whyNot('en', root ? 'root' : 'missing'));
  assert.deepEqual((await srv.api('/setup')).data.agyGoogle, status);
  for (const [method, url] of [['POST', `${ROUTE}/login`], ['POST', ROUTE], ['DELETE', ROUTE], ['POST', `${ROUTE}/login/paste`]]) {
    const answer = await srv.api(url, { method, body: method === 'POST' ? { code: 'x' } : undefined });
    assert.equal(answer.status, 409, `${method} ${url}`);
    assert.equal(answer.data.error, status.reason);
  }
  assert.equal((await srv.api('/settings')).data.models.some((m) => m.provider === 'agy-google'), false);
});

test('a new start forgets the last start\'s failure, so the owner is told it is downloading again', async (t) => {
  const dir = scratch(t);
  const marker = path.join(dir, 'agy', '1.0.failed');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, 'from the last start\n');
  let seen = null;
  const kept = install.keep({ marker, log: () => {}, fetchIt: async () => { seen = fs.existsSync(marker); return '/bin/agy'; } });
  t.after(() => kept.stop());
  await kept.first;
  assert.equal(seen, false);
});
