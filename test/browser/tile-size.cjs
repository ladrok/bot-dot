// Optional browser check of changing, removing and resizing a Board tile on Home and on the Board's page (ADR 323, #2042):
// NODE_PATH=<directory containing playwright> node test/browser/tile-size.cjs
// At 1440px Home draws wide across two columns, big two columns and two rows, row across all; the pencil shows on hover
// and opens the ask under the tile, Enter sends it to the Chief, a right-click opens it too, and the trash removes the
// tile; dragging a tile's right edge, bottom edge or corner takes the nearest size and saves it (it is kept after a
// reload and the Board's page draws it too), Shift and the arrows step it, and so does the choice in the ask.
// A drag let go over its tile taps nothing, and its Esc opens nothing else. // SHOTS=<folder> keeps a picture of each. Scratch data and the stand-in Claude only.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, waitFor } = require('../helpers');

(async () => {
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const bot = await makeBot(srv, { name: 'Home Helper' });
    const add = async (title, size) => { const t = (await srv.api('/dashboard/tiles', { method: 'POST', body: { kind: 'note', title, bot: bot.id, size } })).data; await srv.asChief(`/dashboard/tiles/${t.id}/value`, { method: 'PUT', body: { value: title } }); return t; };
    const a = await add('Alpha', 'small');
    const b = await add('Bravo', 'wide');
    const c = await add('Charlie', 'big');
    const d = await add('Delta', 'row');
    const e = await add('Echo', 'small');
    const f = await add('Foxtrot', 'small');
    await srv.api('/dashboard/refresh', { method: 'POST' });

    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (x) => errors.push(x.message));
    const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };
    await page.goto(srv.base);
    await page.waitForFunction(() => typeof setView === 'function' && state.bots?.length === 1 && state.dash?.tiles?.length >= 6).catch(async (x) => { console.log(await page.evaluate(() => JSON.stringify({ bots: state.bots?.length, tiles: state.dash?.tiles?.length }))); throw x; });
    await page.locator('#contacts [data-nav="home"]').click();
    const home = (id) => page.locator(`#view-home [data-home-tile="${id}"]`).locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " home-tile ")]');
    await home(a.id).waitFor();
    await shot('home');

    // Home draws the sizes.
    const box = async (id) => home(id).boundingBox();
    const [ba, bb, bc, bd] = [await box(a.id), await box(b.id), await box(c.id), await box(d.id)];
    const grid = await page.locator('#view-home .home-tiles').boundingBox();
    assert.ok(bb.width > ba.width * 1.8 && bb.width < ba.width * 2.3, `wide is two columns: ${bb.width} vs ${ba.width}`);
    assert.ok(bc.width > ba.width * 1.8 && bc.height > bb.height + 40, `big is two columns and two rows: ${bc.width}x${bc.height} vs wide ${bb.width}x${bb.height}`);
    assert.ok(Math.abs(bd.width - grid.width) < 2, `row is the whole width: ${bd.width} vs ${grid.width}`);

    // The pencil on hover, the ask under the tile, Enter sends it to the Chief.
    const card = page.locator(`#view-home [data-home-tile="${a.id}"]`);
    const pen = card.locator('[data-tile-edit]');
    assert.equal(await pen.evaluate((el) => getComputedStyle(el).opacity), '0', 'the pencil hides until hover');
    await home(a.id).hover();
    await waitFor(async () => (await pen.evaluate((el) => getComputedStyle(el).opacity)) === '1', { what: 'the pencil on hover' });
    await pen.click();
    const pop = page.locator('.ask-pop');
    await pop.waitFor();
    const [tb, pb] = [await home(a.id).boundingBox(), await pop.boundingBox()];
    assert.ok(pb.y >= tb.y + tb.height && Math.abs(pb.x - tb.x) < 2, `under the tile: pop ${JSON.stringify(pb)} tile ${JSON.stringify(tb)}`);
    assert.equal(await pop.locator('textarea').evaluate((el) => el === document.activeElement), true);
    assert.equal(await pop.locator('[role=radio]').count(), 4);
    assert.equal(await pop.locator('[role=radio][aria-checked=true]').innerText(), 'Small');
    await page.keyboard.type('Show the date too');
    await shot('home-ask');
    srv.reply('On it.');
    await page.keyboard.press('Enter');
    await pop.waitFor({ state: 'detached' });
    await waitFor(async () => (await card.innerText()).includes('Sent to Chief of Staff'), { what: '"Sent to" on Home\'s card' });
    const turn = await srv.nextRun((x) => !!x.botdot, "the Chief's turn");
    assert.ok(JSON.stringify(turn).includes(`Board tile “Alpha” · id ${a.id} · bot Home Helper`));

    // A right-click opens it too; Esc closes it.
    await card.click({ button: 'right' });
    await pop.waitFor();
    await page.keyboard.press('Escape');
    await pop.waitFor({ state: 'detached' });

    // The choice in the ask resizes at once, and the pop stays under the tile.
    await card.click({ button: 'right' });
    await pop.waitFor();
    await pop.locator('[data-ask-size="wide"]').click();
    await waitFor(async () => (await srv.api('/dashboard')).data.tiles.find((t) => t.id === a.id).size === 'wide', { what: 'the size saved' });
    assert.ok((await box(a.id)).width > ba.width * 1.8, 'Home draws it wide');
    assert.equal(await pop.locator('[role=radio][aria-checked=true]').innerText(), 'Wide');
    await page.keyboard.press('ArrowRight');
    await waitFor(async () => (await srv.api('/dashboard')).data.tiles.find((t) => t.id === a.id).size === 'big', { what: 'the arrow chose the next' });
    await page.keyboard.press('Escape');
    await pop.waitFor({ state: 'detached' });
    await page.locator('#view-home [data-board-all]').click();
    await page.waitForSelector('#view-dashboard .dash-grid');
    assert.equal(await page.locator(`#view-dashboard [data-tile="${a.id}"]`).evaluate((el) => el.classList.contains('size-big')), true, 'the Board\'s page draws the size too');
    await page.locator('#contacts [data-nav="home"]').click();
    await home(a.id).waitFor();

    // Dragging the right edge of a small tile snaps it: the pointer moves across a column and a bit.
    await home(e.id).scrollIntoViewIfNeeded();
    const ec = await box(e.id);
    const edge = home(e.id).locator('[data-rz="e"]');
    assert.equal(await edge.evaluate((el) => getComputedStyle(el).cursor), 'ew-resize', 'the cursor says so');
    const eb = await edge.boundingBox();
    await page.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2);
    await page.mouse.down();
    await page.mouse.move(eb.x + eb.width / 2 + ec.width * 1.1, eb.y + eb.height / 2, { steps: 8 });
    assert.equal(await home(e.id).evaluate((el) => el.classList.contains('size-wide')), true, 'the tile takes the size as the pointer goes');
    await shot('home-drag');
    await page.mouse.up();
    await waitFor(async () => (await srv.api('/dashboard')).data.tiles.find((t) => t.id === e.id).size === 'wide', { what: 'the drag saved' });
    await page.reload();
    await page.waitForFunction(() => state.dash?.tiles?.length >= 6);
    await page.locator('#contacts [data-nav="home"]').click();
    await home(e.id).waitFor();
    assert.equal(await home(e.id).evaluate((el) => el.classList.contains('size-wide')), true, 'kept after a reload');

    // The corner: down and across makes a small one big.
    await home(f.id).scrollIntoViewIfNeeded();
    const fb = await box(f.id);
    const corner = home(f.id).locator('[data-rz="se"]');
    assert.equal(await corner.evaluate((el) => getComputedStyle(el).cursor), 'nwse-resize');
    const cb = await corner.boundingBox();
    await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2);
    await page.mouse.down();
    await page.mouse.move(cb.x + cb.width / 2 + fb.width * 1.1, cb.y + cb.height / 2 + fb.height * 1.1, { steps: 8 });
    await page.mouse.up();
    await waitFor(async () => (await srv.api('/dashboard')).data.tiles.find((t) => t.id === f.id).size === 'big', { what: 'the corner saved' });

    // Shift and an arrow on the focused tile; the focus stays on it.
    const del = page.locator(`#view-home [data-home-tile="${d.id}"]`);
    await del.scrollIntoViewIfNeeded();
    await del.focus();
    await page.keyboard.press('Shift+ArrowLeft');
    await waitFor(async () => (await srv.api('/dashboard')).data.tiles.find((t) => t.id === d.id).size === 'big', { what: 'Shift+Left: row to big' });
    await waitFor(async () => del.evaluate((el) => el === document.activeElement), { what: 'the focus kept on the tile' });
    await page.keyboard.press('Shift+ArrowLeft');
    await waitFor(async () => (await srv.api('/dashboard')).data.tiles.find((t) => t.id === d.id).size === 'wide', { what: 'and on to wide' });

    // The Board page has the edges too.
    await page.locator('#view-home [data-board-all]').click();
    await page.waitForSelector('#view-dashboard .dash-grid');
    const bt = page.locator(`#view-dashboard [data-tile="${b.id}"]`);
    await bt.waitFor();
    await bt.scrollIntoViewIfNeeded();
    const bbox = await bt.boundingBox();
    const bedge = bt.locator('[data-rz="e"]');
    const be = await bedge.boundingBox();
    await page.mouse.move(be.x + be.width / 2, be.y + be.height / 2);
    await page.mouse.down();
    await page.mouse.move(be.x + be.width / 2 - bbox.width / 2 - 20, be.y + be.height / 2, { steps: 8 });
    await page.mouse.up();
    await waitFor(async () => (await srv.api('/dashboard')).data.tiles.find((t) => t.id === b.id).size === 'small', { what: 'the Board page\'s drag saved' });
    await page.waitForTimeout(600);
    await shot('board');

    // Letting go of a drag over the tile is not a tap on it: not at the size it began with, and not after Esc.
    await page.evaluate(() => { window.__taps = 0; const tap = window.tapTile; window.tapTile = (t) => { window.__taps++; return tap(t); }; });
    const et = page.locator(`#view-dashboard [data-tile="${e.id}"]`);
    await et.scrollIntoViewIfNeeded();
    for (const esc of [false, true]) {
      const eh = await et.locator('[data-rz="e"]').boundingBox();
      await page.mouse.move(eh.x + eh.width / 2, eh.y + eh.height / 2);
      await page.mouse.down();
      await page.mouse.move(eh.x + eh.width / 2 - 40, eh.y + eh.height / 2, { steps: 4 });
      if (esc) await page.keyboard.press('Escape');
      await page.mouse.up();
      await page.waitForTimeout(150);
      assert.equal(await page.evaluate(() => window.__taps), 0, `the release of a drag${esc ? ' after Esc' : ''} taps nothing`);
    }
    assert.equal(await page.evaluate(() => state.view), 'dashboard', 'Esc dropped the drag and opened nothing');
    await et.click({ position: { x: 20, y: 20 } });
    assert.equal(await page.evaluate(() => window.__taps), 1, 'a click on the tile afterwards still taps it');
    await page.keyboard.press('Escape'); // the panel the tap opened
    await page.locator('#modal[open]').waitFor({ state: 'detached' });

    // The trash on Home removes the tile (after the question).
    await page.locator('#contacts [data-nav="home"]').click();
    await home(c.id).waitFor();
    await page.locator(`#view-home [data-home-tile="${c.id}"]`).click({ button: 'right' });
    await page.locator('.ask-pop [data-ask-rm]').click();
    await page.locator('#ask-first [data-ask-yes]').click(); // the page's own question: Remove “Charlie” from your Board?
    await waitFor(async () => (await srv.api('/dashboard')).data.tiles.every((t) => t.id !== c.id), { what: 'the tile removed' });
    await waitFor(async () => (await page.locator(`#view-home [data-home-tile="${c.id}"]`).count()) === 0, { what: 'gone from Home' });

    assert.deepEqual(errors, [], 'no page errors');
    console.log('tile-size browser check: ok');
  } finally {
    await browser?.close();
    srv.stop();
  }
})().catch((x) => { console.error(x); process.exit(1); });
