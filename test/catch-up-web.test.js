// The web page's catch-up line (ADR 299, public/catch-up.js): shown on the Chief's row after 4 hours away and not after 3, kept until the owner opens
// what it points to or the Chief's chat, never back for the same thing; and drawn where the Chief's row is, as the server wrote it, with no number.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const CatchUp = require('../public/catch-up.js');
const { read, esc } = require('./web-page');

const H = 3600e3;
const LINE = { key: 'abc123abc123', text: 'Web Surfer and Coder wait for your OK', target: { kind: 'needs' } };
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), m }; };
// A keeper whose clock the test moves.
const page = (storage = memory()) => { let now = 1_000_000_000_000; const k = CatchUp.keeper(storage, () => now); return { k, storage, later: (h) => { now += h * H; }, now: () => now }; };

test('after 4 hours away the line shows, after 3 it does not', () => {
  const four = page(); four.k.came(); four.later(4); four.k.came();
  assert.equal(four.k.shown(LINE), LINE);
  const three = page(); three.k.came(); three.later(3.99); three.k.came();
  assert.equal(three.k.shown(LINE), null);
});

test('the first time the page is ever in front is not being away', () => {
  const p = page(); p.k.came();
  assert.equal(p.k.shown(LINE), null);
});

test('time in front counts as being there: 5 hours of use, then a short break, is not away', () => {
  const p = page(); p.k.came();
  for (let i = 0; i < 5; i++) { p.later(1); p.k.seen(); }
  p.later(0.5); p.k.came();
  assert.equal(p.k.shown(LINE), null);
});

test('it stays through a short visit, until what it points to or the Chief\'s chat is opened', () => {
  const p = page(); p.k.came(); p.later(5); p.k.came();
  p.later(0.1); p.k.came();
  assert.ok(p.k.shown(LINE), 'back again a little later: still there');
  assert.equal(p.k.open(LINE, 'bot', 'x'), false, 'another bot is not what it points to');
  assert.equal(p.k.open(LINE, 'dashboard'), false);
  assert.ok(p.k.shown(LINE));
  assert.equal(p.k.open(LINE, 'needs'), true);
  assert.equal(p.k.shown(LINE), null);
});

test('a line that points to a bot goes when that bot is opened, and the Chief\'s chat takes any line away', () => {
  const bot = { ...LINE, target: { kind: 'bot', id: 'research' } };
  const p = page(); p.k.came(); p.later(5); p.k.came();
  assert.equal(p.k.open(bot, 'bot', 'mail'), false);
  assert.equal(p.k.open(bot, 'bot', 'research'), true);
  const q = page(); q.k.came(); q.later(5); q.k.came();
  assert.equal(q.k.open(bot, 'chief'), true);
  assert.equal(q.k.shown(bot), null);
});

test('it does not come back for the same thing, but does for another after another time away', () => {
  const p = page(); p.k.came(); p.later(5); p.k.came(); p.k.open(LINE, 'chief');
  p.later(6); p.k.came();
  assert.equal(p.k.shown(LINE), null, 'the same thing, away again');
  assert.equal(p.k.shown({ ...LINE, key: 'other0other0' }).text, LINE.text, 'a new thing, away again');
});

test('the server sends none, or one without words: nothing is shown', () => {
  const p = page(); p.k.came(); p.later(5); p.k.came();
  assert.equal(p.k.shown(null), null);
  assert.equal(p.k.shown({ key: 'k', text: '' }), null);
});

test('what is kept survives a reload, and a storage that throws or holds rubbish breaks nothing', () => {
  const p = page(); p.k.came(); p.later(5); p.k.came();
  const again = CatchUp.keeper(p.storage, () => 1);
  assert.ok(again.shown(LINE));
  const broken = CatchUp.keeper({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } });
  assert.doesNotThrow(() => { broken.came(); broken.seen(); broken.open(LINE, 'chief'); });
  assert.equal(CatchUp.keeper({ getItem: () => '{"front":"x","on":1,"done":5}', setItem() {} }).state().on, false);
});

test('it is drawn as the server wrote it: text, never markup, and no digit of its own', () => {
  const html = CatchUp.html({ ...LINE, text: '<img src=x onerror=1> waits for your OK' }, esc);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /data-catch-up/);
  assert.equal(CatchUp.html(null, esc), '');
});

test('the Chief\'s row shows dots, not a number, where it has room for none: the wide row says its unread once, in words', () => {
  const list = read('list.js');
  assert.equal((list.match(/Unread\.dots\(state\.chiefUnread, CHIEF_COLOR\)/g) || []).length, 2, 'the narrow row and a phone\'s field');
  assert.match(list.slice(list.indexOf('function chiefRowHTML'), list.indexOf('const catchUpHTML')), /stateWords\(Keypad\.status\(\{ unread: state\.chiefUnread \}\)\)/, 'the wide row: "N unread" when there is any, nothing when there is none');
  assert.equal((list.match(/catchUpHTML\(\)/g) || []).length, 3, 'under the Chief\'s row wide and narrow, and above a phone\'s field');
  assert.match(read('index.html'), /<script src="\/catch-up\.js"><\/script>/);
  assert.match(read('index.html'), /id="kp-catch-up"/);
});

// ---------- the Needs you row on a wide screen (ADR 299) ----------

test('opening Needs you at Home ends a line that points to it, as the row and a Home tile do on a wide screen', () => {
  const vm = require('vm');
  const src = read('home.js');
  const a = src.indexOf('function openHome(');
  const code = src.slice(a, src.indexOf('\n}\n', a) + 3);
  const run = (line, today) => {
    const p = page(); p.k.came(); p.later(5); p.k.came();
    const views = [];
    const ctx = vm.createContext({ catchUp: p.k, renderContacts() {}, state: { catchUpLine: line }, setView: (v) => views.push(v), $: () => null, isWide: () => true, reducedMotion: () => true });
    vm.runInContext(`${code}; openHome(${today});`, ctx);
    return { p, views };
  };
  const needs = run(LINE, true);
  assert.deepEqual(needs.views, ['home']);
  assert.equal(needs.p.k.shown(LINE), null, 'the line that points to Needs you goes');
  const bot = run({ ...LINE, target: { kind: 'bot', id: 'research' } }, true);
  assert.ok(bot.p.k.shown({ ...LINE, target: { kind: 'bot', id: 'research' } }), 'a line that points to a bot stays');
  const board = run(LINE, false);
  assert.ok(board.p.k.shown(LINE), 'the Board row is not Needs you');
});

// ---------- the line belongs to the return, not to the rest of the visit ----------

test('when the first read after coming back has no line, the line is off for the rest of the visit', () => {
  const p = page(); p.k.came(); p.later(5); p.k.came();
  assert.equal(p.k.settle(null, p.now()), true, 'nothing waited when the owner came back');
  assert.equal(p.k.state().on, false);
  assert.equal(p.k.shown(LINE), null, 'a card that arrives twenty minutes later is not a catch-up');
  p.later(0.3); p.k.came();
  assert.equal(p.k.shown(LINE), null);
});

test('a line on the first read after coming back stays until it is opened', () => {
  const p = page(); p.k.came(); p.later(5); p.k.came();
  assert.equal(p.k.settle(LINE, p.now()), false);
  assert.ok(p.k.shown(LINE));
  p.later(0.5); p.k.came();
  assert.equal(p.k.settle(null, p.now()), false, 'only the first read after coming back settles it');
  assert.ok(p.k.shown(LINE), 'it stays through the visit');
});

test('a read that began before the owner came back does not settle it', () => {
  const p = page(); p.k.came(); const before = p.now(); p.later(5); p.k.came();
  assert.equal(p.k.settle(null, before), false);
  assert.equal(p.k.state().on, true);
  assert.ok(p.k.shown(LINE), 'the read that begins after it shows what it says');
  assert.equal(p.k.settle(LINE, p.now()), false);
});

test('a line that was on at an earlier visit and not opened stays across a reload', () => {
  const p = page(); p.k.came(); p.later(5); p.k.came(); p.k.settle(LINE, p.now());
  const again = CatchUp.keeper(p.storage, () => 1_000_000_000_000 + 6 * H);
  again.came();
  assert.equal(again.settle(null, 1_000_000_000_000 + 6 * H), false, 'it was settled by the first read, at that visit');
  assert.ok(again.shown(LINE));
});

test('the page sends the first read of a return to settle, from the two places the Chief is read', () => {
  const replies = read('replies.js'), app = require('./web-source').webSource();
  assert.match(replies, /catchUp\.settle\(c\.catchUp, t0\)/, 'loadChief');
  assert.match(app, /catchUp\.settle\(chief\.catchUp, t0\)/, 'the first load');
  assert.match(replies, /function cameBack[\s\S]*?catchUp\.came\(\)[\s\S]*?loadChief\(\)/, 'coming back reads the Chief at once');
});

// ---------- every way to open what the line points to ends it, in whatever view the owner stands ----------

// app.js's endCatchUp, run on its own: the keeper, the state and the redraw are the page's.
function endCatchUpRun(line, { view, botId }, p) {
  const vm = require('vm');
  const src = read('app.js');
  const a = src.indexOf('function endCatchUp(');
  assert.ok(a > 0, 'app.js has endCatchUp');
  const code = src.slice(a, src.indexOf('\n}\n', a) + 3);
  let drawn = 0;
  const ctx = vm.createContext({ catchUp: p.k, renderContacts() { drawn++; }, state: { catchUpLine: line, botId } });
  vm.runInContext(`${code}; endCatchUp(${JSON.stringify(view)});`, ctx);
  return drawn;
}

test('going from one bot\'s chat to the bot the line points to ends it: the view is "bot" in both', () => {
  const bot = { ...LINE, target: { kind: 'bot', id: 'research' } };
  const p = page(); p.k.came(); p.later(5); p.k.came();
  assert.equal(endCatchUpRun(bot, { view: 'bot', botId: 'mail' }, p), 0, 'another bot is not what it points to');
  assert.ok(p.k.shown(bot));
  assert.equal(endCatchUpRun(bot, { view: 'bot', botId: 'research' }, p), 1, 'the bot it points to, with a bot\'s chat open already');
  assert.equal(p.k.shown(bot), null);
});

test('show() asks about what is in front once it is done, every time, not only when the view changes', () => {
  const src = read('app.js');
  const show = src.slice(src.indexOf('function show('), src.indexOf('\n}\n', src.indexOf('function show(')) + 3);
  assert.doesNotMatch(show.slice(0, show.indexOf('render();')), /endCatchUp/, 'not at the top, on the view it was asked for: the owner may not see it');
  assert.match(show, /\n\s*queueMicrotask\(\(\) => endCatchUp\(inFrontView\(\)\)\);\n\}\n?$/, 'after the show and what the caller does next, on the view in front');
  assert.doesNotMatch(show, /changed && [^\n]*endCatchUp|changed && [^\n]*catchUp\.open/, 'no guard on a change of view');
});

// show()'s own tail, with app.js's endCatchUp and inFrontView: a stand-in for the rest of show() brings the view up (a phone: in front of the list) the way show() does.
function frontPage({ phone }) {
  const vm = require('vm');
  const src = read('app.js');
  const cut = (from) => { const a = src.indexOf(from); assert.ok(a > 0, from); return src.slice(a, src.indexOf('\n}\n', a) + 3); };
  const tail = src.match(/\n\s*(queueMicrotask\(\(\) => endCatchUp\(inFrontView\(\)\)\);)\n\}\n/);
  assert.ok(tail, 'show() ends with the question');
  const p = page(); p.k.came(); p.later(5); p.k.came();
  const classes = new Set();
  const app = { classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) } };
  const state = { view: 'chief', botId: null, catchUpLine: null };
  const ctx = vm.createContext({ catchUp: p.k, renderContacts() {}, state, matchMedia: () => ({ matches: phone }), PHONE: '(max-width: 479px)', $: () => app, queueMicrotask });
  vm.runInContext(`${cut('function endCatchUp(')}\n${src.match(/const inFrontView = [^\n]*\n/)[0]}
    function show(v, id) { state.view = v; state.botId = id || null; $('#app').classList.add('in-main'); ${tail[1]} }
    function showList() { $('#app').classList.remove('in-main'); }`, ctx);
  return { p, state, ctx, show: (v, id) => ctx.show(v, id), showList: () => ctx.showList(), flush: () => new Promise((r) => queueMicrotask(r)) };
}

test('a phone\'s cold start shows the Chief\'s chat and, in the same turn, the list: the line stays, as the owner has seen only the list', async () => {
  const f = frontPage({ phone: true });
  f.state.catchUpLine = LINE;
  f.show('chief'); f.showList(); // boot.js: setView(space), then showList() while no address
  await f.flush();
  assert.ok(f.p.k.shown(LINE), 'the line is still to be shown');
  assert.ok(!f.p.k.state().done, 'and its key is not kept as opened');
  f.show('chief'); // the owner opens the Chief from the list
  await f.flush();
  assert.equal(f.p.k.shown(LINE), null, 'in front now: it ends');
  assert.equal(f.p.k.state().done, LINE.key);
});

test('a phone started on an address of a chat shows that chat, and ends the line that points to it; the list over it does not', async () => {
  const bot = { ...LINE, target: { kind: 'bot', id: 'research' } };
  const f = frontPage({ phone: true });
  f.state.catchUpLine = bot;
  f.show('bot', 'mail'); await f.flush();
  assert.ok(f.p.k.shown(bot), 'another bot is in front');
  f.showList(); f.show('bot', 'research'); f.showList(); await f.flush();
  assert.ok(f.p.k.shown(bot), 'the bot it points to was opened and covered by the list in the same turn');
  f.show('bot', 'research'); await f.flush();
  assert.equal(f.p.k.shown(bot), null);
});

test('on a wide screen the view shown is in front at once, and the Chief\'s chat or the target ends the line', async () => {
  const f = frontPage({ phone: false });
  f.state.catchUpLine = LINE;
  f.show('home'); await f.flush();
  assert.ok(f.p.k.shown(LINE), 'Home is not Needs you');
  f.show('needs'); await f.flush();
  assert.equal(f.p.k.shown(LINE), null);
  const g = frontPage({ phone: false });
  g.state.catchUpLine = LINE;
  g.show('chief'); await g.flush();
  assert.equal(g.p.k.shown(LINE), null, 'the Chief\'s chat');
});

test('coming back with what the line points to open already ends it, but a cold start does not read the default view as open', () => {
  const replies = read('replies.js');
  assert.match(replies, /function cameBack[\s\S]*?loadChief\(\)\.then\(\(\) => endCatchUp\(inFrontView\(\)\)\)/, 'cameBack');
  const app = read('app.js');
  assert.match(app, /const inFrontView = \(\) => \(matchMedia\(PHONE\)\.matches && !\$\('#app'\)\.classList\.contains\('in-main'\) \? null : state\.view\);/, 'a phone that shows the list has no view open');
  assert.doesNotMatch(app.slice(app.indexOf('async function readAll'), app.indexOf('catchUp.settle(chief.catchUp, t0);')), /inFrontView/, 'the first load: the view is still the default');
});

test('the Chief\'s row opens the chat through setView, so show() is what ends the line for it', () => {
  const chief = read('chief.js'), list = read('list.js');
  assert.match(chief.slice(chief.indexOf('function openChiefChat('), chief.indexOf('\n}\n', chief.indexOf('function openChiefChat('))), /setView\('chief'\)/);
  assert.doesNotMatch(list.slice(list.indexOf('const openChief ='), list.indexOf('\n', list.indexOf('const openChief ='))), /catchUp\.open/, 'nothing ends it before the chat is in front');
});

// ---------- two tabs share one storage: each decision reads what is kept now, each write changes only its own part ----------

// Two keepers (two tabs) on one storage, one clock the test moves.
function tabs() {
  const storage = memory(); let t = 1_000_000_000_000;
  const mk = () => CatchUp.keeper(storage, () => t);
  return { a: mk(), b: mk(), storage, later: (h) => { t += h * H; }, now: () => t };
}

test('a tab that hid long ago is not "away" when the owner used another tab meanwhile', () => {
  const t = tabs(); t.a.came(); t.b.came();
  t.b.seen(); // B goes hidden, with its time of then
  for (let i = 0; i < 5; i++) { t.later(1); t.a.seen(); } // 5 hours in A: its minute tick keeps writing
  t.b.came(); // the owner switches to B
  assert.equal(t.b.shown(LINE), null, 'was never away');
  assert.equal(t.a.shown(LINE), null);
});

test('a tab that hides does not write its old state over what another tab opened', () => {
  const t = tabs(); t.a.came(); t.b.came(); t.later(5); t.a.came();
  assert.ok(t.b.shown(LINE), 'B sees what A turned on');
  assert.equal(t.a.open(LINE, 'needs'), true, 'the owner opened its target in A');
  t.b.seen(); // B leaves the front with a copy from before
  t.later(6); t.a.came(); t.b.came();
  assert.equal(t.a.shown(LINE), null, 'the same key does not come back');
  assert.equal(t.b.shown(LINE), null);
  assert.equal(t.b.state().done, LINE.key);
});

test('a line one tab settled or opened is gone in the other at once, with no write of its own', () => {
  const t = tabs(); t.a.came(); t.b.came(); t.later(5); t.a.came();
  assert.ok(t.b.shown(LINE));
  assert.equal(t.a.settle(null, t.now()), true);
  assert.equal(t.b.shown(LINE), null);
  assert.equal(t.b.state().on, false);
  assert.equal(t.b.open(LINE, 'chief'), false, 'nothing is on any more: nothing to open');
});

test('both tabs come back after the same absence: one turns the line on, the other keeps it on', () => {
  const t = tabs(); t.a.came(); t.later(5); t.a.came(); t.b.came();
  assert.ok(t.a.shown(LINE)); assert.ok(t.b.shown(LINE));
  assert.equal(t.a.settle(LINE, t.now()), false);
  assert.equal(t.b.settle(null, t.now()), false, 'B did not turn it on, so its read settles nothing');
  assert.ok(t.b.shown(LINE));
});

test('the page redraws the Chief\'s row when another tab changes what is kept', () => {
  const replies = read('replies.js');
  assert.match(replies, /addEventListener\('storage',[\s\S]*?CatchUp\.KEY[\s\S]*?renderContacts\(\)/);
});
