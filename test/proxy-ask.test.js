// A bot whose proxy doesn't answer asks the owner to go on without it (ADR 367, #2321): ask_without_proxy puts a card
// of a changed bot in Needs you (`asked: 'proxy'`). Yes sets this bot's proxy to none, which stays, and the run that
// waited carries on; No keeps the proxy, and the bot doesn't ask again that week. A bot without a proxy, or one on the
// Boat PC (where the proxy is the account's, ADR 262), gets no card.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, makeBot, heldRun, self, waitFor } = require('./helpers');
const { rpcClient } = require('./memory-helpers');
const proxyAsk = require('../lib/proxy-ask');

let srv; let bot; let pl;
const cards = async () => (await srv.api('/asks')).data.filter((a) => a.kind === 'bot-change' && a.asked === 'proxy');
const idle = (b) => waitFor(async () => (await srv.api(`/runs?botId=${b.id}`)).data.every((r) => !['running', 'queued'].includes(r.status)), { what: 'its runs to end' });
const proxyOfBot = async (b) => (await srv.api('/bots')).data.find((x) => x.id === b.id).proxy;

before(async () => {
  srv = await startServer();
  bot = await makeBot(srv, { name: 'Web Hunter', emoji: '🕸' });
  pl = (await srv.api('/proxies', { method: 'POST', body: { name: 'Bel1', type: 'socks5', host: 'pl.example.com', port: 1080, username: 'kordal', password: 's3cret' } })).data.proxy;
});
after(async () => { srv.unhold(); await srv.stop(); });

test('without a proxy there is nothing to ask', async () => {
  const { token, rec } = await heldRun(srv, bot);
  const r = await self(srv, token, 'no-proxy', { reason: 'Bel1 refuses connections.' });
  assert.match(JSON.stringify(r.data), /You have no proxy/);
  assert.deepEqual(await cards(), []);
  srv.release(rec);
  await idle(bot);
  srv.unhold();
});

test("the bot asks on a card; the owner's yes sets its proxy to none, which stays, and its run carries on", async (t) => {
  assert.equal((await srv.api('/proxies/default', { method: 'PUT', body: { proxy: pl.id } })).status, 200);
  const { token, rec } = await heldRun(srv, bot);
  const tools = rpcClient(t, 'self-mcp.js', rec.self.env);
  assert.ok((await tools.request('tools/list')).tools.some((x) => x.name === 'ask_without_proxy'));
  assert.match(await tools.text('ask_without_proxy', { reason: 'Bel1 refuses connections, so the shop page did not open.' }), /A card waits for the owner/);
  await self(srv, token, 'no-proxy', { reason: 'again' });
  const list = await cards();
  assert.equal(list.length, 1, 'asked twice, one card');
  const [card] = list;
  assert.equal(card.title, "Bel1 doesn't answer. Let Web Hunter go on without a proxy?");
  assert.deepEqual(card.parts, [{ label: 'Proxy', now: "None, until you set one for it again: its browser and commands go out from its computer's own address" }]);
  assert.equal(card.yes, 'Allow');
  assert.equal(card.yesOn, 'card');
  assert.equal(card.text, 'Asks to go on without a proxy');
  assert.equal(await proxyOfBot(bot), '', 'nothing changes before the yes');

  srv.release(rec);
  await idle(bot);
  srv.unhold();
  const yes = await srv.api(`/asks/${card.id}`, { method: 'POST', body: { yes: true } });
  assert.equal(yes.status, 200, JSON.stringify(yes.data));
  assert.ok(yes.data.carriesOn, 'its run carries on');
  assert.equal(await proxyOfBot(bot), 'none', "the bot's own proxy is none now, in its settings");
  const next = await srv.nextRun((x) => x.args.includes('🕸 Web Hunter') && /The owner allowed you to/.test(x.stdin), 'the run that carries on');
  assert.ok(next.stdin.includes('The owner allowed you to: go on without a proxy.'), next.stdin);
  await idle(bot);
  assert.equal(await proxyOfBot(bot), 'none', 'it stays');
  // Without a proxy now, it has nothing more to ask.
  const held = await heldRun(srv, bot);
  assert.match(JSON.stringify((await self(srv, held.token, 'no-proxy', {})).data), /You have no proxy/);
  srv.release(held.rec);
  await idle(bot);
  srv.unhold();
});

test('a no keeps the proxy, and the bot does not ask again that week', async () => {
  const other = await makeBot(srv, { name: 'Price Watch', emoji: '🏷' });
  const { token, rec } = await heldRun(srv, other);
  await self(srv, token, 'no-proxy', { reason: 'Bel1 times out.' });
  const [card] = await cards();
  assert.equal(card.botId, other.id);
  srv.release(rec);
  await idle(other);
  srv.unhold();
  assert.equal((await srv.api(`/asks/${card.id}`, { method: 'POST', body: { yes: false } })).status, 200);
  assert.equal(await proxyOfBot(other), '', 'the proxy is kept');
  const held = await heldRun(srv, other);
  assert.match(JSON.stringify((await self(srv, held.token, 'no-proxy', {})).data), /said no to going on without your proxy this week/);
  assert.deepEqual(await cards(), []);
  srv.release(held.rec);
  await idle(other);
  srv.unhold();
});

test('on the Boat PC, whose proxy is the account\'s, no card is made', () => {
  const made = [];
  const ask = proxyAsk.create({ asks: { declinedRecently: () => false, add: (a) => { made.push(a); return a; } }, proxies: { get: (id) => (id === 'abcd1234' ? { id, name: 'Bel1' } : null) }, accountProxy: () => 'abcd1234' });
  assert.throws(() => ask.request({ bot: { id: 'b1', computer: 'boat', proxy: '' } }), /the account's, for every bot there/);
  assert.deepEqual(made, []);
  // The same bot on its own computer, or the owner's own PC, asks; one that chose none has nothing to ask.
  assert.equal(ask.request({ bot: { id: 'b1', computer: 'own', proxy: '' }, reason: 'r' }).changes.proxy, 'none');
  assert.equal(ask.proxyOf({ proxy: 'none' }), null);
  assert.deepEqual(made.map((a) => [a.asked, a.name, a.before]), [['proxy', 'Bel1', { proxy: '' }]]);
});
