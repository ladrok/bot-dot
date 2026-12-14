// README screenshots of botdot's web page, from a staged demo scene.
// Run from the repository's root: [SCHEME=light|dark|both] node docs/screenshots/scene.cjs <raw dir>, then node docs/screenshots/frame.cjs <raw dir> docs/screenshots
// A real botdot server with the tests' stand-in Claude (test/fixtures/fake-claude.js) and scratch data. Only the data
// is staged; every pixel is the app's own code. Server and browser clock: Europe/Brussels.
process.env.TZ = 'Europe/Brussels';
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..', '..');
const { chromium } = require(require.resolve('playwright', { paths: [ROOT, process.cwd()] }));
const { startServer, makeBot, self, waitFor, writeData } = require(path.join(ROOT, 'test', 'helpers'));
const { shortName } = require(path.join(ROOT, 'public', 'mentions.js'));

const BASE_OUT = path.resolve(process.argv[2] || '.');
fs.mkdirSync(BASE_OUT, { recursive: true });
const ENV = { TZ: 'Europe/Brussels' };
// The system's scheme the browser reports (#1854): SCHEME=light or SCHEME=dark (the default; the README's screenshots are
// dark), or SCHEME=both: every picture in both schemes, the dark ones in <raw dir>/dark and the light in <raw dir>/light.
const SCHEMES = process.env.SCHEME === 'both' ? ['dark', 'light'] : [process.env.SCHEME === 'light' ? 'light' : 'dark'];
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const want = (name) => !only || only.includes(name);

// "This morning": today at 07:00 here, or yesterday's when it is not 08:00 yet.
const morning = (() => { const d = new Date(); if (d.getHours() < 8) d.setDate(d.getDate() - 1); d.setHours(7, 0, 0, 0); return d.getTime(); })();
const at = (min) => new Date(morning + min * 60_000).toISOString();
const ICONS = { 'News Monitor': 'news', 'Home Helper': 'home', 'Inbox Triage': 'inbox', 'Weekly Planner': 'calendar', 'Recipe Finder': 'food', 'Server Watch': 'server', 'Reno Planner': 'tasks', 'Quote Chaser': 'receipt', 'Style Scout': 'palette' };
const fence = (type, v) => `\`\`\`${type}\n${JSON.stringify(v)}\n\`\`\``;

const NEWS_1 = `**Good morning! Three things worth knowing today**

1. **Rail strike called off.** The unions reached a deal late last night, so trains run as normal all week.
2. **Heat pump grants extended.** The scheme now runs until the end of March, and older homes qualify too.
3. **New Raspberry Pi announced.** Twice as fast, same size; it ships from next month.

Nothing urgent on your other topics: no storm warnings, and your football club plays on Sunday as planned.`;
const NEWS_2 = `Yes, it looks like you do. The grant now covers homes built before 2010 with an energy label of C or lower, and yours is a D.

- **What it pays for:** the heat pump and its installation.
- **Deadline:** applications close on 31 March.
- **What you need:** the installer's quote and your energy label.

Want me to remind you when the installer sends the quote?`;

const PAGE = [
  fence('hero', { eyebrow: 'Weekly report · Server Watch', title: 'Home server', lead: 'Backups, disks and updates of this week. Updated every Monday at 07:00.', tags: ['weekly'] }),
  fence('kpi', [
    { label: 'Uptime', value: 99.9, unit: '%', points: [99.5, 99.7, 99.6, 99.8, 99.9, 99.8, 99.9], sub: '7 days', color: 'ok' },
    { label: 'Disk', value: 62, unit: '%', max: 100, sub: '380 GB free', good: 'down' },
    { label: 'Backups', value: 7, of: 7, sub: 'all verified', change: false },
    { label: 'Updates', value: 3, sub: 'waiting for your OK', change: false, color: 'warn' },
  ]),
  fence('grid', { columns: 2, blocks: [
    { type: 'chart', title: 'CPU, last 7 days', style: 'bar', unit: '%', labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], series: [{ label: 'CPU', points: [18, 24, 22, 41, 33, 15, 19], color: '#3b82f6' }] },
    { type: 'chart', title: 'Disk by folder', style: 'hbar', unit: 'GB', bars: [{ label: 'Photos', value: 240 }, { label: 'Backups', value: 180 }, { label: 'Media', value: 140 }, { label: 'Other', value: 60 }] },
  ] }),
  '## Status',
  fence('status', [{ text: 'Backups', level: 'ok' }, { text: 'Certificates', level: 'ok' }, { text: 'Kernel update', level: 'warn' }]),
  fence('callout', { title: 'Waits for you', text: 'The kernel update needs a restart. Say **restart tonight** and I will do it at 03:00.', level: 'warn' }),
  '## This week',
  '- Nightly backups ran at 03:10 and were checked by restoring one file each.\n- The media disk went from 58% to 62% after the holiday photos were imported.\n- The photo library’s certificate renewed automatically.',
].join('\n\n');

(async () => {
  let srv = await startServer({ env: ENV });
  let browser;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    for (const e of ((await srv.api('/whats-new')).data.entries || [])) await srv.api('/whats-new/seen', { method: 'POST', body: { id: e.id } });

    // ---- the bots ----
    const bot = async (name, color, hat, description, prompt, more = {}) => {
      const b = await makeBot(srv, { name, emoji: '🤖', color, description, prompt });
      ok(await srv.api(`/bots/${b.id}`, { method: 'PUT', body: { outfit: { hat, icon: ICONS[name] }, ...more } }), `bot ${name}`);
      return b;
    };
    const news = await bot('News Monitor', '#378add', 'cap', 'Morning news on the topics you follow.', 'Every morning, read the news on my topics and send me the three things worth knowing.', { pinned: 1 });
    const home = await bot('Home Helper', '#1d9e75', 'beanie', 'Lights, heating and the house.', 'Look after the lights, the heating and the thermostats of the house.', { pinned: 2 });
    const inbox = await bot('Inbox Triage', '#7f77dd', 'top-hat', 'Sorts the mail, drafts the answers.', 'Read my new mail, tell me which need an answer and draft them.', { group: 'Daily' });
    const plan = await bot('Weekly Planner', '#ef9f27', 'graduate', 'Plans the week from the calendar.', 'Plan my week from the calendar and the to-dos.', { group: 'Daily' });
    const recipe = await bot('Recipe Finder', '#d4537e', 'chef', 'Dinner ideas from what is in the fridge.', 'Suggest three dinners from what is in the fridge.', { group: 'Home' });
    const watch = await bot('Server Watch', '#d85a30', 'hard-hat', 'Backups, disks and updates of the home server.', 'Watch the home server: backups, disks, updates.', { group: 'Tech' });

    // ---- the Board ----
    const add = async (body) => ok(await srv.api('/dashboard/tiles', { method: 'POST', body }), `tile ${body.title}`);
    const val = (id, value) => srv.asChief(`/dashboard/tiles/${id}/value`, { method: 'PUT', body: { value } });
    const mail = await add({ kind: 'value', title: 'Unread mail', section: 'Today', bot: inbox.id });
    for (const v of [6, 9, 8, 11, 12, 14]) await val(mail.id, v);
    const next = await add({ kind: 'value', title: 'Next up', section: 'Today', bot: plan.id, value: '10:00 Site visit' });
    await add({ kind: 'list', title: 'Shopping', section: 'Today', bot: recipe.id, value: ['Leeks', 'Potatoes', 'Gruyère'] });
    const temp = await add({ kind: 'value', title: 'Living room', section: 'Home', bot: home.id, unit: '°C', size: 'wide' });
    for (const v of [20.4, 20.7, 20.8, 21, 21.2, 21.1, 21.4, 21.5]) await val(temp.id, v);
    const heating = await add({ kind: 'switch', title: 'Heating', section: 'Home', bot: home.id, read: { type: 'script', script: 'echo on' }, turnOn: { type: 'script', script: 'true' }, turnOff: { type: 'script', script: 'true' } });
    await add({ kind: 'switch', title: 'Hall light', section: 'Home', bot: home.id, read: { type: 'script', script: 'echo off' }, turnOn: { type: 'script', script: 'true' }, turnOff: { type: 'script', script: 'true' } });
    await add({ kind: 'button', title: 'All lights off', section: 'Home', bot: home.id, do: { type: 'script', script: 'true' } });
    const disk = await add({ kind: 'value', title: 'Disk used', section: 'Server', bot: watch.id, unit: '%', every: 300,
      read: { type: 'script', script: 'echo 62' }, alert: { op: 'above', value: 85 } });
    for (const v of [51, 53, 56, 55, 58, 60, 59, 62]) await val(disk.id, v);
    await add({ kind: 'custom', title: 'Backups', section: 'Server', bot: watch.id, value: { state: 'ok', last: '03:10' }, face: [{ type: 'status', text: 'All good', level: '{{value.state}}' }, { type: 'text', text: 'last {{value.last}} · 7 of 7 verified', muted: true }] });
    const cpu = await add({ kind: 'custom', title: 'CPU and RAM', section: 'Server', bot: watch.id, value: { cpu: 30, ram: 60 }, face: [{ type: 'chart', label: 'last hour', unit: '%', series: [{ bind: 'value.cpu', label: 'CPU', color: '#3b82f6' }, { bind: 'value.ram', label: 'RAM', color: 'ok' }] }] });
    for (const [c, r] of [[22, 58], [28, 59], [35, 61], [31, 60], [44, 63], [38, 62], [27, 61], [24, 60]]) await val(cpu.id, { cpu: c, ram: r });
    ok(await srv.api('/dashboard/layout', { method: 'PUT', body: { sections: ['Server', 'Home', 'Today'], home: [mail.id, next.id, disk.id, temp.id, heating.id] } }), 'home tiles');

    // ---- this morning's chats, written while botdot is stopped ----
    await srv.stop();
    const runs = path.join(srv.data, 'runs');
    fs.mkdirSync(runs, { recursive: true });
    let n = 0;
    const run = (b, startMin, endMin, fields) => {
      const id = `seed-${String(n++).padStart(4, '0')}`;
      fs.writeFileSync(path.join(runs, `${id}.json`), JSON.stringify({ id, botId: b.id, botName: b.name, kind: 'ai', trigger: 'manual', status: 'success', prompt: 'p', customPrompt: true,
        startedAt: at(startMin), endedAt: at(endMin), result: 'Done.', error: null, notificationAudience: 'owner', ...fields }));
    };
    // Yesterday's, all read.
    run(recipe, -760, -759, { prompt: 'What can I cook tonight? We have leeks, potatoes and some cheese.', result: 'Three ideas from what you have:\n\n1. **Leek and potato soup** with toasted cheese bread, 35 minutes.\n2. **Potato gratin** with leeks and Gruyère, 50 minutes.\n3. **Leek tart** with a green salad, 45 minutes.\n\nThe soup is the quickest. Want the recipe?' });
    run(watch, -1500, -1499, { prompt: 'How are the disks?', result: 'All four disks are healthy. The media disk is at 62%.' });
    // This morning's.
    run(news, 50, 51, { prompt: 'What is in the news this morning?', result: NEWS_1 });
    run(news, 56, 57, { prompt: 'Anything new on the heat pump grants? Do we qualify?', result: NEWS_2 });
    run(inbox, 30, 31, { trigger: 'schedule', jobId: 'mail', jobName: 'Morning mail', customPrompt: false, notify: 'always', reporting: 'delivered', prompt: 'Morning mail', result: '**14 new emails: 2 need an answer.**\n\n- The school asks whether you can help at the winter fair on 12 December. I drafted a yes.\n- Your landlord wants a date for the boiler check. I suggested Tuesday morning.\n\nThe other 12 are newsletters and receipts: archived.' });
    run(inbox, 45, 46, { prompt: 'Send the answer to the school.', result: 'Sent. I also put the winter fair in your calendar for 12 December, 14:00 to 17:00.' });
    // Done: a task the Chief handed it this morning, which the owner has not looked at.
    run(plan, 20, 21, { startedBy: 'chief', notificationAudience: 'internal', prompt: 'Put the dentist on Tuesday into the week plan.', result: 'Added: Tuesday 10:30, dentist. I moved the gym to Wednesday.' });
    writeData(path.join(srv.data, 'read-positions.json'), { version: 1, since: at(-120), chats: {} });
    srv = await startServer({ dir: srv.dir, env: ENV });

    // ---- Server Watch saves its weekly page, and asks for a tile with a script ----
    srv.hold();
    const pageRun = ok(await srv.api(`/bots/${watch.id}/run`, { method: 'POST', body: { prompt: 'Write this week\'s report of the home server as a page.' } }), 'page run');
    const rec = await srv.nextRun((x) => x.self?.env && x.args.includes(`🤖 ${watch.name}`), 'Server Watch\'s run');
    const saved = await self(srv, rec.self.env.RUN_TOKEN, 'page', { title: 'Home server', markdown: PAGE, sources: ['the server\'s logs', 'smartctl', 'the backup reports'] });
    if (!saved.data.ok || saved.data.problems?.length) throw new Error(`page: ${JSON.stringify(saved.data)}`);
    srv.reply('This week\'s report is ready: uptime 99.9%, all 7 backups verified, and 3 updates wait for your OK.');
    srv.release(rec);
    await srv.finished(pageRun.id || pageRun.run?.id);
    srv.unhold();

    // ---- the Chief makes a bot ----
    const chat = ok(await srv.api('/chief/chats', { method: 'POST' }), 'chief chat');
    fs.writeFileSync(path.join(srv.out, 'events.json'), JSON.stringify([
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'mk', name: 'mcp__botdot__create_bot', input: { name: 'Recipe Finder' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'mk', content: JSON.stringify({ id: recipe.id, name: 'Recipe Finder' }) }] } },
    ]));
    srv.reply('Done: **Recipe Finder** is on your list.\n\nEvery day at 17:00 it looks at what you told it is in the fridge and suggests three dinners, the quickest first. It never orders groceries or buys anything.\n\nTell it what you have, or say *"add it to the shopping list"* under any recipe.');
    ok(await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Make me a bot that suggests three dinners each evening from what is in the fridge.' } }), 'chief message');
    await waitFor(async () => !(await srv.api(`/chief/chats/${chat.id}`)).data.busy, { timeout: 20000, what: 'the Chief\'s reply' });
    fs.rmSync(path.join(srv.out, 'events.json'));
    // The second turn: the Chief puts a tile with a script on the Board, which waits for the owner's OK.
    srv.reply('**Server Watch** can check the router every five minutes. **Home Helper** can switch to night mode at 22:30 every evening.\n\nReview the two commands below. Once approved, they run without AI.');
    srv.hold();
    ok(await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Can you also put my router\'s uptime on the Board, and have Home Helper switch the house to night mode at 22:30?' } }), 'chief message 2');
    const chiefRun = await srv.nextRun((x) => x.stdin.includes('uptime'), 'the Chief\'s second turn');
    ok(await srv.asChief('/dashboard/tiles', { method: 'POST', body: { kind: 'value', title: 'Router uptime', section: 'Network', bot: watch.id, every: 300, read: { type: 'script', script: 'ssh router uptime -p | sed "s/^up //"' } } }), 'router tile');
    ok(await srv.asChief(`/bots/${home.id}/jobs`, { method: 'POST', body: { name: 'Night mode', kind: 'script', cron: '30 22 * * *', script: 'ha-cli scene apply night', assessment: 'A fixed routine at a fixed time: no AI needed.' } }), 'job');
    srv.release(chiefRun);
    srv.unhold();
    await waitFor(async () => !(await srv.api(`/chief/chats/${chat.id}`)).data.busy, { timeout: 20000, what: 'the Chief\'s second reply' });
    await srv.api('/read', { method: 'POST', body: { app: 'scene', chat: `chief:${chat.id}` } });
    await srv.api('/read', { method: 'POST', body: { app: 'scene', chat: null } });

    // ---- a project: the kitchen renovation ----
    const reno = await bot('Reno Planner', '#1aa39a', 'sun-hat', 'Keeps the renovation on track.', 'Plan the kitchen renovation: the steps, the dates and who does what.', { group: 'Kitchen' });
    const quotes = await bot('Quote Chaser', '#c06cd9', 'headphones', 'Asks contractors and follows up.', 'Ask contractors for quotes for the kitchen and follow up until they answer.', { group: 'Kitchen' });
    const style = await bot('Style Scout', '#e0a526', 'beret', 'Finds tiles, fronts and colours.', 'Find tiles, cabinet fronts and colours that fit the kitchen.', { group: 'Kitchen' });
    ok(await srv.api('/company', { method: 'POST', body: { empty: true, name: 'Kitchen renovation' } }), 'project');
    ok(await srv.api('/company/teams', { method: 'POST', body: { name: 'Kitchen crew', bots: [reno.id, quotes.id, style.id], lead: reno.id } }), 'team');
    const day = (d) => { const x = new Date(); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
    ok(await srv.api('/company', { method: 'PATCH', body: { goal: 'A new kitchen by the end of January', objectives: [
      { id: 'o1', name: 'Quotes in', current: 2, target: 3 },
      { id: 'o2', name: 'Choices made', current: 5, target: 8 },
    ] } }), 'goals');
    ok(await srv.api('/company', { method: 'PATCH', body: { board: ['goals', 'calendar', 'todo'] } }), 'board');
    const title = 'Contractor availability';
    fs.writeFileSync(path.join(srv.out, 'card-questions.txt'), JSON.stringify({ title, questions: [] }));
    srv.reply(fence('card', { title, show: 'table', value: '2 of 3', sub: 'quotes received', rows: [
      { label: 'Oakline Kitchens', value: '6 Jan', change: '3 weeks' },
      { label: 'Brightwood', value: '13 Jan', change: '2 weeks' },
      { label: 'Northside Joinery', value: 'Waiting' },
    ] }));
    const card = ok(await srv.api('/company/cards', { method: 'POST', body: { ask: 'Compare start dates and duration from the quotes in the project folder.' } }), 'quote card').cards.at(-1);
    await waitFor(async () => (await srv.api('/company')).data.company.cards.some((c) => c.id === card.id && c.state === 'ready'), { what: 'the quote comparison' });
    for (const t of [
      { text: 'Pick the worktop: oak or quartz', due: day(2) },
      { text: 'Chase the third quote', bot: quotes.id, due: day(1) },
      { text: 'Shortlist three tile samples', bot: style.id, due: day(3) },
      { text: 'Book the electrician for the new sockets', bot: reno.id, due: day(5) },
      { text: 'Measure the window wall again' },
    ]) ok(await srv.api('/company/todos', { method: 'POST', body: t }), 'todo');
    for (const e of [{ title: 'Site visit: first contractor', day: day(1), time: '10:00' }, { title: 'Tile showroom', day: day(3), time: '15:30' }, { title: 'Decide on the quote', day: day(6) }]) ok(await srv.api('/company/events', { method: 'POST', body: e }), 'event');
    const group = (await srv.api('/group-chats')).data.groups?.find?.((g) => g.team) || (await srv.api('/group-chats')).data.find?.((g) => g.team);
    if (group) ok(await srv.api(`/group-chats/${group.id}`, { method: 'PUT', body: { category: 'Kitchen' } }), 'team category');
    if (!group) throw new Error(`no team chat: ${JSON.stringify((await srv.api('/group-chats')).data).slice(0, 300)}`);
    fs.writeFileSync(path.join(srv.out, `result-${shortName('Reno Planner')}.txt`), 'Oakline can start first. @QuoteChaser which team gets us back in the kitchen sooner?');
    fs.writeFileSync(path.join(srv.out, `result-${shortName('Quote Chaser')}.txt`), 'Both expect to finish by **27 January**.\n\n- **Oakline** starts on 6 January and needs three weeks.\n- **Brightwood** starts a week later but only needs two.\n\nI’d pick Brightwood for one less week without a kitchen. At tomorrow’s visit, ask whether that includes fitting the worktop.');
    ok(await srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body: { text: 'Which quote leaves us without a kitchen for the shortest time?' } }), 'team message');
    await waitFor(async () => { const r = (await srv.api(`/group-chats/${group.id}/chat`)).data; return JSON.stringify(r).includes('fitting the worktop') && !(r.working || []).length; }, { timeout: 30000, what: 'the team\'s replies' });
    await sleep(500);
    for (const f of fs.readdirSync(srv.out).filter((f) => /^result-/.test(f))) fs.rmSync(path.join(srv.out, f));

    // ---- Home Helper at work ----
    fs.writeFileSync(path.join(srv.out, `hold-${shortName('Home Helper')}`), '');
    fs.writeFileSync(path.join(srv.out, 'events.json'), JSON.stringify([
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Checking thermostats.' }, { type: 'tool_use', id: 'th', name: 'Bash', input: { command: 'ha-cli climate list', description: 'Read the thermostats' } }] } },
    ]));
    ok(await srv.api(`/bots/${home.id}/run`, { method: 'POST', body: { prompt: 'Which windows are open, and is it warm enough in the kids\' room?' } }), 'home run');
    await waitFor(async () => (await srv.api('/bots')).data.find((b) => b.id === home.id)?.running, { what: 'Home Helper at work' });
    await sleep(1500);
    fs.rmSync(path.join(srv.out, 'events.json'));

    await srv.api('/dashboard/refresh', { method: 'POST', body: { all: true } });
    await sleep(2000);

    // ---- the pictures ----
    browser = await chromium.launch();
    const errors = [];
    for (const SCHEME of SCHEMES) {
    const OUT = SCHEMES.length > 1 ? path.join(BASE_OUT, SCHEME) : BASE_OUT;
    fs.mkdirSync(OUT, { recursive: true });
    const defaults = { deviceScaleFactor: 2, colorScheme: SCHEME, timezoneId: ENV.TZ, locale: 'en-GB' };
    const wide = await browser.newContext({ ...defaults, viewport: { width: 1320, height: 920 } });
    const phone = await browser.newContext({ ...defaults, viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const open = async (ctx, hash) => {
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(`${hash}: ${e.message}`));
      p.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('/front-door/session')) errors.push(`${hash}: ${r.status()} ${r.url()}`); });
      await p.goto(`${srv.base}/${hash}`);
      await p.waitForFunction(() => typeof setView === 'function' && state.bots?.length >= 9 && state.dash, null, { timeout: 20000 });
      await p.waitForTimeout(1500);
      return p;
    };
    const shot = async (p, name) => { await p.waitForTimeout(800); await p.screenshot({ path: path.join(OUT, name) }); console.log('wrote', name); };

    // Home, the main panel's first page: the Board's tiles as large values, Today with Needs you (ADR 283).
    if (want('web-home.png')) { const p = await open(wide, '#home'); await p.waitForSelector('#view-home .home-tiles .home-card'); await p.waitForSelector('#home-panel .need-card'); await shot(p, 'web-home.png'); await p.close(); }
    // A bot's chat in the main panel, with its list beside it.
    if (want('web-bot.png')) { const p = await open(wide, `#bot/${news.id}`); await shot(p, 'web-bot.png'); await p.close(); }
    if (want('web-board.png')) { const p = await open(wide, '#dashboard'); await p.waitForSelector('#view-dashboard .dash-grid'); await shot(p, 'web-board.png'); await p.close(); }
    if (want('web-page.png')) {
      const tall = await browser.newContext({ ...defaults, viewport: { width: 1440, height: 1110 } });
      const p = await open(tall, `#bot/${watch.id}`);
      await p.locator('#bot-thread .page-chip').first().click();
      const viewer = p.locator('#doc-viewer');
      await viewer.locator('.dv-page .pb-title', { hasText: 'Home server' }).waitFor();
      await viewer.locator('[data-dv="full"]').click();
      await p.waitForTimeout(1500);
      await viewer.screenshot({ path: path.join(OUT, 'web-page.png') }); console.log('wrote web-page.png'); await p.close();
    }
    if (want('web-chief.png')) { const p = await open(wide, `#chief/${chat.id}`); await shot(p, 'web-chief.png'); await p.close(); }
    if (want('web-needs-you.png')) { const p = await open(wide, '#needs'); await shot(p, 'web-needs-you.png'); await p.close(); }
    if (want('web-project.png')) {
      const p = await open(wide, '#company');
      // The project opens its manager's conversation first (ADR 235).
      await p.locator('[data-cf-team-chat]', { hasText: 'Kitchen crew' }).click();
      await p.locator('#view-group').getByText(/fitting the worktop/).waitFor();
      await shot(p, 'web-project.png'); await p.close();
    }
    if (want('web-icon.png')) {
      const p = await open(wide, `#bot/${recipe.id}`);
      await p.locator('#bot-settings').first().click();
      await p.locator('#bs-figure').waitFor({ timeout: 10000 });
      await p.locator('#bs-figure').click();
      await p.locator('#bs-icons:not(.hidden)').waitFor();
      await shot(p, 'web-icon.png'); await p.close();
    }
    if (want('phone-list.png')) { const p = await open(phone, ''); await shot(p, 'phone-list.png'); await p.close(); }
    if (want('phone-chat.png')) { const p = await open(phone, `#bot/${recipe.id}`); await shot(p, 'phone-chat.png'); await p.close(); }
    if (want('phone-project.png')) { const p = await open(phone, '#company'); await shot(p, 'phone-project.png'); await p.close(); }
    if (want('phone-board.png')) { const p = await open(phone, '#dashboard'); await p.waitForSelector('#view-dashboard .dash-grid'); await shot(p, 'phone-board.png'); await p.close(); }
    if (want('phone-needs-you.png')) { const p = await open(phone, '#needs'); await shot(p, 'phone-needs-you.png'); await p.close(); }
    }
    if (errors.length) console.log('browser errors:\n' + errors.join('\n'));
  } finally {
    await browser?.close();
    for (const f of fs.existsSync(srv.out) ? fs.readdirSync(srv.out).filter((f) => /^hold/.test(f)) : []) fs.rmSync(path.join(srv.out, f));
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
