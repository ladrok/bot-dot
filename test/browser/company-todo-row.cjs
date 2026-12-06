// Optional browser check of what a to-do row says (#1887): node test/browser/company-todo-row.cjs
// The chip is the due day, late in words, a repeating item's too, with the repeat as a small mark named "Repeats …";
// "Working" only for an item its bot recorded it is doing (`doing`, #1890); "Sent" for one it was sent to; who added, edited and ticked
// an item is one muted line; the tick is named by its item's text, Delete by the item, the head says who it is for; the
// filters are a group of buttons with aria-pressed (no tabs); the rhythm buttons say which is on; and the Add button says
// that it sends the bot to work, or starts it on a day. Scratch data only.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, writeData, heldRun } = require('../helpers');

async function run(name, viewport, extra, browser) {
  const srv = await startServer();
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const lead = await makeBot(srv, { name: 'Demo', color: '#1d9e75' });
    const books = await makeBot(srv, { name: 'Bookkeeper', color: '#378add' });
    assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'fernhill.app' } })).status, 201);
    const c = (await srv.api('/company')).data.company;
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const at = new Date().toISOString();
    const todo = (id, text, more = {}) => ({ id, text, done: false, at, by: 'you', ...more });
    writeData(path.join(srv.data, 'company.json'), {
      ...c, board: undefined, phase: 'running', startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      teams: [{ id: 't1', name: 'Sales', color: '#34c759', bots: [lead.id, books.id], lead: lead.id }],
      todos: [
        todo('r1', 'Water the plants', { due: day(-7), repeat: { every: 'week', days: [new Date(Date.now() - 7 * 864e5).getDay()] } }),
        todo('r2', 'Call Mia', { bot: lead.id, due: day(0), started: day(0), doing: { by: lead.id, since: at } }),
        todo('r3', 'Plan the launch', { bot: lead.id, due: day(0) }),
        todo('r4', 'Order paper', { due: day(3) }),
        todo('r5', 'Chief wrote this', { by: 'chief', bot: books.id, textBy: 'chief' }),
        todo('r6', 'A bot asked', { by: books.id }),
        todo('r7', 'Finished by the bot', { done: true, doneBy: books.id, doneAt: new Date(Date.now() - 2 * 3_600_000).toISOString() }),
        todo('r8', 'Sent but idle', { bot: books.id, started: day(0) }),
      ],
    });
    await heldRun(srv, lead, 'Working on something else.');

    const page = await (await browser.newContext({ viewport, colorScheme: 'dark', ...extra })).newPage();
    await page.addInitScript(() => localStorage.setItem('botdot.projectChat', 'hidden'));
    const errors = [];
    page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
    await page.goto(`${srv.base}/#company`);
    const row = (text) => page.locator('.cf-todo', { hasText: text });
    await row('Water the plants').waitFor({ timeout: 20000 });

    // ---- the chip: a late repeating item shows its lateness in words, and a mark says that it repeats ----
    const chipOf = (text) => row(text).locator('.cf-chip').innerText();
    assert.match(await chipOf('Water the plants'), /^Late · /, `${name}: a week-old repeating item reads Late, with its day`);
    const mark = row('Water the plants').locator('.cf-rep');
    assert.match(await mark.getAttribute('aria-label'), /^Repeats /, `${name}: the repeat is named`);
    assert.equal(await row('Order paper').locator('.cf-rep').count(), 0, `${name}: no mark on an item that does not repeat`);

    // ---- Working only for what the bot recorded it is doing (ADR 286), Sent for what was sent ----
    assert.equal(await chipOf('Call Mia'), 'Working', `${name}: the bot said it is doing it`);
    assert.notEqual(await chipOf('Plan the launch'), 'Working', `${name}: the bot runs, but not for this item: its day`);
    assert.equal(await chipOf('Plan the launch'), 'Today');
    assert.equal(await chipOf('Sent but idle'), 'Sent', `${name}: sent and not running`);
    assert.doesNotMatch(await chipOf('Order paper'), /Late|Working|Sent/);

    // ---- who added, edited and ticked it ----
    assert.equal(await row('Chief wrote this').locator('.cf-by').innerText(), 'Edited by the Chief', `${name}: edited comes before added`);
    assert.equal(await row('A bot asked').locator('.cf-by').innerText(), 'Added by Bookkeeper');
    assert.equal(await row('Order paper').locator('.cf-by').count(), 0, `${name}: the owner's own item says nothing`);

    // ---- the controls are named by their item ----
    const tick = row('Order paper').locator('input[type=checkbox]');
    const text = row('Order paper').locator('.cf-row-text');
    const textId = await text.getAttribute('id');
    assert.equal(await tick.getAttribute('aria-labelledby'), textId, `${name}: the tick is labelled by the item's text`);
    assert.equal(await row('Order paper').locator('.cf-del').getAttribute('aria-label'), 'Delete Order paper');
    assert.equal(await row('Call Mia').locator('.cf-who').getAttribute('aria-label'), 'For Demo');
    assert.equal(await row('Order paper').locator('.cf-who').getAttribute('aria-label'), 'For you');
    const names = await page.evaluate(() => [...document.querySelectorAll('.cf-todo .cf-del')].map((b) => b.getAttribute('aria-label')));
    assert.equal(new Set(names).size, names.length, `${name}: no two Delete buttons are named alike`);

    // ---- the filters: a group of buttons, none a tab ----
    assert.equal(await page.locator('.cf-filters[role=tablist], .cf-filters [role=tab]').count(), 0, `${name}: no tabs without a tab panel`);
    assert.equal(await page.locator('.cf-filters').getAttribute('role'), 'group');
    assert.equal(await page.locator('[data-cf-filter="all"]').getAttribute('aria-pressed'), 'true');
    await page.locator('[data-cf-filter="done"]').click();
    await page.locator('[data-cf-filter="done"][aria-pressed="true"]').waitFor();
    assert.equal(await page.locator('[data-cf-filter="all"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await row('Finished by the bot').locator('.cf-by').innerText(), 'Ticked by Bookkeeper · 2h ago', `${name}: Done says who ticked and when`);
    assert.equal(await row('Finished by the bot').locator('.cf-who, .sr-only').first().count(), 1);
    await page.locator('[data-cf-filter="all"]').click();
    await page.locator('[data-cf-filter="all"][aria-pressed="true"]').waitFor();

    // ---- the When menu says which rhythm is on ----
    await row('Water the plants').locator('.cf-chip').click();
    await page.locator('.cf-when-menu [data-cf-edit-rhythm="week"][aria-pressed="true"]').waitFor();
    assert.equal(await page.locator('.cf-when-menu [data-cf-edit-rhythm=""]').getAttribute('aria-pressed'), 'false');
    await page.keyboard.press('Escape');

    // ---- the Add button says that it sends the bot to work, or starts it on a day ----
    const go = page.locator('[data-cf-add-go]');
    assert.equal(await go.innerText(), 'Add');
    await page.locator('#cf-add input').fill('@Demo write the report');
    assert.equal(await go.innerText(), 'Send to Demo', `${name}: "@Bot text" names the bot as it is typed`);
    await page.locator('#cf-add input').fill('plain words');
    assert.equal(await go.innerText(), 'Add');
    await page.locator('[data-cf-who]').click();
    await page.locator('.cf-add-wrap [data-cf-pick]', { hasText: 'Bookkeeper' }).click();
    assert.equal(await go.innerText(), 'Send to Bookkeeper', `${name}: the Who pick does too`);
    await page.locator('[data-cf-when]').click();
    await page.locator('.cf-add-wrap [data-cf-due]').fill(day(4));
    await page.locator('.cf-add-wrap [data-cf-due]').dispatchEvent('change');
    assert.match(await go.innerText(), /^Add · starts Bookkeeper on /, `${name}: a later day starts it then`);
    const wide = await go.boundingBox();
    const form = await page.locator('#cf-add').boundingBox();
    assert.ok(wide.x + wide.width <= form.x + form.width + 1, `${name}: the label stays inside the row`);

    assert.deepEqual(errors, [], `${name}: no page errors`);
    await page.context().close();
  } finally {
    srv.unhold?.();
    await srv.stop();
  }
}

(async () => {
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    await run('wide', { width: 1440, height: 1000 }, {}, browser);
    await run('phone', { width: 390, height: 844 }, { hasTouch: true, isMobile: true }, browser);
    console.log('company-todo-row: ok');
  } finally {
    await browser?.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
