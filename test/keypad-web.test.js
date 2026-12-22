// A phone's home and the list's keys on the web page (#495, #498, ADR 029, ADR 283): the part of public/list.js that
// draws them and takes the digits, Esc and Ctrl+K, cut out and run against stand-ins with what a botdot server sends,
// beside the list's own state line (contactLine) and a group's (groups.js). And the stylesheet: from 1001 px the list
// and the main panel, below it the list or a phone's home.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const Motion = require('../public/motion.js');
const { read, cut, esc, element, words } = require('./web-page');
const { rulesAt, winner } = require('./css-rules');

const css = read('style.css');
const html = read('index.html');
const groupsSrc = read('groups.js');
const texts = (h) => h.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
// A part of groups.js, from one line of it up to another.
const cutGroups = (from, to) => { const a = groupsSrc.indexOf(from), b = groupsSrc.indexOf(to, a); assert.ok(a >= 0 && b > a, `groups.js has "${from}"`); return groupsSrc.slice(a, b); };

const NEWS = { id: 'news', name: 'News Watcher', color: '#378add', state: 'working', group: 'Home', order: 1, running: true, description: 'Reads the feeds' };
const INBOX = { id: 'inbox', name: 'Inbox Sweeper', color: '#1d9e75', state: 'idle', group: 'Money', order: 1, asks: { text: 'Archive 212 newsletters?' } };
const LIGHTS = { id: 'lights', name: 'Home Lights', color: '#e24b4a', state: 'idle', group: 'Home', order: 2 };
const GARDEN = { id: 'garden', name: 'Garden Log', color: '#ef9f27', state: 'idle', group: 'Home', order: 3, pinned: 1 };
const BOTS = [NEWS, INBOX, LIGHTS, GARDEN];
const EVENING = { id: 'g1', name: 'Evening', members: ['lights', 'news', 'garden', 'inbox'], category: 'Home', pinned: 0, order: 1, working: ['lights'], asks: null, last: null };
const at = (n) => `2026-10-17T08:${String(n).padStart(2, '0')}:00.000Z`;

// Elements whose buttons are found in their HTML: `[data-…]` gives one stand-in per value, the same while it stays.
function holder() {
  const buttons = new Map();
  const el = element({}, {
    querySelectorAll: (sel) => {
      const attr = (sel.match(/^\[data-([\w-]+)\]$/) || [])[1];
      if (!attr) return [];
      return [...el.innerHTML.matchAll(new RegExp(`data-${attr}(?![\\w-])(?:="([^"]*)")?`, 'g'))].map(([, value = '']) => {
        const key = `${attr}=${value}`;
        if (!buttons.has(key)) buttons.set(key, element({}, { dataset: { [attr.replace(/-(\w)/g, (_, c) => c.toUpperCase())]: value }, onclick: null }));
        return buttons.get(key);
      });
    },
  });
  el.click = (attr, value = '') => el.querySelectorAll(`[data-${attr}]`).find((b) => b.dataset[attr.replace(/-(\w)/g, (_, c) => c.toUpperCase())] === value).onclick();
  return el;
}

// The page: its state, a phone's home and what it asked for. shown: whether the window is wide (from 1001 px), where the digits work.
// folded: the list's folded categories, as localStorage holds them ('\u0000' is Other).
function page({ bots = BOTS, groups = [EVENING], runs = [], dash = null, view = 'chief', botId = null, shown = true, features = ['groups'], folded = [], catchUp: away = null } = {}) {
  const state = { features, bots: JSON.parse(JSON.stringify(bots)), groups: JSON.parse(JSON.stringify(groups)), runs, dash, view, botId, groupId: null, chats: [{ id: 'c1' }], catchUpLine: away };
  const said = { views: [], chief: [], focused: 0, puts: [], toasts: [], answers: [], opened: [] };
  const lib = vm.createContext({ ...words });
  for (const f of ['unread.js', 'opening-line.js', 'keypad.js', 'catch-up.js']) vm.runInContext(read(f), lib);
  const doc = { '#modal': { open: false },
    '#kp-phone-board': holder(), '#kp-sections': holder(), '#kp-catch-up': holder(), '#kp-chief': holder(), '#kp-needs': holder(), '#kp-phone-needs': holder(),
    '#contact-search': element({}, { focus: () => said.focused++, select() {} }) };
  const ctx = vm.createContext({
    Motion, state, esc, ...words, JSON, CatchUp: lib.CatchUp, catchUp: lib.CatchUp.keeper({ getItem: () => (away ? JSON.stringify({ front: 1, on: true, done: '' }) : null), setItem() {} }), Unread: lib.Unread, OpeningLine: lib.OpeningLine, Keypad: lib.Keypad, openingLines: lib.OpeningLine.keeper(),
    Figure: { svg: (st, color) => `<svg class="fig" data-st="${st}" data-c="${color}"></svg>` },
    botFigure: (color, st = 'idle') => `<div class="avatar head" data-st="${st}" data-c="${color}"></div>`,
    md: (t) => `<p>${esc(t)}</p>`,
    tintOf: (c) => c || '#888', CHIEF_COLOR: '#d85a30', chiefFigure: () => '<div class="avatar head chief"></div>', outfitOf: () => null,
    answerNeed: (x, yes) => said.answers.push([x.key, yes]), needsItems: () => [], needScope: () => null,
    setView: (v, sub) => said.views.push([v, sub]), openHome: (today) => said.views.push(['home', today]), openChiefChat: (id) => said.chief.push(id),
    api: async (path, { method, body }) => { said.puts.push([method, path, JSON.parse(JSON.stringify(body))]); return {}; }, toast: (t) => said.toasts.push(t), refresh: () => {},
    localStorage: (() => { const m = new Map([['botdot.groups.folded', JSON.stringify(folded)]]); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; })(),
    getComputedStyle: (el) => ({ display: el.display }), matchMedia: () => ({ matches: shown }), requestAnimationFrame: (f) => f(), setTimeout: (f) => f(),
    $: (sel) => doc[sel] ?? null, $$: (sel, root) => (root ? root.querySelectorAll(sel) : []),
  });
  vm.runInContext(`const CHIEF_BOT = { id: 'chief', name: 'Chief of Staff' };
    ${cut("// ---------- the Chief's name", "// ---------- end of the Chief's name")}
    ${cut('const plain = (t) =>', '// ---------- the list\'s width ----------')}
    ${cut('function contactLine(b, r, working)', 'function drawContacts(')}
    ${cut('// ---------- the pages of rows and keys', '// ---------- search in every chat ----------')}
    ${cut('function foldedGroups()', '// Drag a bot or a group anywhere')}
    ${cut('// Unpinned ones get a place in their group back', '// Chips for picking')}
    ${cut('function shortTime(iso)', '// When a message in a chat was sent')}
    ${cut('// ---------- the block kit ----------', "// A chart's series as it draws them")}
    const needLine = (x) => x.line || '';
    const said = (v) => (typeof v === 'string' ? v.trim() : ''), readAnswers = () => null, tooLong = () => false, rowsCut = () => false, actLabel = () => '';
    ${cut('// The bots something waits for', '// The banner: one small head')}
    const renderContacts = () => drawKeypad();
    ${cut('// The tiles of the Board', '// The strip at the top of the list')}
    const botById = (id) => state.bots.find((x) => x.id === id);
    ${cutGroups('const groupMembers = ', '// Every group, each with')}
    ${cutGroups('const memberName = ', '// The line of each member at work')}
    ${cutGroups('const turnLines = new Map();', '// ---------- the list ----------')}
    ${cutGroups('// The picture of a group:', '// What the picture is drawn from')}
    ${cutGroups('// A group\'s row in the list: the line under its name', 'function groupContactHTML(g, wide = false) {')}
    ${cutGroups('// A group\'s place in a category is counted', '// What the search box finds a group by')}
    ${cutGroups('// A group dragged in the list', '// ---------- making and changing a group')}
    function drawKeypad() { drawKeypadSections(keypadPages()); }
    Object.assign(this, { drawKeypad, drawKeypadNeeds, onKeypadKey: onListKey, sayTurnLine, shortTime, openChief });`, ctx);
  ctx.drawKeypad();
  // A key pressed with the page's focus on `target` (the page itself unless said).
  const key = (k, more = {}) => {
    const e = { key: k, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, target: { matches: () => false, isContentEditable: false }, defaultPrevented: false, prevented: false, preventDefault() { e.prevented = true; }, ...more };
    ctx.onKeypadKey(e);
    return e.prevented;
  };
  return { ctx, state, said, doc, key,
    sections: () => doc['#kp-sections'].innerHTML, catchUpSlot: () => doc['#kp-catch-up'], phoneBoard: () => doc['#kp-phone-board'].innerHTML, chief: () => doc['#kp-chief'].innerHTML };
}
// A key's state is a dot on its head, said only when it is not quiet: [kind, what it says], or null for none.
const dotOf = (key) => { const m = key.match(/<i class="key-dot (\w+)" role="img" aria-label="([^"]*)"><\/i>/); return m && [m[1], m[2]]; };
const titleOf = (key) => key.match(/ title="([^"]*)"/)[1];
const noState = (inner) => inner.replace(/<i class="key-dot [\s\S]*?<\/i>/, '');
// A category's heading: [name, the dot's colour or ''] (#635: no count; Pinned has none).
const headOf = (inner) => { const m = inner.match(/>([^<]*)(?:<span class="chev closed">▾<\/span>)?(?:<i class="kp-dot" style="--c:([^"]*)"><\/i>)?(?:<i class="kp-busy"><\/i>)?<\/button>$/); return [m[1], m[2] || '']; };
// One key by its bot's name.
const keyNamed = (h, name) => h.match(new RegExp(`<button class="key[^"]*" data-(?:section-)?key="[\\d.]+"[^>]*title="${name}(?: · [^"]*)?"[^>]*>[\\s\\S]*?</button>`))[0];

// ---------- what a key shows (a phone's home; the list's rows say the same, list.js statusLine) ----------

test('web: a working bot\'s key has a green dot, and says what it does; a group\'s says which member works on what (#664)', () => {
  const p = page({ runs: [{ id: 'r1', botId: 'lights', status: 'success', result: 'Off at 23:30', startedAt: at(1) }] });
  const news = () => keyNamed(p.sections(), 'News Watcher');
  assert.deepEqual(dotOf(news()), ['working', 'Working'], 'working without a line yet');
  assert.equal(titleOf(news()), 'News Watcher · Working');
  p.ctx.openingLines.sync([{ chat: 'bot:news', runId: 'r9', text: 'Reading 14 feeds' }]);
  p.ctx.drawKeypad();
  assert.deepEqual(dotOf(news()), ['working', 'Reading 14 feeds…']);
  assert.equal(titleOf(news()), 'News Watcher · Reading 14 feeds…');
  assert.equal(dotOf(keyNamed(p.sections(), 'Home Lights')), null, 'done is quiet: no dot, and nothing said');
  assert.equal(titleOf(keyNamed(p.sections(), 'Home Lights')), 'Home Lights');
  assert.deepEqual(dotOf(keyNamed(p.sections(), 'Evening')), ['working', 'Home Lights: Working…']);
  assert.doesNotMatch(p.sections(), /class="prev|key-st/, 'no line under a name');
});

test('web: a group\'s key shows up to three heads, and while a member works who it is', () => {
  const p = page({ groups: [{ ...EVENING, working: [], asks: { botId: 'inbox', text: 'Which lamp?' } }] });
  const group = keyNamed(p.sections(), 'Evening');
  assert.equal((group.match(/<i><svg class="fig"/g) || []).length, 3, 'three of its four members');
  assert.match(group, /group-pic/);
  assert.deepEqual(dotOf(group), ['needs', 'Needs you'], 'a member that asks');
});

test('web: a key says its state with a dot on its head, and only when it is not quiet: working, needs you, unread, couldn\'t finish (#664)', () => {
  const p = page({
    bots: [{ ...NEWS }, { ...INBOX }, { ...LIGHTS, unread: 2 }, { ...GARDEN }, { id: 'calm', name: 'Calm', color: '#888', state: 'idle', group: 'Home', order: 4 }, { id: 'oops', name: 'Oops', color: '#888', state: 'idle', group: 'Home', order: 5 }, { id: 'lots', name: 'Lots', color: '#888', state: 'idle', group: 'Home', order: 6, unread: 12 }],
    groups: [],
    runs: [{ id: 'r1', botId: 'news', status: 'running', startedAt: at(1) }, { id: 'r2', botId: 'garden', status: 'success', result: 'Watered', startedAt: at(5) }, { id: 'r3', botId: 'oops', status: 'error', startedAt: at(6) }],
  });
  const dot = (name) => dotOf(keyNamed(p.sections(), name));
  assert.deepEqual(dot('News Watcher'), ['working', 'Working']);
  assert.deepEqual(dot('Inbox Sweeper'), ['needs', 'Needs you'], 'it asks');
  assert.deepEqual(dot('Home Lights'), ['unread', '2 unread']);
  assert.deepEqual(dot('Lots'), ['unread', '12 unread']);
  assert.deepEqual(dot('Oops'), ['failed', 'Couldn&#39;t finish'], 'escaped as the page writes it');
  assert.equal(dot('Garden Log'), null, 'done says nothing');
  assert.equal(dot('Calm'), null, 'idle says nothing');
  assert.equal(titleOf(keyNamed(p.sections(), 'Calm')), 'Calm', 'a quiet key is its name');
  assert.equal(titleOf(keyNamed(p.sections(), 'Lots')), 'Lots · 12 unread', 'the state is in the title for whoever hovers or listens');
  assert.match(keyNamed(p.sections(), 'News Watcher'), /<span class="key-head">[\s\S]*<i class="key-dot working"[^>]*><\/i><\/span><span class="name">News Watcher<\/span><\/button>$/, 'the dot is on the head, the name alone under it');
});

test('web: a bot whose own head draws Needs you or Couldn\'t finish gets no second dot on its key', () => {
  const p = page({ bots: [{ ...INBOX, state: 'needs_you' }, { ...LIGHTS, state: 'failed' }, { ...GARDEN, state: 'working', running: true }], groups: [] });
  for (const name of ['Inbox Sweeper', 'Home Lights']) assert.equal(dotOf(keyNamed(p.sections(), name)), null, `${name}: the head has it`);
  assert.equal(titleOf(keyNamed(p.sections(), 'Inbox Sweeper')), 'Inbox Sweeper · Needs you', 'and the title still says it');
  assert.deepEqual(dotOf(keyNamed(p.sections(), 'Garden Log')), ['working', 'Working'], 'a head draws no dot for work: the key does');
});

test('web: a key whose bot a card in Needs you waits for says Needs you; a group\'s key the state of its line (#397)', () => {
  const p = page();
  const dot = (name) => dotOf(keyNamed(p.sections(), name))?.[0] ?? null;
  assert.equal(dot('Home Lights'), null);
  p.ctx.drawKeypadNeeds([{ key: 'j', kind: 'job', bot: LIGHTS }], () => {});
  assert.equal(dot('Home Lights'), 'needs', 'drawn again when the bots that wait change');
  assert.equal(dot('Evening'), 'working', 'a member works');
  p.ctx.drawKeypadNeeds([], () => {}, [{ key: 'j', kind: 'job', bot: LIGHTS }]);
  assert.equal(dot('Home Lights'), 'needs', 'on the Needs you page the rows are not shown, and the key still says it');
  p.ctx.drawKeypadNeeds([], () => {});
  assert.equal(dot('Home Lights'), null);
});

// ---------- Needs you, a row per thing that waits (#635) ----------

const ASK = (id, more = {}) => ({ key: `ask:${id}`, kind: 'ask', a: { id, kind: 'permission', permission: 'web', what: { label: 'browse the web' }, ...more }, bot: { id: 'lights', name: 'Home Lights', color: '#e24b4a' }, color: '#e24b4a', line: 'wants to browse the web' });
const needRows = (el) => [...el.innerHTML.matchAll(/<div class="kp-need[^"]*" data-need-row="[^"]*">([\s\S]*?)<\/div>(?=<div class="kp-need|<button type="button" class="kp-needs-more"|$)/g)].map((m) => texts(m[1]));

test('web: Needs you is a row per thing that waits: its bot, what it wants, and No and Allow where the row shows all a yes gives', () => {
  const p = page();
  const job = { key: 'job:j1', kind: 'job', bot: LIGHTS, color: LIGHTS.color, line: 'Router reboot' };
  p.ctx.drawKeypadNeeds([ASK('a1'), job, { key: 'bitwarden', kind: 'bitwarden', bot: null, line: 'Bitwarden is locked' }], (x) => p.said.opened.push(x.key));
  for (const id of ['#kp-phone-needs']) {
    const el = p.doc[id];
    assert.deepEqual(needRows(el), ['Home Lights wants to browse the web No Allow', 'Home Lights Router reboot Review', 'Chief of Staff Bitwarden is locked Review'], id);
    assert.equal(el.classList.contains('hidden'), false);
    assert.match(el.innerHTML, /^<div class="kp-need" data-need-row="ask:a1"><div class="avatar head" data-st="idle" data-c="#e24b4a"><\/div>/, 'its bot\'s head');
  }
  const el = p.doc['#kp-phone-needs'];
  el.click('kp-yes', '0');
  el.click('kp-no', '0');
  assert.deepEqual(p.said.answers, [['ask:a1', true], ['ask:a1', false]], 'answered as its card\'s buttons answer it');
  el.click('kp-open', '1');
  el.click('kp-open', '2');
  assert.deepEqual(p.said.opened, ['job:j1', 'bitwarden'], 'Review opens it as its card does');
  el.click('kp-see', '1');
  assert.deepEqual(p.said.opened, ['job:j1', 'bitwarden', 'job:j1'], 'and so do its words');
  const seen = [];
  p.ctx.drawKeypadNeeds([ASK('a1')], () => {}, undefined, (x) => seen.push(x.key));
  p.doc['#kp-phone-needs'].click('kp-see', '0');
  assert.deepEqual(seen, ['ask:a1'], 'a No and Allow row\'s words show what it is about');
  p.ctx.drawKeypadNeeds([{ ...job, line: '<b>one</b>' }], () => {});
  assert.ok(el.innerHTML.includes('&lt;b&gt;one&lt;/b&gt;'), 'escaped');
  p.ctx.drawKeypadNeeds([], () => {});
  assert.equal(el.innerHTML, '');
  assert.equal(el.classList.contains('hidden'), true, 'nothing waits: no box');
});

test('web: a permission whose yes is given on its card only has Review; past three rows "+N more" opens Needs you', () => {
  const p = page();
  p.ctx.drawKeypadNeeds([ASK('a1', { yesOn: 'card' })], () => {});
  assert.deepEqual(needRows(p.doc['#kp-phone-needs']), ['Home Lights wants to browse the web Review']);
  p.ctx.drawKeypadNeeds(['a', 'b', 'c', 'd', 'e'].map((id) => ASK(id)), () => {});
  assert.equal(needRows(p.doc['#kp-phone-needs']).length, 3);
  assert.match(p.doc['#kp-phone-needs'].innerHTML, /<button type="button" class="kp-needs-more" data-kp-more>\+2 more<\/button>$/);
  p.doc['#kp-phone-needs'].click('kp-more');
  assert.deepEqual(p.said.views, [['needs', undefined]]);
  p.doc['#kp-phone-needs'].click('kp-yes', '2');
  assert.deepEqual(p.said.answers, [['ask:c', true]], 'each row answers its own');
});

test('web: the Board\'s strip is a plain number per tile: its title, its first number with its sparkline or bar, a switch On or Off (#397, #635)', () => {
  const dash = { tiles: [
    { id: 't1', title: 'Living room', look: { face: [{ type: 'value', text: '21.5', unit: '°C', points: [20.7, 21.1, 21.5] }], short: '21.5 °C' } },
    { id: 't2', title: 'Disk', look: { face: [{ type: 'row', blocks: [{ type: 'kpi', text: '62', unit: '%', ratio: 0.62 }] }] } },
    { id: 't3', title: 'Heating', look: { dot: { filled: true, big: true, color: 'ok' }, face: [] } },
    { id: 't4', title: 'Shopping', look: { dot: { filled: true }, face: [{ type: 'list', items: ['Leeks'] }] } },
  ] };
  const p = page({ dash });
  const cards = [...p.phoneBoard().matchAll(/<span class="kp-card">([\s\S]*?)<\/span>(?=<span class="kp-card">|<\/div>$)/g)].map((m) => m[1]);
  assert.deepEqual(cards.map(texts), ['Living room 21.5 °C', 'Disk 62 %', 'Heating On', 'Shopping']);
  assert.match(cards[0], /kit-spark/, 'its recent values as a sparkline');
  assert.match(cards[1], /<div class="kit-bar"><i style="width:62%/, 'a kpi inside a row, with its bar');
  assert.match(cards[2], /kp-card-dot/);
  p.doc['#kp-phone-board'].click('board');
  assert.deepEqual(p.said.views, [['dashboard', undefined]], 'a tap opens the Board');
});

test('web: a note tile on home shows its text under its title, folded as on the Board; a value beside it is as before (#1502)', () => {
  const dash = { tiles: [
    { id: 'n1', kind: 'note', title: 'QA note', look: { dot: { filled: true }, face: [{ type: 'text', text: 'Buy milk and bread', markdown: true, lines: 3 }] } },
    { id: 'n2', kind: 'note', title: 'Empty note', look: { dot: { filled: true }, face: [{ type: 'text', text: '', markdown: true, lines: 3 }] } },
    { id: 't1', title: 'Living room', look: { face: [{ type: 'value', text: '21.5', unit: '°C' }], short: '21.5 °C' } },
  ] };
  const p = page({ dash });
  const h = p.phoneBoard();
  const note = h.match(/<span class="kp-card kp-note">([\s\S]*?)<\/span>/)[1];
  assert.equal(texts(note), 'QA note Buy milk and bread', 'its title, then its text');
  assert.match(note, /<div class="tile-note md folded small" style="--lines:3"><p>Buy milk and bread<\/p><\/div>/, 'folded to its lines, as on the Board');
  assert.doesNotMatch(note, /kp-card-dot/, 'no dot in place of its text');
  assert.match(h, /<span class="kp-card"><div class="kit-kpi"><div class="kit-kpi-main"><div class="kit-label">Empty note<\/div><div class="kit-num kp-card-dot">/, 'a note with no text keeps its dot');
  assert.match(h, /Living room[\s\S]*21\.5/, 'a value as before');
  assert.match(css, /\.kp-card\.kp-note \{ grid-column: 1 \/ -1; \}/, 'the whole row on a narrow keypad and a phone');
});

test('web: a folded note on home fades when its line is shown, also when it was drawn hidden (#1502)', () => {
  const src = cut('// A folded note that has more to it fades out', '// A folded page\'s dot');
  const observed = [];
  let onSize = null;
  const note = { scrollHeight: 0, clientHeight: 0, cls: new Set(), classList: { toggle(c, on) { if (on) note.cls.add(c); else note.cls.delete(c); } } };
  const line = { innerHTML: '' };
  const ctx = vm.createContext({
    ResizeObserver: class { constructor(f) { onSize = f; } observe(el) { observed.push(el); } },
    $$: (sel, root) => (sel === '.tile-note.folded' && root === line ? [note] : []),
    drawHTML: (el, h) => { if (el.innerHTML === h) return false; el.innerHTML = h; return true; },
    boardLine: () => '<div class="kp-board-line"></div>', canHome: () => false,
  });
  vm.runInContext(`${src}; this.drawBoardLine = drawBoardLine;`, ctx);
  ctx.drawBoardLine(line);
  assert.equal(note.cls.has('more'), false, 'hidden: nothing to measure, no fade');
  assert.deepEqual(observed, [line], 'its line is watched for its size');
  Object.assign(note, { scrollHeight: 120, clientHeight: 63 });
  onSize([{ target: line }]);
  assert.equal(note.cls.has('more'), true, 'shown: the long note fades at the bottom');
});

// ---------- the Board line of a phone's home ----------

test('web: a phone\'s Board line shows the tiles\' values and opens the Board', () => {
  const dash = { tiles: [
    { id: 't1', title: 'Living room', look: { short: '21.4 °C', dot: { color: 'ok', filled: true } } },
    { id: 't2', title: 'Lights', look: { dot: { color: 'ok', filled: false } } },
    { id: 't3', title: 'Inside a group', parent: 'x', look: { short: '1' } },
    { id: 't4', title: 'Waiting', approved: false, look: { short: '2' } },
  ] };
  const p = page({ dash });
  assert.equal(texts(p.phoneBoard()), 'Living room 21.4 °C Lights');
  p.doc['#kp-phone-board'].click('board');
  assert.deepEqual(p.said.views, [['dashboard', undefined]]);
  assert.equal(texts(page({ dash: { tiles: [] } }).phoneBoard()), 'Board · Nothing on it yet');
});

test('web: against a server without groups and without the Board\'s tiles a phone\'s home draws the bots alone', () => {
  const p = page({ groups: [], dash: null, features: [] });
  assert.equal(p.phoneBoard(), '', 'no Board line until the Board is read');
  assert.deepEqual(sectionsOf(p.sections()).map((h) => h[0]), ['Home', 'Money']);
  assert.deepEqual(phoneKeysOf(p.sections(), 1), ['News Watcher', 'Home Lights']);
});

// ---------- a phone's home (#498) ----------
// The same pages: the pinned keys, then each category a section with its name over its keys.

// The categories' sections drawn: [name, the dot's colour or ''].
const sectionsOf = (h) => [...h.matchAll(/<section class="kp-section[^"]*" data-section="\d+"><h3 class="kp-sec-head">([\s\S]*?)<\/h3>/g)].map((m) => headOf(m[1]));
// The keys of one section: [name and line], in order.
const phoneKeysOf = (h, n) => [...h.matchAll(new RegExp(`<button class="key[^"]*" data-section-key="${n}\\.\\d+"[^>]*>([\\s\\S]*?)<\\/button>`, 'g'))].map(([, inner]) => texts(noState(inner)));

test('web: on a phone the home draws the pinned keys, then every category with its name, its keys without digits', () => {
  const p = page();
  p.ctx.openingLines.sync([{ chat: 'bot:news', runId: 'r9', text: 'Reading 14 feeds' }]);
  p.ctx.drawKeypad();
  assert.deepEqual(sectionsOf(p.sections()), [['Home', ''], ['Money', '']], 'the pinned keys have no heading');
  assert.match(p.sections(), /^<div class="list-filter" role="group"[^>]*>[\s\S]*?<\/div><section class="kp-section kp-sec-pinned" data-section="0"><div class="kp-sec-keys">/, 'All or Waiting on me (#2074), then the pinned keys');
  assert.match(p.sections(), /<\/section><div class="kp-cats"><section class="kp-section" data-section="1">/, 'the categories side by side where they fit');
  assert.deepEqual(phoneKeysOf(p.sections(), 0), ['Garden Log']);
  assert.deepEqual(phoneKeysOf(p.sections(), 1), ['News Watcher', 'Home Lights', 'Evening']);
  assert.deepEqual(dotOf(keyNamed(p.sections(), 'News Watcher')), ['working', 'Reading 14 feeds…'], 'its dot says what it does');
  assert.deepEqual(phoneKeysOf(p.sections(), 2), ['Inbox Sweeper']);
  assert.doesNotMatch(p.sections(), /aria-keyshortcuts|· \d"/, 'no digits on a phone');
  assert.doesNotMatch(p.sections(), /data-key=|data-key-chief/, 'and none of the wide keypad\'s keys, nor the Chief\'s key');
  assert.match(p.sections(), /<div class="avatar head" data-st="idle" data-c="#ef9f27"><\/div>/, 'a key\'s head, in its colour and state');
  const group = p.sections().match(/<button class="key is-group[^"]*" data-section-key="1\.2"[\s\S]*?<\/button>/)[0];
  assert.equal((group.match(/<i><svg class="fig"/g) || []).length, 3, 'a group\'s key: three of its four members');
  assert.equal(texts(p.chief()), 'Chief of Staff', 'the Chief\'s field: its head, its name and the send arrow');
  assert.match(p.chief(), /<i class="kp-send"><svg/);
  assert.equal(p.doc['#kp-chief'].title, 'Message the Chief of Staff');
});

test('web: on a phone the Board line is on top', () => {
  const dash = { tiles: [{ id: 't1', title: 'Living room', look: { short: '21.4 °C' } }] };
  const p = page({ dash });
  assert.equal(texts(p.phoneBoard()), 'Living room 21.4 °C');
  p.doc['#kp-phone-board'].click('board');
  assert.deepEqual(p.said.views, [['dashboard', undefined]]);
  assert.equal(page({ dash: null }).phoneBoard(), '', 'no Board line until the Board is read');
});

test('web: on a phone a key opens its chat as a row of the list does; the Chief\'s message box opens the Chief', () => {
  const p = page();
  p.doc['#kp-sections'].click('section-key', '1.1');
  assert.deepEqual(p.said.views, [['bot', 'lights']]);
  p.doc['#kp-sections'].click('section-key', '1.2');
  assert.deepEqual(p.said.views.at(-1), ['group', 'g1']);
  p.doc['#kp-chief'].onclick();
  assert.deepEqual(p.said.chief, ['c1']);
});

// ---------- keys ----------

test('web: digits open keys counted across the pages, unless a text field has focus; Tab is the browser\'s; Ctrl+K goes to search', () => {
  const p = page();
  assert.ok(p.key('3'));
  assert.deepEqual(p.said.views, [['bot', 'lights']], 'the third key: the second of the second page');
  assert.ok(p.key('5'));
  assert.deepEqual(p.said.views.at(-1), ['bot', 'inbox'], 'the fifth: on the last page');
  assert.equal(p.key('7'), false, 'past the keys: nothing, and the browser keeps the key');
  assert.equal(p.key('1', { ctrlKey: true }), false);
  assert.equal(p.key('Tab'), false, 'Tab walks the page\'s buttons, as everywhere');
  assert.equal(p.key('Tab', { shiftKey: true }), false);
  const field = { matches: (sel) => /textarea/.test(sel), isContentEditable: false };
  assert.equal(p.key('1', { target: field }), false, 'a digit typed into a message stays there');
  assert.ok(p.key('k', { ctrlKey: true, target: field }));
  assert.equal(p.said.focused, 1);
  assert.equal(p.said.views.length, 2, 'nothing else opened');
});

test("web: a bot's own hotkey is its digit and opens it, also from a folded page; the free digits go to the rest (#366)", () => {
  const p = page({ bots: [NEWS, { ...INBOX, hotkey: 1 }, LIGHTS, GARDEN] });
  for (const [digit, view] of [['2', ['bot', 'garden']], ['3', ['bot', 'news']], ['4', ['bot', 'lights']], ['5', ['group', 'g1']], ['1', ['bot', 'inbox']]]) {
    assert.ok(p.key(digit), digit);
    assert.deepEqual(p.said.views.at(-1), view, `${digit}: its own digit, the free ones in reading order`);
  }
  const folded = page({ bots: [NEWS, { ...INBOX, hotkey: 9 }, LIGHTS, GARDEN], folded: ['Money'] });
  assert.ok(folded.key('9'));
  assert.deepEqual(folded.said.views.at(-1), ['bot', 'inbox'], 'Money is folded: its 9 still opens it');
});

test('web: Esc opens the Chief\'s chat from a bot\'s chat', () => {
  const p = page({ view: 'bot', botId: 'lights' });
  assert.ok(p.key('Escape'));
  assert.deepEqual(p.said.chief, ['c1'], 'the Chief\'s chat, as its row opens it');
});

test('web: a letter typed with nothing focused goes into the open chat\'s box, and the digits still open keys (#1076)', () => {
  const p = page({ view: 'bot', botId: 'b1' });
  const box = { value: 'Hi', disabled: false, focused: 0, inputs: 0,
    focus() { box.focused++; }, setRangeText(t, a, b, how) { assert.equal(how, 'end'); box.value = box.value.slice(0, a) + t + box.value.slice(b); },
    dispatchEvent(e) { assert.equal(e.type, 'input'); box.inputs++; } };
  p.ctx.Event = class { constructor(type) { this.type = type; } };
  p.doc['#view-bot form textarea'] = box;
  assert.equal(p.key('!'), true);
  assert.deepEqual([box.value, box.focused, box.inputs], ['Hi!', 1, 1]);
  assert.deepEqual(p.said.views, []);
  // In the Chief's chat the same; where no chat is open, or Files is over it, the key is the page's.
  const chief = page();
  const cbox = { ...box, value: '' };
  cbox.setRangeText = (t) => { cbox.value += t; };
  cbox.focus = () => {}; cbox.dispatchEvent = () => {};
  chief.ctx.Event = p.ctx.Event;
  chief.doc['#view-chief form textarea'] = cbox;
  assert.equal(chief.key('W'), true);
  assert.equal(cbox.value, 'W');
  const none = page({ view: 'board' });
  assert.equal(none.key('a'), false);
  const files = page({ view: 'bot', botId: 'b1' });
  files.doc['#view-bot form textarea'] = box;
  files.ctx.Files = { now: () => ({}) };
  assert.equal(files.key('a'), false);
  assert.equal(box.value, 'Hi!');
});

test('web: in the Projects space off a project\'s page the keys are the page\'s: the Home list is hidden there', () => {
  const p = page({ view: 'bot', botId: 'b1' });
  p.doc['#app'] = element({}, { classList: { contains: (c) => c === 'place-company' } });
  p.ctx.Company = { spaceKeys: () => null }; // project settings open, adding a project, a project in setup
  assert.equal(p.key('2'), false);
  assert.equal(p.key('Escape'), false);
  assert.equal(p.key('k', { ctrlKey: true }), false);
  assert.deepEqual([p.said.views, p.said.chief], [[], []], 'nothing of the hidden list opened');
  p.ctx.Company = { spaceKeys: () => [{ key: 'a' }] }; // on a project's page its own keys work
  assert.ok(p.key('1'));
  p.doc['#app'] = element({}, { classList: { contains: () => false } }); // and back in Home the list's keys work
  p.ctx.Company = { spaceKeys: () => null };
  assert.ok(p.key('2'));
});

test('web: the keys do nothing below 1001 px, under a dialog, or for a key already taken', () => {
  const narrow = page({ shown: false });
  assert.equal(narrow.key('1'), false);
  assert.equal(narrow.key('Escape'), false);
  assert.equal(narrow.key('k', { ctrlKey: true }), false);
  assert.deepEqual([narrow.said.views, narrow.said.chief], [[], []]);
  // Any open dialog (#1072): the modal, the spaces sheet, the ask-first question (the password warning on Send), a
  // picture. Esc closes it, and the page stays in the bot's chat.
  for (const id of ['#modal', '#spaces-sheet', '#ask-first', 'picture']) {
    const dialog = page();
    const open = { id, open: true };
    Object.defineProperty(dialog.doc, 'dialog[open]', { get: () => open, configurable: true });
    assert.equal(dialog.key('Escape'), false, `Esc closes ${id}`);
    assert.equal(dialog.key('1'), false);
    assert.deepEqual([dialog.said.views, dialog.said.chief], [[], []], id);
  }
  const taken = page();
  assert.equal(taken.key('1', { defaultPrevented: true }), false);
  const chief = page();
  assert.equal(chief.key('Escape'), false, 'Esc in the Chief\'s chat leaves the chat it shows');
});

// ---------- the stylesheet ----------

const at1 = (wide) => rulesAt(css, wide);
const APP = { tag: 'div', classes: ['app'], index: 1 };
const SIDE = [APP, { tag: 'aside', classes: ['sidebar'], index: 1 }];
const LIST = [...SIDE, { tag: 'div', classes: ['contacts'], index: 3, id: 'contacts' }];
const SEARCHING = [APP, { tag: 'aside', classes: ['sidebar', 'searching'], index: 1 }];
const MAIN = [APP, { tag: 'main', classes: ['main'], index: 3 }];
const CHIEF = [...MAIN, { tag: 'div', classes: ['chat-row'], index: 3, id: 'chat-row' }, { tag: 'section', classes: ['view'], index: 1, id: 'view-chief' }];
const shows = (rules, chain) => winner(rules, chain, 'display')?.value !== 'none';
// The phone's home: after the list, in the list's column.
const PHONE = [...SIDE, { tag: 'div', classes: ['kp-phone'], index: 4, id: 'kp-phone' }];
const IN_PHONE = (cls, index, id) => [...PHONE, { tag: cls === 'kp-chief' ? 'button' : 'div', classes: [cls], index, id }];
const IN_MAIN = { tag: 'div', classes: ['app', 'in-main'], index: 1 };
// The top bar and its search field.
const HEAD = (sidebar = SIDE) => [...sidebar, { tag: 'div', classes: ['side-head'], index: 1 }];
const SEARCH = (sidebar = SIDE) => [...HEAD(sidebar), { tag: 'div', classes: ['search'], index: 4 }];
const OPEN = [APP, { tag: 'aside', classes: ['sidebar', 'search-open'], index: 1 }];

test('web: from 1001 px the page shows the list and the main panel side by side; below it the list, or a phone\'s home', () => {
  for (const wide of [1001, 1280, 1920]) {
    const rules = at1(wide);
    assert.equal(shows(rules, LIST), true, `${wide}: the list`);
    assert.equal(shows(rules, MAIN), true, `${wide}: the main panel`);
    assert.equal(shows(rules, CHIEF), true, `${wide}: the Chief's chat in it`);
    assert.equal(shows(rules, PHONE), false, `${wide}: no phone home`);
    assert.equal(winner(rules, MAIN, 'flex')?.value, '1', `${wide}: the main panel takes what the list leaves`);
    assert.equal(shows(rules, [APP, { tag: 'div', classes: ['side-grip'], index: 2 }]), true, `${wide}: the list's handle`);
  }
  for (const wide of [480, 700, 900, 1000]) {
    const rules = at1(wide);
    assert.equal(shows(rules, LIST), true, `${wide}: the list`);
    assert.equal(shows(rules, PHONE), false, `${wide}: no sections`);
  }
});

test('web: at phone width the home is the sections: the Board line on top, then the keys, the Chief\'s field at the bottom', () => {
  for (const wide of [320, 390, 479]) {
    const rules = at1(wide);
    assert.equal(shows(rules, PHONE), true, `${wide}: the sections`);
    for (const [cls, i] of [['kp-head', 1], ['kp-sections', 2], ['kp-chief', 3]]) assert.equal(shows(rules, IN_PHONE(cls, i)), true, `${wide}: ${cls}`);
    assert.equal(shows(rules, LIST), false, `${wide}: not the list`);
    assert.equal(shows(rules, MAIN), false, `${wide}: no chat beside them`);
    const line = [...IN_PHONE('kp-head', 1), { tag: 'div', classes: ['kp-board'], index: 1 }, { tag: 'div', classes: ['kp-board-line'], index: 1 }];
    assert.equal(winner(rules, line, 'grid-template-columns')?.value, 'repeat(4, minmax(0, 1fr))', `${wide}: the Board's numbers four a row`);
    const keys = [...IN_PHONE('kp-sections', 2), { tag: 'section', classes: ['kp-section'], index: 1 }, { tag: 'div', classes: ['kp-sec-keys'], index: 1 }];
    assert.equal(winner(rules, keys, 'flex-wrap')?.value, 'wrap', `${wide}: the keys wrap`);
    assert.match(winner(rules, [...keys, { tag: 'button', classes: ['key'], index: 1 }], 'width')?.value, /\/ 4\)$/, `${wide}: four keys a row`);
  }
});

test('web: at phone width a key\'s chat is full screen, and Back brings the sections again', () => {
  const rules = at1(390);
  // setView puts .in-main on the page and the chat's Back takes it off (showList), as for a row of the list.
  assert.equal(shows(rules, [IN_MAIN, { tag: 'aside', classes: ['sidebar'], index: 1 }]), false, 'in a chat: no sections');
  assert.equal(shows(rules, [IN_MAIN, { tag: 'main', classes: ['main'], index: 3 }]), true, 'the chat, full screen');
  assert.equal(shows(rules, [APP, { tag: 'aside', classes: ['sidebar'], index: 1 }]), true, 'back: the sections');
});

test('web: the search field is behind its icon until opened, and stays open while there is a query (#635)', () => {
  for (const wide of [390, 900, 1280]) {
    const rules = at1(wide);
    assert.equal(shows(rules, SEARCH()), false, `${wide}: closed`);
    assert.equal(shows(rules, SEARCH(OPEN)), true, `${wide}: opened by its icon or Ctrl+K`);
    assert.equal(shows(rules, SEARCH(SEARCHING)), true, `${wide}: a query keeps it open`);
    assert.equal(shows(rules, [...HEAD(), { tag: 'nav', classes: ['side-tools'], index: 5 }, { tag: 'button', classes: ['more-btn'], index: 1, id: 'search-btn' }]), true, `${wide}: its icon in the top bar`);
  }
});

test('web: at phone width a query shows the search\'s results in place of the sections', () => {
  const rules = at1(390);
  assert.equal(shows(rules, [...SEARCHING, { tag: 'div', classes: ['contacts'], index: 3 }]), true, 'the results, as today');
  assert.equal(shows(rules, [...SEARCHING, { tag: 'div', classes: ['kp-phone'], index: 4 }]), false, 'no sections, no Board line, no field');
});

test('web: the top bar holds the logo, the search and the tools; the list and a phone\'s home follow', () => {
  assert.match(html, /<div class="side-head">\s*<div class="brand"[\s\S]*<div class="search"><input id="contact-search"[\s\S]*<nav class="side-tools">\s*<button class="more-btn" id="search-btn"[\s\S]*id="admin-link"[\s\S]*id="feedback-btn"[\s\S]*id="more-btn"[\s\S]*?<\/nav>\s*<\/div>/, 'the gear at the right');
  assert.doesNotMatch(html, /id="keypad"|id="kp-keys"|id="kp-board"/, 'the wide keypad is gone (ADR 283)');
  assert.match(html, /<section id="view-home" class="view page home hidden"><\/section>/, 'Home, the main panel\'s first page');
  assert.match(html, /<div class="contacts" id="contacts"><\/div>\s*(?:<!--[\s\S]*?-->\s*)?<div class="kp-phone" id="kp-phone">[\s\S]*class="kp-head"[\s\S]*id="kp-phone-board"[\s\S]*class="kp-sections" id="kp-sections"[\s\S]*class="kp-chief" id="kp-chief"[\s\S]*?<\/div>\s*<\/aside>/, 'a phone\'s home after the list');
  assert.doesNotMatch(html, /kp-hint|side-foot|1–9 open/, 'no hint line, no foot');
  const place = (s) => html.indexOf(`<script src="${s}">`);
  assert.ok(place('/keypad.js') > 0 && place('/keypad.js') < place('/app.js'));
});

test('web: a key\'s status words are muted and its colour is in the dot; only Needs you keeps colour and weight (#724)', () => {
  const rules = at1(390);
  const KEY = [...IN_PHONE('kp-sections', 2), { tag: 'section', classes: ['kp-section'], index: 1 }, { tag: 'div', classes: ['kp-sec-keys'], index: 1 }, { tag: 'button', classes: ['key'], index: 1 }];
  const words = (kind, prop) => winner(rules, [...KEY, { tag: 'span', classes: ['key-st', kind], index: 3 }], prop)?.value;
  const dot = (kind) => rules.filter((r) => r.selector === `.key-st.${kind}::before` && 'background' in r.decls).at(-1)?.decls.background.value;
  for (const kind of ['working', 'unread', 'done', 'failed']) {
    assert.equal(words(kind, 'color'), 'var(--muted)', `${kind}: muted words`);
    assert.notEqual(words(kind, 'font-weight'), '600', `${kind}: regular weight`);
  }
  assert.equal(words('needs', 'color'), 'var(--warn-text)', 'Needs you asks for the owner: its words keep their colour');
  assert.equal(words('needs', 'font-weight'), '600');
  assert.deepEqual(['working', 'needs', 'unread', 'done', 'failed'].map(dot), ['var(--ok)', 'var(--warn)', 'var(--mention)', 'var(--ok)', 'var(--err)'], 'the state\'s colour in its dot');
});

// ---------- spaces (ADR 132) ----------

test('web: Home shows a project\'s team bots and its team chat with no filter; Needs you marks a project\'s ask with its square', () => {
  const team = { ...EVENING, id: 'g2', name: 'Lights team', members: ['lights', 'news'], team: 't1', category: '' };
  const p = page({ groups: [EVENING, team], features: ['groups', 'company'] });
  p.state.projects = [{ id: 'p1', name: 'Quotz IT', color: '#1d9e75', teams: [{ id: 't1', bots: ['lights'], lead: 'lights' }] }];
  p.ctx.drawKeypad();
  assert.doesNotMatch(p.sections(), /data-home-bots|kp-filter/, 'no filter over the keys');
  assert.deepEqual(phoneKeysOf(p.sections(), 1), ['News Watcher', 'Home Lights', 'Evening'], 'the team bot stays on Home');
  assert.match(p.sections(), /Lights team/, 'and so does its team chat');
  p.ctx.drawKeypadNeeds([ASK('a1'), { key: 'job:j1', kind: 'job', bot: NEWS, color: NEWS.color, line: 'Feeds' }], () => {});
  const html = p.doc['#kp-phone-needs'].innerHTML;
  assert.match(html, /Home Lights[\s\S]*?<span class="kp-proj" style="--c:#1d9e75" title="Quotz IT">Q<\/span><div class="kp-acts"><button type="button" class="kp-no"/, 'the project\'s square before its buttons');
  assert.equal((html.match(/kp-proj/g) || []).length, 1, 'none on an ask of a Home bot');
});

test('web: the list is drawn again for Needs you only when the count its row shows changes, counted batched on both sides', () => {
  const list = read('list.js');
  const draw = list.slice(list.indexOf('function drawKeypadNeeds('), list.indexOf('function wireNeedRows('));
  assert.match(draw, /\|\| needsWaiting\(\) !== drawnNeeds\) \{ keysWaiting = waiting; renderContacts\(\); \}/, 'a run waiting on three asks is one card: no redraw on every refresh');
  assert.doesNotMatch(draw, /waits\.length !== drawnNeeds/);
  assert.match(list, /drawnNeeds = needsWaiting\(\);/, 'the row\'s count is the same function');
});


// ---------- the catch-up line (ADR 299, public/catch-up.js) ----------

test('web: a phone\'s home shows the catch-up line above the Chief\'s field while it is on, and the Chief\'s field keeps its dots', () => {
  const line = { key: 'abc123abc123', text: 'Web Surfer and Coder wait for your OK', target: { kind: 'needs' } };
  const on = page({ catchUp: line });
  assert.match(on.catchUpSlot().innerHTML, /data-catch-up[^>]*>\s*<span>Web Surfer and Coder wait for your OK<\/span>/);
  assert.equal(on.catchUpSlot().classList.contains('hidden'), false);
  assert.doesNotMatch(on.chief(), /catch-up|\d unread/, 'the Chief\'s field is not changed by it');
  const off = page();
  assert.equal(off.catchUpSlot().innerHTML, '');
  assert.equal(off.catchUpSlot().classList.contains('hidden'), true);
});

test('web: a tap on the catch-up line opens Needs you, or the bot it points to, and the Chief\'s message box opens its chat', () => {
  const needs = page({ shown: false, catchUp: { key: 'k1', text: 'Coder waits for your OK', target: { kind: 'needs' } } });
  needs.catchUpSlot().click('catch-up');
  assert.deepEqual(needs.said.views.at(-1), ['needs', undefined], 'on a phone: the Needs you page');
  const wide = page({ catchUp: { key: 'k1', text: 'Coder waits for your OK', target: { kind: 'needs' } } });
  wide.catchUpSlot().click('catch-up');
  assert.deepEqual(wide.said.views.at(-1), ['home', true], 'in a wide window: Home at Needs you');
  const bot = page({ catchUp: { key: 'k2', text: "News Watcher's report is ready", target: { kind: 'bot', id: 'news' } } });
  bot.catchUpSlot().click('catch-up');
  assert.deepEqual(bot.said.views.at(-1), ['bot', 'news']);
  const gone = page({ catchUp: { key: 'k4', text: 'A bot that is gone has news', target: { kind: 'bot', id: 'nobody' } } });
  gone.catchUpSlot().click('catch-up');
  assert.equal(gone.said.chief.length, 1, 'a bot that is gone: the Chief\'s chat opens, so the line does not end with nothing shown');
  assert.equal(gone.said.views.length, 0);
  const chief = page({ catchUp: { key: 'k3', text: 'Coder waits for your OK', target: { kind: 'needs' } } });
  chief.ctx.openChief();
  assert.equal(chief.said.chief.length, 1, 'the Chief\'s chat is asked for; it ends the line when it is in front (show(), test/catch-up-web.test.js)');
});
