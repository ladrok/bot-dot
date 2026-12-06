// Optional browser check of the weekly repeat's weekday buttons (#1871): node test/browser/company-todo-weekdays.cjs
// The picker under the To-do's field draws its seven weekdays side by side (not on top of each other as the goal
// chart's day axis does), each is a button with its full name and a pressed state, and a weekly task on two days is
// saved with both. Scratch data only.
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
    assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'fernhill.app' } })).status, 201);
    const c = { ...(await srv.api('/company')).data.company, board: undefined }; // every piece on the board (#780)
    writeData(path.join(srv.data, 'company.json'), {
      ...c, phase: 'running', startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      teams: [{ id: 't1', name: 'Sales', color: '#34c759', bots: [lead.id], lead: lead.id }],
    });
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    for (const [name, viewport, extra] of [['wide', { width: 1440, height: 1000 }, {}], ['phone', { width: 390, height: 844 }, { hasTouch: true, isMobile: true }]]) {
      const page = await (await browser.newContext({ viewport, colorScheme: 'dark', ...extra })).newPage();
      await page.addInitScript(() => localStorage.setItem('botdot.projectChat', 'hidden'));
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${srv.base}/#company`);
      await page.locator('[data-cf-when]').waitFor({ timeout: 20000 });
      await page.locator('[data-cf-when]').click();
      await page.locator('[data-cf-due]').fill('2026-11-02'); // a Monday
      await page.locator('[data-cf-due]').dispatchEvent('change');
      // The date's change draws the menu again: a click before that lands on the old one.
      await waitFor(async () => { await page.locator('[data-cf-rhythm="week"]').click(); return (await page.locator('[data-cf-day]').count()) === 7; }, { what: 'the weekdays' });

      // The seven buttons stand apart, each inside the menu.
      const boxes = [];
      for (const d of [1, 2, 3, 4, 5, 6, 0]) boxes.push(await page.locator(`[data-cf-day="${d}"]`).boundingBox());
      const menu = await page.locator('.cf-when-menu').boundingBox();
      for (const [i, a] of boxes.entries()) {
        assert.ok(a.x >= menu.x - 1 && a.x + a.width <= menu.x + menu.width + 1 && a.y >= menu.y - 1 && a.y + a.height <= menu.y + menu.height + 1, `${name}: weekday ${i} inside the menu`);
        for (const b of boxes.slice(i + 1)) assert.ok(a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5, `${name}: the weekday buttons do not overlap`);
        if (name === 'phone') assert.ok(a.height >= 44, `${name}: a finger's target is 44px, not ${a.height}`);
      }
      // Each says its day in full and whether it is picked.
      assert.equal(await page.locator('[data-cf-day="4"]').getAttribute('aria-label'), 'Thursday');
      assert.equal(await page.locator('[data-cf-day="1"]').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('[data-cf-day="4"]').getAttribute('aria-pressed'), 'false');
      await page.locator('[data-cf-day="4"]').click();
      assert.equal(await page.locator('[data-cf-day="4"]').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('[data-cf-day="1"]').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('[data-cf-day="2"]').getAttribute('aria-pressed'), 'false');

      const text = `Count active users ${name}`;
      await page.locator('#cf-add input').fill(text);
      await page.locator('#cf-add input').press('Enter');
      const todo = await waitFor(async () => (await srv.api('/company')).data.company.todos.find((t) => t.text === text), { what: 'the weekly task' });
      assert.deepEqual([todo.repeat.every, [...todo.repeat.days].sort()], ['week', [1, 4]]);
      assert.deepEqual(errors, []);
    }
    console.log('company-todo-weekdays: ok');
  } finally {
    await browser?.close();
    await srv.stop?.();
  }
})().catch((e) => { console.error(e); process.exit(1); });
