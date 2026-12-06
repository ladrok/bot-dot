// The "Remember these" card on the web page (#1921, ADR 290): the page's own chiefBubble, factsCardHTML and wireFacts,
// cut out of public/chief.js. The card has a line for each fact the owner can strike out, Remember these and Not now;
// a tap goes to the route of its own and the page reads the chat again; the message's answer buttons stay under the
// card. `ui/FactsCardTest` holds Android's side.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, cut, esc, noDrafts, words, element } = require('./web-page');

const calls = [];
const toasts = [];
const seen = (list) => JSON.parse(JSON.stringify(list)); // what the page's context holds, as plain objects
const page = vm.createContext({ ...noDrafts, ...words,
  esc, state: { features: ['facts-card'], bots: [], runs: [], chatId: 'c1' }, CHIEF_COLOR: '#d85a30',
  msgTime: () => '09:00', copyBtn: () => '', choicesHTML: (c) => (c?.length ? `<choices:${c.join('|')}>` : ''), questionsHTML: () => '', botLabel: (b) => b.name,
  api: async (path, opts) => { calls.push({ path, ...opts }); return { ok: true }; },
  toast: (...a) => toasts.push(a), showChat: (id) => calls.push({ showChat: id }),
});
vm.runInContext(read('unread.js'), page);
vm.runInContext(read('ratings.js'), page);
vm.runInContext(`${cut('function md(src, botId, tables = false)', '// Link bare web addresses after rendering')}
  ${cut('const fmtSize = ', '// Files botdot already has')}
  ${cut('function actionBot(a)', '// What Approve sends to answer')}
  Object.assign(this, { chiefBubble, factsCardHTML, wireFacts, factsStruck });`, page);
const { chiefBubble, factsCardHTML, wireFacts, factsStruck } = page;

const facts = { lines: ['Works with Anna <Nowak> on Qwotz', 'Pays rent on the 5th', 'Flies to Lisbon monthly'], state: 'open' };
const meet = (f, extra = {}) => ({ role: 'chief', text: 'What I read.', at: '2026-12-06T09:00:00Z', unasked: true, choices: ['Do 1', 'Do 2', 'Do 3', 'Not now'], facts: f, ...extra });

test('web: the card has a line for each fact, drawn as text, with Remember these and Not now, above the answer buttons', () => {
  const html = chiefBubble(meet(facts), true, 4);
  assert.match(html, /<section class="facts-card" aria-label="From your mail" data-facts="4">/);
  assert.equal([...html.matchAll(/<input type="checkbox" data-fact="(\d)" checked>/g)].length, 3, 'every line starts kept');
  assert.match(html, /<span>Works with Anna &lt;Nowak&gt; on Qwotz<\/span>/, 'a fact is text, never markup');
  assert.match(html, /Tap a line to strike it out\./);
  assert.match(html, /<button type="button" class="btn primary" data-facts-remember>Remember these<\/button><button type="button" class="btn" data-facts-away>Not now<\/button>/);
  assert.ok(html.indexOf('facts-card') < html.indexOf('<choices:Do 1|Do 2|Do 3|Not now>'), 'the three proposals keep their buttons, under the card');
});

test('web: a line struck out is drawn struck and left unchecked, and the card with every line struck cannot be remembered', () => {
  factsStruck.set('chief:c1:4', new Set([1]));
  const html = factsCardHTML(facts, 4);
  assert.match(html, /<label class="facts-line struck"><input type="checkbox" data-fact="1"><span>Pays rent on the 5th<\/span>/);
  factsStruck.set('chief:c1:4', new Set([0, 1, 2]));
  assert.match(factsCardHTML(facts, 4), /data-facts-remember disabled>/);
  factsStruck.clear();
});

test('web: a saved card says how many were saved, a card put away is gone, an older server has none', () => {
  const saved = factsCardHTML({ ...facts, state: 'saved', kept: [0, 2], saved: 2, already: 0 }, 4);
  assert.match(saved, /<div class="facts-state"><i><\/i>Remembered 2 notes<\/div>/);
  assert.doesNotMatch(saved, /data-fact|<button/, 'nothing left to tap');
  assert.match(factsCardHTML({ ...facts, state: 'saved', saved: 1 }, 4), /Remembered 1 note</);
  assert.match(factsCardHTML({ ...facts, state: 'saved', saved: 0, already: 2 }, 4), /These were notes already/);
  assert.equal(factsCardHTML({ ...facts, state: 'dismissed' }, 4), '');
  assert.equal(factsCardHTML({ lines: [], state: 'open' }, 4), '');
  assert.equal(factsCardHTML(facts, null), '', 'a message with no place in the chat cannot be answered');
  page.state.features = [];
  try { assert.equal(factsCardHTML(facts, 4), '', 'a server that does not announce the card'); } finally { page.state.features = ['facts-card']; }
  assert.doesNotMatch(chiefBubble(meet(undefined), true, 4), /facts-card/, 'a message with no facts is as before');
});

// A card and its parts, as the browser would hold them.
function card() {
  const lines = facts.lines.map(() => element());
  const boxes = facts.lines.map((_, i) => ({ checked: true, dataset: { fact: String(i) }, closest: () => lines[i], onchange: null }));
  const remember = element({}, { onclick: null });
  const away = element({}, { onclick: null });
  const el = element({ 'input[data-fact]': boxes, '[data-facts-remember]': remember, '[data-facts-away]': away, button: [remember, away] }, { dataset: { facts: '4' } });
  return { el, boxes, lines, remember, away };
}
const wire = (c) => {
  page.$$ = (sel, root) => (sel === '.facts-card[data-facts]' ? [c.el] : root.querySelectorAll(sel));
  page.$ = (sel, root) => root.querySelector(sel);
  wireFacts({});
};

test('web: Remember these sends the places of the lines kept, then reads the chat again', async () => {
  calls.length = 0;
  const c = card();
  wire(c);
  c.boxes[0].checked = false; c.boxes[0].onchange();
  c.boxes[2].checked = false; c.boxes[2].onchange();
  assert.equal(c.lines[0].classList.contains('struck'), true);
  assert.deepEqual([...factsStruck.get('chief:c1:4')], [0, 2], 'kept across a redraw');
  assert.equal(c.remember.disabled, false);
  await c.remember.onclick();
  assert.deepEqual(seen(calls), [{ path: '/chief/chats/c1/messages/4/facts', method: 'POST', body: { action: 'remember', keep: [1] } }, { showChat: 'c1' }]);
  assert.equal(factsStruck.has('chief:c1:4'), false);
});

test('web: striking every line leaves nothing to remember; Not now asks the server to put the card away', async () => {
  calls.length = 0;
  const c = card();
  wire(c);
  c.boxes.forEach((b) => { b.checked = false; b.onchange(); });
  assert.equal(c.remember.disabled, true);
  await c.away.onclick();
  assert.deepEqual(seen(calls), [{ path: '/chief/chats/c1/messages/4/facts', method: 'POST', body: { action: 'dismiss' } }, { showChat: 'c1' }]);
});

test('web: a tap the server refused says why and leaves the card to try again', async () => {
  calls.length = 0; toasts.length = 0;
  page.api = async () => { throw new Error('That card was put away'); };
  const c = card();
  wire(c);
  await c.remember.onclick();
  assert.deepEqual(seen(toasts), [['That card was put away', true]]);
  assert.equal(c.remember.disabled, false);
  assert.deepEqual(seen(calls), [], 'the chat is not drawn again');
});

test('web: a card another app put away (409) is drawn again as the server has it, so it is gone here too; a refusal of another kind is not', async () => {
  calls.length = 0; toasts.length = 0;
  page.api = async () => { throw Object.assign(new Error('That card was put away'), { status: 409 }); };
  const c = card();
  wire(c);
  await c.remember.onclick();
  assert.deepEqual(seen(toasts), [['That card was put away', true]]);
  assert.deepEqual(seen(calls), [{ showChat: 'c1' }]);
});
