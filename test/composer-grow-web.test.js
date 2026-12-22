// A message box that grows with its text (fitHeight, app.js) never shows a scrollbar for a fraction of a pixel: the
// text is 36.3px tall, scrollHeight says 36, and a box that high scrolled by 0.3px (an empty box, right after a send).
// The page's own code, cut out of it and run against stand-ins.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const { cut, read } = require('./web-page');

const ctx = vm.createContext({});
vm.runInContext(`${cut('// A message box grows with its text', 'function esc(s)')}; this.fitHeight = fitHeight;`, ctx);

// A box whose content is `content` px tall; the height it was set to is what it then shows. Its text is measured on a
// copy beside it (the copy has the box's sizes), as the page does: only the box's own `style` is what the layout sees.
const box = (content, border = 0) => {
  const sizes = { scrollHeight: content, offsetHeight: content + border, clientHeight: content };
  const copies = [];
  const ta = { style: {}, value: 'text', ...sizes, copies,
    cloneNode() { const c = { style: {}, ...sizes, removed: false, removeAttribute() {}, setAttribute() {}, remove() { c.removed = true; } }; copies.push(c); return c; },
    after() {}, getBoundingClientRect: () => ({ width: 300 }) };
  return ta;
};

// The page around a box: a chat of 2000px above it in a window of 800px, in a browser that pulls the chat's scroll
// position back when the chat gets room (Safari, Firefox): the chat's place is clamped at every height the box takes,
// "auto" being the one row of 36px it takes to be measured on. `heights`: every height the box was set to.
const CHAT = 2000, WINDOW = 800, ROW = 36;
const inPage = (content) => {
  const ta = box(content), heights = [], chat = { top: 0 };
  const farthest = (boxHeight) => CHAT - (WINDOW - boxHeight);
  let now = ROW;
  chat.top = farthest(now);
  const style = new Proxy({}, { set(t, k, v) { t[k] = v; if (k === 'height') { heights.push(v); now = v === 'auto' ? ROW : parseFloat(v); chat.top = Math.min(chat.top, farthest(now)); } return true; } });
  Object.defineProperty(ta, 'style', { value: style });
  return { ta, chat, heights, toEnd: () => farthest(now) - chat.top, goToEnd: () => { chat.top = farthest(now); } };
};

test('web: a box fitted to a text of 36px has a pixel to spare, and no scrollbar', () => {
  const ta = box(36);
  ctx.fitHeight(ta);
  assert.equal(ta.style.height, '37px');
  assert.equal(ta.style.overflowY, 'hidden');
});

test('web: a box counts its border, and stops growing at 200px, scrolling only from there', () => {
  const ta = box(40, 2);
  ctx.fitHeight(ta);
  assert.equal(ta.style.height, '43px');
  const tall = box(500);
  ctx.fitHeight(tall);
  assert.equal(tall.style.height, '200px');
  assert.equal(tall.style.overflowY, 'auto');
  const edge = box(199);
  ctx.fitHeight(edge);
  assert.equal(edge.style.height, '200px');
  assert.equal(edge.style.overflowY, 'hidden', 'it fits in the 200px: nothing to scroll');
});

test('web: the message boxes use it, and their CSS hides the scrollbar until the cap', () => {
  assert.match(read('message-box.js'), /const grow = \(\) => \{\s*const m = fitHeight\(ta, MAX_BOX_TEXT\);[^}]*paint\(\);/);
  assert.match(read('app.js'), /ta\.oninput = \(\) => \{\s*fitHeight\(ta\);/);
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  assert.match(css, /^\.composer textarea \{[^}]*overflow-y: hidden/m);
  assert.match(css, /^\.ask-card textarea \{[^}]*overflow-y: hidden/m);
});

test('web: typing in a box never moves the chat above it: the box is measured on a copy and set once, never to "auto"', () => {
  const p = inPage(500); // ten lines and more: the box is at its cap
  ctx.fitHeight(p.ta);
  assert.equal(p.ta.style.height, '200px');
  p.goToEnd();
  for (let key = 0; key < 3; key++) {
    ctx.fitHeight(p.ta); // a key typed: the same ten lines
    assert.equal(p.toEnd(), 0, `key ${key + 1}: the chat is still at its end`);
  }
  assert.deepEqual(p.heights, ['200px', '200px', '200px', '200px'], 'only ever its own height, one write for each fit');
  assert.ok(p.ta.copies.length === 4 && p.ta.copies.every((c) => c.removed), 'a copy for each measure, taken away again');
});

test('web: a chat read 50px from its end stays there while typing, and the box still shrinks when text is deleted', () => {
  const p = inPage(150);
  ctx.fitHeight(p.ta);
  p.goToEnd();
  p.chat.top -= 50;
  ctx.fitHeight(p.ta);
  assert.equal(p.toEnd(), 50);
  const shorter = inPage(36);
  const m = ctx.fitHeight(shorter.ta);
  assert.equal(shorter.ta.style.height, '37px', 'a box of one row, as before');
  assert.deepEqual({ ...m }, { text: 36, border: 0, row: 36 }, 'it says what it measured, for the box that is tall or not');
});
