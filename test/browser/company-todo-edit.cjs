// Optional browser check of editing a to-do and of Undo (#1882): node test/browser/company-todo-edit.cjs
// An item's text, chip and head are the controls: the text opens a field (Enter saves only a change, Escape and Cancel
// restore, the focus survives a redraw), the chip a When menu with quick picks, the head the Who menu; each sends only
// what changed and never `by`. Ticking keeps the item drawn as "Done · Undo"; Delete hides it behind "Deleted · Undo"
// and sends nothing until the few seconds are over (Undo sends nothing at all, so the id stays); a card's Remove stands
// as "Removed · Undo" the same way. Scratch data only.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, writeData, waitFor } = require('../helpers');

async function run(name, viewport, extra, browser) {
  const srv = await startServer();
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const lead = await makeBot(srv, { name: 'Demo', color: '#1d9e75' });
    const other = await makeBot(srv, { name: 'Other', color: '#378add' });
    assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'fernhill.app' } })).status, 201);
    const c = (await srv.api('/company')).data.company;
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const at = new Date().toISOString();
    const todo = (id, text, more = {}) => ({ id, text, done: false, at, by: 'you', ...more });
    writeData(path.join(srv.data, 'company.json'), {
      ...c, board: undefined, phase: 'running', startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      teams: [{ id: 't1', name: 'Sales', color: '#34c759', bots: [lead.id, other.id], lead: lead.id }],
      todos: [
        todo('e1', 'Send the nubmers'),
        todo('e2', 'Call Mia', { bot: lead.id, due: '2099-01-01' }),
        todo('e3', 'Water the plants', { due: day(0), repeat: { every: 'day' } }),
        todo('e4', 'Delete me'),
        todo('e5', 'Tick me', { due: day(3) }),
        todo('e6', 'Reassign me', { due: '2099-01-01', bot: lead.id }),
      ],
    });
    writeData(path.join(srv.data, 'project-cards.json'), { [c.id]: [{ id: 'k1', ask: 'Stars', title: 'Stars', state: 'ready', at, answers: [], apps: [], body: { show: 'number', value: '7' } }] });
    const items = async () => (await srv.api('/company')).data.company.todos;
    const item = async (id) => (await items()).find((t) => t.id === id);

    const page = await (await browser.newContext({ viewport, colorScheme: 'dark', ...extra })).newPage();
    await page.addInitScript(() => localStorage.setItem('botdot.projectChat', 'hidden'));
    const errors = [];
    const sent = [];
    page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
    page.on('request', (r) => { if (/\/api\/company\/(todos|cards)\//.test(r.url()) && r.method() !== 'GET') sent.push([r.method(), new URL(r.url()).pathname.split('/').slice(3).join('/'), r.postData() ? JSON.parse(r.postData()) : null]); });
    await page.goto(`${srv.base}/#company`);
    const row = (text) => page.locator('.cf-todo, .cf-edit', { hasText: text });
    await row('Send the nubmers').waitFor({ timeout: 20000 });

    // ---- the text: a field in the row; Escape restores, Enter saves only a change, `by` is never sent ----
    await page.locator('[data-cf-edit-text="e1"]').click();
    assert.equal(await page.evaluate(() => document.activeElement?.closest('#cf-edit') !== null), true, `${name}: the field has the focus`);
    assert.equal(await page.locator('#cf-edit input').inputValue(), 'Send the nubmers');
    await page.locator('#cf-edit input').fill('half typed');
    await page.keyboard.press('Escape');
    await page.locator('#cf-edit').waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-cf-edit-text="e1"]').innerText(), 'Send the nubmers', `${name}: Escape restores the row`);
    assert.deepEqual(sent, [], `${name}: nothing was sent`);
    await page.locator('[data-cf-edit-text="e1"]').click();
    await page.locator('#cf-edit input').press('Enter');
    await page.locator('#cf-edit').waitFor({ state: 'detached' });
    assert.deepEqual(sent, [], `${name}: the same text sends nothing`);
    await page.locator('[data-cf-edit-text="e1"]').click();
    await page.locator('#cf-edit [data-cf-edit-cancel]').click();
    await page.locator('#cf-edit').waitFor({ state: 'detached' });
    await page.locator('[data-cf-edit-text="e1"]').click();
    await page.locator('#cf-edit input').fill('Send the numbers');
    await page.locator('#cf-edit input').press('Enter');
    await waitFor(async () => (await item('e1')).text === 'Send the numbers', { what: 'the new text' });
    assert.deepEqual(sent, [['PUT', 'todos/e1', { text: 'Send the numbers' }]], `${name}: only the text, no by`);
    assert.equal((await item('e1')).by, 'you');
    assert.equal((await item('e1')).textBy, undefined);
    sent.length = 0;

    // ---- the focus restore: a redraw while the field is open keeps what is typed and the focus ----
    await page.locator('[data-cf-edit-text="e1"]').click();
    await page.locator('#cf-edit input').fill('Send the numbers today');
    await srv.api('/company/todos', { method: 'POST', body: { text: `Added from elsewhere ${name}` } }); // the feed draws the page again
    await row(`Added from elsewhere ${name}`).waitFor({ timeout: 15000 });
    assert.equal(await page.locator('#cf-edit input').inputValue(), 'Send the numbers today', `${name}: what is typed is kept`);
    assert.equal(await page.evaluate(() => document.activeElement?.closest('#cf-edit') !== null), true, `${name}: and the focus`);
    await page.keyboard.press('Escape');
    await page.locator('#cf-edit').waitFor({ state: 'detached' });

    // ---- the chip: quick picks over the When menu; the empty spot too ----
    await page.locator('[data-cf-chip="e1"]').click();
    assert.deepEqual(await page.locator('.cf-quick button').allInnerTexts(), ['Tomorrow', 'Next week'], `${name}: an undated item offers Tomorrow and Next week`);
    await page.locator('[data-cf-quick="tomorrow"]').click();
    await waitFor(async () => (await item('e1')).due === day(1), { what: 'tomorrow' });
    assert.deepEqual(sent.at(-1), ['PUT', 'todos/e1', { due: day(1) }], `${name}: the due only`);
    await page.locator('[data-cf-chip="e1"]').click();
    // Next week is the Monday after today: on a Sunday it is tomorrow, which the item has, so it is not offered again.
    const sunday = new Date(`${day(0)}T12:00:00Z`).getUTCDay() === 0;
    assert.deepEqual(await page.locator('.cf-quick button').allInnerTexts(), [...(sunday ? [] : ['Next week']), 'No date']);
    await page.locator('[data-cf-quick="none"]').click();
    await waitFor(async () => (await item('e1')).due === undefined, { what: 'no date' });
    assert.deepEqual(sent.at(-1), ['PUT', 'todos/e1', { due: '' }]);
    await page.locator('[data-cf-chip="e3"]').click();
    assert.deepEqual(await page.locator('.cf-quick button').allInnerTexts(), ['Tomorrow', 'Next week', 'Stop repeating'], `${name}: a repeat can be stopped`);
    await page.locator('[data-cf-quick="stop"]').click();
    await waitFor(async () => (await item('e3')).repeat === undefined, { what: 'the repeat stopped' });
    assert.deepEqual(sent.at(-1), ['PUT', 'todos/e3', { repeat: null }]);
    assert.equal((await item('e3')).due, day(0), 'the day stays');
    // The date field of the menu: a day of its own.
    await page.locator('[data-cf-chip="e1"]').click();
    sent.length = 0;
    await page.locator('[data-cf-edit-due]').fill(day(5));
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(sent.length, 0, `${name}: a day filled in is not sent before Enter`);
    await page.keyboard.press('Enter');
    await waitFor(async () => (await item('e1')).due === day(5), { what: 'a picked day' });
    assert.deepEqual(sent.at(-1), ['PUT', 'todos/e1', { due: day(5) }]);
    assert.equal(sent.length, 1);

    // A day typed by keyboard: the field fires `change` on every digit (the year goes 0002, 0020, 0209, 2099), and none of
    // them may be sent, nor close the menu; Enter sends the whole day, once.
    // A day whose month and day are the same, so the order of the field's parts (it follows the browser's locale) does not matter.
    const typedDay = '2027-03-03';
    sent.length = 0;
    await page.locator('[data-cf-chip="e1"]').click();
    await page.locator('[data-cf-edit-due]').click({ position: { x: 6, y: 8 } }); // the first part of the field: the month
    await page.keyboard.type('03032027', { delay: 60 }); // the month and the day, then the year digit by digit
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(sent.length, 0, `${name}: nothing is sent while a day is typed`);
    assert.equal(await page.locator('.cf-when-menu').count(), 1, `${name}: the menu stays open while a day is typed`);
    assert.equal(await page.locator('[data-cf-edit-due]').inputValue(), typedDay);
    assert.equal((await item('e1')).due, day(5), 'the item keeps its day until the typed one is sent');
    await page.keyboard.press('Enter');
    await waitFor(async () => (await item('e1')).due === typedDay, { what: 'the typed day' });
    assert.deepEqual(sent, [['PUT', 'todos/e1', { due: typedDay }]], `${name}: one request with the whole day`);
    // Typed and then left: the focus going elsewhere sends it too (once).
    sent.length = 0;
    const leftDay = '2027-04-04';
    await page.locator('[data-cf-chip="e1"]').click();
    await page.locator('[data-cf-edit-due]').click({ position: { x: 6, y: 8 } });
    await page.keyboard.type('04042027', { delay: 60 });
    assert.equal(sent.length, 0);
    await page.locator('[data-cf-todo-head] h2').click(); // outside the menu: its blur, then the click that closes it
    await waitFor(async () => (await item('e1')).due === leftDay, { what: 'the typed day, sent as the menu closed' });
    assert.deepEqual(sent, [['PUT', 'todos/e1', { due: leftDay }]], `${name}: sent once as the menu closes`);
    assert.equal(await page.locator('.cf-when-menu').count(), 0);
    sent.length = 0;

    // ---- the head: the Who menu; the start line when a dated item of the owner's goes to a bot ----
    await page.locator('[data-cf-head="e5"]').click();
    await page.locator(`[data-cf-edit-pick="${other.id}"]`).click();
    await waitFor(async () => (await item('e5')).bot === other.id, { what: 'the bot' });
    assert.deepEqual(sent.at(-1), ['PUT', 'todos/e5', { bot: other.id }]);
    await waitFor(async () => /Other starts on it on that day/.test(await page.locator('#toast').innerText()), { what: `${name}: the start line, for a later day` });
    await page.locator('[data-cf-head="e6"]').click();
    await page.locator('[data-cf-edit-pick=""]').click();
    await waitFor(async () => (await item('e6')).bot === undefined, { what: 'back to the owner' });
    assert.deepEqual(sent.at(-1), ['PUT', 'todos/e6', { bot: '' }], `${name}: the owner is the bot ""`);
    assert.equal(sent.some(([, , body]) => body && 'by' in body), false, `${name}: by is never sent`);
    sent.length = 0;

    // ---- a tick stays a moment: "Done · Undo"; Undo ticks it off again ----
    await page.locator('[data-cf-todo="e4"]').click();
    await page.locator('[data-cf-undo-done="e4"]').waitFor();
    assert.match(await page.locator('[data-cf-todo-row="e4"]').innerText(), /Delete me\s+Done · Undo/, `${name}: struck through, with Done · Undo`);
    await waitFor(async () => (await item('e4')).done === true, { what: 'ticked at once' });
    await page.locator('[data-cf-undo-done="e4"]').click();
    await waitFor(async () => (await item('e4')).done === false, { what: 'ticked off again' });
    await page.locator('[data-cf-todo="e4"]').waitFor();
    assert.equal(await page.locator('[data-cf-undo-done]').count(), 0);
    // Not undone: it goes by itself after the few seconds.
    await page.locator('[data-cf-todo="e4"]').click();
    await page.locator('[data-cf-undo-done="e4"]').waitFor();
    await page.locator('[data-cf-todo-row="e4"]').waitFor({ state: 'detached', timeout: 9000 });
    await page.locator('[data-cf-todo="e4"]').waitFor({ state: 'detached' });
    assert.equal((await item('e4')).done, true);
    await srv.api('/company/todos/e4', { method: 'PUT', body: { done: false } }); // back for the Delete below
    await page.locator('[data-cf-todo="e4"]').waitFor();
    sent.length = 0;

    // ---- Delete: hidden at once behind "Deleted · Undo", the focus on Undo, nothing sent until the time is over ----
    await page.locator('[data-cf-del="e4"]').click({ force: true });
    await page.locator('[data-cf-undo-del="e4"]').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.cfUndoDel), 'e4', `${name}: the focus moves to Undo`);
    assert.match(await page.locator('[data-cf-undo-row="e4"]').innerText(), /Deleted · Undo/);
    assert.equal(await page.locator('[data-cf-todo="e4"]').count(), 0, `${name}: the row is gone from the list`);
    assert.deepEqual(sent, [], `${name}: nothing is sent while Undo stands`);
    await page.locator('[data-cf-undo-del="e4"]').click();
    await page.locator('[data-cf-todo="e4"]').waitFor();
    await page.waitForTimeout(500);
    assert.deepEqual(sent, [], `${name}: Undo sent nothing`);
    assert.equal(!!(await item('e4')), true, `${name}: the item and its id are still there`);
    await page.locator('[data-cf-del="e4"]').click({ force: true });
    await page.locator('[data-cf-undo-del="e4"]').waitFor();
    await waitFor(async () => !(await item('e4')), { what: 'the DELETE after the few seconds', timeout: 9000 });
    assert.deepEqual(sent, [['DELETE', 'todos/e4', null]], `${name}: one DELETE, after the hold`);
    await page.locator('[data-cf-undo-row="e4"]').waitFor({ state: 'detached' });
    sent.length = 0;

    // ---- a card's Remove: "Removed · Undo" where it was; Undo sends nothing ----
    if (name === 'wide') {
      await page.locator('[data-pc-menu="k1"]').click();
      await page.locator('[data-pc-remove="k1"]').click();
      await page.locator('[data-pc-undo="k1"]').waitFor();
      assert.match(await page.locator('[data-pc-card="k1"]').innerText(), /Removed · Undo/);
      assert.deepEqual(sent, [], 'nothing is sent while Undo stands');
      await page.locator('[data-pc-undo="k1"]').click();
      await page.locator('.pc-title', { hasText: 'Stars' }).waitFor();
      await page.waitForTimeout(500);
      assert.deepEqual(sent, [], 'Undo sent nothing');
      assert.equal((await srv.api('/company')).data.company.cards.length, 1);
      await page.locator('[data-pc-menu="k1"]').click();
      await page.locator('[data-pc-remove="k1"]').click();
      await waitFor(async () => (await srv.api('/company')).data.company.cards.length === 0, { what: 'the card removed after the hold', timeout: 9000 });
      assert.deepEqual(sent, [['DELETE', 'cards/k1', {}]]);
    }

    // ---- the touch target: the tick has a finger's size on a phone ----
    if (name === 'phone') {
      const box = await page.locator('.cf-check').first().boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44, `the tick's target is 44px, not ${box.width}x${box.height}`);
    }
    assert.deepEqual(errors, [], `${name}: no page errors`);
    await page.context().close();
  } finally {
    await srv.stop();
  }
}

(async () => {
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    await run('wide', { width: 1440, height: 1000 }, {}, browser);
    await run('phone', { width: 390, height: 844 }, { hasTouch: true, isMobile: true }, browser);
    console.log('company-todo-edit: ok');
  } finally {
    await browser?.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
