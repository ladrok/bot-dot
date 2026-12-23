// Real web UI, the test server's stand-in model and a throwaway account. No keys, devices or outside services needed.
// With Playwright and its Chromium available to Node (locally or via NODE_PATH), run from the repository root:
// SCHEME=both node docs/screenshots/scene.cjs /tmp/botdot-raw
// node docs/screenshots/frame.cjs /tmp/botdot-raw docs/screenshots
// For a single theme use SCHEME=light or dark (default). ONLY=web-board.png,phone-board.png selects shots.
// Keep the separate Needs you and Budget chats in the raw set for the launch gallery.
// The account lives through one made-up Tuesday: the Board at 07:37, a project at 12:40 and a page at 20:05.
process.env.TZ = 'Europe/Brussels';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright', { paths: [__dirname, process.cwd()] }));
const { startServer, makeBot, self, waitFor } = require('../../test/helpers');
const { shortName } = require('../../public/mentions');

const output = path.resolve(process.argv[2] || '.');
const schemes = process.env.SCHEME === 'both' ? ['dark', 'light'] : [process.env.SCHEME === 'light' ? 'light' : 'dark'];
const only = process.env.ONLY?.split(',');
const fence = (type, data) => `\`\`\`${type}\n${JSON.stringify(data)}\n\`\`\``;

// What the server's scripts read: its clock, the train's delay and the two plugs.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-scene-'));
const workFile = (name) => path.join(work, name);
const DAY = '2027-05-11';
let offset = 0;
// From here on the server (clock.cjs) and every page opened later live at this time.
async function setTime(time, day = DAY) {
  offset = new Date(`${day}T${time}:00`) - Date.now();
  fs.writeFileSync(workFile('clock'), String(offset));
  await new Promise((done) => setTimeout(done, 150));
}

// The bot writes its page with botdot's own page blocks.
const budget = [
  fence('hero', { eyebrow: 'Budget', title: 'Household budget', lead: 'May so far: €1,514 of €2,600. Groceries cost €46 more than by this day in April.' }),
  fence('kpi', [
    { label: 'Spent in May', value: '€1,514', sub: '58% of the budget' },
    { label: 'By this day in April', value: '€1,472', sub: '€42 less' },
    { label: 'Left', value: '€1,086', sub: '€54 a day for 20 days' },
    { label: 'Unused subscriptions', value: '€23', sub: 'a month', color: 'warn' },
  ]),
  fence('grid', { columns: 2, blocks: [
    { type: 'chart', title: 'Where May went', style: 'hbar', color: '#1d9e75', bars: [['Rent', 950], ['Groceries', 214], ['Energy', 118], ['Eating out', 96], ['Subscriptions', 74], ['Transport', 62]].map(([label, value]) => ({ label, value, text: `€${value}` })) },
    { type: 'chart', title: 'Food, up to the 11th, in €', style: 'bar', labels: ['Groceries', 'Eating out'], series: [{ label: 'April', points: [168, 104], color: 'faint' }, { label: 'May', points: [214, 96], color: '#1d9e75' }] },
  ] }),
  fence('callout', { title: 'Two subscriptions you no longer use', text: 'Filmbox (€14) and Fitclub (€9) have not been used since March. Cancelling both saves €23 a month.', level: 'warn' }),
].join('\n\n');

function ok(response, what) {
  if (response.status >= 300) throw new Error(`${what}: ${response.status} ${JSON.stringify(response.data)}`);
  return response.data;
}

const read = async (srv, chat) => ok(await srv.api('/read', { method: 'POST', body: { app: 'scene', chat } }), `read ${chat}`);

async function makeAccount(srv) {
  ok(await srv.api('/setup', { method: 'PUT', body: { done: true } }), 'setup');
  ok(await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }), 'quiet hours');
  for (const e of (await srv.api('/whats-new')).data.entries) {
    ok(await srv.api('/whats-new/seen', { method: 'POST', body: { id: e.id } }), 'dismiss update');
  }
  const bot = async (name, color, icon, prompt, placement) => {
    const b = await makeBot(srv, { name, color, description: prompt, prompt });
    ok(await srv.api(`/bots/${b.id}`, { method: 'PUT', body: { outfit: { icon }, ...placement } }), name);
    return b;
  };
  const [daily, projects] = [{ group: 'Daily' }, { group: 'Projects' }];
  return {
    train: await bot('Commute', '#378add', 'train', 'Watch my train on the way to work.', { pinned: 1 }),
    home: await bot('Home Helper', '#639922', 'home', 'Read the room sensors and look after the lights.', { pinned: 2 }),
    server: await bot('Server Watch', '#7f77dd', 'server', 'Check the backups and the disks of my server.', { pinned: 3 }),
    planner: await bot('Day Planner', '#e24b4a', 'calendar', 'Keep track of my next appointment.', daily),
    cook: await bot('Kitchen', '#ef9f27', 'food', 'Plan dinners and keep the shopping list.', daily),
    money: await bot('Budget', '#1d9e75', 'wallet', 'Sort my spending and compare each month with the last.', daily),
    coach: await bot('Coach', '#d4537e', 'fitness', 'Keep my half-marathon plan up to date.', daily),
    bills: await bot('Invoices', '#888780', 'receipt', 'Follow my open invoices and draft reminders.', daily),
    quotes: await bot('Quote Check', '#378add', 'scale', 'Read the movers’ quotes and find what each one leaves out.', projects),
    move: await bot('Move Planner', '#ef9f27', 'truck', 'Plan the moving day and book the visits.', projects),
    trip: await bot('Trip Planner', '#639922', 'map', 'Plan each day of the trip.', projects),
    fares: await bot('Fare Watch', '#7f77dd', 'plane', 'Watch the fares and keep the bookings.', projects),
  };
}

// Photograph the question and its approval before the first reading. `curl` is a stand-in that prints the delay
// from a file. The same tile, approved below, is the one in both Board captures.
async function proposeTile(srv, { train }) {
  const chat = ok(await srv.api('/chief/chats', { method: 'POST' }), 'chief chat');
  srv.reply('**Commute** can read the delay every five minutes.\n\nCheck the command below. Once approved, it runs without a model call.');
  srv.hold();
  ok(await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Put my 07:42 on the Board.\nTell me if it runs late.' } }), 'chief message');
  const turn = await srv.nextRun((x) => x.stdin.includes('07:42'), 'the Board request');
  const tile = ok(await srv.asChief('/dashboard/tiles', { method: 'POST', body: {
    kind: 'value', title: '07:42 to work', section: 'Morning', bot: train.id, unit: 'min late', size: 'wide', every: 300,
    read: { type: 'script', script: 'curl -s https://rail.example/trains/0742/delay' }, alert: { op: 'above', value: 5 }, levels: { warn: 6, bad: 30 },
    face: [{ type: 'kpi', bind: 'value', unit: 'min late', change: false, sub: 'Alert above 5 min' }],
  } }), 'proposed tile');
  srv.release(turn);
  srv.unhold();
  await waitFor(async () => !(await srv.api(`/chief/chats/${chat.id}`)).data.busy, { what: 'the Chief’s reply' });
  await read(srv, `chief:${chat.id}`);
  return { chat, tile };
}

async function fillBoard(srv, { home, server, planner, cook }, tile) {
  const route = `/dashboard/tiles/${tile.id}`;
  for (const [i, late] of [0, 0, 2, 4, 12].entries()) {
    await setTime(`07:${17 + i * 5}`);
    fs.writeFileSync(workFile('delay'), late + '\n');
    ok(await srv.api(route + (i ? '/tap' : '/approve'), { method: 'POST', body: i ? {} : { approve: true } }), `reading ${i}`);
    await waitFor(async () => (await srv.api('/dashboard')).data.tiles.find((t) => t.id === tile.id)?.value?.text === String(late), { what: `reading ${i}` });
  }
  const add = async (bot, section, title, fields) => ok(await srv.api('/dashboard/tiles', { method: 'POST', body: { kind: 'value', bot: bot.id, section, title, ...fields } }), title);
  const history = async (t, values) => {
    for (const value of values) ok(await srv.asChief(`/dashboard/tiles/${t.id}/value`, { method: 'PUT', body: { value } }), t.title);
  };
  const next = await add(planner, 'Morning', 'Next up', { kind: 'custom', value: { at: '09:00', what: 'Team meeting' }, face: [{ type: 'value', bind: 'value.at' }, { type: 'text', text: '{{value.what}}', muted: true }] });
  const room = await add(home, 'Home', 'Living room', { size: 'wide', face: [{ type: 'kpi', bind: 'value', unit: '°C', change: false, sub: 'Heating on until 08:00' }] });
  await history(room, [18.6, 18.4, 18.5, 19.1, 19.8, 20.4, 20.9, 21.3]);
  await add(cook, 'Home', 'Shopping', { kind: 'list', value: ['Oat milk', 'Eggs', 'Tomatoes'] });
  const plug = (title) => {
    const script = (command) => ({ type: 'script', script: `${command} "${workFile(title)}"` });
    fs.writeFileSync(workFile(title), 'on\n');
    return add(home, 'Home', title, { kind: 'switch', read: script('cat'), turnOn: script('echo on >'), turnOff: script('echo off >') });
  };
  const lamp = await plug('Lamp');
  await plug('Coffee');
  const backup = await add(server, 'Home', 'Last backup', { size: 'wide', alert: { op: 'above', value: 24 }, face: [{ type: 'kpi', bind: 'value', unit: 'hours ago', change: false, sub: 'Alert above 24 hours' }] });
  await history(backup, [5, 11, 17, 23, 5, 11, 17, 23, 5]);
  ok(await srv.api('/dashboard/layout', { method: 'PUT', body: { sections: ['Morning', 'Home'], home: [tile.id, next.id, backup.id, lamp.id] } }), 'home tiles');
  ok(await srv.api('/dashboard/refresh', { method: 'POST', body: { all: true } }), 'refresh');
}

async function ask(srv, bot, prompt, reply) {
  srv.reply(reply);
  const run = ok(await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt } }), prompt);
  await srv.finished(run.id || run.run?.id);
  await read(srv, `bot:${bot.id}`);
}

async function writePage(srv, { money }) {
  srv.hold();
  const run = ok(await srv.api(`/bots/${money.id}/run`, { method: 'POST', body: { prompt: 'Where did our money go this month? Compare it with April.' } }), 'page');
  const rec = await srv.nextRun((x) => x.self?.env && x.args.some((arg) => arg.includes(money.name)), 'Budget’s run');
  const saved = await self(srv, rec.self.env.RUN_TOKEN, 'page', { title: 'Household budget', markdown: budget, sources: ['Bank statement', 'April’s page'] });
  if (!saved.data.ok || saved.data.problems?.length) throw new Error(`page: ${JSON.stringify(saved.data)}`);
  srv.reply('**€1,514 of €2,600 is spent.** Groceries cost €46 more than by this day in April.');
  srv.release(rec);
  await srv.finished(run.id || run.run?.id);
  srv.unhold();
  await ask(srv, money, 'What can we cancel?', '**Filmbox (€14) and Fitclub (€9).** Neither has been used since March. Cancelling both saves €23 a month.');
}

// Three projects made in the week before. The first one is filled at 12:40, in fillProject.
async function makeProjects(srv, { quotes, move, trip, fares }) {
  const start = async (name, color, team, bots) => {
    const { id } = ok(await srv.api('/company', { method: 'POST', body: { empty: true, name } }), name);
    const call = async (method, route, body) => ok(await srv.api(`/company${route}?project=${id}`, { method, body }), `${name} ${route}`);
    if (team) await call('POST', '/teams', { name: team, bots: bots.map((b) => b.id), lead: bots[0].id });
    await call('PATCH', '', { color, board: ['goals', 'calendar', 'todo'] });
    return { id, call };
  };
  const project = await start('Moving in June', '#3aa0ff', 'Moving team', [quotes, move]);
  await start('Trip to Lisbon', '#ffb020', 'Travel team', [trip, fares]);
  await start('Website', '#ff5c8a');
  for (const g of (await srv.api('/group-chats')).data.filter((x) => x.team)) {
    ok(await srv.api(`/group-chats/${g.id}`, { method: 'PUT', body: { category: 'Projects' } }), 'team category');
  }
  const goal = (await project.call('PATCH', '', { objectives: [{ name: 'Boxes packed', current: 0, target: 40, display: 'bar' }] })).objectives[0];
  for (const [day, current] of [['2027-05-06', 4], ['2027-05-08', 9], ['2027-05-10', 14]]) {
    await setTime('19:00', day);
    await project.call('PUT', `/objectives/${goal.id}`, { current });
  }
  return { ...project, goal: goal.id };
}

async function fillProject(srv, { call, goal }, { quotes, move }) {
  const card = async (title, prompt, body) => {
    fs.writeFileSync(path.join(srv.out, 'card-questions.txt'), JSON.stringify({ title, questions: [] }));
    srv.reply(fence('card', { title, ...body }));
    const { id } = (await call('POST', '/cards', { ask: prompt })).cards.at(-1);
    await waitFor(async () => (await call('GET', '')).company.cards.some((c) => c.id === id && c.state === 'ready'), { what: title });
    return `card:${id}`;
  };
  const days = await card('Days to go', 'How many days are left until Saturday 12 June', { show: 'number', value: '32', sub: 'Saturday 12 June' });
  const compared = await card('Movers compared', 'Compare the three movers’ quotes with packing included', { show: 'table', value: '€1,390', sub: 'Harbour Movers, packing included', tone: 'ok', rows: [
    { label: 'Harbour Movers', value: '€1,390', change: 'cheapest', tone: 'ok' }, { label: 'Swift Movers with packing', value: '€1,470', change: '+€80' }, { label: 'City Van', value: '€1,520', change: '+€130' },
  ] });
  for (const [title, day, time] of [['City Van visit', '2027-05-10', '18:00'], ['Swift Movers visit', '2027-05-11', '17:30'], ['Harbour Movers visit', '2027-05-13', '18:00'], ['Pick up more boxes', '2027-05-15', '10:00']]) await call('POST', '/events', { title, day, time });
  for (const [text, due, bot] of [['Tell the landlord', '2027-05-11'], ['Move the internet contract', '2027-05-12', move], ['Reserve the parking space', '2027-05-14', move], ['Give the old sofa away', '2027-05-22']]) await call('POST', '/todos', { text, due, bot: bot?.id });

  const group = (await srv.api('/group-chats')).data.find((g) => g.team && g.name === 'Moving team');
  const answer = (bot, text) => fs.writeFileSync(path.join(srv.out, `result-${shortName(bot.name)}.txt`), text);
  answer(quotes, '**Swift is the cheapest at €1,150.** Packing costs €320 more.\n\n@MovePlanner who can come?');
  answer(move, '**Harbour can come.** Their €1,390 includes packing.');
  fs.writeFileSync(path.join(srv.out, 'result-if-told.json'), JSON.stringify({ 'the last word as its lead': '**Book Harbour.** With packing, they cost €80 less than Swift.' }));
  const sent = ok(await srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body: { text: 'Which mover should we book for 12 June?' } }), 'team question');
  await waitFor(async () => (await srv.api(`/group-chats/${group.id}/chat`)).data.items.find((x) => x.id === sent.id)?.answer, { timeout: 30000, what: 'the team’s answer' });
  // Open the same read conversation in both themes. A first visit can redraw the list and
  // replace the team’s expand handler while its unread count clears.
  await read(srv, `group:${group.id}`);
  // Where the tiles stand on a canvas 1200 wide; beside a chat and on a phone they are one column in this order.
  const arrange = (...order) => call('PUT', '/layout', { layout: Object.fromEntries(order.map((id, i) => [id, [0, i * 400, 800, 384]])) });
  return { wide: () => arrange(compared, 'todo', days, `goal:${goal}`, 'calendar'), phone: () => arrange('calendar', days, `goal:${goal}`, compared, 'todo') };
}

async function capture(browser, srv, shots) {
  for (const scheme of schemes) {
    const dir = schemes.length > 1 ? path.join(output, scheme) : output;
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, hash, ready, viewport, end] of shots) {
      const file = name + '.png';
      if (only && !only.includes(file)) continue;
      const phone = name.startsWith('phone-');
      const p = await browser.newPage({
        viewport: viewport || (phone ? { width: 390, height: 844 } : { width: 1160, height: 808 }),
        deviceScaleFactor: phone ? 3 : 2, isMobile: phone, hasTouch: phone, colorScheme: scheme,
        timezoneId: process.env.TZ, locale: 'en-GB', reducedMotion: 'reduce', // no tile is measured on its way in
      });
      p.setDefaultTimeout(10_000);
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('/front-door/session')) errors.push(`${r.status()} ${r.url()}`); });
      await p.addInitScript((by) => {
        const Real = Date;
        window.Date = class Date extends Real {
          constructor(...args) { if (args.length) super(...args); else super(Real.now() + by); }
          static now() { return Real.now() + by; }
        };
      }, offset);
      await p.goto(`${srv.base}/${hash}`);
      await p.waitForFunction(() => typeof state !== 'undefined' && state.dash && state.bots?.length);
      if (typeof ready === 'string') await p.locator(ready).first().waitFor();
      else await ready(p);
      await p.evaluate(() => document.fonts.ready);
      // The window ends a margin below the last one of these elements, so that no tile or block is cut.
      if (end) {
        const [selector, margin] = end;
        const bottom = await p.locator(selector).evaluateAll((all) => Math.max(...all.map((e) => e.getBoundingClientRect().bottom)));
        await p.setViewportSize({ width: p.viewportSize().width, height: Math.round(bottom + margin) });
      }
      await p.evaluate(() => document.activeElement?.blur());
      await p.screenshot({ path: path.join(dir, file), animations: 'disabled' });
      await p.close();
      if (errors.length) throw new Error(`${file}: ${errors.join('\n')}`);
      console.log('wrote', scheme, file);
    }
  }
}

(async () => {
  await setTime('09:00', '2027-05-04');
  fs.mkdirSync(workFile('bin'));
  fs.writeFileSync(workFile('bin/curl'), `#!/bin/sh\ncat '${workFile('delay')}'\n`, { mode: 0o755 });
  const srv = await startServer({ env: {
    TZ: process.env.TZ, PATH: `${workFile('bin')}:${process.env.PATH}`,
    SCENE_CLOCK: workFile('clock'), NODE_OPTIONS: `--require "${path.join(__dirname, 'clock.cjs')}"`,
  } });
  let browser;
  try {
    const bots = await makeAccount(srv);
    const project = await makeProjects(srv, bots);
    for (const [time, bot, prompt, reply] of [
      ['06:00', bots.server, 'Did the backup finish?', '**Yes, at 02:30.** The disk has 390 GB free.'],
      ['06:50', bots.coach, 'What do I run this week?', '**This is week 5 of 10.** Two runs are left: 8 km on Thursday and 15 km on Saturday.'],
      ['07:00', bots.planner, 'What is on today?', '**The team meeting is at 09:00.** Swift Movers visits at 17:30.'],
      ['07:05', bots.bills, 'Which invoices are still open?', '**Four, €6,340 in all.** Café Marlo is 12 days late.'],
    ]) {
      await setTime(time);
      await ask(srv, bot, prompt, reply);
    }
    await setTime('07:16');
    const { chat, tile } = await proposeTile(srv, bots);
    browser = await chromium.launch();
    await capture(browser, srv, [
      ['web-chief', `#chief/${chat.id}`, '#chat-thread .need-card', { width: 1160, height: 720 }],
      ['web-needs-you', '#home', async (p) => {
        await p.locator('#home-needs').getByRole('button', { name: 'Review' }).first().click();
        await p.locator('#home-needs .need-card').waitFor();
      }, { width: 1280, height: 812 }],
      ['phone-chief', `#chief/${chat.id}`, '#chat-thread .need-card', { width: 390, height: 720 }],
      ['phone-needs-you', '#needs', '#view-needs .need-card'],
    ]);

    await fillBoard(srv, bots, tile);
    const board = '#view-dashboard .tile-alert.passed';
    await capture(browser, srv, [
      ['web-board', '#dashboard', async (p) => {
        await p.locator(board).waitFor();
        // Make room for the wide charts with the list's resize handle.
        for (let i = 0; i < 3; i++) await p.locator('#side-grip').press('ArrowLeft');
      }, { width: 1120, height: 900 }, ['#view-dashboard .tile', 40]],
      ['phone-board', '#dashboard', board, { width: 390, height: 900 }, ['#view-dashboard .tile:has-text("Shopping")', 6]],
      ['web-home', '#home', '#view-home .act', { width: 1320, height: 880 }, ['#view-home .act', 48]],
      ['phone-list', '', '#kp-phone-board .kp-card'],
    ]);

    await setTime('12:40');
    const show = await fillProject(srv, project, bots);
    const enter = async (p) => {
      const square = p.locator(`.rail-sq[data-space="${project.id}"]`).first();
      if (await square.isVisible()) await square.click();
      else await p.evaluate((id) => Company.enter(id), project.id);
      await p.locator('[data-cf-team-chat]', { hasText: 'Moving team' }).first().waitFor();
    };
    const team = async (p) => {
      await enter(p);
      await p.locator('[data-cf-team-chat]', { hasText: 'Moving team' }).first().click();
      const fold = p.locator('#view-group .g-fold').first();
      await fold.waitFor();
      if (await fold.getAttribute('aria-expanded') !== 'true') await fold.press('Enter');
      await p.locator('#view-group').getByText(/Book Harbour/).first().waitFor();
    };
    await show.wide();
    await capture(browser, srv, [
      ['web-project', '#company', team, { width: 1160, height: 808 }, ['.bc-tile[data-tile="todo"]', 28]],
      ['phone-team', '#company', team, { width: 390, height: 720 }],
    ]);
    await show.phone();
    await capture(browser, srv, [
      ['phone-project', '#company', enter, { width: 390, height: 844 }, ['.bc-tile[data-tile^="goal:"]', 84]],
    ]);

    await setTime('20:05');
    await writePage(srv, bots);
    const budgetChat = `#bot/${bots.money.id}`;
    const chip = '#bot-thread .page-chip';
    const page = async (p) => {
      await p.locator(chip).first().click();
      await p.locator('#doc-viewer .dv-page .pb-title', { hasText: 'Household budget' }).waitFor();
    };
    await capture(browser, srv, [
      ['web-bot', budgetChat, chip],
      ['web-page', budgetChat, page, { width: 1080, height: 868 }, ['#doc-viewer .dv-page *', 32]],
      ['phone-chat', budgetChat, chip],
      ['phone-page', budgetChat, page, { width: 390, height: 900 }, ['#doc-viewer .dv-page .pb-card:has-text("Where May went")', 8]],
    ]);
  } finally {
    await browser?.close();
    await srv.stop();
    fs.rmSync(work, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
