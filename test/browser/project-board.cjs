// Optional browser check of the board's pieces (#780): node test/browser/project-board.cjs [shots dir]
// A new project's home is its title, its "..." menu and Add card; a pick under the ask of a new card puts a piece on the
// board (To-do: the panel; the teams are rows under it, no piece, #838); Project settings have no Board row. A project made before shows every
// piece. Wide and phone. Scratch data only.
const { openProjectBoard, openProjectSettings } = require('../space-helpers');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, writeData, waitFor } = require('../helpers');

// "Add card" is the page's header button on a wide window and an item of its "..." menu on a phone.
async function addCard(page) {
  if (page.viewportSize().width > 1000) return page.locator('[data-pc-new]').click();
  await page.locator('[data-cf-head-more]').click();
  await page.locator('[data-head-add-card]').click();
}

const PIECES = ['days', 'goals', 'calendar', 'todo', 'files', 'work', 'blockers', 'replies'];

(async () => {
  const shots = process.argv[2] || null;
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const lead = await makeBot(srv, { name: 'Demo Scheduler', color: '#1d9e75' });
    assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'botdot.app' } })).status, 201);
    const c = (await srv.api('/company')).data.company;
    assert.deepEqual(c.board, ['needs', 'work', 'blockers', 'replies', 'files']); // what a new project starts with
    const write = (extra) => writeData(path.join(srv.data, 'company.json'), {
      ...c, phase: 'running', startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      teams: [{ id: 't1', name: 'Botdot', color: '#34c759', bots: [lead.id], lead: lead.id }], plan: { items: [{ text: 'Post the launch' }], approved: false }, ...extra,
    });
    const board = async () => (await srv.api('/company')).data.company.board;
    const picked = (page) => page.locator('[data-pc-piece]').evaluateAll((l) => l.map((b) => b.dataset.pcPiece));

    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    for (const [name, viewport] of [['wide', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 844 }]]) {
      const page = await (await browser.newContext({ viewport, colorScheme: 'dark' })).newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));

      write({ board: [] });
      await page.goto(`${srv.base}/#company`);
      await openProjectBoard(page);
      await page.locator('[data-pc-new]').waitFor({ state: 'attached', timeout: 20000 });
      assert.equal(await page.locator('.cf-day, .cf-line, .cf-goals, .cf-room, .cf-chief, .cf-new, .cf-cal, .cf-panel').count(), 0, 'nothing but Add card');
      if (shots) await page.screenshot({ path: path.join(shots, `${name}-empty.png`), fullPage: true });

      await addCard(page);
      // The teams are rows of keys under the board, never a piece (#838).
      assert.deepEqual(await picked(page), PIECES);
      if (shots) await page.screenshot({ path: path.join(shots, `${name}-picks.png`), fullPage: true });
      await page.locator('[data-pc-piece="todo"]').click();
      await page.locator('.cf-panel', { hasText: 'Post the launch' }).waitFor({ timeout: 10000 });
      assert.deepEqual(await board(), ['todo']);
      await addCard(page);
      assert.deepEqual(await picked(page), PIECES.filter((x) => x !== 'todo'));
      if (shots) await page.screenshot({ path: path.join(shots, `${name}-todo.png`), fullPage: true });

      if (name === 'wide') {
        // Settings have no Board row: the saved pieces stay as they are.
        await openProjectSettings(page);
        await page.locator('.ps-page').waitFor({ timeout: 10000 });
        assert.equal(await page.locator('[data-ps-piece]').count(), 0, 'no Board row');
        assert.deepEqual(await board(), ['todo']);
      }

      // A project made before #780 has no board: every piece, as it always had.
      write({ board: undefined });
      await page.goto(`${srv.base}/#company`);
      await openProjectBoard(page);
      await page.reload();
      await openProjectBoard(page);
      await page.locator('.cf-day').waitFor({ state: 'attached', timeout: 20000 }); // hidden on a phone, where the 90-day line shows the day (#839)
      assert.ok(await page.locator('.cf-panel').count());
      await addCard(page);
      assert.equal(await page.locator('[data-pc-piece]').count(), 0, 'nothing to add');
      assert.deepEqual(errors, []);
    }
    console.log('project-board: ok');
  } finally {
    if (browser) await browser.close();
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
