// Leave the interview, reload Home and answer on another device (#2275).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer } = require('../helpers');

(async () => {
  const srv = await startServer({ env: { BOT_DOT_INTERVIEW: 'on' } });
  let browser;
  try {
    browser = await chromium.launch();
    const pages = [];
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: width < 500 });
      pages.push(page);
      page.setDefaultTimeout(60000);
      await page.goto(srv.base, { waitUntil: 'domcontentloaded' });
      const back = page.locator(width === 390 ? '#view-chief [data-back]' : '[data-nav=home]');
      if (width === 390) {
        await page.locator('#setup-done').click();
        await page.locator('#chat-thread .bubble', { hasText: 'What do you do?' }).waitFor();
        await back.click();
      }
      const [{ id }] = (await srv.api('/chief')).data.chats;
      const home = page.locator('[data-first-question]:visible');
      const question = page.locator(`#chat-thread[data-chat="${id}"] .bubble`, { hasText: 'What do you do?' });
      const form = page.locator('#view-chief form.composer');
      await home.click();
      await question.waitFor();
      assert.equal(await form.locator('textarea').inputValue(), '', 'another device gets no draft');
      await form.locator('textarea').fill('I run a bakery.');
      await form.locator('input[name=files]').setInputFiles({ name: 'menu.txt', mimeType: 'text/plain', buffer: Buffer.from('Bread') });
      await form.locator('.file-chip.ready').waitFor();
      for (const reload of [false, true]) {
        await back.click();
        await home.waitFor();
        if (reload) await page.reload({ waitUntil: 'domcontentloaded' });
        await home.click();
        await question.waitFor();
        assert.equal(await form.locator('textarea').inputValue(), 'I run a bakery.');
        await form.locator('.file-chip.ready').waitFor();
      }
      if (width === 390) {
        await back.click();
        await home.waitFor();
      }
    }
    const [phone, wide] = pages;
    srv.reply('What takes up your week?\n[[interview: ask]]');
    await wide.locator('#view-chief form.composer .send-btn').click();
    await wide.locator('#chat-thread .bubble', { hasText: 'What takes up your week?' }).waitFor();
    await phone.locator('[data-first-question]:visible').waitFor({ state: 'hidden' });
    assert.equal(new URL(phone.url()).hash, '', 'the other device stays on Home');
    assert.equal((await srv.api('/chief')).data.chats.length, 1);
    assert.equal(await phone.locator('#view-chief form.composer textarea').inputValue(), 'I run a bakery.');
  } finally { await browser?.close(); await srv.stop(); }
})().catch((err) => { console.error(err); process.exitCode = 1; });
