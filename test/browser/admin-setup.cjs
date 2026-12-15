// NODE_PATH=<directory containing playwright> SHOTS=<folder> node test/browser/admin-setup.cjs
// First admin passkey, real front door and account. No external keys or services.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startFrontDoor } = require('../front-door-helpers');
const { startServer } = require('../helpers');

(async () => {
  const account = await startServer({ account: 'ann' });
  let door, browser;
  try {
    door = await startFrontDoor({ env: { FRONT_DOOR_ADMIN: 'ann' }, sockets: path.join(account.dir, 'fd') });
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    context.setDefaultTimeout(15000);
    const errors = [];
    context.on('page', tab => tab.on('pageerror', e => errors.push(e.message)));
    const page = await context.newPage();
    const authenticator = await context.newCDPSession(page);
    await authenticator.send('WebAuthn.enable');
    await authenticator.send('WebAuthn.addVirtualAuthenticator', { options: {
      protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true,
    } });
    const checkLayout = async (tab, label) => {
      for (const [width, height] of [[390, 844], [1280, 800]]) {
        await tab.setViewportSize({ width, height });
        await tab.evaluate(async () => {
          await document.fonts.ready;
          await Promise.allSettled(document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished));
        });
        assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label);
        if (!process.env.SHOTS) continue;
        for (const colorScheme of ['light', 'dark']) {
          await tab.emulateMedia({ colorScheme });
          await tab.screenshot({ path: path.join(process.env.SHOTS, label + '-' + width + '-' + colorScheme + '.png') });
        }
      }
      await tab.setViewportSize({ width: 390, height: 844 });
    };
    await page.goto(door.firstLink.url);
    await page.getByText('Create my passkey').click();
    const name = page.locator('#chief-name');
    await name.fill('Ada');
    const summary = page.getByText('Optional admin settings', { exact: true });
    await summary.waitFor();
    assert.equal(await page.locator('#setup-admin a:visible').count(), 0);
    await summary.press('Enter');
    await checkLayout(page, 'admin-setup');
    for (const section of ['composio', 'boat', 'group-router', 'feedback']) {
      if (section === 'boat') await context.route('**/admin/boat', route => route.fulfill({ status: 503, json: { error: 'Could not load the key.' } }), { times: 1 });
      const shortcut = page.locator('#setup-admin a[href="/admin#' + section + '"]');
      const opened = context.waitForEvent('page');
      await shortcut.press('Enter');
      const tab = await opened;
      await tab.locator('#' + section + ' h2').waitFor();
      assert.equal(await tab.locator('main section:visible').count(), 1);
      if (section === 'boat') {
        await tab.getByText('Could not load the key.').waitFor();
        assert.equal(await tab.locator('#boat .connection').innerText(), 'Unavailable');
        const key = tab.getByLabel('boat.dev API key');
        assert.ok(await key.isDisabled(), 'do not overwrite unknown settings');
        await tab.getByRole('button', { name: 'Try again' }).click();
        await tab.getByRole('button', { name: 'Save', exact: true }).waitFor();
        assert.ok(await key.isEnabled());
        assert.equal(await tab.locator('#boat .connection').innerText(), 'Not configured');
      }
      if (section === 'group-router') {
        await tab.getByRole('combobox').selectOption('jev');
        await tab.getByRole('link', { name: 'Get a key' }).waitFor();
        assert.equal(await tab.getByLabel('OpenRouter key').evaluate(el => el.required), true);
      }
      if (section === 'feedback') {
        await tab.getByText('Reports stay on this machine.').waitFor();
        assert.equal(await tab.getByRole('button', { name: 'Turn on' }).count(), 1);
      }
      await checkLayout(tab, section);
      if (section === 'composio') {
        await tab.locator('#composio-form input').fill('bad');
        await tab.locator('#composio-form button[type=submit]').click();
        await tab.locator('#composio').getByRole('alert').filter({ hasText: /doesn.t accept/ }).waitFor();
      }
      if (section === 'group-router') {
        await tab.getByRole('combobox').selectOption('haiku');
        await tab.getByRole('button', { name: 'Save', exact: true }).click();
        await tab.locator('#router-form output').filter({ hasText: 'Saved' }).waitFor();
      }
      if (section === 'feedback') {
        // The admin may have changed the recipient in the other tab.
        const refreshed = page.waitForResponse(r => r.url().endsWith('/front-door/session'), { timeout: 3500 });
        await tab.close();
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await refreshed;
        assert.ok(await shortcut.isVisible());
      } else await tab.close();
    }
    assert.equal(await name.inputValue(), 'Ada');
    await page.locator('#setup-done').click();
    await page.locator('#view-setup').waitFor({ state: 'hidden' });
    await page.goto(door.origin + '/?finished#setup');
    await page.getByRole('button', { name: 'Back to your bots' }).waitFor();
    assert.equal(await summary.count(), 0, 'Setup is finished');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await door?.stop();
    await account.stop();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
