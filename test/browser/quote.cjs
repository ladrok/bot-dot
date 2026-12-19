// Run with Playwright on NODE_PATH. Real chat and selection, scratch data and a stubbed bot.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot } = require('../helpers');

(async () => {
  const srv = await startServer();
  const browser = await chromium.launch();
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const bot = await makeBot(srv, { name: 'Infra Admin' });
    const passage = '107 staging, 113 embed and 114 test.';
    const original = { id: 'r1', botId: bot.id, status: 'success', startedAt: new Date().toISOString(), trigger: 'manual',
      customPrompt: true, prompt: 'Check the servers.', result: 'Server status\n\n- **Stopped:** ' + passage + '\n- **Running:** 106 home' };
    for (const width of [390, 1280]) for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, colorScheme });
      const errors = [], sent = [], runs = [original];
      page.setDefaultTimeout(5000);
      page.on('pageerror', e => errors.push(e.message));
      await page.route(url => url.pathname === '/api/runs', r => r.fulfill({ json: runs }));
      await page.route(url => url.pathname === '/api/bots/' + bot.id + '/run', r => {
        sent.push(r.request().postDataJSON());
        const run = { ...original, id: 'r2', prompt: sent[0].prompt, result: 'Tomorrow.', startedAt: new Date().toISOString() };
        runs.unshift(run);
        return r.fulfill({ status: 201, json: run });
      });
      await page.goto(srv.base + '/#bot/' + bot.id);
      const input = page.locator('#view-bot textarea');
      const list = page.locator('#bot-thread .md ul').first();
      const quote = page.locator('#view-bot .composer-box .quote-list');
      await input.fill('When will they start?');
      async function pick() {
        await list.evaluate(ul => {
          const range = new Range();
          range.setStart(ul.firstElementChild.lastChild, 1);
          range.setEnd(ul.lastElementChild.firstChild, 0);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
        });
        await page.locator('.quote-btn').click();
      }
      await pick();
      assert.equal(await quote.locator('.ref-text').innerText(), passage);
      assert.equal(await quote.locator('.ref-source').innerText(), 'Infra Admin');
      await pick();
      await quote.locator('.ref-body').last().click();
      await quote.locator('.ref-remove').first().click();
      assert.equal(await quote.locator('.ref-body').getAttribute('aria-expanded'), 'true');
      await quote.locator('.ref-body').click();
      assert.equal(await input.inputValue(), 'When will they start?');
      const shot = async what => {
        if (!process.env.SHOTS) return;
        await page.waitForFunction(() => !document.querySelector('.main')?.getAnimations().length);
        await page.screenshot({ animations: 'disabled', path: path.join(process.env.SHOTS, 'quote-' + width + '-' + colorScheme + '-' + what + '.png') });
      };
      await shot('box');
      await page.locator('#view-bot .send-btn').click();
      const ref = page.locator('#bot-thread .ref-sent');
      await ref.waitFor();
      assert.equal(sent[0].prompt, 'When will they start?\n\n> ↩ Infra Admin\n> ' + passage);
      await page.reload();
      await ref.locator('.ref-text').waitFor();
      assert.equal(await ref.locator('.ref-text').innerText(), passage);
      assert.equal(await page.locator('#bot-thread .bubble.from-me').last().innerText(), 'When will they start?');
      await shot('sent');
      await ref.locator('button').click();
      await page.locator('#bot-thread .ref-found').waitFor();
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); await srv.stop(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
