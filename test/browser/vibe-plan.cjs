// NODE_PATH=<directory containing playwright> node test/browser/vibe-plan.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer } = require('../helpers');

(async () => {
  const srv = await startServer({ env: { VIBE_APP_SERVER_BIN: path.join(__dirname, '../fixtures/fake-vibe-plan.js') } });
  let browser;
  try {
    fs.writeFileSync(path.join(srv.out, 'signed-out'), '');
    await srv.api('/setup?fresh');
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.context().route('**/*', route => route.request().url().startsWith(srv.base) ? route.continue() : route.abort());
    await page.goto(srv.base);
    const setup = page.locator('#view-setup [data-vibe-plan]');
    const signIn = setup.getByText('Sign in with Mistral', { exact: true });
    await signIn.click();
    await setup.getByText('ABCD', { exact: true }).waitFor();
    assert.equal(await setup.getByRole('link').getAttribute('href'), 'https://auth.mistral.ai/activate?code=ABCD');
    await setup.getByText('Cancel', { exact: true }).click();
    await signIn.click();
    await setup.getByText('ABCD', { exact: true }).waitFor();
    const approve = path.join(srv.dir, 'config', 'approve-vibe');
    fs.writeFileSync(approve, '');
    await page.getByRole('button', { name: 'Meet your Chief of Staff' }).click();
    assert.equal((await srv.api('/settings')).data.settings.defaultModel, 'vibe:plan:default');
    fs.unlinkSync(approve);
    await page.goto(srv.base + '/#settings');
    await page.locator('#settings-model summary').first().click();
    const card = page.locator('#settings-model #vibe-plan');
    await card.locator('summary').click();
    await card.getByText('Sign in again', { exact: true }).click();
    await card.getByText('ABCD', { exact: true }).waitFor();
    fs.writeFileSync(approve, '');
    await card.getByText('Sign out', { exact: true }).click();
    await page.locator('#ask-first [data-ask-yes]').click();
    await card.getByText('Sign in with Mistral', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await srv.stop();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
