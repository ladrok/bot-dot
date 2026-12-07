// Needs you lists a bot that asks the owner a question in its chat, not only the cards (docs/api.md, "A bot that asks"):
// the list's row says "Needs you" for it, so the Needs you page, Home's tab and the list's count have to say it too.
// The page's own code (public/needs.js) against stand-ins for the list's `keyAsks` and a group's line.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Unread = require('../public/unread.js');
const { page, plain, CODER, MAIL } = require('./need-cards');

// The list's predicate (list.js, keyAsks): a bot asks while it is not working; a group while no member works.
const keyAsks = (x) => (x.members ? !(x.working || []).length && !!x.asks : Unread.asks(x, !!x.running) !== '');
const groupLine = (g) => ({ prev: `${g.asks.botName} asks: ${g.asks.text}` });
const groupPicture = (g) => `<div class="group-pic" data-g="${g.id}"></div>`;

const memory = (id) => ({ id, action: 'add', text: `Note ${id}.`, at: '2026-10-21T10:00:00.000Z', bot: MAIL, botId: 'mail', title: 'Add to the shared memory', yes: 'Approve', no: 'Decline' });
const asking = (bot, text) => ({ ...bot, asks: { text, runId: 'r1', at: '2026-10-21T10:00:00.000Z', open: true } });
const DEV = { id: 'g1', name: 'Dev', members: ['coder', 'mail'], asks: { botId: 'coder', botName: 'Coder', text: 'Ship it?' } };

const withPage = (state) => page({ state, extra: { Unread, keyAsks, groupLine, groupPicture } });

test('web: a bot that asks and has no card is one entry of Needs you, with its question', () => {
  const p = withPage({ bots: [asking(CODER, 'Which invoice should I pay first?'), MAIL] });
  const entries = p.askingItems();
  assert.deepEqual(plain(entries.map((x) => [x.key, x.bot.id, x.text])), [['asks:bot:coder', 'coder', 'Which invoice should I pay first?']]);
  assert.equal(p.needsCount(), 1, 'the count of the tab, of the list\'s row');
});

test('web: the Needs you page says "All done." only with no cards and no asking bot', () => {
  const none = withPage({ bots: [CODER, MAIL] });
  none.renderNeeds();
  assert.match(none.needsPage.innerHTML, /All done\./);
  assert.equal(none.needsCount(), 0);

  const asks = withPage({ bots: [asking(CODER, 'Which invoice should I pay first?')] });
  asks.renderNeeds();
  assert.doesNotMatch(asks.needsPage.innerHTML, /All done\./, 'a bot that needs the owner is not "all done"');
  assert.match(asks.needsPage.innerHTML, /data-asking="asks:bot:coder"/);
  assert.match(asks.needsPage.innerHTML, /Which invoice should I pay first\?/, 'its question, in one line');
  assert.match(asks.needsPage.innerHTML, /<button class="btn sm primary" data-asking-open>Reply<\/button>/);
  assert.match(asks.needsPage.innerHTML, /Coder/, 'its head and name');
});

test('web: a card and a question are two waits: a bot with both is counted twice, as the project\'s count does', () => {
  const p = withPage({ bots: [asking(CODER, 'Which one?'), MAIL], memPending: [memory('m1')] });
  assert.equal(p.needsCount(), 2);
  p.renderNeeds();
  assert.match(p.needsPage.innerHTML, /data-asking="asks:bot:coder"/);
  assert.match(p.needsPage.innerHTML, /data-need="mem:m1"/);
});

test('web: a bot at work is not asking, and an ended question leaves the page', () => {
  const p = withPage({ bots: [{ ...asking(CODER, 'Which one?'), running: true }] });
  assert.equal(p.askingItems().length, 0, 'its row says what it does while it works');
  p.state.bots = [asking(CODER, 'Which one?')];
  assert.equal(p.needsCount(), 1);
  delete p.state.bots[0].asks;
  p.renderNeeds();
  assert.match(p.needsPage.innerHTML, /All done\./);
});

test('web: a member that asks in a group is one entry with the group\'s head and name, unless a card waits in that group', () => {
  const p = withPage({ bots: [CODER, MAIL], groups: [DEV] });
  const [x] = p.askingItems();
  assert.equal(x.key, 'asks:group:g1');
  assert.equal(x.text, 'Coder asks: Ship it?');
  p.renderNeeds();
  assert.match(p.needsPage.innerHTML, /<div class="group-pic" data-g="g1"><\/div>Dev/);
  assert.match(p.needsPage.innerHTML, /Coder asks: Ship it\?/);
  assert.doesNotMatch(p.needsPage.innerHTML, /All done\./);
  // A card asked in that group already says the wait.
  const carded = withPage({ bots: [CODER, MAIL], groups: [DEV], memPending: [{ ...memory('m1'), groupId: 'g1', groupName: 'Dev' }] });
  assert.equal(carded.askingItems().length, 0);
  assert.equal(carded.needsCount(), 1);
  // And a group whose member works is not asking.
  assert.equal(withPage({ bots: [CODER, MAIL], groups: [{ ...DEV, working: ['coder'] }] }).askingItems().length, 0);
});

test('web: Reply opens the asking bot\'s chat, or the group\'s', () => {
  const p = withPage({ bots: [asking(CODER, 'Which one?')], groups: [DEV] });
  const buttons = [];
  const rows = p.askingItems().map((x) => {
    const open = { onclick: null };
    buttons.push(open);
    return { dataset: { asking: x.key }, querySelector: (sel) => (sel === '[data-asking-open]' ? open : null) };
  });
  const root = { querySelectorAll: () => rows };
  p.ctx.$$ = (sel, from) => (from === root ? rows : []);
  p.wireAsking(root, p.askingItems());
  buttons.forEach((b) => b.onclick());
  assert.deepEqual(plain(p.went), [['bot', 'coder'], ['group', 'g1']]);
});

test('web: a question that waits keeps the Needs you page open: it does not leave after its last card', () => {
  const p = withPage({ view: 'needs', cameFrom: { view: 'bot', id: 'news' }, bots: [asking(CODER, 'Which one?')], memPending: [memory('m1')] });
  p.renderNeeds();
  p.needsDone.set('mem:m1', '<card>');
  p.state.memPending = [];
  p.renderNeeds();
  assert.equal(p.timers.filter((t) => t.on).length, 0, 'a question is still to answer');
});
