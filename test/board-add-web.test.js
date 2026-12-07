// Add on the Board (web): a new chat with the Chief, who builds the Board, its message box started for the owner to
// finish and nothing sent. In the head beside the filter while there are tiles; alone, as the one primary button, on
// the empty page. The Android app's twin: BoardWords.START (android/shared, Board.kt), BoardWordsTest.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { cut } = require('./web-page');

function add(built = true) {
  const opened = [];
  const box = { value: '', events: [], focused: false, range: null,
    dispatchEvent(e) { this.events.push(e.type); }, focus() { this.focused = true; }, setSelectionRange(a, b) { this.range = [a, b]; } };
  const ctx = vm.createContext({
    tr: (s) => s, Event: class { constructor(type) { this.type = type; } },
    openChiefChat: (id) => opened.push(id),
    $: (sel) => (built && sel === '#view-chief form.composer' ? { text: box } : null),
  });
  vm.runInContext(`${cut('function addToBoard() {', '// The age of a value')}\nthis.addToBoard = addToBoard;`, ctx);
  ctx.addToBoard();
  return { opened, box };
}

test('web: Add opens a new chat with the Chief, its box started and the cursor at the end, nothing sent', () => {
  const { opened, box } = add();
  assert.deepEqual(opened, [null], 'a new chat');
  assert.equal(box.value, 'Put on my Board: ');
  assert.deepEqual(box.events, ['input'], 'the box grows and is an edit; no submit');
  assert.ok(box.focused);
  assert.deepEqual(box.range, [box.value.length, box.value.length]);
});

test('web: Add with the Chief\'s page not built yet still opens the chat', () => {
  const { opened, box } = add(false);
  assert.deepEqual(opened, [null]);
  assert.equal(box.value, '');
});

test('web: Add is in the head while there are tiles, and the empty page\'s one primary button', () => {
  const draw = cut('function renderDashboard() {', '  wireTileDrags(root);');
  assert.match(draw, /\$\{d\.tiles\.length \? `<button type="button" class="btn board-add" data-board-add>\$\{PLUS\}\$\{tr\('Add'\)\}<\/button>` : ''\}/);
  assert.match(draw, /<button type="button" class="btn primary board-add" data-board-add>\$\{PLUS\}\$\{tr\('Add a tile'\)\}<\/button>/);
  assert.doesNotMatch(draw, /Tell the Chief or any bot/, 'the button says it');
  assert.match(draw, /\$\$\('\[data-board-add\]', root\)\.forEach\(\(el\) => \{ el\.onclick = addToBoard; \}\);/);
});
