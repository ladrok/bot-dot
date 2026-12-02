// Optional browser check that a chat read back up stays on what is read when a reply lands: node test/browser/chat-keeps-reading.cjs
// A bot's own chat, and a project team's chat in the column: the owner scrolls up, a reply lands and the chat draws its
// rows again, and the row being read stays where it was (within 4 px). A chat at its end still ends at its end.
// WebKit (the Mac app, Safari) resets the scroll of a box whose rows are parsed again with innerHTML, Chromium does not,
// so it is run in WebKit where Playwright has it (BROWSER=webkit), else Chromium; CHROME_PATH picks Chromium.
// Scratch data and fake Claude only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const playwright = require('playwright');
const { startServer, makeBot, seedRuns, writeData, sleep } = require('../helpers');
const { shortName } = require('../../public/mentions.js');

const engine = playwright[process.env.BROWSER || 'chromium'];
const launch = () => engine.launch({ headless: true, ...(process.env.CHROME_PATH && engine === playwright.chromium ? { executablePath: process.env.CHROME_PATH } : {}) });
const para = (n, w) => Array.from({ length: n }, (_, i) => `- **Point ${i + 1}:** ${w} and some more words to make the line wrap across the column.`).join('\n');

// The row at the top of the view is what the owner reads: which one it is (the rows before the new reply keep their
// places) and how far below the top of the chat it stands.
const reading = (thread, rows) => thread.evaluate((t, sel) => {
  const top = t.getBoundingClientRect().top;
  const all = [...t.querySelectorAll(sel)];
  const i = all.findIndex((el) => el.getBoundingClientRect().bottom > top + 40);
  return { i, at: Math.round(all[i].getBoundingClientRect().top - top) };
}, rows);
// The same row after the redraw (the rows are new elements).
const where = (thread, rows, i) => thread.evaluate((t, [sel, i]) => {
  const row = t.querySelectorAll(sel)[i];
  return row ? Math.round(row.getBoundingClientRect().top - t.getBoundingClientRect().top) : null;
}, [rows, i]);
const gap = (thread) => thread.evaluate((t) => Math.round(t.scrollHeight - t.scrollTop - t.clientHeight));

async function botChat() {
  let srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const bot = await makeBot(srv, { name: 'Quotz' });
    await srv.stop();
    seedRuns(srv, bot, [{ prompt: 'q', result: 'Some text here. '.repeat(40), times: 8 }]);
    srv = await startServer({ dir: srv.dir });
    fs.writeFileSync(path.join(srv.dir, 'fake', 'result.txt'), 'The servers are fine.');
    browser = await launch();
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    const thread = page.locator('#bot-thread');
    const reply = async (said) => {
      srv.hold();
      await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Check the servers' } });
      const rec = await srv.nextRun(() => true, 'a run');
      srv.unhold();
      srv.release(rec);
      await page.waitForFunction((s) => [...document.querySelectorAll('#bot-thread .bubble')].filter((b) => b.textContent.includes(s)).length >= 1, said, { timeout: 15000 });
      await sleep(800);
    };

    await page.goto(`${srv.base}/#bot/${bot.id}`);
    await thread.locator('.bubble').first().waitFor();
    await sleep(1500);

    // Read 500 px up from the end; a reply lands.
    await thread.evaluate((t) => { t.scrollTop = Math.max(0, t.scrollHeight - t.clientHeight - 500); });
    const mark = await reading(thread, '.bubble-row');
    await reply('The servers are fine.');
    const now = await where(thread, '.bubble-row', mark.i);
    assert.ok(now !== null && Math.abs(now - mark.at) < 4, `bot chat: what the owner reads stays in place (${mark.at} -> ${now})`);
    assert.ok(await gap(thread) > 300, `bot chat: it stays up, not taken to the end (${await gap(thread)})`);

    // At its end, the next reply keeps it at its end.
    await thread.evaluate((t) => { t.scrollTop = t.scrollHeight; });
    await sleep(300);
    fs.writeFileSync(path.join(srv.dir, 'fake', 'result.txt'), 'All the servers are still fine.');
    await reply('All the servers are still fine.');
    assert.ok(await gap(thread) < 4, `bot chat: at its end it ends at its end (${await gap(thread)})`);
    console.log(`bot chat: ok (${process.env.BROWSER || 'chromium'})`);
  } finally {
    await browser?.close();
    srv.unhold?.();
    await srv.stop();
  }
}

async function teamChat() {
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const unseen = (await srv.api('/whats-new')).data.entries;
    if (unseen.length) await srv.api('/whats-new/seen', { method: 'POST', body: { id: unseen[0].id } });
    const bots = [];
    for (const [i, name] of ['Infra Admin', 'Task Keeper', 'Claude Coder'].entries()) bots.push(await makeBot(srv, { name, color: ['#d4a24a', '#3f8f6a', '#888888'][i] }));
    await srv.api('/company', { method: 'POST', body: { start: 'qwotz.app' } });
    await srv.api('/company', { method: 'PATCH', body: { name: 'Qwotz Development' } });
    const team = (await srv.api('/company/teams', { method: 'POST', body: { name: 'Qwotz Dev', bots: bots.map((b) => b.id), lead: bots[0].id } })).data.teams[0];
    const c = { ...(await srv.api('/company')).data.company, board: undefined };
    writeData(path.join(srv.data, 'company.json'), { ...c, phase: 'running', startedAt: new Date(Date.now() - 86_400_000).toISOString(), objectives: [], todos: [] });
    // A member writes its reply in pieces (the streamed() fixture of fake-claude.js): the text, and how it comes.
    const stream = (name, text, opts = {}) => {
      fs.writeFileSync(path.join(srv.out, `result-${shortName(name)}.txt`), text);
      fs.writeFileSync(path.join(srv.out, `stream-${shortName(name)}.json`), JSON.stringify({ chunk: 40, everyMs: 15, endMs: 300, ...opts }));
    };

    browser = await launch();
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })).newPage();
    await page.goto(`${srv.base}/#company`);
    await page.locator(`[data-cf-team-chat="${team.id}"]`).first().click({ timeout: 20000 });
    await page.locator('#group-name', { hasText: 'Qwotz Dev' }).waitFor();
    const thread = page.locator('#group-thread');
    const send = async (text) => { await page.locator('#view-group textarea').fill(text); await page.locator('#view-group textarea').press('Enter'); };
    const replies = () => page.locator('#group-thread [data-reply]').count();
    const settled = async () => {
      await page.waitForFunction(() => !document.querySelector('#group-thread [data-draft]'), null, { timeout: 30000 });
      await sleep(800);
    };

    // History: one long reply, at the end.
    stream('Infra Admin', 'Round 0. ' + para(14, 'The webhook exists on the live account.'));
    await send('Is the webhook there?');
    await page.waitForFunction(() => document.querySelectorAll('#group-thread [data-reply]').length >= 1, null, { timeout: 60000 });
    await settled();

    // The next reply is written slowly; the owner scrolls up 300 px to read while it comes, and it lands.
    const before = await replies();
    stream('Infra Admin', 'Round 1. ' + para(14, 'Prod answers at that address with a 400.'), { chunk: 20, everyMs: 40 });
    await send('Are we sure the webhook is there?');
    await page.waitForSelector('#group-thread [data-draft]', { timeout: 30000 });
    await sleep(600);
    await thread.evaluate((t) => { t.scrollTop = Math.max(0, t.scrollHeight - t.clientHeight - 300); });
    const mark = await reading(thread, '.g-items > *');
    await page.waitForFunction((n) => document.querySelectorAll('#group-thread [data-reply]').length > n, before, { timeout: 60000 });
    await sleep(1000);
    const now = await where(thread, '.g-items > *', mark.i);
    assert.ok(now !== null && Math.abs(now - mark.at) < 4, `team chat: what the owner reads stays in place (${mark.at} -> ${now})`);
    await settled();

    // At its end, the next reply keeps it at its end.
    await thread.evaluate((t) => { t.scrollTop = t.scrollHeight; });
    await sleep(300);
    const again = await replies();
    stream('Infra Admin', 'Round 2. ' + para(10, 'Confirmed on the live account.'), { chunk: 20, everyMs: 40 });
    await send('And now?');
    await page.waitForFunction((n) => document.querySelectorAll('#group-thread [data-reply]').length > n, again, { timeout: 60000 });
    await settled();
    assert.ok(await gap(thread) < 4, `team chat: at its end it ends at its end (${await gap(thread)})`);
    console.log(`team chat: ok (${process.env.BROWSER || 'chromium'})`);
  } finally {
    await browser?.close();
    await srv.stop();
  }
}

(async () => {
  await botChat();
  await teamChat();
  console.log('chat-keeps-reading: ok');
})().catch((e) => { console.error(`chat-keeps-reading: ${e.stack || e.message}`); process.exit(1); });
