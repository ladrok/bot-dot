// A chat that draws its rows again keeps the owner's place (#1822): the real redrawChat of public/replies.js, cut out
// of the source and run against a stand-in thread that resets its scroll position when its rows are drawn, as WebKit
// does (Chrome does not). Read further up the chat stays where it was; at its end it ends at its end. And the three
// chats that draw their rows (a bot's, a group's, a room's) draw them inside it, with no bare innerHTML outside.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read } = require('./web-page');

const src = read('replies.js');
const from = src.indexOf('function redrawChat(');
const to = src.indexOf('\n}\n', from);
assert.ok(from > 0 && to > from, 'replies.js has redrawChat');
const ctx = vm.createContext({});
vm.runInContext(`${src.slice(from, to + 3)}\nthis.redrawChat = redrawChat;`, ctx);

// A thread as WebKit has it: drawing its rows puts the scroll back to the top. Like the Chief's tests' thread it does not clamp a scroll: a chat
// sent to its end has scrollTop = scrollHeight (a browser holds it at the last view).
function thread({ content = 3000, view = 600, top = 400 } = {}) {
  const t = {
    content, clientHeight: view, top,
    get scrollHeight() { return t.content; },
    get scrollTop() { return t.top; },
    set scrollTop(v) { t.top = v; },
    redraws: 0,
    draw(grown = 0) { t.content += grown; t.top = 0; t.redraws++; },
  };
  return t;
}

test('web: a chat drawn again while read back up stays where it was read (#1822)', () => {
  const t = thread({ top: 400 });
  ctx.redrawChat(t, false, () => t.draw(300));
  assert.equal(t.redraws, 1, 'its rows were drawn');
  assert.equal(t.scrollTop, 400, 'the place was put back after WebKit reset it');
});

test('web: a chat drawn again at its end ends at its end, taller by what the reply added (#1822)', () => {
  const t = thread({ top: 2400 }); // 3000 - 600
  ctx.redrawChat(t, true, () => t.draw(500));
  assert.equal(t.scrollHeight, 3500);
  assert.equal(t.scrollTop, t.scrollHeight, 'it is sent to the end of the grown chat');
});

test('web: the place is read before the rows are drawn, not after', () => {
  const t = thread({ top: 1234 });
  let seen;
  ctx.redrawChat(t, false, () => { seen = t.scrollTop; t.draw(); });
  assert.equal(seen, 1234, 'the rows are swapped in while the place is still the owner\'s');
  assert.equal(t.scrollTop, 1234);
});

test('web: a chat reads as at its end by 120 px, and is drawn at its end when drawn the first time', () => {
  // redrawChat is told whether the chat was at its end; the three chats judge it the same way (see below).
  const atEnd = (t) => t.scrollHeight - t.scrollTop - t.clientHeight < 120;
  assert.equal(atEnd(thread({ top: 2400 })), true, 'exactly at the end');
  assert.equal(atEnd(thread({ top: 2281 })), true, '119 px above the end: still at it');
  assert.equal(atEnd(thread({ top: 2280 })), false, '120 px above the end: reading back up');
  const near = thread({ top: 2300 });
  ctx.redrawChat(near, atEnd(near), () => near.draw());
  assert.equal(near.scrollTop, near.scrollHeight, 'a chat 100 px from its end follows a new reply');
  const far = thread({ top: 2000 });
  ctx.redrawChat(far, atEnd(far), () => far.draw());
  assert.equal(far.scrollTop, 2000, 'one 400 px from its end stays');
});

// The chats draw their rows inside redrawChat: the swap of the rows is in its callback, and nowhere outside it.
function drawn(file, fn) {
  const text = read(file);
  const a = text.indexOf(`function ${fn}(`);
  assert.ok(a >= 0, `${file} has ${fn}`);
  const rest = text.slice(a);
  const b = rest.search(/\n(?:async )?function /);
  const body = b > 0 ? rest.slice(0, b) : rest;
  const r = body.indexOf('redrawChat(');
  assert.ok(r >= 0, `${fn} draws its rows inside redrawChat`);
  // The callback's end: its closing paren at the call's own indentation (or the same line).
  const call = body.slice(r);
  const end = /^redrawChat\([^\n]*\{[^\n]*\}\);\n/.test(call) ? call.indexOf('\n') : call.search(/\n\s*\}\);\n/);
  assert.ok(end > 0, `${fn}'s redrawChat call ends`);
  return { inside: call.slice(0, end), outside: body.slice(0, r) + call.slice(end) };
}

for (const [file, fn, rows] of [
  ['bot-chat.js', 'renderBotChat', 'thread.innerHTML'],
  ['groups.js', 'renderGroupChat', 'items.innerHTML'],
  ['rooms.js', 'renderRoomChat', 'items.innerHTML'],
]) {
  test(`web: ${fn} swaps its rows inside redrawChat, with no bare innerHTML of them outside (#1822)`, () => {
    const parts = drawn(file, fn);
    assert.ok(parts.inside.includes(`${rows} =`), `${rows} is set inside redrawChat`);
    assert.ok(!new RegExp(`${rows.replace('.', '\\.')}\\s*=`).test(parts.outside), `${rows} is set nowhere outside redrawChat`);
    assert.match(parts.outside, /scrollHeight - \w+\.scrollTop - \w+\.clientHeight < 120/, 'the end is judged by 120 px');
  });
}
