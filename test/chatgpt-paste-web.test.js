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
    ...words, esc, URL, setTimeout: () => 0, clearTimeout() {}, root, calls,
    state: { setup: { chatgpt: { connections: [], signingIn: true, pasteBack: true, signInResult: null } }, view: 'settings' },
    $: (sel, from) => (from === root || !from ? root.parts?.[sel] || null : null),
    api: async (url, options = {}) => {
      calls.push([options.method || 'GET', url, options.body]);
      if (reply[url] instanceof Error) throw reply[url];
      return reply[url] ?? { connections: [], signingIn: false, signInResult: null };
    },
    redrawDefaultModel() {}, setupModelReady: () => true, renderSetup: async () => {},
  });
  vm.runInContext(`${read('chatgpt-card.js')}\nObject.assign(this, { chatgptMarkup, drawChatgptCard, chatgptCallback, chatgptFocusField, setLaunch: (v) => { chatgptLaunch = v; } });`, ctx);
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

const CALLBACK = 'http://127.0.0.1:41735/auth/callback?code=c&state=s';

test('web: the three steps are said before ChatGPT opens, and the page that does not load is said to be expected', () => {
  const { ctx } = page();
  const waiting = ctx.chatgptMarkup({ connections: [], signingIn: true, pasteBack: true, signInResult: null }, false);
  const steps = waiting.match(/<ol class="chatgpt-steps">[\s\S]*?<\/ol>/)?.[0] || '';
  assert.equal((steps.match(/<li>/g) || []).length, 3);
  assert.match(steps, /Approve botdot in ChatGPT\./);
  assert.match(steps, /“This site can’t be reached”[^<]*That is expected\./);
  assert.match(steps, /Copy that page’s address, come back here and paste it\./);
  assert.ok(waiting.indexOf('chatgpt-steps') < waiting.indexOf('data-plan-paste'), 'the steps come before the field');
  // A local install has no page that fails to load: no steps there.
  assert.doesNotMatch(ctx.chatgptMarkup({ connections: [], signingIn: true, signInResult: null }, false), /chatgpt-steps/);
});

test('web: "Paste from clipboard" only where the browser can read it, and ChatGPT opens in a new tab', () => {
  const { ctx } = page();
  assert.doesNotMatch(ctx.chatgptMarkup({ connections: [], signingIn: true, pasteBack: true }, false), /Paste from clipboard/);
  ctx.navigator = { clipboard: { readText: async () => '' } };
  const markup = ctx.chatgptMarkup({ connections: [], signingIn: true, pasteBack: true }, false);
  assert.match(markup, /data-plan-action="clipboard"[^>]*>Paste from clipboard</);
  ctx.setLaunch('https://auth.openai.com/api/accounts/authorize?x=1');
  assert.match(ctx.chatgptMarkup({ connections: [], signingIn: true, pasteBack: true }, false), /target="_blank"[^>]*>Open ChatGPT in a new tab</);
});

test('web: an address that finishes the sign-in is sent when it is pasted, and nothing else is', async () => {
  const { ctx, calls, root } = page({ '/setup/chatgpt/login/paste': { connections: [], signingIn: false, signInResult: 'ready' } });
  assert.equal(ctx.chatgptCallback(CALLBACK), true);
  assert.equal(ctx.chatgptCallback(' http://localhost:41735/auth/callback?state=s&error=access_denied '), true);
  for (const other of ['', 'abc', 'http://127.0.0.1:41735/auth/callback', 'http://127.0.0.1:41735/auth/callback?code=c',
    'http://127.0.0.1:4700/auth/callback?code=c&state=s', 'https://127.0.0.1:41735/auth/callback?code=c&state=s',
    'http://127.0.0.1:41735/other?code=c&state=s', 'http://example.test:41735/auth/callback?code=c&state=s']) {
    assert.equal(ctx.chatgptCallback(other), false, other);
  }
  ctx.drawChatgptCard(root, false);
  let clicked = 0;
  root.parts = { '[data-plan-action="paste"]': element({}, { click: () => { clicked++; } }) };
  const field = (inputType, value) => ({ target: { matches: (sel) => sel === '[data-plan-paste]', value }, inputType });
  root.oninput(field('insertText', CALLBACK));
  root.oninput(field('insertFromPaste', 'http://127.0.0.1:41735/auth/callback?code=c'));
  assert.equal(clicked, 0, 'typing, or an address that is not the callback, waits for the button');
  root.oninput(field('insertFromPaste', CALLBACK));
  assert.equal(clicked, 1);
  assert.equal(calls.filter(([, url]) => url.endsWith('/paste')).length, 0, 'the button sends it, once');
});

test('web: the clipboard button sends a callback address, and otherwise leaves the text in the field with a reason', async () => {
  const still = { connections: [], signingIn: true, pasteBack: true, signInResult: null };
  let clip = CALLBACK;
  const { ctx, calls, root } = page({ '/setup/chatgpt': still, '/setup/chatgpt/login/paste': { ...still, signingIn: false, signInResult: 'ready' } });
  ctx.navigator = { clipboard: { readText: async () => { if (clip instanceof Error) throw clip; return clip; } } };
  ctx.drawChatgptCard(root, false);
  const press = () => root.onclick({ target: { closest: () => ({ dataset: { planAction: 'clipboard', planId: '' }, disabled: false }) } });
  await press();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(([, url]) => url.endsWith('/paste')))), ['POST', '/setup/chatgpt/login/paste', { address: CALLBACK }]);

  calls.length = 0;
  clip = 'something else the owner copied';
  await press();
  assert.equal(calls.filter(([, url]) => url.endsWith('/paste')).length, 0);
  assert.match(root.innerHTML, /That is not the address of the page that did not load\./);
  assert.match(root.innerHTML, /value="something else the owner copied"/);

  clip = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
  await press();
  assert.match(root.innerHTML, /Your browser did not give botdot the clipboard\. Paste the address into the field\./);
});

test('web: when the tab is shown again the field takes the focus, where one is waiting', () => {
  const { ctx } = page();
  let focused = 0;
  ctx.document = { hidden: false, querySelector: (sel) => (sel === '[data-plan-paste]' ? { focus: () => { focused++; } } : null) };
  ctx.chatgptFocusField();
  assert.equal(focused, 1);
  ctx.document.hidden = true;
  ctx.chatgptFocusField();
  assert.equal(focused, 1, 'not while the tab is hidden');
});

test('web: an app that catches the redirect shows "Waiting", with the field one click away', async () => {
  const catching = { connections: [], signingIn: true, pasteBack: true, catching: true, signInResult: null };
  const { ctx, root } = page({ '/setup/chatgpt': catching });
  const waiting = ctx.chatgptMarkup(catching, false);
  assert.match(waiting, /Waiting for ChatGPT sign-in/);
  assert.doesNotMatch(waiting, /data-plan-paste|chatgpt-steps/);
  assert.match(waiting, /data-plan-action="manual"[^>]*>Paste the address instead</);
  ctx.state.setup.chatgpt = catching;
  ctx.drawChatgptCard(root, false);
  await root.onclick({ target: { closest: () => ({ dataset: { planAction: 'manual', planId: '' }, disabled: false }) } });
  assert.match(root.innerHTML, /data-plan-paste/);
  assert.match(root.innerHTML, /chatgpt-steps/);
});

test('web: a wrong or expired address is said, with "Start again", which begins a new attempt', async () => {
  const refusal = Object.assign(new Error('That is not the address ChatGPT sent your browser to.'), { status: 400 });
  const still = { connections: [], signingIn: true, pasteBack: true, signInResult: null };
  const { ctx, calls, root } = page({ '/setup/chatgpt/login/paste': refusal, '/setup/chatgpt': still,
    '/setup/chatgpt/login': { url: 'https://auth.openai.com/api/accounts/authorize?y=2', paste: true } });
  ctx.drawChatgptCard(root, false);
  root.oninput({ target: { matches: () => true, value: 'nonsense' } });
  await root.onclick({ target: { closest: () => ({ dataset: { planAction: 'paste', planId: '' }, disabled: false }) } });
  assert.match(root.innerHTML, /That is not the address ChatGPT sent your browser to\./);
  assert.match(root.innerHTML, /data-plan-action="restart"[^>]*>Start again</);
  calls.length = 0;
  await root.onclick({ target: { closest: () => ({ dataset: { planAction: 'restart', planId: '' }, disabled: false }) } });
  assert.deepEqual(calls.slice(0, 2).map(([method, url]) => method + ' ' + url), ['DELETE /setup/chatgpt/login', 'POST /setup/chatgpt/login']);
  assert.match(root.innerHTML, /href="https:\/\/auth\.openai\.com\/api\/accounts\/authorize\?y=2"/);
  assert.doesNotMatch(root.innerHTML, /That is not the address ChatGPT sent your browser to\./);
  // A new account was begun: nothing saved comes back with it.
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(([method, url]) => method === 'POST' && url === '/setup/chatgpt/login'))), ['POST', '/setup/chatgpt/login', { consent: false }]);
  // An attempt that ran out says so, and its button is "Start again" too.
  const expired = Object.assign(new Error('Unknown or expired sign-in'), { status: 400 });
  const gone = page({ '/setup/chatgpt/login/paste': expired, '/setup/chatgpt': { connections: [], signingIn: false, signInResult: 'failed' } });
  gone.ctx.drawChatgptCard(gone.root, false);
  await gone.root.onclick({ target: { closest: () => ({ dataset: { planAction: 'paste', planId: '' }, disabled: false }) } });
  assert.match(gone.root.innerHTML, /Unknown or expired sign-in/);
  assert.match(gone.root.innerHTML, /data-plan-action="restart"[^>]*>Start again</);
  assert.doesNotMatch(gone.root.innerHTML, /Continue with ChatGPT<\/button><\/div><p/, 'one way to go on');
});

test('web: "Start again" begins what the owner began, with the saved connection and the consent', async () => {
  const refusal = Object.assign(new Error('That is not the address ChatGPT sent your browser to.'), { status: 400 });
  const still = { connections: [{ id: 'c1', email: 'a@b.c', status: 'consent_required', models: [] }], signingIn: true, pasteBack: true, signInResult: null };
  const { ctx, calls, root } = page({ '/setup/chatgpt/login/paste': refusal, '/setup/chatgpt': still,
    '/setup/chatgpt/login': { url: 'https://auth.openai.com/api/accounts/authorize?y=3', paste: true } });
  ctx.drawChatgptCard(root, false);
  const press = (planAction, planId = '') => root.onclick({ target: { closest: () => ({ dataset: { planAction, planId }, disabled: false }) } });
  const started = () => calls.filter(([method, url]) => method === 'POST' && url === '/setup/chatgpt/login').map(([, , body]) => JSON.parse(JSON.stringify(body)));
  await press('consent', 'c1');
  root.oninput({ target: { matches: () => true, value: 'nonsense' } });
  await press('paste');
  assert.match(root.innerHTML, /data-plan-action="restart"[^>]*>Start again</);
  await press('restart');
  assert.deepEqual(started(), [{ connection: 'c1', consent: true }, { connection: 'c1', consent: true }]);
  // Starting again twice goes on with the same connection; a reconnect without consent is not made one.
  await press('login', 'c2');
  root.oninput({ target: { matches: () => true, value: 'nonsense' } });
  await press('paste');
  await press('restart');
  assert.deepEqual(started().slice(2), [{ connection: 'c2', consent: false }, { connection: 'c2', consent: false }]);
});
