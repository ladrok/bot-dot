// The admin page in Chromium with local answers to its public requests (#2317).
// NODE_PATH=<directory containing playwright> SHOTS=<optional folder> node test/browser/admin-account-menu.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const pages = require('../../lib/front-door/pages');

const HOUR = 3600_000;
const now = Date.now();
const iso = (ago) => new Date(now - ago).toISOString();
const ACCOUNTS = [
  { name: 'ann', admin: true, state: 'running', created: iso(11 * 24 * HOUR), lastSeen: iso(2 * HOUR), share: { cpu: 2, ram: 5, disk: 40 }, ownShare: false,
    use: { cpu: 1.1, ram: 2.5e9, diskUsed: 16e9, diskSize: 40e9, computers: 1 }, update: { when: 'night', autoUpdate: true } },
  { name: 'bob', state: 'running', created: iso(3 * 24 * HOUR), lastSeen: iso(5 * 60_000), share: { cpu: 1, ram: 3, disk: 20 }, ownShare: true,
    use: { cpu: 0.2, ram: 1e9, diskUsed: 20e9, diskSize: 20e9, computers: 0, full: true }, update: { when: 'night', autoUpdate: true } },
  { name: 'cat', state: 'suspended', created: iso(HOUR), share: { cpu: 2, ram: 5, disk: 30 }, ownShare: false, use: null },
];
const ANSWERS = {
  '/admin/accounts': { accounts: ACCOUNTS }, '/admin/links': { links: [] }, '/admin/share': { share: { cpu: 2, ram: 5, disk: 30 }, machine: { cpus: 8, load: 1.6, ramUsed: 10e9, ramTotal: 32e9, diskUsed: 120e9, diskTotal: 500e9 } },
  '/admin/update': { version: 'abc1234', days: 7 }, '/admin/feedback': { reports: [] }, '/admin/rooms': { on: false },
  '/admin/group-router': { router: 'haiku', keySet: false }, '/admin/replays': { replaysPerHour: 0 },
  '/admin/boat': { keySet: false }, '/admin/composio': { keySet: true }, '/admin/offsite': { setup: { can: true } },
  '/admin/capacity': { max: null, room: 4 }, '/admin/blocks': { blocks: [], limit: 3 },
};
const origin = 'https://admin.test';
async function check(browser, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: 'dark' });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const requests = [];
  const answers = structuredClone(ANSWERS);
  await page.clock.install();
  await page.route(origin + '/**', route => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    if (p === '/admin') return route.fulfill({ contentType: 'text/html', body: pages.admin() });
    if (p === '/front-door/admin.js') return route.fulfill({ contentType: 'text/javascript', body: pages.ADMIN_SCRIPT });
    if (p === '/front-door/theme.js') return route.fulfill({ path: path.join(__dirname, '../../public/theme.js') });
    if (p.startsWith('/front-door/fonts/')) return route.fulfill({ contentType: 'font/ttf', body: fs.readFileSync(path.join(__dirname, '../../public/fonts', path.basename(p))) });
    requests.push(req.method() + ' ' + p + url.search);
    if (req.method() === 'POST') {
      if (p === '/admin/share') answers[p].share = req.postDataJSON();
      else if (p === '/admin/capacity') answers[p].max = req.postDataJSON().max;
      else if (p === '/admin/blocks/limit') {
        answers['/admin/blocks'].limit = req.postDataJSON().limit;
        return route.fulfill({ json: answers['/admin/blocks'] });
      } else if (p === '/admin/links' || p.endsWith('/sign-in-link')) {
        return route.fulfill({ json: { url: origin + '/sign-up/example', link: { expires: iso(-24 * HOUR), id: 'example' } } });
      } else throw Error('Unexpected change ' + p);
    }
    return route.fulfill({ json: answers[p] || {} });
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const visit = async id => {
    await page.goto(origin + '/admin#' + id);
    await page.locator('#' + id + ' > h2').waitFor();
    assert.equal(await page.locator('main section:visible').count(), 1);
  };
  const capture = async label => {
    await page.evaluate(() => document.fonts.ready);
    assert.deepEqual(errors, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, label + '-' + width + '.png') });
  };
  await visit('accounts');
  const row = page.getByRole('row', { name: 'bob', exact: true });
  await row.waitFor();
  await capture('accounts-dark');
  await page.evaluate(() => localStorage.setItem('botdot.theme', 'light'));
  await page.reload();
  await row.waitFor();
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(await background(), 'rgb(205, 205, 207)', 'Light on a dark device');
  const other = await page.context().newPage();
  await other.route(origin + '/**', route => route.fulfill({ contentType: 'text/html', body: '<title>App</title>' }));
  await other.goto(origin);
  await other.evaluate(() => localStorage.setItem('botdot.theme', 'dark'));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(0, 0, 0)');
  await other.evaluate(() => localStorage.removeItem('botdot.theme'));
  await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(205, 205, 207)');
  await other.close();
  await page.getByLabel('Needs attention').check();
  assert.equal(await page.locator('#account-rows tr').count(), 1);
  await page.getByLabel('Needs attention').uncheck();
  await row.press('Enter');
  await button('Change share').waitFor();
  assert.ok(await row.evaluate(el => document.activeElement === el));
  await capture('accounts-light');
  if (width === 390) {
    assert.ok(await page.locator('.rail').evaluate(el => el.offsetHeight < 90));
    assert.ok(await page.locator('#accounts .scroll').evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.ok(await row.getByText('1 GB / 3 GB').isVisible());
    await button('Delete').click();
    await button('Delete bob').waitFor();
    await capture('confirm-delete');
    await row.click();
    await button('Admin menu').click();
    await capture('sections');
    await page.getByRole('link', { name: 'Replays', exact: true }).click();
    await page.locator('#replays h2').waitFor();
    assert.equal(await page.locator('main section:visible').count(), 1);
    await capture('replays');
    for (const id of ['machine', 'sign-up-links', 'update-section', 'offsite-section', 'rooms', 'group-router', 'composio', 'boat']) {
      await visit(id);
      await capture(id);
    }
    await visit('machine');
    await page.getByLabel('CPUs', { exact: true }).fill('3');
    await capture('machine-draft');
    const longName = 'w'.repeat(24);
    answers['/admin/accounts'].accounts[2].name = longName;
    await page.setViewportSize({ width: 320, height: 800 });
    await visit('accounts');
    await page.reload();
    await page.getByRole('row', { name: longName }).click();
    await button('Change share').click();
    await page.locator('#accounts').getByLabel('CPUs', { exact: true }).waitFor();
    assert.ok(await page.locator('#accounts .scroll').evaluate(el => el.scrollWidth <= el.clientWidth), 'long name in the share form');
    await capture('narrow-share');
    await context.close();
    return;
  }
  await page.getByRole('link', { name: 'View audit log' }).click();
  await page.waitForFunction(() => document.getElementById('audit-account').value === 'bob');
  assert.ok(requests.includes('GET /admin/audit?account=bob'));
  await visit('machine');
  await page.getByText(/2 existing accounts/).waitFor();
  const cpu = page.getByLabel('CPUs', { exact: true });
  await cpu.fill('3');
  await cpu.blur();
  const refresh = async () => {
    const response = page.waitForResponse(r => r.url().endsWith('/admin/share'));
    await page.clock.fastForward(61000);
    await (await response).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  };
  await refresh();
  assert.equal(await cpu.inputValue(), '3');
  await capture('machine-draft');
  await visit('replays');
  await visit('machine');
  assert.equal(await cpu.inputValue(), '3');
  await button('Discard').click();
  assert.equal(await cpu.inputValue(), '2');
  await cpu.fill('4');
  await page.route('**/admin/share', route => route.fulfill({ status: 400, json: { error: 'Check the share.' } }), { times: 1 });
  await button('Save the default share').click();
  await page.getByText('Check the share.').waitFor();
  assert.equal(await cpu.inputValue(), '4');
  await button('Save the default share').click();
  await page.locator('#default-share output').filter({ hasText: 'Saved' }).waitFor();
  await refresh();
  assert.equal(await cpu.inputValue(), '4');
  // A refresh that started before Save cannot roll back what the server just accepted.
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  const old = structuredClone(answers['/admin/share']);
  await page.route('**/admin/share', async route => {
    await delayed;
    await route.fulfill({ json: old });
  }, { times: 1 });
  const pending = page.waitForRequest('**/admin/share');
  await page.clock.fastForward(61000);
  await pending;
  await cpu.fill('5');
  await button('Save the default share').click();
  await page.locator('#default-share output').filter({ hasText: 'Saved' }).waitFor();
  const late = page.waitForResponse('**/admin/share');
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  assert.equal(await cpu.inputValue(), '5');
  await visit('sign-up-links');
  await page.getByLabel('Maximum accounts').fill('0');
  await page.getByLabel('New accounts a day per address').fill('7');
  await page.getByLabel('Note', { exact: true }).focus();
  await refresh();
  assert.equal(await page.getByLabel('Maximum accounts').inputValue(), '0');
  assert.equal(await page.getByLabel('New accounts a day per address').inputValue(), '7');
  await page.route('**/admin/blocks/limit', route => route.fulfill({ status: 400, json: { error: 'Check the limit.' } }), { times: 1 });
  await button('Save').click();
  await page.getByText('Check the limit.').waitFor();
  assert.equal(answers['/admin/capacity'].max, 0);
  await button('Save').click();
  await page.locator('#capacity output').filter({ hasText: 'Saved' }).waitFor();
  assert.equal(answers['/admin/blocks'].limit, 7);
  assert.equal(requests.filter(r => r === 'POST /admin/capacity').length, 1, 'successful part is not sent again');
  await page.route('**/admin/blocks', route => route.fulfill({ status: 400, json: { error: 'Check the address.' } }), { times: 1 });
  await page.getByLabel('Address or range').fill('bad');
  await button('Block').click();
  await page.locator('#block-form [role=alert]').filter({ hasText: 'Check the address.' }).waitFor();
  await button('Discard').click();
  assert.equal(await page.getByLabel('Address or range').inputValue(), '');
  await button('New sign-up link').click();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async value => { window.copied = value; },
    } });
  });
  await button('Copy link').click();
  await page.getByText('Copied', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copied), origin + '/sign-up/example');
  assert.match(await page.locator('#made label').innerText(), /once.*until/i);
  await visit('accounts');
  if (await row.getAttribute('aria-expanded') === 'false') await row.click();
  await button('New sign-in link').click();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw Error('Denied'); } } });
  });
  await button('Copy link').click();
  await page.getByText(/copy it manually/i).waitFor();
  assert.equal(await page.locator('#sign-in-link').evaluate(e => e.selectionEnd - e.selectionStart), (origin + '/sign-up/example').length);
  await capture('sign-in-fallback');
  await visit('boat');
  await page.locator('#boat').getByText('Not configured', { exact: true }).waitFor();
  await visit('composio');
  await page.locator('#composio').getByText('Connected', { exact: true }).waitFor();
  await page.getByLabel('Composio project key').fill('draft');
  await button('Discard').click();
  assert.equal(await page.getByLabel('Composio project key').inputValue(), '');
  await page.getByLabel('Composio project key').fill('draft');
  await page.getByLabel('Composio project key').clear();
  assert.equal(await button('Discard').count(), 0);
  await capture('composio-connected');
  answers['/admin/offsite'] = { offsite: { state: 'done' }, setup: { keep: 3 } };
  await visit('offsite-section');
  await page.reload();
  const keep = page.getByLabel('Backups kept');
  await keep.waitFor();
  await page.route('**/admin/offsite/keep', route => route.fulfill({ status: 400, json: { error: 'Could not change retention.' } }), { times: 1 });
  await keep.selectOption('5');
  await page.locator('#offsite-state [role=alert]').filter({ hasText: 'Could not change retention.' }).waitFor();
  assert.equal(await keep.inputValue(), '3');
  answers['/admin/accounts'].accounts[1].update.ready = { version: 'abc1234', deadline: iso(-24 * HOUR) };
  await visit('update-section');
  await button('Download update').click();
  await page.getByText(/may switch immediately.*bob/).waitFor();
  await button('Cancel').click();
  assert.ok(!requests.includes('POST /admin/update'));
  await capture('update');
  answers['/admin/update'].selfBuilt = true;
  await page.reload();
  await button('Install built version').click();
  await page.getByText(/all running accounts will restart/).waitFor();
  assert.ok(await page.locator('#update-days').isHidden());
  await button('Cancel').click();
  await context.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await check(browser, 390, 844);
    await check(browser, 1280, 800);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
