// The ChatGPT card of Setup and Settings (public/chatgpt-card.js, #2195): where botdot's browser is not on the server,
// `pasteBack` shows a field for the address the browser was left on, and its button sends that address on.
// The page's own code run against stand-ins.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, esc, element, words } = require('./web-page');

function page(reply = {}) {
  const calls = [];
  const root = element();
  root.isConnected = true;
  const ctx = vm.createContext({
    ...words, esc, setTimeout: () => 0, clearTimeout() {}, root, calls,
    state: { setup: { chatgpt: { connections: [], signingIn: true, pasteBack: true, signInResult: null } }, view: 'settings' },
    $: (sel, from) => (from === root || !from ? root.parts?.[sel] || null : null),
    api: async (url, options = {}) => {
      calls.push([options.method || 'GET', url, options.body]);
      if (reply[url] instanceof Error) throw reply[url];
      return reply[url] ?? { connections: [], signingIn: false, signInResult: null };
    },
    redrawDefaultModel() {}, setupModelReady: () => true, renderSetup: async () => {},
  });
  vm.runInContext(`${read('chatgpt-card.js')}\nObject.assign(this, { chatgptMarkup, drawChatgptCard });`, ctx);
  return { ctx, calls, root };
}

test('web: while an attempt waits for a pasted address the card asks for it, and not otherwise', () => {
  const { ctx } = page();
  const waiting = ctx.chatgptMarkup({ connections: [], signingIn: true, pasteBack: true, signInResult: null }, false);
  assert.match(waiting, /Paste the address from your browser's address bar/);
  assert.match(waiting, /data-plan-paste/);
  assert.match(waiting, /data-plan-action="paste"[^>]*>Finish sign-in</);
  assert.match(waiting, /data-plan-action="cancel"/);
  const local = ctx.chatgptMarkup({ connections: [], signingIn: true, signInResult: null }, false);
  assert.doesNotMatch(local, /data-plan-paste/);
  const idle = ctx.chatgptMarkup({ connections: [], signingIn: false, signInResult: null }, true);
  assert.doesNotMatch(idle, /data-plan-paste|Finish sign-in/);
});

test('web: Finish sign-in sends the pasted address, and a refusal is said in the card', async () => {
  const refusal = Object.assign(new Error('That is not the address ChatGPT sent your browser to.'), { status: 400 });
  const { ctx, calls, root } = page({
    '/setup/chatgpt/login/paste': refusal, '/setup/chatgpt': { connections: [], signingIn: true, pasteBack: true, signInResult: null },
  });
  ctx.drawChatgptCard(root, false);
  root.oninput({ target: { matches: (sel) => sel === '[data-plan-paste]', value: ' http://127.0.0.1:41735/auth/callback?code=c&state=s ' } });
  const button = { dataset: { planAction: 'paste', planId: '' }, disabled: false };
  await root.onclick({ target: { closest: () => button } });
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['POST', '/setup/chatgpt/login/paste', { address: ' http://127.0.0.1:41735/auth/callback?code=c&state=s ' }]);
  assert.match(root.innerHTML, /That is not the address ChatGPT sent your browser to\./);
  assert.match(root.innerHTML, /value="[^"]*127\.0\.0\.1:41735\/auth\/callback\?code=c&amp;state=s/, 'what was typed stays for another try');
});
