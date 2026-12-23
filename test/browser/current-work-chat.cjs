const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, writeData } = require('../helpers');

(async () => {
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    for (const e of (await srv.api('/whats-new')).data.entries) {
      await srv.api('/whats-new/seen', { method: 'POST', body: { id: e.id } });
    }
    const bot = await makeBot(srv, { name: 'Writer' });
    const editor = await makeBot(srv, { name: 'Editor' });
    const work = [{ id: 'one', text: 'Write the first draft' }, { id: 'two', text: 'Gather installation screenshots' }];
    writeData(path.join(srv.data, 'company.json'), {
      id: 'launch', name: 'Launch', phase: 'running', bots: [bot.id, editor.id], board: ['work', 'replies'],
      todos: [...work.map((item) => ({ ...item, bot: bot.id })), { id: 'three', text: 'Edit the draft', bot: editor.id }, { id: 'four', text: 'Check the links', bot: bot.id }],
    });
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    for (const [width, colorScheme] of [[1280, 'dark'], [390, 'dark'], [1280, 'light'], [390, 'light']]) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, colorScheme });
      const attempts = [];
      const errors = [];
      let finishWhileAway;
      const whileAway = new Promise((resolve) => { finishWhileAway = resolve; });
      page.on('pageerror', (err) => errors.push(err.message));
      await page.route(`**/api/bots/${bot.id}/run`, async (route) => {
        attempts.push(route.request().postDataJSON());
        if (attempts.length === 5) { await whileAway; return route.fulfill({ status: 503, json: { error: 'Offline while away' } }); }
        if (attempts.length <= 2) await route.fulfill({ status: 503, json: { error: 'Try again' } });
        else await route.continue();
      });
      await page.goto(`${srv.base}/#company`);
      const tile = page.locator('[data-cf-ov="work"]');
      const form = page.locator('#view-bot form.composer');
      const box = form.locator('textarea');
      const chip = form.locator('.composer-box .work-chip');
      await tile.getByText(work[0].text, { exact: true }).click();
      await chip.getByText(`About ${work[0].text}`).waitFor();
      assert.equal(await box.getAttribute('placeholder'), 'Ask about this work…');
      await box.fill('What is still missing?');
      if (width < 1001) await page.goBack();
      await tile.locator('.po-row').filter({ hasText: work[1].text }).getByRole('button').press('Enter');
      await chip.getByText(`About ${work[1].text}`).waitFor();
      assert.equal(await box.inputValue(), 'What is still missing?');
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `current-work-${width}-${colorScheme}.png`) });

      const send = form.getByRole('button', { name: 'Send', exact: true });
      for (let i = 0; i < 2; i++) {
        await send.click();
        await form.getByText(/Try again/).waitFor();
        assert.equal(await box.inputValue(), 'What is still missing?');
        assert.ok(await chip.isVisible());
      }
      assert.equal(attempts[0].key, attempts[1].key, 'a retry with the same item reuses its key');
      assert.equal(attempts[0].card, 'work:two');
      assert.equal(attempts[0].project, 'launch');
      assert.equal(attempts[0].prompt, 'What is still missing?');
      assert.equal(attempts[0].workLabel, work[1].text);

      await chip.locator('.ref-remove').click();
      await chip.waitFor({ state: 'detached' });
      assert.equal(await box.inputValue(), 'What is still missing?');
      await send.click();
      await page.locator('#bot-thread').getByText('What is still missing?', { exact: true }).first().waitFor();
      assert.equal(attempts[2].card, undefined);
      assert.notEqual(attempts[2].key, attempts[1].key, 'removing the item makes a new message');

      if (width < 1001) await page.goBack();
      await tile.getByText(work[0].text, { exact: true }).click();
      await chip.waitFor();
      await box.fill('Is the draft ready to read?');
      await send.click();
      await chip.waitFor({ state: 'detached' });
      await page.locator('#bot-thread .card-about').filter({ hasText: `About ${work[0].text}` }).first().waitFor();
      assert.equal(attempts[3].card, 'work:one');

      if (width === 1280 && colorScheme === 'dark') {
        await tile.getByText(work[1].text, { exact: true }).click();
        await box.fill('Which screenshots can I take?');
        await Promise.all([page.waitForRequest(`**/api/bots/${bot.id}/run`), send.click()]);
        await tile.getByText('Edit the draft', { exact: true }).click();
        await chip.getByText('About Edit the draft').waitFor();
        finishWhileAway();
        await page.getByText(/Offline while away/).first().waitFor();

        await page.evaluate(() => ProjectOverview.refresh(state.company, true));
        const reply = page.locator('[data-cf-ov="replies"]').getByRole('button', { name: /Writer/ }).first();
        await reply.click();
        await chip.getByText(`About ${work[1].text}`).waitFor();
        assert.equal(await box.inputValue(), 'Which screenshots can I take?');

        // A row that finishes while the owner types does not stop the message (#2616).
        await tile.getByText('Check the links', { exact: true }).click();
        await chip.getByText('About Check the links').waitFor();
        await box.fill('Were any links broken?');
        assert.equal((await srv.api('/company/todos/four', { method: 'PUT', body: { done: true } })).status, 200);
        await page.evaluate(() => ProjectOverview.refresh(state.company, true));
        await tile.getByText('Check the links', { exact: true }).waitFor({ state: 'detached' });
        assert.ok(await chip.isVisible(), 'the reference stays');
        await send.click();
        await chip.waitFor({ state: 'detached' });
        await page.locator('#bot-thread .card-about').filter({ hasText: 'About Check the links' }).first().waitFor();
        assert.equal(attempts.at(-1).card, 'work:four');
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser?.close(); await srv.stop(); }
})().catch((err) => { console.error(err); process.exitCode = 1; });
