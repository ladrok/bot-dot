// A key that says "Needs you" opens what waits for the owner: the question a bot asks, or a card, and never a chat
// where nothing visible waits. The rule (Keypad.waitTarget), the list's key that follows it (list.js, openKey) and the card
// it leads to (needs.js, showNeed), on the web page. Android has the same rule: KeypadTest.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const Keypad = require('../public/keypad.js');
const Unread = require('../public/unread.js');
const { cut } = require('./web-page');
const { page, plain, CODER, MAIL } = require('./need-cards');
const needsSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'needs.js'), 'utf8');

const T = '2026-12-08T09:00:00Z';
// The account of the report: a team chat of three bots, a member of which asks in its own chat.
const PROJECT = { id: 'p1', bots: [], teams: [{ id: 't1', lead: 'infra', bots: ['infra', 'reviewer', 'coder'] }] };
const DEV = { id: 'g-dev', name: 'Qwotz Dev', members: ['infra', 'reviewer', 'coder'], team: 't1' };
const ask = (bot, kind = 'permission') => ({ key: `ask:${bot}`, kind: 'ask', a: { id: bot, kind, botId: bot }, bot: { id: bot } });
const ctx = (more = {}) => ({ items: [], asking: new Map(), groups: [DEV], projects: [PROJECT], scopeOf: () => null, ...more });

test('a bot that asks: its chat, at the reply that asks', () => {
  assert.deepEqual(Keypad.waitTarget({ id: 'reviewer' }, ctx({ asking: new Map([['reviewer', 'run-7']]) })), { view: 'bot', id: 'reviewer', runId: 'run-7' });
});

test('a bot with a card: its chat at the card, the group it was asked in, or Needs you when no chat holds it', () => {
  const card = ask('coder');
  assert.deepEqual(Keypad.waitTarget({ id: 'coder' }, ctx({ items: [card], scopeOf: () => 'coder' })), { view: 'bot', id: 'coder', need: card });
  assert.deepEqual(Keypad.waitTarget({ id: 'coder' }, ctx({ items: [card], scopeOf: () => 'group:g-dev' })), { view: 'group', id: 'g-dev', need: card }, 'a card asked in a group stands in that group only');
  assert.deepEqual(Keypad.waitTarget({ id: 'coder' }, ctx({ items: [card], scopeOf: () => 'chief' })), { view: 'chief', need: card });
  assert.deepEqual(Keypad.waitTarget({ id: 'coder' }, ctx({ items: [card] })), { view: 'needs', need: card }, 'a card in no chat: on the Needs you page');
});

test('a bot that asks and has a card: the question first; a batch counts each of its asks', () => {
  const batch = { kind: 'batch', key: 'batch:b', items: [ask('reviewer'), ask('coder')] };
  assert.equal(Keypad.waitTarget({ id: 'reviewer' }, ctx({ items: [ask('reviewer')], asking: new Map([['reviewer', 'r1']]) })).runId, 'r1');
  assert.equal(Keypad.waitTarget({ id: 'coder' }, ctx({ items: [batch], scopeOf: () => 'coder' })).need.key, 'ask:coder');
});

test('the first of several: the first card of Needs you, in the order the page lists them', () => {
  const [a, b] = [ask('coder'), { ...ask('coder'), key: 'ask:second' }];
  assert.equal(Keypad.waitTarget({ id: 'coder' }, ctx({ items: [a, b] })).need.key, 'ask:coder');
});

test('a bot that waits for nothing leads nowhere: its own chat opens', () => {
  assert.equal(Keypad.waitTarget({ id: 'infra' }, ctx({ items: [ask('coder')], asking: new Map([['reviewer', 'r1']]) })), null);
  assert.equal(Keypad.waitTarget(null, ctx()), null);
});

test('a group: a question a member put in it, at its reply', () => {
  const asked = { ...DEV, asks: { botId: 'infra', botName: 'Infra Admin', text: 'Ship it?', runId: 'run-9', at: T } };
  assert.deepEqual(Keypad.waitTarget(asked, ctx()), { view: 'group', id: 'g-dev', runId: 'run-9' });
});

test('a group: a card asked in it, at the end of its chat', () => {
  const card = { ...ask('coder'), group: { id: 'g-dev', name: 'Qwotz Dev' } };
  assert.deepEqual(Keypad.waitTarget(DEV, ctx({ items: [card], scopeOf: () => 'group:g-dev' })), { view: 'group', id: 'g-dev', need: card });
});

test('a team chat that says Needs you for a member that asks in its own chat: that member\'s question, in its chat', () => {
  // The report: Issue Reviewer asks in its own chat; its team's chat says "Needs you", and nothing in the chat says why.
  const t = Keypad.waitTarget(DEV, ctx({ asking: new Map([['reviewer', 'run-3']]) }));
  assert.deepEqual(t, { view: 'bot', id: 'reviewer', runId: 'run-3' });
  assert.ok(Keypad.teamKeysWaiting([PROJECT], [], [DEV], ['reviewer']).has('g-dev'), 'the same rule says the group waits, so the key and where it leads never differ');
});

test('a team chat that says Needs you for a member\'s card: the card where it stands', () => {
  const card = ask('infra');
  assert.deepEqual(Keypad.waitTarget(DEV, ctx({ items: [card], scopeOf: () => 'infra' })), { view: 'bot', id: 'infra', need: card });
  assert.deepEqual(Keypad.waitTarget(DEV, ctx({ items: [card] })), { view: 'needs', need: card });
});

test('a team chat whose members wait: the first to ask, and its own question or card before a member\'s', () => {
  const asking = new Map([['coder', 'r-c'], ['reviewer', 'r-r']]);
  assert.equal(Keypad.waitTarget(DEV, ctx({ asking, items: [ask('reviewer')], scopeOf: () => 'reviewer' })).runId, 'r-r', 'the members in the order the team counts them: a card\'s bot first, then the asking ones');
  assert.equal(Keypad.waitTarget(DEV, ctx({ asking })).runId, 'r-c', 'else the first to ask');
  const own = { ...DEV, asks: { botId: 'coder', botName: 'Coder', runId: 'r-g', at: T } };
  assert.equal(Keypad.waitTarget(own, ctx({ asking })).runId, 'r-g', 'the group\'s own question is in its chat: there first');
});

test('a group that is no team\'s chat, or whose team waits for nothing, leads nowhere', () => {
  const plainGroup = { id: 'g-x', name: 'X', members: ['a', 'b'] };
  assert.equal(Keypad.waitTarget(plainGroup, ctx({ asking: new Map([['a', 'r']]) })), null);
  assert.equal(Keypad.waitTarget(DEV, ctx()), null);
  assert.equal(Keypad.waitTarget(DEV, ctx({ asking: new Map([['stranger', 'r']]) })), null, 'a bot of no team of the project');
});

// ---------- the list's key (list.js) ----------

function list({ status = 'needs', target = null } = {}) {
  const went = [];
  const c = vm.createContext({
    Keypad: { waitTarget: (k, o) => { went.push(['waitTarget', k.id, Object.keys(o).sort().join()]); return target; } },
    Unread, state: { bots: [{ id: 'b', asks: { runId: 'r' } }], groups: [] },
    keyStatus: () => ({ kind: status }), needsItems: () => [], spaceProjects: () => [], needScope: () => null,
    showWait: (t) => went.push(['showWait', t]), setView: (v, id) => went.push([v, id]),
  });
  vm.runInContext(`${cut('// Where a key that says "Needs you" leads', '// The bots a card in Needs you waits for (needs.js)')}\nthis.openKey = openKey; this.waitOf = waitOf;`, c);
  return { c, went };
}

test('web: a key that says Needs you opens what waits', () => {
  const t = { view: 'bot', id: 'b', runId: 'r' };
  const { c, went } = list({ target: t });
  c.openKey({ id: 'b' });
  assert.deepEqual(plain(went.at(-1)), ['showWait', t]);
  assert.match(went[0][2], /asking,groups,items,projects,scopeOf/, 'the rule is given what waits: the questions, the cards, the groups and the projects');
});

test('web: any other key, and a Needs you key with nothing found, opens its own chat', () => {
  const a = list({ status: 'unread', target: { view: 'bot', id: 'x' } });
  a.c.openKey({ id: 'b' });
  assert.deepEqual(plain(a.went), [['bot', 'b']], 'unread replies: the chat, where they are');
  const b = list({ target: null });
  b.c.openKey({ id: 'g1', members: ['x', 'y'] });
  assert.deepEqual(plain(b.went.filter((w) => w[0] !== 'waitTarget')), [['group', 'g1']]);
});

test('web: every way to open a key goes through it: a row, a phone\'s key and a digit', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'list.js'), 'utf8');
  assert.match(src, /g \? openKey\(g\) : setView\('group'/);
  assert.match(src, /b \? openKey\(b\) : setView\('bot'/);
  assert.match(src, /openKey\(pages\[n\]\.keys\[i\]\)/, 'a phone\'s key');
  assert.match(src, /openKey\(digits\.get\(act\.digit\)\)/, 'a digit');
});

// ---------- the question and the card, where they are (needs.js) ----------

const withNeeds = ({ wide = false, view = 'home', asksOn = {} } = {}) => {
  const opened = [];
  const p = page({
    state: { view, bots: [{ ...CODER, ...asksOn }, MAIL], asks: [{ id: 'a1', kind: 'permission', botId: 'coder', bot: CODER, permission: 'web', what: { label: 'browse the web' }, reason: '' }] },
    extra: { isWide: () => wide, openHome: () => opened.push(['home']), showNeedCard: (x) => opened.push(['needCard', x.key]), renderHome: () => opened.push(['renderHome']), drawChatCards: () => opened.push(['drawChatCards']), drawGroupCards() { opened.push(['drawGroupCards']); } },
  });
  return { p, opened, show: (x) => vm.runInContext('showNeed', p.ctx)(x), scopeOf: (x) => vm.runInContext('needScope', p.ctx)(x) };
};

test('web: a card stands in the chat of its bot, and the key opens that chat at the card, unfolded', () => {
  const { p, show, scopeOf } = withNeeds();
  const x = p.needsItems()[0];
  assert.equal(scopeOf(x), 'coder');
  show({ view: 'bot', id: 'coder', need: x });
  assert.deepEqual(plain(p.went), [['bot', 'coder']]);
  assert.ok(p.needsOpen.has(x.key), 'the card is unfolded');
  assert.equal(vm.runInContext('seenNeed', p.ctx), x.key, 'and scrolled to once the chat is drawn (updateChatNeeds)');
});

test('web: a card in no chat is on the Needs you page: a phone opens it, a wide window opens it under its row at the top of Home', () => {
  const phone = withNeeds();
  phone.show({ view: 'needs', need: phone.p.needsItems()[0] });
  assert.equal(phone.p.went.length, 1);
  assert.equal(phone.p.went[0][0], 'needs');
  const wide = withNeeds({ wide: true });
  wide.show({ view: 'needs', need: wide.p.needsItems()[0] });
  assert.deepEqual(wide.opened.slice(0, 1), [['needCard', wide.p.needsItems()[0].key]], 'Home\'s Needs you, the card open under its row');
  assert.equal(wide.p.went.length, 0, 'no page of its own to go to');
});

test('web: the card that is scrolled to is marked for a moment, as a search match is', () => {
  assert.match(needsSrc, /card\.classList\.add\('open'\);\n  card\.classList\.add\('found'\);[^\n]*\n  setTimeout\(\(\) => card\.classList\.remove\('found'\), 2000\);/);
  assert.match(needsSrc, /toSeenNeed\(root\); \/\/ a key that says "Needs you" led here to a card/);
});

test('web: Reply on a question in Needs you opens its chat at the message that asks', () => {
  const { p } = withNeeds({ asksOn: { asks: { text: 'Which one?', runId: 'run-4', at: T, open: true } } });
  const open = { onclick: null };
  const row = { dataset: { asking: 'asks:bot:coder' }, querySelector: (sel) => (sel === '[data-asking-open]' ? open : null) };
  p.ctx.$$ = () => [row];
  p.wireAsking({}, [{ key: 'asks:bot:coder', bot: { id: 'coder', asks: { runId: 'run-4' } }, text: 'Which one?' }]);
  open.onclick();
  assert.deepEqual(plain(p.went), [['bot', 'coder']]);
  assert.deepEqual(plain(p.state.jump), { runId: 'run-4', bot: { id: 'coder' } }, 'the chat goes to that reply and marks it (state.jump)');
});

test('Android: the same rule, and the key follows it', () => {
  const fs = require('fs'), path = require('path');
  const root = path.join(__dirname, '..', 'android');
  const rule = fs.readFileSync(path.join(root, 'shared/src/commonMain/kotlin/dev/botdot/app/data/Keypad.kt'), 'utf8');
  assert.match(rule, /fun waitTarget\(/);
  // Where a tap leads is the shared HomeState's (ADR 376), and Android's Home goes there.
  const state = fs.readFileSync(path.join(root, 'shared/src/commonMain/kotlin/dev/botdot/app/data/HomeState.kt'), 'utf8');
  assert.match(state, /Keypad\.waitTarget\(/);
  const home = fs.readFileSync(path.join(root, 'app/src/main/java/dev/botdot/app/ui/HomeScreen.kt'), 'utf8');
  assert.match(home, /home\.opens\(k\)/);
});
