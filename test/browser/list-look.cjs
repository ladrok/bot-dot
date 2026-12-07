// Optional browser check of the list's rows and Home (#397, #635, ADR 283): NODE_PATH=<directory containing playwright> node test/browser/list-look.cjs
// Six bots (two pinned, three categories) and a Board of four tiles. At 1440px the list stands beside Home: Home shows a
// large number per tile, Needs you as its first tab with a card and Decline and Allow, and each row of the list a head, a
// name and one status line (#664): what it does while it works, Needs you, unread, Done, Couldn't finish or Idle, each
// in its colour. The categories stand one under the other. On a phone (390px) the home keeps its numbers, two a row,
// never scrolling sideways, and the Chief's field is at the bottom. SHOTS=<folder> keeps a picture of each. Scratch data
// and the stand-in Claude only; the states a run would give are set on the page.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot } = require('../helpers');

(async () => {
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const bot = async (name, more) => { const b = await makeBot(srv, { name }); await srv.api(`/bots/${b.id}`, { method: 'PUT', body: more }); return b; };
    const news = await bot('News Monitor', { pinned: 1 });
    const home = await bot('Home Helper', { pinned: 2 });
    const inbox = await bot('Inbox Triage', { group: 'Daily' });
    const plan = await bot('Weekly Planner', { group: 'Daily' });
    const recipe = await bot('Recipe Finder', { group: 'Home' });
    const watch = await bot('Server Watch', { group: 'Tech' });
    const add = async (body) => { const r = await srv.api('/dashboard/tiles', { method: 'POST', body }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
    const temp = await add({ kind: 'value', title: 'Living room', section: 'Home', bot: home.id, unit: '°C' });
    for (const v of [20.7, 20.8, 21, 21.2, 21.1, 21.4, 21.5]) await srv.asChief(`/dashboard/tiles/${temp.id}/value`, { method: 'PUT', body: { value: v } });
    await add({ kind: 'value', title: 'Heating', section: 'Home', bot: home.id, value: 'Eco until 17:00' });
    await add({ kind: 'custom', title: 'Disk', section: 'Server', bot: home.id, value: { used: 62 }, face: [{ type: 'kpi', bind: 'value.used', unit: '%', max: 100, spark: false, change: false }] });
    const mail = await add({ kind: 'value', title: 'Unread mail', section: 'Today', bot: home.id });
    for (const v of [9, 11, 10, 12, 14]) await srv.asChief(`/dashboard/tiles/${mail.id}/value`, { method: 'PUT', body: { value: v } });
    await srv.api('/dashboard/refresh', { method: 'POST' });

    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: false }); };
    await page.goto(srv.base);
    await page.waitForFunction(() => typeof setView === 'function' && state.bots?.length === 6 && state.dash);
    // What runs and cards would give: News Monitor at work for two minutes, Home Helper asking for an OK, two unread
    // replies for Inbox Triage, Weekly Planner done.
    const set = () => page.evaluate(({ news, home, inbox, plan, watch, recipe }) => {
      const b = (id) => state.bots.find((x) => x.id === id);
      Object.assign(b(news), { running: true, state: 'working' });
      Object.assign(b(watch), { running: true, state: 'working' });
      openingLines.sync([{ chat: `bot:${news}`, runId: 'r1', text: 'Reading 14 feeds' }, { chat: `bot:${watch}`, runId: 'r4', text: 'Running a command' }]);
      Object.assign(b(inbox), { unread: 2 });
      const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
      state.runs = [{ id: 'r1', botId: news, status: 'running', startedAt: ago(2) }, { id: 'r4', botId: watch, status: 'running', startedAt: ago(1) }, { id: 'r6', botId: recipe, status: 'error', startedAt: ago(40) }, { id: 'r2', botId: plan, status: 'success', result: 'Week planned, page kept up to date', startedAt: ago(30) }, { id: 'r3', botId: inbox, status: 'success', result: '14 new emails: 2 need an answer', startedAt: ago(90) }];
      state.asks = [{ id: 'a1', kind: 'permission', permission: 'reboot', what: { label: 'reboot the router', hint: 'restart the router' }, botId: home, bot: { id: home, name: 'Home Helper', color: b(home).color } }];
      renderContacts();
      showNeeds();
    }, { news: news.id, home: home.id, inbox: inbox.id, plan: plan.id, watch: watch.id, recipe: recipe.id });
    await set();

    await page.evaluate(() => setView('home'));
    await page.locator('#view-home .home-card').first().waitFor();
    assert.equal(await page.locator('#view-home .home-tile').count(), 4, 'one large number per tile');
    assert.deepEqual((await page.locator('#view-home .home-card .what > span').allInnerTexts()), ['Living room', 'Heating', 'Disk', 'Unread mail']);
    assert.equal(await page.locator('#view-home .home-card .kit-spark').count(), 2, 'the values with their recent values have a sparkline');
    assert.equal(await page.locator('#view-home .home-card .kit-bar').count(), 1, 'the disk its bar');
    assert.equal(await page.locator('#view-home .home-tile [data-open-keeper]').count(), 0, 'no button under a tile: the tile itself acts');
    assert.equal(await page.locator('#home-tab-needs .count').innerText(), '1', 'Needs you, with how many wait');
    assert.match(await page.locator('#home-panel .need-card').innerText().then((t) => t.replace(/\s+/g, ' ')), /Home Helper.*reboot the router.*Decline.*Allow/, 'its card: who asks, what for, Decline and Allow');
    assert.equal(await page.locator('#contacts [data-nav="needs"] .count').innerText(), '1', 'the list\'s Needs you row counts it too');
    const st = async (name) => { const el = page.locator(`#contacts .contact[title^="${name}"] .key-st`); return [(await el.getAttribute('class')).replace('key-st ', ''), await el.innerText()]; };
    assert.deepEqual(await st('News Monitor'), ['working', 'Reading 14 feeds…']);
    assert.deepEqual(await st('Home Helper'), ['needs', 'Needs you']);
    assert.deepEqual(await st('Inbox Triage'), ['unread', '2 unread']);
    assert.deepEqual(await st('Weekly Planner'), ['done', 'Done']);
    assert.deepEqual(await st('Recipe Finder'), ['failed', "Couldn't finish"]);
    assert.equal(await page.locator('#contacts .contact[data-contact="chief"] .key-st').count(), 0, 'the Chief\'s row has its name and the dots of its new replies, no status line');
    assert.equal(await page.locator('#contacts .key-dot').count(), 0, 'no dot on a head');
    const colour = (name) => page.locator(`#contacts .contact[title^="${name}"] .key-st`).evaluate((el) => getComputedStyle(el).color);
    assert.equal(await colour('News Monitor'), await colour('Inbox Triage'), 'muted words, the state\'s colour in its dot (#724)');
    assert.notEqual(await colour('News Monitor'), await colour('Home Helper'), 'Needs you keeps its colour');
    const dot = (name) => page.locator(`#contacts .contact[title^="${name}"] .key-st`).evaluate((el) => getComputedStyle(el, '::before').backgroundColor);
    assert.notEqual(await dot('News Monitor'), await dot('Inbox Triage'), 'each state in its dot\'s colour');
    const left = async (name) => (await page.locator(`#contacts .contact[title^="${name}"]`).boundingBox()).x;
    assert.equal(await left('Inbox Triage'), await left('Server Watch'), 'one list: every row at the same left edge');
    assert.ok((await page.locator('#contacts .contact[title^="Server Watch"]').boundingBox()).y > (await page.locator('#contacts .contact[title^="Inbox Triage"]').boundingBox()).y, 'the categories one under the other');
    await shot('home-wide');
    await page.evaluate((id) => setView('bot', id), watch.id); // the open one's row is marked, and its chat is the main panel
    await page.waitForTimeout(500);
    await set();
    assert.equal(await page.locator('#contacts .contact.active').getAttribute('title'), 'Server Watch');
    await shot('chat-wide');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => showList());
    await page.waitForTimeout(300);
    await set();
    assert.equal(await page.locator('#kp-phone-board .kp-card').count(), 4);
    const strip = await page.locator('#kp-phone-board .kp-board-line').evaluate((el) => [el.scrollWidth, el.clientWidth]);
    assert.ok(strip[0] <= strip[1], 'the numbers wrap, nothing scrolls sideways');
    assert.match(await page.locator('#kp-phone-needs').innerText(), /Home Helper/);
    assert.match(await page.locator('#kp-chief').innerText(), /Chief of Staff/);
    await shot('home-phone');
    assert.deepEqual(errors, []);
    console.log("ok: Home's numbers and Needs you, the list's status lines, wide and on a phone");
  } finally {
    await browser?.close();
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
