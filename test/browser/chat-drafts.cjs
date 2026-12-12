// A draft follows its chat, including a file uploaded before the switch.
const { startServer, makeBot } = require('../helpers');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const srv = await startServer();
  const browser = await chromium.launch();
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const dir = path.join(srv.data, 'chief');
    fs.mkdirSync(dir, { recursive: true });
    for (const id of ['work', 'holidays']) {
      const at = new Date().toISOString();
      const messages = [{ role: 'user', text: 'Question about ' + id, at }, { role: 'chief', text: 'This is ' + id, at }];
      fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify({ id, title: id, createdAt: at, updatedAt: at, messages }));
    }
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const bot = await makeBot(srv, { name: 'Planner' });
    const other = await makeBot(srv, { name: 'Reader' });
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await p.route('**/api/chief/chats/work?*', async route => { await held; await route.continue(); });
    await p.goto(srv.base + '/#chief/work');
    const box = p.locator('#view-chief form.composer');
    await box.waitFor();
    assert.equal(await box.evaluate(form => form.inert), true);
    release();
    await p.locator('#chat-thread[data-chat=work]').waitFor();
    const attach = async form => {
      await form.locator('textarea').fill('About work');
      await form.locator('input[name=files]').setInputFiles({ name: 'client.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 demo') });
      await form.locator('.file-chip.ready').waitFor();
    };
    const draft = async (form, present) => {
      assert.equal(await form.locator('textarea').inputValue(), present ? 'About work' : '');
      assert.equal(await form.locator('.file-chip.ready').count(), present ? 1 : 0);
    };
    const chief = p.locator('#view-chief form.composer');
    await attach(chief);
    for (const id of ['holidays', 'work']) {
      await p.locator('[data-recent=' + id + ']').click();
      await p.locator('#chat-thread[data-chat=' + id + ']').waitFor();
      await draft(chief, id === 'work');
    }
    // A second choice in Previous chats supersedes a slow switch, even when it is the current chat.
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    await p.route('**/api/chief/chats/holidays?*', async route => { await pending; await route.continue(); });
    const previous = async () => {
      if (!await p.locator('#chief-chats-row').isVisible()) await p.locator('#chief-settings').click();
      if (!await p.locator('#chief-chats').isVisible()) await p.locator('#chief-chats-row summary').click();
    };
    await previous();
    const requested = p.waitForRequest('**/api/chief/chats/holidays?*');
    await p.locator('#chief-chats [data-chat=holidays]').click();
    await requested;
    await previous();
    const back = p.waitForResponse('**/api/chief/chats/work?*');
    await p.locator('#chief-chats [data-chat=work]').click();
    await back;
    const late = p.waitForResponse('**/api/chief/chats/holidays?*');
    finish();
    await (await late).finished();
    await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await p.locator('#chat-thread').getAttribute('data-chat'), 'work');
    await draft(chief, true);
    await p.locator('#chief-new').click();
    await draft(chief, false);
    const form = p.locator('#view-bot form.composer');
    await p.locator('[data-contact="' + bot.id + '"]').first().click();
    await attach(form);
    for (const target of [other, bot]) {
      await p.locator('[data-contact="' + target.id + '"]').first().click();
      await p.locator('#view-bot[data-bot="' + target.id + '"]').waitFor();
      await draft(form, target === bot);
    }
  } finally {
    await browser.close();
    await srv.stop();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
