// Home, the main panel's first page from 1001 px (ADR 283, #1856): the part of public/home.js that draws Needs you, the
// Board's tiles with their buttons and Today, cut out and run against stand-ins, and where the page routes to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, cut, esc, words, element } = require('./web-page');

const home = read('home.js');
const texts = (h) => h.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const BOTS = [{ id: 'mail', name: 'Inbox Triage', color: '#7f77dd', state: 'idle', outfit: 'magnifier' }, { id: 'house', name: 'Home Helper', color: '#1d9e75', state: 'idle', outfit: 'wrench' }];

// home.js with what it takes from the other scripts: the Board's tiles, the keeper of a tile, the Needs you items.
// The list's drawHTML (list.js), as the page has it: what is drawn already is left alone.
const listDraw = (() => { const l = read('list.js'); return l.slice(l.indexOf('const drawnKey'), l.indexOf('// The Chief\'s row (Esc)')); })();
// What board.js gives Home, as the page has it: the line under a tile and which tiles act where they stand.
const board = read('board.js');
const boardBits = `${board.slice(board.indexOf('const tileNote ='), board.indexOf('// sourced:'))}\n${board.slice(board.indexOf('const tapsInPlace ='), board.indexOf('// What a tap changed is drawn'))}`;
// The pencil of a tile and the sizes (tile-size.js), as the page has them.
const penBits = board.slice(board.indexOf('const canAsk ='), board.indexOf('// A switch or a button as a row of the Controls box'));
const sizes = read('tile-size.js');
function page({ homeAuto = false, tiles = [], items = [], asking = [], runs = [], botRuns = [], bots = BOTS, root = null, pending = [], tapped = new Map(), popped = new Set(), features = [] } = {}) {
  const state = { dash: { tiles, pending, homeAuto }, bots, runs: botRuns, view: 'home', features };
  const calls = [];
  const win = {}; // the window's listeners
  const store = new Map();
  const els = root ? { '#view-home': root, ...root.parts } : {};
  const ctx = vm.createContext({
    ...words, esc, state, PEN: '<svg></svg>',
    boardTiles: () => tiles, canHome: () => true, chiefTitle: () => 'Chief of Staff', chiefFigure: () => '<i class="chief"></i>',
    botById: (id) => BOTS.find((b) => b.id === id) || null, groupBot: (t) => t.group || null,
    botFigure: (color, st, a, outfit) => `<i class="head" data-c="${color}"${outfit ? ` data-outfit="${outfit}"` : ''}></i>`, outfitOf: (b) => BOTS.find((x) => x.id === b?.id)?.outfit || null, stripKpi: (t, label = t.title) => `<span class="kp-card">${esc(label)}|${esc(t.value)}</span>`,
    needsItems: () => items, needsDone: new Map(), approveAll: () => ({ takes: [], label: "", line: "" }), decide: async () => {}, refreshNeeds: () => {}, batched: (list) => list, askingItems: () => asking, needsCount: () => items.length + asking.length,
    needRowHTML: (x, i, head, end = '') => `<div class="kp-need" data-need-row="${esc(x.key)}">${head}<b>${esc(x.title || x.key)}</b>${end}</div>`, needSquare: () => '', needCardHTML: (x) => `<div class="card" data-card="${esc(x.key)}"></div>`,
    Keypad: { projectOf: () => () => null }, spaceProjects: () => [], groupPicture: (g) => `<i class="group">${esc(g.name)}</i>`, needsOpen: new Set(),
    wireNeedRows() {}, setTimeout: () => 0, wireNeedCards() {}, wireBatchCards() {}, wireAsking() {}, toSeenNeed() {}, filling: () => false, retryRun: (b) => calls.push(['retryRun', b.dataset.retryRun]),
    openNeed: (x) => calls.push(['openNeed', x.key]), openNeedInChat() {}, showWait: (...a) => calls.push(['showWait', ...a]), renderContacts() {}, $$: (sel, from) => [...(from?.querySelectorAll?.(sel) || [])],
    activityRuns: () => runs, runFigure: (r) => `<i class="head" data-bot="${r.botId}"></i>`, plain: (t) => String(t || '').replace(/[#*_`]+/g, ' ').replace(/\s+/g, ' ').trim(),
    shortTime: (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
    $: (sel, from) => (from && from !== root ? from.querySelector?.(sel) : els[sel]) || null,
    fadeNotes() {}, canHome: () => true, setView: (...a) => calls.push(['setView', ...a]), openChief() {}, homePickOpen: () => false,
    tapped, popped, isWide: () => true, reducedMotion: () => true, placeAsk() {}, openAsk: (...a) => calls.push(['openAsk', ...a]),
    setTileSize() {}, stepTileSize: (...a) => calls.push(['stepTileSize', ...a]), redrawTiles() {}, getComputedStyle: () => ({}),
    blocksHTML: (list) => list.map((b) => `<b data-block="${b.type}">${esc(b.text || '')}</b>`).join(''),
    isKpiTile: (t) => t.kind !== 'group' && (t.look?.face || []).length === 1 && ['value', 'kpi'].includes(t.look.face[0].type),
    tapTile: (t) => calls.push(['tapTile', t.id]), showBoardTile: (t) => calls.push(['showBoardTile', t.id]),
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) },
    saveHome: (order) => calls.push(['saveHome', order]), moveHomeOnBoard: async (id, body) => calls.push(['moveHomeOnBoard', id, body]), requestAnimationFrame: (fn) => fn(), CSS: { escape: (s) => s },
    document: { body: element() }, addEventListener: (type, fn) => (win[type] ||= []).push(fn),
    removeEventListener: (type, fn) => { win[type] = (win[type] || []).filter((f) => f !== fn); },
  });
  vm.runInContext(`${listDraw}\n${boardBits}\n${penBits}\n${sizes}\n${home}\nObject.assign(this, { saveHomeOrder, homeStep, homeDropBefore, homeStepKey, stepHomeTile, homeDragging, tapHomeTile, homeTileHTML, homeBoardHTML, homeToday, homeRunLine, homeActivityHTML, renderHome, homeNeedsHTML, homeNeedsRows, homeFailed, homeReview, homeOpened });`, ctx);
  return { ctx, state, store, calls, win };
}

test('web: a tile on Home is its keeper\'s head and its value, with no button under it', () => {
  const { ctx } = page();
  const mail = ctx.homeTileHTML({ title: 'Unread mail', bot: 'mail', value: '14' });
  assert.match(mail, /<div class="home-card" role="button" tabindex="0" data-home-tile="">\s*<div class="what"><i class="head" data-c="#7f77dd" data-outfit="magnifier"><\/i><span>Unread mail<\/span><\/div>\s*<span class="kp-card">\|14<\/span>/, 'the value without a label of its own: the title is above it');
  assert.ok(!/open-btn|data-open-keeper|Open Inbox Triage/.test(mail), 'no "Open <bot>" button under the card: the tile itself is what acts');
  const none = ctx.homeTileHTML({ title: 'Disk', value: '62' });
  assert.match(none, /<i class="chief"><\/i>/, 'a tile nobody keeps is the Chief\'s');
  assert.match(ctx.homeTileHTML({ title: 'Team', group: 'house', value: '1' }), /<i class="head" data-c="#1d9e75" data-outfit="wrench"><\/i><span>Team/, 'a group of tiles: the head of the bot whose tiles they are');
});

test('web: Home\'s heading has the tiles chosen for it, a pencil for which, and the Board\'s own page behind All tiles', () => {
  const { ctx, state } = page({ tiles: [{ title: 'Unread mail', bot: 'mail', value: '14' }] });
  const h = ctx.homeBoardHTML();
  assert.match(h, /<h2>Board<\/h2>/);
  assert.match(h, /data-home-edit/);
  assert.match(h, /<button type="button" class="btn sm" data-board-all>All tiles<\/button>/);
  assert.equal((h.match(/class="home-tile size-small"/g) || []).length, 1);
  assert.match(page().ctx.homeBoardHTML(), /<p class="home-none">Nothing on it yet<\/p>/);
  state.dash = null;
  assert.equal(ctx.homeBoardHTML(), '', 'nothing until the Board is read');
});

const asked = [{ key: 'asks:bot:mail', bot: BOTS[0], text: 'Which invoice?' }];
const failedRun = (id, botId, over = {}) => ({ id, botId, status: 'error', startedAt: new Date().toISOString(), failure: { text: 'The site said no', retry: true }, ...over });

test('web: Needs you is the first section: a row for each card, then each question a bot asks, then each run that could not finish', () => {
  const { ctx } = page({ items: [{ key: 'a', title: 'Allow it' }], asking: asked, botRuns: [failedRun('r1', 'house')], features: ['run-retry'] });
  const h = ctx.homeNeedsHTML();
  assert.match(h, /^<div class="home-needs-head"><h2>Needs you<\/h2><\/div><div class="kp-needs home-needs" role="group" aria-label="Needs you">/);
  const at = (needle) => h.indexOf(needle);
  assert.ok(at('data-need-row="a"') > 0 && at('data-need-row="a"') < at('data-asking-row') && at('data-asking-row') < at('data-failed-row'), 'cards, questions, failed runs');
  assert.match(h, /<div class="kp-need asking" data-asking-row="asks:bot:mail">.*Which invoice\?.*data-home-reply="0">Reply<\/button>/);
  assert.equal(page().ctx.homeNeedsHTML(), '', 'nothing waits: no section, no "All done."');
});

test('web: a card in Needs you draws its bot with the bot\'s own icon, as the list does, and not the default one', () => {
  // The bot a card names is a lean copy with no outfit; the bot in `state.bots` has it.
  const lean = { id: 'mail', name: 'Inbox Triage', color: '#7f77dd' };
  const { ctx } = page({ items: [{ key: 'a', title: 'Allow it', bot: lean }], asking: [{ key: 'asks:bot:house', bot: BOTS[1], text: 'Which invoice?' }], botRuns: [failedRun('r1', 'house')], features: ['run-retry'] });
  const h = ctx.homeNeedsHTML();
  assert.match(h, /data-need-row="a"><i class="head" data-c="#7f77dd" data-outfit="magnifier"><\/i>/, 'the card');
  assert.match(h, /data-asking-row="asks:bot:house"><i class="head" data-c="#1d9e75" data-outfit="wrench"><\/i>/, 'the ask');
  assert.match(h, /data-failed-row="r1"><i class="head" data-c="#1d9e75" data-outfit="wrench"><\/i>/, 'the failed run');
});

test('web: Needs you keeps the Needs you page\'s Approve N, which a wide window has no page for', () => {
  const { ctx } = page({ items: [{ key: 'a', title: 'Allow it' }] });
  assert.ok(!/data-home-all/.test(ctx.homeNeedsHTML()), 'no button with nothing to approve together');
  ctx.approveAll = () => ({ takes: [{ key: 'a' }, { key: 'b' }], label: 'Approve 2', line: '' });
  assert.match(ctx.homeNeedsHTML(), /<div class="home-needs-head"><h2>Needs you<\/h2><button type="button" class="btn primary" data-home-all>Approve 2<\/button><\/div>/);
});

test('web: a run that could not finish has a row with its words, Details, and Try again where the server says it may be tried', () => {
  const { ctx } = page({ botRuns: [failedRun('r1', 'house')], features: ['run-retry'] });
  const h = ctx.homeNeedsHTML();
  assert.match(h, /<div class="kp-need failed" data-failed-row="r1">.*<b>Home Helper<\/b> <span>The site said no<\/span>/);
  assert.match(h, /data-home-details="0">Details<\/button><button type="button" class="kp-allow" data-retry-run="r1">Try again<\/button>/);
  const noRetry = (over, features = ['run-retry']) => page({ botRuns: [failedRun('r1', 'house', over)], features }).ctx.homeNeedsHTML();
  assert.ok(!/data-retry-run/.test(noRetry({ failure: { text: 'x', retry: false } })), 'the server says no: no Try again');
  assert.ok(!/data-retry-run/.test(noRetry({}, [])), 'a server without run-retry: no Try again');
  assert.match(noRetry({ failure: undefined, problem: 'Out of credit' }), /<span>Out of credit<\/span>/, 'else its problem');
  assert.match(noRetry({ failure: undefined }), /<span>Couldn&#39;t finish<\/span>/, 'else the plain words');
  // Only a bot whose newest real run failed, and that is not at work now.
  const f = (botRuns, bots) => [...page({ botRuns, bots }).ctx.homeFailed()].map((x) => x.run.id);
  assert.deepEqual(f([failedRun('new', 'house'), failedRun('old', 'house')]), ['new']);
  assert.deepEqual(f([{ id: 'ok', botId: 'house', status: 'success' }, failedRun('old', 'house')]), [], 'a run since that went well clears it');
  assert.deepEqual(f([failedRun('q', 'house', { quiet: true }), failedRun('r1', 'mail')]), ['r1'], 'a quiet run is not what the bot did');
  assert.deepEqual(f([failedRun('r1', 'house')], [{ ...BOTS[1], running: true }]), [], 'a bot at work is on its way again');
});

test('web: a run that could not finish is no wait: "Waiting on me" counts asks, cards and unread, as decided 2026-12-07', () => {
  assert.match(read('needs.js'), /const needsCount = \(\) => batched\(needsItems\(\)\)\.length \+ askingItems\(\)\.length;/);
  const { ctx } = page({ botRuns: [failedRun('r1', 'house')] });
  assert.equal(ctx.homeNeedsRows().total, 1, 'the section has its row');
});

test('web: Needs you shows five rows, then "+N more" for the rest', () => {
  const items = Array.from({ length: 7 }, (_, i) => ({ key: `k${i}`, title: `T${i}` }));
  const { ctx } = page({ items });
  const h = ctx.homeNeedsHTML();
  assert.equal((h.match(/data-need-row=/g) || []).length, 5);
  assert.match(h, /<button type="button" class="kp-needs-more" data-home-more>\+2 more<\/button>/);
});

test('web: Review opens a card under its row, and again closes it; a card with a place of its own opens there', () => {
  const { ctx, calls } = page({ items: [{ key: 'ask1', kind: 'ask', title: 'Go?' }, { key: 'job1', kind: 'job', title: 'Job' }] });
  assert.ok(!/home-open/.test(ctx.homeNeedsHTML()));
  ctx.homeReview({ key: 'ask1', kind: 'ask' });
  assert.match(ctx.homeNeedsHTML(), /<div class="need-grid home-open"><div class="card" data-card="ask1"><\/div><\/div>/, 'the card under its row');
  ctx.homeReview({ key: 'ask1', kind: 'ask' });
  assert.ok(!/home-open/.test(ctx.homeNeedsHTML()), 'closed again');
  ctx.homeReview({ key: 'job1', kind: 'job' });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['openNeed', 'job1']], 'a job is opened where jobs are');
});

test('web: Home is the page\'s start from 1001 px and the Chief below it; narrower, the Board\'s page stands for Home and the Needs you page for Needs you', () => {
  assert.match(cut('function setView(v, sub) {', '// Asked for by name'), /if \(v === 'home' && !isWide\(\)\) v = 'dashboard';/);
  assert.match(cut('function setView(v, sub) {', '// Asked for by name'), /if \(v === 'needs' && isWide\(\)\) v = 'home';/, 'a wide window has no Needs you page: it is the top of Home');
  assert.match(read('boot.js'), /isWide\(\) \? 'home' : 'chief'/);
  assert.match(read('boot.js'), /if \(!isWide\(\) && state\.view === 'home'\) setView\('dashboard'\)/, 'a window made narrower leaves Home');
  assert.match(read('index.html'), /<section id="view-home" class="view page home hidden"><\/section>/);
});

test('web: Home is drawn as soon as it opens, before the Board is read: its Today and Needs you wait for no refresh', () => {
  const view = cut('function show({ view: v, panel, via }, fresh = false) {', "$('#chat-row').classList.toggle('hidden'");
  const drawn = view.indexOf("if (changed && v === 'home') renderHome();");
  assert.ok(drawn > 0, 'showing Home draws it');
  assert.ok(drawn > view.indexOf("#home-panel').forEach((el) => { el.dataset.sig = ''; })"), 'after the cards are marked to be drawn again');
  // With the Board not read yet, Home still has its frame: Needs you, the Board's place, the heading of Today and its list.
  const { ctx, state } = page({ items: [{ key: 'a' }] });
  state.dash = null;
  assert.equal(ctx.homeBoardHTML(), '', 'the tiles come with the Board');
  assert.match(home, /<h2 id="home-today">\$\{tr\('Today'\)\}<\/h2>/, 'Today is in the frame');
});

test('web: a tile ticked or moved in the pick list shows on Home at once, before the Board is read again', () => {
  const board = read('board.js');
  const save = board.slice(board.indexOf('async function saveHome(home) {'), board.indexOf('function toggleHome(id) {'));
  assert.match(save, /state\.dash\.home = home;\n {2}drawHomeTiles\(\);/, 'drawn before the layout is saved');
  assert.match(save, /state\.dash\.home = before; drawHomeTiles\(\);/, 'and drawn back when the save fails');
  const draw = board.slice(board.indexOf('function drawHomeTiles() {'), board.indexOf('async function saveHome(home) {'));
  assert.match(draw, /renderContacts\(\);\n {2}if \(state\.view === 'home'\) renderHome\(\);\n {2}drawHomePick\(\);/, 'Home when it is on screen, then the pick list on its new heading');
});

test('web: Esc or a digit in Home\'s "Tiles on home" pick list stays in it: Home is not swapped for a chat', () => {
  assert.match(read('board.js'), /if \(homePick && e\.key === 'Escape'\) \{ e\.preventDefault\(\); closeHomePick\(\); \}/, 'its Esc closes it and is taken');
  const list = read('list.js');
  const keys = list.slice(list.indexOf('function onListKey(e) {'));
  const guard = keys.indexOf("if (typeof homePickOpen === 'function' && homePickOpen()) return;");
  assert.ok(guard > 0 && guard < keys.indexOf('Keypad.press('), 'the list\'s keys wait while it is open');
});


// ---------- Activity (#1857) ----------
const at = (h, m, d = 0) => { const t = new Date(); t.setDate(t.getDate() + d); t.setHours(h, m, 0, 0); return t.toISOString(); };
const run = (id, botId, startedAt, over = {}) => ({ id, botId, botName: BOTS.find((b) => b.id === botId)?.name, startedAt, status: 'success', result: `${id} done`, ...over });
const NOON = new Date(); NOON.setHours(12, 0, 0, 0);

test('web: Activity is today\'s runs, since local midnight, newest first; yesterday, quiet and waiting runs are not in it', () => {
  const { ctx } = page();
  const today = ctx.homeToday([
    run('old', 'mail', at(9, 5)), run('new', 'house', at(11, 30)), run('mid', 'mail', at(10, 0)),
    run('yesterday', 'mail', at(23, 59, -1)), run('quiet', 'mail', at(11, 0), { quiet: true }),
    run('queued', 'mail', at(11, 10), { status: 'queued' }), run('nostart', 'mail', undefined),
  ], NOON.getTime());
  assert.deepEqual([...today.map((r) => r.id)], ['new', 'mid', 'old']);
  assert.deepEqual([...ctx.homeToday([run('late', 'mail', at(0, 1))], NOON.getTime()).map((r) => r.id)], ['late'], 'a minute after midnight is today');
  assert.deepEqual([...ctx.homeToday([run('then', 'mail', at(12, 0, -1))], NOON.getTime())], [], 'the same time yesterday is not');
});

test('web: an Activity line is the bot\'s head and name, what it did, and the time', () => {
  const { ctx } = page();
  const h = ctx.homeActivityHTML([run('a', 'mail', at(9, 30), { result: '**Sorted** 14 emails' })], NOON.getTime());
  assert.match(h, /^<ul class="act-list"><li class="act"><i class="head" data-bot="mail"><\/i><span class="act-what"><b>Inbox Triage<\/b> Sorted 14 emails<\/span><time class="when" datetime="[^"]+">09:30<\/time><\/li><\/ul>$/);
  assert.equal(ctx.homeRunLine(run('r', 'mail', at(9, 0), { status: 'running' })), 'Working…');
  assert.equal(ctx.homeRunLine(run('e', 'mail', at(9, 0), { status: 'error' })), "Couldn't finish");
  assert.equal(ctx.homeRunLine(run('s', 'mail', at(9, 0), { status: 'interrupted' })), 'Stopped');
  assert.equal(ctx.homeRunLine(run('t', 'mail', at(9, 0), { status: 'stopped', result: 'half an answer' })), 'Stopped', 'a run ended with Stop');
  assert.equal(ctx.homeRunLine(run('j', 'mail', at(9, 0), { result: '', jobName: 'Morning sweep' })), 'Morning sweep');
  assert.equal(ctx.homeRunLine(run('d', 'mail', at(9, 0), { result: '' })), 'Done');
  const bad = ctx.homeActivityHTML([run('x', 'mail', at(9, 0), { botName: '<img onerror=x>', result: '<b>hi</b>' })], NOON.getTime());
  assert.ok(!/<img|<b>hi/.test(bad), 'what a bot wrote is text, not markup');
});

test('web: a day with no run says so in one plain line', () => {
  const { ctx } = page();
  assert.equal(ctx.homeActivityHTML([run('old', 'mail', at(9, 0, -1))], NOON.getTime()), '<p class="home-none">No runs today yet.</p>');
  assert.equal(ctx.homeActivityHTML([], NOON.getTime()), '<p class="home-none">No runs today yet.</p>');
});

test('web: Activity reads the runs Settings > Activity reads, and is drawn again with each refresh like Needs you', () => {
  assert.match(home, /homeActivityHTML\(runs = activityRuns\(\)/);
  assert.match(read('runs.js'), /function activityRuns\(\)/);
  assert.match(cut('function showNeeds() {', 'function '), /if \(state\.view === 'home'\) renderHome\(\);/, 'every refresh draws Home\'s open tab');
});

// Home's root with the parts renderHome draws into.
const homeRoot = () => {
  const parts = {};
  const root = element(parts);
  for (const id of ['#home-needs', '#home-board', '#home-panel']) parts[id] = element({}, { setAttribute() {} });
  root.parts = parts;
  return root;
};

test('web: Home draws Needs you when something waits, hides it when nothing does, and always draws Today', () => {
  const root = homeRoot();
  const waiting = [{ key: 'a', title: 'Allow it' }];
  const { ctx } = page({ root, items: waiting, runs: [run('a', 'mail', new Date().toISOString())] });
  ctx.renderHome();
  assert.ok(!root.parts['#home-needs'].classList.contains('hidden'));
  assert.match(root.parts['#home-needs'].innerHTML, /<h2>Needs you<\/h2>/);
  assert.match(root.parts['#home-panel'].innerHTML, /class="act-list"/, 'Today is a list, not a tab');
  const quiet = homeRoot();
  const none = page({ root: quiet });
  none.ctx.renderHome();
  assert.ok(quiet.parts['#home-needs'].classList.contains('hidden'), 'nothing waits: Needs you is not there');
  assert.match(quiet.parts['#home-panel'].innerHTML, /No runs today yet/);
});

test('web: a new run shows on Today at the next draw', () => {
  const root = homeRoot();
  const runs = [];
  const { ctx } = page({ root, runs });
  ctx.renderHome();
  assert.match(root.parts['#home-panel'].innerHTML, /No runs today yet/);
  runs.push(run('a', 'mail', new Date().toISOString()));
  ctx.renderHome();
  assert.match(root.parts['#home-panel'].innerHTML, /class="act-list"/, 'the run that came is drawn');
});

test('web: Home has no tabs: Needs you, the Board and Today stand one under the other', () => {
  assert.ok(!/HOME_TABS|homeTabsHTML|pickHomeTab|homeTabKey|botdot\.home\.tab/.test(home));
  assert.ok(!/class="tab"/.test(home));
  const frame = home.slice(home.indexOf("root.innerHTML = `<section id=\"home-needs\""), home.indexOf("root.addEventListener('click'"));
  assert.ok(frame.indexOf('id="home-needs"') < frame.indexOf('id="home-board"') && frame.indexOf('id="home-board"') < frame.indexOf('id="home-today"'), 'Needs you, Board, Today');
});


// ---------- Tiles that act (#1892) ----------
const SW = { id: 'sw', kind: 'switch', title: 'Lamp', bot: 'house', value: 'Off', look: { tap: 'toggle', dot: { filled: false, big: true } } };
const BTN = { id: 'go', kind: 'button', title: 'Gate', bot: 'house', value: 'Go', look: { tap: 'act', dot: { filled: true, big: true } } };
const NUM = { id: 'n', kind: 'value', title: 'Unread', bot: 'mail', value: '14', look: { tap: 'chat', dot: { filled: true } } };

test('web: every tile on Home is a button for the keyboard, and a switch says whether it is on', () => {
  const { ctx } = page();
  const off = ctx.homeTileHTML(SW);
  assert.match(off, /<div class="home-card" role="button" tabindex="0" data-home-tile="sw" aria-pressed="false">/);
  assert.match(ctx.homeTileHTML({ ...SW, look: { ...SW.look, dot: { filled: true, big: true } } }), /data-home-tile="sw" aria-pressed="true"/);
  assert.match(ctx.homeTileHTML({ ...SW, look: { ...SW.look, dot: { filled: null, big: true } } }), /aria-pressed="false"/, 'a switch not known is not pressed');
  for (const t of [BTN, NUM]) assert.match(ctx.homeTileHTML(t), new RegExp(`role="button" tabindex="0" data-home-tile="${t.id}">`), 'no aria-pressed on what is not a switch');
});

test('web: a tile on Home has the Board page\'s line under it: waiting for the OK, what a tap said, the pop', () => {
  const tapped = new Map([['sw', 'Asked Home Helper']]);
  const popped = new Set(['go']);
  const { ctx } = page({ pending: [{ id: 'n' }], tapped, popped });
  assert.match(ctx.homeTileHTML(SW), /<div class="tile-sub">Asked Home Helper<\/div>/);
  assert.match(ctx.homeTileHTML(BTN), /class="home-card pop"/);
  const waiting = ctx.homeTileHTML(NUM);
  assert.match(waiting, /class="home-card waiting"/);
  assert.match(waiting, /<div class="tile-sub">Waiting for your OK<\/div>/, 'the words the Board page has');
  assert.match(ctx.homeTileHTML({ ...BTN, id: 'x', error: 'boom' }), /<div class="tile-sub">Couldn&#39;t update<\/div>/);
  assert.ok(!/tile-sub/.test(ctx.homeTileHTML({ ...BTN, id: 'quiet' })), 'no line when there is nothing to say');
});

test('web: a switch or a button acts in place on Home with the Board page\'s tapTile; any other tile opens the Board at it', () => {
  const { ctx, calls } = page({ tiles: [SW, BTN, NUM, { id: 'sl', kind: 'slider', title: 'Dim', look: { tap: 'panel' } }, { id: 'sw2', kind: 'switch', title: 'Odd', look: { tap: 'panel' } }] });
  for (const id of ['sw', 'go', 'n', 'sl', 'sw2']) ctx.tapHomeTile(id);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['tapTile', 'sw'], ['tapTile', 'go'], ['showBoardTile', 'n'], ['showBoardTile', 'sl'], ['showBoardTile', 'sw2']]);
  ctx.tapHomeTile('gone');
  assert.equal(calls.length, 5, 'a tile that is gone does nothing');
  // One implementation: Home never makes the call itself.
  assert.ok(!/\/tap`|dashboard\/tiles/.test(home), 'the tap call is board.js\'s');
  assert.match(board, /waiting \? setView\('needs'\) : tapTile\(t\)/, 'the Board page taps with the same function');
});

test('web: a tile that waits for the OK opens its card under its row in Needs you, as the Board page takes you to Needs you', () => {
  const card = { key: 'tile:sw', kind: 'tile', t: SW, title: 'Lamp' };
  const { ctx, calls } = page({ pending: [{ id: 'sw' }], tiles: [SW], items: [card] });
  ctx.tapHomeTile('sw');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['setView', 'home']], 'Home is shown, and nothing is sent');
  assert.ok(ctx.homeOpened.has('tile:sw'));
  assert.match(ctx.homeNeedsHTML(), /data-card="tile:sw"/, 'its card is there under its row');
});

test('web: a click or Enter or Space on a tile of Home taps it', () => {
  const root = homeRoot();
  root.scrollTop = 0;
  const { ctx, calls } = page({ root, tiles: [SW, NUM] });
  ctx.renderHome();
  const tile = (id) => ({ closest: (sel) => (sel === '[data-home-tile]' ? { dataset: { homeTile: id } } : null) });
  root.listeners.click.forEach((f) => f({ target: tile('sw') }));
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['tapTile', 'sw']]);
  // The keys: on the tile itself only, so a key typed inside it is left alone.
  const el = { click() { calls.push(['click']); }, dataset: { homeTile: 'sw' } };
  const key = (k, target = el) => { const e = { key: k, target, prevented: false, preventDefault() { this.prevented = true; } }; target.closest = () => el; root.listeners.keydown.forEach((f) => f(e)); return e; };
  assert.ok(key('Enter').prevented);
  assert.ok(key(' ').prevented);
  assert.ok(!key('a').prevented);
  assert.ok(!key('Enter', { closest: () => el }).prevented, 'a key from inside is not the tile\'s');
  assert.equal(calls.filter((c) => c[0] === 'click').length, 2);
});

test('web: the Board page at a tile: its group open, its heading shown, then in view and focused', () => {
  const src = board.slice(board.indexOf('function showBoardTile(t) {'), board.indexOf('async function tapTile(t) {'));
  const seen = [];
  const el = { scrollIntoView: (o) => seen.push(['scroll', o.block]), focus: (o) => seen.push(['focus', o.preventScroll]) };
  const make = (filter) => {
    const tiles = [{ id: 'g', kind: 'group', section: 'Garden' }, { id: 'in', parent: 'g', section: 'Garden' }, { id: 'top', section: '' }];
    const ctx = vm.createContext({
      state: { dash: { tiles } }, openGroups: new Set(), saveOpenGroups: () => seen.push(['saved']), boardFilter: filter,
      setView: (v) => seen.push(['setView', v]), renderDashboard: () => seen.push(['render']), reducedMotion: () => false,
      CSS: { escape: (x) => x }, $: (sel) => (sel === '#view-dashboard [data-tile="in"]' || sel === '#view-dashboard [data-tile="top"]' ? el : null),
    });
    vm.runInContext(`${src}\nthis.showBoardTile = showBoardTile;`, ctx);
    return ctx;
  };
  const a = make('Garden');
  a.showBoardTile({ id: 'in', parent: 'g', section: 'Garden' });
  assert.ok(a.openGroups.has('g'), 'a tile inside a group opens the group');
  assert.equal(a.boardFilter, 'Garden', 'its group is under the heading that is shown: it stays');
  assert.deepEqual(JSON.parse(JSON.stringify(seen.splice(0))), [['saved'], ['setView', 'dashboard'], ['render'], ['scroll', 'center'], ['focus', true]]);
  const b = make('Kitchen');
  b.showBoardTile({ id: 'top', section: '' });
  assert.equal(b.boardFilter, '', 'another heading is shown: all of them, so the tile is there');
  seen.length = 0;
  const g = make('Kitchen');
  g.showBoardTile({ id: 'in', parent: 'g', section: 'Garden' });
  assert.equal(g.boardFilter, '', 'the heading of its group, not another one');
  seen.length = 0;
  const c = make('');
  c.showBoardTile({ id: 'gone' });
  assert.deepEqual(JSON.parse(JSON.stringify(seen.splice(0))).slice(-1), [['render']], 'a tile not drawn is not scrolled to');
});

test('web: a tap that Home started is drawn on Home too, not only on the Board page', () => {
  const draws = [];
  const src = board.slice(board.indexOf('function redrawTiles() {'), board.indexOf('// The Board\'s page at one tile'));
  const run = (view) => { const ctx = vm.createContext({ state: { view }, renderDashboard: () => draws.push('board'), renderHome: () => draws.push('home') }); vm.runInContext(`${src}\nredrawTiles();`, ctx); };
  run('dashboard');
  run('home');
  assert.deepEqual(draws, ['board', 'board', 'home']);
  const tap = board.slice(board.indexOf('async function tapTile(t) {'), board.indexOf('\n}\n', board.indexOf('async function tapTile(t) {')));
  assert.ok(!/renderDashboard\(\)/.test(tap), 'tapTile redraws through redrawTiles only');
});

// ---------- changing, removing and resizing a tile where it stands on Home (ADR 323, #2042) ----------

test('web: a tile on Home has the size the server holds, the Board page\'s pencil and its three edges, only where the server offers them', () => {
  const t = { id: 'a', title: 'Disk', value: '62', size: 'big' };
  const plain = page().ctx.homeTileHTML(t);
  assert.match(plain, /<div class="home-tile size-big">/, 'the size is a class, as on the Board page');
  assert.ok(!/data-tile-edit|data-rz/.test(plain), 'no pencil without tile-change, no edges without tile-size');
  assert.match(page().ctx.homeTileHTML({ ...t, size: undefined, wide: true }), /class="home-tile size-wide"/, 'a server of before sends wide only');
  assert.match(page().ctx.homeTileHTML({ id: 'b', title: 'x', value: '1' }), /class="home-tile size-small"/);
  const full = page({ features: ['tile-change', 'tile-size'] }).ctx.homeTileHTML(t);
  assert.match(full, /<span>Disk<\/span><button type="button" class="tile-edit" data-tile-edit aria-label="Change">/, 'the pencil in the tile\'s heading line, in the card');
  for (const edge of ['e', 's', 'se']) assert.match(full, new RegExp(`<span class="tile-rz ${edge}" data-rz="${edge}" aria-hidden="true"></span>`));
  assert.match(full, /<\/div>\s*<span class="tile-rz/, 'the edges are the tile\'s, after the card closes, not the card\'s: a press on them taps nothing');
  assert.match(page({ features: ['tile-change'] }).ctx.homeTileHTML(t), /data-tile-edit/);
  assert.ok(!/data-rz/.test(page({ features: ['tile-change'] }).ctx.homeTileHTML(t)));
});

test('web: on Home the pencil, a right-click and a long press with a finger open the ask for that tile, and a click that ends a press taps nothing', () => {
  const root = homeRoot();
  const { ctx, calls } = page({ root, tiles: [SW, NUM], features: ['tile-change'] });
  const timers = [];
  Object.assign(ctx, { setTimeout: (fn) => timers.push(fn), clearTimeout: (n) => { timers[n - 1] = null; } });
  ctx.renderHome();
  const card = (id) => ({ dataset: { homeTile: id }, closest: (sel) => (sel === '[data-home-tile]' ? card(id) : null) });
  const fire = (type, e) => root.listeners[type].forEach((f) => f(e));
  // The pencil: inside a card. It asks, it does not tap.
  fire('click', { target: { closest: (sel) => (sel === '[data-tile-edit]' ? { closest: () => card('n') } : null) } });
  assert.deepEqual(JSON.parse(JSON.stringify(calls.splice(0))), [['openAsk', NUM, true]], 'the ask of the tile, drawn under Home\'s card');
  // A right-click.
  let prevented = false;
  fire('contextmenu', { target: card('sw'), preventDefault() { prevented = true; } });
  assert.ok(prevented);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.splice(0))), [['openAsk', SW, true]]);
  // The click after it taps nothing, once; the next does.
  fire('pointerdown', { pointerType: 'mouse', target: card('sw') });
  fire('click', { target: card('sw') });
  assert.deepEqual(JSON.parse(JSON.stringify(calls.splice(0))), [['tapTile', 'sw']], 'a new press ends it');
  // A finger held: the ask opens after the wait, and the click that follows taps nothing.
  const finger = { pointerType: 'touch', target: card('n') };
  fire('pointerdown', finger);
  assert.equal(timers.length, 1);
  timers[0]();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.splice(0))), [['openAsk', NUM, true]]);
  fire('click', { target: card('n') });
  assert.deepEqual(calls, [], 'the click that lets go of a long press is not a tap');
  // A finger lifted early is a tap, not a long press.
  fire('pointerdown', finger);
  fire('pointerup', {});
  assert.equal(timers[1], null, 'the wait is cancelled');
  // A mouse's press waits for nothing.
  const before = timers.length;
  fire('pointerdown', { pointerType: 'mouse', target: card('n') });
  assert.equal(timers.length, before);
});

test('web: without tile-change a right-click on Home\'s tile is the browser\'s own, and nothing is held', () => {
  const root = homeRoot();
  const { ctx, calls } = page({ root, tiles: [SW], features: [] });
  ctx.renderHome();
  let prevented = false;
  root.listeners.contextmenu.forEach((f) => f({ target: { closest: () => ({ dataset: { homeTile: 'sw' } }) }, preventDefault() { prevented = true; } }));
  assert.ok(!prevented);
  assert.deepEqual(calls, []);
});

test('web: Shift and an arrow on a focused tile of Home step its size, on the tile itself only', () => {
  const root = homeRoot();
  const wide = { ...NUM, size: 'wide' };
  const { ctx, calls } = page({ root, tiles: [wide], features: ['tile-size'] });
  ctx.renderHome();
  const el = { dataset: { homeTile: 'n' } };
  el.closest = (sel) => (sel === '[data-home-tile]' ? el : null);
  const key = (k, extra = {}, target = el) => { const e = { key: k, target, shiftKey: true, prevented: false, preventDefault() { this.prevented = true; }, ...extra }; root.listeners.keydown.forEach((f) => f(e)); return e; };
  assert.ok(key('ArrowRight').prevented);
  assert.ok(key('ArrowUp').prevented);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.splice(0))), [['stepTileSize', 'n', 'big'], ['stepTileSize', 'n', 'small']], 'right: the next size, up: the one before');
  assert.ok(!key('ArrowRight', { shiftKey: false }).prevented, 'an arrow alone is not a step');
  assert.ok(!key('ArrowRight', {}, { closest: (sel) => (sel === '[data-home-tile]' ? el : null) }).prevented, 'a key from inside the tile is its own');
  assert.deepEqual(calls, []);
  // Without tile-size the keys are not taken.
  const offRoot = homeRoot();
  const off = page({ root: offRoot, tiles: [wide], features: [] });
  off.ctx.renderHome();
  const e = { key: 'ArrowRight', shiftKey: true, target: el, prevented: false, preventDefault() { this.prevented = true; } };
  offRoot.listeners.keydown.forEach((f) => f(e));
  assert.ok(!e.prevented);
  assert.deepEqual(off.calls, []);
});

test('web: Home is not drawn again while a tile\'s edge is held, and the pop of a tile stands under it again after a draw', () => {
  assert.match(home, /if \(!root \|\| tileResizing\(\) \|\| homeDragging\(\)\) return;/);
  assert.match(home, /fadeNotes\(\$\('#home-board', root\)\);\n {2}placeAsk\(\);/);
  assert.match(home, /wireTileResize\(root, \{ sel: '\.home-tile', idOf: [^}]*save: setTileSize, redraw: redrawTiles \}\);/, 'the same drag as the Board page\'s, saving with the same call');
});

test('web: Home shows a tile\'s own view there; else a bigger tile\'s whole face, and a small one\'s first number (home-view)', () => {
  const { ctx } = page();
  const face = [{ type: 'kpi', text: '35' }, { type: 'kpi', text: '1185' }, { type: 'text', text: 'Traffic fell' }];
  const blocksOf = (h) => [...h.matchAll(/data-block="(\w+)">([^<]*)/g)].map((m) => `${m[1]}:${m[2]}`);
  const small = ctx.homeTileHTML({ id: 'p', title: 'PostHog', size: 'small', value: '35', look: { face } });
  assert.match(small, /class="kp-card">\|35/, 'small: the first number, large');
  assert.deepEqual(blocksOf(small), []);
  const wide = ctx.homeTileHTML({ id: 'p', title: 'PostHog', size: 'wide', value: '35', look: { face } });
  assert.deepEqual(blocksOf(wide), ['kpi:35', 'kpi:1185', 'text:Traffic fell'], 'wide: the whole face, as the Board draws it');
  const own = ctx.homeTileHTML({ id: 'p', title: 'PostHog', size: 'small', value: '35', look: { face, home: [{ type: 'kpi', text: '3' }] } });
  assert.deepEqual(blocksOf(own), ['kpi:3'], 'its own view wins, whatever its size');
  const one = ctx.homeTileHTML({ id: 'd', title: 'Disk', size: 'wide', value: '62', look: { face: [{ type: 'kpi', text: '62' }] } });
  assert.deepEqual(blocksOf(one), [], 'a face of one number stays the large number');
  const ctl = ctx.homeTileHTML({ id: 'l', title: 'Lamp', size: 'wide', value: 'on', look: { face: [{ type: 'row', blocks: [{ type: 'slider' }] }] } });
  assert.deepEqual(blocksOf(ctl), [], 'a control has no place on Home\'s card');
});

test('web: the pencil\'s ask from Home tells the server where it came from', () => {
  assert.match(board, /body: \{ text, \.\.\.\(asking\.home \? \{ where: 'home' \} : \{\}\) \}/);
});

// ---------- Home's tiles moved where they stand ----------
test('web: a tile is stepped one place earlier or later, and stays where it is at the ends', () => {
  const { ctx } = page();
  const ids = ['a', 'b', 'c'];
  assert.deepEqual([...ctx.homeStep(ids, 'b', -1)], ['b', 'a', 'c']);
  assert.deepEqual([...ctx.homeStep(ids, 'b', 1)], ['a', 'c', 'b']);
  assert.equal(ctx.homeStep(ids, 'a', -1), null, 'nothing before the first');
  assert.equal(ctx.homeStep(ids, 'c', 1), null, 'nothing after the last');
  assert.equal(ctx.homeStep(ids, 'x', 1), null, 'a tile that is not on Home');
  assert.deepEqual(ids, ['a', 'b', 'c'], 'the list given is not changed');
});

test('web: a tile held over another goes before it from its left half, after it from its right half; above and below, first and last', () => {
  const { ctx } = page();
  const row = [{ id: 'a', left: 0, top: 0, right: 90, bottom: 50 }, { id: 'b', left: 100, top: 0, right: 190, bottom: 50 }, { id: 'c', left: 200, top: 0, right: 290, bottom: 50 }];
  assert.equal(ctx.homeDropBefore(row, 20, 10), 'a', 'left half of a: before a');
  assert.equal(ctx.homeDropBefore(row, 160, 10), 'c', 'right half of b: before the one after b');
  assert.equal(ctx.homeDropBefore(row, 260, 10), null, 'right half of the last: the end');
  assert.equal(ctx.homeDropBefore(row, 95, 10), undefined, 'in the gap between two: where it is');
  assert.equal(ctx.homeDropBefore(row, 150, -20), 'a', 'above all of them: first');
  assert.equal(ctx.homeDropBefore(row, 150, 200), null, 'below all of them: last');
  assert.equal(ctx.homeDropBefore([], 5, 5), undefined);
});

test('web: Alt and an arrow on a focused tile step it, saved as the pencil\'s list saves; other keys are not taken', () => {
  const root = homeRoot();
  const { ctx, calls } = page({ root, tiles: [SW, NUM], features: [] });
  ctx.renderHome();
  const el = { dataset: { homeTile: 'sw' } };
  el.closest = (sel) => (sel === '[data-home-tile]' ? el : null);
  const key = (k, extra = {}, target = el) => { const e = { key: k, target, altKey: true, prevented: false, preventDefault() { this.prevented = true; }, ...extra }; root.listeners.keydown.forEach((f) => f(e)); return e; };
  assert.ok(key('ArrowRight').prevented);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.splice(0))), [['saveHome', ['n', 'sw']]], 'later: after the next tile, the whole order saved');
  assert.ok(key('ArrowLeft').prevented, 'the first has no place before it: nothing saved, and the browser does not go Back on it');
  assert.deepEqual(calls.splice(0), []);
  assert.ok(!key('ArrowRight', { altKey: false }).prevented, 'an arrow alone is not a step');
  assert.ok(!key('ArrowRight', { altKey: true, shiftKey: true }).prevented, 'Shift is the size\'s');
  assert.ok(!key('ArrowRight', {}, { closest: () => el }).prevented, 'a key from inside the tile is its own');
  assert.deepEqual(calls, []);
});

// Two or three tiles in a grid, drawn side by side; each knows where it stands from its place among the children.
function homeGrid(ids) {
  const grid = { children: [] };
  grid.append = (el) => { grid.children = [...grid.children.filter((x) => x !== el), el]; };
  grid.insertBefore = (el, next) => { const rest = grid.children.filter((x) => x !== el); rest.splice(next ? rest.indexOf(next) : rest.length, 0, el); grid.children = rest; };
  for (const id of ids) {
    const card = { dataset: { homeTile: id } };
    const tile = element({ '[data-home-tile]': card }, { parentElement: grid });
    tile.getBoundingClientRect = () => { const i = grid.children.indexOf(tile); return { left: i * 100, top: 0, right: i * 100 + 90, bottom: 50 }; };
    Object.defineProperty(tile, 'nextElementSibling', { get: () => grid.children[grid.children.indexOf(tile) + 1] || null });
    card.closest = (sel) => (sel === '.home-tile' ? tile : null);
    tile.card = card;
    grid.children.push(tile);
  }
  return grid;
}
function press(grid, id, win, at = [10, 10], extra = {}) {
  const card = grid.children.find((t) => t.card.dataset.homeTile === id).card;
  return { card, down: { button: 0, pointerType: 'mouse', clientX: at[0], clientY: at[1], target: { closest: (sel) => (sel === '[data-home-tile]' ? card : null) }, ...extra } };
}
const ids = (grid) => grid.children.map((t) => t.card.dataset.homeTile);

test('web: a mouse drags a tile among the others on Home: they make room, and letting go saves the order', () => {
  const root = homeRoot();
  const { ctx, calls, win } = page({ root, tiles: [SW, NUM], features: [] });
  ctx.renderHome();
  const grid = homeGrid(['a', 'b', 'c']);
  const { down } = press(grid, 'a', win);
  root.listeners.pointerdown.forEach((f) => f(down));
  win.pointermove.forEach((f) => f({ clientX: 12, clientY: 10 }));
  assert.deepEqual(ids(grid), ['a', 'b', 'c'], 'a few pixels are still a tap: nothing moves');
  win.pointermove.forEach((f) => f({ clientX: 250, clientY: 10 }));
  assert.deepEqual(ids(grid), ['b', 'c', 'a'], 'held over the right half of the last: it goes to the end, the others made room');
  assert.ok(ctx.homeDragging());
  win.pointermove.forEach((f) => f({ clientX: 120, clientY: 10 }));
  assert.deepEqual(ids(grid), ['b', 'a', 'c'], 'and on the way back, between');
  assert.ok(grid.children[1].classList.contains('drag-ghost'));
  win.pointerup.forEach((f) => f({ type: 'pointerup' }));
  assert.deepEqual(JSON.parse(JSON.stringify(calls.splice(0))), [['saveHome', ['b', 'a', 'c']]], 'the order drawn is the order saved');
  assert.ok(!ctx.homeDragging());
  assert.ok(!grid.children[1].classList.contains('drag-ghost'));
  assert.deepEqual([win.pointermove, win.pointerup, win.pointercancel].map((l) => l.length), [0, 0, 0], 'the window listens to nothing more');
});

test('web: Esc, or letting go where it began, leaves Home\'s tiles as they were and saves nothing', () => {
  const root = homeRoot();
  const { ctx, calls, win } = page({ root, tiles: [SW, NUM], features: [] });
  ctx.renderHome();
  for (const way of ['escape', 'same place']) {
    const grid = homeGrid(['a', 'b', 'c']);
    root.listeners.pointerdown.forEach((f) => f(press(grid, 'a', win).down));
    win.pointermove.forEach((f) => f({ clientX: 250, clientY: 10 }));
    assert.deepEqual(ids(grid), ['b', 'c', 'a']);
    if (way === 'escape') win.keydown.forEach((f) => f({ key: 'Escape', preventDefault() {} }));
    else { win.pointermove.forEach((f) => f({ clientX: 30, clientY: 10 })); win.pointerup.forEach((f) => f({ type: 'pointerup' })); }
    assert.deepEqual(ids(grid), ['a', 'b', 'c'], way);
    assert.deepEqual(calls, [], way);
    assert.ok(!ctx.homeDragging());
  }
});

test('web: a press on the pencil, a control, a finger, a right button or a lone tile does not start a drag; a mouse on a card does', () => {
  const held = (extra = {}, inside = null, count = 3) => {
    const root = homeRoot();
    const { ctx, win } = page({ root, tiles: [SW, NUM], features: [] });
    ctx.renderHome();
    const grid = homeGrid(['a', 'b', 'c'].slice(0, count));
    const p = press(grid, 'a', win, [10, 10], extra);
    if (inside) p.down.target = { closest: (sel) => (sel === '[data-home-tile]' ? p.card : sel.includes(inside) ? {} : null) };
    root.listeners.pointerdown.forEach((f) => f(p.down));
    return !!win.pointermove?.length;
  };
  assert.ok(held(), 'a mouse on a card');
  assert.ok(held({ pointerType: 'pen' }), 'a pen');
  assert.ok(!held({ pointerType: 'touch' }), 'a finger: the long press is the change pop, a drag the scroll');
  assert.ok(!held({ button: 2 }), 'the right button: the change pop');
  assert.ok(!held({}, '[data-tile-edit]'), 'the pencil');
  assert.ok(!held({}, 'input'), 'a control in the card');
  assert.ok(!held({}, null, 1), 'one tile has no other place');
});

test('web: Home is not drawn again under a tile in hand, and the click that lets it go taps nothing', () => {
  assert.match(home, /tileResizing\(\) \|\| homeDragging\(\)/);
  assert.match(home, /if \(ev\.type !== 'pointercancel'\) dropNextClick\(\);/);
  const root = homeRoot();
  const { ctx, calls, win } = page({ root, tiles: [SW, NUM], features: [] });
  ctx.renderHome();
  const grid = homeGrid(['a', 'b']);
  root.listeners.pointerdown.forEach((f) => f(press(grid, 'a', win).down));
  win.pointermove.forEach((f) => f({ clientX: 150, clientY: 10 }));
  const before = root.parts['#home-board'].innerHTML;
  root.parts['#home-board'].innerHTML = 'untouched';
  ctx.renderHome();
  assert.equal(root.parts['#home-board'].innerHTML, 'untouched', 'a draw while it is held leaves the page alone');
  win.pointerup.forEach((f) => f({ type: 'pointerup' }));
  assert.ok(before !== undefined);
  assert.equal(win.click?.length, 1, 'the next click is caught');
  win.click[0]({ stopPropagation() {}, preventDefault() {} });
  assert.deepEqual(calls.filter((c) => c[0] !== 'saveHome'), [], 'and it taps no tile');
});

test('web: on an automatic Home a moved tile moves on the Board, so Home stays automatic; a chosen Home saves its list', async () => {
  const tiles = [{ id: 'a', section: '' }, { id: 'b', section: 'House' }, { id: 'c', section: 'House' }];
  const auto = page({ tiles, homeAuto: true });
  await auto.ctx.saveHomeOrder(['b', 'a', 'c'], 'b');
  assert.deepEqual(JSON.parse(JSON.stringify(auto.calls)), [['moveHomeOnBoard', 'b', { section: '', parent: null, before: 'a' }]],
    'before the tile after it, under that tile\'s heading; no chosen list saved');
  auto.calls.splice(0);
  await auto.ctx.saveHomeOrder(['b', 'c', 'a'], 'a');
  assert.deepEqual(JSON.parse(JSON.stringify(auto.calls[0])), ['moveHomeOnBoard', 'a', { section: 'House', parent: null, before: null }], 'last: at the end, under the heading of the tile before it');
  const chosen = page({ tiles, homeAuto: false });
  await chosen.ctx.saveHomeOrder(['b', 'a', 'c'], 'b');
  assert.deepEqual(JSON.parse(JSON.stringify(chosen.calls)), [['saveHome', ['b', 'a', 'c']]]);
});
