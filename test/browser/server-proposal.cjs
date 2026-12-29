// Open Apps on the card of an MCP server the Chief proposed (#2621), in a real browser: under a long list of connected
// apps the form of that card's server is in view, filled in, with the cursor in its key field.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer } = require('../helpers');
const { rpcClient } = require('../memory-helpers');

(async () => {
  const srv = await startServer();
  const ends = [];
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    for (const e of (await srv.api('/whats-new')).data.entries) await srv.api('/whats-new/seen', { method: 'POST', body: { id: e.id } });
    const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
    const chief = rpcClient({ after: (fn) => ends.push(fn) }, 'mcp-server.js', { BOT_DOT_URL: srv.base, BOT_DOT_CHIEF_KEY: srv.chiefKey, BOT_DOT_TURN: 'owner', CHIEF_CHAT_ID: chat.id });
    for (const name of ['Linear', 'Docs']) await chief.json('offer_mcp_server', { name, url: `https://mcp.${name.toLowerCase()}.example/mcp` });
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const connections = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, toolkit: `app${i}`, status: 'ACTIVE', usedBy: [], app: { name: `App ${i}` } }));
      await page.route('**/api/connectors', (r) => r.fulfill({ json: { configured: true, connections } }));
      await page.route('**/api/connectors/catalog*', (r) => r.fulfill({ json: { items: [], total: 0 } }));
      await page.goto(`${srv.base}/#needs`);
      // Linear waits first, Docs second: rows of Home in a wide window, cards of Needs you on a phone.
      const open = async (nth) => { await page.getByRole('button', { name: 'Open Apps' }).nth(nth).click(); await key.waitFor(); };
      const key = page.locator('#mcp-add input[name=key]');
      await open(1);
      assert.equal(await page.locator('#mcp-add input[name=url]').inputValue(), 'https://mcp.docs.example/mcp');
      assert.ok(await key.evaluate((el) => document.activeElement === el), 'the cursor is in the key field');
      const box = await page.locator('.conn-setup:has(#mcp-add)').boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= 800, `the whole form is in view: ${JSON.stringify(box)}`);
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `server-proposal-${width}.png`) });
      await page.keyboard.type('docs-key');
      await page.evaluate(() => { location.hash = '#needs'; });
      await open(0);
      assert.equal(await page.locator('#mcp-add input[name=url]').inputValue(), 'https://mcp.linear.example/mcp');
      assert.equal(await key.inputValue(), '', "another server's key is not carried over");
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('PASS server-proposal');
  } finally {
    await browser?.close();
    for (const fn of ends) await fn();
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
