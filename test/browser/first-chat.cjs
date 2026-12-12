// The first answer goes to the question just shown, including on fast sign-up.
const { startServer } = require('../helpers');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch();
  try {
    for (const width of [390, 1280]) {
      const srv = await startServer({ env: { BOT_DOT_INTERVIEW: 'on' } });
      try {
        const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: width < 500 });
        page.setDefaultTimeout(20000);
        await page.goto(srv.base);
        const meet = page.locator('#setup-done');
        await meet.waitFor();
        await page.evaluate(() => Promise.allSettled(document.getAnimations()
          .filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished)));
        const box = await meet.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width, 'the whole button fits');
        assert.ok(box.y + box.height <= 800, 'Meet is in view');
        await meet.click();
        await page.locator('#chat-thread .bubble', { hasText: 'What do you do?' }).first().waitFor();
        const form = page.locator('#view-chief form.composer');
        await form.locator('textarea').fill('I run a bakery.');
        await form.locator('.send-btn').click();
        await srv.nextRun(r => r.stdin.includes('I run a bakery.'));
        const chats = (await srv.api('/chief')).data.chats;
        assert.equal(chats.length, 1);
        const chat = (await srv.api('/chief/chats/' + chats[0].id)).data;
        assert.equal(chat.messages[0].interview, 'ask');
        assert.equal(chat.messages[1].text, 'I run a bakery.');
        await page.close();
      } finally { await srv.stop(); }
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
