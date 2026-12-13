// Stop in a shared room ends what is going (#2294, ADR 012): the front door cuts the turn that runs, the account's
// talk-only turn and its Claude call are ended, no reply of it is kept, and the room says who stopped. A run the
// owner's mention started (ADR 067) lives in the owner's chat and is not ended from the room.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const roomTurn = require('../lib/room-turn');
const roomTurns = require('../lib/front-door/room-turns');
const roomStore = require('../lib/front-door/rooms');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'room-stop-'));
const settled = () => new Promise((r) => setTimeout(r, 20));
const SETTINGS = { status: 200, data: { bots: [{ id: 'b1', rooms: { allowRooms: true, whoMayMention: 'anyone' } }, { id: 'b2', rooms: { allowRooms: true, whoMayMention: 'anyone' } }] } };

function room() {
  const store = roomStore.open(tmp());
  store.setOn(true);
  const r = store.create('ann', 'Garden club');
  store.invite(r.id, 'ann', 'bob', () => true);
  store.accept(r.id, 'bob');
  store.addBot(r.id, 'bob', { id: 'b1', name: 'Scout' });
  store.addBot(r.id, 'bob', { id: 'b2', name: 'Pong' });
  return { store, id: r.id };
}

test('Stop cuts the turn that runs: its request is aborted, no reply of it is kept, and the room says who stopped', async () => {
  const { store, id } = room();
  const signals = [];
  let late = null;
  const ask = (account, method, to, body, ms, opts = {}) => {
    if (to === '/api/room-bots') return Promise.resolve(SETTINGS);
    signals.push(opts.signal);
    // The account answers only after the Stop: a reply that comes anyway is not kept.
    return new Promise((resolve) => { late = () => resolve({ status: 200, data: { reply: 'Ferns, @Pong.' } }); });
  };
  const said = [];
  const turns = roomTurns.create({ rooms: store, ask, said: (r, m) => said.push(m), wait: async () => {} });
  const { message, named } = store.post(id, 'ann', { text: '@Scout and @Pong, what grows in shade?' });
  turns.person(store.get(id), message, named);
  await settled();
  assert.deepEqual(turns.working(id), [{ account: 'bob', bot: 'b1' }]);
  assert.ok(signals[0] instanceof AbortSignal && !signals[0].aborted, 'the turn is asked with a signal');
  turns.stop(id, 'ann');
  assert.equal(signals[0].aborted, true, 'the request to the account is aborted');
  assert.deepEqual(turns.working(id), [], 'nobody works any more');
  late();
  await settled();
  const texts = store.get(id).messages.map((m) => [m.kind || 'message', m.text]);
  assert.ok(!texts.some(([, t]) => /Ferns/.test(t)), 'no reply of the cut turn is kept');
  assert.equal(signals.length, 1, 'the turn that waited goes too');
  assert.deepEqual(said.filter((m) => m.kind === 'notice').map((m) => m.text), ['ann stopped Scout · bob, Pong · bob.']);
  assert.ok(!said.some((m) => /could not answer/.test(m.text)), 'a cut turn is no failure');
});

test('Stop with nothing going says nothing; one with only waiting turns names them', async () => {
  const { store, id } = room();
  const said = [];
  let hold = null;
  const ask = (account, method, to) => (to === '/api/room-bots' ? new Promise((r) => { hold = () => r(SETTINGS); }) : Promise.resolve({ status: 200, data: { reply: 'Hi.' } }));
  const turns = roomTurns.create({ rooms: store, ask, said: (r, m) => said.push(m), wait: async () => {} });
  const before = store.get(id).messages.length;
  turns.stop(id, 'ann');
  assert.equal(store.get(id).messages.length, before, 'nothing was going');
  const { message, named } = store.post(id, 'bob', { text: '@Pong hi' });
  turns.person(store.get(id), message, named);
  await settled();
  turns.stop(id, 'bob'); // while its settings are asked: the turn has not started, and it never does
  hold();
  await settled();
  assert.deepEqual(said.map((m) => m.text), ['bob stopped Pong · bob.']);
});

test("Stop leaves the run of the owner's own mention (ADR 067): it works in the owner's chat, and its post still comes", async () => {
  const { store, id } = room();
  let sync = { posts: [], pending: [{ room: id, bot: 'b1' }] };
  const signals = [];
  const ask = async (account, method, to, body, ms, opts = {}) => {
    if (to === '/api/room-bots') return SETTINGS;
    if (to === '/api/room-turn') { signals.push(opts.signal); return { status: 202, data: { started: true } }; }
    if (to === '/api/room-sync') return { status: 200, data: sync };
    return { status: 404, data: null };
  };
  const said = [];
  const turns = roomTurns.create({ rooms: store, ask, said: (r, m) => said.push(m), wait: async () => {} });
  const { message, named } = store.post(id, 'bob', { text: '@Scout go' });
  turns.person(store.get(id), message, named);
  await settled();
  assert.equal(signals[0], undefined, "the owner's mention is not asked with a signal: Stop in the room does not cut it");
  await turns.collect();
  turns.stop(id, 'ann');
  assert.deepEqual(turns.working(id), [{ account: 'bob', bot: 'b1' }], 'still at work in its own chat');
  assert.equal(said.length, 0, 'nothing of the room was stopped');
  sync = { posts: [{ id: 'p1', room: id, bot: 'b1', text: 'Done here.' }], pending: [] };
  await turns.collect();
  assert.deepEqual(said.map((m) => m.text), ['Done here.'], 'its post card is unaffected');
});

test("the account's turn passes the abort to its Claude call, says it was stopped, and is free again", async () => {
  let seen = null;
  const t = roomTurn.create({
    account: 'bob',
    bot: (id) => (id === 'b1' ? { id: 'b1', name: 'Scout' } : null),
    mayAnswer: () => true,
    checkModel: () => {},
    ask: (prompt, opts) => { seen = opts.signal; return new Promise((resolve, reject) => opts.signal.addEventListener('abort', () => reject(new Error('stopped')))); },
    llmOf: () => ({ model: 'sonnet', effort: '' }),
    log: () => {},
  });
  const body = { bot: 'b1', room: { id: 'r1', name: 'Garden club' }, messages: [{ account: 'ann', name: 'Ann', bot: false, text: '@Scout hi' }] };
  const stop = new AbortController();
  const going = t.turn(body, { signal: stop.signal });
  await settled();
  assert.equal(seen, stop.signal);
  assert.equal(roomTurn.going(), 1);
  stop.abort();
  await assert.rejects(going, (e) => e.status === 499 && /stopped/.test(e.message));
  assert.equal(roomTurn.going(), 0, 'no turn is counted');
  const again = new AbortController();
  again.abort();
  await assert.rejects(t.turn(body, { signal: again.signal }), (e) => e.status === 499, 'a turn stopped before it began asks nobody');
});

test('askClaude ends its Claude Code process when its signal is aborted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-room-stop-'));
  const out = path.join(dir, 'fake');
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, 'hold'), '');
  const script = `
    const { askClaude } = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'dresser.js'))});
    const fs = require('fs');
    const stop = new AbortController();
    const t0 = Date.now();
    setTimeout(() => stop.abort(), 1500);
    askClaude('the room', { llm: { model: 'sonnet', effort: '' }, botId: 'b1', what: 'for a room turn', signal: stop.signal }).then(
      (text) => { console.log(JSON.stringify({ text })); process.exit(0); },
      (e) => { console.log(JSON.stringify({ error: e.message, ms: Date.now() - t0 })); process.exit(0); });`;
  const env = { PATH: process.env.PATH, HOME: dir, TZ: 'UTC', BOT_DOT_DATA: path.join(dir, 'data'), CLAUDE_BIN: path.join(__dirname, 'fixtures', 'fake-claude.js'), FAKE_OUT: out, BOT_DOT_SEPARATE_USERS: '0' };
  try {
    const got = JSON.parse(execFileSync(process.execPath, ['-e', script], { env, encoding: 'utf8', timeout: 30_000 }).trim().split('\n').pop());
    assert.match(got.error || '', /stopped/, JSON.stringify(got));
    assert.ok(got.ms < 10_000, 'at once, not at its time limit');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('through the front door: Stop in the room closes the request to the account, and the room says who stopped', async () => {
  const http = require('http');
  const passkey = require('./fixtures/soft-passkey');
  const { startFrontDoor } = require('./front-door-helpers');
  const { waitFor } = require('./helpers');
  const door = await startFrontDoor({ env: { FRONT_DOOR_ADMIN: 'ann' } });
  const servers = [];
  const turnClosed = [];
  // ann's botdot server: its bot answers anyone, and its turn never answers until the front door gives up on it.
  const account = (name) => {
    const file = path.join(door.sockets, name, 'botdot.sock');
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.rmSync(file, { force: true });
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        if (req.url === '/api/room-bots') return res.end(JSON.stringify({ bots: [{ id: 'scout', name: 'Scout', rooms: { allowRooms: true, whoMayMention: 'anyone' } }] }));
        if (req.url === '/api/room-turn') { res.on('close', () => turnClosed.push(!res.writableFinished)); return; }
        res.end('{}');
      });
    });
    servers.push(server);
    return new Promise((r) => server.listen(file, r));
  };
  const signUp = async (name, link) => {
    const b = door.browser();
    const key = passkey.create({ rpId: door.rpId, origin: door.origin });
    const options = await b.post(`${link.path}/options`, { name });
    await b.post(link.path, { name, credential: key.register(options.data.publicKey) });
    return b;
  };
  try {
    await account('ann');
    await account('bob');
    const ann = await signUp('ann', door.firstLink);
    const bob = await signUp('bob', { path: new URL((await ann.post('/admin/links', {})).data.url).pathname });
    await ann.post('/admin/rooms', { on: true });
    const room = (await ann.post('/front-door/rooms', { name: 'Garden club' })).data.room;
    await ann.post(`/front-door/rooms/${room.id}/invite`, { account: 'bob' });
    await bob.post(`/front-door/rooms/${room.id}/accept`, {});
    assert.equal((await ann.post(`/front-door/rooms/${room.id}/bots`, { bot: 'scout' })).status, 200);
    await bob.post(`/front-door/rooms/${room.id}/messages`, { text: '@Scout what grows in shade?' });
    await waitFor(async () => (await ann.get(`/front-door/rooms/${room.id}`)).data.room.working?.length === 1, { what: 'Scout to work' });
    assert.deepEqual((await bob.post(`/front-door/rooms/${room.id}/stop`, {})).data, { ok: true });
    await waitFor(() => turnClosed.length === 1, { what: 'the request to be closed' });
    assert.deepEqual(turnClosed, [true], 'closed before it was answered');
    const notices = (await ann.get(`/front-door/rooms/${room.id}/messages`)).data.messages.filter((m) => m.kind === 'notice').map((m) => m.text);
    assert.ok(notices.includes('bob stopped Scout · ann.'), JSON.stringify(notices));
    assert.ok(!notices.some((t) => /could not answer/.test(t)));
    assert.deepEqual((await ann.get(`/front-door/rooms/${room.id}`)).data.room.working, []);
  } finally {
    await door.stop();
    for (const s of servers) s.close();
  }
});

test("the account: a front door that gives up on a turn ends it, and the bot is free for the next at once", async () => {
  const { startServer, makeBot } = require('./helpers');
  const srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Scout' });
    // A bot's message of this account names it: a talk-only turn (a person's would be the owner's own run, ADR 067).
    const body = { bot: bot.id, room: { id: 'r1', name: 'Garden club' }, messages: [{ account: srv.account, name: 'Pong', bot: true, text: '@Scout hi' }] };
    const turn = (signal) => fetch(`${srv.base}/api/room-turn`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1', 'X-Botdot-Room': '1' }, body: JSON.stringify(body) });
    srv.hold();
    const first = new AbortController();
    const going = turn(first.signal).catch((e) => e.name);
    await new Promise((r) => setTimeout(r, 1500)); // Claude is asked, and holds
    first.abort();
    assert.equal(await going, 'AbortError');
    // The close reaches the account a moment later: until then the bot answers already (409). Without the cut it would
    // stay so for good, as Claude still holds; with it, a turn soon gets past that and is held by Claude in its turn.
    const { waitFor } = require('./helpers');
    const past409 = (signal) => async () => { const s = await turn(signal?.()).then((r) => (r.status === 409 ? 409 : r), (e) => e.name); return s !== 409 && s; };
    const second = await waitFor(past409(() => AbortSignal.timeout(1500)), { timeout: 20_000, every: 200, what: 'the first turn to be ended' });
    assert.equal(second, 'TimeoutError', 'the first turn was ended: the bot was free for the second');
    srv.unhold();
    srv.reply('Ferns.');
    // The second turn was given up on too: the third gets its answer once that close has reached the account.
    const third = await waitFor(past409(), { timeout: 20_000, every: 200, what: 'the second turn to be ended' });
    assert.equal(third.status, 200);
    assert.deepEqual(await third.json(), { reply: 'Ferns.' });
  } finally { srv.unhold(); await srv.stop(); }
});
