// The front door says that a new version is available (#2668): to the admin's account alone, kept in its data, and to the
// admin's session as updateAvailable. When it is said is lib/front-door/new-version.js's (test/new-version.test.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const passkey = require('./fixtures/soft-passkey');
const store = require('../lib/front-door/store');
const { startFrontDoor, standIn } = require('./front-door-helpers');
const { waitFor, sleep } = require('./helpers');

const write = (dir, name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
const told = (srv) => srv.seen.filter((r) => r.url === '/api/update/available').map((r) => ({ ...JSON.parse(r.body), room: r.headers['x-botdot-room'] }));

async function machine(t, env, { version = { version: 'aaaaaaa' }, newest = 'bbbbbbb' } = {}) {
  const status = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-status-'));
  write(status, 'version.json', version);
  write(status, 'latest.json', { version: newest, at: '2026-11-10T03:00:00Z' });
  const door = await startFrontDoor({ env: { FRONT_DOOR_STATUS: status, FRONT_DOOR_NEW_VERSION_EVERY_MS: '100', ...env } });
  t.after(async () => { await door.stop(); fs.rmSync(status, { recursive: true, force: true }); });
  return { door, status, kept: () => JSON.parse(fs.readFileSync(path.join(door.data, 'new-version-told.json'), 'utf8')) };
}

test("the admin's account alone is told, again after a failure, and the session says it until the update", async (t) => {
  const { door, status, kept } = await machine(t, { FRONT_DOOR_ADMIN: 'ann' });
  let answers = 500;
  const ann = await standIn(door, 'ann', { answer: (req) => (req.url === '/api/update/available' ? [answers, {}] : null) });
  const bob = await standIn(door, 'bob');
  t.after(() => { ann.close(); bob.close(); });
  const browser = door.browser();
  const key = passkey.create({ rpId: door.rpId, origin: door.origin });
  const options = await browser.post(`${door.firstLink.path}/options`, { name: 'ann' });
  assert.equal((await browser.post(door.firstLink.path, { name: 'ann', credential: key.register(options.data.publicKey) })).status, 201);
  store.open(door.data).importAccount('bob');

  assert.equal((await browser.get('/front-door/session')).data.updateAvailable, true, 'at once, though the account took nothing yet');
  await waitFor(() => told(ann).length >= 2, { what: 'the admin told again after a 500' });
  assert.equal(kept().toldAt, null, 'written only after a 200');
  answers = 200;
  await waitFor(() => kept().toldAt, { what: 'the 200 kept' });
  const n = told(ann).length;
  await sleep(500);
  assert.equal(told(ann).length, n, 'and no more');
  assert.deepEqual(told(ann).at(-1), { available: true, since: kept().since, room: '1' });

  write(status, 'version.json', { version: 'bbbbbbb' });
  await waitFor(() => told(ann).at(-1).available === false && !kept().holds, { what: 'the admin told that there is none' });
  assert.equal((await browser.get('/front-door/session')).data.updateAvailable, false);
  assert.deepEqual(told(bob), []);
});

test('nothing on a machine of one account, a managed one, or one with images built on it', async (t) => {
  const SETUP = { FRONT_DOOR_SETUP_KEY: crypto.randomBytes(32).toString('base64url') };
  for (const [env, more] of [
    [{ FRONT_DOOR_ONE_ACCOUNT: 'ann', FRONT_DOOR_ADMIN: 'ann', ...SETUP }],
    [{ FRONT_DOOR_MANAGED: '1', FRONT_DOOR_FIRST_ACCOUNT: 'ann', FRONT_DOOR_ADMIN: 'ann', ...SETUP }],
    [{ FRONT_DOOR_ADMIN: 'ann' }, { version: { version: 'aaaaaaa', selfBuilt: true } }],
  ]) {
    const { door } = await machine(t, env, more);
    const ann = await standIn(door, 'ann');
    t.after(() => ann.close());
    store.open(door.data).importAccount('ann');
    await sleep(500);
    assert.deepEqual(told(ann), [], JSON.stringify(env));
  }
});
