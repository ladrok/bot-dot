// A screen rests and ends on the computer it was started on, not where its bot is now (#2124 review): a bot that moves
// between this machine's computer and the owner's own PC leaves its screen behind, and the move ends that screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const screensLib = require('../lib/computer-screens');

function setup({ place = 'linux', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-screens-move-')), linuxScreen = 'off', kinds = { ann: place }, calls = [] } = {}) {
  const fake = (who) => new Proxy({}, { get: (_, name) => (...args) => { calls.push(`${who}.${name}`); return Promise.resolve(name === 'ensure' ? 'c1' : name === 'screenState' ? { state: linuxScreen } : { ok: true }); } });
  let at = 0;
  const now = () => at;
  const seats = screensLib.create(dir);
  seats.of('ann'); // the own PC's screens use the bot's number too (lib/own-pc-screens.js)
  const facade = screensLib.facade(fake('linux'), seats, { own: fake('own'), kindOf: (id) => kinds[id], restAfterMs: 1000, now });
  const calls_ = () => calls.splice(0);
  // botdot restarts: a new facade over the same data folder, and the bots' computers as they are
  const restart = async (opts = {}) => { const r = setup({ place, dir, kinds, calls, ...opts }); await new Promise((res) => setImmediate(res)); calls.splice(0); return r; };
  return { facade, kinds, dir, restart, later: (ms) => { at += ms; }, calls: calls_ };
}

test('a screen started on the own PC rests there after its bot moved to this machine, and not on this machine', async () => {
  const s = setup({ place: 'own' });
  await s.facade.ensure('ann');
  s.calls();
  s.kinds.ann = 'linux'; // moved, and nothing told the facade
  s.later(2000);
  assert.deepEqual(await s.facade.restIdle(), ['ann']);
  assert.deepEqual(s.calls(), ['own.restScreen']);
});

test('a screen started on this machine rests there after its bot moved to the own PC, and not on the PC', async () => {
  const s = setup({ place: 'linux' });
  await s.facade.ensure('ann');
  s.calls();
  s.kinds.ann = 'own';
  s.later(2000);
  assert.deepEqual(await s.facade.restIdle(), ['ann']);
  assert.deepEqual(s.calls(), ['linux.restScreen']);
});

test("a screen that was used on the new computer rests there, and the old one is not asked again", async () => {
  const s = setup({ place: 'own' });
  await s.facade.ensure('ann');
  s.kinds.ann = 'linux';
  await s.facade.leave('ann'); // the move
  s.calls();
  await s.facade.request('ann', '/x');
  s.calls();
  s.later(2000);
  assert.deepEqual(await s.facade.restIdle(), ['ann']);
  assert.deepEqual(s.calls(), ['linux.restScreen']);
});

test('a deleted bot\'s screen ends where it was started, whatever its computer is now', async () => {
  const s = setup({ place: 'own' });
  await s.facade.ensure('ann');
  s.calls();
  s.kinds.ann = 'linux';
  await s.facade.free('ann');
  assert.deepEqual(s.calls(), ['own.freeScreen']);
  const t = setup({ place: 'linux' });
  await t.facade.ensure('ann');
  t.calls();
  t.kinds.ann = 'own';
  await t.facade.free('ann');
  assert.deepEqual(t.calls(), ['linux.freeScreen']);
});

// A rest the PC could not run (it is away) is owed, and the screen is still there. A bot deleted after its move off the PC
// has no known place left (the move forgot it), so its end must still go to the PC: it holds the number, not frees it.
test("a bot moved off the away PC and then deleted: the end still goes to the PC, and its number is held, not given out", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-screens-owed-'));
  const seats = screensLib.create(dir);
  const n = seats.of('ann');
  const calls = [];
  let away = true;
  const own = {
    ensureScreen: async () => {},
    restScreen: async (id) => { calls.push('own.restScreen'); if (away) seats.owe(id, n); },
    freeScreen: async () => { calls.push('own.freeScreen'); if (away) throw Object.assign(new Error('away'), { code: 'away' }); },
  };
  const linux = new Proxy({}, { get: (_, name) => async () => { calls.push(`linux.${name}`); return { ok: true }; } });
  const kinds = { ann: 'own' };
  const facade = screensLib.facade(linux, seats, { own, kindOf: (id) => kinds[id], restAfterMs: 1000 });
  await facade.ensure('ann');
  calls.length = 0;
  kinds.ann = 'linux'; // moved to this machine while the PC is away: the rest is owed
  await facade.leave('ann');
  assert.deepEqual(calls.splice(0), ['own.restScreen']);
  assert.deepEqual(seats.owed(), [{ bot: 'ann', screen: n }]);
  kinds.ann = 'none'; // deleted
  await facade.free('ann');
  assert.ok(calls.includes('own.freeScreen'), 'the end goes to the PC, where the screen still runs');
  assert.deepEqual(seats.held(), [{ bot: 'ann', screen: n }], 'its number waits for the end');
  assert.deepEqual(seats.owed(), [], 'the end takes the place of the rest');
  assert.notEqual(seats.of('bob'), n, 'the next bot is given another number');
  seats.release(n);
});

test('a move ends the screen on the computer the bot left, and a bot that stays keeps its screen', async () => {
  const s = setup({ place: 'own' });
  await s.facade.ensure('ann');
  s.calls();
  await s.facade.leave('ann');
  assert.deepEqual(s.calls(), [], 'it is still on the PC');
  s.kinds.ann = 'linux';
  await s.facade.leave('ann');
  assert.deepEqual(s.calls(), ['own.restScreen']);
  await s.facade.leave('ann');
  assert.deepEqual(s.calls(), [], 'ended once');
  s.later(2000);
  assert.deepEqual(await s.facade.restIdle(), [], 'nothing left to rest');
});

test('a move from this machine to the own PC, or to none, ends the screen on this machine', async () => {
  const s = setup({ place: 'linux' });
  await s.facade.ensure('ann');
  s.calls();
  s.kinds.ann = 'own';
  await s.facade.leave('ann');
  assert.deepEqual(s.calls(), ['linux.restScreen']);
  const t = setup({ place: 'linux' });
  await t.facade.ensure('ann');
  t.calls();
  t.kinds.ann = 'none';
  await t.facade.leave('ann');
  assert.deepEqual(t.calls(), ['linux.restScreen']);
});

test("removing the own PC ends the screens of the bots there while it is still connected", async () => {
  const s = setup({ place: 'own' });
  await s.facade.ensure('ann');
  s.calls();
  assert.deepEqual(await s.facade.endOwnScreens(), ['ann']);
  assert.deepEqual(s.calls(), ['own.restScreen']);
  assert.deepEqual(await s.facade.endOwnScreens(), []);
});

// A restart of botdot keeps where each screen was started (#2124 review): the screens run on, and a bot that moves after it
// has its screen ended on the computer it left.
test('after botdot restarts, a screen started on the own PC ends there when its bot moves to this machine', async () => {
  const s = setup({ place: 'own' });
  await s.facade.ensure('ann');
  const t = await s.restart();
  t.kinds.ann = 'linux';
  assert.equal(await t.facade.leave('ann'), true);
  assert.deepEqual(t.calls(), ['own.restScreen']);
});

test('after botdot restarts, a screen started on this machine ends there when its bot moves to the own PC, and a screen that rests or is freed ends where it was started', async () => {
  const s = setup({ place: 'linux' });
  await s.facade.ensure('ann');
  const t = await s.restart();
  t.kinds.ann = 'own';
  assert.equal(await t.facade.leave('ann'), true);
  assert.deepEqual(t.calls(), ['linux.restScreen']);
  const u = setup({ place: 'linux' });
  await u.facade.ensure('ann');
  const v = await u.restart();
  v.kinds.ann = 'own';
  v.later(2000);
  assert.deepEqual(await v.facade.restIdle(), ['ann']);
  assert.deepEqual(v.calls(), ['linux.restScreen']);
  const w = setup({ place: 'own' });
  await w.facade.ensure('ann');
  const x = await w.restart();
  x.kinds.ann = 'linux';
  await x.facade.free('ann');
  assert.deepEqual(x.calls(), ['own.freeScreen']);
});

test('the file of started screens keeps the screens that run, and drops one that ended or was freed', async () => {
  const file = (s) => JSON.parse(fs.readFileSync(path.join(s.dir, 'computer-screens-started.json'), 'utf8'));
  const s = setup({ place: 'own' });
  await s.facade.ensure('ann');
  assert.deepEqual(file(s), { ann: 'own' });
  s.kinds.ann = 'linux';
  await s.facade.leave('ann');
  assert.deepEqual(file(s), {});
  await s.facade.ensure('ann');
  assert.deepEqual(file(s), { ann: 'linux' });
  await s.facade.free('ann');
  assert.deepEqual(file(s), {});
});

test('a screen found running on this machine at boot, with no entry, ends there after the bot moves to the own PC', async () => {
  const s = setup({ place: 'linux' }); // a data folder from before botdot kept where screens started: no entry
  const dir = s.dir;
  const t = await s.restart({ linuxScreen: 'running' });
  await new Promise((res) => setImmediate(res));
  t.calls();
  t.kinds.ann = 'own';
  assert.equal(await t.facade.leave('ann'), true);
  assert.deepEqual(t.calls(), ['linux.restScreen']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'computer-screens-started.json'), 'utf8')), {}, 'ended: nothing left to remember');
});

test('a screen with no known place ends on both computers it could be on, not only the bot\'s current one', async () => {
  const s = setup({ place: 'own' });
  const t = await s.restart(); // nothing found running on this machine, no entry: it may still be on either
  t.kinds.ann = 'linux';
  assert.equal(await t.facade.leave('ann'), true);
  assert.deepEqual(t.calls(), ['own.restScreen'], 'moved to this machine: the other one ends; the screen may be here');
  t.later(2000);
  assert.deepEqual(await t.facade.restIdle(), ['ann']);
  assert.deepEqual(t.calls(), ['linux.restScreen']);
  const u = (await setup({ place: 'linux' }).restart());
  u.later(2000);
  assert.deepEqual(await u.facade.restIdle(), ['ann']);
  assert.deepEqual(u.calls().sort(), ['linux.restScreen', 'own.restScreen']);
  const v = (await setup({ place: 'linux' }).restart());
  await v.facade.free('ann');
  assert.deepEqual(v.calls().sort(), ['linux.freeScreen', 'own.freeScreen']);
  const w = (await setup({ place: 'linux' }).restart());
  w.kinds.ann = 'none';
  await w.facade.leave('ann');
  assert.deepEqual(w.calls().sort(), ['linux.restScreen', 'own.restScreen']);
});
