// Optional browser check of the live feed's `reset` (#1871): node test/browser/project-feed-reset.cjs
// A page that was away too long (or across a restart of botdot) gets `event: reset` and reloads everything: the
// project shown is read again, so a to-do a bot added meanwhile is drawn without a page reload. Scratch data only.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, writeData, waitFor } = require('../helpers');

(async () => {
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const lead = await makeBot(srv, { name: 'Demo', color: '#1d9e75' });
    assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'fernhill.app' } })).status, 201);
    const c = { ...(await srv.api('/company')).data.company, board: undefined }; // every piece on the board (#780)
    const base = { ...c, phase: 'running', startedAt: new Date(Date.now() - 3_600_000).toISOString(), teams: [{ id: 't1', name: 'Sales', color: '#34c759', bots: [lead.id], lead: lead.id }] };
    const todo = (id, text) => ({ id, text, done: false, at: new Date().toISOString() });
    const file = path.join(srv.data, 'company.json');
    writeData(file, { ...base, todos: [todo('d1', 'Review notes')] });

    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const lists = [];
    page.on('request', (r) => { if (/\/api\/company\/list/.test(r.url())) lists.push(r.url()); });
    await page.goto(`${srv.base}/#company`);
    await page.locator('.cf-todo', { hasText: 'Review notes' }).waitFor({ timeout: 20000 });
    await page.evaluate(() => { window.__same = true; });

    // A bot added a to-do while the page was away: no `project` event reached it.
    writeData(file, { ...base, todos: [todo('d1', 'Review notes'), todo('d2', 'Added while away')] });
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(await page.locator('.cf-todo', { hasText: 'Added while away' }).count(), 0, 'nothing told the page yet');
    const before = lists.length;
    await page.evaluate(() => { state.mentionProjectsAt = Date.now(); state.feed.dispatchEvent(new Event('reset')); });
    await page.locator('.cf-todo', { hasText: 'Added while away' }).waitFor({ timeout: 10000 });
    assert.ok(lists.length > before, 'the projects were read again');
    assert.equal(await page.evaluate(() => window.__same), true, 'the page was not reloaded');
    // The project stays the one shown, and the mentions follow the projects the page now holds: no second read (#1876).
    assert.equal(await page.locator('.cf-top h1', { hasText: 'Fernhill' }).count(), 1);
    await waitFor(async () => (await page.evaluate(() => mentionables().projects.map((p) => p.name))).includes('Fernhill'), { what: 'the mentions naming the project' });
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(lists.length, before + 1, 'one read of the projects, not one more for the mentions');
    assert.deepEqual(errors, []);
    console.log('project-feed-reset: ok');
  } finally {
    await browser?.close();
    await srv.stop?.();
  }
})().catch((e) => { console.error(e); process.exit(1); });
