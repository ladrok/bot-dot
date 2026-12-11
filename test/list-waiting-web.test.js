// "Waiting on me" (#2074): the list's switch shows only the bots and groups that wait on the owner (Keypad.waits). The
// page's own code, cut out of public/list.js, run against stand-ins for the list's state.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { cut, read } = require('./web-page');
const Keypad = require('../public/keypad.js');

function page({ asks = [], waiting = [], teams = [], unread = {}, view = 'home', botId = null, groupId = null, kept = null } = {}) {
  const store = new Map(kept == null ? [] : [['botdot.list.waiting', kept]]);
  const ctx = vm.createContext({
    Keypad, state: { view, botId, groupId }, drawn: 0,
    Unread: { count: (x) => unread[x.id] || 0 },
    keyAsks: (x) => asks.includes(x.id), groupLine: (g) => ({ cls: asks.includes(g.id) ? 'asks' : '' }),
    keysWaiting: new Set(waiting), groupKeysWaiting: new Set(teams),
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    tr: (s) => s, esc: (s) => String(s), $$: () => [],
  });
  vm.runInContext(`${cut('// "Waiting on me" (#2074)', "// A key's state as one line under its name")}
    function renderContacts() { drawn++; }
    Object.assign(this, { listWaiting, setListWaiting, keyWaits, shownPages, waitingSwitchHTML });`, ctx);
  return { ctx, store };
}
const bot = (id, more = {}) => ({ id, name: id, group: 'Infra', pinned: 0, order: 0, ...more });
const grp = (id, more = {}) => ({ id, name: id, members: ['a', 'b'], category: 'Infra', pinned: 0, order: 0, ...more });
const ids = (pages) => pages.map((p) => `${p.name}: ${p.keys.map((x) => x.id).join(', ')}`);
const pagesOf = () => Keypad.pages([bot('asking'), bot('carded'), bot('unread'), bot('idle'), bot('open'), bot('pin', { pinned: 1 })], [grp('team'), grp('quiet')]);

test('web: off, the list shows every bot and group; the switch says All and counts those that wait', () => {
  const { ctx } = page({ asks: ['asking'], waiting: ['carded'], teams: ['team'], unread: { unread: 2 } });
  const pages = pagesOf();
  assert.equal(ctx.listWaiting(), false);
  assert.equal(ctx.shownPages(pages), pages);
  const html = ctx.waitingSwitchHTML(pages, false);
  assert.match(html, /data-list-waiting="0" aria-pressed="true" class="on"><svg class="lf-ico"[^>]*aria-hidden="true">[^]*?<\/svg><span class="lf-txt">All<\/span><\/button>/, 'an icon for a list too narrow for the words, and the words in a span');
  assert.match(html, /<span class="lf-txt">Waiting on me<\/span><span class="n">4<\/span>/);
  assert.doesNotMatch(html, /aria-label="(All|Waiting)/, 'the words are the buttons\' names');
  assert.doesNotMatch(html, /list-empty/);
});

test('web: on, only what asks, has a card waiting or unread replies, and the open chat, under their categories', () => {
  const { ctx } = page({ asks: ['asking'], waiting: ['carded'], teams: ['team'], unread: { unread: 2 }, view: 'bot', botId: 'open', kept: '1' });
  assert.deepEqual(ids(ctx.shownPages(pagesOf())), ['Pinned: pin', 'Infra: asking, carded, open, unread, team'], 'the pinned ones always show');
  assert.deepEqual(ids(ctx.shownPages(pagesOf(), 'idl')).length, 2, 'a search looks through every bot');
});

test('web: on with nothing waiting, the list says so and offers all of them', () => {
  const { ctx } = page({ kept: '1' });
  const shown = ctx.shownPages(pagesOf());
  assert.deepEqual(ids(shown), ['Pinned: pin'], 'only the pinned one, which always shows');
  const html = ctx.waitingSwitchHTML(pagesOf(), shown.every((p) => p.kind === 'pinned'));
  assert.match(html, /aria-pressed="true" class="on">[^]*?<span class="lf-txt">Waiting on me<\/span><\/button>/, 'no count when none waits');
  assert.match(html, /No bot waits on you\. <button type="button" data-list-waiting="0">Show all<\/button>/);
});

test('web: on, a pinned bot that waits is counted and the list does not say nothing waits', () => {
  const { ctx } = page({ asks: ['pin'], kept: '1' });
  const shown = ctx.shownPages(pagesOf());
  assert.deepEqual(ids(shown), ['Pinned: pin']);
  const html = ctx.waitingSwitchHTML(pagesOf(), shown.every((p) => p.kind === 'pinned'));
  assert.match(html, /<span class="lf-txt">Waiting on me<\/span><span class="n">1<\/span>/);
  assert.doesNotMatch(html, /list-empty/);
});

test('web: the switch is kept in this browser and draws the list again', () => {
  const { ctx, store } = page();
  ctx.setListWaiting(true);
  assert.equal(store.get('botdot.list.waiting'), '1');
  assert.equal(ctx.listWaiting(), true);
  ctx.setListWaiting(false);
  assert.equal(ctx.listWaiting(), false);
  assert.equal(ctx.drawn, 2);
});

test('web: a filtered list has no drag, and a phone\'s home filters its sections with the same switch', () => {
  const src = read('list.js');
  assert.match(src, /if \(filtering\) \$\$\('#contacts \[draggable="true"\]'\)\.forEach\(\(el\) => \(el\.draggable = false\)\);[^\n]*\n  else wireDrags\(\);/);
  assert.match(src, /pages = shownPages\(all\);/);
  assert.match(src, /waitingSwitchHTML\(all, pages\.every\(\(p\) => p\.kind === 'pinned'\)\)/);
});
