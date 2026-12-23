// Optional browser check of a card's age: node test/browser/project-card-age.cjs [shots dir]
// A card says under its body when its value was read ("Updated 3h ago"); one whose last refresh failed over the body it
// keeps says "Couldn't refresh · from 2d ago" in the warn tone with why in its title, and has no red error line; the age
// moves on at the tick without the row being drawn again; and on an arranged board a list card shows whole items with
// its age line still inside the tile. Scratch data only.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, writeData } = require('../helpers');

(async () => {
  const shots = process.argv[2] || null;
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const lead = await makeBot(srv, { name: 'Demo', color: '#1d9e75' });
    assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'botdot.app' } })).status, 201);
    const c = (await srv.api('/company')).data.company;
    writeData(path.join(srv.data, 'company.json'), { ...c, name: 'Quotz', phase: 'running', startedAt: new Date(Date.now() - 3_600_000).toISOString(), teams: [{ id: 't1', name: 'Dev', color: '#34c759', bots: [lead.id], lead: lead.id }] });
    const ago = (ms) => new Date(Date.now() - ms).toISOString();
    const H = 3_600_000;
    const list = Array.from({ length: 15 }, (_, i) => ({ ref: `#${300 - i}`, text: `Issue number ${i + 1}`, tag: 'bug', level: 'info' }));
    writeData(path.join(srv.data, 'project-cards.json'), { [c.id]: [
      { id: 'k1', ask: 'Open issues', title: 'Open issues', state: 'ready', at: ago(5 * H), readAt: ago(3 * H), triedAt: ago(3 * H), answers: [], apps: [], body: { show: 'list', value: '55', sub: '+2 today', list } },
      { id: 'k2', ask: 'Sales', title: 'Sales', state: 'failed', error: 'Took too long; trying again soon', at: ago(60 * H), readAt: ago(50 * H), triedAt: ago(H), answers: [], apps: [], body: { show: 'number', value: '$12' } },
      { id: 'k3', ask: 'Calls', title: 'Calls', state: 'failed', error: 'nothing to show', at: ago(H), triedAt: ago(H), answers: [], apps: [] },
    ] });

    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.base}/#company`);
    await page.locator('[data-pc-card="k1"]').waitFor({ timeout: 20000 });

    assert.equal(await page.locator('[data-pc-card="k1"] .pc-age').innerText(), 'Updated 3h ago');
    assert.equal(await page.locator('[data-pc-card="k2"] .pc-age').innerText(), "Couldn't refresh · from 2d ago");
    assert.equal(await page.locator('[data-pc-card="k2"] .pc-age').getAttribute('title'), 'Took too long; trying again soon');
    assert.equal(await page.locator('[data-pc-card="k2"] .pc-failed').count(), 0, 'no red error over a body kept');
    assert.equal(await page.locator('[data-pc-card="k3"] .pc-age').count(), 0, 'a card with nothing to show has no age');
    assert.equal(await page.locator('[data-pc-card="k3"] .pc-failed').innerText(), 'nothing to show');
    // The warn tone is not the faint one, and the line is not cut off inside its card.
    const colors = await page.evaluate(() => ['k1', 'k2'].map((id) => getComputedStyle(document.querySelector(`[data-pc-card="${id}"] .pc-age`)).color));
    assert.notEqual(colors[0], colors[1], 'a stale card is in the warn tone');
    await page.waitForFunction(() => { // the board may still be settling
      const card = document.querySelector('[data-pc-card="k2"]'), a = card.querySelector('.pc-age').getBoundingClientRect();
      return a.bottom <= card.getBoundingClientRect().bottom + 0.5 && a.height > 0;
    }, null, { timeout: 5000 });

    // The age moves on at the tick, in place: the same element, not a new row.
    await page.evaluate(() => { window.__age = document.querySelector('[data-pc-card="k1"] .pc-age'); window.__age.dataset.pcAt = new Date(Date.now() - 5 * 3600000).toISOString(); window.ProjectCards.tick(); });
    assert.equal(await page.evaluate(() => window.__age.textContent), 'Updated 5h ago');
    assert.ok(await page.evaluate(() => window.__age.isConnected), 'the line is the one that was drawn');

    // An arranged board: the card shows whole items, and its age line is inside the tile.
    const r = await srv.api('/company/layout', { method: 'PUT', body: { layout: { 'card:k1': [0, 0, 1000, 300] } } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    await page.reload();
    await page.locator('.bc-tile[data-tile="card:k1"] [data-pc-card="k1"]').waitFor({ timeout: 20000 });
    const fits = await page.locator('[data-pc-card="k1"]').evaluate((card) => {
      const bottom = card.getBoundingClientRect().bottom;
      const items = [...card.querySelectorAll('.pc-list li')].filter((x) => x.offsetParent);
      const age = card.querySelector('.pc-age').getBoundingClientRect();
      return { n: items.length, itemsInside: items.every((x) => x.getBoundingClientRect().bottom <= bottom + 0.5), ageInside: age.bottom <= bottom + 0.5 && age.height > 0 };
    });
    assert.ok(fits.n >= 1 && fits.n < 15, `a card of that height shows some of its items: ${fits.n}`);
    assert.ok(fits.itemsInside && fits.ageInside, JSON.stringify(fits));
    if (shots) await page.screenshot({ path: path.join(shots, 'card-age.png') });

    assert.deepEqual(errors, []);
    console.log('project-card-age: ok');
  } finally {
    if (browser) await browser.close();
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
