// The Chief opens a login request for a bot (#1818): when the bot has an open one for that site already, the Chief
// joins it (one request, one save answers both waits) and it stands in the Chief's chat too; and a request for a
// site whose login is already shared with the bot says which entry a save replaces, so the pop-up can name it and
// fill it in, and the save updates that entry in place. The server through its API, on the built-in vault.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('crypto');

process.env.BOT_DOT_VAULT_KEY = crypto.randomBytes(32).toString('hex');
const loginRequests = require('../lib/login-requests');
const { startServer, makeBot, heldRun } = require('./helpers');

// ---------- the request (lib/login-requests.js) ----------

test('the Chief asks for a login the bot asked for: the same request, marked as the Chief\'s too, still the bot\'s run\'s wait', () => {
  const events = [];
  const off = loginRequests.onRunWaits((r, waits) => events.push([r.id, waits]));
  const mine = loginRequests.create({ botId: 'b1', runId: 'run1', site: 'joined.example.com', from: 'bot' });
  assert.equal(mine.chiefAsked, undefined, 'a bot\'s own request is not marked');
  const chiefs = loginRequests.create({ botId: 'b1', site: 'joined.example.com', from: 'chief', reason: 'A new key.' });
  assert.equal(chiefs.id, mine.id, 'one request');
  assert.equal(chiefs.chiefAsked, true);
  assert.equal(chiefs.from, 'bot', 'it stays the bot\'s: its run waits for it');
  assert.equal(loginRequests.waitsFor('run1'), true);
  assert.deepEqual(events, [[mine.id, true]], 'no second wait of the run opened');
  assert.equal(loginRequests.pending().filter((r) => r.site === 'joined.example.com').length, 1);
  // Asked twice, still one.
  assert.equal(loginRequests.create({ botId: 'b1', site: 'joined.example.com', from: 'chief' }).id, mine.id);
  loginRequests.settle(mine.id, 'declined');
  off();
});

test('a request of the Chief\'s is the Chief\'s alone, a bot\'s that nobody joined the bot\'s alone, and a card is never joined', () => {
  const chief = loginRequests.create({ botId: 'b2', site: 'chief-only.example.com', from: 'chief' });
  assert.equal(chief.chiefAsked, undefined);
  assert.equal(loginRequests.create({ botId: 'b2', runId: 'r2', site: 'chief-only.example.com', from: 'bot' }).id, chief.id, 'a bot joining the Chief\'s request is as before');
  const card = loginRequests.create({ botId: 'b2', runId: 'r2', site: 'pay.example.com', from: 'bot', kind: 'card', card: { id: 'c', name: 'Visa', last4: '1111' } });
  const again = loginRequests.create({ botId: 'b2', site: 'pay.example.com', from: 'chief', kind: 'card', card: { id: 'c', name: 'Visa', last4: '1111' } });
  assert.equal(again.id, card.id);
  assert.equal(again.chiefAsked, undefined, 'a payment is the bot\'s');
  for (const r of loginRequests.pending()) loginRequests.settle(r.id, 'declined');
});

test('the Chief names the username and type the bot\'s request did not: the joined request takes them, and says it changed', () => {
  let changed = 0;
  const on = () => { changed++; };
  loginRequests.onChange(on);
  const mine = loginRequests.create({ botId: 'b3', runId: 'r3', site: 'takes.example.ai', from: 'bot' });
  assert.deepEqual([mine.username, mine.type], ['', 'login']);
  const before = changed;
  const joined = loginRequests.create({ botId: 'b3', site: 'takes.example.ai', from: 'chief', username: 'qwotz', type: 'api-token' });
  assert.equal(joined.id, mine.id, 'still one request');
  assert.equal(joined.chiefAsked, true);
  assert.deepEqual([joined.username, joined.type], ['qwotz', 'api-token'], 'the Chief\'s, which the bot\'s left unsaid');
  assert.ok(changed > before, 'changed was emitted');
  // What the bot named stays: the Chief fills a gap, it does not overwrite.
  const named = loginRequests.create({ botId: 'b3', runId: 'r3b', site: 'keeps.example.ai', from: 'bot', username: 'Bart', type: 'other' });
  const kept = loginRequests.create({ botId: 'b3', site: 'keeps.example.ai', from: 'chief', username: 'bart', type: 'api-token' });
  assert.equal(kept.id, named.id, 'the same login by another case is the same request');
  assert.deepEqual([kept.username, kept.type], ['Bart', 'other']);
  loginRequests.settle(mine.id, 'declined'); loginRequests.settle(named.id, 'declined');
});

test('the Chief names another username than the bot\'s request: its own request, the bot\'s untouched, each answered by its own save', async () => {
  const mine = loginRequests.create({ botId: 'b4', runId: 'r4', site: 'differs.example.ai', from: 'bot', username: 'zed' });
  const chiefs = loginRequests.create({ botId: 'b4', site: 'differs.example.ai', from: 'chief', username: 'qwotz', type: 'api-token' });
  assert.notEqual(chiefs.id, mine.id, 'two requests');
  assert.equal(chiefs.from, 'chief');
  assert.equal(chiefs.chiefAsked, undefined);
  assert.deepEqual([mine.username, mine.chiefAsked, mine.from], ['zed', undefined, 'bot'], 'the bot\'s is as it was');
  assert.equal(loginRequests.waitsFor('r4'), true, 'the bot\'s run still waits for its own');
  // Asked again, by either, each finds its own.
  assert.equal(loginRequests.create({ botId: 'b4', site: 'differs.example.ai', from: 'chief', username: 'QWOTZ' }).id, chiefs.id);
  assert.equal(loginRequests.create({ botId: 'b4', runId: 'r4', site: 'differs.example.ai', from: 'bot', username: 'zed' }).id, mine.id);
  // One save answers one wait.
  const botWait = loginRequests.wait(mine.id, 5000);
  const chiefWait = loginRequests.wait(chiefs.id, 5000);
  loginRequests.settle(chiefs.id, 'saved', 'Qwotz');
  assert.deepEqual([(await chiefWait).status, (await chiefWait).loginName], ['saved', 'Qwotz']);
  assert.equal(loginRequests.get(mine.id).status, 'pending', 'the bot\'s waits on');
  assert.equal(loginRequests.waitsFor('r4'), true);
  loginRequests.settle(mine.id, 'saved', 'Zed');
  assert.equal((await botWait).loginName, 'Zed');
});

// ---------- through the server ----------

let srv; let bot; let token; let echo; let echoed;
const open = async (id) => (await srv.api('/vault/requests')).data.find((r) => r.id === id);
const answer = (id, body) => srv.api(`/vault/requests/${id}`, { method: 'POST', body });
const asBot = (p, body) => srv.api(`/vault/session/${p}`, { method: body ? 'POST' : 'GET', body, headers: { 'X-Vault-Token': token } });
const asked = (r) => { assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.id; };
const botAsks = (site, extra = {}) => asBot('request', { site, reason: 'It rejects the key.', ...extra }).then(asked);
const chiefAsks = (site, extra = {}) => srv.asChief('/vault/requests', { method: 'POST', body: { site, forBot: bot.id, reason: 'A new key.', ...extra } }).then(asked);
const save = async (body) => { const r = await srv.api('/vault', { method: 'POST', body }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
// What the saved secret of a login is, as a server that echoes its Authorization header sees it.
const secretOf = async (login) => {
  const r = await asBot('http', { login, url: `http://127.0.0.1:${echo.address().port}/`, headers: { Authorization: 'Bearer {{password}}' } });
  assert.equal(r.data.ok, true, JSON.stringify(r.data));
  return echoed.at(-1);
};

before(async () => {
  echoed = [];
  echo = http.createServer((req, res) => { echoed.push(String(req.headers.authorization || '').replace('Bearer ', '')); res.end('ok'); });
  await new Promise((r) => echo.listen(0, '127.0.0.1', r));
  srv = await startServer();
  bot = await makeBot(srv);
  ({ token } = await heldRun(srv, bot));
});
after(async () => { echo.close(); await srv.stop(); });

test('POST /api/vault/requests of the Chief joins the bot\'s open request: the same id, marked chiefAsked, from still the bot', async () => {
  const mine = await botAsks('joined-api.example.com');
  const chiefs = await chiefAsks('joined-api.example.com');
  assert.equal(chiefs, mine);
  const view = await open(mine);
  assert.equal(view.from, 'bot');
  assert.equal(view.chiefAsked, true);
  assert.equal((await srv.api('/vault/requests')).data.filter((r) => r.site === 'joined-api.example.com').length, 1);
  await answer(mine, { action: 'decline' });
});

test('one save answers both waits: the bot\'s run and the Chief\'s tool', async () => {
  const mine = await botAsks('both-wait.example.com');
  assert.equal(await chiefAsks('both-wait.example.com'), mine);
  const botWait = asBot(`request/${mine}/wait`);
  const chiefWait = srv.asChief(`/vault/requests/${mine}/wait`);
  const saved = await answer(mine, { action: 'save', name: 'Both', username: 'bart', password: 'both-secret' });
  assert.equal(saved.data.status, 'saved');
  for (const w of [await botWait, await chiefWait]) assert.deepEqual([w.data.status, w.data.loginName], ['saved', 'Both']);
});

test('GET /api/vault/requests: a request for a site whose login is shared with the bot names the entry a save replaces', async () => {
  const entry = await save({ name: 'OpenRouter Qwotz prod', site: 'openrouter.example.ai', username: 'qwotz', password: 'old-key', type: 'api-token', allowedBots: [bot.id] });
  const id = await chiefAsks('openrouter.example.ai', { username: 'qwotz' });
  const view = await open(id);
  assert.deepEqual(view.replaces, { id: entry.id, name: 'OpenRouter Qwotz prod', username: 'qwotz', type: 'api-token' });
  assert.equal(view.existing.find((e) => e.id === entry.id).allowed, true, 'existing is as before');
  await answer(id, { action: 'decline' });
});

test('a request that names no username still finds the one login of that site shared with the bot; several, or none, find none', async () => {
  const one = await save({ name: 'Only key', site: 'one.example.ai', username: 'zed', password: 'k1', allowedBots: [bot.id] });
  const id = await chiefAsks('one.example.ai');
  assert.equal((await open(id)).replaces.id, one.id);
  assert.equal((await open(id)).replaces.username, 'zed', 'its username, so the save lands on it');
  await answer(id, { action: 'decline' });

  await save({ name: 'First', site: 'two.example.ai', username: 'a', password: 'k', allowedBots: [bot.id] });
  await save({ name: 'Second', site: 'two.example.ai', username: 'b', password: 'k', allowedBots: [bot.id] });
  const two = await chiefAsks('two.example.ai');
  assert.equal((await open(two)).replaces, null, 'which one is not known');
  await answer(two, { action: 'decline' });
  const named = await chiefAsks('two.example.ai', { username: 'B' });
  assert.equal((await open(named)).replaces.name, 'Second', 'the username says which, whatever its case');
  await answer(named, { action: 'decline' });

  const none = await chiefAsks('nothing.example.ai');
  assert.equal((await open(none)).replaces, null);
  await answer(none, { action: 'decline' });
});

test('a login saved for the site but not shared with the bot is not named: the owner shares it, as before', async () => {
  await save({ name: 'Not shared', site: 'private.example.ai', username: 'me', password: 'k' });
  const id = await chiefAsks('private.example.ai', { username: 'me' });
  const view = await open(id);
  assert.equal(view.replaces, null);
  assert.equal(view.existing[0].allowed, false);
  await answer(id, { action: 'decline' });
});

test('saving the name, username and type the request names updates that entry in place: its id and bots stay, no second entry', async () => {
  const other = await makeBot(srv, { name: 'Second bot' });
  const entry = await save({ name: 'Qwotz key', site: 'bank.com', username: 'qwotz', password: 'old-secret', type: 'api-token', allowedBots: [bot.id, other.id], allowedHosts: ['127.0.0.1'] });
  assert.equal(await secretOf('Qwotz key'), 'old-secret');
  // A bot's request the Chief joined, as in the report.
  const mine = await botAsks('bank.com');
  assert.equal(await chiefAsks('bank.com', { username: 'qwotz' }), mine);
  const { replaces } = await open(mine);
  assert.equal(replaces.id, entry.id);
  // What the pop-up fills in from it.
  const saved = await answer(mine, { action: 'save', name: replaces.name, username: replaces.username, type: replaces.type, password: 'new-secret' });
  assert.equal(saved.data.status, 'saved');
  assert.equal(saved.data.loginName, 'Qwotz key');
  const entries = (await srv.api('/vault')).data.filter((e) => e.site === 'bank.com');
  assert.equal(entries.length, 1, 'no second entry');
  assert.equal(entries[0].id, entry.id, 'the same id');
  assert.deepEqual([...entries[0].allowedBots].sort(), [bot.id, other.id].sort(), 'its bots stay');
  assert.deepEqual(entries[0].allowedHosts, ['127.0.0.1'], 'and its hosts');
  assert.equal(await secretOf('Qwotz key'), 'new-secret', 'the secret is the new one');
});

test('a joined request takes the Chief\'s username, so two logins of the site shared with the bot still name the right one', async () => {
  await save({ name: 'Join A', site: 'join-two.example.ai', username: 'a', password: 'k', allowedBots: [bot.id] });
  const second = await save({ name: 'Join B', site: 'join-two.example.ai', username: 'b', password: 'k', type: 'api-token', allowedBots: [bot.id] });
  const mine = await botAsks('join-two.example.ai'); // the bot named no username
  assert.equal(await chiefAsks('join-two.example.ai', { username: 'b', type: 'api-token' }), mine, 'joined');
  const view = await open(mine);
  assert.deepEqual([view.username, view.type, view.chiefAsked], ['b', 'api-token', true]);
  assert.equal(view.replaces.id, second.id, 'the card names the login that the save replaces');
  await answer(mine, { action: 'decline' });
});

test('a Chief request for another username than the bot\'s is its own card in the Chief\'s chat, each with its own replaces', async () => {
  const a = await save({ name: 'Own A', site: 'own-two.example.ai', username: 'a', password: 'k', allowedBots: [bot.id] });
  const b = await save({ name: 'Own B', site: 'own-two.example.ai', username: 'b', password: 'k', allowedBots: [bot.id] });
  const mine = await botAsks('own-two.example.ai', { username: 'a' });
  const chiefs = await chiefAsks('own-two.example.ai', { username: 'b' });
  assert.notEqual(chiefs, mine);
  const [botView, chiefView] = [await open(mine), await open(chiefs)];
  assert.deepEqual([botView.from, botView.chiefAsked, botView.replaces.id], ['bot', undefined, a.id]);
  assert.deepEqual([chiefView.from, chiefView.chiefAsked, chiefView.replaces.id], ['chief', undefined, b.id]);
  const botWait = asBot(`request/${mine}/wait`);
  const chiefWait = srv.asChief(`/vault/requests/${chiefs}/wait`);
  await answer(chiefs, { action: 'save', name: 'Own B', username: 'b', password: 'new-b' });
  assert.equal((await chiefWait).data.status, 'saved');
  assert.equal((await open(mine)).status, 'pending', 'the bot\'s own request waits on');
  await answer(mine, { action: 'save', name: 'Own A', username: 'a', password: 'new-a' });
  assert.equal((await botWait).data.status, 'saved');
  assert.equal((await srv.api('/vault')).data.filter((e) => e.site === 'own-two.example.ai').length, 2, 'no third item');
});

test('a request that names no username replaces only a shared login of its own type: a token asked for beside a web password replaces nothing', async () => {
  const web = await save({ name: 'PVE web', site: 'pve.example.ai', username: 'alice', password: 'web-pass', type: 'login', allowedBots: [bot.id], allowedHosts: ['127.0.0.1'] });
  const id = await botAsks('pve.example.ai', { type: 'api-token' });
  const view = await open(id);
  assert.equal(view.type, 'api-token');
  assert.equal(view.replaces, null, 'Alice\'s web password is another secret: the save does not land on it');
  await answer(id, { action: 'save', name: 'PVE token', username: '', type: 'api-token', password: 'the-token' });
  const entries = (await srv.api('/vault')).data.filter((e) => e.site === 'pve.example.ai');
  assert.equal(entries.length, 2, 'a second item, as before');
  assert.equal(await secretOf('PVE web'), 'web-pass', 'the web password is as it was');
  assert.ok(entries.some((e) => e.id === web.id));

  // The same site asked as a login (no type) still finds the web login: the one of its own type.
  const asLogin = await chiefAsks('pve.example.ai');
  assert.equal((await open(asLogin)).replaces.id, web.id);
  await answer(asLogin, { action: 'decline' });
});

test('an entry without a username is replaced by a save of its own type, which the request names', async () => {
  const entry = await save({ name: 'Bare token', site: 'bare.example.ai', password: 'old', type: 'api-token', allowedBots: [bot.id] });
  const asLogin = await chiefAsks('bare.example.ai'); // asked as a login: a save of that type would add an item, so none is named
  assert.equal((await open(asLogin)).replaces, null);
  await answer(asLogin, { action: 'decline' });
  const id = await chiefAsks('bare.example.ai', { type: 'api-token' });
  const { replaces } = await open(id);
  assert.deepEqual([replaces.id, replaces.username, replaces.type], [entry.id, '', 'api-token']);
  await answer(id, { action: 'save', name: replaces.name, username: replaces.username, type: replaces.type, password: 'new' });
  const entries = (await srv.api('/vault')).data.filter((e) => e.site === 'bare.example.ai');
  assert.deepEqual(entries.map((e) => e.id), [entry.id]);
});

test('two items of the site and username where only the second is shared: the card names none, since a plain save would land on the first', async () => {
  const first = await save({ name: 'Prod token', site: 'shadow.example.ai', username: 'alice', password: 'prod-secret', type: 'api-token' }); // not shared, saved first
  const second = await save({ name: 'Web login', site: 'shadow.example.ai', username: 'alice', password: 'web-secret', type: 'login', allowedBots: [bot.id], allowedHosts: ['127.0.0.1'] });
  const id = await botAsks('shadow.example.ai', { username: 'alice' });
  assert.equal((await open(id)).replaces, null, 'upsert would pick Prod token, which the bot does not use');
  // Not by the id of the shared one either: that is not what the request replaces.
  const refused = await answer(id, { action: 'save', name: 'Web login', username: 'alice', type: 'login', password: 'x', replaces: second.id });
  assert.equal(refused.status, 409, JSON.stringify(refused.data));
  assert.equal((await open(id)).status, 'pending', 'the pop-up stays open');
  assert.equal(await secretOf('Web login'), 'web-secret');
  await answer(id, { action: 'decline' });
  assert.ok(first.id !== second.id);
});

test('two items of the site and username where the first is shared: the card names the first', async () => {
  const first = await save({ name: 'Shared first', site: 'firstwins.example.ai', username: 'alice', password: 'k1', allowedBots: [bot.id] });
  await save({ name: 'Shared second', site: 'firstwins.example.ai', username: 'alice', password: 'k2', allowedBots: [bot.id] });
  const id = await botAsks('firstwins.example.ai', { username: 'alice' });
  assert.equal((await open(id)).replaces.id, first.id, 'the one upsert would update');
  await answer(id, { action: 'decline' });
});

test('a save with the replaces id updates that exact entry: its id, name and bots stay, the new secret, the bot added', async () => {
  const other = await makeBot(srv, { name: 'Third bot' });
  const entry = await save({ name: 'Keep my name', site: 'byid.example.ai', username: 'qwotz', password: 'old-secret', type: 'api-token', allowedBots: [other.id], allowedHosts: ['127.0.0.1'] });
  // The entry is shared with `bot` too, so the request replaces it; `other` keeps its share.
  await srv.api(`/vault/${entry.id}`, { method: 'PUT', body: { allowedBots: [other.id, bot.id] } });
  const id = await botAsks('byid.example.ai', { username: 'qwotz', type: 'api-token' });
  const { replaces } = await open(id);
  assert.equal(replaces.id, entry.id);
  // No name sent: the entry keeps its own, whatever the request is called.
  const saved = await answer(id, { action: 'save', username: 'qwotz', type: 'api-token', password: 'new-secret', replaces: entry.id });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.loginName, 'Keep my name');
  const entries = (await srv.api('/vault')).data.filter((e) => e.site === 'byid.example.ai');
  assert.deepEqual(entries.map((e) => e.id), [entry.id], 'the same item, no second one');
  assert.equal(entries[0].name, 'Keep my name');
  assert.deepEqual([...entries[0].allowedBots].sort(), [bot.id, other.id].sort());
  assert.deepEqual(entries[0].allowedHosts, ['127.0.0.1']);
  assert.equal(await secretOf('Keep my name'), 'new-secret');
});

test('a save with the replaces id renames the entry only when the owner typed another name, and takes the username and type sent', async () => {
  const entry = await save({ name: 'Old name', site: 'rename.example.ai', username: 'Qwotz', password: 'old', type: 'login', allowedBots: [bot.id] });
  const id = await botAsks('rename.example.ai', { username: 'qwotz' });
  assert.equal((await open(id)).replaces.id, entry.id);
  const saved = await answer(id, { action: 'save', name: 'New name', username: 'qwotz', type: 'api-token', password: 'new', replaces: entry.id });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const [e] = (await srv.api('/vault')).data.filter((x) => x.site === 'rename.example.ai');
  assert.deepEqual([e.id, e.name, e.username, e.type], [entry.id, 'New name', 'qwotz', 'api-token']);
});

test('the save by id never lands on another entry of the site and username: the unshared first one is left as it was', async () => {
  const prod = await save({ name: 'Prod token 2', site: 'twin.example.ai', username: 'alice', password: 'prod-secret', type: 'api-token' });
  const web = await save({ name: 'Web login 2', site: 'twin.example.ai', username: 'alice', password: 'web-secret', allowedBots: [bot.id], allowedHosts: ['127.0.0.1'] });
  const id = await botAsks('twin.example.ai', { username: 'alice' });
  assert.equal((await answer(id, { action: 'save', username: 'alice', password: 'x', replaces: prod.id })).status, 409, 'a foreign id (not shared with the bot)');
  assert.equal((await answer(id, { action: 'save', username: 'alice', password: 'x', replaces: web.id })).status, 409, 'and the shared one is not what the request replaces');
  assert.equal(await secretOf('Web login 2'), 'web-secret');
  const entries = (await srv.api('/vault')).data.filter((e) => e.site === 'twin.example.ai');
  assert.deepEqual(entries.map((e) => [e.name, e.type]), [['Prod token 2', 'api-token'], ['Web login 2', 'login']], 'nothing renamed, nothing added');
  await answer(id, { action: 'decline' });
});

test('a stale or foreign replaces id is refused, and the request stays open', async () => {
  const entry = await save({ name: 'Stale', site: 'stale.example.ai', username: 'bob', password: 'old', allowedBots: [bot.id], allowedHosts: ['127.0.0.1'] });
  const id = await botAsks('stale.example.ai', { username: 'bob' });
  assert.equal((await open(id)).replaces.id, entry.id);
  for (const replaces of ['nope1234', entry.id.toUpperCase() + 'x', 7]) {
    const r = await answer(id, { action: 'save', username: 'bob', password: 'new', replaces });
    assert.equal(r.status, 409, `${replaces}: ${JSON.stringify(r.data)}`);
    assert.match(r.data.error, /has changed/);
  }
  assert.equal((await open(id)).status, 'pending');
  assert.equal(await secretOf('Stale'), 'old', 'nothing saved');
  // The entry is taken away from the bot meanwhile: the id the card named is stale now.
  await srv.api(`/vault/${entry.id}`, { method: 'PUT', body: { allowedBots: [] } });
  assert.equal((await answer(id, { action: 'save', username: 'bob', password: 'new', replaces: entry.id })).status, 409);
  assert.equal((await open(id)).status, 'pending');
  // A request that replaces nothing takes no replaces id.
  const none = await botAsks('nothing-here.example.ai');
  assert.equal((await answer(none, { action: 'save', username: 'bob', password: 'new', replaces: entry.id })).status, 409);
  await answer(id, { action: 'decline' });
  await answer(none, { action: 'decline' });
});

// ---------- what the Chief and the bots are told ----------

test('the Chief\'s prompt sends a new value of a saved password or token to request_login, never to the Passwords page', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'chief.js'), 'utf8');
  assert.match(src, /give a new value for a password or a token that is already saved[^\n]*call request_login for that site and username/);
  assert.match(src, /replaces its secret in place, so its bots stay/);
  assert.match(src, /Never send them to the Passwords page for it/);
  assert.doesNotMatch(src, /a password, a token or a card the user changes on the Passwords page/, 'the line that said the opposite is gone');
  assert.match(src, /a card the user changes on the Passwords page; a password or a token is replaced with request_login/);
});

test('the Chief\'s and the bots\' request_login descriptions say it replaces a saved login\'s secret in place', () => {
  const chief = require('../lib/mcp-server').TOOLS.find((t) => t.name === 'request_login').description;
  assert.match(chief, /new value of a saved login/);
  assert.match(chief, /replaces its secret in place/);
  assert.match(chief, /Never send the user to the Passwords page/);
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'vault-mcp.js'), 'utf8');
  const bots = src.slice(src.indexOf("name: 'request_login'"), src.indexOf("name: 'save_to_vault'"));
  assert.match(bots, /new value of a login already shared with you/);
  assert.match(bots, /replaces its secret in place/);
  assert.match(bots, /Never tell the owner to change it in Passwords/);
});
