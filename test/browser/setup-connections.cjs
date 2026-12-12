// NODE_PATH=<directory containing playwright> SHOTS=<folder> node test/browser/setup-connections.cjs
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer } = require('../helpers');

(async () => {
  const srv = await startServer();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(60_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const reason = 'Ask your administrator to check the Google download.';
    const empty = {
      done: false, modelReady: false, claude: { installed: true, loggedIn: false, using: 'subscription' },
      openaiProjectKey: { status: 'disconnected' }, agyGoogle: { status: 'unavailable', reason },
    };
    const base = (await srv.api('/setup')).data;
    let status = empty;
    await page.route(/.*/, async route => {
      const url = new URL(route.request().url());
      if (!url.href.startsWith(srv.base)) return route.abort();
      if (url.pathname === '/api/setup/claude/key' && route.request().method() === 'PUT') {
        status = { ...empty, modelReady: true, claude: { installed: true, loggedIn: true, using: 'api-key', apiKey: '…9876' } };
        return route.fulfill({ json: { claude: status.claude } });
      }
      if (url.pathname === '/api/setup/openai-project-key') {
        if (route.request().method() === 'POST') {
          status = { ...empty, openaiProjectKey: { status: 'invalid', key: '…1234' } };
          return route.fulfill({ status: 400, json: { error: 'OpenAI refused this project key.' } });
        }
        return route.fulfill({ json: status.openaiProjectKey });
      }
      if (url.pathname !== '/api/setup' || route.request().method() !== 'GET') return route.continue();
      await route.fulfill({ json: { ...base, ...status } });
    });
    const setup = page.locator('#view-setup');
    const finish = setup.getByRole('button', { name: 'Meet your Chief of Staff' });
    const checkLayout = async label => {
      const area = setup.locator('.setup-connections');
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 });
        for (const scale of [1, 2]) {
          const problems = await area.evaluate((el, scale) => {
            for (const px of [12, 14, 16, 20, 24]) el.style.setProperty('--fs-' + px, px * scale + 'px');
            const tooSmall = [...el.querySelectorAll('button, input, summary')].filter(control => {
              const { width, height } = control.getBoundingClientRect();
              return width > 0 && (width < 44 || height < 44);
            });
            return { overflow: el.scrollWidth > el.clientWidth, small: tooSmall.map(b => b.textContent) };
          }, scale);
          assert.deepEqual(problems, { overflow: false, small: [] }, `${label}: ${width}px, ${scale}x`);
        }
        await area.evaluate(el => el.removeAttribute('style'));
      }
    };
    const shot = async label => {
      await page.evaluate(() => Promise.allSettled(document.getAnimations()
        .filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished)));
      if (!process.env.SHOTS) return;
      for (const [width, height] of [[390, 844], [1280, 800]]) {
        await page.setViewportSize({ width, height });
        for (const colorScheme of ['light', 'dark']) {
          await page.emulateMedia({ colorScheme });
          await page.screenshot({ path: path.join(process.env.SHOTS, `${label}-${width}-${colorScheme}.png`) });
        }
      }
      await page.setViewportSize({ width: 390, height: 844 });
    };
    await page.goto(srv.base, { waitUntil: 'domcontentloaded' });
    await finish.waitFor();
    assert.ok(await finish.isDisabled());
    assert.ok(await setup.getByRole('heading', { name: 'Choose one model connection' }).isVisible());
    assert.ok(await setup.getByText(reason).isHidden());
    assert.ok(await setup.getByRole('button', { name: 'Sign in with Google' }).isHidden());
    await shot('choose');
    await checkLayout('choose');
    await setup.getByText('Unavailable connections').press('Enter');
    await setup.getByText(reason).waitFor();
    const name = setup.getByLabel('Chief of Staff name (optional)');
    await name.fill('Ada');
    await setup.getByRole('button', { name: 'Use an API key instead' }).click();
    await setup.locator('#claude-key-form input').fill('fixture-key');
    await setup.locator('#claude-key-form').getByRole('button', { name: 'Save' }).click();
    await setup.getByText('…9876').waitFor();
    assert.ok(await finish.isEnabled());
    assert.equal(await name.inputValue(), 'Ada');
    assert.ok(await finish.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    const working = { ...empty, modelReady: true, openaiProjectKey: { status: 'ready', key: '…1234' } };
    status = working;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await setup.getByText('Connected (…1234)').waitFor();
    assert.ok(await finish.isEnabled());
    assert.ok(await setup.getByLabel('Chief of Staff name (optional)').isVisible());
    assert.ok(await setup.getByText('Sign in to Claude').isHidden());
    assert.ok(await setup.getByText('Not connected', { exact: true }).isHidden());
    const timezone = setup.getByRole('heading', { name: 'Time zone' });
    assert.ok(await timezone.isHidden());
    await setup.getByText('More options', { exact: true }).press('Enter');
    await timezone.waitFor();
    await setup.getByText('More options', { exact: true }).press('Space');
    const more = setup.getByText('Other connections', { exact: true });
    assert.ok((await finish.boundingBox()).y < (await more.boundingBox()).y);
    await shot('ready');
    await checkLayout('ready');
    await more.press('Space');
    await setup.getByRole('button', { name: 'Sign in to Claude' }).waitFor();
    assert.ok(await setup.getByRole('button', { name: 'Add connection' }).isVisible());
    await setup.getByRole('button', { name: 'Verify key' }).click();
    await setup.getByText('OpenAI refused this project key.').waitFor();
    await setup.getByText('Key rejected (…1234)').waitFor();
    assert.ok(await finish.isDisabled(), 'losing the only working connection disables the next step');
    status = { ...empty, claude: { ...empty.claude, error: 'Could not check Claude.' } };
    await page.reload({ waitUntil: 'domcontentloaded' });
    await setup.getByText('Could not check Claude.').waitFor();
    assert.ok(await finish.isDisabled(), 'an inconclusive check cannot override modelReady=false');
    status = { ...working, openaiProjectKey: { status: 'invalid', key: '…4321' }, claude: { loggedIn: true } };
    await page.reload({ waitUntil: 'domcontentloaded' });
    await setup.getByText('Key rejected (…4321)').waitFor();
    assert.ok(await finish.isEnabled(), 'one rejected key does not block the working connection');

    status = { ...working, done: true, chiefNameAsked: true };
    await page.goto(srv.base + '/?existing#setup', { waitUntil: 'domcontentloaded' });
    await setup.getByRole('button', { name: 'Back to your bots' }).waitFor();
    assert.equal(await setup.locator('#chief-name').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await srv.stop();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
