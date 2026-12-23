// An open live feed ends with its session (#2618). The front door checks a session when a request comes, so a feed
// (/api/events), the rooms' feed and a WebSocket that were open when the session ended went on: a signed-out Android phone
// went on ringing replies. Each is now closed when its session ends, and another session's, or another account's, stays
// open: a sign-out, "Sign out everywhere" (from the account and from the admin), a new passkey from a sign-in link, and a
// deletion.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const net = require('net');
const passkey = require('./fixtures/soft-passkey');
const { startFrontDoor, standIn } = require('./front-door-helpers');
const { waitFor } = require('./helpers');
const { create } = require('../lib/front-door/open-requests');

let door;
const stands = {};
const keys = {};
let admin;
const NAMES = ['ann', 'bob', 'cat', 'dan'];
before(async () => {
  door = await startFrontDoor({ env: { FRONT_DOOR_ADMIN: 'ann' } });
  for (const name of NAMES) {
    stands[name] = await standIn(door, name, {
      answer: () => [200, { account: name }],
      stream: (req) => req.url === '/api/events',
      upgradeAs: (req) => (req.url === '/api/screen' ? 'open' : null),
    });
  }
  admin = await signUp('ann', door.firstLink);
  assert.deepEqual((await admin.post('/admin/rooms', { on: true })).data, { on: true });
  for (const name of NAMES.slice(1)) await signUp(name, (await admin.post('/admin/links', {})).data.url);
});
after(async () => {
  await door?.stop();
  for (const s of Object.values(stands)) s.close();
});

async function signUp(name, link) {
  const p = typeof link === 'string' ? new URL(link).pathname : link.path;
  const b = door.browser();
  const key = passkey.create({ rpId: door.rpId, origin: door.origin });
  const options = await b.post(`${p}/options`, { name });
  const r = await b.post(p, { name, credential: key.register(options.data.publicKey) });
  assert.equal(r.status, 201, r.text);
  keys[name] = key;
  return b;
}
async function signIn(name) {
  const b = door.browser();
  const options = await b.post('/sign-in/options', {});
  const r = await b.post('/sign-in', { credential: keys[name].signIn(options.data.publicKey) });
  assert.equal(r.status, 200, r.text);
  return b;
}

// A feed as an app holds it: its answer's status, whether it is open, and a promise of its end.
function feed(b, path = '/api/events') {
  const out = { status: 0, open: true };
  out.ended = new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: door.port, path, headers: { Host: new URL(door.origin).host, Cookie: b.cookie() } }, (res) => {
      out.status = res.statusCode;
      res.on('data', () => {});
      res.on('close', () => { out.open = false; resolve(); });
    });
    req.on('error', () => { out.open = false; resolve(); });
    req.end();
    out.close = () => req.destroy();
  });
  return out;
}
// A WebSocket the stand-in has accepted, held open.
function socketOf(b, path = '/api/screen') {
  const out = { open: true, answered: false };
  const s = net.connect(door.port, '127.0.0.1', () => {
    s.write(`GET ${path} HTTP/1.1\r\nHost: ${new URL(door.origin).host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nCookie: ${b.cookie()}\r\n\r\n`);
  });
  out.ended = new Promise((resolve) => s.on('close', () => { out.open = false; resolve(); }));
  s.on('data', (c) => { if (String(c).startsWith('HTTP/1.1 101')) out.answered = true; });
  s.on('error', () => {});
  out.close = () => s.destroy();
  return out;
}
const live = async (...feeds) => { for (const f of feeds) await waitFor(() => f.status === 200 || f.answered, { what: 'a feed to open' }); };
const stillOpen = async (...feeds) => { await new Promise((r) => setTimeout(r, 150)); for (const f of feeds) assert.equal(f.open, true, 'it stays open'); };
const gone = (f) => Promise.race([f.ended, new Promise((_, no) => setTimeout(() => no(new Error('the feed stayed open')), 5000).unref())]);

test('a sign-out ends the feeds of its session and no other', async () => {
  const phone = await signIn('bob');
  const laptop = await signIn('bob');
  const other = await signIn('cat');
  const [a, b, c] = [feed(phone), feed(laptop), feed(other)];
  await live(a, b, c);
  assert.equal((await phone.post('/sign-out', {})).status, 200);
  await gone(a);
  await stillOpen(b, c);
  assert.equal((await laptop.get('/api/bots')).status, 200, 'the other session goes on');
  assert.equal((await door.browser().get('/api/events')).status, 401, 'the next feed is refused');
  b.close(); c.close();
});

test('"Sign out everywhere" ends every feed of the account, and no other account', async () => {
  const sessions = [await signIn('bob'), await signIn('bob')];
  const other = await signIn('cat');
  const feeds = sessions.map((s) => feed(s));
  const elsewhere = feed(other);
  await live(...feeds, elsewhere);
  assert.equal((await sessions[0].post('/sign-out-everywhere', {})).status, 200);
  await Promise.all(feeds.map(gone));
  await stillOpen(elsewhere);
  elsewhere.close();
});

test('the admin signing an account out everywhere ends its feeds, the rooms feed and its WebSockets', async () => {
  const s = await signIn('bob');
  const [events, rooms, screen] = [feed(s), feed(s, '/front-door/rooms/events'), socketOf(s)];
  await live(events, rooms, screen);
  assert.equal((await admin.post('/admin/accounts/bob/sign-out', {})).status, 200);
  await Promise.all([events, rooms, screen].map(gone));
  assert.equal((await s.get('/api/bots')).status, 401);
});

test("a new passkey from the admin's sign-in link ends the account's feeds", async () => {
  const s = await signIn('dan');
  const f = feed(s);
  await live(f);
  const link = (await admin.post('/admin/accounts/dan/sign-in-link', {})).data.url;
  const p = new URL(link).pathname;
  const b = door.browser();
  const key = passkey.create({ rpId: door.rpId, origin: door.origin });
  const options = await b.post(`${p}/options`, { name: 'dan' });
  assert.equal((await b.post(p, { name: 'dan', credential: key.register(options.data.publicKey) })).status, 201);
  await gone(f);
  keys.dan = key;
});

test("an account's deletion ends its feeds", async () => {
  const s = await signIn('cat');
  const f = feed(s);
  await live(f);
  assert.equal((await admin.post('/admin/accounts/cat/delete', { name: 'cat' })).status, 200);
  await gone(f);
});

test('the open requests of a session: kept under it and its account, forgotten as they close', () => {
  const held = create();
  const ended = [];
  const mine = held.add('bob', 's1', () => ended.push('s1'));
  held.add('bob', 's2', () => ended.push('s2'));
  held.add('cat', 's3', () => ended.push('s3'));
  assert.equal(held.count(), 3);
  mine();
  assert.equal(held.endSession('s1'), 0, 'a request that closed is not ended again');
  assert.equal(held.endAccount('bob'), 1);
  assert.deepEqual(ended, ['s2']);
  assert.equal(held.add('bob', null, () => {})(), undefined, 'no session, nothing kept');
  assert.equal(held.count(), 1);
  assert.equal(held.endAccount('cat'), 1);
  assert.equal(held.count(), 0);
});
