// Real web UI, the test server's stand-in model and a throwaway account. No keys, devices or photo library needed.
// With Playwright and its Chromium available to Node (locally or via NODE_PATH), run from the repository root:
// SCHEME=both node docs/screenshots/scene.cjs /tmp/botdot-raw
// node docs/screenshots/frame.cjs /tmp/botdot-raw docs/screenshots
// For a single theme use SCHEME=light or dark (default). ONLY=web-board.png,phone-board.png selects shots.
// Keep the separate Needs you and Drive Watch chats in the raw set for the launch gallery.
process.env.TZ = 'Europe/Brussels';
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright', { paths: [__dirname, process.cwd()] }));
const { startServer, makeBot, self, waitFor } = require('../../test/helpers');
const { shortName } = require('../../public/mentions');

const output = path.resolve(process.argv[2] || '.');
const schemes = process.env.SCHEME === 'both' ? ['dark', 'light'] : [process.env.SCHEME === 'light' ? 'light' : 'dark'];
const only = process.env.ONLY?.split(',');
const fence = (type, data) => `\`\`\`${type}\n${JSON.stringify(data)}\n\`\`\``;

// The bot writes a report with botdot's own page blocks.
const report = [
  fence('hero', { eyebrow: 'Drive Watch', title: 'Photo drive', lead: 'The last import took the drive past 85%. There is room for 130 GB more.' }),
  fence('kpi', [
    { label: 'Space used', value: 87, unit: '%', max: 100, sub: '870 GB of 1 TB', color: 'warn' },
    { label: 'Originals', value: 18420, sub: 'across 12 albums' },
    { label: 'Last import', value: 428, sub: 'photos from the coast' },
  ]),
  fence('grid', { columns: 2, blocks: [
    { type: 'chart', title: 'Space used over seven days', style: 'bar', unit: '%', labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], series: [{ label: 'Used', points: [72, 73, 76, 80, 81, 83, 87], color: 'warn' }] },
    { type: 'chart', title: 'Space by folder', style: 'hbar', unit: 'GB', bars: [{ label: 'Originals', value: 480 }, { label: 'Video', value: 260 }, { label: 'Edits', value: 105 }, { label: 'Previews', value: 25 }] },
  ] }),
  fence('callout', { title: 'Before you clear any space', text: 'Compare the checksums of the originals with the copies on the new drive. A matching file name alone tells us very little.', level: 'warn' }),
].join('\n\n');

function ok(response, what) {
  if (response.status >= 300) throw new Error(`${what}: ${response.status} ${JSON.stringify(response.data)}`);
  return response.data;
}

async function makeAccount(srv) {
  ok(await srv.api('/setup', { method: 'PUT', body: { done: true } }), 'setup');
  for (const e of (await srv.api('/whats-new')).data.entries) {
    ok(await srv.api('/whats-new/seen', { method: 'POST', body: { id: e.id } }), 'dismiss update');
  }
  const bot = async (name, color, icon, prompt, placement) => {
    const b = await makeBot(srv, { name, color, description: prompt, prompt });
    ok(await srv.api(`/bots/${b.id}`, { method: 'PUT', body: { outfit: { icon }, ...placement } }), name);
    return b;
  };
  const drive = await bot('Drive Watch', '#d85a30', 'server', 'Watch disk use. Report changes without moving files.', { pinned: 1 });
  const home = await bot('Home Helper', '#1d9e75', 'home', 'Read the room sensors and look after the lights.', { pinned: 2 });
  const mail = await bot('Inbox', '#7f77dd', 'inbox', 'Flag messages that need a reply.', { group: 'Daily' });
  const calendar = await bot('Day Planner', '#378add', 'calendar', 'Keep track of my next appointment.', { group: 'Daily' });
  const cook = await bot('Kitchen', '#d4537e', 'food', 'Suggest dinners from my shopping list.', { group: 'Daily' });
  const index = await bot('Librarian', '#1aa39a', 'camera', 'Index the albums on the original drive.', { group: 'Photos' });
  const check = await bot('Copy Check', '#9373de', 'folder', 'Compare file names and checksums from two drives.', { group: 'Photos' });
  return { drive, home, mail, calendar, cook, index, check };
}

// Photograph the question and its approval before the first reading. The script only reads a fixture
// in the bot's own workspace. The same tile, approved below, is the one in both Board captures.
async function proposeTile(srv, drive) {
  const chat = ok(await srv.api('/chief/chats', { method: 'POST' }), 'chief chat');
  const text = 'Put my photo drive on the Board. Check every five minutes and tell me if it goes above 85%.';
  srv.reply('**Drive Watch** can read the latest percentage from your server’s disk log every five minutes.\n\nCheck the command below. Once approved, it runs without a model call.');
  srv.hold();
  ok(await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text } }), 'chief message');
  const turn = await srv.nextRun((x) => x.stdin.includes('photo drive'), 'the Board request');
  const tile = ok(await srv.asChief('/dashboard/tiles', { method: 'POST', body: {
    kind: 'value', title: 'Photo drive', section: 'Storage', bot: drive.id, unit: '%', size: 'wide', every: 300,
    read: { type: 'script', script: 'tail -n 1 drive-used.txt' }, alert: { op: 'above', value: 85 }, levels: { warn: 85, bad: 95 },
    face: [{ type: 'kpi', bind: 'value', unit: '%', change: false, sub: 'Alert above 85%' }],
  } }), 'proposed tile');
  srv.release(turn);
  srv.unhold();
  await waitFor(async () => !(await srv.api(`/chief/chats/${chat.id}`)).data.busy, { what: 'the Chief’s reply' });
  ok(await srv.api('/read', { method: 'POST', body: { app: 'scene', chat: `chief:${chat.id}` } }), 'read the request');
  return { chat, tile };
}

async function fillBoard(srv, { drive, home, mail, calendar, cook }, tile) {
  const readings = path.join(srv.data, 'workspaces', drive.id, 'drive-used.txt');
  fs.mkdirSync(path.dirname(readings), { recursive: true });
  fs.writeFileSync(readings, '72\n');
  const route = `/dashboard/tiles/${tile.id}`;
  ok(await srv.api(route + '/approve', { method: 'POST', body: { approve: true } }), 'approve reading');
  await waitFor(async () => (await srv.api('/dashboard')).data.tiles.find((t) => t.id === tile.id)?.value?.text === '72', { what: 'first reading' });
  for (const used of [73, 76, 80, 81, 83, 87]) {
    fs.appendFileSync(readings, used + '\n');
    ok(await srv.api(route + '/tap', { method: 'POST', body: {} }), 'next reading');
  }
  const add = async (bot, section, title, fields) => ok(await srv.api('/dashboard/tiles', { method: 'POST', body: { kind: 'value', bot: bot.id, section, title, ...fields } }), title);
  const history = async (t, values) => {
    for (const value of values) ok(await srv.asChief(`/dashboard/tiles/${t.id}/value`, { method: 'PUT', body: { value } }), t.title);
  };
  await add(drive, 'Storage', 'Last import', { kind: 'custom', value: { count: 428, free: 130 }, face: [
    { type: 'status', text: '{{value.count}} new photos', level: 'ok' }, { type: 'text', text: '{{value.free}} GB free', muted: true },
  ] });
  const room = await add(home, 'House', 'Living room', { size: 'wide', face: [{ type: 'kpi', bind: 'value', unit: '°C', change: false }] });
  await history(room, [19.4, 19.8, 20.1, 20.5, 20.3, 20.9, 21.3, 21.5]);
  const light = (title, state) => add(home, 'House', title, { kind: 'switch', read: { type: 'script', script: 'echo ' + state }, turnOn: { type: 'script', script: 'true' }, turnOff: { type: 'script', script: 'true' } });
  const lamp = await light('Lamp', 'on');
  await light('Porch', 'off');
  const inbox = await add(mail, 'Today', 'Needs a reply', { face: [{ type: 'kpi', bind: 'value', change: false }] });
  await history(inbox, [1, 2, 4, 6, 4, 3]);
  const next = await add(calendar, 'Today', 'Next up', { value: '18:30 Photo club' });
  await add(cook, 'Today', 'Shopping', { kind: 'list', value: ['Leeks', 'Potatoes', 'Gruyère'] });
  ok(await srv.api('/dashboard/layout', { method: 'PUT', body: { sections: ['Storage', 'House', 'Today'], home: [tile.id, next.id, room.id, lamp.id] } }), 'home tiles');
  ok(await srv.api('/dashboard/refresh', { method: 'POST', body: { all: true } }), 'refresh');
}

async function writeReport(srv, drive) {
  srv.hold();
  const run = ok(await srv.api(`/bots/${drive.id}/run`, { method: 'POST', body: { prompt: 'Make a page showing what filled up the photo drive this week.' } }), 'report');
  const rec = await srv.nextRun((x) => x.self?.env && x.args.some((arg) => arg.includes(drive.name)), 'Drive Watch’s run');
  const saved = await self(srv, rec.self.env.RUN_TOKEN, 'page', { title: 'Photo drive', markdown: report, sources: ['Drive usage log', 'Folder sizes', 'Import history'] });
  if (!saved.data.ok || saved.data.problems?.length) throw new Error(`page: ${JSON.stringify(saved.data)}`);
  srv.reply('**428 new photos** took the drive from 83% to 87%. You have 130 GB free. The weekly report shows which folders take up the most space.');
  srv.release(rec);
  await srv.finished(run.id || run.run?.id);
  srv.unhold();
  srv.reply('Export a list of file names and checksums from each drive. **The two lists are enough.** You can leave the photos on the drives.\n\nI’ll flag missing files and any copies whose contents differ from the originals.');
  const question = ok(await srv.api(`/bots/${drive.id}/run`, { method: 'POST', body: { prompt: 'How can I check the new copy without uploading my photos?' } }), 'follow-up');
  await srv.finished(question.id || question.run?.id);
}

async function makeProject(srv, { index, check }) {
  const post = async (route, body) => ok(await srv.api('/company' + route, { method: 'POST', body }), route || 'project');
  await post('', { empty: true, name: 'Photo archive' });
  await post('/teams', { name: 'Archive team', bots: [index.id, check.id], lead: index.id });
  ok(await srv.api('/company', { method: 'PATCH', body: { board: ['calendar', 'todo'] } }), 'project board');
  const title = 'Copy check';
  fs.writeFileSync(path.join(srv.out, 'card-questions.txt'), JSON.stringify({ title, questions: [] }));
  srv.reply(fence('card', { title, show: 'table', value: '3', sub: 'originals missing', rows: [
    { label: 'Original files', value: '18,420' },
    { label: 'Matching copies', value: '18,417' },
    { label: 'Changed files', value: '0' },
  ] }));
  const card = (await post('/cards', { ask: 'Compare the file names and checksums in the two lists in the project folder.' })).cards.at(-1);
  await waitFor(async () => (await srv.api('/company')).data.company.cards.some((c) => c.id === card.id && c.state === 'ready'), { what: 'copy check' });
  const day = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  await post('/todos', { text: 'Copy the three missing originals', due: day(0) });
  await post('/todos', { text: 'Check the updated file lists', bot: check.id, due: day(2) });
  await post('/todos', { text: 'Check album names and dates', bot: index.id, due: day(3) });
  await post('/events', { title: 'Photo club', day: day(0), time: '18:30' });
  const group = (await srv.api('/group-chats')).data.find((g) => g.team);
  ok(await srv.api(`/group-chats/${group.id}`, { method: 'PUT', body: { category: 'Photos' } }), 'team category');
  const answer = (bot, text) => fs.writeFileSync(path.join(srv.out, `result-${shortName(bot.name)}.txt`), text);
  answer(index, 'I counted **18,420 originals** in 12 albums.\n\n@CopyCheck do the checksums match?');
  answer(check, '**18,417 match.** Three files are missing from the Coast album.\n\n- IMG_0421.RAW\n- IMG_0422.RAW\n- IMG_0423.RAW');
  fs.writeFileSync(path.join(srv.out, 'result-if-told.json'), JSON.stringify({
    'the last word as its lead': '**Keep the old drive.** Copy those three originals, then send us a fresh list to check.',
  }));
  const sent = ok(await srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body: { text: 'Is every photo on the new drive? Compare these two lists. Don’t move any files.' } }), 'team question');
  await waitFor(async () => {
    const chat = (await srv.api(`/group-chats/${group.id}/chat`)).data;
    return chat.items.find((x) => x.id === sent.id)?.answer;
  }, { timeout: 30000, what: 'the team’s comparison' });
  // Open the same read conversation in both themes. A first visit can redraw the list and
  // replace the team’s expand handler while its unread count clears.
  ok(await srv.api('/read', { method: 'POST', body: { app: 'scene', chat: `group:${group.id}` } }), 'read the comparison');
}

async function capture(browser, srv, shots) {
  for (const scheme of schemes) {
    const dir = schemes.length > 1 ? path.join(output, scheme) : output;
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, hash, ready, viewport] of shots) {
      const file = name + '.png';
      if (only && !only.includes(file)) continue;
      const phone = name.startsWith('phone-');
      const p = await browser.newPage({
        viewport: viewport || (phone ? { width: 390, height: 844 } : { width: 1160, height: 808 }),
        deviceScaleFactor: phone ? 3 : 2, isMobile: phone, hasTouch: phone, colorScheme: scheme,
        timezoneId: process.env.TZ, locale: 'en-GB',
      });
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('/front-door/session')) errors.push(`${r.status()} ${r.url()}`); });
      await p.goto(`${srv.base}/${hash}`);
      await p.waitForFunction(() => typeof state !== 'undefined' && state.dash && state.bots?.length);
      if (typeof ready === 'string') await p.locator(ready).first().waitFor();
      else await ready(p);
      await p.evaluate(() => document.fonts.ready);
      await p.screenshot({ path: path.join(dir, file), animations: 'disabled' });
      await p.close();
      if (errors.length) throw new Error(`${file}: ${errors.join('\n')}`);
      console.log('wrote', scheme, file);
    }
  }
}

(async () => {
  const srv = await startServer({ env: { TZ: process.env.TZ } });
  let browser;
  try {
    const bots = await makeAccount(srv);
    const { chat, tile } = await proposeTile(srv, bots.drive);
    browser = await chromium.launch();
    await capture(browser, srv, [
      ['web-chief', `#chief/${chat.id}`, '#chat-thread .need-card'],
      ['web-needs-you', '#needs', '#view-needs .need-card', { width: 1280, height: 800 }],
      ['phone-chief', `#chief/${chat.id}`, '#chat-thread .need-card'],
      ['phone-needs-you', '#needs', '#view-needs .need-card'],
    ]);
    await fillBoard(srv, bots, tile);
    await writeReport(srv, bots.drive);
    await makeProject(srv, bots);
    const driveChat = `#bot/${bots.drive.id}`;
    const team = async (p) => {
      await p.locator('[data-cf-team-chat]', { hasText: 'Archive team' }).click();
      await p.locator('#view-group .g-fold').press('Enter');
      await p.locator('#view-group').getByText(/IMG_0423/).first().waitFor();
    };
    const board = '#view-dashboard .tile-alert.passed';
    const bot = '#bot-thread .page-chip';
    const reportPage = async (p) => {
      await p.locator(bot).first().click();
      await p.locator('#doc-viewer .dv-page .pb-title', { hasText: 'Photo drive' }).waitFor();
    };
    await capture(browser, srv, [
      ['web-board', '#dashboard', async (p) => {
        await p.locator(board).waitFor();
        // Make room for the wide chart with the list's resize handle.
        for (let i = 0; i < 3; i++) await p.locator('#side-grip').press('ArrowLeft');
      }, { width: 1120, height: 792 }],
      ['web-project', '#company', team],
      ['web-home', '#home', async (p) => {
        await p.locator('#home-tab-activity').click();
        await p.locator('#home-panel .act').first().waitFor();
      }, { width: 1320, height: 880 }],
      ['web-bot', driveChat, bot],
      ['web-page', driveChat, reportPage, { width: 1080, height: 868 }],
      ['phone-list', '', '#kp-phone-board .kp-card'],
      ['phone-board', '#dashboard', board, { width: 390, height: 812 }],
      ['phone-project', '#company', '[data-cf-team-chat]'],
      ['phone-team', '#company', team],
      ['phone-chat', driveChat, bot],
      ['phone-page', driveChat, reportPage, { width: 390, height: 900 }],
    ]);
  } finally {
    await browser?.close();
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
