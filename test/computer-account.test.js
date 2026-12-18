// One computer for the whole account (#104, ADR 035): every bot works on it, as the one user `box` with sudo. It
// starts once, whichever bot asks first, and a bot that is done with it, or is deleted, never turns it off or erases
// it: only a bot's old computer of its own goes. Docker is a stand-in here.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { IN_OWN_FOLDER } = require('./helpers');
const util = require('node:util');
const childProcess = require('node:child_process');
const dns = require('node:dns');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// The account's share, as root's step writes it (install.sh): the helper reads it at each start (#108).
const shareDir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-share-'));
const SHARE = path.join(shareDir, 'share.json');
process.env.BOT_DOT_SHARE_FILE = SHARE;
delete process.env.BOT_DOT_COMPUTER_MEMORY;
const share = (text) => (text === null ? fs.rmSync(SHARE, { force: true }) : fs.writeFileSync(SHARE, text));
const EventEmitter = require('node:events');
const { PassThrough } = require('node:stream');

dns.promises.Resolver = class {
  setServers() {}
  async resolve4() { const e = new Error('timed out'); e.code = 'ETIMEOUT'; throw e; }
};

// The stand-in Docker: containers by name, { state, labels, mounts }, and the named volumes. With refuseLimits, it has no
// CPU cgroup. With missing, `docker cp` finds no such folder there.
let containers, calls, screensUp, volumes, piped, missing, refuseLimits = false, bridgeSays = null, sudoBroken = false;
function docker(args) {
  calls.push(args);
  const [cmd] = args;
  if (cmd === 'image') return '2';
  if (cmd === 'info') return '28';
  if (cmd === 'network' && args[1] === 'inspect') throw new Error('No such network');
  const name = args.find((a) => containers.has(a));
  if (cmd === 'inspect') {
    if (!name) throw new Error('No such object');
    const c = containers.get(name);
    if (args[3]?.includes('.State.Status')) return `"${c.state}"|"bot-dot/desktop:latest"|"sha256:image"`;
    if (args[3]?.includes('user-version')) return c.versions;
    if (args[3]?.includes('.HostConfig.Runtime')) return 'runsc';
    if (args[3]?.includes('RestartPolicy')) return 'no';
    if (args[3]?.includes('.Mounts')) return (c.mounts || []).join(' ');
    return '';
  }
  if (cmd === 'volume' && args[1] === 'create') volumes.add(args.at(-1));
  if (cmd === 'volume' && args[1] === 'rm') args.slice(2).filter((v) => v !== '-f').forEach((v) => volumes.delete(v));
  if (cmd === 'run' && refuseLimits && args.includes('--cpus')) throw new Error('Error response from daemon: NanoCPUs can not be set, as your kernel does not support CPU CFS scheduler or the cgroup is not mounted');
  if (cmd === 'run' && args.includes('--name')) {
    const mounts = args.filter((a, i) => args[i - 1] === '-v').map((v) => v.split(':')[0]);
    mounts.forEach((v) => volumes.add(v));
    containers.set(args[args.indexOf('--name') + 1], { state: 'running', versions: '2|2', mounts });
  }
  if (cmd === 'stop' && name) containers.get(name).state = 'exited';
  if (cmd === 'start' && name) containers.get(name).state = 'running';
  if (cmd === 'rm' && name) containers.delete(name);
  if (cmd === 'ps') return [...containers].filter(([n]) => n.startsWith('botdot-')).map(([n, c]) => `${n}|${n.slice(7)}|${c.state}`).join('\n');
  // A screen's computer-server answers once its supervisord was started (#105).
  if (cmd === 'exec' && args.includes('sudo') && sudoBroken) {
    const said = sudoBroken === true ? "sudo: effective uid is not 0, is /usr/bin/sudo on a file system with the 'nosuid' option set" : sudoBroken;
    throw Object.assign(new Error(`Command failed: docker ${args.join(' ')}\n${said}`), { stderr: said });
  }
  if (cmd === 'exec' && args.includes('/usr/bin/supervisord')) screensUp.add(args.find((a) => a.startsWith('API_PORT=')).slice(9));
  if (cmd === 'exec' && args.includes('python3') && !args.includes('-I') && !screensUp.has(args.at(-1))) throw new Error('Connection refused');
  if (cmd === 'exec' && args.includes('-I') && bridgeSays && !args.includes('botdot-run')) return bridgeSays(args);
  if (cmd === 'exec' && args.includes('python3')) return '{"ok": true}';
  return '';
}
function fakeExecFile(file, args, opts, cb) {
  setImmediate(() => { try { cb(null, docker(args) ?? '', ''); } catch (e) { cb(e, '', e.message); } });
  return { stdin: { on() {}, end() {} } };
}
fakeExecFile[util.promisify.custom] = async (file, args) => ({ stdout: docker(args) ?? '', stderr: '' });
// A stream from one docker to another (a copy of files): each side is recorded, and both end well.
function fakeSpawn(file, args) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() {} });
  piped.push(args);
  const gone = args[0] === 'cp' && missing.has(args[1].slice(args[1].indexOf(':') + 1));
  setImmediate(() => {
    if (gone) child.stderr.write(`Error response from daemon: Could not find the file ${args[1].slice(args[1].indexOf(':') + 1)} in container ${args[1].split(':')[0]}\n`);
    child.stdout.end(); child.stderr.end(); child.emit('close', gone ? 1 : 0);
  });
  return child;
}
const realExecFile = childProcess.execFile;
const realSpawn = childProcess.spawn;
childProcess.execFile = fakeExecFile;
childProcess.spawn = fakeSpawn;
delete require.cache[require.resolve('../lib/computers')];
const computers = require('../lib/computers');
childProcess.execFile = realExecFile;
childProcess.spawn = realSpawn;

const ACCOUNT = 'botdot.account.computer';
const runs = () => calls.filter((a) => a[0] === 'run');
// Each bot's seat on it (#105): a1, b1 and c1 have screens 1, 2 and 3.
const seat = (bot) => ({ bot, screen: { a1: 1, b1: 2, c1: 3 }[bot] });

after(() => fs.rmSync(shareDir, { recursive: true, force: true }));
beforeEach(() => {
  share(null);
  calls = [];
  piped = [];
  missing = new Set();
  volumes = new Set();
  screensUp = new Set();
  bridgeSays = null;
  // Two bots' old computers of their own, made before (#104): one still running.
  containers = new Map([['botdot-a1', { state: 'running', versions: '2|1' }], ['botdot-b1', { state: 'exited', versions: '2|1' }]]);
});

test("every bot's computer is the account's one computer, made once", async () => {
  await Promise.all([computers.ensure(seat('a1')), computers.ensure(seat('b1'))]);
  await computers.ensure(seat('c1'));
  assert.equal(runs().length, 1, 'one container for the account');
  assert.equal(runs()[0][runs()[0].indexOf('--name') + 1], ACCOUNT);
  assert.equal(computers.containerName('a1'), ACCOUNT);
  assert.equal(computers.containerName('b1'), ACCOUNT);
  assert.equal(containers.get('botdot-b1').state, 'exited', "a bot's old computer is not started");
  for (const id of ['a1', 'b1']) assert.equal((await computers.inspect(id)).state, 'running');
});

test('a computer whose sudo is broken by its runtime still starts, and botdot says why in its log', async () => {
  sudoBroken = true;
  const errors = [];
  const realError = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  try {
    await computers.ensure(seat('a1'));
    await computers.ensure(seat('b1'));
  } finally { console.error = realError; sudoBroken = false; }
  assert.equal((await computers.inspect('a1')).state, 'running');
  assert.equal(errors.filter((e) => /sudo does not work/.test(e)).length, 1, 'a computer already running is not checked again');
  assert.ok(errors.some((e) => /sudo does not work for box/.test(e) && /effective uid is not 0/.test(e) && !/Command failed/.test(e) && /runsc/.test(e) && /reset would not help/.test(e)), errors.join('\n'));
});

test('another sudo failure is logged as it is, without blaming runsc', async () => {
  sudoBroken = 'sudo: a password is required';
  const errors = [];
  const realError = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  try { await computers.ensure(seat('a1')); } finally { console.error = realError; sudoBroken = false; }
  assert.ok(errors.some((e) => /sudo does not work for box: .*password is required/.test(e)), errors.join('\n'));
  assert.ok(!errors.some((e) => /runsc|reset would not help/.test(e)), 'no advice for a failure that is not setuid');
});

test('a working sudo adds nothing to the log at a start', async () => {
  const errors = [];
  const realError = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  try { await computers.ensure(seat('a1')); } finally { console.error = realError; }
  assert.deepEqual(errors.filter((e) => /sudo does not work/.test(e)), []);
});

test('it runs as box, with sudo: Docker keeps its default capabilities, under its own network and firewall', async () => {
  await computers.ensure(seat('a1'));
  const run = runs()[0];
  assert.equal(run[run.indexOf('--user') + 1], 'box');
  assert.ok(run.includes('HOME=/home/box'));
  assert.ok(!run.includes('--cap-drop'), 'sudo and apt need setuid and the file capabilities');
  assert.ok(!run.includes('no-new-privileges'), 'sudo cannot raise privileges under no-new-privileges');
  assert.ok(!run.includes('--privileged') && !run.some((a) => /NET_ADMIN|SYS_ADMIN/.test(a)), 'root in it cannot change its firewall');
  assert.equal(run[run.indexOf('--network') + 1], `${ACCOUNT}-network`);
  assert.ok(run.includes('botdot.user-version=2'));
  assert.ok(run.includes('botdot.computer=account'));
  assert.ok(!run.some((a) => a.startsWith('botdot.bot=')), "it is no bot's own");
  assert.ok(calls.some((a) => a[0] === 'exec' && a.includes('--privileged') && a.includes(ACCOUNT)), 'botdot sets its firewall');
  const desktop = calls.find((a) => a[0] === 'exec' && a.includes('/usr/bin/supervisord'));
  assert.deepEqual(desktop.slice(0, 6), ['exec', '-d', '-u', 'box', '-e', 'HOME=/home/box']);
});

test("a bot that is done with it, or is reset or deleted, leaves the account's computer on", async () => {
  await computers.ensure(seat('a1'));
  await computers.stop('a1');
  assert.equal(containers.get(ACCOUNT).state, 'running');
  assert.equal(await computers.reset('a1'), 'erased', "its old computer of its own is erased");
  assert.ok(!containers.has('botdot-a1'));
  assert.ok(calls.some((a) => a[0] === 'network' && a[1] === 'rm' && a.includes('botdot-a1-network')));
  assert.equal(containers.get(ACCOUNT).state, 'running');
  assert.ok(!calls.some((a) => ['rm', 'stop'].includes(a[0]) && a.includes(ACCOUNT)), 'the account computer is never stopped or erased');
  assert.equal(await computers.reset('c1'), 'none', 'a bot without an old computer has nothing to erase');
});

test("old computers of the bots' own are stopped and kept when botdot starts", async () => {
  computers.watch(() => ['a1', 'b1']);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(containers.get('botdot-a1').state, 'exited');
  assert.ok(containers.has('botdot-a1') && containers.has('botdot-b1'));
});

test("every bot's commands, logins, keys and secrets reach the account's computer as box", async () => {
  await computers.ensure(seat('a1'));
  calls = [];
  await computers.request(seat('a1'), '/status');
  await computers.startProgram(seat('b1'), 'xterm');
  await computers.runWithLogin(seat('b1'), { command: 'true', username: 'u', password: 'p' });
  await computers.typeSecret(seat('a1'), { field: 'password', value: 'x', site: 'example.com' });
  for (const a of calls.filter((x) => x[0] === 'exec')) assert.ok(a.includes(ACCOUNT), a.join(' '));
  const program = calls.find((a) => a.includes('xterm'));
  assert.equal(program[program.indexOf('-u') + 1], 'box');
  const login = calls.find((a) => a.includes('BOTDOT_PASSWORD'));
  assert.equal(login[login.indexOf('-u') + 1], 'box');
  const secret = calls.find((a) => a.includes('-I') && !a.includes('botdot-run'));
  assert.equal(secret[secret.indexOf('-u') + 1], 'browser', 'the bridge still answers only the browser user');
});

// Two bots at once (#105): each one's clicks, screenshots, programs, logins and typed secrets go to its own screen.
test("two bots working at once each reach only their own screen, browser and folder (#105)", async () => {
  await Promise.all([computers.ensure(seat('a1')), computers.ensure(seat('b1'))]);
  calls = [];
  await Promise.all([
    computers.request(seat('a1'), '/cmd', { command: 'left_click', params: { x: 1, y: 2 } }),
    computers.request(seat('b1'), '/cmd', { command: 'screenshot', params: {} }),
    computers.typeSecret(seat('a1'), { field: 'password', value: 'x', site: 'example.com' }),
    computers.typeSecret(seat('b1'), { op: 'where' }),
    computers.runWithLogin(seat('b1'), { command: 'ls', username: 'u', password: 'p' }),
  ]);
  const execs = calls.filter((a) => a[0] === 'exec');
  const http = execs.filter((a) => a.includes('python3') && !a.includes('-I')).map((a) => a.at(-1)).sort();
  assert.deepEqual(http, ['8111', '8112'], "each bot's computer-server");
  const secrets = execs.filter((a) => a.includes('-I') && !a.includes('botdot-run')).map((a) => a.at(-1)).sort();
  assert.deepEqual(secrets, ['/run/botdot-browser/bridge-11.sock', '/run/botdot-browser/bridge-12.sock'], "each bot's own browser");
  const login = execs.find((a) => a.includes('BOTDOT_PASSWORD'));
  assert.ok(login.includes('DISPLAY=:12') && login.includes('/workspace/b1'));
  assert.deepEqual(computers.screenPorts(seat('a1')), {
    bot: 'a1', n: 11, display: ':11', vnc: 5911, novnc: 6111, api: 8111, browser: 47211, proxy: 47311, socket: '/run/botdot-browser/bridge-11.sock', workdir: '/workspace/a1',
  });
});

test("a deleted bot's screen ends on the running computer: its supervisord, X server, bridge and profile (#105)", async () => {
  await computers.ensure(seat('a1'));
  calls = [];
  await computers.freeScreen(seat('a1'));
  const [end] = calls.filter((a) => a[0] === 'exec');
  assert.deepEqual(end.slice(0, 6), ['exec', '-u', 'root', ACCOUNT, 'sh', '-c']);
  assert.deepEqual(end.slice(-3), ['sh', '11', 'a1']);
  const script = end[6];
  assert.match(script, /screen-\$n\.pid/);
  assert.match(script, /rm -rf "\/home\/browser\/profiles\/\$bot"/);
  assert.doesNotMatch(script, /workspace/, 'its folder stays');
  containers.get(ACCOUNT).state = 'exited';
  calls = [];
  await computers.freeScreen(seat('a1'));
  assert.ok(!calls.some((a) => a[0] === 'exec'), 'a computer that is off has no screens to end');
});

test('a screen unused for a while ends as a deleted one does, and keeps its browser profile (#126)', async () => {
  await computers.ensure(seat('a1'));
  calls = [];
  await computers.restScreen(seat('a1'));
  const [end] = calls.filter((a) => a[0] === 'exec');
  assert.deepEqual(end.slice(-3), ['sh', '11', 'a1']);
  assert.match(end[6], /screen-\$n\.pid/);
  assert.match(end[6], /pkill -f "X\[a-z\]\*vnc :\$n/);
  assert.doesNotMatch(end[6], /profiles\/\$bot"/, 'its browser profile stays');
});

test("the account's computer gets the share's RAM and CPUs as its limits (#108)", async () => {
  share('{"cpu":3,"ram":6}\n');
  await computers.ensure(seat('a1'));
  const run = runs()[0];
  assert.equal(run[run.indexOf('--memory') + 1], '6g');
  assert.equal(run[run.indexOf('--memory-swap') + 1], '6g', 'no swap beyond it');
  assert.equal(run[run.indexOf('--cpus') + 1], '3');
});

test('a share written before #108 is read without its computers at once, and no share means no limits', async () => {
  share('{"computers":2}\n');
  await computers.ensure(seat('a1'));
  let run = runs()[0];
  assert.ok(!run.includes('--memory') && !run.includes('--cpus'), run.join(' '));
  containers.delete(ACCOUNT);
  calls = [];
  share('{"cpu":2,"ram":5,"computers":2}\n');
  await computers.ensure(seat('a1'));
  run = runs()[0];
  assert.equal(run[run.indexOf('--memory') + 1], '5g');
  assert.equal(run[run.indexOf('--cpus') + 1], '2');
  for (const bad of [null, 'not json', '{"cpu":0,"ram":-1}', '{"cpu":"2","ram":1.5}']) {
    containers.delete(ACCOUNT);
    calls = [];
    share(bad);
    await computers.ensure(seat('a1'));
    run = runs()[0];
    assert.ok(!run.includes('--memory') && !run.includes('--cpus'), `${bad}: ${run.join(' ')}`);
  }
});

test('a Docker that cannot set the limits still makes the computer, without them', async (t) => {
  share('{"cpu":2,"ram":5}\n');
  refuseLimits = true;
  t.after(() => { refuseLimits = false; });
  const warn = t.mock.method(console, 'warn', () => {});
  await computers.ensure(seat('a1'));
  assert.equal(runs().length, 2);
  assert.ok(!runs()[1].includes('--cpus') && !runs()[1].includes('--memory'));
  assert.equal(containers.get(ACCOUNT).state, 'running');
  assert.match(warn.mock.calls[0].arguments[0], /refused the share's limits/);
});

test('a changed share sizes the computer at its next start', async () => {
  share('{"cpu":2,"ram":5}\n');
  await computers.ensure(seat('a1'));
  containers.get(ACCOUNT).state = 'exited';
  calls = [];
  share('{"cpu":4,"ram":8}\n');
  await computers.ensure(seat('a1'));
  const update = calls.findIndex((a) => a[0] === 'update');
  assert.deepEqual(calls[update], ['update', '--memory', '8g', '--memory-swap', '8g', '--cpus', '4', ACCOUNT]);
  assert.ok(update < calls.findIndex((a) => a[0] === 'start'), 'before it starts');
  assert.equal(containers.get(ACCOUNT).state, 'running');
});

test('no start waits for a free computer: there is no such step', () => {
  assert.equal(computers.waiting, undefined);
});

// What survives (#107): /home/box, /workspace, the browsers' profiles and the computer's Tailscale login (root's, #106)
// live on volumes of the account's own, which a new computer made from a newer desktop takes over. What apt installed
// is in the computer itself and goes with it.
const VOLUMES = [[`${ACCOUNT}-home`, '/home/box'], [`${ACCOUNT}-workspace`, '/workspace'], [`${ACCOUNT}-browser`, '/home/browser'],
  [`${ACCOUNT}-tailscale`, '/var/lib/botdot-tailscale']];

test("the account's computer keeps /home/box, /workspace, the browsers' logins and its Tailscale login on volumes of its own (#107)", async () => {
  await computers.ensure(seat('a1'));
  const run = runs()[0];
  for (const [volume, dir] of VOLUMES) assert.ok(run.includes(`${volume}:${dir}`), `${volume}:${dir}`);
  for (const [volume] of VOLUMES) {
    const made = calls.find((a) => a[0] === 'volume' && a[1] === 'create' && a.at(-1) === volume);
    assert.ok(made && made.includes('botdot.volume=account'), volume);
  }
});

test('an update makes the computer again from the newer desktop, with the same volumes (#107)', async () => {
  await computers.ensure(seat('a1'));
  calls = [];
  assert.equal(await computers.updateAll(), 'updated');
  assert.ok(calls.some((a) => a[0] === 'rm' && a.includes(ACCOUNT)), 'the old container goes, with what apt installed in it');
  assert.ok(!calls.some((a) => a[0] === 'volume' && a[1] === 'rm'), 'no volume is erased');
  const again = runs();
  assert.equal(again.length, 1);
  for (const [volume, dir] of VOLUMES) assert.ok(again[0].includes(`${volume}:${dir}`));
  assert.ok(again[0].includes(`${ACCOUNT}-tailscale:/var/lib/botdot-tailscale`), 'the computer stays on the tailnet, with no new approval');
  assert.equal(containers.get(ACCOUNT).state, 'running');
  assert.deepEqual(piped, [], 'its files were on the volumes already');
  assert.ok(containers.has('botdot-a1') && containers.has('botdot-b1'), "the bots' old computers are not touched");
  containers.delete(ACCOUNT);
  assert.equal(await computers.updateAll(), 'none', 'nothing to update before it was ever made');
});

test('a computer made before the volumes has its folders copied onto them before an update (#107)', async () => {
  containers.set(ACCOUNT, { state: 'running', versions: '2|2', mounts: [] });
  assert.equal(await computers.updateAll(), 'updated');
  assert.equal(piped.length, 8, 'a reading and a writing side for each of the four folders');
  for (const [volume, dir] of VOLUMES) {
    assert.ok(piped.some((a) => a[0] === 'cp' && a[1] === `${ACCOUNT}:${dir}` && a[2] === '-'), dir);
    // At its own place, so the folder keeps its owner and mode: /home/box stays box's.
    const into = piped.find((a) => a[0] === 'run' && a.includes(`${volume}:${dir}`));
    assert.ok(into && into.includes('--rm') && into.includes('none'), volume);
    assert.deepEqual(into.slice(-3), ['-x', '-C', dir.slice(0, dir.lastIndexOf('/')) || '/']);
  }
  const stop = calls.findIndex((a) => a[0] === 'stop' && a.includes(ACCOUNT));
  const rm = calls.findIndex((a) => a[0] === 'rm' && a.includes(ACCOUNT));
  assert.ok(stop >= 0 && stop < rm, 'stopped first, so nothing changes while it is copied');
});

test('a folder the computer never had is skipped in that copy: one that never joined the tailnet (#107)', async () => {
  containers.set(ACCOUNT, { state: 'running', versions: '2|2', mounts: [] });
  missing.add('/var/lib/botdot-tailscale');
  assert.equal(await computers.updateAll(), 'updated');
  assert.equal(containers.get(ACCOUNT).state, 'running');
  // A folder every desktop has that cannot be copied stops the update, and nothing is erased.
  const before = { state: 'running', versions: '2|2', mounts: [] };
  containers.set(ACCOUNT, before);
  missing.add('/workspace');
  calls = [];
  await assert.rejects(computers.updateAll(), /Couldn't keep its files, so nothing was changed: .*Could not find the file \/workspace/);
  assert.equal(containers.get(ACCOUNT), before, 'the computer is kept');
  assert.ok(!calls.some((a) => a[0] === 'rm'));
});

test("a reset erases the account's computer and its volumes, for every bot, and never a bot's old computer (#107)", async () => {
  await computers.ensure(seat('a1'));
  calls = [];
  assert.equal(await computers.resetAll(), 'erased');
  assert.ok(!containers.has(ACCOUNT));
  for (const [volume] of VOLUMES) assert.ok(!volumes.has(volume), volume);
  assert.ok(containers.has('botdot-a1') && containers.has('botdot-b1'));
  assert.equal(await computers.resetAll(), 'none', 'nothing left to erase');
  await computers.ensure(seat('a1'));
  assert.equal(containers.get(ACCOUNT).state, 'running', 'the next computer tool makes it fresh');
});

test("a bot's old computer of its own: its home is copied into /workspace/<bot>/old-computer on the account's computer (#107)", async () => {
  assert.equal((await computers.details('b1')).old, 'stopped', 'its screen says the old computer is kept, stopped');
  assert.equal((await computers.details('c1')).old, undefined);
  assert.deepEqual(await computers.copyOld('b1'), { copied: '/workspace/b1/old-computer' });
  assert.equal(containers.get(ACCOUNT).state, 'running', "the account's computer is started for it");
  const [from, to] = piped;
  assert.deepEqual(from, ['cp', 'botdot-b1:/home/bot', '-']);
  assert.deepEqual(to.slice(0, 5), ['exec', '-i', '-u', 'box', ACCOUNT]);
  assert.equal(to.at(-1), '/workspace/b1/old-computer');
  assert.equal(containers.get('botdot-b1').state, 'exited', 'the old one stays stopped and kept, until it is erased');
  assert.equal(await computers.copyOld('c1'), null, 'a bot without one has nothing to copy');
});

// The bot's proxy (ADR 171): handed to the bridge of its own screen as the browser user, a bridge from before it ended
// and started again from the synced launcher, and its commands pointed at the bridge's forwarder, with no login.
test("a bot's proxy goes to its own bridge, which an older one is started again for, and its commands use the forwarder", async () => {
  await computers.ensure(seat('a1'));
  const proxy = { type: 'socks5', host: 'pl.example.com', port: 1080, username: 'kordal', password: 's3cret', name: 'PL' };
  calls = [];
  bridgeSays = () => '{"ok": true, "proxyTaken": true, "proxy": "set"}';
  assert.deepEqual(await computers.setProxy(seat('a1'), proxy), { ok: true });
  const asked = calls.filter((a) => a[0] === 'exec' && a.includes('-I'));
  assert.equal(asked.length, 1);
  assert.equal(asked[0][asked[0].indexOf('-u') + 1], 'browser');
  assert.equal(asked[0].at(-1), '/run/botdot-browser/bridge-11.sock');
  assert.ok(!calls.flat().some((a) => String(a).includes('s3cret')), 'the login is on no command line');

  // A bridge from before the proxy answers without taking it: ended with its browser, started again, asked again.
  calls = [];
  let answers = 0;
  bridgeSays = () => (++answers === 1 ? '{"ok": false, "error": "Camoufox isn\'t open."}' : '{"ok": true, "proxyTaken": true}');
  assert.deepEqual(await computers.setProxy(seat('a1'), proxy), { ok: true });
  assert.ok(calls.some((a) => a.includes('sh') && a.some((x) => String(x).includes('camoufox-[b]rowser --serve :$1 $2'))), 'the old bridge of this screen ended');
  assert.ok(calls.some((a) => a.includes('/usr/local/bin/camoufox-browser') && a.includes(':11')), 'and started again');

  // No proxy any more, and no bridge running: its kept file goes all the same.
  calls = [];
  bridgeSays = () => '{"ok": false, "down": true}';
  assert.deepEqual(await computers.setProxy(seat('a1'), null), { ok: true });
  assert.ok(calls.some((a) => a.join(' ').endsWith('rm -f /home/browser/proxy-11.json')));
  // One that was starting as it was first asked read the file before it went: asked again after, it drops it (#2320).
  calls = [];
  let asks = 0;
  bridgeSays = () => (++asks === 1 ? '{"ok": false, "down": true}' : '{"ok": true, "proxyTaken": true, "proxy": "none"}');
  assert.deepEqual(await computers.setProxy(seat('a1'), null), { ok: true });
  assert.equal(asks, 2, 'asked again after its file went');
  const removed = calls.findIndex((a) => a.join(' ').endsWith('rm -f /home/browser/proxy-11.json'));
  const lastAsk = calls.findLastIndex((a) => a[0] === 'exec' && a.includes('-I')); // the helper that asks the bridge
  assert.ok(removed >= 0 && removed < lastAsk, 'its file went before it was asked again');
  // Told every run, "no proxy" ends and starts no bridge: one that answers otherwise is left as it is, and only logged.
  calls = [];
  bridgeSays = () => '{"ok": false, "error": "Camoufox isn\'t open."}';
  assert.equal((await computers.setProxy(seat('a1'), null)).ok, false);
  assert.ok(!calls.some((a) => a.some((x) => String(x).includes('camoufox-[b]rowser --serve'))), 'no bridge ended');
  assert.ok(!calls.some((a) => a.includes('/usr/local/bin/camoufox-browser')), 'and none started');

  calls = [];
  await computers.runShell(seat('a1'), { command: 'curl -s https://example.com', proxied: true });
  const shell = calls.find((a) => a.includes('curl -s https://example.com'));
  assert.ok(shell.includes('HTTPS_PROXY=http://127.0.0.1:47311') && shell.includes('https_proxy=http://127.0.0.1:47311') && shell.includes('NO_PROXY=localhost,127.0.0.1,::1'));
  calls = [];
  await computers.runShell(seat('a1'), { command: 'curl -s https://example.com' });
  assert.ok(!calls.find((a) => a.includes('curl -s https://example.com')).some((a) => /PROXY/.test(a)), 'without one, nothing');
});

test("run_shell finds programs a bot put in ~/.local/bin or installed by botdot-install (~/.local/env/bin), as its sh reads no profile", () => {
  const { execFileSync } = require('node:child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-path-'));
  fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(home, '.local', 'env', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(home, '.local', 'bin', 'mytool'), '#!/bin/sh\necho from-local-bin\n', { mode: 0o755 });
  fs.writeFileSync(path.join(home, '.local', 'env', 'bin', 'envtool'), '#!/bin/sh\necho from-env-bin\n', { mode: 0o755 });
  // As runAsBot starts it: a non-login sh -c with the in-own-folder prelude, then the command.
  const out = execFileSync('sh', ['-c', IN_OWN_FOLDER, 'sh', home, 'mytool; envtool; command -v ls'], { env: { HOME: home, PATH: process.env.PATH }, encoding: 'utf8' });
  assert.match(out, /^from-local-bin\nfrom-env-bin\n/);
  assert.match(out, /\/ls\n$/, 'the usual PATH is kept');
});
