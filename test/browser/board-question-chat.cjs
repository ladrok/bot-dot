// A question on the Board can arrive before the chat's run list catches up (#2169).
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { startServer, makeBot, writeData, heldRun } = require('../helpers');

(async () => {
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    for (const e of (await srv.api('/whats-new')).data.entries) {
      await srv.api('/whats-new/seen', { method: 'POST', body: { id: e.id } });
    }
    const bot = await makeBot(srv, { name: 'Writer' });
    const manager = await makeBot(srv, { name: 'Manager' });
    writeData(path.join(srv.data, 'company.json'), {
      id: 'launch', name: 'Launch', phase: 'running', lead: manager.id, bots: [bot.id, manager.id], board: ['work', 'blockers'],
      todos: [{ id: 'one', text: 'Write the first draft', bot: bot.id }],
    });
    srv.reply('Which title should I use?\n[[choices: Garden | Park]]');
    const active = await heldRun(srv, bot, 'Write the announcement');
    browser = await (process.env.WEBKIT ? webkit : chromium).launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const width = Number(process.env.WIDTH) || 1280;
    const page = await browser.newPage({ viewport: { width, height: 800 }, colorScheme: process.env.SCHEME || 'light' });
    page.setDefaultTimeout(45_000);
    await page.goto(`${srv.base}/#company`, { waitUntil: 'domcontentloaded' });
    const chat = page.locator('#view-bot');
    await page.locator('[data-cf-ov="work"]').getByText('Write the first draft', { exact: true }).waitFor();
    const { data: runs } = await srv.api('/runs');
    let replyRequested;
    await page.exposeFunction('holdQuestionReply', () => new Promise((resolve) => { replyRequested(resolve); }));
    await page.evaluate(({ runs, id }) => {
      const fetchPage = window.fetch.bind(window);
      window.fetch = async (input, ...args) => {
        const url = new URL(input, location.origin);
        if (url.pathname === '/api/runs') {
          const botId = url.searchParams.get('botId');
          return Response.json(botId ? runs.filter((r) => r.botId === botId) : runs);
        }
        if (url.pathname === `/api/runs/${id}` && !await window.holdQuestionReply()) {
          return Response.json({ error: 'Run not found' }, { status: 404 });
        }
        return fetchPage(input, ...args);
      };
    }, { runs, id: active.run.id });
    srv.unhold();
    srv.release(active.rec);
    await srv.finished(active.run.id);
    await page.evaluate(() => ProjectOverview.refresh(state.company, true));

    const text = 'Which title should I use?';
    const question = page.locator('[data-cf-needs] .po-row').filter({ hasText: text });
    const thread = chat.locator('.chat-thread');
    const openQuestion = async () => {
      const read = new Promise((resolve) => { replyRequested = resolve; });
      await question.getByRole('button', { name: /Writer/ }).click();
      assert.equal(new URL(page.url()).hash, `#bot/${bot.id}`, 'the question opens its chat while the reply is loading');
      await chat.getByRole('heading', { name: 'Writer', level: 2 }).waitFor();
      assert.equal(await thread.getByText(text, { exact: true }).count(), 0);
      const missingRead = new Promise((_, reject) => {
        AbortSignal.timeout(10_000).addEventListener('abort', () => reject(new Error('The chat did not ask for the reply')));
      });
      return Promise.race([read, missingRead]);
    };
    const go = async (hash) => {
      await page.evaluate((ref) => { location.hash = ref; }, hash);
      await page.waitForURL((url) => url.hash === hash);
    };

    const late = await openQuestion();
    await go(`#bot/${manager.id}`);
    await chat.getByRole('heading', { name: 'Manager', level: 2 }).waitFor();
    const sent = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/runs/${active.run.id}`);
    late(true);
    await sent;
    assert.equal(new URL(page.url()).hash, `#bot/${manager.id}`, 'a late reply leaves the new chat in place');
    await page.evaluate(() => { location.hash = '#company'; });

    const missing = await openQuestion();
    missing(false);
    // The failed jump leaves the chat available and the composer usable.
    await chat.locator('textarea').fill('I can still write here');
    assert.equal(new URL(page.url()).hash, `#bot/${bot.id}`);
    await page.evaluate(() => { location.hash = '#company'; });

    const found = await openQuestion();
    found(true);
    await thread.locator('.found').getByText(text, { exact: true }).waitFor();
    assert.equal(new URL(page.url()).hash, `#bot/${bot.id}`);
    assert.equal(await chat.locator('textarea').inputValue(), 'I can still write here');
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `board-question-chat-${width}.png`) });
    console.log('Board question opens its chat while the reply loads');
  } finally { srv.unhold(); await browser?.close(); await srv.stop(); }
})().catch((err) => { console.error(err); process.exitCode = 1; });
