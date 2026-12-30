// Optional browser check of what is half-typed on a project's page (#2638): node test/browser/company-half-typed.cjs
// A second to-do, its day and Change on a second card open with their own words; another project's Add, Decide and card
// ask hold nothing of the first, nor its picked bot; back in the first, all of it is there again; and a redraw while
// typing keeps the words and the focus. Scratch data only.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, writeData } = require('../helpers');

(async () => {
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const seen = (await srv.api('/whats-new')).data.entries || []; // no What's new over the page
    if (seen.length) await srv.api('/whats-new/seen', { method: 'POST', body: { id: seen[0].id } });
    const ada = await makeBot(srv, { name: 'Ada', color: '#1d9e75' });
    const at = new Date().toISOString();
    const todo = (id, text, more = {}) => ({ id, text, done: false, at, by: 'you', ...more });
    const project = (id, name, todos) => ({ id, name, start: name, kind: 'idea', phase: 'running', startedAt: at, goal: 'Go', teams: [{ id: `t-${id}`, name: 'Crew', color: '#34c759', bots: [ada.id], lead: ada.id }], todos });
    writeData(path.join(srv.data, 'company.json'), { projects: [
      project('p1', 'Garden', [todo('e1', 'Buy seeds', { due: '2099-01-01' }), todo('e2', 'Mow the lawn', { due: '2099-02-02' })]),
      project('p2', 'Taxes', [todo('e3', 'File the return')]),
    ] });
    const card = (id, title) => ({ id, ask: title, title, state: 'ready', at, answers: [], apps: [], body: { show: 'number', value: '7' } });
    writeData(path.join(srv.data, 'project-cards.json'), { p1: [card('k1', 'Rain'), card('k2', 'Sun')] });
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.addInitScript(() => localStorage.setItem('botdot.projectChat', 'hidden'));
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.base}/#company`);
    const show = async (id, name) => { await page.locator(`#rail [data-space="${id}"]`).click(); await page.locator('.cf-top h1', { hasText: name }).waitFor(); };
    const value = (sel) => page.locator(sel).inputValue();
    await page.locator('#rail [data-space="p1"]').waitFor({ timeout: 20000 });
    await show('p1', 'Garden');

    // ---- two to-dos: the words, then the day ----
    await page.locator('[data-cf-edit-text="e1"]').click();
    await page.locator('#cf-edit input').fill('Buy see');
    await page.locator('[data-cf-edit-text="e2"]').click();
    assert.equal(await value('#cf-edit input'), 'Mow the lawn', 'the second to-do opens with its own words');
    await page.keyboard.press('Escape');
    await page.locator('[data-cf-chip="e1"]').click();
    assert.equal(await value('[data-cf-edit-due]'), '2099-01-01');
    await page.locator('[data-cf-chip="e2"]').evaluate((b) => b.click()); // under the first one's menu
    assert.equal(await value('[data-cf-edit-due]'), '2099-02-02', 'and its own day');
    await page.keyboard.press('Escape');

    // ---- two cards ----
    const change = async (id) => { await page.locator(`[data-pc-menu="${id}"]`).click(); await page.locator(`[data-pc-change="${id}"]`).click(); await page.locator(`#pc-ask[data-pc-for="${id}"] input`).waitFor(); };
    await change('k1');
    await page.locator('#pc-ask input').fill('Rain this week');
    await change('k2');
    assert.equal(await value('#pc-ask input'), 'Sun', 'Change on a second card opens with its own');
    await page.locator('#pc-ask input').fill('Sun this week');

    // ---- two projects ----
    await page.locator('#cf-decide input').fill('No plastic pots');
    await page.locator('[data-cf-who]').click();
    await page.locator(`[data-cf-pick="${ada.id}"]`).click();
    await page.locator('#cf-add input').fill('Water the roses');
    await srv.api('/company/todos?project=p1', { method: 'POST', body: { text: 'Added from elsewhere' } }); // the feed draws the page again
    await page.locator('.cf-todo', { hasText: 'Added from elsewhere' }).waitFor({ timeout: 15000 });
    assert.equal(await value('#cf-add input'), 'Water the roses', 'a redraw keeps the words');
    assert.equal(await page.evaluate(() => document.activeElement?.closest('#cf-add') !== null), true, 'and the focus');
    const go = await page.locator('[data-cf-add-go]').innerText();
    assert.match(go, /Ada/);
    await show('p2', 'Taxes');
    assert.equal(await value('#cf-add input'), '');
    assert.equal(await value('#cf-decide input'), '');
    assert.equal(await page.locator('#pc-ask').count(), 0);
    assert.doesNotMatch(await page.locator('[data-cf-add-go]').innerText(), /Ada/, 'nor the bot picked in Garden');
    await show('p1', 'Garden');
    assert.equal(await value('#cf-add input'), 'Water the roses', 'back in Garden');
    assert.equal(await value('#cf-decide input'), 'No plastic pots');
    assert.equal(await value('#pc-ask input'), 'Sun this week');
    assert.equal(await page.locator('[data-cf-add-go]').innerText(), go);
    // What When reads from the words is back with them.
    await page.locator('#cf-add input').fill('Water the roses tomorrow');
    await show('p2', 'Taxes');
    await show('p1', 'Garden');
    assert.equal(await value('#cf-add input'), 'Water the roses tomorrow');
    assert.match(await page.locator('[data-cf-when]').innerText(), /Tomorrow/, 'When shows what the words say');
    // Refused while the other project is on screen: the words go back to the one they were typed in.
    await page.route('**/api/company/todos**', async (r) => { if (r.request().method() !== 'POST') return r.continue(); await new Promise((d) => setTimeout(d, 1200)); await r.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"No"}' }); });
    await page.locator('#cf-add input').press('Enter');
    await show('p2', 'Taxes');
    await page.waitForTimeout(1800);
    assert.equal(await value('#cf-add input'), '');
    await show('p1', 'Garden');
    assert.equal(await value('#cf-add input'), 'Water the roses tomorrow', 'refused after the switch: back in Garden');
    assert.match(await page.locator('[data-cf-add-go]').innerText(), /Ada/);
    await page.locator('#cf-add input').press('Enter');
    await page.locator('#cf-add input').evaluate((el) => new Promise((d) => setTimeout(d, 1800)));
    assert.equal(await value('#cf-add input'), 'Water the roses tomorrow', 'refused on screen: at once');
    assert.match(await page.locator('[data-cf-when]').innerText(), /Tomorrow/);
    assert.deepEqual(errors, []);
    console.log('company-half-typed: ok');
  } finally {
    if (browser) await browser.close();
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
