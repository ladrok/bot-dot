// Optional browser check of the Company's home (#672): node test/browser/company-floor.cjs [shots dir]
// A running company with three teams and a bot in no team: the header says its day, the objectives are charts, and each
// team is a chip (ADR 245). "@Bot text" in Add a task gives that bot the task. The To-do (#692): its filters, and a
// repeating task added with the picker comes back once ticked. A phone has the board in one column and the To-do under
// it. Team opens the teams, a row each (#838): its name, then its bots' keys with the lead first and crowned (none for a
// one-bot team), a bot at work says so on its key; the bot in no team is not there, and New team ends the rows. ⋯ on a
// row opens the team's settings with "Make lead"; "+" after its keys adds bots. Scratch data only.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, makeBot, writeData, waitFor } = require('../helpers');
const { unfoldTeams } = require('../helpers');
const { headItem } = require('../space-helpers');

(async () => {
  const shots = process.argv[2] || null;
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    const names = ['Sales Follow-up', 'Lead Finder', 'Outreach', 'Lead Scorer', 'Demo Booker', 'Support Triage', 'Billing Helper', 'Release Notes', 'Weekly Report'];
    const colors = ['#1d9e75', '#639922', '#378add', '#d4537e', '#1d9e75', '#e24b4a', '#7f77dd', '#7f77dd', '#ef9f27'];
    const bots = [];
    for (const [i, name] of names.entries()) bots.push(await makeBot(srv, { name, color: colors[i] }));
    const id = (name) => bots[names.indexOf(name)].id;
    assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'fernhill.app' } })).status, 201);
    const c = { ...(await srv.api('/company')).data.company, board: undefined }; // every piece on the board (#780)
    writeData(path.join(srv.data, 'company.json'), {
      ...c, phase: 'running', startedAt: new Date(Date.now() - 22 * 86_400_000).toISOString(),
      objectives: [{ id: 'o1', name: 'Paying teams', current: 23, target: 50, color: '#34c759' }, { id: 'o2', name: 'First support reply', current: 6, target: 4, color: '#ff7a45' }, { id: 'o3', name: 'Releases with notes', current: 3, target: 4, color: '#8e7cff' }],
      teams: [],
      todos: [{ id: 'd1', text: 'Review notes for v2.3', done: false, at: new Date().toISOString() }, { id: 'd2', text: 'Check the news about the launch and tell me what people say', due: '2099-01-01', done: false, at: new Date().toISOString() }],
    });
    // Made by the API, so each has its team chat, as an account's teams have.
    const team = {};
    const SALES = ['Sales Follow-up', 'Lead Finder', 'Outreach', 'Lead Scorer', 'Demo Booker'];
    for (const [name, members] of [['Sales', SALES], ['Support', ['Support Triage', 'Billing Helper']], ['Releases', ['Release Notes']]]) {
      const made = await srv.api('/company/teams', { method: 'POST', body: { name, bots: members.map(id), lead: id(members[0]) } });
      assert.equal(made.status, 200, JSON.stringify(made.data));
      team[name] = made.data.teams.find((t) => t.name === name).id;
    }
    const teamNow = async (name) => (await srv.api('/company')).data.company.teams.find((t) => t.id === team[name]);
    srv.hold(); // Lead Finder's run stays at work
    await srv.api(`/bots/${id('Lead Finder')}/run`, { method: 'POST', body: { prompt: 'Find leads' } });
    await waitFor(async () => (await srv.api('/bots')).data.find((b) => b.id === id('Lead Finder'))?.running, { what: 'Lead Finder at work' });

    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    for (const [name, viewport] of [['wide', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 844 }]]) {
      const page = await (await browser.newContext({ viewport, colorScheme: 'dark' })).newPage();
      // The board at the window's width: the chat column beside it (#825) hidden.
      await page.addInitScript(() => localStorage.setItem('botdot.projectChat', 'hidden'));
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${srv.base}/#company`);
      await page.locator('.cf-top h1', { hasText: 'Fernhill' }).waitFor({ timeout: 20000 });
      assert.equal(await page.locator('.cf-day').innerText(), 'Day 23 of 90');
      assert.equal(await page.locator('.cf-goal').count(), 3);
      assert.equal(await page.locator('.cf-goal.pace .cf-chart').count(), 3); // day 23: each a pace chart
      assert.equal(await page.locator('.cf-room, .cf-desk, .cf-chief').count(), 0, 'no floor desks');
      const chips = page.locator('.cf-teamchips .sp-chip .sp-name');
      await chips.first().waitFor();
      assert.deepEqual(await chips.allInnerTexts(), ['Sales', 'Support', 'Releases']);
      // The Team page: a row per team.
      const row = (t) => page.locator('.sp-teams .sp-team', { has: page.locator(`[data-cf-team-chat="${team[t]}"]`) });
      const sales = row('Sales');
      const openTeams = async () => {
        if (name === 'wide') await page.locator('[data-po-team]').click(); else await headItem(page, 'data-head-team');
        await sales.waitFor();
        await unfoldTeams(page, '.sp-keys .key');
        await unfoldTeams(page);
        const keys = await sales.locator('.sp-keys .key .name').allInnerTexts();
        const lead = name === 'wide' ? 'Sales Follow-up' : 'Lead Finder'; // made lead on the wide page
        assert.deepEqual(keys, [lead, ...SALES.filter((n) => n !== lead)]);
        assert.equal(await sales.locator('.sp-keys .cf-crown').count(), 1);
        assert.equal(await sales.locator('.sp-keys .key').first().locator('.cf-crown').count(), 1, 'the crown on the lead');
        await sales.locator(`.key[data-cf-bot="${id('Lead Finder')}"] .key-st.working`).waitFor(); // at work
        assert.equal(await row('Releases').locator('.cf-crown').count(), 0);
        assert.equal(await page.locator('.sp-teams [title^="Weekly Report"]').count(), 0); // in no team: on Home (#816)
        await page.locator('[data-ps-new-team]', { hasText: 'New team' }).waitFor();
      };
      // Ticked on the wide page, the task is under Done on the phone.
      if (name === 'phone') await page.locator('[data-cf-filter="done"]').click();
      await page.locator('.cf-todo', { hasText: 'Review notes for v2.3' }).waitFor();
      if (name === 'wide') {
        // The pointer over an item changes nothing on it: its text keeps its lines and its day chip stays, Delete only shows.
        const item = page.locator('.cf-todo', { hasText: 'Check the news' });
        const look = () => item.evaluate((el) => ({ row: el.getBoundingClientRect().height, text: el.querySelector('.cf-row-text').getBoundingClientRect().width, chip: getComputedStyle(el.querySelector('.cf-chip')).display }));
        // Looked at again while the page is still drawing what it reads: a tile above may push the item from under the pointer.
        let still, over;
        await waitFor(async () => {
          await page.mouse.move(0, 0);
          still = await look();
          await item.hover();
          over = await look();
          return item.locator('.cf-del').isVisible();
        }, { what: 'Delete under the pointer' });
        assert.deepEqual(over, still);
        await page.mouse.move(0, 0);
        const [floor, panel] = await Promise.all(['.cf-floor', '.cf-panel'].map((s) => page.locator(s).boundingBox()));
        assert.ok(panel.x > floor.x + floor.width - 1, 'the panel beside the floor');
        if (shots) await page.screenshot({ path: path.join(shots, `${name}-you.png`), fullPage: true });
        await page.locator('#cf-add input').fill('@Weekly Report send the weekly numbers');
        await page.locator('#cf-add input').press('Enter');
        await page.locator('.cf-todo', { hasText: 'send the weekly numbers' }).waitFor();
        assert.equal(await page.locator('#cf-add input').inputValue(), '');
        const todo = (await srv.api('/company')).data.company.todos.find((t) => t.text === 'send the weekly numbers');
        assert.equal(todo.bot, id('Weekly Report'));
        await page.locator('.cf-todo input[data-cf-todo="d1"]').click(); // the row is drawn again as "Done · Undo" at once, so check() would not find it
        await waitFor(async () => (await srv.api('/company')).data.company.todos.find((t) => t.id === 'd1').done, { what: 'the task ticked' });
        // The filters: a bot's task under Bots, not under You.
        await page.locator('[data-cf-filter="bots"]').click();
        await page.locator('.cf-todo', { hasText: 'send the weekly numbers' }).waitFor();
        await page.locator('[data-cf-filter="you"]').click();
        await page.locator('.cf-todo', { hasText: 'send the weekly numbers' }).waitFor({ state: 'detached' });
        await page.locator('[data-cf-filter="all"]').click();
        // A weekly task on Mondays, picked under the field: ticked, the next one is there a week later.
        await page.locator('[data-cf-when]').click();
        await page.locator('[data-cf-due]').fill('2099-01-05');
        await page.locator('[data-cf-due]').dispatchEvent('change');
        // The date's change draws the menu again: a click before that lands on the old one.
        await waitFor(async () => { await page.locator('[data-cf-rhythm="week"]').click(); return (await page.locator('[data-cf-day]').count()) === 7; }, { what: 'the weekdays' });
        await page.locator('#cf-add input').fill('Count active users');
        await page.locator('#cf-add input').press('Enter');
        const weekly = await waitFor(async () => (await srv.api('/company')).data.company.todos.find((t) => t.text === 'Count active users'), { what: 'the weekly task' });
        assert.deepEqual([weekly.due, weekly.repeat], ['2099-01-05', { every: 'week', days: [1] }]);
        // Sent while the picker was open: the picker is gone with it.
        await page.locator('#cf-when-menu').waitFor({ state: 'detached' });
        await page.locator(`.cf-todo input[data-cf-todo="${weekly.id}"]`).click();
        await waitFor(async () => (await srv.api('/company')).data.company.todos.some((t) => t.text === 'Count active users' && !t.done && t.due === '2099-01-12'), { what: 'the next weekly task' });
        // The teams: ⋯, not the name (the name opens the team's chat, #697), opens the team's settings; the new lead is first in its row.
        await openTeams();
        if (shots) await page.screenshot({ path: path.join(shots, `${name}-teams.png`), fullPage: true });
        await sales.locator('.sp-more').click();
        await page.locator('#view-groupsettings .cf-team-kpi', { hasText: 'Paying teams' }).waitFor(); // the objective in the team's colour
        await page.locator(`#view-groupsettings [data-cf-lead="${id('Lead Finder')}"]`).click();
        await waitFor(async () => (await teamNow('Sales')).lead === id('Lead Finder'), { what: 'the new lead' });
        await sales.locator('.sp-keys .key').first().locator('.name', { hasText: 'Lead Finder' }).waitFor();
        if (shots) await page.screenshot({ path: path.join(shots, `${name}-team.png`), fullPage: true });
        // A bot's chat docked on the Projects screen, then Home: its own page, not the Projects screen (#757).
        await page.locator(`.sp-keys [data-cf-bot="${id('Billing Helper')}"]`).click();
        await page.waitForFunction(() => document.querySelector('#app')?.classList.contains('docked'));
        await page.locator('#rail .brand:visible').first().click();
        await page.locator('#view-home').waitFor();
        assert.equal(await page.evaluate(() => document.querySelector('#app').classList.contains('docked')), false, 'no chat docked');
        assert.equal(await page.locator('#view-company').isVisible(), false, 'the Projects screen is gone');
      } else {
        const [floor, panel] = await Promise.all(['.cf-floor', '.cf-panel'].map((s) => page.locator(s).boundingBox()));
        assert.ok(panel.y >= floor.y + floor.height - 1, 'the panel under the floor');
        assert.ok(floor.width <= viewport.width, 'no sideways scroll');
        if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
        // "+" at the end of a team's row: the other bots, those in no team first, one in another team saying
        // which; the ticked ones join the team.
        await openTeams();
        assert.equal(await page.locator('.sp-keys .sp-join[data-cf-add]').count(), 3);
        await row('Releases').locator('.sp-join').click();
        const picker = page.locator('#bot-picker');
        await picker.locator('h2', { hasText: 'Add to Releases' }).waitFor();
        assert.equal(await picker.locator('[data-pick]').count(), 8);
        assert.match(await picker.locator('[data-pick]').first().innerText(), /^Weekly Report/);
        assert.match(await picker.locator('[data-pick]', { hasText: 'Billing Helper' }).innerText(), /In Support/);
        await picker.locator('[data-pick]', { hasText: 'Weekly Report' }).click();
        await picker.locator('.btn.primary', { hasText: 'Add' }).click();
        await row('Releases').locator('.key .name', { hasText: 'Weekly Report' }).waitFor();
        assert.deepEqual((await teamNow('Releases')).bots, [id('Release Notes'), id('Weekly Report')]);
      }
      assert.deepEqual(errors, []);
    }
    console.log('company-floor: ok');
  } finally {
    srv.unhold();
    if (browser) await browser.close();
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
