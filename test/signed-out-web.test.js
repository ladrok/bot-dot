// Claude signed out, on the web page (BUSY-005): the page's own code for its standing lines and for the live
// feed, cut out of public/app.js and run against stand-ins. While the feed says Claude is signed out
// (`hello.claude`, the `claude` event) one line stands where "Can't reach botdot" stands, beside the logo on a
// wide screen and above the message box on a narrow one, its last words opening Setup; it goes when Claude is
// signed in again, and "Can't reach botdot" wins when both hold. The look is walked in
// test/browser/message-waits.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { app, read, cut, esc, element, finders, words, feedStandIns } = require('./web-page');

const css = read('style.css');
const html = read('index.html');
const LINE = "Claude is signed out: bots can't work.";

// The page with both lines beside the logo and both above one chat's message box.
function page() {
  const hidden = () => element({}, { classes: ['hidden'] });
  const el = { away: hidden(), awayLine: hidden(), out: hidden(), outLine: hidden() };
  const doc = element({ '#away': el.away, '.away-line': [el.awayLine], '#signed-out': el.out, '.claude-line': [el.outLine] });
  const ctx = vm.createContext({ ...words, ...finders(doc), esc, msgTime: (at) => at.slice(11, 16), fetch: async () => { throw new TypeError('Failed to fetch'); }, console: { warn() {} }, setTimeout: (f) => { f(); return 0; }, clearTimeout() {} });
  vm.runInContext(`${cut('const AWAY_AFTER_MS', 'function esc(s)')}
    Object.assign(this, { api, away, setAway, signedOut, setSignedOut, signedOutHTML, SIGNED_OUT });`, ctx);
  const shows = (x) => !x.classList.contains('hidden');
  // [Can't reach botdot, Claude is signed out], each as [beside the logo, above the box].
  const shown = () => ({ away: [shows(el.away), shows(el.awayLine)], out: [shows(el.out), shows(el.outLine)] });
  return { ctx, shown };
}

test('web: while Claude is signed out one line stands, beside the logo and above the box, and goes when it is signed in again', () => {
  const { ctx, shown } = page();
  assert.deepEqual(shown().out, [false, false]);
  ctx.setSignedOut({ loggedIn: false });
  assert.deepEqual(shown(), { away: [false, false], out: [true, true] });
  ctx.setSignedOut({ loggedIn: false });
  assert.deepEqual(shown().out, [true, true], 'said again: it stays');
  ctx.setSignedOut({ loggedIn: true });
  assert.deepEqual(shown().out, [false, false]);
});

test('web: what says nothing about Claude leaves the line as it is', () => {
  const { ctx, shown } = page();
  ctx.setSignedOut({ loggedIn: false });
  for (const none of [undefined, null, {}, { loggedIn: 'no' }, { loggedIn: 0 }, 'x', { email: 'a@b.c' }]) {
    ctx.setSignedOut(none);
    assert.deepEqual(shown().out, [true, true], JSON.stringify(none));
  }
  const fresh = page();
  for (const none of [undefined, null, {}, { loggedIn: 'no' }, { loggedIn: 0 }]) {
    fresh.ctx.setSignedOut(none);
    assert.deepEqual(fresh.shown().out, [false, false], `a server that does not say it: no line (${JSON.stringify(none)})`);
  }
});

test('web: "Can\'t reach botdot" wins when both hold, and the signed-out line is back when botdot answers again', () => {
  const { ctx, shown } = page();
  ctx.setSignedOut({ loggedIn: false });
  ctx.setAway(true);
  assert.deepEqual(shown(), { away: [true, true], out: [false, false] });
  ctx.setAway(false);
  assert.deepEqual(shown(), { away: [false, false], out: [true, true] });
  // Signed out while botdot is away: said only once botdot answers.
  ctx.setSignedOut({ loggedIn: true });
  ctx.setAway(true);
  ctx.setSignedOut({ loggedIn: false });
  assert.deepEqual(shown(), { away: [true, true], out: [false, false] });
  ctx.setAway(false);
  assert.deepEqual(shown().out, [true, true]);
});

test('web: the line is on the page in both places, drawn as Claude is at that moment, its last words a button', () => {
  assert.match(html, /<span class="away hidden" id="signed-out" role="status"><span data-t>Claude is signed out: bots can't work\.<\/span> <button type="button" data-sign-in data-t>Sign in<\/button><\/span>\s*(?:<!--[\s\S]*?-->\s*)?<div class="search">/, 'beside the logo, in the place of "Can\'t reach botdot"');
  assert.ok(html.indexOf('id="away"') < html.indexOf('id="signed-out"') && html.indexOf('id="signed-out"') < html.indexOf('class="search"'), 'in the list\'s head');
  const { ctx } = page();
  assert.equal(ctx.SIGNED_OUT, LINE);
  assert.equal(ctx.signedOutHTML(), 'Claude is signed out: bots can&#39;t work. <button type="button" data-sign-in>Sign in</button>');
  const composer = cut('function composerHTML(placeholder', '// Files attached in a composer');
  assert.match(composer, /<div class="claude-line\$\{\(signedOut\.on \|\| signedOut\.backAt \|\| signedOut\.held\.length\) && !away\.shown \? '' : ' hidden'\}" role="status">\$\{signedOutHTML\(\)\}<\/div>/);
  assert.ok(composer.indexOf('away-line') < composer.indexOf('claude-line') && composer.indexOf('claude-line') < composer.indexOf('composer-box'), 'above the box');
});

test('web: "Sign in" opens Setup, wherever the line stands', () => {
  assert.match(app, /document\.addEventListener\('click', \(e\) => \{ if \(e\.target\.closest\('\[data-sign-in\]'\)\) setView\('setup'\); \}\);/);
  assert.match(app, /const routeViews = \(\) => \[[^\]]*'settings', 'setup', 'connectors'\];/, 'Setup is a view of the page');
});

test('web: the feed says it: `hello.claude` at the start and the `claude` event on every change', () => {
  const listeners = {};
  const got = [];
  const ctx = vm.createContext({ ...words,
    ...feedStandIns(), JSON, window: { EventSource: true }, state: {}, setTimeout: () => 0, clearTimeout() {}, setSignedOut: (c) => got.push(c),
    EventSource: class { addEventListener(type, fn) { (listeners[type] ||= []).push(fn); } },
  });
  vm.runInContext(`${cut('function followFeed()', '// ---------- boot ----------')}\nfollowFeed();`, ctx);
  const emit = (type, data) => listeners[type].forEach((fn) => fn({ data: typeof data === 'string' ? data : JSON.stringify(data) }));
  emit('hello', { version: '1', claude: { loggedIn: false }, approvals: { jobs: [], tiles: [], memory: 0 } });
  assert.equal(ctx.state.approvals.memory, 0, 'hello still brings what waits for the owner');
  emit('claude', { loggedIn: true });
  emit('claude', 'not json');
  emit('hello', { version: '1' }); // a server that does not say it
  assert.deepEqual(JSON.parse(JSON.stringify(got)), [{ loggedIn: false }, { loggedIn: true }, null]);
});

test('web: the look: the warning colour in both places; above the box only where the list is hidden; nothing is cut', () => {
  assert.match(css, /\.claude-line \{ font-size: var\(--fs-12\); color: var\(--warn-text\); padding: 0 0 var\(--sp-8\) var\(--sp-8\); \}/, 'as the line it stands in for');
  assert.match(css, /\.away-line, \.send-note \{ font-size: var\(--fs-12\); color: var\(--warn-text\); padding: 0 0 var\(--sp-8\) var\(--sp-8\); \}/);
  assert.match(css, /@media \(min-width: 480px\) \{ \.claude-line \{ display: none; \} \}/);
  assert.match(css, /\.claude-line:has\(~ \.send-note:not\(\.hidden\)\) \{ display: none; \}/, 'a send that failed says more: its line stands alone');
  // Under the logo and the top bar's tools, the list's whole width: never squeezed between them, one letter a line.
  assert.match(css, /\.away \{[^}]*color: var\(--warn-text\);[^}]*min-width: 0;[^}]*overflow-wrap: break-word;/);
  assert.doesNotMatch(css, /\.away \{[^}]*overflow-wrap: anywhere/, 'a word is never broken where a line has room');
  assert.match(css, /\.side-head \{ display: flex; align-items: center;/);
  assert.match(css, /\.side-head \{ flex-wrap: wrap; \}\s*\.away \{ order: 1; flex: 1 0 100%;/, 'a row of its own under the logo (#635)');
  assert.match(css, /\.away button, \.claude-line button \{[^}]*color: inherit;[^}]*font-weight: 600;[^}]*text-decoration: underline;/, '"Sign in" reads as the line\'s last words');
});

test('web: over Claude\'s usage limit the same line says when the bots carry on, until then; a sign-out wins (#1090)', () => {
  const hidden = () => element({}, { classes: ['hidden'] });
  const el = { away: hidden(), awayLine: hidden(), out: hidden(), outLine: hidden() };
  const doc = element({ '#away': el.away, '.away-line': [el.awayLine], '#signed-out': el.out, '.claude-line': [el.outLine] });
  const timers = [];
  const ctx = vm.createContext({ ...words, ...finders(doc), esc, msgTime: (iso) => `at:${iso}`, console: { warn() {} }, setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout() {} });
  vm.runInContext(`${cut('const AWAY_AFTER_MS', 'function esc(s)')}
    Object.assign(this, { setSignedOut, signedOut });`, ctx);
  const shows = (x) => !x.classList.contains('hidden');
  const backAt = new Date(Date.now() + 3600e3).toISOString();
  ctx.setSignedOut({ loggedIn: true, backAt });
  assert.deepEqual([shows(el.out), shows(el.outLine)], [true, true]);
  assert.equal(el.out.innerHTML, esc(`Claude's usage limit is reached: bots carry on at at:${backAt}.`) + ' <button type="button" data-change-provider>Change provider</button>');
  assert.doesNotMatch(el.out.innerHTML, /Sign in/, 'nothing to sign in to');
  assert.ok(timers.at(-1).ms > 3600e3, 'it goes by itself a minute after that time');
  ctx.setSignedOut({ loggedIn: false, backAt });
  assert.match(el.out.innerHTML, /signed out.*Sign in/, 'a sign-out wins');
  ctx.setSignedOut({ loggedIn: true });
  assert.deepEqual([shows(el.out), shows(el.outLine)], [false, false], 'the reset: no line');
  ctx.setSignedOut({ loggedIn: true, backAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal(shows(el.out), false, 'a time gone by is no line');
  timers.at(-1)?.f();
});

// #1668: the account default is a provider that reached its limit: `backAtName` names it, and the line is not Claude's.
test('web: the limit of a provider that is the account default is named, not called Claude\'s; without a name it is Claude\'s', () => {
  const { ctx, shown } = page();
  const at = new Date(Date.now() + 3600_000).toISOString();
  ctx.setSignedOut({ loggedIn: true, backAt: at, backAtName: 'DeepSeek' });
  assert.deepEqual(shown().out, [true, true]);
  assert.equal(ctx.signedOutHTML(), `DeepSeek&#39;s usage limit is reached: its bots carry on at ${at.slice(11, 16)}. <button type="button" data-change-provider>Change provider</button>`);
  assert.doesNotMatch(ctx.signedOutHTML(), /Claude/);
  ctx.setSignedOut({ loggedIn: true, backAt: at });
  assert.match(ctx.signedOutHTML(), /^Claude&#39;s usage limit is reached: bots carry on at /, 'an older server names nobody: Claude\'s');
  ctx.setSignedOut({ loggedIn: true, backAt: at, backAtName: 'DeepSeek', held: [{ connection: 'claude', name: 'Claude', backAt: at }] });
  const lines = ctx.signedOutHTML().split('<br>');
  assert.deepEqual(lines.map((l) => l.split('&#39;')[0]), ['DeepSeek', 'Claude'], 'the default\'s line and Claude\'s held one are two lines');
  ctx.setSignedOut({ loggedIn: true, backAtName: 'DeepSeek' });
  assert.deepEqual(shown().out, [false, false], 'a name without a limit is no line');
});

// #1668: a connection other than the account default's that botdot holds is a line of its own (`held` of `claude`).
test('web: a connection hold draws the server’s explanation as text', () => {
  const { ctx } = page();
  ctx.setSignedOut({ loggedIn: true, held: [{ name: 'Team models', disconnected: true, problem: 'Choose a model for <Team>.' }] });
  assert.equal(ctx.signedOutHTML(), 'Choose a model for &lt;Team&gt;.');
  ctx.setSignedOut({ loggedIn: true, held: [{ name: 'OpenAI', disconnected: true }] });
  assert.equal(ctx.signedOutHTML(), 'Connect an OpenAI project key or choose another model.');
});

test('web: a provider\'s usage limit is a line of its own beside the account default\'s, and goes with its reset', () => {
  const { ctx, shown } = page();
  const at = new Date(Date.now() + 3600_000).toISOString();
  ctx.setSignedOut({ loggedIn: true, held: [{ connection: 'custom', name: 'DeepSeek', backAt: at }] });
  assert.deepEqual(shown().out, [true, true], 'the account default is signed in, a provider is limited: the line stands');
  assert.equal(ctx.signedOutHTML(), `DeepSeek&#39;s usage limit is reached: its bots carry on at ${at.slice(11, 16)}. <button type="button" data-change-provider>Change provider</button>`);
  // Beside the default's own limit, and Claude's sign-out while the default is a provider.
  ctx.setSignedOut({ loggedIn: true, backAt: at, held: [{ connection: 'claude', name: 'Claude', signedOut: true }, { connection: 'custom', name: 'DeepSeek', backAt: at }] });
  const lines = ctx.signedOutHTML().split('<br>');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^Claude&#39;s usage limit is reached: bots carry on at /);
  assert.match(lines[1], /^Claude is signed out: bots that use it can&#39;t work\. <button type="button" data-sign-in>Sign in<\/button>$/);
  assert.match(lines[2], /^DeepSeek&#39;s usage limit is reached/);
  // A limit that has passed, or a line that says nothing of a connection, shows nothing.
  ctx.setSignedOut({ loggedIn: true, held: [{ connection: 'custom', name: 'DeepSeek', backAt: new Date(Date.now() - 1000).toISOString() }, { connection: 'x' }, null] });
  assert.deepEqual(shown().out, [false, false]);
  // An older server says no `held`: the line is the default's alone.
  ctx.setSignedOut({ loggedIn: true });
  assert.deepEqual(shown().out, [false, false]);
});
