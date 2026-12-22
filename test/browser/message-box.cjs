// Optional browser check of the message box (public/message-box.js) in a group's chat and a shared room's:
//   NODE_PATH=<directory containing playwright> node test/browser/message-box.cjs
// A group's text and file wait for it while another group is open, and are back in the box, with the reason above it,
// after a send that failed; a shared room takes no files, and its failed message is back in its own chat alone. The
// Chief's and a bot's chat: chat-drafts.cjs, failed-send.cjs, quote.cjs and message-waits.cjs. The front door is played
// by the check. Scratch data and fake Claude only.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, makeBot } = require('../helpers');

const NOTE = "Not sent: can't reach botdot. Your message is still here.";

(async () => {
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const members = [(await makeBot(srv, { name: 'Coder' })).id, (await makeBot(srv, { name: 'Tester' })).id];
    const group = async (name) => (await srv.api('/group-chats', { method: 'POST', body: { name, members } })).data.id;
    const dev = await group('Dev'), ops = await group('Ops');
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // ---------- groups ----------
    const open = (hash) => page.evaluate((h) => { location.hash = h; }, hash);
    const form = page.locator('#view-group form.composer');
    const inGroup = async (id) => { await open(`#group/${id}`); await page.locator(`#view-group[data-group="${id}"]`).waitFor(); };
    const holds = async (box, text, files) => {
      assert.equal(await box.locator('textarea').inputValue(), text);
      assert.equal(await box.locator('.file-chip.ready').count(), files);
    };
    await page.goto(`${srv.base}/#group/${dev}`);
    await form.waitFor();
    await form.locator('textarea').fill('Ship it');
    await form.locator('input[name=files]').setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
    await form.locator('.file-chip.ready').waitFor();
    await inGroup(ops);
    await holds(form, '', 0);
    await inGroup(dev);
    await holds(form, 'Ship it', 1);
    const sends = [];
    let down = true;
    await page.route(`**/api/group-chats/${dev}/messages`, (route) => { sends.push(route.request().postDataJSON()); return down ? route.abort() : route.continue(); });
    await form.locator('.send-btn').click();
    await form.locator('.send-note', { hasText: NOTE }).waitFor();
    await holds(form, 'Ship it', 1);
    down = false;
    await form.locator('.send-btn').click();
    await page.locator('#group-thread .bubble.from-me', { hasText: 'Ship it' }).first().waitFor();
    await holds(form, '', 0);
    assert.equal(sends.length, 2);
    assert.deepEqual(sends[1], sends[0], 'the same message, with its key and its file');

    // ---------- shared rooms ----------
    const room = (id, name) => ({ id: id.repeat(32), name, created: '2026-10-22T10:00:00Z', by: 'me', members: [{ account: 'me' }], bots: [], invites: [], last: null });
    const rooms = [room('a', 'Trip'), room('b', 'Books')];
    let away = true;
    const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/front-door/**', (route) => {
      const url = route.request().url();
      if (url.endsWith('/events')) return route.abort();
      if (!url.includes('/messages')) return json(route, { rooms, invites: [] });
      if (route.request().method() === 'GET') return json(route, { messages: [], more: false });
      if (away) return route.abort();
      return json(route, { message: { id: 'm1', at: '2026-10-22T12:00:00Z', account: 'me', bot: null, text: route.request().postDataJSON().text, mentions: [], kind: 'text' } }, 201);
    });
    await page.evaluate(() => setRoomsOn(true, 'me'));
    const box = page.locator('#view-rooms form.composer');
    const inRoom = async (r) => { await open(`#rooms/${r.id}`); await page.locator('#room-name', { hasText: r.name }).waitFor(); };
    await inRoom(rooms[0]);
    assert.equal(await box.locator('.attach-btn').count(), 0, 'no files in a shared room');
    await box.locator('textarea').fill('For the trip alone');
    let fail;
    const asked = new Promise((resolve) => { fail = resolve; });
    await page.route(`**/front-door/rooms/${rooms[0].id}/messages`, async (route) => {
      if (route.request().method() === 'GET' || !away) return route.fallback();
      await asked;
      return route.abort();
    });
    await box.locator('.send-btn').click();
    await inRoom(rooms[1]);
    fail();
    await page.locator('.toast', { hasText: NOTE }).first().waitFor();
    assert.equal(await box.locator('textarea').inputValue(), '', "not in another room's box");
    await inRoom(rooms[0]);
    assert.equal(await box.locator('textarea').inputValue(), 'For the trip alone');
    assert.equal(await box.locator('.send-note').textContent(), NOTE);
    away = false;
    await box.locator('.send-btn').click();
    await page.locator('#room-thread', { hasText: 'For the trip alone' }).waitFor();
    assert.equal(await box.locator('textarea').inputValue(), '');
    assert.deepEqual(errors, []);
    console.log("PASS: a group's text and file wait for it and come back after a failed send, sent once more as the same message; a shared room's failed message is back in its own chat alone.");
  } finally {
    await browser?.close();
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
