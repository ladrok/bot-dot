// NODE_PATH=<directory containing playwright> SHOTS=<folder> node test/browser/custom-responses.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer } = require('../helpers');
const { modelServer } = require('../fixtures/custom-responses');
const { chatServer } = require('../fixtures/chat-completions');

(async () => {
  const close = [];
  const t = { after(fn) { close.unshift(fn); } };
  const key = 'fixture-browser-responses-key';
  const first = await modelServer(t, '/gateway/one/v1', key, 'local/First:latest', 'First reply.');
  const second = await chatServer(t, { model: 'other-model' });
  const srv = await startServer({ env: { BOT_DOT_CUSTOM_RESPONSES_PRIVATE_URLS: [first.baseUrl, second.baseUrl].join(',') } });
  close.unshift(() => srv.stop());
  try {
    fs.writeFileSync(path.join(srv.out, 'signed-out'), '');
    await srv.api('/setup?fresh');
    const browser = await chromium.launch();
    close.unshift(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    await page.route(/.*/, (route) => route.request().url().startsWith(srv.base) ? route.continue() : route.abort());
    page.on('pageerror', (error) => errors.push(error.message));
    const shots = process.env.SHOTS;
    async function shot(label, target) {
      if (!shots) return;
      for (const [width, height] of [[390, 844], [1280, 800]]) {
        await page.setViewportSize({ width, height });
        await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        for (const theme of ['light', 'dark']) {
          await page.emulateMedia({ colorScheme: theme });
          await page.screenshot({ path: path.join(shots, `${label}-${width}-${theme}.png`) });
        }
      }
      await page.setViewportSize({ width: 390, height: 844 });
    }

    await page.goto(srv.base, { waitUntil: 'domcontentloaded' });
    const setup = page.locator('#view-setup');
    const finish = setup.getByRole('button', { name: 'Meet your Chief of Staff' });
    await finish.waitFor();
    assert.ok(await finish.isDisabled());
    const area = setup.locator('[data-custom-responses]');
    await area.getByRole('button', { name: 'Add connection' }).click();
    await area.getByLabel('Name', { exact: true }).fill('Team model');
    await area.getByLabel('Base URL').fill(first.baseUrl);
    const secret = area.getByLabel('API key (optional)', { exact: true });
    assert.equal(await secret.getAttribute('type'), 'password');
    await secret.fill(key);
    await area.getByRole('button', { name: 'Load models' }).click();
    await area.getByRole('combobox', { name: 'Choose a model' }).selectOption('local/First:latest');
    assert.equal(await area.getByLabel('Model ID').inputValue(), 'local/First:latest');
    await shot('setup-responses', area.locator('form'));
    first.mode('ignore-tools');
    await area.getByRole('button', { name: 'Verify and save' }).click();
    await area.getByText('This model did not complete the Responses tool check.').waitFor();
    assert.ok(await finish.isDisabled());
    assert.equal(await secret.inputValue(), '');
    first.mode('');
    await secret.fill(key);
    await area.getByRole('button', { name: 'Verify and save' }).click();
    await area.getByText('Team model', { exact: true }).waitFor();
    await page.waitForFunction(() => !document.querySelector('#setup-done').disabled);
    await finish.click();
    await setup.waitFor({ state: 'hidden' });
    const defaultModel = (await srv.api('/settings')).data.settings.defaultModel;
    assert.ok(defaultModel.endsWith(':local/First:latest'));
    await page.goto(`${srv.base}/#settings`, { waitUntil: 'domcontentloaded' });
    const advanced = page.getByRole('checkbox', { name: 'Advanced' });
    if (!await advanced.isChecked()) await page.locator('label').filter({ has: advanced }).click();
    await page.locator('#settings-model > summary').waitFor();
    const settings = page.locator('#custom-responses');
    await settings.getByText('Custom model connections', { exact: true }).click();
    const settingsArea = settings.locator('[data-custom-responses]');
    await settingsArea.getByRole('button', { name: 'Add connection' }).click();
    await settingsArea.getByLabel('Name', { exact: true }).fill('Local model');
    await settingsArea.getByLabel('Base URL').fill(second.baseUrl);
    await settingsArea.getByLabel('API type').selectOption('chat-completions');
    await settingsArea.getByRole('button', { name: 'Load models' }).click();
    await settingsArea.getByText('No model list. Enter a model ID.').waitFor();
    await settingsArea.getByLabel('Model ID').fill('other-model');
    await shot('settings-chat-completions-form', settingsArea.locator('form'));
    await settingsArea.getByRole('button', { name: 'Verify and save' }).click();
    await settingsArea.getByText('Local model', { exact: true }).waitFor();
    await settingsArea.getByText('Chat Completions verified for streamed text and function tools').waitFor();
    await shot('settings-responses', settings);
    await page.locator('#settings-model > summary').click();
    const option = page.locator('select[name="defaultModel"] optgroup[label="Local model"] option');
    await option.waitFor({ state: 'attached' });
    assert.equal(await option.textContent(), 'other-model');
    assert.equal(await page.locator('select[name="defaultModel"]').inputValue(), defaultModel);
    await settingsArea.locator('[data-response-connection]').filter({ hasText: 'Local model' }).getByRole('button', { name: 'Remove' }).click();
    await page.locator('#ask-first [data-ask-yes]').click();
    await settingsArea.getByText('Local model', { exact: true }).waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  } finally {
    for (const fn of close) await fn();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
