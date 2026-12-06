// Optional browser check of the Other field on several asking cards (#1871): node test/browser/project-card-other.cjs
// Two cards ask at once: each one's Other field sends that card's own answer (no page reload), and keeps its own
// text when the floor is drawn again, also when the other card leaves. Scratch data only.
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
    assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'botdot.app' } })).status, 201);
    const c = (await srv.api('/company')).data.company;
    writeData(path.join(srv.data, 'company.json'), { ...c, phase: 'running', startedAt: new Date(Date.now() - 3_600_000).toISOString(), teams: [{ id: 't1', name: 'T', color: '#34c759', bots: [lead.id], lead: lead.id }] });
    const at = new Date().toISOString();
    const questions = [{ q: 'Which repository should the card track?', choices: ['Mine', 'apache/buildr'] }];
    writeData(path.join(srv.data, 'project-cards.json'), { [c.id]: ['k1', 'k2', 'k3'].map((id) => ({ id, ask: `Card ${id}`, title: `Card ${id}`, state: 'asking', at, questions, answers: [], apps: [] })) });

    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const posts = [];
    await page.route(/\/api\/company\/cards\/[^/]+\/answer/, async (route) => {
      posts.push({ url: route.request().url(), body: route.request().postDataJSON() });
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify((await srv.api('/company')).data.company) });
    });
    await page.goto(`${srv.base}/#company`);
    await page.locator('[data-pc-asking="k2"]').waitFor({ timeout: 20000 });
    await page.evaluate(() => { window.__same = true; });
    const field = (id) => page.locator(`[data-pc-asking="${id}"] .pc-other input`);

    // Text typed in the second card's field stays there when the floor is drawn again, and in no other field.
    await field('k2').fill('my own repo');
    await page.evaluate(() => Company.redraw());
    assert.equal(await field('k2').inputValue(), 'my own repo');
    assert.equal(await field('k1').inputValue(), '');
    assert.equal(await field('k3').inputValue(), '');
    // The first card leaving does not move it to the next card.
    await page.locator('[data-pc-cancel="k1"]').click();
    await page.locator('[data-pc-asking="k1"]').waitFor({ state: 'detached', timeout: 2000 });
    assert.equal(await field('k2').inputValue(), 'my own repo');
    assert.equal(await field('k3').inputValue(), '');

    // Enter in the second card's field sends its answer, to its own card, and the page stays.
    await field('k2').press('Enter');
    await waitFor(async () => posts.length === 1, { what: 'the answer' });
    assert.ok(/\/company\/cards\/k2\/answer/.test(posts[0].url), posts[0].url);
    assert.deepEqual(posts[0].body, { text: 'my own repo' });
    // The third card's send arrow does the same.
    await field('k3').fill('another');
    await page.locator('[data-pc-asking="k3"] .pc-other .pc-go').click();
    await waitFor(async () => posts.length === 2, { what: 'the third answer' });
    assert.ok(/\/company\/cards\/k3\/answer/.test(posts[1].url), posts[1].url);
    assert.deepEqual(posts[1].body, { text: 'another' });
    assert.equal(await page.evaluate(() => window.__same), true, 'the page was not reloaded');
    assert.deepEqual(errors, []);
    console.log('project-card-other: ok');
  } finally {
    await browser?.close();
    await srv.stop?.();
  }
})().catch((e) => { console.error(e); process.exit(1); });
