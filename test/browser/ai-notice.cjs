// Optional browser check of the AI notice (public/ai-notice.js): node test/browser/ai-notice.cjs [shots dir]
// A browser that never saw it: the notice is over the page when it opens, over What's new too. "Not now" leaves the chats to
// read and nothing is sent by the page itself; a message then shows the notice again, and after "Not now" stays in its
// box under a line that says why. Continue sends it, and a new page does not ask. Another tab's Continue closes it here.
// Desktop, phone and smallest phone sizes, light and dark. Scratch data only.
process.env.NOTICE = 'ask';
const assert = require('node:assert/strict');
const path = require('node:path');
const playwright = require('playwright');
const { startServer, makeBot, waitFor } = require('../helpers');

const SHOTS = process.argv[2];

(async () => {
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const bot = await makeBot(srv, { name: 'Weekly Planner' });
    browser = await playwright[process.env.BROWSER || 'chromium'].launch({ headless: true });
    const errors = [];
    for (const [w, h] of [[1280, 800], [390, 844], [320, 568]]) for (const colorScheme of ['light', 'dark']) {
      const at = `${w}-${colorScheme}`;
      const context = await browser.newContext({ viewport: { width: w, height: h }, colorScheme });
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(`${at}: ${e.message}`));
      const sent = [];
      page.on('request', (r) => { if (r.method() === 'POST' && /\/runs?$|\/messages$/.test(new URL(r.url()).pathname)) sent.push(r.url()); });
      const notice = page.locator('#ai-notice');
      const later = notice.locator('[data-later]');
      const go = notice.locator('[data-go]');
      const settled = () => waitFor(() => notice.evaluate((d) => d.open && getComputedStyle(d).opacity === '1'), { what: `${at}: the notice shown in full` });

      await page.goto(`${srv.base}/#bot/${bot.id}`);
      await settled();
      await page.waitForTimeout(600);
      assert.equal(await notice.evaluate((d) => d.contains(document.activeElement)), true, `${at}: the focus is in it`);
      assert.equal(await notice.evaluate((d) => d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight + 1), true, `${at}: all of it is in view`);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `web-${at}.png`) });
      await page.keyboard.press('Escape');
      await notice.waitFor({ state: 'detached' });

      // Reading goes on, and the page itself asks for nothing that brings the notice back.
      const box = page.locator('#bot-thread').locator('xpath=ancestor::*[.//textarea][1]').locator('textarea').first();
      await box.waitFor();
      await page.waitForTimeout(4000);
      assert.equal(await notice.count(), 0, `${at}: not asked again by the page's own requests`);

      // A message: asked again, kept after "Not now", sent after Continue.
      await box.fill('Plan my week');
      await box.press('Enter');
      await settled();
      assert.equal(sent.length, 0, `${at}: nothing went before the answer`);
      await later.click();
      await page.getByText('Not sent: Tap Continue on the notice in botdot first.').first().waitFor();
      assert.equal(await box.inputValue(), 'Plan my week', `${at}: the text is still in the box`);
      assert.equal(sent.length, 0);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `web-${at}-not-sent.png`) });
      await box.press('Enter');
      await settled();
      await go.click();
      await waitFor(() => sent.length === 1, { what: `${at}: the message goes after Continue` });

      const again = await context.newPage();
      await again.goto(`${srv.base}/#bot/${bot.id}`);
      await again.locator('#bot-thread').waitFor();
      await again.waitForTimeout(1500);
      assert.equal(await again.locator('#ai-notice').count(), 0, `${at}: accepted once`);
      assert.equal(await again.evaluate(() => AiNotice.acceptedForWorker()), true, `${at}: the service worker knows`);

      // Two tabs ask; one answers for both.
      await again.evaluate(() => localStorage.clear());
      const [one, two] = [await context.newPage(), await context.newPage()];
      for (const p of [one, two]) { await p.goto(`${srv.base}/#bot/${bot.id}`); await p.locator('#ai-notice').waitFor(); }
      await one.locator('#ai-notice [data-go]').click();
      await two.locator('#ai-notice').waitFor({ state: 'detached' });
      await context.close();
    }
    assert.deepEqual(errors, []);
    console.log('ok: the AI notice');
  } finally {
    await browser?.close();
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
