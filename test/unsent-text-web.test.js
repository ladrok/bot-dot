// Unsent text per chat on the web page (#1068): what the owner typed in a bot's or a group's chat and did not send
// waits for that chat when the view is built again for another one, and is put back once its box is built again,
// behind a failed message given back. The page's own message box (public/message-box.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { cut, read } = require('./web-page');
const { loadMessageBox, messageForm, uploads } = require('./message-box-page');

function page() {
  const ctx = loadMessageBox(vm.createContext({ fetch: uploads() }));
  // The view built for a chat: its box, wired.
  const open = (chat, send = async () => {}) => { const b = messageForm(); ctx.MessageBox.wire(b.form, chat, send); return b; };
  return { ...ctx.MessageBox, open };
}

test('web: text typed in one chat waits for it while another is drawn, and comes back once when it is drawn again', () => {
  const p = page();
  const a = p.open('bot:writer');
  a.type('Check the invoices from');
  p.leave(a.form);
  assert.equal(p.open('bot:coder').ta.value, '', 'not into another chat');
  assert.equal(p.open('bot:writer').ta.value, 'Check the invoices from');
  assert.equal(p.open('bot:writer').ta.value, '', 'put back once');
  // An empty box keeps nothing; a group is kept by its own chat.
  const spaces = p.open('bot:coder');
  spaces.type('  ');
  p.leave(spaces.form);
  assert.equal(p.open('bot:coder').ta.value, '');
  const group = p.open('group:g1');
  group.type('Plan for Monday');
  p.leave(group.form);
  assert.equal(p.open('bot:g1').ta.value, '');
  assert.equal(p.open('group:g1').ta.value, 'Plan for Monday');
});

test('web: the files, the quotes and the line of a failed send wait with the text', async () => {
  const p = page();
  const keys = [];
  const send = async ({ key }) => { keys.push(key); throw Object.assign(new Error('This bot is paused.'), { refused: true }); };
  const a = p.open('bot:writer', send);
  a.type('Read it');
  await a.attach('plan.pdf');
  p.quote(a.form, 'Ops', '107 staging');
  await a.submit();
  p.leave(a.form);
  const back = p.open('bot:writer', send);
  assert.equal(back.ta.value, 'Read it');
  assert.deepEqual(back.chips(), [['plan.pdf', 'ready']]);
  assert.deepEqual(back.quotes(), ['107 staging']);
  assert.equal(back.line(), 'Not sent: This bot is paused. Your message is still here.');
  await back.submit();
  assert.equal(keys[1], keys[0], 'sent again as it is, it is the same message');
});

test('web: a failed message given back stands in front of the text that waited', async () => {
  const p = page();
  let fail;
  const a = p.open('group:g1', () => new Promise((_, reject) => { fail = reject; }));
  a.type('Send the report');
  const sending = a.submit();
  a.type('and the second thing');
  p.leave(a.form); // another group is opened while the first is on its way
  a.form.isConnected = false;
  fail(new Error('No.'));
  await sending;
  const back = p.open('group:g1');
  assert.equal(back.ta.value, 'Send the report\nand the second thing');
  assert.equal(back.line(), 'Not sent: No. Your message is still here.', 'and says why it is there');
});

test("web: a bot's and a group's chat keep the typed text before their view is built again for another chat", () => {
  const groups = read('groups.js'); // loaded after boot.js, so not in the page's joined code
  for (const [code, was] of [[cut('function renderBotChat(root', '// Re-render the thread only when something changed'), 'root.dataset.bot'],
    [groups.slice(groups.indexOf('function renderGroupChat()'), groups.indexOf("const pic = $('#group-pic');")), 'root.dataset.group']]) {
    const leaves = code.indexOf(`if (${was}) MessageBox.leave($('form.composer', root));`); // to any other chat, not only into the dock
    assert.ok(leaves >= 0 && leaves < code.indexOf('root.innerHTML ='), was);
  }
});
