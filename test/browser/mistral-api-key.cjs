// NODE_PATH=<directory containing playwright> SHOTS=<folder> node test/browser/mistral-api-key.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { fakeConnectedApp, startServer, makeBot, waitFor } = require('../helpers');
const { mistralProvider, first, second, rejected, modelId, answer, streamReply } = require('../fixtures/mistral-api-key');

(async () => {
  const mail = { recipient_email: 'fixture@example.invalid', subject: 'Mistral fixture approval', body: 'Synthetic message.' };
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  const upstream = await mistralProvider({ onChat(res, body) {
    if (body.messages.some(message => message.role === 'tool')) {
      streamReply(res, body.model, { text: 'I sent the synthetic message.' });
      return true;
    }
    if (body.messages.at(-1)?.content !== 'Send the synthetic message.') return false;
    streamReply(res, body.model, { tool: { name: 'connector_run', input: { app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: mail } } });
    return true;
  } });
  const srv = await startServer({ env: { ...app.env, BOT_DOT_REACH: 'local', BOT_DOT_VIBE_ENABLED: '1',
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
    await app.connect(srv);
    const bot = await makeBot(srv, { name: 'Job notes', connectors: ['gmail'] });
    await page.goto(`${srv.base}/#bot/${bot.id}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#bot-settings').click();
    await page.locator('#bs-model summary').click();
    await page.locator('#bot-form select[name=botModel]').selectOption(modelId);
    await waitFor(async () => (await srv.api(`/bots/${bot.id}`)).data.model === modelId, { what: 'the chosen Mistral model' });
    await page.goto(`${srv.base}/#bot/${bot.id}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#view-bot textarea').fill('Read the jobs.');
    await page.locator('#view-bot .send-btn').click();
    await page.locator('#bot-thread').getByText(answer).waitFor();

    await page.locator('#view-bot textarea').fill('Send the synthetic message.');
    await page.locator('#view-bot .send-btn').click();
    await waitFor(async () => (await srv.api('/asks')).data.some(card => card.kind === 'connector-action'), { what: 'the Vibe approval card' });
    await page.locator('#needs-open').click();
    const approval = page.locator('#view-needs .need-card').filter({ hasText: mail.subject });
    await approval.getByText(mail.recipient_email, { exact: true }).waitFor();
    const sentMail = () => app.executed.filter(entry => entry.action === 'GMAIL_SEND_EMAIL');
    assert.deepEqual(sentMail(), []);
    await approval.getByRole('button', { name: 'Allow once' }).click();
    await approval.waitFor({ state: 'hidden' });
    await page.goto(`${srv.base}/#bot/${bot.id}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#bot-thread').getByText('I sent the synthetic message.').waitFor();
    assert.deepEqual(sentMail(), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);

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
    app.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
