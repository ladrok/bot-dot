// What botdot does as a boat bot's command starts (#1612, ADR 262): the account's proxy is handed to the machine, each
// command, so a changed or removed proxy applies from the next one; a proxy that can't be had stops the command with the
// words that say where the owner tests it; without a proxy nothing is asked of the machine. Which place a bot works in is
// the bot's `computer`, as ADR 261 resolves it. This file loads lib/bots.js itself, on a scratch data folder, with the
// computers stubbed (as computer-hold.test.js does): no Docker, no boat.dev.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-boat-proxy-run-'));
Object.assign(process.env, {
  BOT_DOT_DATA: path.join(dir, 'data'), BOT_DOT_VAULT_KEY_FILE: path.join(dir, 'vault.key'), BOT_DOT_SEPARATE_USERS: '0',
  CLAUDE_BIN: path.join(__dirname, 'fixtures', 'fake-claude.js'), HOME: path.join(dir, 'home'),
});
fs.mkdirSync(process.env.HOME);

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const B = require('../lib/bots');
const boatLib = require('../lib/boat');

boatLib.setKey(`boat_${'x'.repeat(16)}`); // no real key: the Boat PC is set up, and never asked

after(() => { boatLib.setKey(null); B.stopAllRuns(); fs.rmSync(dir, { recursive: true, force: true }); });

// The computers, stubbed: the proxies botdot handed over (a login is only here, never asked of a bot), and what each says.
let handed = [];
let answer = { ok: true };
B.computers.setProxy = async (botId, proxy) => { handed.push([botId, proxy]); return typeof answer === 'function' ? answer(proxy) : answer; };
beforeEach(() => { handed = []; answer = { ok: true }; B.settings.update({ proxy: '' }); });

const add = (name, host) => B.proxies.add({ name, type: 'socks5', host, port: 1080, username: 'kordal', password: `pw-${name}` });
const useAccountProxy = (p) => B.settings.update({ proxy: p ? p.id : '' });
const boatBot = (name, extra = {}) => {
  const bot = B.bots.create({ name, prompt: 'Build things.', computerPlace: 'boat', ...extra });
  assert.equal(B.bots.get(bot.id).computer, 'boat', 'a bot that works on the Boat PC');
  return bot;
};

test('without a proxy, a boat bot\'s command is not proxied, and its machine is told so once after botdot starts', async () => {
  const bot = boatBot('Plain Boat');
  assert.equal(await B.commandProxy(bot.id), false);
  assert.deepEqual(handed, [[bot.id, null]], 'a proxy left there from before #2320 is taken away');
  assert.equal(await B.commandProxy(bot.id), false);
  assert.deepEqual(handed, [[bot.id, null]], 'and then nothing is asked of it');
});

test("with the account's proxy, a boat bot's command is proxied: the account's proxy goes to its machine, whatever the bot's own choice", async () => {
  const account = add('PL', 'pl.example');
  const own = add('DE', 'de.example');
  useAccountProxy(account);
  const bot = boatBot('Proxied Boat', { proxy: own.id });
  assert.equal(await B.commandProxy(bot.id), true);
  assert.equal(handed.length, 1);
  assert.equal(handed[0][0], bot.id);
  assert.equal(handed[0][1].host, 'pl.example', "the machine's one bridge has the account's proxy (ADR 171)");
  assert.equal(handed[0][1].password, 'pw-PL');
});

test('a changed proxy applies from the next command, and a removed one is taken from the machine once', async () => {
  const first = add('PL', 'pl.example');
  const second = add('DE', 'de.example');
  const bot = boatBot('Changing Boat');
  useAccountProxy(first);
  await B.commandProxy(bot.id);
  useAccountProxy(second);
  assert.equal(await B.commandProxy(bot.id), true);
  assert.equal(handed.at(-1)[1].host, 'de.example');
  useAccountProxy(null);
  assert.equal(await B.commandProxy(bot.id), false, 'the next command goes without');
  assert.equal(handed.at(-1)[1], null, "its machine's bridge is told it has none now");
  const asked = handed.length;
  assert.equal(await B.commandProxy(bot.id), false);
  assert.equal(handed.length, asked, 'and not told again');
});

test("a proxy that can't be handed over stops the command, and the bot is told where the owner tests it", async () => {
  useAccountProxy(add('PL', 'pl.example'));
  const bot = boatBot('Stopped Boat');
  answer = { ok: false, proxy: true, error: 'nothing answers at 127.0.0.1:47300 on your machine' };
  await assert.rejects(B.commandProxy(bot.id), (e) => {
    assert.match(e.message, /its proxy PL couldn't be set \(nothing answers at 127\.0\.0\.1:47300 on your machine\), so nothing went out directly/);
    assert.match(e.message, /Tell the owner: they can test it in Settings → Proxy\./);
    assert.ok(!e.message.includes('pw-PL') && !e.message.includes('kordal'), 'no login in it');
    return true;
  });
});

test("a machine that can't take the proxy is said as the machine's fault, and sends the owner to no proxy test", async () => {
  useAccountProxy(add('PL', 'pl.example'));
  const bot = boatBot('Down Boat');
  // boat.dev can't start the machine: the proxy is fine, and a test of it would pass.
  answer = { ok: false, error: 'boat.dev is down' };
  await assert.rejects(B.commandProxy(bot.id), (e) => {
    assert.match(e.message, /the Boat PC wasn't ready to take its proxy PL \(boat\.dev is down\), so this did not run and nothing went out directly\./);
    assert.doesNotMatch(e.message, /Settings → Proxy/);
    return true;
  });
  answer = () => { throw new Error('boat.dev is down'); };
  await assert.rejects(B.commandProxy(bot.id), (e) => /boat\.dev is down/.test(e.message) && !/Settings → Proxy/.test(e.message));
});

test("a boat bot's commands get their proxy as each starts, not with its computer: starting it hands over nothing", async () => {
  useAccountProxy(add('PL', 'pl.example'));
  const bot = boatBot('Starting Boat');
  B.computers.ensureMachine = async () => 'bx_machine';
  const meta = B.startRun(bot, { prompt: 'Run a command' });
  await B.computerForRun(meta.id, { screen: false });
  assert.deepEqual(handed, [], 'the machine is started for commands without the proxy');
  assert.equal(await B.commandProxy(bot.id), true);
  assert.equal(handed.length, 1);
  B.stopRun(meta.id);
});

test("on this machine's computer nothing changes: its command is proxied by its own choice, handed over as its run started", async () => {
  const account = add('PL', 'pl.example');
  const own = add('DE', 'de.example');
  useAccountProxy(account);
  const plain = B.bots.create({ name: 'Plain Linux', prompt: 'Help.', computer: 'linux' });
  assert.equal(await B.commandProxy(plain.id), true);
  const none = B.bots.create({ name: 'None Linux', prompt: 'Help.', computer: 'linux', proxy: 'none' });
  assert.equal(await B.commandProxy(none.id), false);
  const choosing = B.bots.create({ name: 'Own Linux', prompt: 'Help.', computer: 'linux', proxy: own.id });
  assert.equal(await B.commandProxy(choosing.id), true);
  assert.deepEqual(handed, [], 'it asks nothing of the machine as a command starts');
});

// #2320: proxy-given.json lost bots when runs that started together each wrote back their own copy of it, and a bot it
// didn't list was never told it has no proxy, so its bridge (and the file it reads as it starts) kept the old one.
test('bots handed a proxy together are all remembered, so each is told when the proxy goes (#2320)', async () => {
  useAccountProxy(add('PL', 'pl.example'));
  const a = boatBot('Together A');
  const b = boatBot('Together B');
  answer = () => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 20));
  assert.deepEqual(await Promise.all([B.commandProxy(a.id), B.commandProxy(b.id)]), [true, true]);
  useAccountProxy(null);
  answer = { ok: true };
  handed = [];
  await B.commandProxy(a.id);
  await B.commandProxy(b.id);
  assert.deepEqual(handed, [[a.id, null], [b.id, null]], 'both bridges are told they have none now');
});

test("a bot on the account's computer without a proxy has its bridge told so as its run starts, also when no record says it had one (#2320)", async () => {
  const bot = B.bots.create({ name: 'Forgotten Linux', prompt: 'Help.', computer: 'linux' });
  B.computers.ensure = async () => 'on';
  const meta = B.startRun(bot, { prompt: 'Open a site' });
  await B.computerForRun(meta.id);
  assert.deepEqual(handed, [[bot.id, null]], 'a bridge or a file from before still holding a proxy loses it');
  B.stopRun(meta.id);
});
