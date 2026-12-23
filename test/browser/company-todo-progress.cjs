// Optional browser check of a to-do's progress (#1890, ADR 286) and of a late to-do on the calendar: node test/browser/company-todo-progress.cjs
// "Working" on a row is what the bot recorded (`doing`), a note stands under the text as plain text (markup is shown as typed), and a
// result is a tap target: a file opens in Files, a card is scrolled to on the board, a run opens. The calendar's tile lists a late
// to-do first, "Late since …", in the late tone; its own day keeps it as it was, and the month marks today's copy. Scratch data only.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, writeData, seedRuns } = require('../helpers');

async function run(name, viewport, extra, browser) {
  const srv = await startServer();
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const books = await makeBot(srv, { name: 'Bookkeeper', color: '#378add' });
    assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'fernhill.app' } })).status, 201);
    const c = (await srv.api('/company')).data.company;
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const at = new Date().toISOString();
    const [run] = seedRuns(srv, books, [{}]);
    const todo = (id, text, more = {}) => ({ id, text, done: false, at, by: 'you', ...more });
    writeData(path.join(srv.data, 'company.json'), {
      ...c, board: undefined, phase: 'running', startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      teams: [{ id: 't1', name: 'Sales', color: '#34c759', bots: [books.id], lead: books.id }],
      todos: [
        todo('p1', 'Reconcile March', { bot: books.id, doing: { by: books.id, since: at }, note: 'Waiting for the <b>API</b> key', noteBy: books.id }),
        todo('p2', 'Idle but running', { bot: books.id, due: day(0) }),
        todo('p3', 'Write the report', { bot: books.id, done: true, doneAt: at, doneBy: books.id, result: { kind: 'file', ref: 'reports/q3.md' } }),
        todo('p4', 'Build the card', { bot: books.id, result: { kind: 'card', ref: 'k1' } }),
        todo('p5', 'Audit the books', { bot: books.id, result: { kind: 'run', ref: run } }),
        todo('p6', 'Call the bank', { due: day(-3) }),
      ],
    });
    writeData(path.join(srv.data, 'project-cards.json'), { [c.id]: [{ id: 'k1', ask: 'Open issues', title: 'Open issues', state: 'ready', at, answers: [], apps: [], body: { show: 'number', value: '12' }, triedAt: at }] });
    srv.hold();
    await srv.api(`/bots/${books.id}/run`, { method: 'POST', body: { prompt: 'Something else' } }); // the bot runs, but not for p2

    const page = await (await browser.newContext({ viewport, colorScheme: 'dark', ...extra })).newPage();
    await page.addInitScript(() => localStorage.setItem('botdot.projectChat', 'hidden'));
    const errors = [];
    page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
    await page.goto(`${srv.base}/#company`);
    const row = (text) => page.locator('.cf-todo', { hasText: text });
    await row('Reconcile March').waitFor({ timeout: 20000 });

    // ---- Working is what the bot recorded ----
    assert.equal(await row('Reconcile March').locator('.cf-chip').innerText(), 'Working', `${name}: recorded as doing`);
    assert.equal(await row('Idle but running').locator('.cf-chip').innerText(), 'Today', `${name}: its bot runs something else: not Working`);

    // ---- the note is plain text under the item ----
    const note = row('Reconcile March').locator('.cf-note');
    assert.equal(await note.innerText(), 'Waiting for the <b>API</b> key', `${name}: markup is shown as typed`);
    assert.equal(await row('Reconcile March').locator('.cf-note b').count(), 0, `${name}: nothing was made of it`);
    assert.equal(await row('Idle but running').locator('.cf-note').count(), 0);

    // ---- a result is a tap target ----
    const card = row('Build the card').locator('.cf-result');
    assert.equal(await card.innerText(), 'Open issues');
    assert.equal(await card.getAttribute('aria-label'), 'Open Open issues');
    await card.click();
    assert.equal(await page.locator('[data-pc-card="k1"]').count(), 1, `${name}: the card is on the board`);
    assert.doesNotMatch(await page.locator('body').innerText(), /not on the board/, `${name}: the tap found it`);
    await page.waitForFunction(() => { const r = document.querySelector('[data-pc-card="k1"]').getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }, null, { timeout: 5000 }); // scrolled to it
    const runBtn = row('Audit the books').locator('.cf-result');
    assert.equal(await runBtn.innerText(), 'Run');
    await runBtn.click();
    await page.waitForFunction((id) => state.view === 'runs' && state.selectedRun === id, run, { timeout: 10000 });
    await page.evaluate(() => setView('company'));
    await row('Reconcile March').waitFor();
    await page.locator('[data-cf-filter="done"]').click();
    const file = row('Write the report').locator('.cf-result');
    assert.equal(await file.innerText(), 'q3.md', `${name}: a file by its name`);
    await file.click();
    await page.waitForFunction(() => document.body.classList.contains('files-open'), null, { timeout: 10000 });
    await page.evaluate(() => Files.close());
    await page.locator('[data-cf-filter="all"]').click();

    // ---- a late to-do on the calendar ----
    // The calendar tile leaves the to-dos to the To-do card while that is on the board: here it stands alone.
    await srv.api('/company', { method: 'PATCH', body: { board: ['calendar'] } });
    const tile = page.locator('.cf-cal');
    await tile.locator('.cf-cal-row', { hasText: 'Call the bank' }).waitFor({ timeout: 20000 });
    const late = tile.locator('.cf-cal-row.late', { hasText: 'Call the bank' });
    assert.equal(await late.count(), 1, `${name}: listed once, in the late tone`);
    assert.match(await late.locator('.cf-cal-when').innerText(), /^Late since /);
    assert.equal(await tile.locator('.cf-cal-next .cf-cal-row').first().innerText().then((t) => t.includes('Call the bank')), true, `${name}: late first`);
    const when = await late.locator('.cf-cal-when').boundingBox();
    const box = await tile.boundingBox();
    assert.ok(when.x + when.width <= box.x + box.width + 1, `${name}: the words stay inside the tile`);
    await tile.locator('.cf-cal-day.today').click();
    await page.locator('.cf-month-cell.today').waitFor();
    const picked = page.locator('.cf-month-day .cf-cal-row.late', { hasText: 'Call the bank' });
    await picked.waitFor();
    assert.equal(await page.locator('.cf-month-day .cf-cal-row', { hasText: 'Call the bank' }).count(), 1, `${name}: once on today`);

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
    console.log('company-todo-progress: ok');
  } finally {
    await browser?.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
