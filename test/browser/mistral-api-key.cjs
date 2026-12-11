// NODE_PATH=<directory containing playwright> SHOTS=<folder> node test/browser/mistral-api-key.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, waitFor } = require('../helpers');
const { mistralProvider, first, second, rejected, modelId, answer } = require('../fixtures/mistral-api-key');

(async () => {
  const upstream = await mistralProvider();
  const srv = await startServer({ env: { BOT_DOT_REACH: 'local', BOT_DOT_VIBE_ENABLED: '1',
    BOT_DOT_TEST_MISTRAL_URL: upstream.url, VIBE_APP_SERVER_BIN: path.join(__dirname, '../fixtures/fake-vibe-app-server.js'),
  } });
  let browser;
  try {
    fs.writeFileSync(path.join(srv.out, 'signed-out'), '');
    await srv.api('/setup?fresh');
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(20_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(/.*/, route => route.request().url().startsWith(srv.base) ? route.continue() : route.abort());
    async function shot(label, target) {
      if (!process.env.SHOTS) return;
      for (const [width, height] of [[390, 844], [1280, 800]]) {
        await page.setViewportSize({ width, height });
        await target.evaluate(el => el.scrollIntoView({ block: 'center' }));
        for (const colorScheme of ['light', 'dark']) {
          await page.emulateMedia({ colorScheme });
          await page.screenshot({ path: path.join(process.env.SHOTS, `${label}-${width}-${colorScheme}.png`) });
        }
      }
    }
    await page.goto(srv.base, { waitUntil: 'domcontentloaded' });
    const setup = page.locator('#view-setup');
    const card = setup.getByRole('heading', { name: 'Mistral', exact: true });
    const finish = setup.getByRole('button', { name: 'Meet your Chief of Staff' });
    await card.waitFor();
    assert.ok(await finish.isDisabled());
    await setup.getByRole('button', { name: 'Connect Mistral' }).click();
    const area = setup.locator('[data-mistral-api-key]');
    const input = area.getByRole('textbox', { name: 'API key' }).or(area.locator('input[type=password]'));
    await input.fill(rejected);
    await area.getByRole('button', { name: 'Verify and save' }).click();
    await area.getByText('Mistral refused this API key.').waitFor();
    await shot('mistral-setup', card);
    assert.ok(await finish.isDisabled());
    await input.fill(first);
    await area.getByRole('button', { name: 'Verify and save' }).click();
    await setup.getByText('Connected (…1234)').waitFor();
    assert.ok(await finish.isEnabled());
    await finish.click();
    await setup.waitFor({ state: 'hidden' });
    assert.equal((await srv.api('/settings')).data.settings.defaultModel, modelId);

    assert.equal((await srv.api('/settings', { method: 'PUT', body: { advanced: true } })).status, 200);
    const bot = await makeBot(srv, { name: 'Job notes' });
    await page.goto(`${srv.base}/#bot/${bot.id}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#bot-settings').click();
    await page.locator('#bs-model summary').click();
    await page.locator('#bot-form select[name=botModel]').selectOption(modelId);
    await waitFor(async () => (await srv.api(`/bots/${bot.id}`)).data.model === modelId, { what: 'the chosen Mistral model' });
    await page.goto(`${srv.base}/#bot/${bot.id}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#view-bot textarea').fill('Read the jobs.');
    await page.locator('#view-bot .send-btn').click();
    await page.locator('#bot-thread').getByText(answer).waitFor();

    await page.goto(`${srv.base}/#settings`, { waitUntil: 'domcontentloaded' });
    const models = page.locator('#settings-model');
    await models.getByText('Models', { exact: true }).click();
    const settings = models.locator('#mistral-api-key');
    await settings.getByText('Connected (…1234)').click();
    await settings.getByRole('button', { name: 'Replace key' }).click();
    await settings.locator('input[type=password]').fill(second);
    await settings.getByRole('button', { name: 'Verify and save' }).click();
    await settings.getByText('Connected (…5678)').waitFor();
    await shot('mistral-models', settings);
    await settings.getByRole('button', { name: 'Remove key' }).click();
    await page.locator('#ask-first [data-ask-yes]').click();
    await settings.getByText('Not connected').waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await srv.stop();
    await upstream.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
