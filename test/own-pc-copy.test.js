// A bot's files copied to and from the owner's own PC (#2126, ADR 333, ADR 091): the own PC is a third side of the copy,
// reached through call 1 with botdot's fixed scripts as the user box. A fake connector over a real WebSocket plays the PC
// (a folder per bot, the packed tar in /tmp, each step of the copy answered as the scripts would), so the copy runs as it
// does in the product: the folder moves in pieces, in order, to and from the PC; a PC that is away fails the copy with the
// reason and keeps the old side whole; "Try again" copies it over once the PC is back.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const ownPc = require('../lib/own-pc');
const ownPcComputer = require('../lib/own-pc-computer');
const moveLib = require('../lib/computer-move');
const S = require('../lib/computer-scripts');
const { connector } = require('./own-pc-helpers');

const b64 = (b) => Buffer.from(b).toString('base64');
const un = (s) => Buffer.from(s || '', 'base64');
const until = async (fn, what = 'it') => { for (let i = 0; i < 200; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`Timed out: ${what}`); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-own-copy-'));

// The tar of a folder in this test is its files as JSON: what matters is that the bytes arrive whole and in order.
const tarOf = (folder) => Buffer.from(JSON.stringify([...folder]));
const folderOf = (tar) => new Map(JSON.parse(tar.toString()));

// An own PC in memory: the folders of its bots (/workspace/<bot>), the tars the copy packs in /tmp, and every call of the
// copy it was sent, in order. The scripts are told apart by their text, which is botdot's own and fixed.
async function setup() {
  const dir = tmp();
  const pc = ownPc.create(dir);
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => pc.accept(req, socket, head));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const key = (await pc.trade(pc.makeLine().code, null)).key;
  const folders = new Map(); // bot -> Map(name -> text)
  const tars = new Map(); // path -> Buffer
  const calls = []; // the run calls of the copy: { op, user, argv, stdin, maxOutput, env }
  const state = { gone: false };
  const folder = (bot) => { if (!folders.has(bot)) folders.set(bot, new Map()); return folders.get(bot); };
  const ok = (stdout = '', exit = 0, stderr = '') => ({ exit, stdout: b64(stdout), stderr: b64(stderr), timedOut: false, truncated: false });
  const answer = (c) => {
    if (c.op !== 'run') return c.op === 'end' ? { ended: 0 } : { error: 'unknown' };
    const [, , text, , workdir, tar, offset, length, bot] = c.argv;
    const op = Object.keys(S.MOVE_SCRIPTS).find((k) => S.MOVE_SCRIPTS[k] === text);
    if (!op) return ok(); // the machine's own setup
    calls.push({ op, user: c.user, argv: c.argv, stdin: un(c.stdin), maxOutput: c.maxOutput, env: c.env, cwd: c.cwd });
    if (op === 'pack') { const t = tarOf(folder(bot)); tars.set(tar, t); return ok(`${t.length}\n`); }
    if (op === 'read') {
      if (!tars.has(tar)) return ok('', moveLib.GONE, moveLib.GONE_WORDS);
      return ok(b64(tars.get(tar).subarray(Number(offset), Number(offset) + Number(length))));
    }
    if (op === 'write') {
      if (offset === '0') tars.set(tar, Buffer.alloc(0));
      if ((tars.get(tar)?.length ?? 0) !== Number(offset)) return ok('', 4, 'a piece came out of order');
      tars.set(tar, Buffer.concat([tars.get(tar), un(c.stdin)]));
      return ok();
    }
    if (op === 'unpack') { for (const [n, v] of folderOf(tars.get(tar))) folder(bot).set(n, v); tars.delete(tar); return ok(); }
    tars.delete(tar); // drop
    assert.equal(workdir, `/workspace/${bot}`);
    return ok();
  };
  const dial = () => connector({ port: server.address().port, key, answer, hello: { calls: ['run', 'start', 'end', 'put', 'get'] } });
  let link = await dial();
  const computer = ownPcComputer.create({ pc, nameOf: () => 'Ann' });
  return {
    pc, computer, folders, tars, calls, state, dial,
    folder,
    get ws() { return link.ws; },
    set link(l) { link = l; },
    async done() { pc.close(); await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

// This machine's side: a folder packed as the same fake tar, and what it was handed, as each step leaves it.
function linuxSide(files = new Map()) {
  const s = { folder: new Map(files), tar: null, got: Buffer.alloc(0), steps: [], dropped: 0 };
  s.moveFiles = async (botId, { op, offset, length, data }) => {
    s.steps.push(op);
    if (op === 'pack') { s.tar = tarOf(s.folder); return { code: 0, size: s.tar.length }; }
    if (op === 'read') return { code: 0, data: s.tar.subarray(offset, offset + length).toString('base64') };
    if (op === 'write') {
      if (offset === 0) s.got = Buffer.alloc(0);
      if (offset !== s.got.length) return { code: 4, stderr: 'a piece came out of order' };
      s.got = Buffer.concat([s.got, Buffer.from(data, 'base64')]);
      return { code: 0 };
    }
    if (op === 'unpack') { for (const [n, v] of folderOf(s.got)) s.folder.set(n, v); return { code: 0 }; }
    if (op === 'drop') { s.dropped++; return { code: 0 }; }
    throw new Error(op);
  };
  return s;
}

const FILES = new Map([['notes.md', '# Notes\n'.repeat(5)], ['src/app.js', 'console.log("a bot wrote this");\n'], ['données.txt', 'zażółć gęślą jaźń']]);
const pieces = { linux: { readMax: 7, writeMax: 3 }, own: { readMax: 5, writeMax: 4 } };

test("a copy to the own PC hands the bot's folder over in pieces, in order, as box, and drops what it packed on both", async () => {
  const pc = await setup();
  try {
    const linux = linuxSide(FILES);
    const after = [];
    const moves = moveLib.create(tmp(), { sides: { linux, own: { moveFiles: pc.computer.moveFiles } }, pieces, after: async (...a) => after.push(a), every: 0 });
    await moves.start('ann', 'linux', 'own');
    assert.equal(moves.of('ann'), null, 'a copy that succeeded leaves nothing to show');
    assert.deepEqual(after, [['ann', 'linux', 'own']]);
    assert.deepEqual([...pc.folder('ann')], [...FILES], "its folder is on the PC, name for name");
    // In pieces of at most the own side's writeMax, each at the offset the PC had, in order.
    const writes = pc.calls.filter((c) => c.op === 'write');
    assert.ok(writes.length > 3, `${writes.length} pieces`);
    assert.ok(writes.every((c) => c.stdin.length <= pieces.own.writeMax));
    assert.deepEqual(writes.map((c) => Number(c.argv[6])), writes.map((_, i) => writes.slice(0, i).reduce((n, c) => n + c.stdin.length, 0)));
    // botdot's own scripts, as the user box, in the bot's folder, and nothing of the owner's in an argument or the environment.
    for (const c of pc.calls) {
      assert.equal(c.user, 'box');
      assert.equal(c.argv[4], '/workspace/ann');
      assert.equal(c.argv[5], '/tmp/botdot-move-ann.tgz');
      assert.deepEqual(c.argv.slice(0, 2), ['sh', '-c']);
      assert.equal(c.argv[3], 'sh');
    }
    assert.deepEqual(pc.calls.map((c) => c.op).filter((o, i, all) => all.indexOf(o) === i), ['write', 'unpack']);
    assert.equal(pc.tars.size, 0, "the packed tar is dropped on the PC");
    assert.equal(linux.dropped, 1, 'and on this machine');
  } finally { await pc.done(); }
});

test("a copy from the own PC reads its folder in pieces within one message and hands it to the other side whole", async () => {
  const pc = await setup();
  try {
    for (const [n, v] of FILES) pc.folder('ann').set(n, v);
    const linux = linuxSide();
    const moves = moveLib.create(tmp(), { sides: { linux, own: { moveFiles: pc.computer.moveFiles } }, pieces, every: 0 });
    await moves.start('ann', 'own', 'linux');
    assert.deepEqual([...linux.folder], [...FILES]);
    const reads = pc.calls.filter((c) => c.op === 'read');
    assert.ok(reads.length > 3);
    assert.deepEqual(reads.map((c) => Number(c.argv[6])), reads.map((_, i) => i * pieces.own.readMax), 'each read starts where the last ended');
    assert.ok(reads.every((c) => c.maxOutput >= Math.ceil(Number(c.argv[7]) * 4 / 3)), 'a piece in base64 is not cut off at the usual 2 MB');
    assert.ok(reads.every((c) => Number(c.argv[7]) <= pieces.own.readMax));
    assert.equal(pc.tars.size, 0, 'the PC keeps no tar of the copy');
    assert.equal(pc.folder('ann').size, FILES.size, 'the PC keeps its files: it is a copy');
  } finally { await pc.done(); }
});

test('a copy from the own PC takes no browser profile and a copy to it sends none: the PC has no browser for a bot yet', async () => {
  const pc = await setup();
  try {
    const parts = [];
    const linux = linuxSide(FILES);
    const watched = { moveFiles: (id, step, o) => { parts.push(step.part || 'files'); return linux.moveFiles(id, step, o); } };
    await moveLib.create(tmp(), { sides: { linux: watched, own: { moveFiles: pc.computer.moveFiles } }, pieces, every: 0 }).start('ann', 'linux', 'own');
    assert.deepEqual([...new Set(parts)], ['files']);
    await assert.rejects(() => pc.computer.moveFiles('ann', { op: 'pack', part: 'profile' }), /No such step of a copy/);
    await assert.rejects(() => pc.computer.moveFiles('ann', { op: 'format' }), /No such step of a copy/);
    await assert.rejects(() => pc.computer.moveFiles('../etc', { op: 'pack' }), /No such bot/);
  } finally { await pc.done(); }
});

test('a PC that is away fails the copy with the reason, keeps the old side whole, and "Try again" copies it once the PC is back', async () => {
  const pc = await setup();
  try {
    const linux = linuxSide(FILES);
    const moves = moveLib.create(tmp(), { sides: { linux, own: { moveFiles: pc.computer.moveFiles } }, pieces, every: 0 });
    pc.ws.close();
    await until(() => !pc.pc.connected(), 'away');
    await moves.start('ann', 'linux', 'own');
    const m = moves.of('ann');
    assert.equal(m.state, 'failed');
    assert.match(m.error, /Your own PC is away/);
    assert.match(m.error, /nothing runs on another computer/);
    assert.deepEqual([...linux.folder], [...FILES], 'the old side keeps its files');
    assert.equal(pc.calls.length, 0, 'nothing was sent to any computer');
    pc.link = await pc.dial();
    await until(() => pc.pc.connected(), 'connected');
    await moves.retry('ann');
    assert.equal(moves.of('ann'), null);
    assert.deepEqual([...pc.folder('ann')], [...FILES]);
  } finally { await pc.done(); }
});

test('a copy from a PC that went away half way fails, and the new side is left as it was', async () => {
  const pc = await setup();
  try {
    for (const [n, v] of FILES) pc.folder('ann').set(n, v);
    const linux = linuxSide();
    let reads = 0;
    const own = { moveFiles: async (id, step) => { if (step.op === 'read' && ++reads === 2) { pc.ws.close(); await until(() => !pc.pc.connected(), 'away'); } return pc.computer.moveFiles(id, step); } };
    const moves = moveLib.create(tmp(), { sides: { linux, own }, pieces, every: 0 });
    await moves.start('ann', 'own', 'linux');
    assert.equal(moves.of('ann').state, 'failed');
    assert.match(moves.of('ann').error, /couldn't read its files on your own PC: Your own PC is away/);
    assert.equal(linux.folder.size, 0, 'nothing was unpacked on the new side');
    assert.ok(!linux.steps.includes('unpack'));
  } finally { await pc.done(); }
});

test("a pack that is gone from the PC's /tmp mid-copy is packed again, as for the other sides", async () => {
  const pc = await setup();
  try {
    for (const [n, v] of FILES) pc.folder('ann').set(n, v);
    const linux = linuxSide();
    let reads = 0;
    const own = { moveFiles: async (id, step) => { if (step.op === 'read' && ++reads === 3) pc.tars.clear(); return pc.computer.moveFiles(id, step); } };
    await moveLib.create(tmp(), { sides: { linux, own }, pieces, every: 0 }).start('ann', 'own', 'linux');
    assert.deepEqual([...linux.folder], [...FILES]);
  } finally { await pc.done(); }
});

test('moves with the own PC are moves, and only those that are between two computers', () => {
  assert.ok(moveLib.isMove('linux', 'own'));
  assert.ok(moveLib.isMove('own', 'linux'));
  assert.ok(moveLib.isMove('boat', 'own'));
  assert.ok(moveLib.isMove('own', 'boat'));
  assert.equal(moveLib.isMove('own', 'own'), false);
  assert.equal(moveLib.isMove('none', 'own'), false);
  assert.equal(moveLib.isMove('own', 'none'), false);
  assert.equal(moveLib.create(tmp(), { sides: {} }).of('x'), null);
});

test("a copy's scripts really move a folder: pack, read, write in pieces and unpack on a real shell", { skip: process.platform !== 'linux' && 'the copy runs only on Linux' }, () => {
  const root = tmp();
  const from = path.join(root, 'from');
  const to = path.join(root, 'to');
  fs.mkdirSync(path.join(from, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(from, 'a.txt'), 'hello');
  fs.writeFileSync(path.join(from, 'sub', 'b.bin'), crypto().randomBytes(40_000));
  const tarA = path.join(root, 'a.tgz');
  const tarB = path.join(root, 'b.tgz');
  const sh = (op, args, input) => execFileSync('sh', ['-c', S.MOVE_SCRIPTS[op], 'sh', ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  const size = Number(sh('pack', [from, tarA, '0', '0', 'ann']).trim());
  assert.ok(size > 100);
  for (let at = 0; at < size; at += 4096) {
    const piece = sh('read', [from, tarA, String(at), '4096', 'ann']).trim();
    sh('write', [to, tarB, String(at), '0', 'ann'], Buffer.from(piece, 'base64'));
  }
  sh('unpack', [to, tarB, '0', '0', 'ann']);
  assert.equal(fs.readFileSync(path.join(to, 'a.txt'), 'utf8'), 'hello');
  assert.deepEqual(fs.readFileSync(path.join(to, 'sub', 'b.bin')), fs.readFileSync(path.join(from, 'sub', 'b.bin')));
  assert.ok(!fs.existsSync(tarB), 'the tar is gone once unpacked');
  assert.throws(() => sh('write', [to, tarB, '7', '0', 'ann'], Buffer.from('x')), (e) => e.status === 4, 'a piece out of order is refused');
});
function crypto() { return require('node:crypto'); }
