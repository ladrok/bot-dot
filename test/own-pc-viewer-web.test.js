// The owner's viewer of a bot's screen on the own PC, on the web page (#2125, ADR 335): a bot there has its screen button (in
// its chat's menu and in its settings) once the server's `features` has `own-pc-viewer`, never before; the screen dialog shows
// the viewer's own page for it whatever the PC is doing (the page says "away", "off" or "older" by itself), offers "Start its
// screen" while it is off, and has no Reset, which is the account's computer's. The page's own code, in a vm.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, cut } = require('./web-page');

const computers = read('computers.js');
const botChat = read('bot-chat.js');
const bots = read('bots.js');

function offered(features) {
  const ctx = vm.createContext({ state: { features } });
  const from = computers.indexOf('const screenOffered = ');
  const to = computers.indexOf('function openScreen(');
  assert.ok(from > 0 && to > from);
  vm.runInContext(`${computers.slice(from, to)}; this.f = screenOffered;`, ctx);
  return ctx.f;
}

test('web: a bot on the own PC has its screen offered with `own-pc-viewer`, and only then; the other places as before', () => {
  const none = offered(['own-pc']);
  assert.equal(none({ computer: 'own' }), false, 'a server without the viewer: no screen button');
  const yes = offered(['own-pc', 'own-pc-viewer']);
  assert.equal(yes({ computer: 'own' }), true);
  assert.equal(yes({ computer: 'linux' }), true);
  assert.equal(yes({ computer: 'boat' }), true);
  assert.equal(yes({ computer: 'none' }), false);
  assert.equal(none({ computer: 'linux' }), true);
});

test("web: the chat's menu and the bot's settings draw the screen button by that rule", () => {
  assert.match(botChat, /part\('bot-screen'\)\.classList\.toggle\('hidden', !screenOffered\(bot\)\)/);
  assert.match(bots, /\$\{hasComputer \|\| screenOffered\(b\) \?/);
});

test('web: the screen dialog of an own PC shows the viewer whatever the PC does, starts a screen that is off, and has no Reset', () => {
  const code = cut('function openScreen(', '// Plain-language explanation for a failed or stopped run');
  assert.match(code, /const pc = bot\.computer === 'own'/);
  assert.match(code, /const off = \(pc \|\| state\.computers\?\.\[botId\] === 'running'\) && info\?\.screenOff/);
  assert.match(code, /const on = \(pc \|\| state\.computers\?\.\[botId\] === 'running'\) && !off/);
  assert.match(code, /\$\('#screen-reset', m\)\.classList\.toggle\('hidden', pc\)/);
  assert.match(code, /screen-start/, 'the button that starts its screen is the account computer\'s too');
});

test('web: the go to computer card names the Own PC', () => {
  assert.match(computers, /c\.place === 'own' \? tr\('Own PC'\)/);
});
