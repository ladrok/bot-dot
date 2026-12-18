// A bot's own screen and browser on the owner's own PC (#2124, ADR 332), through a fake connector over a real WebSocket: the
// PC is simulated (its kit, its screens and its bridges), everything above it (lib/own-pc.js, the kit, the screens, the
// computer facade) runs as it does in the product. What is checked is what the bot and the owner see: a screen starts with
// the first screen tool and not before, computer-server is reached with call 6 and the bridge with call 1, a typed secret
// is on no command line, two bots' screens are separate, a screen rests after 30 minutes unused, a kit that failed says its
// step, a newer kit is put on the PC once, and a PC that is away says so and is sent nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const ownPc = require('../lib/own-pc');
const ownPcKit = require('../lib/own-pc-kit');
const ownPcScreens = require('../lib/own-pc-screens');
const ownPcComputer = require('../lib/own-pc-computer');
const screensLib = require('../lib/computer-screens');
const S = require('../lib/computer-scripts');
const { connector } = require('./own-pc-helpers');

const b64 = (b) => Buffer.from(b).toString('base64');
const un = (s) => Buffer.from(s || '', 'base64');
const waitFor = async (fn, what) => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`Timed out: ${what}`); };
const VERSION = ownPcKit.versionOf();
const SECRET = 'hunter2-a-very-secret-value-0451';

// The PC: what the kit made of it, which screens and bridges run, and every call it got, in order.
// `early`: as botdot's own wiring has it (lib/bots.js): the PC's connection starts the setup, with no tool asking.
// `inUse`: whether the account's place is the own PC or a bot works there (lib/bots.js ownInUse): a PC linked and unused is
// given nothing. A test sets `s.use.on` to switch the place. `numbered`: bots that have a screen number already, as the facade finds them.
async function setup({ kit = 'ready', kitAfter = 'ready', looks = 0, early = false, inUse = true, numbered = [], calls = ['run', 'start', 'end', 'put', 'get', 'request', 'stream'] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-ownpc-screens-'));
  let computer = null;
  const pc = ownPc.create(dir, early ? { onChange: () => computer?.changed() } : {});
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => pc.accept(req, socket, head));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const key = (await pc.trade(pc.makeLine().code, null)).key;
  const sim = {
    calls: [], kit, kitAfter, installing: looks, files: new Map(), screens: new Set(), bridges: new Set(), bridgeDown: false,
    streams: [], secrets: [], proxyFails: false, kitStarts: 0, firewall: 'up', reloads: 0, endFails: false, restFails: false, failedStep: 'Camoufox (exit 1)', requests: [],
  };
  const answer = (c) => {
    sim.calls.push(c);
    if (c.op === 'run') {
      const out = (stdout = '', exit = 0) => ({ exit, stdout: b64(stdout), stderr: '', timedOut: false, truncated: false });
      if (c.argv[0] === 'sh' && String(c.argv[2]).includes('kit-failed')) {
        if (sim.installing > 0) { sim.installing -= 1; return out('installing\n'); }
        if (sim.kit === 'ready') return out(`version ${VERSION}\n`);
        if (sim.kit === 'failed') return out(`failed\n${sim.failedStep}\nthe log's last line\n`);
        return out('version old\n');
      }
      if (c.argv[2] === ownPcScreens.FIREWALL) {
        // The check of botdot's firewall table: 'up' passes, 'gone' is reloaded from /etc/botdot/screens.nft and passes, 'broken' fails.
        if (sim.firewall === 'broken') return out('', 1);
        if (sim.firewall === 'gone') { sim.firewall = 'up'; sim.reloads += 1; }
        return out();
      }
      if (c.argv[2] === S.REST_SCREEN) {
        if (sim.restFails) return out('', 1);
        sim.screens.delete(8100 + Number(c.argv[4])); // a rested screen is down
      }
      if (c.argv[2] === S.END_SCREEN) {
        if (sim.endFails) return out('', 1);
        sim.screens.delete(8100 + Number(c.argv[4])); // the desktop and the bridge of that number are gone
        sim.bridges.delete(`:${c.argv[4]}`);
      }
      if (c.argv[0] === '/usr/bin/python3' && c.argv[3] === S.TYPE_SECRET) {
        const payload = JSON.parse(un(c.stdin).toString());
        sim.secrets.push({ payload, user: c.user, socket: c.argv[4] });
        if (sim.proxyFails && payload.op === 'proxy') return out('{"ok":false,"error":"the proxy was refused"}\n');
        if (sim.bridgeDown) {
          if (typeof sim.bridgeDown === 'number') sim.bridgeDown -= 1; // a number: down for that many asks
          return out('{"ok":false,"down":true,"error":"Camoufox isn\'t open."}\n');
        }
        return out(`${JSON.stringify(payload.op === 'proxy' ? { ok: true, proxyTaken: true } : { ok: true, op: payload.op })}\n`);
      }
      return out();
    }
    if (c.op === 'put') { sim.files.set(c.path, un(c.data)); return { ok: true, done: true }; }
    if (c.op === 'start') {
      if (c.argv[0] === 'sh' && String(c.argv[1]).endsWith('/botdot-own-kit')) { sim.kitStarts += 1; sim.kit = sim.kitAfter; }
      if (c.argv.includes('/usr/bin/supervisord')) sim.screens.add(Number(c.env.API_PORT));
      if (c.argv.includes('/usr/local/bin/camoufox-browser')) sim.bridges.add(c.argv[c.argv.indexOf('--serve') + 1]);
      return { started: true };
    }
    if (c.op === 'end') return { ended: 0 };
    if (c.op === 'request') {
      sim.requests.push(c);
      if (!sim.screens.has(c.port)) return { error: 'it could not be reached: Connection refused' };
      return { status: 200, headers: {}, body: b64(JSON.stringify({ success: true, path: c.path })), truncated: false };
    }
    return { error: 'unknown' };
  };
  const dial = (extra = {}) => connector({ port: server.address().port, key, answer, stream: (call, st) => { sim.streams.push({ call, st }); st.on('half', () => st.half()); }, hello: { calls, ...extra } });
  let link = null;
  let t = 1_000_000;
  const clock = { now: () => t, tick: (ms) => { t += ms; } };
  const numbers = screensLib.create(dir);
  for (const id of numbered) numbers.of(id); // bots with a screen number and no entry of where it started: from before botdot kept one
  const use = { on: inUse };
  computer = ownPcComputer.create({ pc, nameOf: (id) => id, screens: numbers, sleep: async () => {}, now: clock.now, kitEarly: early, inUse: () => use.on });
  const stand = new Proxy({}, { get: (_o, name) => (...args) => { throw new Error(`the account's computer was asked: ${String(name)}`); } });
  const kinds = {}; // a bot's computer when it is not the own PC: a test sets `s.kinds.ann = 'linux'` to move it
  const facade = screensLib.facade(stand, numbers, { own: computer, kindOf: (id) => kinds[id] || 'own', now: clock.now, nameOf: (id) => id });
  const screenCalls = (op) => sim.calls.filter((c) => c.op === op);
  link = await dial();
  return {
    pc, computer, facade, sim, clock, dial, screenCalls, numbers, use, dir, kinds,
    get ws() { return link.ws; },
    set link(l) { link = l; },
    async done() { pc.close(); await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
const supervisorStarts = (s) => s.screenCalls('start').filter((c) => c.argv.includes('/usr/bin/supervisord'));

test('a screen starts on the bot\'s first screen tool and not before: its tools reach computer-server as call 6 and the bridge as call 1', async () => {
  const s = await setup();
  try {
    // Commands and files start no screen.
    await s.facade.runShell('ann', { command: 'echo hi' });
    assert.equal(supervisorStarts(s).length, 0);
    assert.deepEqual(await s.facade.screenState('ann'), { state: 'off' });

    const r = await s.facade.request('ann', '/cmd', { command: 'screenshot', params: {} });
    assert.equal(r.ok, true);
    assert.match(r.text, /"success":true/);
    const [sup] = supervisorStarts(s);
    assert.equal(sup.user, 'box');
    assert.equal(sup.cwd, '/');
    // The screen's own display and ports, as the account's computer has them (lib/screen-ports.js): seat 1 is display :11.
    assert.deepEqual({ ...sup.env }, { HOME: '/home/box', TZ: sup.env.TZ, SCREEN: '11', SCREEN_DISPLAY: ':11', VNC_PORT: '5911', NOVNC_PORT: '6111', API_PORT: '8111', WORKDIR: '/workspace/ann' });
    assert.deepEqual(sup.argv.slice(0, 5), ['/usr/bin/python3', '-I', '-c', S.REAPER, 'botdot-run']);
    assert.ok(sup.argv.includes('--screen') && sup.argv.includes('/etc/supervisor/botdot-screen.conf'));
    // Its browser's bridge, as the browser user, on the same display.
    const [bridge] = s.screenCalls('start').filter((c) => c.argv.includes('/usr/local/bin/camoufox-browser'));
    assert.equal(bridge.user, 'browser');
    assert.equal(bridge.env.DISPLAY, ':11');
    assert.equal(bridge.env.XDG_CACHE_HOME, '/opt/camoufox-cache');
    assert.deepEqual(bridge.argv.slice(-3), ['--serve', ':11', 'ann']);
    // computer-server: call 6 to its loopback port, the command in the body.
    const cmd = s.sim.requests.find((c) => c.path === '/cmd');
    assert.equal(cmd.port, 8111);
    assert.equal(cmd.method, 'POST');
    assert.deepEqual(JSON.parse(un(cmd.body).toString()), { command: 'screenshot', params: {} });
    assert.equal(cmd.socket, undefined);
    assert.deepEqual(await s.facade.screenState('ann'), { state: 'running' });

    // The browser's bridge is call 1: botdot's own helper as the browser user, the op on its stdin, the bridge's socket as its argument.
    const b = await s.facade.browserTool('ann', { op: 'snapshot' });
    assert.deepEqual(b, { ok: true, op: 'snapshot' });
    const helper = s.sim.secrets.at(-1);
    assert.equal(helper.user, 'browser');
    assert.equal(helper.socket, '/run/botdot-browser/bridge-11.sock');
    // A program with a window goes on the bot's screen, detached, as box.
    await s.facade.startProgram('ann', 'xfce4-terminal');
    const prog = s.screenCalls('start').at(-1);
    assert.equal(prog.user, 'box');
    assert.equal(prog.env.DISPLAY, ':11');
    assert.ok(prog.argv.includes('--keep') && prog.argv.includes('xfce4-terminal'));
    // A second tool starts nothing again.
    await s.facade.request('ann', '/cmd', { command: 'screenshot' });
    assert.equal(supervisorStarts(s).length, 1);
  } finally { await s.done(); }
});

test('a typed secret is on no command line: it is the stdin of the one call to the bridge', async () => {
  const s = await setup();
  try {
    await s.facade.typeSecret('ann', { op: 'type', site: 'example.com', field: 'password', value: SECRET, submit: false });
    const helper = s.sim.secrets.at(-1);
    assert.equal(helper.payload.value, SECRET);
    const hands = s.sim.calls.filter((c) => c.op === 'run' && c.stdin && un(c.stdin).toString().includes(SECRET));
    assert.equal(hands.length, 1, 'only the one call that hands it to the bridge carries it');
    for (const c of s.sim.calls) {
      assert.ok(!JSON.stringify(c.argv || []).includes(SECRET), `${c.op} has it in argv`);
      assert.ok(!JSON.stringify(c.env || {}).includes(SECRET), `${c.op} has it in its environment`);
    }
  } finally { await s.done(); }
});

test("two bots' screens are separate: each its own display, ports, bridge and folder", async () => {
  const s = await setup();
  try {
    await s.facade.request('ann', '/status');
    await s.facade.request('bob', '/status');
    const [a, b] = supervisorStarts(s);
    assert.deepEqual([a.env.SCREEN_DISPLAY, b.env.SCREEN_DISPLAY], [':11', ':12']);
    assert.deepEqual([a.env.API_PORT, b.env.API_PORT], ['8111', '8112']);
    assert.deepEqual([a.env.NOVNC_PORT, b.env.NOVNC_PORT], ['6111', '6112']);
    assert.deepEqual([a.env.WORKDIR, b.env.WORKDIR], ['/workspace/ann', '/workspace/bob']);
    assert.deepEqual([...s.sim.bridges].sort(), [':11', ':12']);
    // A tool of one reaches its own computer-server, and its own bridge.
    await s.facade.request('bob', '/cmd', { command: 'click' });
    assert.equal(s.sim.requests.at(-1).port, 8112);
    await s.facade.browserTool('bob', { op: 'snapshot' });
    assert.equal(s.sim.secrets.at(-1).socket, '/run/botdot-browser/bridge-12.sock');
    await s.facade.browserTool('ann', { op: 'snapshot' });
    assert.equal(s.sim.secrets.at(-1).socket, '/run/botdot-browser/bridge-11.sock');
  } finally { await s.done(); }
});

test('a screen rests after 30 minutes unused and starts again with its bot\'s next tool; a screen in use does not', async () => {
  const s = await setup();
  try {
    await s.facade.request('ann', '/status');
    await s.facade.request('bob', '/status');
    s.clock.tick(29 * 60_000);
    assert.deepEqual(await s.facade.restIdle(), []);
    await s.facade.request('bob', '/status'); // bob is used again
    s.clock.tick(2 * 60_000);
    const ended = await s.facade.restIdle();
    assert.deepEqual(ended, ['ann'], "only ann's screen was unused for 30 minutes");
    const rest = s.sim.calls.filter((c) => c.op === 'run' && c.argv[2] === S.REST_SCREEN);
    // The first two were the starts' own cleanups of what was left; the last is the rest of ann's screen, as root.
    const last = rest.at(-1);
    assert.equal(last.user, undefined, 'as root');
    assert.deepEqual(last.argv.slice(3), ['sh', '11', 'ann']);
    s.sim.screens.delete(8111);
    assert.deepEqual(await s.facade.screenState('ann'), { state: 'off' });
    await s.facade.request('ann', '/status');
    assert.equal(supervisorStarts(s).filter((c) => c.env.WORKDIR === '/workspace/ann').length, 2, 'started again');
  } finally { await s.done(); }
});

test('a screen of a PC that rebooted is started again by its bot\'s next tool', async () => {
  const s = await setup();
  try {
    await s.facade.request('ann', '/status');
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'the PC to go');
    s.sim.screens.clear();
    s.sim.bridges.clear();
    s.link = await s.dial();
    await s.facade.request('ann', '/status');
    assert.equal(supervisorStarts(s).length, 2);
  } finally { await s.done(); }
});

test('a kit that failed says its step to the bot, starts no screen, and is not put on the PC again at every tool', async () => {
  const s = await setup({ kit: 'old', kitAfter: 'failed' });
  try {
    await assert.rejects(s.facade.request('ann', '/status'), /failed at "Camoufox \(exit 1\)"/);
    assert.equal(supervisorStarts(s).length, 0);
    assert.equal(s.sim.kitStarts, 1);
    await assert.rejects(s.facade.browserTool('ann', { op: 'snapshot' }), /Camoufox/);
    await assert.rejects(s.facade.startProgram('ann', 'x'), /Camoufox/);
    assert.equal(s.sim.kitStarts, 1, 'once, not at each tool');
    // Its commands and files work all the same.
    assert.equal((await s.facade.runShell('ann', { command: 'echo hi' })).code, 0);
    // After a while a screen tool puts it there again; this time it succeeds.
    s.sim.kitAfter = 'ready';
    s.clock.tick(11 * 60_000);
    await s.facade.request('ann', '/status');
    assert.equal(s.sim.kitStarts, 2);
    assert.equal(supervisorStarts(s).length, 1);
  } finally { await s.done(); }
});

test("a newer kit is put on the PC once, with the repo's files, started detached as root, and not again for the next tool or connection", async () => {
  const s = await setup({ kit: 'old' });
  try {
    await s.facade.request('ann', '/status');
    assert.equal(s.sim.kitStarts, 1);
    const puts = s.screenCalls('put').filter((c) => c.path.startsWith('/opt/botdot/kit-src/'));
    assert.deepEqual(puts.map((c) => path.basename(c.path)).sort(), [...ownPcKit.FILES].sort());
    for (const c of puts) {
      assert.equal(c.user, undefined, 'as root');
      assert.deepEqual(s.sim.files.get(c.path), fs.readFileSync(path.join(__dirname, '..', 'deploy', 'desktop', path.basename(c.path))), `${c.path} is the repo's file`);
    }
    const [start] = s.screenCalls('start').filter((c) => c.argv[0] === 'sh');
    assert.deepEqual(start.argv, ['sh', '/opt/botdot/kit-src/botdot-own-kit', VERSION, '/opt/botdot/kit-src']);
    assert.equal(start.user, undefined);
    // The old marks are cleared before it starts, so a failure of the old kit is not read as this one's.
    const cleared = s.sim.calls.findIndex((c) => c.op === 'run' && c.argv[0] === 'rm' && c.argv.includes('/opt/botdot/kit-failed'));
    assert.ok(cleared >= 0 && cleared < s.sim.calls.indexOf(start));
    // The next tool, and the PC's next connection, find it there and put nothing.
    await s.facade.request('ann', '/cmd', { command: 'x' });
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'the PC to go');
    s.link = await s.dial();
    await s.facade.request('ann', '/cmd', { command: 'x' });
    assert.equal(s.sim.kitStarts, 1);
    assert.equal(s.screenCalls('put').filter((c) => c.path.startsWith('/opt/botdot/kit-src/')).length, puts.length);
  } finally { await s.done(); }
});

test("the PC's connection alone puts the kit there and starts it, so Settings says it is on its way and the first screen tool does not wait for it; a reconnection looks again and puts nothing", async () => {
  const s = await setup({ kit: 'old', early: true });
  try {
    await waitFor(() => s.sim.kitStarts === 1, 'the kit to be started by the connection alone');
    assert.deepEqual(s.screenCalls('put').map((c) => path.basename(c.path)).sort(), [...ownPcKit.FILES].sort());
    assert.equal(supervisorStarts(s).length, 0, 'no screen was started: only its kit');
    // The kit is ready once the check that follows its start has found it, not at the start itself: waited for.
    await waitFor(() => s.computer.kit.status().state === 'ready', 'the kit to be there, with no bot having asked for a tool');
    // The PC goes and dials again: its kit is looked at once more (it may have been changed while away), and is there.
    const looks = () => s.sim.calls.filter((c) => c.op === 'run' && c.argv[0] === 'sh' && String(c.argv[2]).includes('kit-failed')).length;
    const before = looks();
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'the PC to go');
    s.link = await s.dial();
    await waitFor(() => looks() > before, 'the kit to be looked at again after the reconnection');
    await waitFor(() => s.computer.kit.status().state === 'ready', 'the check after the reconnection to find the kit there');
    assert.equal(s.sim.kitStarts, 1, 'found there: not started again');
  } finally { await s.done(); }
});

test('a PC that is linked but not in use gets nothing: no setup as root, no kit, however often it connects', async () => {
  const s = await setup({ kit: 'old', early: true, inUse: false });
  try {
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(s.sim.calls.filter((c) => c.op === 'run'), [], 'no user box, no sudo line, no look at the kit');
    assert.equal(s.sim.kitStarts, 0);
    assert.deepEqual(s.screenCalls('put'), [], 'no file of the kit was sent');
    // It dials again: still nothing.
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'the PC to go');
    s.link = await s.dial();
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(s.sim.calls.filter((c) => c.op === 'run'), []);
    assert.equal(s.sim.kitStarts, 0);
  } finally { await s.done(); }
});

test("the place switched to the own PC while it is connected starts its setup and kit at once, once", async () => {
  const s = await setup({ kit: 'old', early: true, inUse: false });
  try {
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(s.sim.kitStarts, 0);
    s.use.on = true; // the owner chose the own PC as the account's place, or a bot's place is it
    s.computer.changed(); // what lib/bots.js does at the switch
    await waitFor(() => s.sim.kitStarts === 1, 'the kit to be started by the switch');
    assert.equal(s.sim.calls.filter((c) => c.op === 'run' && !c.user && c.argv[2] === ownPcComputer.PREPARE).length, 1, 'the PC was prepared');
    await waitFor(() => s.computer.kit.status().state === 'ready', 'the kit to be ready after the check that follows its start');
    // Said again, it starts nothing more: this connection is set up.
    s.computer.changed();
    s.computer.changed();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(s.sim.kitStarts, 1);
    assert.equal(s.sim.calls.filter((c) => c.op === 'run' && !c.user && c.argv[2] === ownPcComputer.PREPARE).length, 1);
  } finally { await s.done(); }
});

test('a connection while the PC is in use looks at the kit as before', async () => {
  const s = await setup({ kit: 'old', early: true, inUse: true });
  try {
    await waitFor(() => s.sim.kitStarts === 1, 'the kit to be started by the connection');
    assert.equal(s.sim.calls.filter((c) => c.op === 'run' && !c.user && c.argv[2] === ownPcComputer.PREPARE).length, 1);
  } finally { await s.done(); }
});

test('a connection that has no early kit starts nothing until a tool asks', async () => {
  const s = await setup({ kit: 'old' });
  try {
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(s.sim.kitStarts, 0);
    assert.deepEqual(s.sim.calls.filter((c) => c.op === 'run'), []);
  } finally { await s.done(); }
});

test('a tool that needs a screen while the kit is installing waits for it, and starts no second install', async () => {
  const s = await setup({ kit: 'ready', looks: 3 });
  try {
    const r = await s.facade.request('ann', '/status');
    assert.equal(r.ok, true);
    assert.equal(s.sim.kitStarts, 0, 'the one that was running is waited for');
    assert.equal(supervisorStarts(s).length, 1);
  } finally { await s.done(); }
});

test('a kit that stopped without finishing says so, and one still going after its time says that', async () => {
  const s = await setup({ kit: 'old', kitAfter: 'old' });
  try {
    await assert.rejects(s.facade.request('ann', '/status'), /stopped without finishing/);
  } finally { await s.done(); }
});

test('away: every screen tool says the PC is away, nothing is sent, and nothing is started elsewhere', async () => {
  const s = await setup();
  try {
    await s.facade.request('ann', '/status');
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'the PC to go');
    const before = s.sim.calls.length;
    for (const f of [() => s.facade.request('ann', '/cmd', {}), () => s.facade.typeSecret('ann', { op: 'type', value: SECRET }), () => s.facade.browserTool('ann', { op: 'snapshot' }), () => s.facade.startProgram('ann', 'x'), () => s.facade.ensure('ann')]) {
      await assert.rejects(f(), /Your own PC is away/);
    }
    assert.equal(s.sim.calls.length, before, 'nothing was sent to the PC');
    assert.deepEqual(await s.facade.screenState('ann'), { state: 'away' });
    assert.deepEqual(await s.facade.restIdle(), []);
  } finally { await s.done(); }
});

test("the bot's proxy is handed to its bridge, and its commands go through the forwarder; a proxy that can't be had stops them", async () => {
  const s = await setup();
  try {
    assert.deepEqual(await s.facade.setProxy('ann', { name: 'p', server: 'x', user: 'u', pass: 'p4ss' }), { ok: true });
    const got = s.sim.secrets.at(-1);
    assert.equal(got.payload.op, 'proxy');
    assert.equal(got.payload.proxy.pass, 'p4ss');
    assert.equal(got.user, 'browser');
    // No screen was started for it.
    assert.equal(supervisorStarts(s).length, 0);
    await s.facade.runShell('ann', { command: 'curl x', proxied: true });
    assert.equal(s.sim.calls.filter((c) => c.op === 'run').at(-1).env.HTTPS_PROXY, 'http://127.0.0.1:47311');
  } finally { await s.done(); }
});

test("a proxy that can't be had because the screen setup failed stops the bot's commands, and without a proxy there is nothing to take away", async () => {
  const s = await setup({ kit: 'old', kitAfter: 'failed' });
  try {
    const r = await s.facade.setProxy('bob', { name: 'p' });
    assert.equal(r.ok, false);
    assert.match(r.error, /failed at "Camoufox/);
    assert.doesNotMatch(r.error, /commands and files work/, 'a bot with a proxy is not told its commands work');
    assert.match(r.error, /your commands can't run until it is fixed/);
    s.sim.kit = 'failed';
    assert.deepEqual(await s.facade.setProxy('bob', null), { ok: true });
    assert.equal(s.sim.secrets.length, 0, 'no proxy was handed to a bridge that is not there');
  } finally { await s.done(); }
});

test("a screen that starts for a bot with no proxy handed to it takes a proxy file left on its number away first; its own proxy stays", async () => {
  const s = await setup();
  try {
    const rms = () => s.sim.calls.filter((c) => c.op === 'run' && c.argv[0] === 'rm' && c.argv[3] === '/home/browser/proxy-11.json');
    const bridgeStarts = () => s.sim.calls.filter((c) => c.op === 'start' && c.argv.includes('/usr/local/bin/camoufox-browser'));
    await s.facade.request('ann', '/status');
    assert.equal(rms().length, 1, "ann's screen started with the file taken away");
    assert.equal(rms()[0].user, 'browser');
    assert.ok(s.sim.calls.indexOf(rms()[0]) < s.sim.calls.indexOf(bridgeStarts()[0]), 'before the bridge reads it');
    // A bot whose proxy was handed to its bridge before its screen starts keeps it.
    s.clock.tick(31 * 60_000);
    await s.facade.restIdle();
    assert.deepEqual(await s.facade.setProxy('ann', { name: 'p', server: 'x', user: 'u', pass: 'p4ss' }), { ok: true });
    await s.facade.request('ann', '/status');
    assert.equal(rms().length, 1, 'its own proxy file is left alone');
  } finally { await s.done(); }
});

// The PC reconnects in the middle of a run (it rebooted): the run's proxy was handed to the bridge once, as the run started, and the
// new connection's bridge knows nothing of it. A bot with a proxy never goes out without it (ADR 171, review of #2135).
const proxyHands = (s) => s.sim.secrets.filter((x) => x.payload.op === 'proxy');
const proxyFileRms = (s) => s.sim.calls.filter((c) => c.op === 'run' && c.argv[0] === 'rm' && c.argv[3] === '/home/browser/proxy-11.json');
async function pcReboots(s) {
  s.ws.close();
  await waitFor(() => !s.pc.connected(), 'the PC to go');
  s.sim.screens.clear();
  s.sim.bridges.clear();
  s.link = await s.dial();
}
const PROXY = { name: 'p', server: 'x', user: 'u', pass: 'p4ss' };

test("no proxy for a bot whose bridge seemed down takes its file away and asks it again, so one that was starting drops the proxy it read (#2320)", async () => {
  const s = await setup();
  try {
    await s.facade.request('ann', '/status');
    const before = proxyHands(s).length;
    const rms = proxyFileRms(s).length;
    s.sim.bridgeDown = 1; // starting: not listening yet as it is first asked
    assert.deepEqual(await s.facade.setProxy('ann', null), { ok: true });
    assert.equal(proxyFileRms(s).length, rms + 1, 'its file is taken away');
    const hands = proxyHands(s).slice(before);
    assert.equal(hands.length, 2, 'and the bridge is asked again after');
    assert.equal(hands[1].payload.proxy, null);
  } finally { await s.done(); }
});

test("a bot with a proxy whose PC reconnects: its next screen tool hands the proxy to the new bridge, and its proxy file is not taken away", async () => {
  const s = await setup();
  try {
    assert.deepEqual(await s.facade.setProxy('ann', PROXY), { ok: true });
    await s.facade.request('ann', '/status');
    assert.equal(proxyHands(s).length, 1);
    assert.equal(proxyFileRms(s).length, 0);
    await pcReboots(s);
    await s.facade.request('ann', '/status');
    assert.equal(supervisorStarts(s).length, 2, 'the screen started again');
    assert.equal(proxyFileRms(s).length, 0, "the bot's own proxy file stays");
    const hands = proxyHands(s);
    assert.equal(hands.length, 2, 'handed again, without applyProxy running');
    assert.equal(hands[1].payload.proxy.pass, 'p4ss');
    assert.equal(hands[1].user, 'browser');
    const bridgeStart = s.screenCalls('start').filter((c) => c.argv.includes('/usr/local/bin/camoufox-browser')).at(-1);
    assert.ok(s.sim.calls.indexOf(bridgeStart) < s.sim.calls.findLastIndex((c) => c.op === 'run' && c.argv[3] === S.TYPE_SECRET), 'handed after the bridge started');
    // Handed on this connection: a second tool hands nothing more.
    await s.facade.request('ann', '/status');
    assert.equal(proxyHands(s).length, 2);
  } finally { await s.done(); }
});

test('a bot without a proxy, or whose proxy was taken away, still gets a clean proxy file when its screen starts on a new connection', async () => {
  const s = await setup();
  try {
    await s.facade.request('ann', '/status'); // never given one
    assert.equal(proxyFileRms(s).length, 1);
    assert.deepEqual(await s.facade.setProxy('ann', PROXY), { ok: true });
    assert.deepEqual(await s.facade.setProxy('ann', null), { ok: true });
    await pcReboots(s);
    await s.facade.request('ann', '/status');
    assert.equal(proxyFileRms(s).length, 2, 'taken away again');
    assert.equal(proxyHands(s).filter((x) => x.payload.proxy).length, 1, 'no proxy handed again');
  } finally { await s.done(); }
});

test("a proxy that can't be handed to the new bridge fails the screen tool with its reason, and the next tool tries again", async () => {
  const s = await setup();
  try {
    assert.deepEqual(await s.facade.setProxy('ann', PROXY), { ok: true });
    await s.facade.request('ann', '/status');
    await pcReboots(s);
    s.sim.proxyFails = true;
    await assert.rejects(s.facade.request('ann', '/status'), /proxy was refused/);
    await assert.rejects(s.facade.browserTool('ann', { op: 'snapshot' }), /proxy was refused/);
    assert.equal(s.sim.secrets.filter((x) => x.payload.op === 'snapshot').length, 0, 'no browser call went out without its proxy');
    s.sim.proxyFails = false;
    const r = await s.facade.request('ann', '/status');
    assert.equal(r.ok, true);
    assert.equal(proxyFileRms(s).length, 0);
  } finally { await s.done(); }
});

// A bridge that setProxy starts is the facade's to end, as a screen is (#2124 review): a proxied bot that only runs commands has no
// screen, but its bridge's forwarder is signed into the account's proxy and /home/browser/proxy-<n>.json holds the login.
const droppedFiles = (s) => s.sim.calls.filter((c) => c.op === 'run' && c.argv[2] === ownPcScreens.DROP_PROXY_FILE && c.argv[4] === '11');
const restRuns = (s) => s.sim.calls.filter((c) => c.op === 'run' && c.argv[2] === S.REST_SCREEN && c.argv[4] === '11');
async function proxiedCommandsOnly(s) {
  assert.deepEqual(await s.facade.setProxy('ann', PROXY), { ok: true });
  await s.facade.runShell('ann', { command: 'curl x', proxied: true });
  assert.equal(supervisorStarts(s).length, 0, 'no screen was ever started');
  assert.equal(restRuns(s).length, 0);
}

test("a proxied bot that only runs commands, and then moves off the PC: its bridge ends there and its proxy file is removed", async () => {
  const s = await setup();
  try {
    await proxiedCommandsOnly(s);
    assert.equal(await s.facade.leave('ann'), false, 'it is still on the PC');
    s.kinds.ann = 'linux';
    assert.equal(await s.facade.leave('ann'), true);
    assert.equal(restRuns(s).length, 1, 'REST_SCREEN ran on the PC, where the bridge and its forwarder are');
    assert.equal(droppedFiles(s).length, 1, 'and its proxy file is taken away');
    assert.ok(s.sim.calls.indexOf(droppedFiles(s)[0]) > s.sim.calls.indexOf(restRuns(s)[0]), 'after the bridge stopped');
    assert.equal(await s.facade.leave('ann'), false, 'ended once');
  } finally { await s.done(); }
});

test("a proxied bot that only runs commands: removing the PC ends its bridge and takes its proxy file away", async () => {
  const s = await setup();
  try {
    await proxiedCommandsOnly(s);
    assert.deepEqual(await s.facade.endOwnScreens(), ['ann']);
    assert.equal(restRuns(s).length, 1);
    assert.equal(droppedFiles(s).length, 1);
    assert.deepEqual(await s.facade.endOwnScreens(), [], 'ended once');
  } finally { await s.done(); }
});

test("a proxied bot that only runs commands rests after 30 minutes unused, and its commands keep its bridge from resting", async () => {
  const s = await setup();
  try {
    await proxiedCommandsOnly(s);
    s.clock.tick(20 * 60_000);
    await s.facade.runShell('ann', { command: 'curl y', proxied: true });
    s.clock.tick(20 * 60_000);
    assert.deepEqual(await s.facade.restIdle(), [], '20 minutes since its last proxied command');
    s.clock.tick(11 * 60_000);
    assert.deepEqual(await s.facade.restIdle(), ['ann']);
    assert.equal(restRuns(s).length, 1);
    assert.equal(droppedFiles(s).length, 1);
    // Its next run gives the proxy again, and the bridge it starts is the facade's again.
    assert.deepEqual(await s.facade.setProxy('ann', PROXY), { ok: true });
    assert.equal(proxyHands(s).length, 2);
    s.clock.tick(31 * 60_000);
    assert.deepEqual(await s.facade.restIdle(), ['ann']);
  } finally { await s.done(); }
});

test("a bridge that is rested and its screen started again gets the proxy again, as its proxy file is gone", async () => {
  const s = await setup();
  try {
    assert.deepEqual(await s.facade.setProxy('ann', PROXY), { ok: true });
    await s.facade.request('ann', '/status');
    s.clock.tick(31 * 60_000);
    assert.deepEqual(await s.facade.restIdle(), ['ann']);
    assert.equal(droppedFiles(s).length, 1);
    await s.facade.request('ann', '/status');
    assert.equal(proxyHands(s).length, 2, 'handed to the new bridge');
    assert.equal(proxyFileRms(s).length, 0, "the bot's own proxy is not taken away");
  } finally { await s.done(); }
});

// A proxied command is handed the proxy first, on the connection it runs on (review of #2135): the run's proxy was handed to the
// bridge once, as the run started, and a PC that reconnects or a bridge that rests mid-run leaves the forwarder of its commands gone.
const commandRuns = (s, text) => s.sim.calls.filter((c) => c.op === 'run' && c.user === 'box' && c.argv.at(-1) === text);

test("a proxied command after the PC reconnects hands the proxy to the new bridge first, then runs through the forwarder", async () => {
  const s = await setup();
  try {
    assert.deepEqual(await s.facade.setProxy('ann', PROXY), { ok: true });
    assert.equal((await s.facade.runShell('ann', { command: 'curl x', proxied: true })).code, 0);
    assert.equal(proxyHands(s).length, 1, 'handed once on this connection, not again for a command');
    await pcReboots(s);
    const r = await s.facade.runShell('ann', { command: 'curl y', proxied: true });
    assert.equal(r.code, 0);
    const hands = proxyHands(s);
    assert.equal(hands.length, 2, 'handed again, with applyProxy not run');
    assert.equal(hands[1].payload.proxy.pass, 'p4ss');
    const [ran] = commandRuns(s, 'curl y');
    assert.equal(ran.env.HTTPS_PROXY, 'http://127.0.0.1:47311');
    const bridgeStart = s.screenCalls('start').filter((c) => c.argv.includes('/usr/local/bin/camoufox-browser')).at(-1);
    assert.ok(s.sim.calls.indexOf(bridgeStart) < s.sim.calls.indexOf(ran) && s.sim.calls.indexOf(s.sim.calls.findLast((c) => c.op === 'run' && c.argv[3] === S.TYPE_SECRET)) < s.sim.calls.indexOf(ran), 'the bridge was started and given the proxy before the command ran');
    assert.equal(supervisorStarts(s).length, 0, 'no screen was started for it');
    await s.facade.runShell('ann', { command: 'curl z', proxied: true });
    assert.equal(proxyHands(s).length, 2, 'a second command on the same connection hands nothing more');
    // A command with no proxy hands nothing and needs no bridge.
    await s.facade.runShell('ann', { command: 'echo plain' });
    assert.equal(proxyHands(s).length, 2);
  } finally { await s.done(); }
});

test("a proxied command after its bridge rested hands the proxy again, and runs", async () => {
  const s = await setup();
  try {
    assert.deepEqual(await s.facade.setProxy('ann', PROXY), { ok: true });
    await s.facade.runShell('ann', { command: 'curl x', proxied: true });
    s.clock.tick(31 * 60_000);
    assert.deepEqual(await s.facade.restIdle(), ['ann']);
    assert.equal(droppedFiles(s).length, 1);
    const r = await s.facade.runShell('ann', { command: 'curl y', proxied: true });
    assert.equal(r.code, 0);
    assert.equal(proxyHands(s).length, 2, 'handed to the bridge that starts again');
    assert.equal(commandRuns(s, 'curl y').length, 1);
    s.clock.tick(31 * 60_000);
    assert.deepEqual(await s.facade.restIdle(), ['ann'], 'and it is tracked again, so it rests again');
  } finally { await s.done(); }
});

test("a proxied command whose proxy can't be handed again fails with the reason, runs nothing, and the next one tries again", async () => {
  const s = await setup();
  try {
    assert.deepEqual(await s.facade.setProxy('ann', PROXY), { ok: true });
    await s.facade.runShell('ann', { command: 'curl x', proxied: true });
    await pcReboots(s);
    s.sim.proxyFails = true;
    const r = await s.facade.runShell('ann', { command: 'curl y', proxied: true });
    assert.equal(r.code, null);
    assert.match(r.error, /proxy was refused/);
    assert.equal(commandRuns(s, 'curl y').length, 0, 'the command did not run, not even without the proxy');
    s.sim.proxyFails = false;
    assert.equal((await s.facade.runShell('ann', { command: 'curl y', proxied: true })).code, 0);
    assert.equal(commandRuns(s, 'curl y').length, 1);
    // The PC away: said, and nothing sent.
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'the PC to go');
    const before = s.sim.calls.length;
    const away = await s.facade.runShell('ann', { command: 'curl w', proxied: true });
    assert.match(away.error, /Your own PC is away/);
    assert.equal(s.sim.calls.length, before);
  } finally { await s.done(); }
});

test("a proxied command of a bot whose proxy was never handed to the PC in this process does not run: botdot does not know what to sign into", async () => {
  const s = await setup();
  try {
    const r = await s.facade.runShell('ann', { command: 'curl x', proxied: true });
    assert.equal(r.code, null);
    assert.match(r.error, /proxy/i);
    assert.equal(commandRuns(s, 'curl x').length, 0);
  } finally { await s.done(); }
});

test("a bot that clears its proxy has nothing to track, and a proxy that can't be had still leaves its bridge to end", async () => {
  const s = await setup();
  try {
    assert.deepEqual(await s.facade.setProxy('ann', null), { ok: true });
    s.clock.tick(31 * 60_000);
    assert.deepEqual(await s.facade.restIdle(), []);
    s.sim.proxyFails = true;
    assert.equal((await s.facade.setProxy('ann', PROXY)).ok, false);
    s.clock.tick(31 * 60_000);
    assert.deepEqual(await s.facade.restIdle(), ['ann'], 'the bridge may be running with the login');
  } finally { await s.done(); }
});

test('a bridge that is down is started again, once, and the tool says so', async () => {
  const s = await setup();
  try {
    await s.facade.request('ann', '/status');
    const starts = () => s.screenCalls('start').filter((c) => c.argv.includes('/usr/local/bin/camoufox-browser')).length;
    const before = starts();
    s.sim.bridgeDown = true;
    const r = await s.facade.browserTool('ann', { op: 'snapshot' });
    assert.equal(r.ok, false);
    assert.match(r.error, /started it again/);
    assert.equal(starts(), before + 1);
  } finally { await s.done(); }
});

test("a deleted bot's screen ends on the PC and its number is free", async () => {
  const s = await setup();
  try {
    await s.facade.request('ann', '/status');
    await s.facade.free('ann');
    const end = s.sim.calls.filter((c) => c.op === 'run' && c.argv[2] === S.END_SCREEN).at(-1);
    assert.deepEqual(end.argv.slice(3), ['sh', '11', 'ann']);
    assert.equal(s.numbers.has('ann'), false);
  } finally { await s.done(); }
});

// A bot deleted while the PC is away leaves its screen there: the number is not given out again before END_SCREEN has run
// on the PC (a bridge of the old bot may still run, and its proxy file and profile are there).
test("a bot deleted while the PC is away: its number is held, END_SCREEN runs on the PC's next connection, and the next bot with that number starts clean", async () => {
  const s = await setup({ early: true });
  try {
    await s.facade.request('ann', '/status'); // ann has seat 1, display :11
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'the PC to go');
    const ends = () => s.sim.calls.filter((c) => c.op === 'run' && c.argv[2] === S.END_SCREEN);
    await s.facade.free('ann');
    assert.equal(ends().length, 0, 'the PC was away: nothing could be ended');
    assert.equal(s.numbers.has('ann'), false);
    assert.deepEqual(s.numbers.held(), [{ bot: 'ann', screen: 1 }]);
    // A bot that needs a screen meanwhile gets another number, not the one the old screen is still on.
    assert.equal(s.numbers.of('bob'), 2);
    // botdot starts again meanwhile: the end is still owed.
    assert.deepEqual(screensLib.create(s.dir).held(), [{ bot: 'ann', screen: 1 }]);

    // The PC is back: its old bot's screen ends there first, then the number is free.
    s.link = await s.dial();
    await waitFor(() => ends().length === 1, 'END_SCREEN to run on the reconnected PC');
    assert.deepEqual(ends()[0].argv.slice(3), ['sh', '11', 'ann']);
    assert.equal(ends()[0].user, undefined, 'as root, as every end of a screen');
    await waitFor(() => s.numbers.held().length === 0, 'the number to be released');
    // The next bot given number 1 starts a clean screen: the old one was ended before it was started.
    assert.equal(s.numbers.of('carol'), 1);
    await s.facade.request('carol', '/status');
    const calls = s.sim.calls;
    const endAt = calls.indexOf(ends()[0]);
    const startAt = calls.findIndex((c) => c.op === 'start' && c.env?.SCREEN === '11' && c.env?.WORKDIR === '/workspace/carol');
    assert.ok(endAt >= 0 && startAt > endAt, 'END_SCREEN of the old bot came before the new screen started');
    assert.equal(ends().length, 1, 'ended once');
    assert.deepEqual([...s.sim.bridges], [':11'], "carol's bridge is the only one on that display");
  } finally { await s.done(); }
});

test("a bot deleted while the PC is there but its end fails is held too, and the next connection ends it", async () => {
  const s = await setup({ early: true });
  try {
    await s.facade.request('ann', '/status');
    const ends = () => s.sim.calls.filter((c) => c.op === 'run' && c.argv[2] === S.END_SCREEN);
    s.sim.endFails = true;
    await s.facade.free('ann');
    assert.equal(ends().length, 1);
    assert.deepEqual(s.numbers.held(), [{ bot: 'ann', screen: 1 }]);
    assert.equal(s.numbers.of('bob'), 2, 'not the number whose end failed');
    s.sim.endFails = false;
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'the PC to go');
    s.link = await s.dial();
    await waitFor(() => s.numbers.held().length === 0, 'the owed end to run');
    assert.equal(ends().length, 2);
    assert.equal(s.numbers.of('carol'), 1);
  } finally { await s.done(); }
});

// A rest or a move while the PC is away leaves the screen there: botdot keeps the rest it owes (computer-screens-owed.json), and
// runs it on the PC's next connection, or before a screen starts, so nothing stays signed into the bot's proxy (review of #2135).
// The rests that ran since `s.mark` (a screen that starts runs a rest first, to end what an earlier start left).
const rests = (s) => s.sim.calls.slice(s.mark || 0).filter((c) => c.op === 'run' && c.argv[2] === S.REST_SCREEN && c.argv[4] === '11');
async function awayWithScreen(s) {
  await s.facade.request('ann', '/status'); // ann has seat 1, display :11
  s.mark = s.sim.calls.length;
  s.ws.close();
  await waitFor(() => !s.pc.connected(), 'the PC to go');
}

test("a screen rested after 30 minutes while the PC is away is owed its rest, which runs on the PC's next connection", async () => {
  const s = await setup({ early: true });
  try {
    await awayWithScreen(s);
    s.clock.tick(31 * 60_000);
    await s.facade.restIdle();
    assert.equal(rests(s).length, 0, 'the PC was away: nothing could be rested');
    assert.deepEqual(s.numbers.owed(), [{ bot: 'ann', screen: 1 }], 'the rest is owed');
    assert.deepEqual(screensLib.create(s.dir).owed(), [{ bot: 'ann', screen: 1 }], "and a restart of botdot keeps it");
    s.link = await s.dial();
    await waitFor(() => rests(s).length === 1, 'REST_SCREEN to run on the reconnected PC');
    assert.equal(rests(s)[0].user, undefined, 'as root, as every end of a screen');
    await waitFor(() => s.numbers.owed().length === 0, 'the rest to be paid');
    await waitFor(() => droppedFiles(s).length === 1, "the proxy file to be taken away");
    await s.facade.restIdle();
    assert.equal(rests(s).length, 1, 'rested once');
  } finally { await s.done(); }
});

test("a bot moved off the PC while it is away: its screen there is owed its rest and not forgotten, and the next connection rests it", async () => {
  const s = await setup({ early: true });
  try {
    await awayWithScreen(s);
    s.kinds.ann = 'linux';
    assert.equal(await s.facade.leave('ann'), true);
    assert.equal(rests(s).length, 0);
    assert.deepEqual(s.numbers.owed(), [{ bot: 'ann', screen: 1 }]);
    s.link = await s.dial();
    await waitFor(() => rests(s).length === 1, 'REST_SCREEN to run on the reconnected PC');
    await waitFor(() => s.numbers.owed().length === 0, 'the rest to be paid');
    assert.equal(droppedFiles(s).length, 1);
  } finally { await s.done(); }
});

test("a bridge of a bot that only runs commands, rested or moved while the PC is away, is rested on the next connection too", async () => {
  const s = await setup({ early: true });
  try {
    await proxiedCommandsOnly(s);
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'the PC to go');
    s.clock.tick(31 * 60_000);
    await s.facade.restIdle();
    assert.equal(rests(s).length, 0, 'the PC was away');
    assert.deepEqual(s.numbers.owed(), [{ bot: 'ann', screen: 1 }]);
    s.link = await s.dial();
    await waitFor(() => rests(s).length === 1 && droppedFiles(s).length === 1, 'its bridge to be rested and its proxy file taken away');
  } finally { await s.done(); }
});

test("a rest that is owed does not end a screen that its bot starts on the new connection: it runs before the screen starts, never after", async () => {
  const s = await setup(); // no early start: the bot's own tool is the first thing on the new connection
  try {
    await awayWithScreen(s);
    s.clock.tick(31 * 60_000);
    await s.facade.restIdle();
    assert.deepEqual(s.numbers.owed(), [{ bot: 'ann', screen: 1 }]);
    s.link = await s.dial();
    await s.facade.request('ann', '/status');
    const lastStart = s.sim.calls.findLastIndex((c) => c.op === 'start' && c.env?.SCREEN === '11');
    assert.ok(lastStart >= s.mark, 'the screen started again');
    assert.ok(s.sim.calls.indexOf(rests(s)[0]) < lastStart, 'the rest ran before the new screen started');
    assert.equal(s.sim.calls.slice(lastStart).filter((c) => c.argv?.[2] === S.REST_SCREEN).length, 0, 'and none after it');
    assert.deepEqual(s.numbers.owed(), []);
    // Later calls do not run it again over the live screen.
    const ran = rests(s).length;
    await s.facade.request('ann', '/status');
    assert.equal(rests(s).length, ran);
    assert.deepEqual(await s.facade.screenState('ann'), { state: 'running' });
  } finally { await s.done(); }
});

test("a bot deleted while its rest is owed: the end (END_SCREEN) holds its number, and the rest is no longer owed", async () => {
  const s = await setup({ early: true });
  try {
    await awayWithScreen(s);
    s.clock.tick(31 * 60_000);
    await s.facade.restIdle();
    assert.equal(s.numbers.owed().length, 1);
    await s.facade.free('ann');
    assert.deepEqual(s.numbers.owed(), []);
    assert.deepEqual(s.numbers.held(), [{ bot: 'ann', screen: 1 }]);
    s.link = await s.dial();
    await waitFor(() => s.numbers.held().length === 0, 'the held end to run');
    assert.equal(s.sim.calls.filter((c) => c.op === 'run' && c.argv[2] === S.END_SCREEN).length, 1);
    assert.equal(rests(s).length, 0, 'no rest in its place');
  } finally { await s.done(); }
});

test("a rest that fails with the PC there is owed too, and the next connection runs it", async () => {
  const s = await setup({ early: true });
  try {
    await s.facade.request('ann', '/status');
    s.clock.tick(31 * 60_000);
    s.mark = s.sim.calls.length;
    s.sim.restFails = true;
    await s.facade.restIdle();
    assert.equal(rests(s).length, 1, 'it was tried');
    s.sim.restFails = false;
    assert.deepEqual(s.numbers.owed(), [{ bot: 'ann', screen: 1 }]);
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'the PC to go');
    s.link = await s.dial();
    await waitFor(() => s.numbers.owed().length === 0, 'the rest to run');
    assert.equal(rests(s).length, 2, 'tried again on the new connection');
  } finally { await s.done(); }
});

test('a bot deleted while the PC is there ends at once and its number is free', async () => {
  const s = await setup({ early: true });
  try {
    await s.facade.request('ann', '/status');
    await s.facade.free('ann');
    assert.deepEqual(s.numbers.held(), []);
    assert.equal(s.numbers.of('bob'), 1);
  } finally { await s.done(); }
});

test('a connector too old for call 6 says so at once: no screen is started, and the owner is told to run the line again', async () => {
  const s = await setup({ calls: ['run', 'start', 'end', 'put', 'get'] });
  try {
    for (let i = 0; i < 2; i++) await assert.rejects(s.facade.ensure('ann'), /older than this botdot needs/);
    await assert.rejects(s.facade.request('ann', '/cmd', {}), /older than this botdot needs/);
    assert.equal(supervisorStarts(s).length, 0, 'no desktop started on the PC');
  } finally { await s.done(); }
});

// Ending or resting a screen never sets a PC up (#2124 review, ADR 332): a PC that is linked and used by no bot gets no user
// `box` with sudo and no kit from the end of a screen whose place is not known, which the facade ends on both computers.
const setsUp = (s) => s.sim.calls.filter((c) => c.op === 'put' || c.op === 'start' || (c.op === 'run' && (/useradd|visudo/.test(String(c.argv?.[2])) || String(c.argv?.[2]).includes('kit-failed'))));
test('a screen of no known place that is rested or ended sets up no PC that no bot uses: no user box, no kit', async () => {
  const s = await setup({ inUse: false, early: true, kit: 'none', numbered: ['ann'] });
  try {
    // A bot of the account's computer (kindOf says "own" in this harness, so the facade is told the bot is elsewhere) uses its screen.
    const facade = screensLib.facade(new Proxy({ screenState: async () => ({ state: 'off' }) }, { get: (o, name) => o[name] || (async () => ({ ok: true, text: '{}' })) }), s.numbers, { own: s.computer, kindOf: () => 'linux', now: s.clock.now, nameOf: (id) => id });
    await new Promise((r) => setTimeout(r, 100));
    await facade.request('ann', '/cmd', {}).catch(() => {}); // begin(): the screen's place is unknown, so it is ended on the PC too
    await new Promise((r) => setTimeout(r, 200));
    s.clock.tick(31 * 60_000);
    await facade.restIdle();
    await facade.endOwnScreens();
    await s.computer.restScreen('ann');
    await s.computer.freeScreen('ann');
    assert.deepEqual(setsUp(s).map((c) => c.op), [], 'nothing was set up on the PC');
    assert.equal(s.sim.kitStarts, 0);
    // What was sent are the ends alone (and the removal of a proxy file), as root.
    const runs = s.screenCalls('run');
    assert.ok(runs.length > 0 && runs.every((c) => c.argv[2] === S.REST_SCREEN || c.argv[2] === S.END_SCREEN || c.argv[2] === ownPcScreens.DROP_PROXY_FILE), runs.map((c) => String(c.argv?.[2]).slice(0, 40)).join(' | '));
    assert.ok(runs.every((c) => !c.user));
  } finally { await s.done(); }
});

test('the end of a screen on a PC that is away says so and sends nothing', async () => {
  const s = await setup({ inUse: false });
  try {
    s.ws.close();
    await waitFor(() => !s.pc.connected(), 'the PC to be away');
    const before = s.sim.calls.length;
    await s.computer.restScreen('ann'); // away: nothing to end
    await assert.rejects(() => s.computer.freeScreen('ann'), /away/i);
    assert.equal(s.sim.calls.length, before);
  } finally { await s.done(); }
});

// A server that never linked a PC (or whose PC was removed) has nothing on it to end: a deleted bot whose screen's place is unknown
// (it has a number from before botdot kept one) is ended on every computer it could be on, and the own PC's end must not read
// "no PC" as "couldn't be ended", or its number is held for a connection that never comes and 89 deletes use up every screen.
test('a bot of unknown place deleted when no PC is linked: its number is free again, not held', async () => {
  const s = await setup({ inUse: false, numbered: ['ann'] });
  try {
    await s.pc.remove(); // no PC is linked now
    assert.equal(s.pc.status().linked, false);
    const before = s.sim.calls.length;
    const facade = screensLib.facade(new Proxy({ screenState: async () => ({ state: 'off' }) }, { get: (o, name) => o[name] || (async () => ({ ok: true, text: '{}' })) }), s.numbers, { own: s.computer, kindOf: () => 'linux', now: s.clock.now, nameOf: (id) => id });
    await facade.free('ann');
    assert.deepEqual(s.numbers.held(), [], 'no number is held for a PC that is not there');
    assert.equal(s.numbers.has('ann'), false);
    assert.equal(s.numbers.of('bob'), 1, 'the number is given out again');
    assert.equal(s.sim.calls.length, before, 'nothing was sent');
    // Resting, leaving and the removal of a PC owe nothing either.
    await s.numbers.of('carol');
    await s.computer.restScreen('carol');
    await s.computer.freeScreen('carol');
    assert.deepEqual(s.numbers.owed(), []);
    assert.deepEqual(s.numbers.held(), []);
  } finally { await s.done(); }
});

// botdot's firewall table is checked before every start of a screen's services (#2124 review): the owner's own `nft -f` or a stop of
// nftables takes it away while the kit is still known to be on the PC, and a screen must never start without it (ADR 332).
const firewallRuns = (s) => s.sim.calls.filter((c) => c.op === 'run' && c.argv[2] === ownPcScreens.FIREWALL);
const startsOf = (s) => s.screenCalls('start').filter((c) => c.argv.includes('/usr/bin/supervisord') || c.argv.includes('/usr/local/bin/camoufox-browser'));

test("a screen does not start while botdot's firewall table is gone and can't be loaded again: the tool fails with the reason, nothing starts, and the next tool tries again", async () => {
  const s = await setup();
  try {
    s.sim.firewall = 'broken';
    await assert.rejects(s.facade.request('ann', '/status'), /firewall table for the screens/);
    await assert.rejects(s.facade.browserTool('ann', { op: 'snapshot' }), /firewall table for the screens/);
    await assert.rejects(s.facade.startProgram('ann', 'xfce4-terminal'), /firewall table for the screens/);
    assert.equal(startsOf(s).length, 0, 'neither the desktop nor the bridge was started');
    assert.equal(s.sim.screens.size, 0);
    assert.equal(s.sim.bridges.size, 0);
    assert.ok(firewallRuns(s).length >= 3, 'asked again at each tool, never cached');
    // The owner fixed it: the next tool starts the screen.
    s.sim.firewall = 'up';
    const r = await s.facade.request('ann', '/status');
    assert.equal(r.ok, true);
    assert.equal(supervisorStarts(s).length, 1);
  } finally { await s.done(); }
});

test("a screen that starts after botdot's firewall table was taken away loads it again from /etc/botdot/screens.nft first", async () => {
  const s = await setup();
  try {
    s.sim.firewall = 'gone';
    const r = await s.facade.request('ann', '/status');
    assert.equal(r.ok, true);
    assert.equal(s.sim.reloads, 1);
    const check = s.sim.calls.findIndex((c) => c.op === 'run' && c.argv[2] === ownPcScreens.FIREWALL);
    const first = s.sim.calls.findIndex((c) => c.op === 'start' && (c.argv.includes('/usr/bin/supervisord') || c.argv.includes('/usr/local/bin/camoufox-browser')));
    assert.ok(check >= 0 && first > check, 'the table was checked before the first start');
    const call = firewallRuns(s)[0];
    assert.equal(call.user, undefined, 'as root: no user is given');
  } finally { await s.done(); }
});

test("a bridge that is started again, or started for a proxy, is not started while the firewall table is gone and can't be loaded", async () => {
  const s = await setup();
  try {
    await s.facade.request('ann', '/status');
    const before = startsOf(s).length;
    s.sim.firewall = 'broken';
    s.sim.bridgeDown = true;
    // A bridge that died, found by a browser tool: not started again, and the tool says why.
    await assert.rejects(s.facade.browserTool('ann', { op: 'snapshot' }).then((r) => { if (r?.ok === false) throw new Error(r.error); return r; }), /firewall table for the screens/);
    // A proxy handed to a bot whose bridge isn't running: the bridge is not started for it, and the proxy is refused with the reason.
    const r = await s.facade.setProxy('bob', PROXY);
    assert.equal(r.ok, false);
    assert.match(r.error, /firewall table for the screens/);
    assert.equal(startsOf(s).length, before, 'no bridge was started');
  } finally { await s.done(); }
});

test("the firewall check is one root command that loads /etc/botdot/screens.nft only when the table is not there, and fails when it still isn't", () => {
  const { spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-fw-'));
  try {
    const nft = path.join(dir, 'nft');
    const log = path.join(dir, 'log');
    // A fake nft: `list table inet botdot` succeeds when the file `table` exists; `-f` makes it exist unless `broken` does.
    fs.writeFileSync(nft, `#!/bin/sh
echo "$*" >>"${log}"
case "$1" in
  list) [ -f "${dir}/table" ] ;;
  -f) [ -f "${dir}/broken" ] && exit 1; : >"${dir}/table" ;;
esac
`, { mode: 0o755 });
    const script = ownPcScreens.FIREWALL.replaceAll('/usr/sbin/nft', nft);
    assert.ok(script.includes('table inet botdot') && script.includes('/etc/botdot/screens.nft'));
    const run = () => spawnSync('sh', ['-c', script, 'sh'], { encoding: 'utf8' }).status;
    // Present: only looked at, nothing loaded.
    fs.writeFileSync(path.join(dir, 'table'), '');
    assert.equal(run(), 0);
    assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /^-f/m);
    // Gone: loaded from the kit's file, then passes.
    fs.rmSync(path.join(dir, 'table'));
    assert.equal(run(), 0);
    assert.match(fs.readFileSync(log, 'utf8'), /^-f \/etc\/botdot\/screens\.nft$/m);
    // Gone and the load fails: fails.
    fs.rmSync(path.join(dir, 'table'));
    fs.writeFileSync(path.join(dir, 'broken'), '');
    assert.notEqual(run(), 0);
    // Gone, and the load "works" but leaves no table: fails too.
    fs.rmSync(path.join(dir, 'broken'));
    fs.writeFileSync(nft, '#!/bin/sh\ncase "$1" in list) exit 1;; esac\nexit 0\n', { mode: 0o755 });
    assert.notEqual(run(), 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the owner watching a screen keeps it from resting, and it rests 30 minutes after they stop (#2125)", async () => {
  const s = await setup();
  try {
    await s.facade.request('ann', '/status');
    assert.deepEqual(await s.facade.screenState('ann'), { state: 'running' });
    const pipe = s.facade.screenPipe('ann');
    await waitFor(() => s.sim.streams.length === 1, "the viewer's stream to open on the PC");
    assert.equal(s.sim.streams[0].call.port, 6111, "the bot's websockify");
    s.clock.tick(31 * 60_000);
    assert.deepEqual(await s.facade.restIdle(), [], 'a screen that is watched is in use: it does not rest');
    assert.deepEqual(await s.facade.screenState('ann'), { state: 'running' });
    pipe.kill(); // the owner closes the viewer
    await waitFor(() => pipe.done, 'the pipe to close');
    s.clock.tick(29 * 60_000);
    assert.deepEqual(await s.facade.restIdle(), [], 'the time of its use counts from when they stopped');
    s.clock.tick(2 * 60_000);
    assert.deepEqual(await s.facade.restIdle(), ['ann'], 'then it rests, as any screen does');
    assert.deepEqual(await s.facade.screenState('ann'), { state: 'off' });
  } finally { await s.done(); }
});

test('a screen is watched on the PC it runs on, and a bot whose computer is not the PC has its viewer on its own computer (#2125)', async () => {
  const s = await setup();
  try {
    const calls = [];
    // The account's computer stands in for another bot's: its viewer is its own, never the PC's.
    s.kinds.bob = 'linux';
    const stand = new Proxy({}, { get: (_o, name) => name === 'screenPipe' ? (seat) => { calls.push(seat.bot); const { PassThrough } = require('node:stream'); const p = new (require('node:events').EventEmitter)(); p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.kill = () => p.emit('close'); return p; } : () => {} });
    const facade = screensLib.facade(stand, s.numbers, { own: s.computer, kindOf: (id) => s.kinds[id] || 'own', now: s.clock.now, nameOf: (id) => id });
    facade.screenPipe('bob');
    assert.deepEqual(calls, ['bob']);
    assert.equal(s.sim.streams.length, 0, "nothing was opened on the PC for a bot that works elsewhere");
    facade.screenPipe('ann').kill();
    await waitFor(() => s.sim.streams.length === 1, "a bot of the PC's viewer is the PC's");
  } finally { await s.done(); }
});
