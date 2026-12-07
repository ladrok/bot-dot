// The web page's catch-up line (ADR 298, public/catch-up.js): shown on the Chief's row after 4 hours away and not after 3, kept until the owner opens
// what it points to or the Chief's chat, never back for the same thing; and drawn where the Chief's row is, as the server wrote it, with no number.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const CatchUp = require('../public/catch-up.js');
const { read, esc } = require('./web-page');

const H = 3600e3;
const LINE = { key: 'abc123abc123', text: 'Web Surfer and Coder wait for your OK', target: { kind: 'needs' } };
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), m }; };
// A keeper whose clock the test moves.
const page = (storage = memory()) => { let now = 1_000_000_000_000; const k = CatchUp.keeper(storage, () => now); return { k, storage, later: (h) => { now += h * H; } }; };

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

test('the Chief\'s row shows dots, not a number, in every layout', () => {
  const list = read('list.js');
  assert.equal((list.match(/Unread\.dots\(state\.chiefUnread, CHIEF_COLOR\)/g) || []).length, 3, 'the wide row, the narrow row and a phone\'s field');
  assert.doesNotMatch(list.slice(list.indexOf('function chiefRowHTML'), list.indexOf('const statusLine')), /\{n\} unread/);
  assert.equal((list.match(/catchUpHTML\(\)/g) || []).length, 3, 'under the Chief\'s row wide and narrow, and above a phone\'s field');
  assert.match(read('index.html'), /<script src="\/catch-up\.js"><\/script>/);
  assert.match(read('index.html'), /id="kp-catch-up"/);
});
