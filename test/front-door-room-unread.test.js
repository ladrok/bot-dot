// A room's unread state, kept by the front door (#2292): per account and room the last message read; a room as the
// apps get it carries `unread` (others' messages only) and `firstUnread`, where the "New" line goes; a route marks a
// room read, and the account's other apps are told.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const passkey = require('./fixtures/soft-passkey');
const { startFrontDoor, standIn } = require('./front-door-helpers');
const { waitFor } = require('./helpers');
const rooms = require('../lib/front-door/rooms');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rooms-unread-'));

test('unread: counts the others\' messages and bots\' replies after the last one read, not notices or one\'s own', () => {
  const dir = tmp();
  const store = rooms.open(dir);
  const t0 = Date.parse('2026-12-13T10:00:00Z');
  const room = store.create('ann', 'R', t0);
  assert.deepEqual(pick(store.shown(room, [], 'ann')), { unread: 0, firstUnread: null });
  const { token } = store.makeLink(room.id, 'ann', t0);
  store.joinByLink(token, 'bob', t0 + 1); // a notice: ann's unread stays 0
  assert.equal(store.shown(room, [], 'ann').unread, 0);
  assert.equal(store.shown(room, [], 'bob').unread, 0, 'one who joins starts with everything before read');
  store.addBot(room.id, 'ann', { id: 'scout', name: 'Scout' }, t0 + 2);
  const hi = store.post(room.id, 'bob', { text: 'Hi' }, t0 + 3).message;
  store.post(room.id, 'bob', { text: 'Again' }, t0 + 4);
  assert.deepEqual(pick(store.shown(room, [], 'ann')), { unread: 2, firstUnread: hi.id });
  assert.equal(store.shown(room, [], 'bob').unread, 0, 'writing reads what came before');
  const r = store.reply(room.id, { account: 'ann', id: 'scout' }, 'On it', t0 + 5).message;
  assert.equal(store.shown(room, [], 'ann').unread, 3, "one's own bot's reply is new to its owner too");
  assert.deepEqual(pick(store.shown(room, [], 'bob')), { unread: 1, firstUnread: r.id });
  assert.equal(store.unread(store.get(room.id), 'bob').unread, 1);

  // Read up to a message: what came after it stays unread. Never back.
  store.markRead(room.id, 'ann', hi.id);
  assert.equal(store.shown(room, [], 'ann').unread, 2);
  store.markRead(room.id, 'ann');
  assert.deepEqual(pick(store.shown(room, [], 'ann')), { unread: 0, firstUnread: null });
  store.markRead(room.id, 'ann', hi.id);
  assert.equal(store.shown(room, [], 'ann').unread, 0);
  assert.throws(() => store.markRead(room.id, 'ann', 'f'.repeat(32)), (e) => e.status === 404);
  assert.throws(() => store.markRead(room.id, 'cat'), (e) => e.status === 404);

  // Kept in the file, and the shown room without an account has none of it.
  const again = rooms.open(dir);
  assert.equal(again.shown(again.get(room.id), [], 'bob').unread, 1);
  assert.equal('unread' in again.shown(again.get(room.id)), false);
  assert.equal(JSON.stringify(again.shown(again.get(room.id), [], 'ann')).includes('"read"'), false, 'whose read is where is nobody else\'s');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('unread: rooms kept before it are all read, and a read message that is gone counts all that is kept', () => {
  const dir = tmp();
  const store = rooms.open(dir);
  const room = store.create('ann', 'R');
  store.invite(room.id, 'ann', 'bob', () => true);
  store.accept(room.id, 'bob');
  store.post(room.id, 'bob', { text: 'Old' });
  // As a room's file from before #2292: no `read`.
  const file = path.join(dir, 'rooms', `${room.id}.json`);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete data.read;
  fs.writeFileSync(file, JSON.stringify(data));
  const old = rooms.open(dir);
  assert.equal(old.shown(old.get(room.id), [], 'ann').unread, 0);
  old.post(room.id, 'bob', { text: 'New' });
  assert.equal(old.shown(old.get(room.id), [], 'ann').unread, 1);
  // ann's last read message falls out of what the room keeps.
  for (let i = 0; i < rooms.KEPT; i++) old.post(room.id, 'bob', { text: `m${i}` });
  assert.equal(old.shown(old.get(room.id), [], 'ann').unread, rooms.KEPT);
  // Leaving forgets it.
  old.leave(room.id, 'bob');
  assert.equal('bob' in old.get(room.id).read, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

const pick = (r) => ({ unread: r.unread, firstUnread: r.firstUnread });

// ---------- through the front door ----------

let door;
const stands = {};
before(async () => {
  door = await startFrontDoor({ env: { FRONT_DOOR_ADMIN: 'ann' } });
  stands.ann = await standIn(door, 'ann', { answer: noticeOk });
});
after(async () => {
  await door?.stop();
  for (const s of Object.values(stands)) s.close();
});
function noticeOk(req) { return req.url === '/api/room-notice' ? [200, { ok: true }] : null; }

async function signUp(name, link) {
  const b = door.browser();
  const key = passkey.create({ rpId: door.rpId, origin: door.origin });
  const options = await b.post(`${link.path}/options`, { name });
  assert.equal(options.status, 200, options.text);
  const done = await b.post(link.path, { name, credential: key.register(options.data.publicKey) });
  assert.equal(done.status, 201, done.text);
  return b;
}
let annB = null;
const admin = async () => (annB ||= await signUp('ann', door.firstLink));
async function owner(name) {
  const link = (await (await admin()).post('/admin/links', {})).data.url;
  stands[name] = await standIn(door, name, { answer: noticeOk });
  return signUp(name, { path: new URL(link).pathname });
}
function events(b) {
  const got = [];
  const req = http.request({ host: '127.0.0.1', port: door.port, path: '/front-door/rooms/events', headers: { Host: `localhost:${door.port}`, Cookie: b.cookie() } }, (res) => {
    let buf = '';
    res.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const ev = block.match(/^event: (.*)$/m);
        const data = block.match(/^data: (.*)$/m);
        if (ev && data) got.push({ event: ev[1], data: JSON.parse(data[1]) });
      }
    });
  });
  req.end();
  return { got, close: () => req.destroy() };
}

test('the front door: rooms carry unread for the session, a new message says it live, and marking read tells the other apps', async () => {
  const a = await admin();
  assert.deepEqual((await a.post('/admin/rooms', { on: true })).data, { on: true });
  assert.equal((await a.get('/front-door/session')).data.roomUnread, true);
  const bob = await owner('bob');
  const room = (await a.post('/front-door/rooms', { name: 'Unread' })).data.room;
  const token = new URL((await a.post(`/front-door/rooms/${room.id}/link`, {})).data.link.url).hash.split('=')[1];
  assert.equal((await bob.post(`/front-door/rooms/join/${token}`, {})).status, 200);
  const annLive = events(a);
  try {
    await waitFor(() => annLive.got.length >= 0);
    const said = (await bob.post(`/front-door/rooms/${room.id}/messages`, { text: 'Hi' })).data.message;
    await waitFor(() => annLive.got.some((e) => e.event === 'room_message' && e.data.message.id === said.id), { what: 'the message event' });
    const ev = annLive.got.find((e) => e.event === 'room_message' && e.data.message.id === said.id).data;
    assert.deepEqual({ unread: ev.unread, firstUnread: ev.firstUnread }, { unread: 1, firstUnread: said.id });
    const listed = (await a.get('/front-door/rooms')).data.rooms.find((r) => r.id === room.id);
    assert.deepEqual(pick(listed), { unread: 1, firstUnread: said.id });
    assert.equal((await bob.get(`/front-door/rooms/${room.id}`)).data.room.unread, 0);

    const read = await a.post(`/front-door/rooms/${room.id}/read`, { message: said.id });
    assert.equal(read.status, 200, read.text);
    assert.deepEqual(pick(read.data.room), { unread: 0, firstUnread: null });
    await waitFor(() => annLive.got.some((e) => e.event === 'room' && e.data.room.id === room.id && e.data.room.unread === 0), { what: 'the room read, told' });
    assert.equal((await a.post(`/front-door/rooms/${room.id}/read`, { message: 'nope' })).status, 404);
    assert.equal((await door.browser().post(`/front-door/rooms/${room.id}/read`, {})).status, 401);
    const cat = await owner('cat');
    assert.equal((await cat.post(`/front-door/rooms/${room.id}/read`, {})).status, 404);
    // Each member is told the room with its own count.
    const bobLive = events(bob);
    try {
      await a.post(`/front-door/rooms/${room.id}/name`, { name: 'Unread 2' });
      await waitFor(() => bobLive.got.some((e) => e.event === 'room' && e.data.room.name === 'Unread 2'), { what: "bob's room event" });
      assert.equal(bobLive.got.find((e) => e.event === 'room' && e.data.room.name === 'Unread 2').data.room.unread, 0);
    } finally { bobLive.close(); }
  } finally { annLive.close(); }
});
