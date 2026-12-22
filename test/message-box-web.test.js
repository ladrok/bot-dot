// The web page's message box through its interface (public/message-box.js): what it is told of a chat, and what it
// keeps for each. A send that fails is test/failed-send-web.test.js, unsent text of a bot's and a group's chat
// test/unsent-text-web.test.js, the box's height test/composer-tall-web.test.js, "/" test/skill-commands-web.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { read } = require('./web-page');
const { loadMessageBox, messageForm, uploads } = require('./message-box-page');

const plain = (x) => JSON.parse(JSON.stringify(x));
const unreached = () => Object.assign(new Error("Can't reach botdot."), { unreached: true });

function page(more = {}) {
  const went = [], sent = [], asked = [];
  const ctx = loadMessageBox(vm.createContext({ fetch: uploads({ went }), boxMarks: (text, chat) => { asked.push(chat); return []; }, ...more }));
  const state = { fail: null };
  const send = async (m) => { sent.push(plain(m)); if (state.fail) throw state.fail; };
  const open = (chat, how = send) => { const b = messageForm(); ctx.MessageBox.wire(b.form, chat, how); return b; };
  return { ctx, box: ctx.MessageBox, went, sent, asked, state, open };
}

test('web: the chat alone says where its files go, whose names are matched and which tile a message is about', async () => {
  const tiles = [];
  const BoardEdit = { sync() {}, cardFor: (kind, id) => { tiles.push([kind, id]); return { card: 'work', project: 'p1', label: 'Backups' }; } };
  const p = page({ BoardEdit, state: { features: [], bots: [], chatId: 'c1' } });
  const tile = { card: 'work', project: 'p1', label: 'Backups' };
  for (const [chat, to, names, card] of [['chief', 'chief', 'chief', tile], ['bot:doctor', 'bot:doctor', 'doctor', tile], ['group:g1', 'group:g1', 'group:g1', null]]) {
    const b = p.open(chat);
    await b.attach('a.pdf');
    b.type('Read it');
    assert.equal(p.asked.at(-1), names, chat);
    await b.submit();
    assert.deepEqual(p.went.at(-1), [`/api/uploads?to=${encodeURIComponent(to)}`, 'a.pdf'], chat);
    const { key, ...rest } = p.sent.at(-1);
    assert.match(key, /^[0-9a-f]{32}$/);
    assert.deepEqual(rest, { text: 'Read it', files: [{ name: 'a.pdf', file: 'uploads/a.pdf', size: 10, readable: true }], card }, chat);
  }
  assert.deepEqual(tiles, [['chief', 'c1'], ['bot', 'doctor']]);
  // A shared room takes no files.
  const room = p.open('room:r1');
  assert.equal(room.clip.removed, true);
  room.type('Hello');
  assert.equal(p.asked.at(-1), 'room:r1');
  await room.submit();
  assert.deepEqual(plain(p.sent.at(-1).files), []);
  assert.equal(p.sent.at(-1).card, null);
});

test("web: each of the Chief's chats has its own draft: text, files and quotes, back when its chat is", async () => {
  const p = page();
  const b = p.open('chief');
  p.box.openChat(b.form, 'work');
  b.type('About work');
  await b.attach('client.pdf');
  p.box.quote(b.form, 'Ops', '107 staging');
  p.box.openChat(b.form, 'holidays');
  assert.deepEqual([b.ta.value, b.files(), b.quotes()], ['', [], []]);
  b.type('About holidays');
  p.box.openChat(b.form, null);
  assert.equal(b.ta.value, '', 'a new chat starts empty');
  p.box.openChat(b.form, 'work');
  assert.deepEqual([b.ta.value, b.files(), b.quotes()], ['About work', ['client.pdf'], ['107 staging']]);
  p.box.openChat(b.form, 'work');
  assert.equal(b.ta.value, 'About work', 'the same chat opened again changes nothing');
  p.box.openChat(b.form, 'holidays');
  assert.deepEqual([b.ta.value, b.files(), b.quotes()], ['About holidays', [], []]);
});

test('web: an upload that ends while its chat is away is ready when the chat is back', async () => {
  let end;
  const p = page({ fetch: () => new Promise((resolve) => { end = () => resolve({ ok: true, json: async () => ({ file: 'uploads/a.pdf', size: 10 }) }); }) });
  const b = p.open('chief');
  p.box.openChat(b.form, 'work');
  await b.attach('a.pdf');
  assert.deepEqual(b.chips(), [['a.pdf', 'uploading']]);
  p.box.openChat(b.form, 'holidays');
  end();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(b.chips(), []);
  p.box.openChat(b.form, 'work');
  assert.deepEqual(b.chips(), [['a.pdf', 'ready']]);
});

test('web: a new Chief chat that gets its id while its first message is sent keeps what is typed meanwhile, under that id', async () => {
  const p = page();
  let done;
  const b = p.open('chief', () => new Promise((resolve) => { done = resolve; }));
  b.type('First');
  const sending = b.submit();
  p.box.chatMade(b.form, 'c9');
  b.type('and the next');
  done();
  await sending;
  p.box.openChat(b.form, 'c9'); // the page opens the chat it made: it is where the box stands already
  assert.equal(b.ta.value, 'and the next');
  p.box.openChat(b.form, 'other');
  assert.equal(b.ta.value, '');
  p.box.openChat(b.form, null);
  assert.equal(b.ta.value, '', 'not in the next new chat');
  p.box.openChat(b.form, 'c9');
  assert.equal(b.ta.value, 'and the next');
});

test('web: a first message that fails after another chat was opened waits in the chat made for it', async () => {
  const p = page();
  let fail;
  const b = p.open('chief', () => new Promise((_, reject) => { fail = reject; }));
  b.type('Plan the trip');
  const sending = b.submit();
  p.box.openChat(b.form, 'other');
  fail(Object.assign(unreached(), { chatKey: 'chief:c9' }));
  await sending;
  assert.equal(b.ta.value, '', 'not into the chat that is open');
  p.box.openChat(b.form, 'c9');
  assert.equal(b.ta.value, 'Plan the trip');
});

test('web: a failed send gives back the text, the files and the quotes, and goes as the same message', async () => {
  const p = page();
  p.state.fail = unreached();
  const b = p.open('group:g1');
  b.type('Why?');
  await b.attach('log.txt');
  p.box.quote(b.form, 'Ops', '107 staging');
  await b.submit();
  assert.deepEqual([b.ta.value, b.files(), b.quotes()], ['Why?', ['log.txt'], ['107 staging']]);
  p.state.fail = null;
  await b.submit();
  assert.deepEqual(p.sent[1], p.sent[0]);
  assert.deepEqual([b.ta.value, b.files(), b.quotes(), b.line()], ['', [], [], null]);
});

test('web: a message taken back goes into the box given, else waits for its own chat', () => {
  const p = page();
  const b = p.open('bot:doctor');
  b.type('typed since');
  p.box.takeBack(b.form, 'bot:doctor', { text: 'The backup', attachments: [{ name: 'a.log', file: 'uploads/a.log', size: 3 }] });
  assert.deepEqual([b.ta.value, b.chips(), b.line()], ['The backup\ntyped since', [['a.log', 'ready']], null]);
  p.box.takeBack(null, 'bot:coder', { text: 'Ship it', attachments: [] });
  p.box.takeBack(null, 'bot:coder', null); // an answer with nothing in it
  assert.equal(p.open('bot:other').ta.value, '');
  assert.equal(p.open('bot:coder').ta.value, 'Ship it');
});

test("web: a message taken back while its chat is away leaves that chat's own \"Not sent\" line standing", async () => {
  const p = page();
  const b = p.open('bot:doctor');
  p.state.fail = unreached();
  b.type('Hello');
  await b.submit();
  const line = b.line();
  assert.match(line, /^Not sent/);
  p.box.leave(b.form);
  p.box.takeBack(null, 'bot:doctor', { text: 'The backup', attachments: [] });
  const again = p.open('bot:doctor');
  assert.deepEqual([again.ta.value, again.line()], ['The backup\nHello', line]);
});

test('web: an unfinished first answer is back after a reload of the tab, for the same question only', async () => {
  const kept = {};
  const tab = (question) => {
    const listeners = {};
    const p = page({ sessionStorage: { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; }, removeItem: (k) => { delete kept[k]; } },
      addEventListener: (type, fn) => { listeners[type] = fn; }, state: { features: [], bots: [], questionChat: { id: question } } });
    return { ...p, b: p.open('chief'), reload: () => listeners.pagehide() };
  };
  const first = tab('q1');
  first.box.openChat(first.b.form, 'q1', 'answer-1');
  first.b.type('I run a bakery');
  await first.b.attach('menu.pdf');
  first.reload();
  const again = tab('q1');
  again.box.openChat(again.b.form, 'q1', 'answer-1');
  assert.deepEqual([again.b.ta.value, again.b.files()], ['I run a bakery', ['menu.pdf']]);
  // It waits in another chat's place too, and another account's question does not get it.
  again.box.openChat(again.b.form, 'c2');
  again.reload();
  const other = tab('q2');
  other.box.openChat(other.b.form, 'q2', 'answer-2');
  assert.equal(other.b.ta.value, '');
});

test('web: a form with no box, or none, is left alone', () => {
  const { box, open } = page();
  for (const form of [null, undefined, messageForm().form]) {
    box.leave(form);
    box.openChat(form, 'c1');
    box.chatMade(form, 'c1');
    box.quote(form, 'Ops', 'x');
    assert.equal(box.sending(form), false);
  }
  assert.equal(open('chief').ta.value, '');
});

test('web: the page loads the box before the chats, and nothing keeps anything of it on a form', () => {
  const html = read('index.html');
  const at = (f) => html.indexOf(`<script src="/${f}"></script>`);
  assert.ok(at('message-box.js') > at('app.js') && at('message-box.js') < at('chief.js'));
  const dir = path.join(__dirname, '..', 'public');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    assert.doesNotMatch(read(f), /\._(files|draft|restore|switchChat|createdChat|quote|takeBack)\b/, f);
  }
  for (const [f, chat] of [['chief.js', "'chief'"], ['bot-chat.js', '`bot:${bot.id}`'], ['groups.js', 'key'], ['rooms.js', 'key']]) {
    assert.match(read(f), new RegExp(`MessageBox\\.wire\\([^\\n]*, ${chat.replace(/[$.{}]/g, '\\$&')}, \\(`), f);
  }
});
