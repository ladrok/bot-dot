// Home, the main panel's first page from 1001 px (ADR 283, #1856): the part of public/home.js that draws the Board's
// tiles with their buttons and the Today tabs, cut out and run against stand-ins, and where the page routes to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, cut, esc, words, element } = require('./web-page');

const home = read('home.js');
const texts = (h) => h.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const BOTS = [{ id: 'mail', name: 'Inbox Triage', color: '#7f77dd', state: 'idle' }, { id: 'house', name: 'Home Helper', color: '#1d9e75', state: 'idle' }];

// home.js with what it takes from the other scripts: the Board's tiles, the keeper of a tile, the Needs you items.
// The list's drawHTML (list.js), as the page has it: what is drawn already is left alone.
const listDraw = (() => { const l = read('list.js'); return l.slice(l.indexOf('const drawnKey'), l.indexOf('// The Chief\'s row (Esc)')); })();
function page({ tiles = [], items = [], runs = [], kept = null, root = null } = {}) {
  const state = { dash: { tiles }, bots: BOTS };
  const store = new Map(kept ? [['botdot.home.tab', kept]] : []);
  const els = root ? { '#view-home': root, ...root.parts } : {};
  const ctx = vm.createContext({
    ...words, esc, state, PEN: '<svg></svg>',
    boardTiles: () => tiles, canHome: () => true, chiefTitle: () => 'Chief of Staff', chiefFigure: () => '<i class="chief"></i>',
    botById: (id) => BOTS.find((b) => b.id === id) || null, groupBot: (t) => t.group || null,
    botFigure: (color) => `<i class="head" data-c="${color}"></i>`, stripKpi: (t, label = t.title) => `<span class="kp-card">${esc(label)}|${esc(t.value)}</span>`,
    needsItems: () => items, batched: (list) => list,
    drawNeedCards: (panel) => { panel.innerHTML = '<div class="need-grid"></div>'; panel.dataset.sig = 'cards'; },
    activityRuns: () => runs, runFigure: (r) => `<i class="head" data-bot="${r.botId}"></i>`, plain: (t) => String(t || '').replace(/[#*_`]+/g, ' ').replace(/\s+/g, ' ').trim(),
    shortTime: (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
    $: (sel, from) => (from && from !== root ? from.querySelector?.(sel) : els[sel]) || null,
    fadeNotes() {}, canHome: () => true, setView() {}, openChief() {}, homePickOpen: () => false,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) },
  });
  vm.runInContext(`${listDraw}\n${home}\nObject.assign(this, { HOME_TABS, homeTileHTML, homeBoardHTML, homeTabsHTML, homeToday, homeRunLine, homeActivityHTML, pickHomeTab, homeTabKey, renderHome });`, ctx);
  return { ctx, state, store };
}

test('web: a tile on Home is its keeper\'s head and its value, with the button that opens the keeper under it', () => {
  const { ctx } = page();
  const mail = ctx.homeTileHTML({ title: 'Unread mail', bot: 'mail', value: '14' });
  assert.match(mail, /<div class="home-card">\s*<div class="what"><i class="head" data-c="#7f77dd"><\/i><span>Unread mail<\/span><\/div>\s*<span class="kp-card">\|14<\/span>/, 'the value without a label of its own: the title is above it');
  assert.match(mail, /<button type="button" class="open-btn" data-open-keeper="mail"><span>Open Inbox Triage<\/span>/);
  const none = ctx.homeTileHTML({ title: 'Disk', value: '62' });
  assert.match(none, /data-open-keeper=""><span>Open Chief of Staff<\/span>/, 'a tile nobody keeps is the Chief\'s');
  assert.match(none, /<i class="chief"><\/i>/);
  assert.match(ctx.homeTileHTML({ title: 'Team', group: 'house', value: '1' }), /data-open-keeper="house"><span>Open Home Helper/, 'a group of tiles: the bot whose tiles they are');
});

test('web: Home\'s heading has the tiles chosen for it, a pencil for which, and the Board\'s own page behind All tiles', () => {
  const { ctx, state } = page({ tiles: [{ title: 'Unread mail', bot: 'mail', value: '14' }] });
  const h = ctx.homeBoardHTML();
  assert.match(h, /<h1>Board<\/h1>/);
  assert.match(h, /data-home-edit/);
  assert.match(h, /<button type="button" class="btn sm" data-board-all>All tiles<\/button>/);
  assert.equal((h.match(/class="home-tile"/g) || []).length, 1);
  assert.match(page().ctx.homeBoardHTML(), /<p class="home-none">Nothing on it yet<\/p>/);
  state.dash = null;
  assert.equal(ctx.homeBoardHTML(), '', 'nothing until the Board is read');
});

test('web: Today\'s tabs are a list: Needs you first, with how many wait, selected', () => {
  const items = [{ key: 'a' }, { key: 'b' }];
  const { ctx } = page({ items });
  assert.deepEqual([...ctx.HOME_TABS.map((t) => t.id)], ['needs', 'activity']);
  const h = ctx.homeTabsHTML();
  assert.match(h, /<button type="button" class="tab" role="tab" id="home-tab-needs" aria-controls="home-panel" aria-selected="true" tabindex="0" data-home-tab="needs">Needs you<span class="count hot">2<\/span><\/button>/);
  assert.match(h, /id="home-tab-activity" aria-controls="home-panel" aria-selected="false" tabindex="-1" data-home-tab="activity">Activity<\/button>/, 'no count on Activity, and only the open tab is reached by Tab');
  assert.equal(texts(page().ctx.homeTabsHTML()), 'Needs you Activity', 'no count while nothing waits');
  // Another tab is one entry more.
  ctx.HOME_TABS.push({ id: 'third', label: () => 'Third', count: () => 0, draw() {} });
  assert.equal((ctx.homeTabsHTML().match(/role="tab"/g) || []).length, 3);
});

test('web: Home\'s cards are the Needs you page\'s: both draw them with drawNeedCards', () => {
  assert.match(home, /drawNeedCards\(panel, needsItems\(\)/);
  assert.match(cut('function renderNeeds() {', '// The cards of what waits'), /drawNeedCards\(root, items,/);
  const draw = cut('function drawNeedCards(root, items, head', '// A form open in a card');
  assert.match(draw, /wireNeedCards\(root, items\);\n {2}wireBatchCards\(root, drawn\);/, 'the same calls');
});

test('web: Home is the page\'s start from 1001 px and the Chief below it; narrower, the Board\'s page stands for Home', () => {
  assert.match(cut('function setView(v, sub) {', '// Asked for by name'), /if \(v === 'home' && !isWide\(\)\) v = 'dashboard';/);
  assert.match(read('boot.js'), /isWide\(\) \? 'home' : 'chief'/);
  assert.match(read('boot.js'), /if \(!isWide\(\) && state\.view === 'home'\) setView\('dashboard'\)/, 'a window made narrower leaves Home');
  assert.match(read('index.html'), /<section id="view-home" class="view page home hidden"><\/section>/);
});

test('web: Home is drawn as soon as it opens, before the Board is read: its Today and Needs you wait for no refresh', () => {
  const view = cut('function show({ view: v, panel, via }, fresh = false) {', "$('#chat-row').classList.toggle('hidden'");
  const drawn = view.indexOf("if (changed && v === 'home') renderHome();");
  assert.ok(drawn > 0, 'showing Home draws it');
  assert.ok(drawn > view.indexOf("#home-panel').forEach((el) => { el.dataset.sig = ''; })"), 'after the cards are marked to be drawn again');
  // With the Board not read yet, Home still has its frame: the heading of Today, its tabs and its panel.
  const { ctx, state } = page({ items: [{ key: 'a' }] });
  state.dash = null;
  assert.equal(ctx.homeBoardHTML(), '', 'the tiles come with the Board');
  assert.match(home, /<h2 id="home-today">\$\{tr\('Today'\)\}<\/h2>/, 'Today is in the frame, so the list\'s Needs you row can scroll to it');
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
  for (const id of ['#home-board', '#home-tabs', '#home-panel']) parts[id] = element({}, { setAttribute() {} });
  root.parts = parts;
  return root;
};

test('web: the tab opens drawn at once and keeps its place on the device: back on Needs you its cards come back', () => {
  const root = homeRoot();
  const { ctx, state, store } = page({ root, runs: [run('a', 'mail', new Date().toISOString())] });
  ctx.renderHome();
  assert.equal(root.parts['#home-panel'].dataset.tab, 'needs');
  assert.match(root.parts['#home-panel'].innerHTML, /need-grid/);
  ctx.pickHomeTab('activity');
  assert.equal(state.homeTab, 'activity');
  assert.equal(store.get('botdot.home.tab'), 'activity', 'kept for this device');
  assert.match(root.parts['#home-panel'].innerHTML, /class="act-list"/, 'its rows are there at once');
  assert.match(root.parts['#home-tabs'].innerHTML, /id="home-tab-activity"[^>]*aria-selected="true"/);
  ctx.pickHomeTab('needs');
  assert.match(root.parts['#home-panel'].innerHTML, /need-grid/, 'the cards are drawn again, not skipped as drawn');
  assert.ok(!/act-list/.test(root.parts['#home-panel'].innerHTML));
});

test('web: a new run shows on the open Activity tab at the next draw; the tab kept on the device opens the page', () => {
  const root = homeRoot();
  const runs = [];
  const { ctx } = page({ root, runs, kept: 'activity' });
  ctx.renderHome();
  assert.match(root.parts['#home-panel'].innerHTML, /No runs today yet/, 'a stored Activity opens on Activity');
  runs.push(run('a', 'mail', new Date().toISOString()));
  ctx.renderHome();
  assert.match(root.parts['#home-panel'].innerHTML, /class="act-list"/, 'the run that came is drawn');
  assert.equal(page({ kept: 'nonsense' }).state.homeTab, 'needs', 'a tab that is not one is not kept');
});

test('web: the arrow keys, Home and End move between the tabs, and the list\'s key handler never sees them', () => {
  const root = homeRoot();
  const { ctx, state } = page({ root });
  ctx.renderHome();
  const press = (key, id) => {
    const e = { key, target: { closest: () => ({ dataset: { homeTab: id } }) }, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
    ctx.homeTabKey(e);
    return e;
  };
  let e = press('ArrowRight', 'needs');
  assert.equal(state.homeTab, 'activity');
  assert.ok(e.prevented && e.stopped, 'the key is taken');
  press('ArrowRight', 'activity');
  assert.equal(state.homeTab, 'needs', 'it wraps round');
  press('ArrowLeft', 'needs');
  assert.equal(state.homeTab, 'activity');
  press('Home', 'activity');
  assert.equal(state.homeTab, 'needs');
  press('End', 'needs');
  assert.equal(state.homeTab, 'activity');
  e = press('a', 'needs');
  assert.ok(!e.prevented && !e.stopped, 'a key that is not the tabs\' is left to the page');
  assert.equal(state.homeTab, 'activity');
  assert.match(read('list.js'), /if \(e\.defaultPrevented \|\| e\.isComposing/, 'a key already taken is not the list\'s');
  assert.match(home, /root\.addEventListener\('keydown', homeTabKey\)/);
});
