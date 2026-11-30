// POST /api/update/offer is the front door's alone (#1690): on its socket with the header it sets and strips from every
// request a person sends. The account then keeps the `update` card in Needs you, for an app that asks for it by name
// (`?update=1`), and says the version once in the Chief's chat with a note that names the card (ADR 252).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const passkey = require('./fixtures/soft-passkey');
const { startFrontDoor } = require('./front-door-helpers');
const { startServer, waitFor, feed } = require('./helpers');

// The server runs from this checkout, so the version that "moved" is the one it runs: a note says moved only for that.
const V = require('child_process').execFileSync('git', ['rev-parse', 'HEAD'], { cwd: __dirname }).toString().trim().slice(0, 7);
const ROOM = { 'x-botdot-room': '1' };
const offer = (over = {}) => ({ state: 'ready', version: 'abc1234', from: '0123456', when: 'manual', plan: null, deadline: '2999-01-01T10:00:00.000Z', notes: [{ title: 'Updates wait for idle' }], busy: true, ...over });

let srv;
before(async () => {
  srv = await startServer();
  // No quiet hours: the note would wait through the default night (22-7) when CI runs then.
  await srv.api('/settings', { method: 'PUT', body: { quietHours: { start: 0, end: 0, timeZone: 'UTC' } } });
});
after(async () => { await srv?.stop(); });

const cards = async () => (await srv.api('/asks?update=1')).data.filter((a) => a.kind === 'update');
const noteOf = async () => {
  for (const c of (await srv.api('/chief')).data.chats || []) {
    const chat = (await srv.api(`/chief/chats/${c.id}`)).data;
    const m = (chat.messages || []).find((x) => /new version of botdot/.test(x.text || ''));
    if (m) return m;
  }
  return null;
};

test('the front door alone tells the account its update: others get 403, and a wrong entry 400', async () => {
  assert.equal((await srv.api('/update/offer', { method: 'POST', body: offer() })).status, 403, 'a person through the front door');
  assert.equal((await srv.api('/update/offer', { method: 'POST', headers: ROOM, body: { state: 'soon' } })).status, 400);
  assert.equal((await srv.api('/update/offer', { method: 'GET', headers: ROOM })).status, 405);
  assert.deepEqual(await cards(), []);
});

test('the real front door strips the header from a person, so the owner through it is refused too', async () => {
  const ann = await startServer({ account: 'ann' });
  const door = await startFrontDoor({ env: { FRONT_DOOR_ADMIN: 'ann' } });
  try {
    fs.symlinkSync(require('path').dirname(ann.socket), require('path').join(door.sockets, ann.account));
    const owner = door.browser();
    const key = passkey.create({ rpId: door.rpId, origin: door.origin });
    const options = await owner.post(`${door.firstLink.path}/options`, { name: 'ann' });
    assert.equal((await owner.post(door.firstLink.path, { name: 'ann', credential: key.register(options.data.publicKey) })).status, 201);
    const r = await owner.post('/api/update/offer', offer(), { 'x-botdot-room': '1' });
    assert.equal(r.status, 403, r.text);
  } finally { await door.stop(); await ann.stop(); fs.rmSync(ann.dir, { recursive: true, force: true }); }
});

test('a version that waits is a card for an app that asks for it, a note in the Chief\'s chat once, and `update-offer` in the features', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('update-offer'));
  const r = await srv.api('/update/offer', { method: 'POST', headers: ROOM, body: offer() });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual((await srv.api('/asks')).data.filter((a) => a.kind === 'update'), [], 'an app that does not ask for it by name draws no card it would take for a skill');
  const [card] = await cards();
  assert.equal(card.bot, null);
  assert.equal(card.title, 'A new version is ready');
  assert.deepEqual(card.act, { verb: 'update-now', label: 'Now' });
  assert.deepEqual(card.acts.map((a) => a.verb), ['update-now', 'update-tonight']);
  assert.equal(card.busy, true);
  assert.equal(card.yesOn, 'card');
  assert.ok(card.text, 'a line for a notification');
  let note;
  await waitFor(async () => (note = await noteOf()), { what: 'the note' });
  assert.equal(note.role, 'chief');
  assert.equal(note.notice, true);
  assert.deepEqual(note.cards, [card.id]);
  assert.match(note.text, /- Updates wait for idle/);
  // The same note as data beside its text, for the apps' card (`version-update-card`, #1759); the chat's list line says its head.
  assert.ok((await srv.api('/version')).data.features.includes('version-update-card'));
  assert.deepEqual(note.versionUpdate, { head: 'A new version of botdot is ready', version: 'abc1234', body: note.text.split('\n')[0].replace('A new version of botdot is ready. ', ''), heading: "What's new", notes: [{ title: 'Updates wait for idle' }], cardId: card.id });
  const listed = (await srv.api('/chief')).data.chats.find((c) => c.preview === 'A new version of botdot is ready');
  assert.ok(listed, "the list's line is the head, not the first line of the text");
  // Told again (every change, and after a failure): one card, one note.
  await srv.api('/update/offer', { method: 'POST', headers: ROOM, body: offer({ busy: false }) });
  assert.equal((await cards()).length, 1);
  assert.equal((await cards())[0].id, card.id);
  assert.equal((await cards())[0].busy, false);
  const all = [];
  for (const c of (await srv.api('/chief')).data.chats || []) all.push(...((await srv.api(`/chief/chats/${c.id}`)).data.messages || []).filter((x) => /new version of botdot/.test(x.text || '')));
  assert.equal(all.length, 1);
});

test('the card is answered on the front door, not here: a yes or a no on this server only says so', async () => {
  const [card] = await cards();
  assert.equal((await srv.api(`/asks/${card.id}`, { method: 'POST', body: { yes: true } })).status, 409);
  assert.equal((await srv.api(`/asks/${card.id}`, { method: 'POST', body: { yes: false } })).status, 409);
  assert.equal((await cards()).length, 1);
});

test('moving says it on the card, and none takes it away', async () => {
  await srv.api('/update/offer', { method: 'POST', headers: ROOM, body: { state: 'moving', version: 'abc1234' } });
  const [moving] = await cards();
  assert.equal(moving.title, 'Moving to the new version');
  assert.deepEqual(moving.acts, []);
  await srv.api('/update/offer', { method: 'POST', headers: ROOM, body: { state: 'none' } });
  assert.deepEqual(await cards(), []);
});

// The note follows the update (#1804): one message, edited in place, and `chief_edited` so open apps read the chat again.
test('the note in the chat follows the update: Tonight, moving, moved, and the list line follows its head', async (t) => {
  const events = await feed(srv);
  t.after(() => events.close());
  await events.wait('hello');
  await srv.api('/update/offer', { method: 'POST', headers: ROOM, body: offer({ version: V, deadline: '2999-01-01T10:00:00.000Z' }) });
  const said = () => waitFor(async () => { const all = []; for (const c of (await srv.api('/chief')).data.chats || []) for (const [index, m] of ((await srv.api(`/chief/chats/${c.id}`)).data.messages || []).entries()) if (m.versionUpdate?.version === V) all.push({ ...m, chatId: c.id, index }); return all.length ? all : null; }, { what: 'the note of this version' });
  const [first] = await said();
  assert.match(first.versionUpdate.body, /when you say, or by itself on/);
  let seen = 0;
  const next = async (state, check) => {
    const edits = () => events.events.filter((e) => e.type === 'chief_edited' && e.data.chatId === first.chatId);
    const had = edits().length; // the feed keeps what it heard: only a new one counts
    await srv.api('/update/offer', { method: 'POST', headers: ROOM, body: state });
    const d = (await waitFor(() => edits()[had], { what: 'a chief_edited event' })).data;
    assert.equal(d.chat, `chief:${first.chatId}`);
    assert.equal(d.index, first.index);
    const all = await said();
    assert.equal(all.length, 1, 'one note, edited in place');
    assert.equal(all[0].at, first.at, 'its time is kept');
    assert.equal(all[0].notice, true);
    check(all[0]);
    seen += 1;
  };
  await next(offer({ version: V, plan: 'night' }), (m) => {
    assert.equal(m.versionUpdate.body, 'Your account moves to it tonight, when your bots are idle.');
    assert.equal(m.text.split('\n')[0], 'A new version of botdot is ready. Your account moves to it tonight, when your bots are idle.');
    assert.match(m.text, /- Updates wait for idle/);
  });
  await next({ state: 'moving', version: V }, (m) => {
    assert.equal(m.versionUpdate.head, 'Moving to the new version');
    assert.equal(m.versionUpdate.body, 'Your bots restart in a minute or two.');
    assert.equal(m.text.split('\n')[0], 'Moving to the new version. Your bots restart in a minute or two.');
  });
  assert.ok((await srv.api('/chief')).data.chats.some((c) => c.preview === 'Moving to the new version'), "the list's line follows the head");
  await next({ state: 'none' }, (m) => {
    assert.deepEqual(m.versionUpdate, { head: 'Your account is on the new version of botdot', version: V, body: 'The move is done.', heading: "What's new", notes: [{ title: 'Updates wait for idle' }] });
    assert.equal(m.text.split('\n')[0], 'Your account is on the new version of botdot. The move is done.');
    assert.match(m.text, /What's new:\n- Updates wait for idle/);
  });
  assert.ok((await srv.api('/chief')).data.chats.some((c) => c.preview === 'Your account is on the new version of botdot'));
  assert.equal(seen, 3);
});
