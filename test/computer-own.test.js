// A bot whose computer is the owner's own PC (#2123, ADR 331) through the account's computer facade: its commands and
// files go to the PC and to nothing else, a PC that is away answers away and nothing falls back to this machine's
// computer or boat.dev, its screen tools say there is none yet, and an update or a reset of the account's computer, or
// the end of a run, leave the PC alone or reach it by the connector's calls.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const ownPc = require('../lib/own-pc');
const ownPcComputer = require('../lib/own-pc-computer');
const screensLib = require('../lib/computer-screens');
const { connector } = require('./own-pc-helpers');

const waitFor = async (fn) => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error('timed out'); };

// The account's computer on this machine, and boat.dev: any call to either is a failure of the test, listed in `touched`.
const NAMES = ['request', 'typeSecret', 'browserTool', 'startProgram', 'runWithLogin', 'runWithSshKey', 'runWithFile', 'placeFile', 'removePlacedFile', 'runShell', 'readFile', 'writeFile', 'bringOut', 'listUploads', 'putUpload', 'putFile', 'packFolder', 'unpackFolder', 'setProxy', 'endRun', 'ensure', 'inspect', 'screenState', 'restartAll', 'updateAll', 'resetAll', 'logs', 'screenPipe', 'restScreen', 'freeScreen', 'moveFiles', 'usage', 'setProxy', 'ensureMachine', 'ensureScreen', 'restIdle', 'forget', 'has', 'boxOf'];
const stand = (touched) => Object.fromEntries(NAMES.map((name) => [name, (...args) => { touched.push(name); return Promise.resolve({ code: 0, stdout: '', stderr: '', state: 'running', ok: true }); }]));

async function setup({ place = 'own' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-computer-own-'));
  const pc = ownPc.create(dir);
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => pc.accept(req, socket, head));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const key = (await pc.trade(pc.makeLine().code, null)).key;
  const calls = [];
  const link = await connector({ port: server.address().port, key, hello: { calls: ['run', 'start', 'end', 'put', 'get', 'stream'] }, answer: (c) => { calls.push(c); return c.op === 'run' ? { exit: 0, stdout: '', stderr: '', timedOut: false, truncated: false } : { ok: true, done: true, ended: 1, started: true, size: 0, data: '' }; } });
  const touched = [];
  const boatTouched = [];
  const kinds = { ann: place, bob: 'linux' };
  const screens = screensLib.create(dir);
  const own = ownPcComputer.create({ pc, nameOf: () => null, sleep: async () => {} });
  const computers = stand(touched);
  const boat = stand(boatTouched);
  const facade = screensLib.facade(computers, screens, { boat, own, kindOf: (id) => kinds[id] });
  return { facade, calls, touched, boatTouched, ws: link.ws, pc, async done() { pc.close(); await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test("an own PC bot's commands and files go to the PC alone, and nothing is run on this machine's computer or boat.dev", async () => {
  const s = await setup();
  try {
    assert.equal((await s.facade.runShell('ann', { command: 'echo hi' })).code, 0);
    assert.equal((await s.facade.readFile('ann', { path: 'a' })).code, 0);
    assert.equal((await s.facade.writeFile('ann', { path: 'a', content: 'x' })).code, 0);
    assert.equal((await s.facade.runWithLogin('ann', { command: 'x', username: 'u', password: 'p' })).code, 0);
    assert.ok(s.calls.some((c) => c.op === 'run' && c.user === 'box'));
    assert.ok(s.calls.some((c) => c.op === 'get') && s.calls.some((c) => c.op === 'put'));
    assert.deepEqual(s.touched, [], 'the account\'s computer was not asked');
    assert.deepEqual(s.boatTouched, []);
    // A bot on this machine's computer is still there.
    await s.facade.runShell('bob', { command: 'x' });
    assert.deepEqual(s.touched, ['runShell']);
  } finally { await s.done(); }
});

test('a PC that is away answers away to each tool, and nothing falls back to this machine or boat.dev', async () => {
  const s = await setup();
  try {
    s.ws.close();
    await waitFor(() => !s.pc.connected());
    const sent = s.calls.length;
    for (const name of ['runShell', 'readFile', 'writeFile', 'runWithLogin', 'runWithSshKey', 'runWithFile', 'placeFile', 'removePlacedFile', 'bringOut', 'listUploads', 'putUpload', 'putFile', 'packFolder', 'unpackFolder']) {
      const r = await s.facade[name]('ann', { command: 'x', path: 'p', content: 'c', username: 'u', password: 'SECRET', privateKey: 'KEY', fileName: 'f', script: 'x', name: 'n', data: Buffer.from('x'), size: 1, tar: '', folder: 'f' });
      assert.equal(r.code, null, name);
      assert.match(r.error, /^Your own PC is away since \d{4}-\d\d-\d\d \d\d:\d\d UTC\. Nothing ran, and nothing runs on another computer instead/, name);
    }
    for (const name of ['request', 'typeSecret', 'browserTool', 'startProgram']) await assert.rejects(s.facade[name]('ann', {}), /Your own PC is away since/, name);
    await assert.rejects(s.facade.ensure('ann'), /away/);
    await assert.rejects(s.facade.ensureMachine('ann'), /away/);
    assert.deepEqual(await s.facade.screenState('ann'), { state: 'away' });
    assert.equal(s.calls.length, sent, 'no call, so no secret, was sent');
    assert.deepEqual(s.touched, []);
    assert.deepEqual(s.boatTouched, []);
  } finally { await s.done(); }
});

test("an own PC bot's screen is the PC's, never the account's computer: its state, its proxy, its viewer", async () => {
  const s = await setup();
  try {
    assert.deepEqual(await s.facade.screenState('ann'), { state: 'off' });
    // Its viewer is the PC's too (call 7, ADR 335): a pipe opened through the connector, never the account's computer.
    s.facade.screenPipe('ann').kill();
    assert.deepEqual(s.touched, []);
    assert.equal(await s.facade.ensureMachine('ann'), 'own-pc');
    assert.deepEqual(await s.facade.inspect('ann'), { state: 'running' });
    // A proxy that can't be had is said (here the PC has no setup for screens): nothing goes out directly, and nothing was asked elsewhere.
    assert.equal((await s.facade.setProxy('ann', { name: 'p' })).ok, false);
    assert.deepEqual(s.touched, []);
    await s.ws.close();
    await waitFor(() => !s.pc.connected());
    assert.deepEqual(await s.facade.screenState('ann'), { state: 'away' });
  } finally { await s.done(); }
});

test("the end of a run is call 3 to the PC alone; an update or a reset of the account's computer never reaches the PC", async () => {
  const s = await setup();
  try {
    await s.facade.endRun('run-9', 'ann');
    assert.deepEqual(s.calls.filter((c) => c.op === 'end').map((c) => c.run), ['run-9']);
    assert.deepEqual(s.touched, [], "the account's computer was not told of a run it never had");
    await s.facade.endRun('run-10', 'bob');
    assert.deepEqual(s.touched, ['endRun']);
    const before = s.calls.length;
    for (const name of ['restartAll', 'updateAll', 'resetAll']) await s.facade[name]?.();
    await s.facade.stateNow();
    assert.equal(s.calls.length, before, 'no call to the PC');
  } finally { await s.done(); }
});

test('no PC linked: a bot that still says own is told so, with nothing run elsewhere', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-computer-own-'));
  const pc = ownPc.create(dir);
  const touched = [];
  try {
    const facade = screensLib.facade(stand(touched), screensLib.create(dir), { own: ownPcComputer.create({ pc }), kindOf: () => 'own' });
    const r = await facade.runShell('ann', { command: 'x' });
    assert.match(r.error, /No own PC is linked/);
    assert.deepEqual(touched, []);
  } finally { pc.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a replay of a bot on the own PC runs without a computer, and says so', async () => {
  const touched = [];
  const replay = require('../lib/replay-computer').create({ local: stand(touched), boat: stand(touched), kindOf: () => 'own' });
  assert.equal(await replay.make({ id: 'ann' }, replay.scope()), null, 'no copy is made of the PC');
  assert.deepEqual(touched, []);
  const text = require('../lib/replay').instructions({ bot: { name: 'Ann' }, computer: false });
  assert.match(text, /You cannot run commands, use a computer or your memory tools/);
});
