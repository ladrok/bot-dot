// A screen rests and ends on the computer it was started on, not where its bot is now (#2124 review): a bot that moves
// between this machine's computer and the owner's own PC leaves its screen behind, and the move ends that screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const screensLib = require('../lib/computer-screens');

function setup({ place = 'linux' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-screens-move-'));
  const calls = [];
  const fake = (who) => new Proxy({}, { get: (_, name) => (...args) => { calls.push(`${who}.${name}`); return Promise.resolve(name === 'ensure' ? 'c1' : { ok: true }); } });
  const kinds = { ann: place };
  let at = 0;
  const now = () => at;
  const seats = screensLib.create(dir);
  seats.of('ann'); // the own PC's screens use the bot's number too (lib/own-pc-screens.js)
  const facade = screensLib.facade(fake('linux'), seats, { own: fake('own'), kindOf: (id) => kinds[id], restAfterMs: 1000, now });
  const calls_ = () => calls.splice(0);
  return { facade, kinds, later: (ms) => { at += ms; }, calls: calls_ };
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
