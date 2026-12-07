// A prepared action's card the server hands out as data, on the web page (ADR 308, #1942): the answer to an invitation. The
// page's own chiefBubble, cut out of public/chief.js, draws the server's lines, state and buttons without knowing the kind,
// and the buttons tap the prepared route. `ui/PreparedCardTest` holds Android's side.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, cut, esc, noDrafts, words } = require('./web-page');

const state = { features: ['prepared-actions', 'prepared-cards'], bots: [], runs: [] };
const page = vm.createContext({ ...noDrafts, ...words, esc, state, CHIEF_COLOR: '#d85a30', msgTime: () => '07:31', copyBtn: () => '', choicesHTML: (c) => (c?.length ? `<choices:${c.join('|')}>` : ''), questionsHTML: () => '', botLabel: (b) => b.name });
vm.runInContext(read('unread.js'), page);
vm.runInContext(read('ratings.js'), page);
vm.runInContext(`${cut('function md(src, botId, tables = false)', '// Link bare web addresses after rendering')}
  ${cut('const fmtSize = ', '// Files botdot already has')}
  ${cut('function actionBot(a)', '// What Approve sends to answer')}
  Object.assign(this, { chiefBubble });`, page);
const { chiefBubble } = page;

const LINES = ["Anna's <workshop>", 'Tue, Dec 8 · 14:00–15:00', 'Invited by Anna Kowalska', 'The organiser is told your answer.'];
const BUTTONS = [{ answer: 'accept', label: 'Accept', primary: true }, { answer: 'decline', label: 'Decline' }, { answer: 'no', label: 'Not now' }];
const reply = (prepared) => ({ role: 'chief', text: 'Anna invited you to her workshop.', at: '2026-12-07T07:00:00Z', unasked: true, prepared: { id: 'p1', kind: 'invite', state: 'ready', lines: LINES, card: { title: 'Invitation', status: 'Not answered', buttons: BUTTONS }, ...prepared } });
const taps = (html) => [...html.matchAll(/data-prepared="([^"]+)" data-index="(\d+)"/g)].map((m) => [m[1], m[2]]);

test('web: an invitation card draws the server\'s lines, its state and its buttons, each tapping the prepared route', () => {
  const html = chiefBubble(reply(), true, 4);
  assert.match(html, /<section class="mail-card" aria-label="Invitation">/);
  assert.match(html, /<div class="mail-subject">Anna&#39;s &lt;workshop&gt;<\/div><div>Tue, Dec 8 · 14:00–15:00<\/div><div>Invited by Anna Kowalska<\/div><div>The organiser is told your answer\.<\/div>/, 'every line, as text');
  assert.match(html, /<div class="mail-state"><i><\/i>Not answered<\/div>/);
  assert.deepEqual(taps(html), [['accept', '4'], ['decline', '4'], ['no', '4']]);
  assert.match(html, /class="btn primary" data-prepared="accept"[^>]*>Accept<\/button>/);
  assert.match(html, /class="btn" data-prepared="decline"[^>]*>Decline<\/button>/);
  assert.doesNotMatch(html, /data-choice/, 'no message to the Chief');
});

test('web: the card says how it ended: done, working, failed with why, maybe answered, put away', () => {
  const sent = chiefBubble(reply({ state: 'sent', answered: 'accepted', card: { title: 'Invitation', status: 'Accepted', buttons: [] } }), true, 1);
  assert.match(sent, /<div class="mail-state sent"><i><\/i>Accepted<\/div>/);
  assert.deepEqual(taps(sent), []);
  const failed = chiefBubble(reply({ state: 'failed', error: 'Google Calendar is busy. Try again in a minute.' }), true, 1);
  assert.match(failed, /<div class="mail-error" role="alert">Google Calendar is busy\. Try again in a minute\.<\/div>/);
  assert.equal(taps(failed).length, 3, 'a failed one can be tapped again');
  const maybe = chiefBubble(reply({ state: 'unknown', error: 'Look in your calendar.', card: { title: 'Invitation', status: 'Maybe answered', buttons: [] } }), true, 1);
  assert.match(maybe, /Maybe answered/);
  assert.match(maybe, /Look in your calendar\./);
  assert.deepEqual(taps(maybe), []);
  const away = chiefBubble(reply({ state: 'declined', card: { title: 'Invitation', status: 'Not answered', folded: true, buttons: [] } }), true, 1);
  assert.match(away, /<div class="mail-lines"><div class="mail-subject">Anna&#39;s &lt;workshop&gt;<\/div><\/div>/, 'put away: folded to its title');
});

test('web: a server without the feature, a card with no data and a message with no place get no card', () => {
  state.features = ['prepared-actions'];
  assert.doesNotMatch(chiefBubble(reply(), true, 1), /mail-card/);
  state.features = ['prepared-actions', 'prepared-cards'];
  assert.doesNotMatch(chiefBubble(reply({ card: undefined }), true, 1), /mail-card/);
  assert.doesNotMatch(chiefBubble(reply(), true, null), /mail-card/);
});

test('web: a to-do card (ADR 317) is drawn from the same data, with Add and Not now tapping the prepared route', () => {
  const lines = ['Send the <signed> contract', 'Due Fri, Dec 11', 'To-do in Fernhill', 'From Anna Kowalska: Contract for Friday', 'https://mail.google.com/mail/u/0/#all/m100'];
  const todo = (over = {}) => ({ role: 'chief', text: 'Anna wants the contract.', at: '2026-12-07T07:00:00Z', unasked: true, prepared: { id: 'p2', kind: 'todo', state: 'ready', via: 'todo', lines, card: { title: 'To-do', status: 'Not added', buttons: [{ answer: 'add', label: 'Add', primary: true }, { answer: 'no', label: 'Not now' }] }, ...over } });
  const html = chiefBubble(todo(), true, 2);
  assert.match(html, /<section class="mail-card" aria-label="To-do">/);
  assert.match(html, /<div class="mail-subject">Send the &lt;signed&gt; contract<\/div><div>Due Fri, Dec 11<\/div><div>To-do in Fernhill<\/div><div>From Anna Kowalska: Contract for Friday<\/div><div>https:\/\/mail\.google\.com\/mail\/u\/0\/#all\/m100<\/div>/, 'every line, as text');
  assert.deepEqual(taps(html), [['add', '2'], ['no', '2']]);
  assert.match(html, /class="btn primary" data-prepared="add"[^>]*>Add<\/button>/);
  const done = chiefBubble(todo({ state: 'sent', card: { title: 'To-do', status: 'Added', buttons: [] } }), true, 2);
  assert.match(done, /<div class="mail-state sent"><i><\/i>Added<\/div>/);
});

test('web: a time block\'s card is drawn the same way: its lines, its state and Block it and Not now, tapping the prepared route', () => {
  const lines = ['Write the report', 'Wed, Dec 9 · 14:00–16:00', 'Nobody is invited.', 'Already in your calendar then: Standup (14:30–15:00)'];
  const card = (status, buttons) => ({ title: 'Time block', status, buttons });
  const block = (prepared) => ({ role: 'chief', text: 'Tomorrow is full.', at: '2026-12-07T07:00:00Z', unasked: true, prepared: { id: 'p2', kind: 'block', state: 'ready', lines, card: card('Not blocked', [{ answer: 'block', label: 'Block it', primary: true }, { answer: 'no', label: 'Not now' }]), ...prepared } });
  const html = chiefBubble(block(), true, 2);
  assert.match(html, /<section class="mail-card" aria-label="Time block">/);
  assert.match(html, /<div class="mail-subject">Write the report<\/div><div>Wed, Dec 9 · 14:00–16:00<\/div><div>Nobody is invited\.<\/div><div>Already in your calendar then: Standup \(14:30–15:00\)<\/div>/);
  assert.deepEqual(taps(html), [['block', '2'], ['no', '2']]);
  assert.match(html, /class="btn primary" data-prepared="block"[^>]*>Block it<\/button>/);
  const done = chiefBubble(block({ state: 'sent', card: card('Blocked', []) }), true, 2);
  assert.match(done, /<div class="mail-state sent"><i><\/i>Blocked<\/div>/);
  assert.deepEqual(taps(done), []);
});
