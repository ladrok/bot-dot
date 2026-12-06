// Optional browser check of the board as a free canvas (#783, #821): node test/browser/project-layout.cjs [shots dir]
// A project never arranged keeps the flow, and a click on a tile still clicks. There is no Arrange button: the first
// drag stands every tile on the canvas where it stood, moves the dragged one and saves; dragging the goal onto the
// To-do slides the To-do down, a corner makes it bigger, the arrows move the focused tile and it keeps the focus when
// the page is drawn again with the saved layout (#1876); no two tiles overlap, on the page or on botdot, and a reload
// shows the same. Scratch data only.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, writeData, waitFor } = require('../helpers');
const B = require('../../public/board-canvas.js');

const clear = (l) => { for (const a of Object.keys(l)) for (const b of Object.keys(l)) if (a < b) assert.ok(!B.hits(l[a], l[b]), `${a} and ${b} overlap`); };

(async () => {
  const shots = process.argv[2] || null;
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    for (const e of (await srv.api('/whats-new')).data.entries) await srv.api('/whats-new/seen', { method: 'POST', body: { id: e.id } });
    const lead = await makeBot(srv, { name: 'Demo Scheduler', color: '#1d9e75' });
    writeData(path.join(srv.data, 'company.json'), {
      id: 'p1', name: 'Botdot', start: 'botdot.app', kind: 'site', phase: 'running', startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      teams: [{ id: 't1', name: 'Growth', color: '#34c759', bots: [lead.id], lead: lead.id }],
      objectives: [{ id: 'o1', name: 'Reach 100 active users', target: 100, current: 7 }],
      todos: [{ id: 'd1', text: 'Share the landing page link' }],
    });
    const layout = async () => (await srv.api('/company')).data.company.layout;
    const box = (page, id) => page.locator(`.bc-tile[data-tile="${id}"]`).boundingBox();
    // Resolves once botdot's answer to the next layout save has been drawn (Company.changed), the page drawn again with it.
    const answered = (page) => page.evaluate(() => { window.answered = new Promise((done) => { const was = Company.changed; Company.changed = (...a) => { Company.changed = was; const r = was(...a); done(); return r; }; }); });
    const answer = (page) => page.evaluate(() => window.answered);

    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const page = await (await browser.newContext({ viewport: { width: 1800, height: 1100 }, colorScheme: 'dark' })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.base}/#company`);
    const goal = page.locator('[data-cf-goal]');
    await goal.waitFor({ timeout: 20000 });
    await page.waitForFunction(() => Dock.docked(), null, { timeout: 20000 }); // the Chief's chat opens beside the page
    await page.waitForTimeout(800);
    assert.equal(await page.locator('.bc-tile').count(), 0, 'the flow until arranged');
    assert.equal(await layout(), undefined);

    assert.equal(await page.locator('[data-bc-arrange]').count(), 0, 'no Arrange button');
    // A click in the flow still clicks: the To-do's Done tab opens, and nothing is arranged.
    await page.locator('[data-cf-filter="done"]').click();
    await page.locator('[data-cf-filter="done"][aria-selected="true"]').waitFor({ timeout: 10000 });
    await page.locator('[data-cf-filter="all"]').click();
    assert.equal(await layout(), undefined, 'a click arranges nothing');

    // The first drag: the goal onto the To-do. Every tile stands on the canvas, the To-do slides down, all saved.
    const room = await goal.boundingBox();
    const todo = await page.locator('.cf-panel').boundingBox();
    await page.mouse.move(room.x + room.width / 2, room.y + room.height / 2);
    await page.mouse.down();
    await page.mouse.move(todo.x + room.width / 2 + 5, todo.y + room.height / 2 + 5, { steps: 8 });
    const ids = await page.locator('.bc-tile').evaluateAll((l) => l.map((t) => t.dataset.tile).sort());
    for (const id of ['days', 'goal:o1', 'work', 'todo', 'new-card']) assert.ok(ids.includes(id), `${id} on the canvas: ${ids}`);
    if (shots) await page.screenshot({ path: path.join(shots, 'wide-drag.png') });
    await answered(page);
    await page.mouse.up();
    await waitFor(async () => (await layout())?.['goal:o1']?.[1] > 300, { what: 'the goal moved' });
    assert.equal(await page.locator('[data-cf-filter="done"][aria-selected="true"]').count(), 0, 'the drop clicked nothing');
    await answer(page); // the page drew botdot's answer
    let l = await layout();
    assert.ok(l.todo[1] >= l['goal:o1'][1] + l['goal:o1'][3] || l.todo[0] >= l['goal:o1'][0] + l['goal:o1'][2], 'the To-do clear of the goal');
    clear(l);

    // The corner: bigger.
    const was = l['goal:o1'];
    const r = await box(page, 'goal:o1');
    await page.mouse.move(r.x + r.width - 4, r.y + r.height - 4);
    await page.mouse.down();
    await page.mouse.move(r.x + r.width + 60, r.y + r.height + 80, { steps: 6 });
    await page.mouse.up();
    await answered(page);
    await waitFor(async () => (await layout())['goal:o1'][3] > was[3], { what: 'the goal bigger' });
    await answer(page);
    l = await layout();
    assert.ok(l['goal:o1'][2] >= was[2]);
    clear(l);
    if (shots) await page.screenshot({ path: path.join(shots, 'wide-resize.png') });

    // The arrows move the focused tile, and it is still the focused one once botdot's answer has drawn the page again
    // with the new place in it (ADR 130, #1876).
    const placed = l['new-card'];
    const focused = () => page.evaluate(() => document.activeElement?.dataset?.tile || document.activeElement?.tagName);
    await page.waitForTimeout(600); // botdot's `project` event for the last save has drawn the page too
    await page.locator('.bc-tile[data-tile="new-card"]').focus();
    await answered(page);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await waitFor(async () => (await layout())['new-card'][0] !== placed[0], { what: 'moved by the keys' });
    await answer(page);
    assert.equal(await focused(), 'new-card', 'the tile moved by the arrows keeps the focus after the save');
    const moved = (await layout())['new-card'][0];
    await page.keyboard.press('ArrowRight'); // and the keys still work on it
    await waitFor(async () => (await layout())['new-card'][0] > moved, { what: 'moved again' });
    clear(await layout());

    // A save botdot refuses (#1884) goes back to botdot's board: the tile is drawn where botdot has it, not where it was moved.
    const held = (await layout())['new-card'];
    await page.route('**/api/company/layout*', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 400, json: { error: 'Refused fixture' } }) : r.continue()));
    await page.locator('.bc-tile[data-tile="new-card"]').focus();
    await page.keyboard.press('ArrowRight');
    await page.getByText('Refused fixture').waitFor({ timeout: 10000 });
    const scale = (await page.locator('.bc-wrap').boundingBox()).width / B.W;
    const wrapLeft = (await page.locator('.bc-wrap').boundingBox()).x;
    await waitFor(async () => Math.abs((await box(page, 'new-card')).x - wrapLeft - held[0] * scale) < 2, { what: 'the refused move taken back' });
    assert.deepEqual((await layout())['new-card'], held, 'botdot kept its own');
    await page.unroute('**/api/company/layout*');

    // A reload: the same places, and a click on a tile still clicks.
    await page.goto('about:blank');
    await page.goto(`${srv.base}/#company`);
    await page.locator('.bc-tile[data-tile="goal:o1"]').waitFor({ timeout: 20000 });
    const s = (await page.locator('.bc-wrap').boundingBox()).width / B.W;
    const after = await box(page, 'goal:o1');
    const kept = await layout();
    assert.ok(Math.abs(after.width - kept['goal:o1'][2] * s) < 2, 'drawn at its size');
    await page.locator('[data-cf-filter="done"]').click();
    await page.locator('[data-cf-filter="done"][aria-selected="true"]').waitFor({ timeout: 10000 });
    if (shots) await page.screenshot({ path: path.join(shots, 'wide-after.png') });

    // A phone reads the board as one column: test/browser/project-layout-phone.cjs (ADR 147).
    assert.deepEqual(errors, []);
    console.log('project-layout: ok');
  } finally {
    if (browser) await browser.close();
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
