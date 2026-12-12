// A late script must not strand the owner on an empty page (#2231). A slow status check cannot hold up Setup (#2272).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, makeBot, sleep } = require('../helpers');

async function firstSetup(srv, browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let documents = 0, reads = 0;
  page.on('request', req => {
    if (req.isNavigationRequest()) documents++;
    if (req.method() === 'GET' && new URL(req.url()).pathname === '/api/setup') reads++;
  });
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/status', async route => { await held; await route.continue(); });
  const name = page.locator('#chief-name');
  try {
    await Promise.all([page.waitForRequest('**/api/status'), page.goto(srv.base)]);
    await name.fill('Ada', { timeout: 15000 });
    assert.equal(documents, 1, 'a new English profile stays on the first document');
    assert.equal(reads, 1, 'the answer that opened Setup drew the form');
  } finally { release(); }
  await page.waitForFunction(() => state.status && state.feed?.readyState === 1);
  assert.equal(await name.inputValue(), 'Ada', 'the delayed check did not replace the form');
  await page.evaluate(() => { location.hash = '#vault'; });
  await page.locator('#view-vault .sub-back').click();
  await name.waitFor();
  assert.equal(reads, 2, 'coming back checks again');
  await srv.api('/setup', { method: 'PUT', body: { done: true } });
  await page.reload(); // the address now names Setup, even though setup is done
  await page.getByRole('button', { name: 'Back to your bots' }).waitFor();
  assert.equal(reads, 3, 'a direct visit also uses its first answer');
  await page.route('**/api/setup', route => route.fulfill({ status: 503, json: { error: 'Try again' } }), { times: 1 });
  await page.reload();
  await page.getByRole('button', { name: 'Back to your bots' }).waitFor();
  assert.equal(reads, 5, 'a failed first read leaves Setup free to ask again');
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const srv = await startServer();
  const browser = await chromium.launch();
  try {
    await firstSetup(srv, browser);
    await makeBot(srv, { name: 'Planner' });
    for (const width of [390, 1280]) {
      for (const script of ['groups', 'company']) {
        const page = await browser.newPage({ viewport: { width, height: 840 } });
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        // A previous page leaving on reload can still announce its catch-up time while this one loads.
        await page.addInitScript(() => document.addEventListener('load', e => {
          if (e.target.src?.includes('/boot.js?')) dispatchEvent(new StorageEvent('storage', { key: CatchUp.KEY }));
        }, true));
        await page.route('**/' + script + '.js*', async route => {
          await sleep(1200);
          await route.continue();
        });
        await page.goto(srv.base);
        assert.deepEqual(errors, []);
        await page.locator('#contacts').getByText('Planner', { exact: true }).first().waitFor({ state: 'attached', timeout: 15000 });
        await page.waitForFunction(() => state.feed?.readyState === 1, null, { timeout: 15000 });
        assert.deepEqual(errors, []);
        await page.close();
      }
    }
  } finally {
    await browser.close();
    await srv.stop();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
