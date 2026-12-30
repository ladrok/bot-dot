// The way to the admin page from the web page (ADR 028): beside Settings, an "Admin" icon that opens /admin, shown
// only when the front door says the session is the admin's. Every other session, and a botdot server without a front
// door, shows nothing. The page's own code, cut out of public/app.js and run against stand-ins.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { cut, read, element, answer, words } = require('./web-page');

function page({ features = ['accounts'], fetch = answer(200, { admin: true }) } = {}) {
  const calls = [];
  const link = element({}, { classes: ['hidden'] });
  const setup = element();
  const ctx = vm.createContext({ ...words,
    state: { features },
    $: (sel) => (sel === '#admin-link' ? link : sel === '#setup-admin' ? setup : null),
    fetch: async (url, opts) => { calls.push([url, opts]); return fetch(url, opts); },
  });
  vm.runInContext(`${cut('function setupAdminLinks()', 'function drawSetup()')}
    ${cut('// ---------- the way to the admin page ----------', '// ---------- backups ----------')}
    Object.assign(this, { showAdminLink, lookAgainAtAdminLink });`, ctx);
  return { ctx, calls, link, setup };
}

test('Setup offers optional services only in the first admin session, even if the session arrives late', async () => {
  for (const session of [{ admin: true }, { admin: false, adminSetup: true }, { admin: true, adminSetup: 'yes' }]) {
    const { ctx, setup } = page({ fetch: answer(200, session) });
    await ctx.showAdminLink();
    assert.ok(!setup.innerHTML);
  }
  const { ctx, setup, calls } = page({ fetch: answer(200, { admin: true, adminSetup: true }) });
  await ctx.showAdminLink();
  assert.match(setup.innerHTML, /<details[^>]*><summary>Optional admin settings<\/summary>/);
  assert.doesNotMatch(setup.innerHTML, /<details[^>]* open|<input/);
  for (const section of ['composio', 'boat', 'group-router', 'feedback']) {
    assert.ok(setup.innerHTML.includes(`href="/admin#${section}"`), section);
    assert.ok(require('../lib/front-door/pages').admin().includes(`<section id="${section}">`), section);
  }
  assert.deepEqual(calls.map(([url]) => url), ['/front-door/session'], 'no external requests or changes');
});

test("web: the admin's session gets the Admin icon, asked of the front door", async () => {
  const { ctx, calls, link } = page();
  await ctx.showAdminLink();
  assert.equal(link.classList.contains('hidden'), false);
  assert.deepEqual(calls.map(([url]) => url), ['/front-door/session'], "the front door's own route, not botdot's /api");
});

test('web: any other session, an odd answer or no front door shows no Admin icon', async () => {
  for (const fetch of [answer(200, { admin: false }), answer(200, {}), answer(200, { admin: 'yes' }), answer(401, { error: 'Sign in first.' }), answer(404), async () => { throw new TypeError('Failed to fetch'); }]) {
    const { ctx, link } = page({ fetch });
    await ctx.showAdminLink();
    assert.equal(link.classList.contains('hidden'), true);
  }
  const none = page({ features: [] });
  await none.ctx.showAdminLink();
  assert.equal(none.link.classList.contains('hidden'), true);
  assert.deepEqual(none.calls, [], 'a botdot server without a front door is not asked');
});

test('web: the Admin icon has a dot, and a name that says why, only while the machine is behind (#2668)', async () => {
  let session = { admin: true, updateAvailable: true };
  const { ctx, link, calls } = page({ fetch: async () => (await answer(200, session)()) });
  await ctx.showAdminLink();
  assert.equal(link.classList.contains('has-update'), true);
  assert.deepEqual([link.title, link['aria-label']], ['Admin: update available', 'Admin: update available']);
  session = { admin: true, updateAvailable: false };
  await ctx.lookAgainAtAdminLink();
  assert.equal(link.classList.contains('has-update'), false, 'gone when the page is looked at again after the update');
  assert.deepEqual([link.title, link['aria-label']], ['Admin', 'Admin']);
  session = { admin: false, updateAvailable: true };
  await ctx.lookAgainAtAdminLink();
  assert.equal(link.classList.contains('has-update'), false);
  assert.equal(link.classList.contains('hidden'), true);
  const asked = calls.length;
  await ctx.lookAgainAtAdminLink();
  assert.equal(calls.length, asked, "only the admin's page asks again");
  const old = page(); // an older front door says nothing of it
  await old.ctx.showAdminLink();
  assert.equal(old.link.classList.contains('has-update'), false);
  assert.match(read('style.css'), /\.more-btn\.has-update::after \{[^}]*background: var\(--mention\)/);
});

test('web: a front door that does not answer leaves the icon as it was', async () => {
  let up = true;
  const { ctx, link } = page({ fetch: async () => { if (!up) throw new TypeError('Failed to fetch'); return answer(200, { admin: true, updateAvailable: true })(); } });
  await ctx.showAdminLink();
  up = false;
  await ctx.lookAgainAtAdminLink();
  assert.equal(link.classList.contains('hidden'), false);
  assert.equal(link.classList.contains('has-update'), true);
});

test('web: the Admin icon sits beside Settings in the top bar, opens /admin in the same tab, and is asked for at the start', () => {
  const html = read('index.html');
  const tools = html.slice(html.indexOf('<nav class="side-tools">'), html.indexOf('</nav>', html.indexOf('<nav class="side-tools">')));
  assert.match(tools, /id="more-btn"/);
  const a = tools.match(/<a [^>]*id="admin-link"[^>]*>/);
  assert.ok(a, 'the icon is in the top bar\'s tools (#635)');
  assert.match(a[0], /href="\/admin"/);
  assert.match(a[0], /class="more-btn hidden"/, 'the gear\'s look, hidden until the front door says so');
  assert.match(a[0], /title="Admin"/);
  assert.match(a[0], /aria-label="Admin"/);
  assert.doesNotMatch(a[0], /target=/);
  assert.match(cut('(async () => {', 'setupNow'), /showAdminLink\(\)/);
});
