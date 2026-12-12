// NODE_PATH=<directory containing playwright> SHOTS=<folder> node test/browser/openai-project-key.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer } = require('../helpers');
const { projectKeyProvider, firstKey, secondKey, badKey, model } = require('../fixtures/openai-project-key');

(async () => {
  const upstream = await projectKeyProvider();
  const srv = await startServer({ env: { BOT_DOT_REACH: 'local', BOT_DOT_TEST_OPENAI_URL: upstream.url, CODEX_BIN: path.join(__dirname, '../fixtures/fake-codex.js') } });
  let browser;
  try {
    fs.writeFileSync(path.join(srv.out, 'signed-out'), '');
    await srv.api('/setup?fresh');
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(60_000);
    const errors = [];
    await page.route(/.*/, (route) => route.request().url().startsWith(srv.base) ? route.continue() : route.abort());
    page.on('pageerror', (error) => errors.push(error.message));
    const shots = process.env.SHOTS;
    const shot = async (label, target) => {
      if (!shots) return;
      for (const [width, height] of [[390, 844], [1280, 800]]) {
        await page.setViewportSize({ width, height });
        await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        for (const theme of ['light', 'dark']) {
          await page.emulateMedia({ colorScheme: theme });
          await page.screenshot({ path: path.join(shots, `${label}-${width}-${theme}.png`) });
        }
      }
    };
    await page.goto(srv.base, { waitUntil: 'domcontentloaded' });
    const setup = page.locator('#view-setup');
    const finish = setup.getByRole('button', { name: 'Meet your Chief of Staff' });
    await finish.waitFor();
    await setup.getByRole('button', { name: 'Continue with ChatGPT' }).waitFor();
    await setup.getByRole('heading', { name: 'Custom model connections' }).waitFor();
    assert.ok(await finish.isDisabled());
    await setup.getByRole('button', { name: 'Connect OpenAI' }).click();
    const input = setup.locator('[data-openai-project-key] input');
    assert.equal(await input.getAttribute('type'), 'password');
    await shot('setup-project-key', setup.getByRole('heading', { name: 'OpenAI project key' }));
    await input.fill(badKey);
    await setup.getByRole('button', { name: 'Verify and save' }).click();
    await setup.getByText('OpenAI refused this project key.').waitFor();
    assert.ok(await finish.isDisabled());
    await input.fill(firstKey);
    await setup.getByRole('button', { name: 'Verify and save' }).click();
    await setup.getByText('Connected (…1234)').waitFor();
    assert.ok(await finish.isEnabled());
    await finish.click();
    await setup.waitFor({ state: 'hidden' });
    assert.equal((await srv.api('/settings')).data.settings.defaultModel, `codex:project-key:${model}`);
    await page.goto(`${srv.base}/#settings`, { waitUntil: 'domcontentloaded' });
    const models = page.locator('#settings-model');
    await models.getByText('Models', { exact: true }).click({ timeout: 5000 });
    const claude = models.locator('#claude-card');
    await claude.getByText('Claude', { exact: true }).click();
    const anthropicKey = claude.locator('#claude-key-card');
    await anthropicKey.getByText('Anthropic API key', { exact: true }).click();
    await anthropicKey.getByRole('button', { name: 'Use an API key instead' }).click();
    assert.equal(await anthropicKey.locator('input').getAttribute('type'), 'password');
    await anthropicKey.getByRole('button', { name: 'Cancel' }).click();
    await claude.getByText('Claude', { exact: true }).click();
    const chatgpt = models.locator('#chatgpt-connections');
    await chatgpt.getByText('ChatGPT', { exact: true }).click();
    await chatgpt.getByRole('button', { name: 'Continue with ChatGPT' }).waitFor();
    await models.locator('#custom-responses').getByText('Custom model connections', { exact: true }).waitFor();
    assert.deepEqual(await models.locator('.model-settings > details > summary > b').allTextContents(),
      ['Claude', 'ChatGPT', 'Google', 'Providers', 'Custom model connections', 'Voice conversation']);
    await shot('models-connections', models);
    const settings = chatgpt.locator('#openai-project-key');
    assert.equal(await settings.count(), 1);
    await settings.getByText('Connected (…1234)').click();
    await settings.getByRole('button', { name: 'Replace key' }).click();
    await settings.locator('input').fill(secondKey);
    await settings.getByRole('button', { name: 'Verify and save' }).click();
    await settings.getByText('Connected (…5678)').waitFor();
    await settings.scrollIntoViewIfNeeded();
    await shot('settings-project-key', settings);
    await settings.getByRole('button', { name: 'Verify key' }).click();
    await settings.getByRole('button', { name: 'Replace key' }).waitFor();
    await settings.getByRole('button', { name: 'Remove key' }).click();
    await page.locator('#ask-first [data-ask-yes]').click();
    await settings.getByText('Not connected').waitFor();
    assert.equal((await srv.api('/settings')).data.settings.defaultModel, `codex:project-key:${model}`);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await srv.stop();
    await upstream.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
