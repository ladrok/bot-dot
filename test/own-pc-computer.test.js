// The account's computer on an own PC (lib/own-pc-computer.js, ADR 330, #2123), through a fake connector over a real
// WebSocket: what each tool of the bot asks of the connector (the calls' argv, user, folder, environment, stdin, time
// limit, run id), what comes back, that a secret is in no call's argv, and that a PC that is away answers "away" to every
// tool and is sent nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { Readable } = require('node:stream');
const ownPc = require('../lib/own-pc');
const ownPcComputer = require('../lib/own-pc-computer');
const S = require('../lib/computer-scripts');
const { connector } = require('./own-pc-helpers');

const b64 = (b) => Buffer.from(b).toString('base64');
const un = (s) => Buffer.from(s || '', 'base64');
const waitFor = async (fn, what) => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`Timed out: ${what}`); };

// A PC in memory: files by path, programs it was asked to start, and the calls it got, in order. `on(call)` may answer a
// call of its own (an object for its result fields), else the usual answer is made.
async function setup({ hello = {}, on = () => undefined } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-ownpc-computer-'));
  const pc = ownPc.create(dir);
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => pc.accept(req, socket, head));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const key = (await pc.trade(pc.makeLine().code, null)).key;
  const calls = [];
  const files = new Map(); // path -> Buffer
  const parts = new Map(); // upload id -> Buffer
  const state = { exit: 0, stdout: '', stderr: '' };
  const answer = (c) => {
    calls.push(c);
    const mine = on(c, { files, state });
    if (mine !== undefined) return mine;
    if (c.op === 'run') return { exit: state.exit, stdout: b64(state.stdout), stderr: b64(state.stderr), timedOut: false, truncated: false };
    if (c.op === 'start') return { started: true };
    if (c.op === 'end') return { ended: 1 };
    if (c.op === 'get') {
      const f = files.get(c.path);
      if (!f) return { ok: false, why: 'No such file or folder' };
      const piece = f.subarray(c.offset || 0, (c.offset || 0) + (c.length || f.length));
      return { ok: true, size: f.length, data: b64(piece) };
    }
    if (c.op === 'put') {
      const had = c.offset ? parts.get(c.upload) : Buffer.alloc(0);
      if (!had || had.length !== c.offset) return { ok: false, why: 'A piece came out of order' };
      const all = Buffer.concat([had, un(c.data)]);
      if (all.length < c.size) { parts.set(c.upload, all); return { ok: true, done: false }; }
      parts.delete(c.upload);
      if (all.length !== c.size) return { ok: false, why: 'The file came out of a different size' };
      files.set(c.path, all);
      return { ok: true, done: true };
    }
    return { error: 'unknown' };
  };
  const dial = (extra = {}) => connector({ port: server.address().port, key, answer, hello: { calls: ['run', 'start', 'end', 'put', 'get'], ...hello, ...extra } });
  let link = await dial();
  const computer = ownPcComputer.create({ pc, nameOf: (id) => (id === 'ann' ? 'Ann' : null) });
  return {
    pc, computer, calls, files, state, dial,
    get ws() { return link.ws; },
    set link(l) { link = l; },
    // The calls of `op` after the machine's own setup (the first run call, as root).
    after: (op) => calls.filter((c) => c.op === op && !(op === 'run' && !c.user && c.argv[2] === ownPcComputer.PREPARE)),
    async done() { pc.close(); await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
const argvText = (c) => JSON.stringify(c.argv || []);

test('a command runs as box through botdot-run, in its own folder, with its time limit, run id, environment and git identity', async () => {
  const s = await setup();
  try {
    s.state.stdout = 'hello\n';
    const r = await s.computer.runShell('ann', { command: 'echo hello', timeoutSeconds: 30, run: 'run-1' });
    assert.deepEqual(r, { code: 0, stdout: 'hello\n', stderr: '', timedOut: false });
    const [c] = s.after('run');
    assert.equal(c.user, 'box');
    assert.equal(c.cwd, '/');
    assert.equal(c.timeout, 30, 'the time limit reaches the connector');
    assert.equal(c.run, 'run-1', "and the run's id, so call 3 can end it");
    assert.deepEqual(c.argv.slice(0, 2), ['/usr/bin/python3', '-I']);
    assert.equal(c.argv[3], S.REAPER, "botdot's own copy of botdot-run goes with the call");
    const i = c.argv.indexOf('--');
    assert.deepEqual(c.argv.slice(i - 3, i), ['botdot-run', '--run', 'run-1']);
    assert.deepEqual(c.argv.slice(i + 1), ['sh', '-c', S.IN_OWN_FOLDER, 'sh', '/workspace/ann', 'echo hello']);
    assert.equal(c.env.HOME, '/home/box');
    assert.ok(c.env.TZ);
    assert.equal(c.env.GIT_CONFIG_SYSTEM, '/home/box/.config/botdot/git/ann');
    assert.match(c.env.BOTDOT_GIT, /name = "Ann"/);
    assert.ok(!('stdin' in c), 'no stdin when there is none');
    // The limit is at most 600 seconds, as on the account's computer.
    await s.computer.runShell('ann', { command: 'true', timeoutSeconds: 99999 });
    assert.equal(s.after('run').at(-1).timeout, 600);
    await s.computer.runShell('ann', { command: 'true' });
    assert.equal(s.after('run').at(-1).timeout, 120, 'the default');
  } finally { await s.done(); }
});

test("the bot's user and folders are made on the PC once per connection, as root, before its first command", async () => {
  const s = await setup();
  try {
    await s.computer.runShell('ann', { command: 'true' });
    await s.computer.runShell('ann', { command: 'true' });
    const setups = s.calls.filter((c) => c.op === 'run' && !c.user);
    assert.equal(setups.length, 1);
    assert.deepEqual(setups[0].argv, ['sh', '-c', ownPcComputer.PREPARE]);
    assert.match(ownPcComputer.PREPARE, /useradd[^\n]*box/);
    assert.match(ownPcComputer.PREPARE, /NOPASSWD:ALL/);
    // A new connection (the PC came back) is set up again: it may be a PC that was reinstalled.
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'away');
    s.link = await s.dial();
    await s.computer.runShell('ann', { command: 'true' });
    assert.equal(s.calls.filter((c) => c.op === 'run' && !c.user).length, 2);
  } finally { await s.done(); }
});

test('a setup that failed is said, and tried again by the next command', async () => {
  let fail = true;
  const s = await setup({ on: (c) => (c.op === 'run' && !c.user && fail ? { exit: 1, stdout: '', stderr: b64('useradd: cannot lock /etc/passwd'), timedOut: false, truncated: false } : undefined) });
  try {
    const r = await s.computer.runShell('ann', { command: 'true' });
    assert.equal(r.code, null);
    assert.match(r.error, /user and folders couldn't be made on your own PC: useradd: cannot lock/);
    assert.equal(s.after('run').length, 0, 'the command did not run');
    fail = false;
    assert.equal((await s.computer.runShell('ann', { command: 'true' })).code, 0);
  } finally { await s.done(); }
});

test('what a command answers: its exit code, a time limit that ran out (124, as timeout says) and output that was cut', async () => {
  let answer = { exit: 3, stdout: b64('out'), stderr: b64('err'), timedOut: false, truncated: false };
  const s = await setup({ on: (c) => (c.op === 'run' && c.user === 'box' ? answer : undefined) });
  try {
    assert.deepEqual(await s.computer.runShell('ann', { command: 'x' }), { code: 3, stdout: 'out', stderr: 'err', timedOut: false });
    answer = { exit: 143, stdout: '', stderr: '', timedOut: true, truncated: false };
    const t = await s.computer.runShell('ann', { command: 'x' });
    assert.equal(t.code, 124);
    assert.equal(t.timedOut, true);
    answer = { exit: 0, stdout: b64('a'), stderr: '', timedOut: false, truncated: true };
    assert.match((await s.computer.runShell('ann', { command: 'x' })).error, /output was cut off at 2 MB/);
  } finally { await s.done(); }
});

test("a command through a proxy goes through its bridge's forwarder on the PC's loopback, with the usual variables and no login", async () => {
  // The kit is there, and the bridge takes the proxy it is handed: what a proxied command asks of the PC first (lib/own-pc-screens.js ensureProxy).
  const out = (stdout) => ({ exit: 0, stdout: b64(stdout), stderr: '', timedOut: false, truncated: false });
  const s = await setup({ on: (c) => {
    if (c.op !== 'run') return undefined;
    if (c.argv[0] === 'sh' && String(c.argv[2]).includes('kit-failed')) return out(`version ${require('../lib/own-pc-kit').versionOf()}\n`);
    if (c.argv[3] === S.TYPE_SECRET) return out('{"ok":true,"proxyTaken":true}\n');
    return undefined;
  } });
  try {
    assert.deepEqual(await s.computer.setProxy('ann', { name: 'p', server: 'x', user: 'u', pass: 'p4ss' }), { ok: true });
    await s.computer.runShell('ann', { command: 'curl x', proxied: true });
    const c = s.after('run').at(-1);
    // ann's screen is number 1 here (display :11): its forwarder listens on 47300 + 11.
    for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) assert.equal(c.env[name], 'http://127.0.0.1:47311', name);
    assert.equal(c.env.NO_PROXY, 'localhost,127.0.0.1,::1');
    await s.computer.runShell('ann', { command: 'curl y' });
    assert.equal(s.after('run').at(-1).env.HTTP_PROXY, undefined, 'a command with no proxy has none');
  } finally { await s.done(); }
});

test('a saved login reaches one command in its environment alone: on no command line, in no file, in no stdin', async () => {
  const s = await setup();
  try {
    await s.computer.runWithLogin('ann', { command: 'use-it', username: 'sam@example.com', password: 'p4ss-W0rd-SECRET', timeoutSeconds: 20, run: 'r9' });
    const c = s.after('run').at(-1);
    assert.equal(c.env.BOTDOT_USERNAME, 'sam@example.com');
    assert.equal(c.env.BOTDOT_PASSWORD, 'p4ss-W0rd-SECRET');
    assert.ok(!argvText(c).includes('p4ss-W0rd-SECRET') && !argvText(c).includes('sam@example'), 'not in argv');
    assert.ok(!('stdin' in c));
    assert.equal(c.run, 'r9');
    // Several logins: each one's own variables.
    await s.computer.runWithLogin('ann', { command: 'x', env: { BOTDOT_A_PASSWORD: 'pw-a-SECRET', BOTDOT_B_PASSWORD: 'pw-b-SECRET' } });
    const d = s.after('run').at(-1);
    assert.equal(d.env.BOTDOT_B_PASSWORD, 'pw-b-SECRET');
    assert.ok(!argvText(d).includes('SECRET'));
    for (const call of s.calls) assert.ok(!JSON.stringify({ ...call, env: undefined, stdin: undefined }).includes('SECRET'), 'no call but its environment holds a secret');
  } finally { await s.done(); }
});

test('read_file asks call 5 for the path as the bot names it from its folder, at most 1 MB, as box', async () => {
  const s = await setup();
  try {
    s.files.set('/workspace/ann/notes.txt', Buffer.from('héllo'));
    s.files.set('/home/box/Downloads/a.txt', Buffer.from('dl'));
    assert.deepEqual(await s.computer.readFile('ann', { path: 'notes.txt' }), { code: 0, stdout: 'héllo', stderr: '', timedOut: false });
    const c = s.calls.find((x) => x.op === 'get');
    assert.deepEqual({ path: c.path, user: c.user, length: c.length, offset: c.offset }, { path: '/workspace/ann/notes.txt', user: 'box', length: 1024 * 1024, offset: 0 });
    assert.equal((await s.computer.readFile('ann', { path: '/home/box/Downloads/a.txt' })).stdout, 'dl');
    assert.equal((await s.computer.readFile('ann', { path: '../ann/./notes.txt' })).stdout, 'héllo');
    const none = await s.computer.readFile('ann', { path: 'nothing' });
    assert.deepEqual({ code: none.code, stderr: none.stderr }, { code: 1, stderr: 'No such file or folder' });
  } finally { await s.done(); }
});

test('write_file puts a file whole by call 4, as box, keeping the mode of one that is there', async () => {
  const s = await setup();
  try {
    assert.equal((await s.computer.writeFile('ann', { path: 'sub/out.txt', content: 'ünï' })).code, 0);
    assert.equal(s.files.get('/workspace/ann/sub/out.txt').toString(), 'ünï');
    const c = s.calls.find((x) => x.op === 'put');
    assert.deepEqual({ user: c.user, size: c.size, offset: c.offset, mode: c.mode }, { user: 'box', size: Buffer.byteLength('ünï'), offset: 0, mode: undefined });
    assert.match(c.upload, /^[0-9a-f]{16}$/);
    assert.equal((await s.computer.writeFile('ann', { path: 'empty.txt', content: '' })).code, 0);
    assert.equal(s.files.get('/workspace/ann/empty.txt').length, 0);
  } finally { await s.done(); }
});

test('an upload goes into uploads/ of the bot\'s folder in pieces of a few MB, whole or not at all, as mode 644', async () => {
  const s = await setup();
  try {
    const big = Buffer.alloc(13 * 1024 * 1024, 7);
    const r = await s.computer.putUpload('ann', { name: 'big.bin', source: Readable.from([big.subarray(0, 5 * 1024 * 1024), big.subarray(5 * 1024 * 1024)]), size: big.length });
    assert.equal(r.code, 0);
    assert.equal(s.files.get('/workspace/ann/uploads/big.bin').length, big.length);
    const puts = s.calls.filter((c) => c.op === 'put');
    assert.equal(puts.length, 3);
    assert.ok(puts.every((c, i) => c.offset === (i ? puts[i - 1].offset + un(puts[i - 1].data).length : 0) && un(c.data).length <= 6 * 1024 * 1024), 'in order, none over 6 MB');
    assert.ok(puts.every((c) => c.mode === '644' && c.user === 'box' && c.size === big.length && c.upload === puts[0].upload));
    // Bytes in memory.
    assert.equal((await s.computer.putUpload('ann', { name: 'a.txt', data: Buffer.from('hi'), size: 2 })).code, 0);
    assert.equal(s.files.get('/workspace/ann/uploads/a.txt').toString(), 'hi');
    // A source that gives fewer bytes than it said puts no file.
    const short = await s.computer.putUpload('ann', { name: 'short.bin', source: Readable.from([Buffer.from('abc')]), size: 10 });
    assert.equal(short.code, 1);
    assert.equal(s.files.has('/workspace/ann/uploads/short.bin'), false);
    // A name is a name, not a path.
    for (const name of ['../x', 'a/b', '', '..']) assert.equal((await s.computer.putUpload('ann', { name, data: Buffer.from('x'), size: 1 })).code, null);
    assert.deepEqual(await s.computer.listUploads('ann').then((r) => r.code), 0);
    assert.deepEqual(s.after('run').at(-1).argv, ['sh', '-c', S.LIST_UPLOADS, 'sh', '/workspace/ann']);
  } finally { await s.done(); }
});

test("attach_file's script runs on the PC with its output in a file that is read in pieces and removed, so no message holds 25 MB", async () => {
  const body = Buffer.alloc(14 * 1024 * 1024, 65).toString(); // 14 MB of text, as the base64 line of a big file
  const s = await setup({
    on: (c, { files, state }) => {
      if (c.op === 'run' && c.user === 'box' && c.argv[0] === 'sh' && c.argv[2] === 'sh -c "$1" > "$2"') {
        if (state.exit) return { exit: state.exit, stdout: '', stderr: b64(state.stderr), timedOut: false, truncated: false };
        files.set(c.argv[5], Buffer.from(`ok 5 1\n${body}`));
        return { exit: 0, stdout: '', stderr: '', timedOut: false, truncated: false };
      }
      return undefined;
    },
  });
  try {
    const r = await s.computer.bringOut('ann', { script: 'echo the script' });
    assert.equal(r.code, 0);
    assert.equal(r.stdout, `ok 5 1\n${body}`);
    const gets = s.calls.filter((c) => c.op === 'get');
    assert.ok(gets.length >= 3, `read in pieces: ${gets.length}`);
    assert.ok(gets.every((g) => g.length <= 6 * 1024 * 1024));
    const file = gets[0].path;
    assert.match(file, /^\/tmp\/botdot-bring-[0-9a-f]{16}$/);
    const rm = s.after('run').at(-1);
    assert.deepEqual(rm.argv, ['rm', '-f', '--', file]);
    // A script that fails says its exit and no output.
    s.state.exit = 2;
    s.state.stderr = 'nope';
    const bad = await s.computer.bringOut('ann', { script: 'false' });
    assert.deepEqual({ code: bad.code, stdout: bad.stdout }, { code: 2, stdout: '' });
  } finally { await s.done(); }
});

test("the owner's file with its bytes on stdin runs as box, and a big one is staged in a file first and read from it", async () => {
  const s = await setup();
  try {
    await s.computer.putFile('ann', { script: 'cat > x', data: Buffer.from('bytes') });
    const c = s.after('run').at(-1);
    assert.deepEqual(c.argv, ['sh', '-c', 'cat > x']);
    assert.equal(c.user, 'box');
    assert.equal(un(c.stdin).toString(), 'bytes');
    const big = Buffer.alloc(8 * 1024 * 1024, 1);
    await s.computer.putFile('ann', { script: 'cat > y', data: big });
    const runs = s.after('run').slice(-2);
    assert.ok(!('stdin' in runs[0]), 'not 8 MB on one call');
    assert.deepEqual(runs[0].argv.slice(0, 3), ['sh', '-c', 'sh -c "$2" < "$1"']);
    const staged = runs[0].argv[4];
    assert.match(staged, /^\/tmp\/\.botdot-stage-[0-9a-f]{16}$/);
    assert.equal(s.calls.filter((x) => x.op === 'put' && x.path === staged).length, 2, 'in two pieces');
    assert.deepEqual(runs[1].argv, ['rm', '-f', '--', staged], 'and removed');
  } finally { await s.done(); }
});

test('a folder is packed and a template unpacked as box, in the bot\'s folder', async () => {
  const tar = Buffer.from('TARBYTES');
  const s = await setup({ on: (c) => (c.op === 'run' && c.argv[2] === S.PACK ? { exit: 0, stdout: b64(tar), stderr: '', timedOut: false, truncated: false } : undefined) });
  try {
    const r = await s.computer.packFolder('ann', { path: 'site' });
    assert.deepEqual(r, { code: 0, tar: b64(tar), stderr: '' });
    const c = s.after('run').at(-1);
    assert.deepEqual(c.argv, ['sh', '-c', S.PACK, 'sh', '/workspace/ann', 'site']);
    assert.equal(c.maxOutput, 8 * 1024 * 1024 + 1);
    s.state.exit = 0;
    const u = await s.computer.unpackFolder('ann', { path: 'new', tar: b64(tar) });
    assert.equal(u.code, 0);
    const d = s.after('run').at(-1);
    assert.deepEqual(d.argv, ['sh', '-c', S.UNPACK, 'sh', '/workspace/ann', 'new']);
    assert.equal(un(d.stdin).toString(), 'TARBYTES');
  } finally { await s.done(); }
});

test('a folder too large to pack is said, not cut', async () => {
  const s = await setup({ on: (c) => (c.op === 'run' && c.argv[2] === S.PACK ? { exit: 0, stdout: b64('x'), stderr: '', timedOut: false, truncated: true } : undefined) });
  try {
    const r = await s.computer.packFolder('ann', { path: 'site' });
    assert.equal(r.code, null);
    assert.match(r.error, /too large for a page/);
  } finally { await s.done(); }
});

test('an SSH key is loaded into an agent from the stdin of one call, the command gets the agent\'s socket, and the agent is ended after', async () => {
  const KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\nSECRETKEYBYTES\n-----END OPENSSH PRIVATE KEY-----\n';
  const s = await setup({
    on: (c) => {
      if (c.op !== 'run') return undefined;
      if (c.argv[2] === S.START_AGENT) return { exit: 0, stdout: b64('/tmp/botdot-ssh-AbC123xyz9 4242\n'), stderr: '', timedOut: false, truncated: false };
      if (c.argv[3] === S.SSH_ADD) return { exit: 0, stdout: b64('{"ok": true}\n'), stderr: '', timedOut: false, truncated: false };
      return undefined;
    },
  });
  try {
    const r = await s.computer.runWithSshKey('ann', { command: 'git push', privateKey: KEY, timeoutSeconds: 30, run: 'r5' });
    assert.equal(r.code, 0);
    const runs = s.after('run');
    const [agent, load, command, stop] = runs;
    assert.equal(agent.user, 'box');
    assert.equal(agent.argv.at(-1), '90', 'its life is the time limit and a minute');
    assert.ok(!load.user, 'the key is loaded as root');
    assert.deepEqual(load.argv.slice(4), ['/tmp/botdot-ssh-AbC123xyz9/agent', '4242', '90', 'box']);
    assert.equal(un(load.stdin).toString(), KEY, 'the key is on the stdin of that call alone');
    assert.equal(command.env.SSH_AUTH_SOCK, '/tmp/botdot-ssh-AbC123xyz9/agent');
    assert.equal(command.run, 'r5');
    assert.deepEqual(stop.argv, ['sh', '-c', S.STOP_AGENT, 'sh', '4242', '/tmp/botdot-ssh-AbC123xyz9']);
    for (const call of s.calls) {
      const rest = { ...call, stdin: undefined };
      assert.ok(!JSON.stringify(rest).includes('SECRETKEYBYTES'), `the key is in no argument or environment of ${call.op}`);
    }
  } finally { await s.done(); }
});

test('an SSH key that could not be loaded stops the command, and the agent is still ended', async () => {
  const s = await setup({
    on: (c) => {
      if (c.op !== 'run') return undefined;
      if (c.argv[2] === S.START_AGENT) return { exit: 0, stdout: b64('/tmp/botdot-ssh-AbC123xyz9 4242\n'), stderr: '', timedOut: false, truncated: false };
      if (c.argv[3] === S.SSH_ADD) return { exit: 0, stdout: b64('{"ok": false, "error": "the ssh-agent\'s socket was not the agent botdot started"}\n'), stderr: '', timedOut: false, truncated: false };
      return undefined;
    },
  });
  try {
    const r = await s.computer.runWithSshKey('ann', { command: 'git push', privateKey: 'KEY' });
    assert.equal(r.code, null);
    assert.match(r.error, /was not the agent botdot started/);
    assert.ok(!s.after('run').some((c) => c.argv?.[2] === 'git push' || c.argv?.at(-1) === 'git push'), 'the command did not run');
    assert.deepEqual(s.after('run').at(-1).argv.slice(0, 3), ['sh', '-c', S.STOP_AGENT]);
  } finally { await s.done(); }
});

test('a file of the Vault reaches one command at BOTDOT_FILE, made on the stdin of one call and removed after, with no secret in argv', async () => {
  const CONTENT = Buffer.from('FILE-SECRET-CONTENT');
  const s = await setup({
    on: (c) => (c.op === 'run' && c.argv[2] === S.START_FILE ? { exit: 0, stdout: b64('/tmp/botdot-file-Zz9Yy8Xx7W\n'), stderr: '', timedOut: false, truncated: false } : undefined),
  });
  try {
    const r = await s.computer.runWithFile('ann', { command: 'use $BOTDOT_FILE', fileName: 'id_rsa', content: b64(CONTENT), timeoutSeconds: 15, run: 'r7' });
    assert.equal(r.code, 0);
    const [make, command, rm] = s.after('run');
    assert.deepEqual(make.argv, ['sh', '-c', S.START_FILE, 'sh', 'id_rsa']);
    assert.equal(make.user, 'box');
    assert.equal(un(make.stdin).toString(), 'FILE-SECRET-CONTENT');
    assert.equal(command.env.BOTDOT_FILE, '/tmp/botdot-file-Zz9Yy8Xx7W/id_rsa');
    assert.equal(command.timeout, 15);
    assert.deepEqual(rm.argv, ['rm', '-rf', '--', '/tmp/botdot-file-Zz9Yy8Xx7W']);
    for (const call of s.calls) assert.ok(!JSON.stringify({ ...call, stdin: undefined }).includes('FILE-SECRET'), 'in no argument or environment');
    // A file name that is not a plain one is "file".
    await s.computer.runWithFile('ann', { command: 'x', fileName: '../evil', content: '' });
    assert.ok(s.after('run').some((c) => c.argv?.[2] === S.START_FILE && c.argv.at(-1) === 'file'));
  } finally { await s.done(); }
});

test('place_secret_file writes the file as root with its bytes on stdin; over SSH the content is in the environment, never in argv', async () => {
  const s = await setup({
    on: (c) => {
      if (c.op !== 'run') return undefined;
      if (c.argv[2] === S.START_AGENT) return { exit: 0, stdout: b64('/tmp/botdot-ssh-AbC123xyz9 4242\n'), stderr: '', timedOut: false, truncated: false };
      if (c.argv[3] === S.SSH_ADD) return { exit: 0, stdout: b64('{"ok": true}\n'), stderr: '', timedOut: false, truncated: false };
      return undefined;
    },
  });
  try {
    const r = await s.computer.placeFile('ann', { path: '/etc/app/token', mode: '640', owner: 'root:app', content: b64('PLACED-SECRET') });
    assert.equal(r.code, 0);
    const c = s.after('run').at(-1);
    assert.deepEqual(c.argv, ['sh', '-c', S.PLACE, 'sh', '/etc/app/token', '640', 'root:app', 'plain']);
    assert.ok(!c.user, 'as root');
    assert.equal(un(c.stdin).toString(), 'PLACED-SECRET');
    const before = s.after('run').length;
    await s.computer.placeFile('ann', { path: '/srv/key', mode: '600', owner: '', content: b64('REMOTE-SECRET'), host: 'deploy@server.example', privateKey: 'KEY-TEXT' });
    const ssh = s.after('run').slice(before).find((x) => x.env?.BOTDOT_CONTENT);
    assert.equal(ssh.env.BOTDOT_CONTENT, b64('REMOTE-SECRET'));
    assert.match(ssh.argv.at(-1), /printf '%s' "\$BOTDOT_CONTENT" \| ssh .* 'deploy@server\.example'/);
    for (const call of s.calls) assert.ok(!JSON.stringify({ ...call, stdin: undefined, env: undefined }).includes('REMOTE-SECRET'));
    await s.computer.removePlacedFile('ann', { path: '/etc/app/token' });
    assert.deepEqual(s.after('run').at(-1).argv, ['rm', '-f', '--', '/etc/app/token']);
  } finally { await s.done(); }
});

test("the end of a run is call 3 with the run's id, and a PC that is away has nothing to end", async () => {
  const s = await setup();
  try {
    await s.computer.endRun('ann', 'run-77');
    assert.deepEqual(s.calls.find((c) => c.op === 'end').run, 'run-77');
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'away');
    await s.computer.endRun('ann', 'run-78'); // no throw
  } finally { await s.done(); }
});

test('a PC that is away answers every tool that it is away and since when, is sent nothing, and nothing runs elsewhere', async () => {
  const s = await setup();
  try {
    await s.computer.runShell('ann', { command: 'true' }); // it was there
    const sent = s.calls.length;
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'away');
    const since = s.pc.status().awaySince.slice(0, 16).replace('T', ' ');
    const isAway = (r) => { assert.equal(r.code, null); assert.match(r.error, new RegExp(`^Your own PC is away since ${since} UTC\\. Nothing ran, and nothing runs on another computer instead`)); assert.equal(r.stdout, ''); };
    isAway(await s.computer.runShell('ann', { command: 'x' }));
    isAway(await s.computer.runWithLogin('ann', { command: 'x', username: 'u', password: 'SECRET-NOT-SENT' }));
    isAway(await s.computer.runWithSshKey('ann', { command: 'x', privateKey: 'SECRET-KEY-NOT-SENT' }));
    isAway(await s.computer.runWithFile('ann', { command: 'x', fileName: 'f', content: b64('SECRET-FILE-NOT-SENT') }));
    isAway(await s.computer.placeFile('ann', { path: '/x', content: b64('SECRET-PLACED-NOT-SENT') }));
    isAway(await s.computer.placeFile('ann', { path: '/x', content: b64('SECRET-PLACED-NOT-SENT'), host: 'h', privateKey: 'K' }));
    isAway(await s.computer.removePlacedFile('ann', { path: '/x' }));
    isAway(await s.computer.readFile('ann', { path: 'a' }));
    isAway(await s.computer.writeFile('ann', { path: 'a', content: 'b' }));
    isAway(await s.computer.listUploads('ann'));
    isAway(await s.computer.putUpload('ann', { name: 'a', data: Buffer.from('x'), size: 1 }));
    isAway(await s.computer.bringOut('ann', { script: 'x' }));
    isAway(await s.computer.putFile('ann', { script: 'x', data: Buffer.from('x') }));
    isAway(await s.computer.packFolder('ann', { path: 'x' }).then((r) => ({ ...r, stdout: '', error: r.error })));
    isAway(await s.computer.unpackFolder('ann', { path: 'x', tar: '' }));
    for (const tool of ['request', 'typeSecret', 'browserTool', 'startProgram']) await assert.rejects(s.computer[tool]('ann'), /Your own PC is away since/);
    await assert.rejects(s.computer.ensure(), /away/);
    assert.deepEqual(await s.computer.screenState('ann'), { state: 'away' });
    assert.equal(s.calls.length, sent, 'not one call was sent while it was away');
  } finally { await s.done(); }
});

test('with no PC linked, a tool says so', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-ownpc-computer-'));
  const pc = ownPc.create(dir);
  try {
    const computer = ownPcComputer.create({ pc });
    const r = await computer.runShell('ann', { command: 'x' });
    assert.equal(r.code, null);
    assert.match(r.error, /No own PC is linked/);
    assert.deepEqual(await computer.inspect(), { state: 'none' });
  } finally { pc.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a connector that does not answer a call is told to be updated, and nothing is guessed', async () => {
  const s = await setup({ hello: { calls: ['run'] } });
  try {
    await s.computer.ready();
    const r = await s.computer.readFile('ann', { path: 'a' });
    assert.equal(r.code, null);
    assert.match(r.error, /connector on your own PC is older than this botdot needs/);
    assert.equal(s.calls.filter((c) => c.op === 'get').length, 0);
  } finally { await s.done(); }
});

test("the viewer of a screen is not there yet, and a bot with no screen yet has it off; the PC's screens are the screen tests'", async () => {
  const s = await setup();
  try {
    assert.throws(() => s.computer.screenPipe('ann'), /Watching the screen of your own PC isn't there yet/);
    assert.deepEqual(await s.computer.screenState('ann'), { state: 'off' });
    assert.deepEqual(await s.computer.restIdle(), []);
  } finally { await s.done(); }
});

test('a bot id that is no bot id is refused before anything is sent', async () => {
  const s = await setup();
  try {
    await assert.rejects(async () => s.computer.runShell('../etc', { command: 'x' }), /No such bot/);
    await assert.rejects(async () => s.computer.readFile('A B', { path: 'x' }), /No such bot/);
    assert.equal(s.calls.length, 0);
  } finally { await s.done(); }
});
