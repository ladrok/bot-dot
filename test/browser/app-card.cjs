// Optional browser check of an app card on the Board (ADR 353, #2225):
//   NODE_PATH=<directory containing playwright> node test/browser/app-card.cjs [shots dir]
// The real front door with the sandbox's own address and an account's real botdot server; the web page signed in on two
// devices. A to-do app (the page helper's botdot.load / save / onData) is an interactive page on the Board. The card
// draws it in a frame with scripts only and as high as the app says; an item added in it is kept, so it is there after a
// reload and on the other device at once; the menu opens the page full screen with the same data, asks about Reset,
// and Reset empties the app on both devices.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const passkey = require('../fixtures/soft-passkey');
const { startFrontDoor } = require('../front-door-helpers');
const { startServer, makeBot, freePort } = require('../helpers');

const KIT = path.join(__dirname, '..', '..', 'bot-skills', 'skills', 'pages', 'site-kit', 'kit');
const PAGE = `<!doctype html><meta charset="utf-8"><title>Groceries</title><link rel="stylesheet" href="kit/botdot-kit.css">
<div class="site" style="padding:16px"><input id="new" placeholder="Add an item"><button id="add">Add</button><ul id="list"></ul></div>
<script src="kit/botdot-kit.js"></script><script src="app.js"></script>`;
const APP = `
let items = [];
const draw = () => { document.getElementById('list').innerHTML = items.map((t) => '<li>' + botdot.esc(t) + '</li>').join(''); };
botdot.load().then((d) => { items = (d && d.items) || []; draw(); });
botdot.onData((d) => { items = (d && d.items) || []; draw(); });
document.getElementById('add').onclick = () => {
  const box = document.getElementById('new');
  if (!box.value) return;
  items.push(box.value); box.value = ''; draw(); botdot.save({ items });
};
`;

(async () => {
  const shots = process.argv[2] || null;
  const ann = await startServer({ account: 'ann' });
  const sitesPort = await freePort();
  const door = await startFrontDoor({ env: { FRONT_DOOR_ADMIN: 'ann', FRONT_DOOR_SITES_ORIGIN: `http://localhost:${sitesPort}`, FRONT_DOOR_SITES_PORT: String(sitesPort) } });
  let browser;
  try {
    fs.symlinkSync(path.dirname(ann.socket), path.join(door.sockets, 'ann'));
    const owner = door.browser();
    const key = passkey.create({ rpId: door.rpId, origin: door.origin });
    const options = await owner.post(`${door.firstLink.path}/options`, { name: 'ann' });
    assert.equal((await owner.post(door.firstLink.path, { name: 'ann', credential: key.register(options.data.publicKey) })).status, 201);
    await ann.api('/setup', { method: 'PUT', body: { done: true } });
    const bot = await makeBot(ann, { name: 'Ops', color: '#45c78e' });
    const pages = require('../../lib/pages').create(path.join(ann.dir, 'data'));
    pages.publish(bot.id, { title: 'Groceries', files: [
      { path: 'index.html', data: Buffer.from(PAGE) }, { path: 'app.js', data: Buffer.from(APP) },
      { path: 'kit/botdot-kit.js', data: fs.readFileSync(path.join(KIT, 'botdot-kit.js')) }, { path: 'kit/botdot-kit.css', data: fs.readFileSync(path.join(KIT, 'botdot-kit.css')) },
    ] });
    assert.equal((await owner.get(`/api/bots/${bot.id}/pages`)).status, 200);
    assert.equal((await ann.api(`/bots/${bot.id}/pages/groceries/board`, { method: 'PUT', body: { on: true } })).status, 200);

    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const [name, value] = owner.cookie().split('=');
    const device = async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
      await context.addCookies([{ name, value, url: door.origin, httpOnly: false }]);
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('dialog', (d) => d.accept());
      await page.goto(`${door.origin}/#dashboard`);
      await page.waitForFunction(() => state.dash?.tiles?.some((t) => t.kind === 'page' && t.app));
      return page;
    };
    const errors = [];
    const phone = await device();
    const card = phone.locator('#view-dashboard [data-app-tile]');
    await card.waitFor({ timeout: 20000 });
    assert.equal(await card.locator('iframe.app-frame').getAttribute('sandbox'), 'allow-scripts');
    assert.equal((await card.locator('.app-badge').innerText()).trim(), 'App');
    assert.match(await card.locator('.tile-title').innerText(), /Groceries/);
    const frame = phone.frameLocator('#view-dashboard iframe.app-frame');
    await frame.locator('#add').waitFor({ timeout: 20000 });
    const heightOf = () => card.locator('.app-wrap').evaluate((el) => el.getBoundingClientRect().height);
    // The page says how high it is: a new height, within limits, as items are added.
    const was = await heightOf();
    await frame.locator('#new').fill('milk');
    await frame.locator('#add').click();
    await frame.locator('li', { hasText: 'milk' }).waitFor();
    for (const t of ['eggs', 'bread', 'cheese', 'apples', 'tea', 'rice', 'coffee']) { await frame.locator('#new').fill(t); await frame.locator('#add').click(); }
    await phone.waitForFunction((h) => document.querySelector('#view-dashboard .app-wrap').getBoundingClientRect().height > h, was);
    if (shots) await phone.screenshot({ path: path.join(shots, 'app-card.png') });
    await phone.waitForTimeout(900); // the save goes a moment after the last
    const saved = (await owner.get(`/api/bots/${bot.id}/pages/groceries/data`)).data;
    assert.deepEqual(saved.data.items, ['milk', 'eggs', 'bread', 'cheese', 'apples', 'tea', 'rice', 'coffee']);

    // The same after a reload.
    await phone.reload();
    const again = phone.frameLocator('#view-dashboard iframe.app-frame');
    await again.locator('li', { hasText: 'coffee' }).waitFor({ timeout: 20000 });
    assert.equal(await again.locator('li').count(), 8);

    // And on another device, which is told when this one saves.
    const laptop = await device();
    const there = laptop.frameLocator('#view-dashboard iframe.app-frame');
    await there.locator('li', { hasText: 'coffee' }).waitFor({ timeout: 20000 });
    await there.locator('#new').fill('soap');
    await there.locator('#add').click();
    await again.locator('li', { hasText: 'soap' }).waitFor({ timeout: 20000 });
    assert.equal(await again.locator('li').count(), 9, 'the other device\'s save shows without a reload');

    // The menu: full screen shows the page with the same data; Reset asks, then empties it everywhere.
    await card.locator('[data-app-menu]').click();
    const items = await card.locator('.app-menu [role="menuitem"]').allInnerTexts();
    assert.deepEqual(items.map((s) => s.trim()), ['Open full screen', 'Change it…', 'Versions', 'Reset its data…', 'Remove from Board']);
    await card.locator('[data-app-do="full"]').click();
    const viewer = phone.locator('#doc-viewer');
    await viewer.locator('iframe.dv-site').waitFor();
    const full = phone.frameLocator('iframe.dv-site');
    await full.locator('li', { hasText: 'soap' }).waitFor({ timeout: 20000 });
    assert.ok(await viewer.evaluate((el) => el.classList.contains('full')), 'full screen');
    await viewer.locator('[data-dv="full"].btn').click();
    await phone.goto(`${door.origin}/#dashboard`);
    await phone.locator('#view-dashboard [data-app-tile]').waitFor();
    await phone.locator('#view-dashboard [data-app-tile] [data-app-menu]').click();
    await phone.locator('[data-app-do="reset"]').click();
    await phone.locator('#ask-first [data-ask-yes]').click();
    await phone.frameLocator('#view-dashboard iframe.app-frame').locator('li').first().waitFor({ state: 'detached', timeout: 20000 });
    await there.locator('li').first().waitFor({ state: 'detached', timeout: 20000 });
    assert.equal((await owner.get(`/api/bots/${bot.id}/pages/groceries/data`)).data.data, null);

    // Remove from Board takes the tile away, and the page stays.
    await phone.locator('#view-dashboard [data-app-tile] [data-app-menu]').click();
    await phone.locator('[data-app-do="remove"]').click();
    await phone.locator('#view-dashboard [data-app-tile]').waitFor({ state: 'detached', timeout: 20000 });
    assert.equal((await owner.get(`/api/bots/${bot.id}/pages`)).data.pages.length, 1);
    // (main's list.js asks for categoryNames before groups.js defines it, with or without this change: not what is checked here)
    assert.deepEqual(errors.filter((e) => !/categoryNames is not defined/.test(e)), []);
    console.log('PASS  app card in the browser');
  } finally {
    await browser?.close();
    await door.stop();
    await ann.stop();
    fs.rmSync(ann.dir, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
