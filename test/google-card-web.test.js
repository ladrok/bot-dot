// The Google card of Setup and Settings (public/google-card.js, #2217): its steps follow the status the server holds, and the
// code the owner pastes goes to the server and stays nowhere on the page. The page's own code run against stand-ins.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, esc, element, words } = require('./web-page');

function page(replies = {}) {
  const calls = [];
  const area = element();
  area.isConnected = true;
  area.insertAdjacentHTML = (_where, html) => { area.innerHTML += html; };
  const parts = {};
  const ctx = vm.createContext({
    ...words, esc, calls, area, parts, changes: [],
    $: (sel, from) => (from === area ? parts[sel] || null : parts[sel]?.find?.(sel) || null),
    $$: () => [],
    askFirst: async () => true,
    api: async (url, options = {}) => {
      calls.push([options.method || 'GET', url, options.body]);
      const reply = replies[`${options.method || 'GET'} ${url}`];
      if (reply instanceof Error) throw reply;
      return reply ?? { status: 'disconnected' };
    },
  });
  vm.runInContext(`${read('google-card.js')}\nObject.assign(this, { wireGoogleSignIn, googleLine });`, ctx);
  return { ctx, calls, area, parts };
}
const plain = (value) => JSON.parse(JSON.stringify(value ?? null));

test('web: the Google card says each state of the connection in its own words', () => {
  const { ctx } = page();
  assert.equal(ctx.googleLine({ status: 'disconnected' }), 'Not connected');
  assert.equal(ctx.googleLine({ status: 'ready' }), 'Connected');
  assert.equal(ctx.googleLine({ status: 'limited' }), 'Temporarily on hold');
  assert.equal(ctx.googleLine({ status: 'invalid' }), 'Sign in again');
});

test('web: a connection that is not made offers the sign-in, and a connection that is made offers a check and sign out', () => {
  const idle = page();
  idle.ctx.wireGoogleSignIn(idle.area, { status: 'disconnected' }, async () => {});
  assert.match(idle.area.innerHTML, /data-google-start[^>]*>Sign in with Google</);
  assert.doesNotMatch(idle.area.innerHTML, /data-google-out|data-google-check|data-google-form/);
  const ready = page();
  ready.ctx.wireGoogleSignIn(ready.area, { status: 'ready', modelCount: 3 }, async () => {});
  assert.match(ready.area.innerHTML, /data-google-check/);
  assert.match(ready.area.innerHTML, /data-google-out/);
  assert.match(ready.area.innerHTML, /data-google-start[^>]*>Sign in again</);
});

test('web: while a sign-in waits the card shows Google\'s link in a new tab and a field for the code', () => {
  const { ctx, area } = page();
  ctx.wireGoogleSignIn(area, { status: 'disconnected', signIn: { link: 'https://accounts.google.com/o/oauth2/v2/auth?state=s&x=1', expiresAt: '2030-01-01T00:00:00.000Z' } }, async () => {});
  assert.match(area.innerHTML, /<a class="btn sm" href="https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?state=s&amp;x=1" target="_blank" rel="noopener noreferrer">Open Google's sign-in page</);
  assert.match(area.innerHTML, /data-google-form/);
  assert.match(area.innerHTML, /name="code"/);
  assert.match(area.innerHTML, />Finish sign-in</);
  assert.match(area.innerHTML, /data-google-cancel/);
});

test('web: Finish sign-in sends the code, clears the field, and a refusal is said in the card with the status read again', async () => {
  const refusal = Object.assign(new Error('Google did not accept that code. Start the sign-in again.'), { status: 400 });
  const { ctx, calls, area } = page({ 'POST /setup/agy-google/login/paste': refusal, 'GET /setup/agy-google': { status: 'disconnected' } });
  const seen = [];
  const input = { value: ' 4/0Abc-code ', focus() {} };
  const form = element({ input }, {});
  // The page's own $ over the area: the pieces of the card it looks for.
  ctx.$ = (sel) => (sel === '[data-google-form]' ? form : sel === 'input' ? input : sel === '[role="status"]' ? { hidden: true, textContent: '' } : null);
  ctx.wireGoogleSignIn(area, { status: 'disconnected', signIn: { link: 'https://accounts.google.com/x?state=s', expiresAt: 'x' } }, async (status, error) => { seen.push([status.status, error]); });
  form.onsubmit({ preventDefault() {} });
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['POST', '/setup/agy-google/login/paste', { code: ' 4/0Abc-code ' }]);
  assert.equal(input.value, '', 'the code is not kept in the field');
  assert.deepEqual(plain(calls[1]), ['GET', '/setup/agy-google', null]);
  assert.equal(seen.at(-1)[1], 'Google did not accept that code. Start the sign-in again.');
  assert.match(area.innerHTML, /Google did not accept that code\. Start the sign-in again\./);
});

test('web: where Google can\'t run here the card says why and offers nothing to start (ADR 359)', () => {
  const { ctx, area } = page();
  const reason = "botdot couldn't download what Google sign-in needs.";
  assert.equal(ctx.googleLine({ status: 'unavailable', reason }), 'Not available');
  ctx.wireGoogleSignIn(area, { status: 'unavailable', reason }, async () => {});
  assert.match(area.innerHTML, /botdot couldn&#39;t download|botdot couldn&#x27;t download|botdot couldn't download/);
  assert.doesNotMatch(area.innerHTML, /data-google-(start|check|out|form)/);
});
