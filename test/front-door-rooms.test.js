// Shared rooms in the front door (ADR 060, #318): the admin's switch, rooms, invites, bots added by their owners, and
// turns given to mentioned bots through their own account's botdot server (stand-ins here, answering room-bots and
// room-turn as #315 and #316 describe them).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const passkey = require('./fixtures/soft-passkey');
const { startFrontDoor, standIn, ownSeen } = require('./front-door-helpers');
const { waitFor } = require('./helpers');
const rooms = require('../lib/front-door/rooms');

let door;
const stands = {};
// What each stand-in account says: its bots with their room settings, and what a turn answers.
const accounts = {};
const turnsAsked = []; // { account, headers, body }

function account(name) {
  accounts[name] = { bots: [], reply: (body) => [200, { reply: `Hello from ${body.bot}` }] };
  return accounts[name];
}
const answer = (name) => (req) => {
  const a = accounts[name];
  const sent = stands[name].seen.at(-1);
  if (req.url === '/api/room-bots') {
    if (req.headers['x-botdot-room'] !== '1') return [403, { error: 'Not from the front door' }];
    return [200, { bots: a.bots }];
  }
  if (req.url === '/api/room-turn') {
    const body = JSON.parse(sent.body);
    turnsAsked.push({ account: name, headers: req.headers, body });
    return a.reply(body);
  }
  if (req.url === '/api/room-notice') return [200, { ok: true }];
  return null;
};

before(async () => {
  door = await startFrontDoor({ env: { FRONT_DOOR_ADMIN: 'ann' } });
  account('ann');
  stands.ann = await standIn(door, 'ann', { answer: answer('ann') });
});
after(async () => {
  await door?.stop();
  for (const s of Object.values(stands)) s.close();
});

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
  account(name);
  stands[name] = await standIn(door, name, { answer: answer(name) });
  return signUp(name, { path: new URL(link).pathname });
}
const bot = (id, name, rooms = { allowRooms: true, whoMayMention: 'owner' }) => ({ id, name, emoji: '🤖', color: '#336699', rooms });

// The live events of a session, as they come: [{ event, data }].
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
const messagesOf = async (b, id) => (await b.get(`/front-door/rooms/${id}/messages`)).data.messages;

test('rooms are off until the admin turns them on, and only the admin reaches the switch', async () => {
  const a = await admin();
  const session = await a.get('/front-door/session');
  assert.equal(session.data.account, 'ann');
  assert.equal(session.data.rooms, false);
  assert.equal((await a.get('/front-door/rooms')).status, 404);
  assert.equal((await a.post('/front-door/rooms', { name: 'x' })).status, 404);
  const bob = await owner('bob');
  assert.equal((await bob.get('/admin/rooms')).status, 404);
  assert.equal((await bob.post('/admin/rooms', { on: true })).status, 404);
  assert.deepEqual((await a.get('/admin/rooms')).data, { on: false });
  assert.equal((await a.post('/admin/rooms', { on: 'yes' })).status, 400);
  assert.deepEqual((await a.post('/admin/rooms', { on: true })).data, { on: true });
  assert.equal((await bob.get('/front-door/session')).data.rooms, true);
  assert.equal((await bob.get('/front-door/session')).data.account, 'bob');
  assert.deepEqual((await bob.get('/front-door/rooms')).data, { rooms: [], invites: [] });
  assert.equal((await door.browser().get('/front-door/rooms')).status, 401);
  assert.match((await a.get('/admin')).text, /Shared rooms/);
});

test('a room: made, an account invited by name accepts, a stranger sees nothing, and both are told live', async () => {
  const a = await admin();
  const cat = await owner('cat');
  const dan = await owner('dan');
  const catLive = events(cat);
  try {
    const made = await a.post('/front-door/rooms', { name: '  Planning\nroom ' });
    assert.equal(made.status, 201, made.text);
    const room = made.data.room;
    assert.equal(room.name, 'Planning room');
    assert.equal(room.by, 'ann');
    assert.deepEqual(room.members.map((m) => m.account), ['ann']);
    assert.equal((await a.post('/front-door/rooms', { name: ' ' })).status, 400);
    assert.equal((await a.post('/front-door/rooms', { name: 'x'.repeat(61) })).status, 400);

    assert.equal((await a.post(`/front-door/rooms/${room.id}/invite`, { account: 'nobody' })).status, 404);
    const inv = await a.post(`/front-door/rooms/${room.id}/invite`, { account: 'cat' });
    assert.equal(inv.status, 200, inv.text);
    assert.equal((await a.post(`/front-door/rooms/${room.id}/invite`, { account: 'cat' })).status, 409);
    await waitFor(() => catLive.got.some((e) => e.event === 'invite' && e.data.room.id === room.id), { what: 'the invite event' });
    assert.deepEqual((await cat.get('/front-door/rooms')).data.invites.map((i) => [i.room.id, i.by]), [[room.id, 'ann']]);
    // Invited is not a member: it reads nothing yet.
    assert.equal((await cat.get(`/front-door/rooms/${room.id}`)).status, 404);
    assert.equal((await cat.get(`/front-door/rooms/${room.id}/messages`)).status, 404);
    // A stranger: as if there were no room, also for an invitation it doesn't have.
    assert.equal((await dan.get(`/front-door/rooms/${room.id}`)).status, 404);
    assert.equal((await dan.post(`/front-door/rooms/${room.id}/accept`, {})).status, 404);
    assert.equal((await dan.post(`/front-door/rooms/${room.id}/messages`, { text: 'hi' })).status, 404);
    assert.equal((await dan.post(`/front-door/rooms/${room.id}/invite`, { account: 'dan' })).status, 404);

    const joined = await cat.post(`/front-door/rooms/${room.id}/accept`, {});
    assert.equal(joined.status, 200, joined.text);
    assert.deepEqual(joined.data.room.members.map((m) => m.account), ['ann', 'cat']);
    assert.deepEqual((await cat.get('/front-door/rooms')).data.rooms.map((r) => r.id), [room.id]);
    const said = await cat.post(`/front-door/rooms/${room.id}/messages`, { text: 'Hi all', key: 'k1' });
    assert.equal(said.status, 201, said.text);
    assert.deepEqual({ account: said.data.message.account, bot: said.data.message.bot, text: said.data.message.text, kind: said.data.message.kind }, { account: 'cat', bot: null, text: 'Hi all', kind: 'text' });
    const again = await cat.post(`/front-door/rooms/${room.id}/messages`, { text: 'Hi all', key: 'k1' });
    assert.equal(again.status, 200);
    assert.equal(again.data.message.id, said.data.message.id);
    await waitFor(() => catLive.got.some((e) => e.event === 'room_message' && e.data.message.id === said.data.message.id), { what: 'the message event' });
    const list = await messagesOf(a, room.id);
    assert.deepEqual(list.map((m) => m.kind === 'notice' ? `notice: ${m.text}` : `${m.account}: ${m.text}`), ['notice: cat joined the room.', 'cat: Hi all']);
    assert.equal((await a.post(`/front-door/rooms/${room.id}/messages`, { text: 'x'.repeat(rooms.TEXT_MAX + 1) })).status, 400);
    assert.equal((await a.post(`/front-door/rooms/${room.id}/messages`, { text: '  ' })).status, 400);

    // Only its maker deletes it; another member leaves.
    assert.equal((await cat.post(`/front-door/rooms/${room.id}/delete`, {})).status, 403);
    assert.equal((await cat.post(`/front-door/rooms/${room.id}/leave`, {})).status, 200);
    await waitFor(() => catLive.got.some((e) => e.event === 'room_gone' && e.data.id === room.id), { what: 'room_gone' });
    assert.equal((await cat.get(`/front-door/rooms/${room.id}`)).status, 404);
    assert.equal((await a.post(`/front-door/rooms/${room.id}/delete`, {})).status, 200);
    assert.equal((await a.get(`/front-door/rooms/${room.id}`)).status, 404);
  } finally { catLive.close(); }
});

test('an owner adds only their own bot that its settings let in (an older account server); a mention gives it a turn through its own account', async () => {
  const a = await admin();
  const eve = await owner('eve');
  accounts.ann.bots = [bot('scout', 'Scout'), bot('shy', 'Shy', { allowRooms: false, whoMayMention: 'owner' })];
  accounts.eve.bots = [bot('helper', 'Helper Bee', { allowRooms: true, whoMayMention: 'anyone' })];
  const room = (await a.post('/front-door/rooms', { name: 'Mixed' })).data.room;
  await a.post(`/front-door/rooms/${room.id}/invite`, { account: 'eve' });
  await eve.post(`/front-door/rooms/${room.id}/accept`, {});

  assert.equal((await a.post(`/front-door/rooms/${room.id}/bots`, { bot: 'helper' })).status, 404, "eve's bot is not ann's to add");
  const kept = await a.post(`/front-door/rooms/${room.id}/bots`, { bot: 'shy' });
  assert.equal(kept.status, 403);
  assert.equal(kept.data.error, 'Shy is kept out of rooms. Turn "Rooms" on in its settings first.');
  const absent = await a.post(`/front-door/rooms/${room.id}/bots`, { bot: 'ghost' });
  assert.equal(absent.status, 404);
  assert.equal(absent.data.error, 'You have no such bot.');
  const added = await a.post(`/front-door/rooms/${room.id}/bots`, { bot: 'scout' });
  assert.equal(added.status, 200, added.text);
  assert.deepEqual(added.data.room.bots, [{ account: 'ann', id: 'scout', name: 'Scout', emoji: '🤖', color: '#336699' }]);
  assert.equal((await a.post(`/front-door/rooms/${room.id}/bots`, { bot: 'scout' })).status, 409);
  assert.equal((await eve.post(`/front-door/rooms/${room.id}/bots`, { bot: 'helper' })).status, 200);
  assert.equal((await eve.post(`/front-door/rooms/${room.id}/bots/remove`, { bot: 'scout' })).status, 404, 'only its owner takes a bot out');

  // ann mentions her own bot: it answers, labelled by the front door.
  const asked = turnsAsked.length;
  const sent = await a.post(`/front-door/rooms/${room.id}/messages`, { text: 'What now, @scout? (`@HelperBee` in code names nobody)' });
  assert.equal(sent.status, 201, sent.text);
  assert.deepEqual(sent.data.message.mentions, [{ account: 'ann', bot: 'scout', name: 'Scout' }]);
  await waitFor(async () => (await messagesOf(a, room.id)).some((m) => m.bot?.id === 'scout'), { what: "Scout's reply" });
  const turn = turnsAsked.slice(asked);
  assert.equal(turn.length, 1);
  assert.equal(turn[0].account, 'ann');
  assert.equal(turn[0].headers['x-botdot-room'], '1');
  assert.equal(turn[0].headers['x-bot-dot'], '1', 'a botdot server takes no write without it');
  assert.equal(turn[0].headers['x-botdot-account'], 'ann');
  assert.equal(turn[0].body.bot, 'scout');
  assert.deepEqual(turn[0].body.room, { id: room.id, name: 'Mixed' });
  assert.deepEqual(turn[0].body.bots, [{ account: 'ann', name: 'Scout', id: 'scout' }, { account: 'eve', name: 'Helper Bee' }], "the room's bots, for its turn to name, another account's without its id (#2295)");
  const last = turn[0].body.messages.at(-1);
  assert.deepEqual({ ...last, at: undefined }, { account: 'ann', name: 'ann', bot: false, text: sent.data.message.text, at: undefined });
  assert.ok(turn[0].body.messages.every((m) => !/joined|added/.test(m.text)), 'no notices in a transcript');
  const reply = (await messagesOf(a, room.id)).find((m) => m.bot?.id === 'scout');
  assert.deepEqual({ account: reply.account, bot: reply.bot, text: reply.text }, { account: 'ann', bot: { id: 'scout', name: 'Scout' }, text: 'Hello from scout' });

  // eve mentions ann's bot, which answers only ann: no turn, a notice. eve's bot answers anyone.
  const before2 = turnsAsked.length;
  await eve.post(`/front-door/rooms/${room.id}/messages`, { text: '@Scout and @helper bee, hi' });
  await waitFor(async () => (await messagesOf(eve, room.id)).some((m) => m.bot?.id === 'helper'), { what: "Helper Bee's reply" });
  await waitFor(async () => (await messagesOf(eve, room.id)).some((m) => m.kind === 'notice' && m.text === 'Scout · ann answers only ann here.'), { what: 'the refusal notice' });
  assert.deepEqual(turnsAsked.slice(before2).map((t) => `${t.account}/${t.body.bot}`), ['eve/helper']);
  // ann mentions eve's bot, which answers anyone.
  const before3 = turnsAsked.length;
  await a.post(`/front-door/rooms/${room.id}/messages`, { text: 'thanks', mentions: [{ account: 'eve', bot: 'helper' }] });
  await waitFor(() => turnsAsked.length > before3, { what: 'the picked mention' });
  assert.equal(turnsAsked.at(-1).body.messages.at(-1).account, 'ann');

  // The account refuses on its own: its sentence is the notice.
  accounts.eve.reply = () => [403, { error: 'Helper Bee answers only its owner in this room.' }];
  await a.post(`/front-door/rooms/${room.id}/messages`, { text: '@HelperBee again' });
  await waitFor(async () => (await messagesOf(a, room.id)).some((m) => m.kind === 'notice' && m.text === 'Helper Bee answers only its owner in this room.'), { what: "the account's refusal" });
  accounts.eve.reply = () => [502, { error: 'failed' }];
  await a.post(`/front-door/rooms/${room.id}/messages`, { text: '@HelperBee once more' });
  await waitFor(async () => (await messagesOf(a, room.id)).some((m) => m.kind === 'notice' && m.text === 'Helper Bee · eve could not answer.'), { what: 'the failure notice' });

  // eve leaves: her bot goes with her.
  await eve.post(`/front-door/rooms/${room.id}/leave`, {});
  assert.deepEqual((await a.get(`/front-door/rooms/${room.id}`)).data.room.bots.map((b) => b.id), ['scout']);
});

test("bots hand on by naming each other, and stop after 12 replies without a person", async () => {
  const fay = await owner('fay');
  accounts.fay.bots = [bot('ping', 'Ping'), bot('pong', 'Pong')];
  accounts.fay.reply = (body) => [200, { reply: body.bot === 'ping' ? 'Over to you @Pong' : 'Back to you @Ping' }];
  const room = (await fay.post('/front-door/rooms', { name: 'Loop' })).data.room;
  await fay.post(`/front-door/rooms/${room.id}/bots`, { bot: 'ping' });
  await fay.post(`/front-door/rooms/${room.id}/bots`, { bot: 'pong' });
  await fay.post(`/front-door/rooms/${room.id}/messages`, { text: 'Start, @Ping' });
  await waitFor(async () => (await messagesOf(fay, room.id)).some((m) => /stopped after 12 replies/.test(m.text)), { what: 'the line to stop', timeout: 20_000 });
  const replies = (await messagesOf(fay, room.id)).filter((m) => m.bot);
  assert.equal(replies.length, 12);
  assert.deepEqual(replies[0].mentions, [{ account: 'fay', bot: 'pong', name: 'Pong' }]);
  const asking = turnsAsked.filter((t) => t.account === 'fay').at(-1).body.messages.at(-1);
  assert.equal(asking.bot, true);
  assert.equal(asking.name, 'Ping');
  // The account no longer lists it (an account on an older botdot leaves out a bot its owner kept out, #316): no turn.
  accounts.fay.bots = [bot('ping', 'Ping')];
  await fay.post(`/front-door/rooms/${room.id}/messages`, { text: '@Pong?' });
  await waitFor(async () => (await messagesOf(fay, room.id)).some((m) => m.text === 'Pong · fay is kept out of rooms by its owner.'), { what: 'the kept-out notice' });
});

test('a later bot named in one message reads the replies before its turn, and a handed-on turn the replies after the hand-on (#2289)', async () => {
  const kim = await owner('kim');
  const anyone = { allowRooms: true, whoMayMention: 'anyone' };
  accounts.kim.bots = [bot('ant', 'Ant', anyone), bot('bee', 'Bee', anyone), bot('cat', 'Cat', anyone)];
  accounts.kim.reply = (body) => [200, { reply: { ant: 'Ant here. Over to you @Cat', bee: 'Bee here.', cat: 'Cat here.' }[body.bot] }];
  const room = (await kim.post('/front-door/rooms', { name: 'Order' })).data.room;
  for (const b of ['ant', 'bee', 'cat']) await kim.post(`/front-door/rooms/${room.id}/bots`, { bot: b });
  const asked = turnsAsked.length;
  const sent = await kim.post(`/front-door/rooms/${room.id}/messages`, { text: '@Ant and @Bee, go' });
  await waitFor(async () => (await messagesOf(kim, room.id)).some((m) => m.bot?.id === 'cat'), { what: "Cat's reply" });
  const turns = Object.fromEntries(turnsAsked.slice(asked).map((t) => [t.body.bot, t.body]));
  assert.deepEqual(Object.keys(turns), ['ant', 'bee', 'cat'], 'the order is kept');
  assert.equal(turns.ant.messages.at(-1).text, sent.data.message.text);
  assert.deepEqual(turns.ant.after, [], 'the first bot has nobody before it');
  assert.equal(turns.bee.messages.at(-1).text, sent.data.message.text, 'the message that asks stays the last of messages');
  assert.deepEqual(turns.bee.after.map((m) => [m.name, m.bot, m.text]), [['Ant', true, 'Ant here. Over to you @Cat']]);
  assert.equal(turns.cat.messages.at(-1).text, 'Ant here. Over to you @Cat', 'a handed-on turn is asked by the hand-on reply');
  assert.deepEqual(turns.cat.after.map((m) => m.text), ['Bee here.'], 'and reads what came after it');
});

test("a person's own x-botdot-room never reaches an account, and a deleted account leaves its rooms", async () => {
  const a = await admin();
  const gus = await owner('gus');
  const sent = await gus.get('/api/anything', { 'x-botdot-room': '1' });
  assert.equal(sent.status, 200);
  assert.equal(ownSeen(stands.gus).at(-1).headers['x-botdot-room'], undefined);
  const room = (await a.post('/front-door/rooms', { name: 'With gus' })).data.room;
  await a.post(`/front-door/rooms/${room.id}/invite`, { account: 'gus' });
  await gus.post(`/front-door/rooms/${room.id}/accept`, {});
  assert.equal((await a.post('/admin/accounts/gus/delete', { name: 'gus' })).status, 200);
  assert.deepEqual((await a.get(`/front-door/rooms/${room.id}`)).data.room.members.map((m) => m.account), ['ann']);
});

test('turned off, every room route is 404 and the rooms are kept', async () => {
  const a = await admin();
  const room = (await a.post('/front-door/rooms', { name: 'Kept' })).data.room;
  await a.post('/admin/rooms', { on: false });
  assert.equal((await a.get('/front-door/rooms')).status, 404);
  assert.equal((await a.get('/front-door/session')).data.rooms, false);
  await a.post('/admin/rooms', { on: true });
  assert.equal((await a.get(`/front-door/rooms/${room.id}`)).data.room.name, 'Kept');
});

test("a room's invite link: only its maker makes or takes it back, it names no account, and opening it joins", async () => {
  const a = await admin();
  const hal = await owner('hal');
  const ida = await owner('ida');
  const halLive = events(hal);
  try {
    assert.equal((await hal.get('/front-door/session')).data.roomLinks, true);
    const room = (await a.post('/front-door/rooms', { name: 'Linked' })).data.room;
    assert.deepEqual((await a.get(`/front-door/rooms/${room.id}/link`)).data, { link: null });
    const made = await a.post(`/front-door/rooms/${room.id}/link`, {});
    assert.equal(made.status, 200, made.text);
    const { url, expires } = made.data.link;
    const m = url.match(/^https?:\/\/[^/]+\/#rooms\/join=([A-Za-z0-9_-]{32})$/);
    assert.ok(m, url);
    const token = m[1];
    assert.ok(!url.includes('ann') && !url.includes(room.id), 'the link names no account and no room');
    const days = (Date.parse(expires) - Date.now()) / 86_400_000;
    assert.ok(days > 6.9 && days <= rooms.LINK_DAYS, String(days));
    assert.deepEqual((await a.get(`/front-door/rooms/${room.id}/link`)).data.link, { url, expires });
    // Every member's copy of the room keeps it out.
    assert.equal(JSON.stringify((await a.get(`/front-door/rooms/${room.id}`)).data).includes(token), false);

    // A member who did not make the room: neither makes nor sees it.
    await a.post(`/front-door/rooms/${room.id}/invite`, { account: 'ida' });
    await ida.post(`/front-door/rooms/${room.id}/accept`, {});
    assert.equal((await ida.get(`/front-door/rooms/${room.id}/link`)).status, 403);
    assert.equal((await ida.post(`/front-door/rooms/${room.id}/link`, {})).status, 403);
    assert.equal((await ida.post(`/front-door/rooms/${room.id}/link/remove`, {})).status, 403);
    assert.equal((await hal.get(`/front-door/rooms/${room.id}/link`)).status, 404);

    // Without a session: sign in first. A token that isn't one: 404.
    assert.equal((await door.browser().get(`/front-door/rooms/join/${token}`)).status, 401);
    assert.equal((await hal.get('/front-door/rooms/join/' + 'x'.repeat(32))).status, 404);
    assert.equal((await hal.post('/front-door/rooms/join/nope', {})).status, 404);

    const seen = await hal.get(`/front-door/rooms/join/${token}`);
    assert.equal(seen.status, 200, seen.text);
    assert.deepEqual(seen.data, { room: { id: room.id, name: 'Linked', by: 'ann' }, member: false });
    const joined = await hal.post(`/front-door/rooms/join/${token}`, {});
    assert.equal(joined.status, 200, joined.text);
    assert.deepEqual(joined.data.room.members.map((x) => x.account), ['ann', 'ida', 'hal']);
    await waitFor(() => halLive.got.some((e) => e.event === 'room' && e.data.room.id === room.id), { what: 'the room event' });
    assert.equal((await messagesOf(a, room.id)).at(-1).text, 'hal joined the room with its invite link.');
    // Again: in already, nothing changes.
    assert.equal((await hal.get(`/front-door/rooms/join/${token}`)).data.member, true);
    assert.equal((await hal.post(`/front-door/rooms/join/${token}`, {})).data.room.members.length, 3);

    // A new link: the one before stops working. Taken back: none works.
    const next = (await a.post(`/front-door/rooms/${room.id}/link`, {})).data.link;
    assert.notEqual(next.url, url);
    assert.equal((await ida.get(`/front-door/rooms/join/${token}`)).status, 404);
    assert.equal((await a.post(`/front-door/rooms/${room.id}/link/remove`, {})).data.link, null);
    assert.equal((await ida.get(`/front-door/rooms/join/${next.url.split('join=')[1]}`)).status, 404);
    assert.deepEqual((await a.get(`/front-door/rooms/${room.id}/link`)).data, { link: null });
  } finally { halLive.close(); }
});

test('an invite link: ends after its days, and an invitation by name is taken by joining with it', () => {
  const dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'rooms-link-'));
  const store = rooms.open(dir);
  const t0 = Date.parse('2026-10-22T12:00:00Z');
  const room = store.create('ann', 'R', t0);
  store.invite(room.id, 'ann', 'bob', () => true);
  const { token } = store.makeLink(room.id, 'ann', t0);
  assert.equal(store.linkPreview(token, 'bob', t0 + 1000).member, false);
  const { joined } = store.joinByLink(token, 'bob', t0 + 1000);
  assert.equal(joined, true);
  assert.deepEqual(store.get(room.id).invites, []);
  assert.equal(store.link(room.id, 'ann', t0 + rooms.LINK_DAYS * 86_400_000 + 1), null);
  assert.throws(() => store.joinByLink(token, 'cat', t0 + rooms.LINK_DAYS * 86_400_000 + 1), (e) => e.status === 404);
  // Read again from the file: the link is kept.
  assert.equal(rooms.open(dir).linkPreview(token, 'cat', t0 + 2000).room.id, room.id);
  // Its maker leaves: the link goes with them.
  store.leave(room.id, 'ann', t0 + 3000);
  assert.throws(() => store.linkPreview(token, 'cat', t0 + 4000), (e) => e.status === 404);
  require('fs').rmSync(dir, { recursive: true, force: true });
});

test('namedIn: names by the mention name, without case, outside code, each bot of that name once', () => {
  const room = { bots: [{ account: 'a', id: '1', name: 'Fleet Doctor' }, { account: 'b', id: '2', name: 'fleet doctor' }, { account: 'a', id: '3', name: 'Scout' }] };
  assert.deepEqual(rooms.namedIn(room, '@fleetdoctor and @FleetDoctor, not `@Scout`, not x@Scout').map((b) => b.id), ['1', '2']);
  assert.deepEqual(rooms.namedIn(room, '```\n@Scout\n```\n@Scout.').map((b) => b.id), ['3']);
});

// #2290: each room is a file of its own under rooms/, so a change writes one room, not every room.
// A store's folder for fn(dir), gone after.
function withDir(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try { fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
test('each room is kept in a file of its own, mode 0600, and a change writes only that one', () => {
  withDir('rooms-files-', (dir) => {
    const store = rooms.open(dir);
    store.setOn(true);
    const a = store.create('ann', 'A');
    const b = store.create('ann', 'B');
    const file = (r) => path.join(dir, 'rooms', `${r.id}.json`);
    for (const r of [a, b]) {
      assert.equal(JSON.parse(fs.readFileSync(file(r), 'utf8')).name, r.name);
      if (process.platform !== 'win32') assert.equal(fs.statSync(file(r)).mode & 0o777, 0o600);
    }
    const before = fs.statSync(file(b)).mtimeMs;
    const bInode = fs.statSync(file(b)).ino;
    store.post(a.id, 'ann', { text: 'hello' });
    assert.equal(fs.statSync(file(b)).ino, bInode, 'the other room is not written again');
    assert.equal(fs.statSync(file(b)).mtimeMs, before);
    assert.equal(JSON.parse(fs.readFileSync(file(a), 'utf8')).messages.at(-1).text, 'hello');
    assert.deepEqual(fs.readdirSync(path.join(dir, 'rooms')).sort(), [`${a.id}.json`, `${b.id}.json`].sort(), 'no temporary file is left');
    // Read again: the switch and both rooms are there.
    const again = rooms.open(dir);
    assert.equal(again.isOn(), true);
    assert.equal(again.messages(a.id, 'ann').messages.at(-1).text, 'hello');
    // Deleting a room deletes its file; its last member leaving does too.
    store.remove(a.id, 'ann');
    assert.equal(fs.existsSync(file(a)), false);
    store.leave(b.id, 'ann');
    assert.equal(fs.existsSync(file(b)), false);
    assert.deepEqual(rooms.open(dir).all(), []);
  });
});

test('an old rooms.json is moved into a file per room on open, once, losing nothing', () => {
  withDir('rooms-migrate-', (dir) => {
    const old = rooms.open(path.join(dir, 'old'));
    old.setOn(true);
    const t0 = Date.now();
    const r = old.create('ann', 'Kept');
    old.invite(r.id, 'ann', 'bob', () => true);
    old.addBot(r.id, 'ann', { id: 'scout', name: 'Scout' });
    const { token } = old.makeLink(r.id, 'ann', t0);
    old.post(r.id, 'ann', { text: 'first', key: 'k1' });
    const kept = JSON.parse(JSON.stringify(old.get(r.id)));
    fs.writeFileSync(path.join(dir, 'rooms.json'), JSON.stringify({ on: true, rooms: { [r.id]: kept } }), { mode: 0o600 });

    const store = rooms.open(dir);
    assert.equal(store.isOn(), true);
    assert.deepEqual(store.get(r.id), kept);
    assert.equal(store.linkPreview(token, 'cat', t0 + 1000).room.id, r.id);
    assert.equal(store.post(r.id, 'ann', { text: 'first', key: 'k1' }).again, true, 'the resend keys came along');
    assert.ok(fs.existsSync(path.join(dir, 'rooms', `${r.id}.json`)));
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'rooms.json'), 'utf8')).rooms, undefined, 'rooms.json keeps only the switch');
    // Once: a room deleted after the move does not come back from the old file.
    store.remove(r.id, 'ann');
    assert.equal(rooms.open(dir).get(r.id), null);
  });
});

test('dropAccount writes the rooms it changed and deletes the ones it empties', () => {
  withDir('rooms-drop-', (dir) => {
    const store = rooms.open(dir);
    const solo = store.create('ann', 'Solo');
    const shared = store.create('ann', 'Shared');
    store.invite(shared.id, 'ann', 'bob', () => true);
    store.accept(shared.id, 'bob');
    const out = store.dropAccount('ann');
    assert.deepEqual(out.map((o) => o.gone).sort(), [false, true]);
    assert.equal(fs.existsSync(path.join(dir, 'rooms', `${solo.id}.json`)), false);
    const again = rooms.open(dir);
    assert.equal(again.get(solo.id), null);
    assert.deepEqual(again.get(shared.id).members.map((m) => m.account), ['bob']);
  });
});

test("a post writes its own room's file and no other, beside many large rooms (#2290)", (t) => {
  withDir('rooms-many-', (dir) => {
    const text = 'x'.repeat(800);
    const messages = Array.from({ length: 20 }, (_, i) => ({ id: `${i}`.padStart(32, '0'), at: '2026-12-13T00:00:00.000Z', account: null, bot: null, text, mentions: [], kind: 'notice' }));
    // 50 rooms of 20 messages of 800 characters each, from a rooms.json as it was before #2290, so a store that wrote
    // every room on a change would write them all. Writes are counted, not timed, so the rooms need not be huge.
    const all = {};
    for (let i = 0; i < 50; i++) {
      const id = crypto.randomBytes(16).toString('hex');
      all[id] = { id, name: 'R', created: '2026-12-13T00:00:00.000Z', by: `a${i}`, members: [{ account: `a${i}`, joined: '2026-12-13T00:00:00.000Z' }], invites: [], bots: [], messages, keys: {} };
    }
    fs.writeFileSync(path.join(dir, 'rooms.json'), JSON.stringify({ on: true, rooms: all }), { mode: 0o600 });
    const store = rooms.open(dir);
    const r = store.all().find((x) => x.by === 'a0');
    const other = fs.statSync(path.join(dir, 'rooms', `${store.all().find((x) => x.by === 'a1').id}.json`)).size;
    // What the post writes, counted rather than timed: which files and how many bytes.
    const written = [];
    const original = fs.writeFileSync;
    t.mock.method(fs, 'writeFileSync', (file, value, ...rest) => {
      written.push({ room: path.basename(String(file)).split('.')[0], bytes: Buffer.byteLength(value) });
      return original.call(fs, file, value, ...rest);
    });
    store.post(r.id, 'a0', { text });
    t.mock.restoreAll();
    assert.deepEqual(written.map((w) => w.room), [r.id], 'only the room posted to is written');
    // One room's worth of bytes (its message more than another room), not every room's data under its name.
    assert.ok(written[0].bytes < other * 1.5, `a post wrote ${written[0].bytes} bytes; one room is ${other}`);
  });
});

test('namedIn reads a whole name as a group does: words apart, any case, the longest name wins (#2295)', () => {
  const room = { bots: [{ account: 'a', id: '1', name: 'Claude' }, { account: 'a', id: '2', name: 'Claude Coder' }, { account: 'b', id: '3', name: 'claude coder' }] };
  assert.deepEqual(rooms.namedIn(room, 'Over to @Claude Coder, please').map((b) => b.id), ['2', '3']);
  assert.deepEqual(rooms.namedIn(room, '@claude   CODER and @Claude').map((b) => b.id), ['2', '3', '1']);
  assert.deepEqual(rooms.namedIn(room, '@Claude\nCoder').map((b) => b.id), ['1'], 'not across a line break');
  assert.deepEqual(rooms.namedIn(room, '`@Claude Coder`').map((b) => b.id), [], 'not inside code');
});

// The same reading as every app's (test/fixtures/mentions.json): its cases that name bots alone.
const table = require('./fixtures/mentions.json');
for (const c of table.cases) {
  const world = table.worlds[c.world];
  if (!c.matches || world.all || /ChiefOfStaff/i.test(c.text) || !c.matches.every((m) => m.kind === 'bot')) continue;
  test(`namedIn, as the mentions table: ${c.name}`, () => {
    const room = { bots: (world.bots || []).map((b) => ({ account: 'a', id: b.id, name: b.name })) };
    assert.deepEqual(rooms.namedIn(room, c.text).map((b) => b.id), [...new Set(c.matches.map((m) => m.bot))]);
  });
}

test("a bot's reply that names another by its whole name hands on to it, and never to itself (#2295)", () => {
  withDir('rooms-named-', (dir) => {
    const store = rooms.open(dir);
    store.setOn(true);
    const room = store.create('bob', 'Garden club');
    store.addBot(room.id, 'bob', { id: 'b1', name: 'Scout' });
    store.addBot(room.id, 'bob', { id: 'b2', name: 'Claude Coder' });
    const r = store.reply(room.id, { account: 'bob', id: 'b1' }, 'Over to @claude coder, and @Scout is me.');
    assert.deepEqual(r.named.map((b) => b.id), ['b2']);
    assert.deepEqual(r.message.mentions, [{ account: 'bob', bot: 'b2', name: 'Claude Coder' }]);
  });
});

test("the room's maker removes a member with its bots (ADR 365); a leaving maker hands the room to the earliest joined", () => {
  const dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'rooms-remove-'));
  const store = rooms.open(dir);
  const t0 = Date.parse('2026-12-13T12:00:00Z');
  const room = store.create('ann', 'R', t0);
  const { token } = store.makeLink(room.id, 'ann', t0);
  store.joinByLink(token, 'bob', t0 + 1000);
  store.joinByLink(token, 'cat', t0 + 2000);
  store.joinByLink(token, 'dan', t0 + 3000);
  store.addBot(room.id, 'cat', { id: 'scout', name: 'Scout' }, t0 + 4000);
  store.addBot(room.id, 'ann', { id: 'pip', name: 'Pip' }, t0 + 4000);

  // Only the maker removes; not themselves (that is Leave), and only a member.
  assert.throws(() => store.removeMember(room.id, 'bob', 'cat', t0 + 5000), (e) => e.status === 403);
  assert.throws(() => store.removeMember(room.id, 'ann', 'ann', t0 + 5000), (e) => e.status === 400);
  assert.throws(() => store.removeMember(room.id, 'ann', 'eve', t0 + 5000), (e) => e.status === 404);
  const out = store.removeMember(room.id, 'ann', 'cat', t0 + 5000);
  assert.deepEqual(out.bots.map((b) => b.id), ['scout']);
  assert.deepEqual(out.uninvited, []);
  assert.deepEqual(store.get(room.id).members.map((m) => m.account), ['ann', 'bob', 'dan']);
  assert.deepEqual(store.get(room.id).bots.map((b) => b.id), ['pip']);
  assert.equal(store.get(room.id).messages.at(-1).text, 'ann took cat out of the room, with Scout.');
  assert.equal(store.get(room.id).messages.at(-1).kind, 'notice');
  assert.throws(() => store.memberRoom(room.id, 'cat'), (e) => e.status === 404);
  // The link stays: the maker shared it and still holds it.
  assert.equal(store.link(room.id, 'ann', t0 + 6000).token, token);

  // The maker leaves: bob, who joined first of the rest, holds the room; the link goes with ann.
  const left = store.leave(room.id, 'ann', t0 + 7000);
  assert.equal(left.gone, false);
  assert.equal(store.get(room.id).by, 'bob');
  assert.equal(store.get(room.id).messages.at(-1).text, 'ann left the room, with Pip. bob runs the room now.');
  assert.equal(store.link(room.id, 'bob', t0 + 8000), null);
  assert.ok(store.makeLink(room.id, 'bob', t0 + 8000).token);
  store.removeMember(room.id, 'bob', 'dan', t0 + 9000);
  assert.deepEqual(store.get(room.id).members.map((m) => m.account), ['bob']);
  // Kept in the file.
  assert.equal(rooms.open(dir).get(room.id).by, 'bob');
  // Another member leaving hands nothing on.
  const r2 = store.create('ann', 'R2', t0);
  store.joinByLink(store.makeLink(r2.id, 'ann', t0).token, 'bob', t0 + 1000);
  store.leave(r2.id, 'bob', t0 + 2000);
  assert.equal(store.get(r2.id).by, 'ann');
  assert.equal(store.get(r2.id).messages.at(-1).text, 'bob left the room.');
  require('fs').rmSync(dir, { recursive: true, force: true });
});

test('the front door: the maker removes a member, who is told room_gone; a deleted maker hands the room on', async () => {
  const a = await admin();
  const jo = await owner('jo');
  const kit = await owner('kit');
  const joLive = events(jo);
  const kitLive = events(kit);
  try {
    assert.equal((await jo.get('/front-door/session')).data.roomMembers, true);
    const room = (await a.post('/front-door/rooms', { name: 'Kept small' })).data.room;
    const token = (await a.post(`/front-door/rooms/${room.id}/link`, {})).data.link.url.split('join=')[1];
    await jo.post(`/front-door/rooms/join/${token}`, {});
    await kit.post(`/front-door/rooms/join/${token}`, {});
    assert.equal((await jo.post(`/front-door/rooms/${room.id}/members/remove`, { account: 'kit' })).status, 403);
    assert.equal((await a.post(`/front-door/rooms/${room.id}/members/remove`, { account: 'nobody' })).status, 404);
    assert.equal((await a.post(`/front-door/rooms/${room.id}/members`, { account: 'kit' })).status, 404);
    const out = await a.post(`/front-door/rooms/${room.id}/members/remove`, { account: 'kit' });
    assert.equal(out.status, 200, out.text);
    assert.deepEqual(out.data.room.members.map((m) => m.account), ['ann', 'jo']);
    await waitFor(() => kitLive.got.some((e) => e.event === 'room_gone' && e.data.id === room.id), { what: 'room_gone for the removed' });
    await waitFor(() => joLive.got.some((e) => e.event === 'room_message' && e.data.message.text === 'ann took kit out of the room.'), { what: 'the notice' });
    assert.equal((await kit.get(`/front-door/rooms/${room.id}`)).status, 404);
    // The maker's account is deleted: jo holds the room, and is told so live.
    const lee = await owner('lee');
    const r3 = (await lee.post('/front-door/rooms', { name: 'Lee made it' })).data.room;
    const t3 = (await lee.post(`/front-door/rooms/${r3.id}/link`, {})).data.link.url.split('join=')[1];
    await jo.post(`/front-door/rooms/join/${t3}`, {});
    assert.equal((await a.post('/admin/accounts/lee/delete', { name: 'lee' })).status, 200);
    await waitFor(() => joLive.got.some((e) => e.event === 'room' && e.data.room.id === r3.id && e.data.room.by === 'jo'), { what: 'jo holds the room' });
    await waitFor(() => joLive.got.some((e) => e.event === 'room_message' && e.data.message.text === 'lee left the room. jo runs the room now.'), { what: 'the hand-over notice, live' });
    assert.equal((await jo.post(`/front-door/rooms/${r3.id}/link`, {})).status, 200);
  } finally { joLive.close(); kitLive.close(); }
});
