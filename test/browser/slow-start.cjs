// A late script must not strand the owner on an empty page (#2231).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, makeBot, sleep } = require('../helpers');

(async () => {
  const srv = await startServer();
  const browser = await chromium.launch();
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    await makeBot(srv, { name: 'Planner' });
    for (const width of [390, 1280]) {
      for (const script of ['groups', 'company']) {
        const page = await browser.newPage({ viewport: { width, height: 840 } });
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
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
