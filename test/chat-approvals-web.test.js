// An approval request in the chat of the bot that asks, on the web page (issue #29): the card Needs you shows for
// an action in a connected app stands at the end of that bot's chat too, with the same words, rows and buttons,
// and is answered there through the same POST /api/asks/:id. The page's own code (test/need-cards.js) against asks
// as GET /api/asks hands them out. The list of what waits is read after the chat is drawn (refresh), so when it
// arrives the open chat's cards follow at once, as the banner and a group's cards do. A card answered, in the chat
// or on the Needs you page, just leaves the chat and leaves no line behind (#2099), and "Waiting for your OK" takes
// the owner to the card.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cut, element } = require('./web-page');
const { page, plain, titleOf, buttonsOf, rowsOf, MAIL, CODER, PERMISSION } = require('./need-cards');

// The ask of a run that waits for the owner's OK before it creates an issue on GitHub.
const ROWS = [{ label: 'Owner', value: 'Kordal' }, { label: 'Repo', value: 'bot-dot' }, { label: 'Title', value: 'Show approval requests in the chat window' }];
const ISSUE = { id: 'k1', kind: 'connector-action', botId: 'mail', runId: 'r1', bot: MAIL, title: 'Create issue with GitHub?', rows: ROWS, held: true, details: '{}', text: 'Wants to create issue with GitHub', yesOn: 'card', at: '2026-10-18T09:00:00.000Z' };

// A bot's chat on screen, with its box of cards, as renderBotChat leaves it.
function botChat(p, botId) {
  const chat = p.thread();
  return { chat, screen: { '#view-bot': { dataset: { bot: botId } }, '#bot-thread': chat.thread } };
}

test('web: the asks read after the chat was drawn put the card at the end of the open bot\'s chat at once', () => {
  const p0 = page();
  const { chat, screen } = botChat(p0, 'mail');
  const p = page({ state: { view: 'bot', botId: 'mail', bots: [MAIL], asks: [] }, screen });
  p.drawChatCards();
  assert.equal(chat.box.innerHTML, '', 'nothing waits yet');
  // The list arrives (refresh's GET /api/asks), after the chat was drawn: the card is there without another refresh.
  p.state.asks = [ISSUE];
  p.drawChatCards();
  const html = chat.box.innerHTML;
  assert.equal(titleOf(html), 'Create issue with GitHub?');
  assert.deepEqual(rowsOf(html), ROWS.map((r) => [r.label, r.value]));
  assert.deepEqual(buttonsOf(html), ['Decline', 'Always allow', 'Allow once']);
  // The very card Needs you shows: nothing approved here that is not seen there, and the other way round.
  assert.equal(html, p.needCardHTML(p.item('ask:k1')));
  assert.match(html, /Mail Writer waits for your answer/);
  // showNeeds, which every read of what waits ends in, draws the open chat's cards.
  assert.match(cut('function showNeeds() {', 'function openNeed(x, card = null) {'), /\n {2}drawChatCards\(\); \/\//);
});

test('web: the open Chief chat follows the same way; another view, another bot\'s chat and a group are left alone', () => {
  const tool = { id: 'a1', kind: 'tool', botId: 'coder', bot: CODER, title: 'Install gh for Coder?', meta: 'asked by the Chief', body: 'GitHub CLI.', facts: [] };
  const chief = page().thread('c1');
  const p = page({ state: { view: 'chief', chatId: 'c1', bots: [MAIL, CODER], asks: [] }, screen: { '#chat-thread': chief.thread } });
  p.state.asks = [tool];
  p.drawChatCards();
  assert.equal(titleOf(chief.box.innerHTML), 'Install gh for Coder?');
  // Another bot's chat: Mail Writer's card is not Coder's.
  const coder = botChat(page(), 'coder');
  const other = page({ state: { view: 'bot', botId: 'coder', bots: [MAIL, CODER], asks: [ISSUE] }, screen: coder.screen });
  other.drawChatCards();
  assert.equal(coder.chat.box.innerHTML, '');
  // Not the view on screen: nothing drawn into a chat that is not shown.
  const mail = botChat(page(), 'mail');
  const away = page({ state: { view: 'needs', botId: 'mail', bots: [MAIL], asks: [ISSUE] }, screen: mail.screen });
  away.drawChatCards();
  assert.equal(mail.chat.box.innerHTML, '');
  // A card asked in a group stands in that group only (drawGroupCards).
  const inGroup = botChat(page(), 'mail');
  const g = page({ state: { view: 'bot', botId: 'mail', bots: [MAIL], asks: [{ ...ISSUE, groupId: 'g1', groupName: 'Dev' }] }, screen: inGroup.screen });
  g.drawChatCards();
  assert.equal(inGroup.chat.box.innerHTML, '');
});

test('web: a yes in the chat is the same POST /api/asks/:id as on Needs you, and the card leaves the chat with no line', async () => {
  for (const [yes, always, word] of [[true, false, 'Allowed'], [false, false, 'Declined'], [true, true, 'Always approved']]) {
    const p = page({ state: { bots: [MAIL], asks: [ISSUE] }, answer: () => ({ ok: true }) });
    const card = p.show('ask:k1', 'mail', 'Create issue with GitHub?');
    await p.decide(p.item('ask:k1'), yes, true, always);
    assert.deepEqual(plain(p.calls), [['/asks/k1', 'POST', { yes, always }]]);
    assert.equal(card.actions.innerHTML, `<span class="muted">${word}</span>`);
    // The card leaves the chat at once, and once the ask is gone from the list the chat keeps no line of the answer.
    assert.equal(card.removed, true);
    const chat = p.thread();
    p.state.asks = [];
    p.updateChatNeeds(chat.thread, 'mail');
    assert.equal(chat.box.innerHTML, '');
    assert.equal(p.refreshed(), 1, 'the list is read again: Needs you and the banner follow');
  }
});

test('web: a card answered on the Needs you page leaves no line in the chat it stood in', async () => {
  const p = page({ state: { bots: [MAIL, CODER], asks: [ISSUE, PERMISSION] }, answer: () => ({ ok: true, carriesOn: { who: 'bot', text: 'it carries on' } }) });
  const onPage = p.show('ask:k1', null, 'Create issue with GitHub?');
  await p.decide(p.item('ask:k1'), true);
  assert.equal(p.needsDone.get('ask:k1'), onPage.outerHTML, 'faded on the page, as before');
  assert.equal(onPage.removed, false);
  p.state.asks = [PERMISSION];
  // Neither chat draws a line for it, however it is opened: Mail Writer's has nothing left, Coder's keeps its own card.
  const mail = p.thread();
  p.updateChatNeeds(mail.thread, 'mail');
  assert.equal(mail.box.innerHTML, '');
  const coder = p.thread();
  p.updateChatNeeds(coder.thread, 'coder');
  assert.doesNotMatch(coder.box.innerHTML, /chat-decided|Allowed/);
  assert.match(coder.box.innerHTML, /data-need="ask:p1"/);
});

test('web: answered in the chat and on the page at once, the chat card leaves and the page card fades', async () => {
  const p = page({ state: { bots: [MAIL], asks: [ISSUE] } });
  const inChat = p.show('ask:k1', 'mail', 'Create issue with GitHub?');
  const onPage = p.show('ask:k1', null, 'Create issue with GitHub?');
  await p.decide(p.item('ask:k1'), false);
  assert.equal(inChat.removed, true);
  assert.equal(onPage.removed, false);
  assert.equal(p.needsDone.size, 1);
  // A request that fails leaves nothing behind.
  const bad = page({ state: { bots: [MAIL], asks: [ISSUE] }, answer: () => new Error('No.') });
  const card = bad.show('ask:k1', 'mail', 'Create issue with GitHub?');
  bad.show('ask:k1', null, 'Create issue with GitHub?');
  await bad.decide(bad.item('ask:k1'), true);
  assert.equal(bad.needsDone.size, 0);
  assert.equal(card.removed, false);
});

test('web: the page has no decided line at the end of a chat, and no style for one', () => {
  const needs = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'needs.js'), 'utf8');
  const style = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'style.css'), 'utf8');
  for (const gone of [/chat-decided/, /chatDecided/, /answeredAway/]) { assert.doesNotMatch(needs, gone); assert.doesNotMatch(style, gone); }
});

test('web: the words of a No and Allow row in Needs you open its card in the chat it stands in, unfolded and scrolled to', () => {
  const ask = (more = {}) => ({ ...PERMISSION, ...more });
  const p = page({ state: { bots: [CODER], asks: [ask()] } });
  p.openNeedInChat(p.item('ask:p1'));
  assert.deepEqual(plain(p.went), [['bot', 'coder']], 'its bot\'s chat');
  assert.equal(p.needsOpen.has('ask:p1'), true, 'its card unfolded');
  // Once the chat draws its cards, the card is scrolled to, once.
  const scrolled = [];
  const card = element({}, { scrollIntoView: (o) => scrolled.push(o) });
  const chat = p.thread();
  chat.thread.querySelector = (sel) => (sel === '.chat-needs' ? chat.box : sel === '.need-card[data-need="ask:p1"]' ? card : null);
  p.updateChatNeeds(chat.thread, 'coder');
  p.updateChatNeeds(chat.thread, 'coder');
  assert.deepEqual(plain(scrolled), [{ block: 'center', behavior: 'smooth' }]);
  assert.equal(card.classList.contains('open'), true);
  // Asked in a group: that group's chat. A row that opens its card (Review) does what Review does.
  const g = page({ state: { bots: [CODER], asks: [ask({ groupId: 'g1', groupName: 'Dev' })] } });
  g.openNeedInChat(g.item('ask:p1'));
  assert.deepEqual(plain(g.went), [['group', 'g1']]);
  const card2 = page({ state: { bots: [CODER], asks: [ask({ yesOn: 'card' })] } });
  card2.openNeedInChat(card2.item('ask:p1'));
  assert.deepEqual(plain(card2.went), [['need', 'ask:p1']]);
});

test('web: "Waiting for your OK" takes the owner to the card its run waits for', () => {
  const scrolled = [];
  const card = element({}, { scrollIntoView: (o) => scrolled.push(o) });
  const thread = element({ '.need-card[data-need="ask:k1"]': card });
  const other = { ...ISSUE, id: 'k0', held: false, stoppedAt: '2026-10-18T08:00:00.000Z' };
  const p = page({ state: { bots: [MAIL], asks: [other, { ...ISSUE, botId: 'coder', id: 'k9' }, ISSUE] } });
  assert.equal(p.toHeldCard(thread, 'mail'), true);
  assert.deepEqual(plain(scrolled), [{ block: 'center', behavior: 'smooth' }]);
  // No held card of that bot in the chat: nothing to scroll to, and the line opens Needs you.
  assert.equal(p.toHeldCard(thread, 'coder'), false);
  assert.equal(p.toHeldCard(element(), 'mail'), false);
  const line = cut('function drawStatusLine(', '// ---------- the sent message, there at once ----------');
  assert.match(line, /const waits = held && String\(chat\)\.startsWith\('bot:'\) \? \(next \? next\.previousElementSibling : thread\.lastElementChild\) : null;/, 'the line just drawn');
  assert.match(line, /if \(!toHeldCard\(thread, chat\.slice\(4\)\)\) setView\('needs'\);/);
});
