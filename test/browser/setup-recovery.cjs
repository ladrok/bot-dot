// Setup only opens the first conversation once the server confirms the save (#2270).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, makeBot } = require('../helpers');

async function freshAccount(browser, check) {
  const srv = await startServer({ env: { BOT_DOT_INTERVIEW: 'on' } });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, timezoneId: 'UTC' });
    page.setDefaultTimeout(60000);
    await check(page, srv);
    await page.close();
  } finally { await srv.stop(); }
}

const unavailable = { status: 503, json: { error: 'Server busy.' } };

async function readFails(page, srv) {
  await srv.api('/setup', { method: 'PUT', body: { timezone: 'Pacific/Honolulu' } });
  await page.route('**/api/setup*', route => route.fulfill(unavailable));
  await page.goto(srv.base + '/#setup', { waitUntil: 'commit' });
  const setup = page.locator('#view-setup');
  await setup.getByRole('alert').waitFor();
  assert.equal((await srv.api('/setup')).data.done, false);
  await page.unroute('**/api/setup*');
  const navigations = [];
  page.on('request', req => { if (req.isNavigationRequest()) navigations.push(req.url()); });
  await setup.getByRole('button', { name: 'Try again' }).click();
  const name = page.locator('#chief-name');
  await name.fill('Ada');

  // Refresh after a time zone change. Keep using the valid form while the read is down.
  await page.route('**/api/setup?fresh', route => route.fulfill(unavailable));
  await setup.getByText('More options', { exact: true }).click();
  await page.locator('#tz-use').click();
  await setup.getByRole('alert').waitFor();
  assert.ok(await name.isVisible(), 'a failed refresh keeps the last usable form');
  assert.equal(await name.inputValue(), 'Ada');
  await page.unroute('**/api/setup?fresh');
  await setup.getByRole('button', { name: 'Try again' }).click();
  await setup.getByRole('alert').waitFor({ state: 'hidden' });
  assert.equal(await name.inputValue(), 'Ada');
  await saveFails(page, srv);
  assert.deepEqual(navigations, [], 'retry stays in the same page');
}

async function saveFails(page, srv) {
  await page.route('**/api/setup', route => {
    const req = route.request();
    if (req.method() === 'PUT' && req.postDataJSON().done) {
      return route.fulfill(unavailable);
    }
    return route.continue();
  });
  const name = page.locator('#chief-name');
  await page.locator('#setup-done').click();
  const setup = page.locator('#view-setup');
  const error = setup.getByRole('alert');
  await error.or(page.locator('#view-chief:visible')).first().waitFor();
  assert.equal((await srv.api('/setup')).data.done, false);
  assert.ok(await name.isVisible(), 'Setup stays open after a failed save');
  assert.equal(await name.inputValue(), 'Ada');
  assert.match(await error.innerText(), /couldn't confirm/i);
  assert.ok(await setup.getByText(/test@example.com/).isVisible());
  assert.equal((await srv.api('/chief')).data.chats.length, 0);
  await page.unroute('**/api/setup');
  await setup.getByRole('button', { name: 'Try again' }).click();
  await firstQuestion(page, srv);
}

async function rejectedName(page, srv) {
  await makeBot(srv, { name: 'Ada' });
  await page.goto(srv.base, { waitUntil: 'commit' });
  const name = page.locator('#chief-name');
  await name.fill('Ada');
  await page.locator('#setup-done').click();
  await page.locator('#toast', { hasText: 'A bot is called Ada already.' }).waitFor();
  assert.equal((await srv.api('/setup')).data.done, false);
  assert.equal((await srv.api('/chief')).data.chats.length, 0);
  assert.equal(await name.inputValue(), 'Ada');
  assert.ok(await name.evaluate(el => el === document.activeElement));
  await name.fill('Alex');
  await page.locator('#setup-done').click();
  await page.locator('#view-chief').waitFor();
  const saved = (await srv.api('/setup')).data;
  assert.equal(saved.done, true);
  assert.equal(saved.chiefName, 'Alex');

  // Once configured, both ways out still work when Setup stops answering.
  await page.goto(srv.base + '/#setup');
  await page.locator('#setup-done').waitFor();
  await page.route('**/api/setup*', route => route.fulfill(unavailable));
  await page.locator('#setup-done').click();
  await page.locator('#view-chief').waitFor();
  await page.goto(srv.base + '/#setup');
  const setup = page.locator('#view-setup');
  await setup.getByRole('alert').waitFor();
  await setup.getByRole('button', { name: 'Back', exact: true }).click();
  await page.locator('.sidebar').waitFor();
}

async function lostReply(page, srv, loseCheck = false) {
  if (loseCheck) await srv.api('/setup', { method: 'PUT', body: { timezone: 'Pacific/Honolulu' } });
  let saves = 0;
  await page.route('**/api/setup', async route => {
    const req = route.request();
    if (req.method() === 'GET' && saves && loseCheck) return route.fulfill(unavailable);
    if (req.method() !== 'PUT' || !req.postDataJSON().done) return route.continue();
    saves++;
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.abort();
  });
  await page.goto(srv.base, { waitUntil: 'commit' });
  await page.locator('#chief-name').fill('Ada');
  await page.locator('#setup-done').dblclick();
  if (loseCheck) {
    await page.locator('#view-setup').getByRole('alert').waitFor();
    assert.equal((await srv.api('/setup')).data.done, true);
    await page.unroute('**/api/setup');
    // A successful refresh of the form can learn about that save before the owner retries.
    await page.locator('#view-setup').getByText('More options', { exact: true }).click();
    await page.locator('#tz-use').click();
    await page.locator('#chief-name').waitFor({ state: 'detached' });
    await page.locator('#setup-done').click();
  }
  await firstQuestion(page, srv);
  assert.equal(saves, 1, 'a double tap sends only one save');
}

async function firstQuestion(page, srv) {
  const question = page.locator('#chat-thread .bubble', { hasText: 'What do you do?' });
  await question.first().waitFor();
  assert.equal(await question.count(), 1);
  const setup = (await srv.api('/setup')).data;
  assert.equal(setup.done, true);
  assert.equal(setup.chiefName, 'Ada');
  const { chats } = (await srv.api('/chief')).data;
  assert.equal(chats.length, 1);
  const { messages } = (await srv.api('/chief/chats/' + chats[0].id)).data;
  assert.deepEqual(messages.map(m => m.interview), ['ask']);
}

(async () => {
  const browser = await chromium.launch();
  try {
    await freshAccount(browser, (page, srv) => lostReply(page, srv, true));
    await freshAccount(browser, readFails);
    await freshAccount(browser, rejectedName);
    await freshAccount(browser, lostReply);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
