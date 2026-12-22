// "/" in a bot's chat on the web page (#237): the message box's list, as the page's own message box draws it
// (public/message-box.js, with public/mentions.js and file-mentions.js as the page loads them). The rules
// themselves are the table's (test/fixtures/mentions.json, test/mentions-web.test.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { loadMessageBox, messageForm, listElement } = require('./message-box-page');
const table = require('./fixtures/mentions.json');

function box(features) {
  const list = listElement();
  const b = messageForm({ ta: { selectionStart: 0, selectionEnd: 0, setSelectionRange(from, to) { b.ta.selectionStart = from; b.ta.selectionEnd = to; } } });
  const ctx = loadMessageBox(vm.createContext({
    document: { createElement: () => list, activeElement: b.ta },
    state: { features },
    botLabel: (bot) => bot.name,
    mentionCtx: (chat) => ({ chat, ...table.worlds.team }),
  }));
  ctx.MessageBox.wire(b.form, 'bot:fleet', async () => {});
  const { ta } = b;
  const type = (text) => { ta.value = text; ta.selectionStart = ta.selectionEnd = text.length; ta.listeners.input.forEach((f) => f()); };
  // Whether the list took the key: the box prevents what the key would do.
  const press = (key) => { let took = false; ta.onkeydown({ key, shiftKey: false, preventDefault() { took = true; }, stopPropagation() {} }); return took; };
  const shown = () => (list.classList.contains('hidden') ? [] : [...list.innerHTML.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]));
  return { ta, type, press, shown };
}

test('web: "/" at the start of a bot\'s chat lists its skills with what each is for, and Enter puts one in', () => {
  const b = box(['skill-commands']);
  b.type('/');
  assert.deepEqual(b.shown(), ['/digest <span class="about">Write a short digest.</span>', '/weekly-report <span class="about">How the weekly report is laid out.</span>',
    '/slides <span class="about">Make a slide deck.</span>'], 'the Claude account\'s skills after the library\'s (#236)');
  b.type('/wee');
  assert.equal(b.shown().length, 1);
  assert.equal(b.press('Enter'), true);
  assert.equal(b.ta.value, '/weekly-report ');
  assert.deepEqual(b.shown(), [], 'the list is closed');
});

test('web: Escape or a space closes the list', () => {
  const b = box(['skill-commands']);
  b.type('/dig');
  assert.equal(b.shown().length, 1);
  b.press('Escape');
  assert.deepEqual(b.shown(), []);
  b.type('/digest ');
  assert.deepEqual(b.shown(), []);
});

test('web: a botdot without skill-commands gets no list', () => {
  const b = box([]);
  b.type('/');
  assert.deepEqual(b.shown(), []);
});
