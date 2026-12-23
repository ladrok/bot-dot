// Optional browser check of the project page's redraws (#1876): node test/browser/board-focus.cjs
// The page is built again whenever something it shows changes, and it keeps the focus through it: a tile, a button in a
// tile, or the title when the element is gone. What did not change is not built again: an overview poll that finds the
// same work (only its `at` is new), another project's bot ticking, one /company/files fetcher, no /company/list read for
// a project's change, and an error that stays is an alert once. Scratch data only.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, writeData, waitFor } = require('../helpers');

(async () => {
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    for (const e of (await srv.api('/whats-new')).data.entries) await srv.api('/whats-new/seen', { method: 'POST', body: { id: e.id } });
    const mine = await makeBot(srv, { name: 'Demo Scheduler', color: '#1d9e75' });
    const other = await makeBot(srv, { name: 'Elsewhere', color: '#e0a03c' });
    writeData(path.join(srv.data, 'company.json'), {
      id: 'p1', name: 'Botdot', start: 'botdot.app', kind: 'site', phase: 'running', startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      teams: [{ id: 't1', name: 'Growth', color: '#34c759', bots: [mine.id], lead: mine.id }],
      objectives: [{ id: 'o1', name: 'Reach 100 active users', target: 100, current: 7 }],
      todos: [{ id: 'd1', text: 'Share the landing page link' }],
      layout: { 'goal:o1': [0, 0, 600, 200] },
    });
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const page = await (await browser.newContext({ viewport: { width: 1800, height: 1100 } })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const seen = { overview: 0, files: 0, list: 0 };
    let at = 0;
    let failing = false;
    await page.route('**/api/company/overview?*', (r) => {
      seen.overview++;
      if (failing) return r.fulfill({ status: 503, json: { error: 'Offline fixture' } });
      return r.fulfill({ json: { projectId: 'p1', at: new Date(Date.now() + (at++) * 1000).toISOString(), work: [{ id: 'w', botId: mine.id, name: 'Demo Scheduler', state: 'working', text: 'Drafting', at: '2026-11-13T12:00:00Z' }], blockers: [], replies: [] } });
    });
    await page.route('**/api/company/files?*', (r) => { seen.files++; return r.continue(); });
    await page.route('**/api/company/list', (r) => { seen.list++; return r.continue(); });
    await page.goto(`${srv.base}/#company`);
    await page.locator('.bc-tile[data-tile="goal:o1"]').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => Dock.docked(), null, { timeout: 20000 });
    await page.locator('[data-cf-ov="work"]').getByText('Drafting').waitFor({ timeout: 10000 });
    await page.waitForTimeout(1000);

    const active = () => page.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName.toLowerCase()}|${a.dataset.tile || ''}|${a.closest('.bc-tile')?.dataset.tile || ''}|${a.getAttribute('data-cf-filter') || ''}` : ''; });
    const redraw = () => page.evaluate(() => Company.redraw());

    // The focus: a tile, a control inside one, and where it goes when its element is gone.
    await page.locator('.bc-tile[data-tile="goal:o1"]').focus();
    await redraw();
    assert.equal(await active(), 'div|goal:o1|goal:o1|', 'a focused tile keeps the focus');
    await page.locator('[data-cf-filter="bots"]').focus();
    await redraw();
    assert.match(await active(), /^button\|\|todo\|bots$/, 'a focused control keeps the focus (the third of the To-do\'s tabs)');
    await page.locator('[data-cf-filter="you"]').focus();
    await page.evaluate(() => document.activeElement.setAttribute('data-cf-filter', 'gone')); // as if the control were not there any more
    await redraw();
    assert.equal(await active(), 'div|todo|todo|', 'its tile when the control is gone');
    await page.locator('[data-po-team]').focus();
    await page.evaluate(() => document.activeElement.setAttribute('data-po-team', 'gone'));
    await redraw();
    assert.match(await active(), /^h1\|\|\|/, 'the title when its tile is gone too');
    await page.evaluate(() => document.activeElement.blur());
    await redraw();
    assert.equal(await active(), 'body|||', 'nothing was focused: nothing is');

    // An overview poll that finds the same work with a new `at` draws nothing: the same nodes, the same focus.
    await page.locator('.bc-tile[data-tile="goal:o1"]').focus();
    await page.evaluate(() => { window.__home = document.querySelector('.cf-home'); window.__canvas = document.querySelector('.bc-canvas'); window.__tile = document.querySelector('.bc-tile[data-tile="goal:o1"]'); });
    const kept = () => page.evaluate(() => ({ home: window.__home === document.querySelector('.cf-home'), canvas: window.__canvas === document.querySelector('.bc-canvas'), tile: window.__tile === document.querySelector('.bc-tile[data-tile="goal:o1"]'), focus: document.activeElement === window.__tile }));
    const before = seen.overview;
    for (let i = 0; i < 3; i++) await page.evaluate(() => ProjectOverview.refresh(state.company, true));
    await waitFor(async () => seen.overview >= before + 3, { what: 'the polls' });
    await page.waitForTimeout(300);
    assert.deepEqual(await kept(), { home: true, canvas: true, tile: true, focus: true }, 'an unchanged snapshot draws nothing');

    // Another project's bot ticking draws nothing; one of this project's does.
    await page.evaluate((id) => { const b = state.bots.find((x) => x.id === id); b.state = 'working'; b.running = true; b.liveLine = 'Reading'; Company.render(); }, other.id);
    assert.deepEqual(await kept(), { home: true, canvas: true, tile: true, focus: true }, 'a bot of no team of this project');
    await page.evaluate((id) => { const b = state.bots.find((x) => x.id === id); b.state = 'working'; b.running = true; Company.render(); }, mine.id);
    assert.equal((await kept()).home, false, 'a bot of this project does draw it');
    assert.equal(await active(), 'div|goal:o1|goal:o1|', 'and the focus is where it was');

    // One reader of /company/files while the board is up, and no read of the projects for a project's change.
    assert.equal(seen.files, 1 + 3, 'one /company/files request, and one for each of the three polls asked for above');
    const lists = seen.list;
    for (let i = 0; i < 10; i++) await srv.api('/company/layout?project=p1', { method: 'PUT', body: { layout: { 'goal:o1': [0, i * 8, 600, 200] } } });
    await page.waitForTimeout(1500);
    assert.equal(seen.list, lists, 'ten changes of the project read no /company/list');
    assert.equal(seen.files, 1 + 3, 'and no other /company/files request');

    // An error is an alert when it appears, and a plain line while it stays.
    failing = true;
    await page.evaluate(() => ProjectOverview.refresh(state.company, true));
    await page.locator('[data-cf-ov="work"] .po-error[role="alert"]').waitFor({ timeout: 10000 });
    await redraw();
    assert.equal(await page.locator('[data-cf-ov="work"] .po-error').count(), 1);
    assert.equal(await page.locator('.po-error[role="alert"]').count(), 0, 'the same error drawn again is not announced again');

    assert.deepEqual(errors, []);
    console.log('board-focus: ok');
  } finally {
    if (browser) await browser.close();
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
