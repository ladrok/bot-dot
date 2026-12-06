// An account moved between machines by the fleet console (ADR 254, install.sh's IMPORT- and DELETE-, in
// test/installer-offsite-*.test.js): `node front-door.js import-account --account NAME --record FILE --by console` makes
// the account with no passkey from what the other machine's front door kept of it, so that only a sign-in link lets
// its owner in, and `delete-account` has the running front door delete it as the admin page does: its boat.dev
// machines, its rooms and its usage go too. Each prints one line of JSON and keeps an
// audit entry by the console.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, execFile } = require('child_process');
const passkey = require('./fixtures/soft-passkey');
const { startFrontDoor, standIn } = require('./front-door-helpers');

const GB = 2 ** 30;
const SETUP_KEY = crypto.randomBytes(32).toString('base64url');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-move-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function ask(door, env, ...args) {
  const r = spawnSync(process.execPath, ['front-door.js', ...args, '--by', 'console'], {
    cwd: path.join(__dirname, '..'),
    env: { PATH: process.env.PATH, FRONT_DOOR_ORIGIN: door.origin, FRONT_DOOR_DATA: door.data, ...env },
    encoding: 'utf8',
  });
  assert.equal(r.stdout.split('\n').filter(Boolean).length, 1, `one line:\n${r.stdout}${r.stderr}`);
  return { status: r.status, said: JSON.parse(r.stdout) };
}
// As ask, without blocking this process: a test that holds a stand-in server (the account's botdot server) in it must
// keep answering the front door while the command waits for it, or the front door's delete waits out its 90 s.
function askLater(door, env, ...args) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ['front-door.js', ...args, '--by', 'console'], {
      cwd: path.join(__dirname, '..'),
      env: { PATH: process.env.PATH, FRONT_DOOR_ORIGIN: door.origin, FRONT_DOOR_DATA: door.data, ...env },
      encoding: 'utf8',
    }, (e, stdout, stderr) => {
      if (e && typeof e.code !== 'number') return reject(e);
      try { assert.equal(stdout.split('\n').filter(Boolean).length, 1, `one line:\n${stdout}${stderr}`); } catch (x) { return reject(x); }
      resolve({ status: e ? e.code : 0, said: JSON.parse(stdout) });
    });
  });
}
const data = (door) => JSON.parse(fs.readFileSync(path.join(door.data, 'front-door.json'), 'utf8'));
// The other machine's front-door.json: carl, with a passkey and a session that must not come along.
function record(t, extra = {}) {
  const file = path.join(tmp(t), 'front-door.json');
  fs.writeFileSync(file, JSON.stringify({
    accounts: { carl: { created: '2026-10-01T10:00:00.000Z', userId: 'old-user-id', terms: { version: '2', at: '2026-10-01T10:00:00.000Z' }, autoUpdate: false, share: { cpu: 1, ram: 2, disk: 12 }, suspended: '2026-11-01T00:00:00.000Z', ...extra } },
    passkeys: { k1: { account: 'carl', alg: -7, jwk: {}, signCount: 0 } },
    sessions: { h1: { account: 'carl' } },
  }));
  return file;
}

test('managed, several: an imported account has what the other machine kept of it but no passkey, and a sign-in link lets its owner in', async (t) => {
  const env = { FRONT_DOOR_MANAGED: '1', FRONT_DOOR_FIRST_ACCOUNT: 'owner', FRONT_DOOR_SETUP_KEY: SETUP_KEY };
  const load = tmp(t);
  fs.writeFileSync(path.join(load, 'machine.json'), JSON.stringify({ at: new Date().toISOString(), cpus: 12, ramTotal: 23.4 * GB, ramUsed: 2 * GB, diskTotal: 400 * GB, diskUsed: 20 * GB }));
  // The running front door looks for what the console asked to delete every second, not every 2 s: the wait of 1 ms below ends long before it does.
  const door = await startFrontDoor({ env: { ...env, FRONT_DOOR_LOAD: load, FRONT_DOOR_CONSOLE_DELETE_MS: '1000' } });
  const carl = await standIn(door, 'carl');
  t.after(async () => { await door.stop(); carl.close(); });

  const made = await askLater(door, { ...env, FRONT_DOOR_LOAD: load }, 'import-account', '--account', 'carl', '--record', record(t));
  assert.deepEqual([made.status, made.said], [0, { state: 'imported', account: 'carl' }]);
  const kept = data(door);
  const { userId, imported, ...rest } = kept.accounts.carl;
  assert.deepEqual(rest, { created: '2026-10-01T10:00:00.000Z', terms: { version: '2', at: '2026-10-01T10:00:00.000Z' }, updateWhen: 'manual', autoUpdate: false });
  assert.notEqual(userId, 'old-user-id', 'a user handle of its own here');
  assert.match(imported, /^\d{4}-/);
  assert.deepEqual(Object.values(kept.passkeys || {}).filter((k) => k.account === 'carl'), [], 'no passkey comes along');
  assert.deepEqual(Object.values(kept.sessions || {}).filter((s) => s.account === 'carl'), [], 'nor a session');

  const link = await askLater(door, env, 'sign-in-link', '--account', 'carl');
  assert.equal(link.said.state, 'made');
  const p = new URL(link.said.url).pathname;
  const b = door.browser();
  const key = passkey.create({ rpId: door.rpId, origin: door.origin });
  const options = await b.post(`${p}/options`, { name: 'carl' });
  const done = await b.post(p, { name: 'carl', credential: key.register(options.data.publicKey) });
  assert.equal(done.status, 201, done.text);
  assert.equal((await b.get('/api/bots')).status, 200, 'carl is in, on a passkey made here');

  const again = await askLater(door, env, 'import-account', '--account', 'carl', '--record', record(t));
  assert.deepEqual([again.status, again.said.state, again.said.error], [3, 'refused', 'This machine has an account carl already.']);
  // dora's login is the name of an account here: refused, never imported without the login its owner signs in with.
  const doraRecord = path.join(tmp(t), 'front-door.json');
  fs.writeFileSync(doraRecord, JSON.stringify({ accounts: { dora: { created: '2026-10-01T10:00:00.000Z', login: 'carl' } } }));
  const taken = await askLater(door, { ...env, FRONT_DOOR_LOAD: load }, 'import-account', '--account', 'dora', '--record', doraRecord);
  assert.deepEqual([taken.status, taken.said.state, taken.said.error], [3, 'refused', 'The login carl of the account dora is taken on this machine.']);
  assert.ok(!data(door).accounts.dora);

  // The wait ran out before the running front door deleted carl: not refused, still deleting, and no audit entry.
  const slow = await askLater(door, { ...env, FRONT_DOOR_CONSOLE_DELETE_WAIT_MS: '1' }, 'delete-account', '--account', 'carl');
  assert.deepEqual([slow.status, slow.said], [0, { state: 'deleting', account: 'carl' }]);
  const gone = await askLater(door, env, 'delete-account', '--account', 'carl');
  assert.deepEqual(gone.said, { state: 'deleted', account: 'carl' });
  assert.ok(!data(door).accounts.carl);
  assert.ok(data(door).deleted.carl, 'named for root\'s step to erase');
  assert.equal((await b.get('/api/bots')).status, 401, 'its session ends');
  const again2 = await askLater(door, env, 'delete-account', '--account', 'carl');
  assert.deepEqual(again2.said, { state: 'deleted', account: 'carl' }, 'asked again once deleted: deleted');
  const none = await askLater(door, env, 'delete-account', '--account', 'dora');
  assert.deepEqual([none.status, none.said.state, none.said.error], [3, 'refused', 'There is no account dora.']);

  const entries = JSON.parse(`[${fs.readFileSync(path.join(door.data, 'audit.jsonl'), 'utf8').trim().split('\n').join(',')}]`).filter((e) => e.actor === 'console');
  assert.deepEqual(entries.map((e) => [e.action, e.account]), [['import', 'carl'], ['sign-in-link', 'carl'], ['console-refused', 'carl'], ['console-refused', 'dora'], ['delete', 'carl'], ['console-refused', 'dora']]);
});

test('managed, several: an import with no room for its share is refused', async (t) => {
  const env = { FRONT_DOOR_MANAGED: '1', FRONT_DOOR_FIRST_ACCOUNT: 'owner', FRONT_DOOR_SETUP_KEY: SETUP_KEY };
  const load = tmp(t);
  fs.writeFileSync(path.join(load, 'machine.json'), JSON.stringify({ at: new Date().toISOString(), cpus: 6, ramTotal: 11.7 * GB, ramUsed: 2 * GB, diskTotal: 200 * GB, diskUsed: 20 * GB }));
  const door = await startFrontDoor({ env: { ...env, FRONT_DOOR_LOAD: load } });
  t.after(() => door.stop());
  const b = door.browser();
  const key = passkey.create({ rpId: door.rpId, origin: door.origin });
  const options = await b.post(`/sign-up/${SETUP_KEY}/options`, { name: 'owner' });
  assert.equal((await b.post(`/sign-up/${SETUP_KEY}`, { name: 'owner', credential: key.register(options.data.publicKey) })).status, 201);
  const full = ask(door, { ...env, FRONT_DOOR_LOAD: load }, 'import-account', '--account', 'carl', '--record', record(t));
  assert.deepEqual([full.status, full.said.state, full.said.error], [3, 'refused', 'This machine has no room for another account\'s share.']);
  assert.ok(!data(door).accounts.carl);
});

test('managed, one account: only its one account is imported, and only while the machine has none', async (t) => {
  const env = { FRONT_DOOR_MANAGED: '1', FRONT_DOOR_ONE_ACCOUNT: 'carl', FRONT_DOOR_SETUP_KEY: SETUP_KEY };
  const door = await startFrontDoor({ env });
  t.after(() => door.stop());
  const other = ask(door, env, 'import-account', '--account', 'dora', '--record', record(t));
  assert.deepEqual([other.status, other.said.error], [3, 'This machine holds one account, carl, and takes no other.']);
  const made = ask(door, env, 'import-account', '--account', 'carl', '--record', '/nonexistent');
  assert.deepEqual(made.said, { state: 'imported', account: 'carl' }, 'a record it can\'t read makes the account as new');
  assert.equal((await door.browser().get(`/sign-up/${SETUP_KEY}`)).status === 200, false, 'the setup key\'s page is closed once it exists');
  const twice = ask(door, env, 'import-account', '--account', 'carl', '--record', record(t));
  assert.equal(twice.said.state, 'refused');
});

test('a name that is no account\'s is refused', async (t) => {
  const env = { FRONT_DOOR_MANAGED: '1', FRONT_DOOR_ONE_ACCOUNT: 'carl', FRONT_DOOR_SETUP_KEY: SETUP_KEY };
  const door = await startFrontDoor({ env });
  t.after(() => door.stop());
  for (const kind of ['import-account', 'delete-account']) {
    const r = ask(door, env, kind, '--account', '../etc');
    assert.equal(r.status, 3);
    assert.deepEqual(Object.keys(r.said).sort(), ['error', 'state']);
  }
});

test('delete-account deletes as the admin page does: the account leaves its rooms and its boat.dev machines go', async (t) => {
  const http = require('http');
  const stub = http.createServer((req, res) => { req.resume(); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const env = { FRONT_DOOR_ADMIN: 'ann', BOT_DOT_BOAT_URL: `http://127.0.0.1:${stub.address().port}` };
  const door = await startFrontDoor({ env });
  const stands = { ann: await standIn(door, 'ann'), carl: await standIn(door, 'carl', { answer: (req) => (req.url === '/api/boat/erase' ? [200, { deleted: 2, failed: [] }] : null) }) };
  t.after(async () => { await door.stop(); for (const s of Object.values(stands)) s.close(); stub.close(); });
  const signUp = async (name, p) => {
    const b = door.browser();
    const key = passkey.create({ rpId: door.rpId, origin: door.origin });
    const options = await b.post(`${p}/options`, { name });
    assert.equal((await b.post(p, { name, credential: key.register(options.data.publicKey) })).status, 201);
    return b;
  };
  const ann = await signUp('ann', door.firstLink.path);
  const carl = await signUp('carl', new URL((await ann.post('/admin/links', {})).data.url).pathname);
  assert.equal((await ann.post('/admin/boat', { key: 'boat_goodkey12345' })).status, 200);
  assert.equal((await ann.post('/admin/rooms', { on: true })).status, 200);
  const room = (await ann.post('/front-door/rooms', { name: 'With carl' })).data.room;
  await ann.post(`/front-door/rooms/${room.id}/invite`, { account: 'carl' });
  await carl.post(`/front-door/rooms/${room.id}/accept`, {});

  // Asked without blocking this process, which holds carl's stand-in server.
  const { execFile } = require('child_process');
  const said = await new Promise((resolve, reject) => {
    execFile(process.execPath, ['front-door.js', 'delete-account', '--account', 'carl', '--by', 'console'], { cwd: path.join(__dirname, '..'), env: { PATH: process.env.PATH, FRONT_DOOR_ORIGIN: door.origin, FRONT_DOOR_DATA: door.data, ...env } }, (e, out) => (e ? reject(e) : resolve(JSON.parse(out))));
  });
  assert.deepEqual(said, { state: 'deleted', account: 'carl' });
  const erases = stands.carl.seen.filter((r) => r.url === '/api/boat/erase');
  assert.equal(erases.length, 1, 'its boat.dev machines asked to go first');
  assert.deepEqual(JSON.parse(erases[0].body), { keepOwn: true }, "a moved account keeps the machines its own key made: the new machine uses them (ADR 263)");
  assert.deepEqual((await ann.get(`/front-door/rooms/${room.id}`)).data.room.members.map((m) => m.account), ['ann'], 'it left its room');
  const entry = JSON.parse(fs.readFileSync(path.join(door.data, 'audit.jsonl'), 'utf8').trim().split('\n').at(-1));
  assert.deepEqual([entry.action, entry.actor, entry.account, entry.detail], ['delete', 'console', 'carl', 'boat.dev: 2 machines deleted']);
});

test('hold-account suspends an account for its move and release-account lets go of that hold only', async (t) => {
  const env = { FRONT_DOOR_ADMIN: 'ann' };
  const door = await startFrontDoor({ env });
  t.after(() => door.stop());
  const a = door.browser();
  const key = passkey.create({ rpId: door.rpId, origin: door.origin });
  const options = await a.post(`${door.firstLink.path}/options`, { name: 'ann' });
  assert.equal((await a.post(door.firstLink.path, { name: 'ann', credential: key.register(options.data.publicKey) })).status, 201);
  for (const name of ['carl', 'dora']) {
    const p = new URL((await a.post('/admin/links', {})).data.url).pathname;
    const b = door.browser();
    const k = passkey.create({ rpId: door.rpId, origin: door.origin });
    const o = await b.post(`${p}/options`, { name });
    assert.equal((await b.post(p, { name, credential: k.register(o.data.publicKey) })).status, 201);
  }
  assert.deepEqual(ask(door, env, 'hold-account', '--account', 'carl').said, { state: 'held', account: 'carl', changed: true });
  assert.ok(data(door).accounts.carl.suspended && data(door).accounts.carl.held);
  assert.deepEqual(ask(door, env, 'hold-account', '--account', 'carl').said, { state: 'held', account: 'carl', changed: false }, 'twice: the same hold');
  // The machine-wide resume (its customer activated) leaves a held account still.
  const resumed = ask(door, { ...env, FRONT_DOOR_MANAGED: '1' }, 'resume');
  assert.ok(!resumed.said.accounts.includes('carl'), JSON.stringify(resumed.said));
  assert.ok(data(door).accounts.carl.suspended && data(door).accounts.carl.held, 'still held');
  assert.deepEqual(ask(door, env, 'release-account', '--account', 'carl').said, { state: 'released', account: 'carl', changed: true });
  assert.ok(!data(door).accounts.carl.suspended && !data(door).accounts.carl.held);
  // Held, then the machine paused (its customer suspended): the pause keeps carl suspended after the move's release.
  ask(door, env, 'hold-account', '--account', 'carl');
  ask(door, { ...env, FRONT_DOOR_MANAGED: '1' }, 'suspend');
  assert.ok(data(door).accounts.carl.suspended && !data(door).accounts.carl.held, 'the pause\'s now');
  // Activated again before the move ends: carl, still moving, stays still.
  assert.ok(!ask(door, { ...env, FRONT_DOOR_MANAGED: '1' }, 'resume').said.accounts.includes('carl'));
  assert.ok(data(door).accounts.carl.suspended, 'still still while it moves');
  // The move stops after that resume: its release alone starts carl, on a machine running again.
  assert.equal(ask(door, env, 'release-account', '--account', 'carl').said.changed, true);
  assert.ok(!data(door).accounts.carl.suspended && !data(door).accounts.carl.moving, 'released and running');
  // Held, paused, released while still paused: carl stays the pause's, and the resume starts it.
  ask(door, env, 'hold-account', '--account', 'carl');
  ask(door, { ...env, FRONT_DOOR_MANAGED: '1' }, 'suspend');
  ask(door, env, 'release-account', '--account', 'carl');
  assert.ok(data(door).accounts.carl.suspended, 'still paused');
  ask(door, { ...env, FRONT_DOOR_MANAGED: '1' }, 'resume');
  assert.ok(!data(door).accounts.carl.suspended, 'the resume starts it');

  // dora suspended by the admin is held as she is, and a release leaves her suspended.
  assert.equal((await a.post('/admin/accounts/dora/suspend', { name: 'dora' })).status, 200);
  assert.equal(ask(door, env, 'hold-account', '--account', 'dora').said.changed, true, 'moving');
  assert.ok(!data(door).accounts.dora.held, 'her suspension stays the admin\'s');
  assert.equal(ask(door, env, 'release-account', '--account', 'dora').said.changed, true);
  assert.ok(data(door).accounts.dora.suspended, 'still the admin\'s suspension');
  // The machine paused, then carl held, then the machine resumed, then the move stopped: carl runs, as the resume
  // would have had him.
  ask(door, { ...env, FRONT_DOOR_MANAGED: '1' }, 'suspend');
  ask(door, env, 'hold-account', '--account', 'carl');
  assert.ok(!ask(door, { ...env, FRONT_DOOR_MANAGED: '1' }, 'resume').said.accounts.includes('carl'), 'not resumed while he moves');
  assert.ok(data(door).accounts.carl.suspended);
  ask(door, env, 'release-account', '--account', 'carl');
  assert.ok(!data(door).accounts.carl.suspended, 'released and running');
  const none = ask(door, env, 'hold-account', '--account', 'eve');
  assert.deepEqual([none.status, none.said.state], [3, 'refused']);
  // With a boat.dev key, the held account's machines there couldn't be removed at its delete: none is held.
  fs.writeFileSync(path.join(door.data, 'boat.json'), JSON.stringify({ key: 'boat_goodkey12345' }));
  const boat = ask(door, env, 'hold-account', '--account', 'carl');
  assert.deepEqual([boat.status, boat.said.state], [3, 'refused']);
  assert.match(boat.said.error, /boat\.dev key/);
  assert.ok(!data(door).accounts.carl.suspended);
});

test('self-hosted, several: an import beside an account with no share of its own is made', async (t) => {
  const door = await startFrontDoor({ env: {} });
  t.after(() => door.stop());
  for (const account of ['carl', 'dora']) {
    const made = ask(door, {}, 'import-account', '--account', account, '--record', '/nonexistent');
    assert.deepEqual(made.said, { state: 'imported', account }, made.stderr || account);
  }
});

test('an import keeps the other machine\'s "when" for updates: an older autoUpdate false is manual, a "ready" stays, none is the default (ADR 271)', async (t) => {
  // A machine with an admin and root's step taking requests: the front door plans its switches, so every account is pinned (see front-door-update-pin.test.js for the others).
  const env = { FRONT_DOOR_ADMIN: 'root-admin', FRONT_DOOR_REQUESTS: tmp(t) };
  const door = await startFrontDoor({ env });
  t.after(() => door.stop());
  const entries = { ann: { updateWhen: 'ready' }, bob: {}, cat: { updateWhen: 'manual' }, dan: { updateWhen: 'sometime' }, eve: { updateWhen: 'night', autoUpdate: false } };
  for (const [account, entry] of Object.entries(entries)) {
    const file = path.join(tmp(t), `${account}.json`);
    fs.writeFileSync(file, JSON.stringify({ accounts: { [account]: { created: '2026-10-01T10:00:00.000Z', ...entry } } }));
    const made = ask(door, env, 'import-account', '--account', account, '--record', file);
    assert.deepEqual(made.said, { state: 'imported', account }, made.stderr || account);
  }
  const kept = data(door).accounts;
  assert.deepEqual([kept.ann.updateWhen, kept.ann.autoUpdate], ['ready', false], 'ready is kept, in words');
  assert.deepEqual([kept.bob.updateWhen, kept.bob.autoUpdate], ['night', false], 'none is the default');
  assert.deepEqual([kept.cat.updateWhen, kept.cat.autoUpdate], ['manual', false]);
  assert.deepEqual([kept.dan.updateWhen, kept.dan.autoUpdate], ['night', false], 'what it does not know is the default');
  assert.deepEqual([kept.eve.updateWhen, kept.eve.autoUpdate], ['night', false], 'the "when" it says wins over the old field');
  assert.ok(Object.values(kept).every((a) => a.autoUpdate === false), 'root\'s step leaves every account waiting: the front door switches them (#1689)');
});
