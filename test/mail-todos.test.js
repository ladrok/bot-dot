// A to-do or a reminder from a mail as a prepared action (ADR 317, #1943), the pieces without a server: which mails a look's
// reads hand it, the block it ends its message with, the card made only from what it was handed, and what the tap does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mt = require('../lib/mail-todos');
const prepared = require('../lib/prepared-actions');

const NOW = Date.parse('2026-12-07T08:00:00Z');
const gmail = (over = {}) => ({ messageId: 'm100', threadId: 't100', sender: 'Anna Kowalska <anna@example.com>', subject: 'Contract for Friday', ...over });
const outlook = (over = {}) => ({ id: 'AAMkMAIL1', subject: 'Budget form', from: { emailAddress: { name: 'Bea Nowak', address: 'bea@example.com' } }, receivedDateTime: '2026-12-06T10:00:00Z', webLink: 'https://outlook.office365.com/owa/?ItemID=AAMkMAIL1', ...over });

test('a Gmail answer is read as a list under messages, at the top or inside data, or as one message', () => {
  const want = [{ app: 'gmail', id: 'm100', from: 'Anna Kowalska', subject: 'Contract for Friday', url: 'https://mail.google.com/mail/u/0/#all/m100' }];
  assert.deepEqual(mt.mailsOf('gmail', { messages: [gmail()] }), want);
  assert.deepEqual(mt.mailsOf('gmail', { data: { messages: [gmail()] } }), want);
  assert.deepEqual(mt.mailsOf('gmail', { response_data: { messages: [gmail()] } }), want);
  assert.deepEqual(mt.mailsOf('gmail', gmail()), want, 'one message');
  assert.deepEqual(mt.mailsOf('gmail', { messages: [gmail({ messageId: 'not an id!' })] }), []);
  assert.deepEqual(mt.mailsOf('gmail', { messages: 'none' }), []);
  assert.deepEqual(mt.mailsOf('gmail', null), []);
});

test('an Outlook message is a mail with its own web address; an event is none, and a link that is not Microsoft\'s is dropped', () => {
  assert.deepEqual(mt.mailsOf('outlook', { value: [outlook()] }), [{ app: 'outlook', id: 'AAMkMAIL1', from: 'Bea Nowak', subject: 'Budget form', url: 'https://outlook.office365.com/owa/?ItemID=AAMkMAIL1' }]);
  assert.deepEqual(mt.mailsOf('outlook', { value: [{ id: 'evt1', subject: 'Workshop', start: { dateTime: '2026-12-08T10:00:00', timeZone: 'UTC' }, organizer: { emailAddress: { name: 'Bea' } } }] }), []);
  for (const bad of ['http://outlook.office365.com/x', 'https://evil.example.com/outlook.office365.com', 'https://user:pw@outlook.office365.com/x', 'javascript:alert(1)', 'nonsense', undefined]) {
    assert.equal(mt.mailsOf('outlook', { value: [outlook({ webLink: bad })] })[0].url, null, String(bad));
  }
  assert.deepEqual(mt.mailsOf('slack', { messages: [gmail()] }), [], 'only the two mail apps');
});

test('what a mail says is cut to one line without the characters that hide or reorder it', () => {
  const [m] = mt.mailsOf('gmail', { messages: [gmail({ subject: `Pay‮ the\n\tbill ${'x'.repeat(400)}`, sender: '"Eve​ Mallory" <e@example.com>' })] });
  assert.equal(m.from, 'Eve Mallory');
  assert.match(m.subject, /^Pay the bill x+…$/);
  assert.ok(m.subject.length <= 150);
});

test('what a session was handed is noted by its token, and taken once', () => {
  mt.note('tok1', 'gmail', { messages: [gmail()] });
  mt.note('tok1', 'outlook', { value: [outlook()] });
  mt.note('tok2', 'gmail', { messages: [gmail({ messageId: 'other' })] });
  mt.note('tok3', 'googlecalendar', { messages: [gmail()] });
  assert.deepEqual(mt.take('tok1').map((m) => m.id), ['m100', 'AAMkMAIL1']);
  assert.deepEqual(mt.take('tok1'), [], 'forgotten once taken');
  assert.deepEqual(mt.take('tok2').map((m) => m.id), ['other']);
  assert.deepEqual(mt.take('tok3'), [], 'a calendar app hands no mail');
  assert.deepEqual(mt.take('nobody'), []);
});

test('the block is taken out of the text, every one of them, and the last one that holds words and a mail is the offer', () => {
  const block = (t) => `[[todo]]\n${t}\n[[/todo]]`;
  const r = mt.split(`Anna wants it.\n\n${block('Text: First\nMail: m1')}\n\n${block('Text: Send the contract\nDay: 2026-12-11\nProject: Fernhill\nMail: m100')}`);
  assert.equal(r.text, 'Anna wants it.');
  assert.deepEqual(r.todo, { text: 'Send the contract', day: '2026-12-11', project: 'Fernhill', app: null, mail: 'm100' });
  assert.deepEqual(mt.split(`Hi.\n${block('Text: Only words')}`), { text: 'Hi.', todo: null }, 'no mail: no offer, and the block is gone');
  assert.equal(mt.split(`Hi.\n${block('Text: x\nMail: m1\nDay: Friday')}`).todo, null, 'a day in words is not a day');
  assert.deepEqual(mt.split('Nothing here.'), { text: 'Nothing here.', todo: null });
  assert.deepEqual(mt.split(7), { text: 7, todo: null });
});

const running = (name) => (name.toLowerCase() === 'fernhill' ? { id: 'p1', name: 'Fernhill' } : null);
const handed = mt.mailsOf('gmail', { messages: [gmail()] });

test('the card of a to-do: its words, its day, its project, the mail and its address, all as the app returned them', () => {
  const made = mt.resolve({ text: 'Send the signed contract', day: '2026-12-11', project: 'fernhill', mail: 'm100' }, handed, running, NOW, { zone: 'UTC' });
  assert.equal(made.via, 'todo');
  assert.deepEqual(made.contents, { text: 'Send the signed contract', day: '2026-12-11', project: { id: 'p1', name: 'Fernhill' }, mail: handed[0] });
  assert.deepEqual(made.lines, ['Send the signed contract', 'Due Fri, Dec 11', 'To-do in Fernhill', 'From Anna Kowalska: Contract for Friday', 'https://mail.google.com/mail/u/0/#all/m100']);
});

test('the card of a reminder has no project and needs a day; a to-do with none has no day line', () => {
  const rem = mt.resolve({ text: 'Fill in the form', day: '2026-12-09', project: null, mail: 'm100' }, handed, running, NOW);
  assert.equal(rem.via, 'reminder');
  assert.deepEqual(rem.lines.slice(0, 3), ['Fill in the form', 'Remind me on Wed, Dec 9', 'A reminder in this chat']);
  assert.equal(mt.resolve({ text: 'Fill in the form', day: null, project: null, mail: 'm100' }, handed, running, NOW).refused, 'a reminder needs a day');
  assert.equal(mt.resolve({ text: 'Do it', day: null, project: 'Fernhill', mail: 'm100' }, handed, running, NOW).lines.length, 4);
});

test('no card: a mail the look was not handed (or two apps handed), a project that is not running, a day that is over or no day', () => {
  const ok = { text: 'Do it', day: '2026-12-09', project: 'Fernhill', mail: 'm100' };
  assert.match(mt.resolve({ ...ok, mail: 'm999' }, handed, running, NOW).refused, /not handed/);
  assert.match(mt.resolve(ok, [], running, NOW).refused, /not handed/);
  assert.match(mt.resolve(ok, [...handed, { ...handed[0], app: 'outlook' }], running, NOW).refused, /two apps/);
  assert.match(mt.resolve({ ...ok, project: 'Somebody Else' }, handed, running, NOW).refused, /running projects/);
  assert.match(mt.resolve({ ...ok, day: '2026-12-06' }, handed, running, NOW, { zone: 'UTC' }).refused, /over/);
  assert.match(mt.resolve({ ...ok, day: '2026-02-30' }, handed, running, NOW).refused, /not a day/);
  assert.ok(mt.resolve({ ...ok, day: '2026-12-07' }, handed, running, NOW, { zone: 'UTC' }).contents, 'today is not over');
  assert.equal(mt.resolve(null, handed, running, NOW).refused, 'no words or no mail');
});

test('a day is the owner\'s: today in their time zone, and a reminder goes off at nine there, or soon when nine has passed', () => {
  assert.equal(mt.dayOf(Date.parse('2026-12-07T23:30:00Z'), 'Asia/Tokyo'), '2026-12-08');
  assert.equal(mt.dayOf(Date.parse('2026-12-07T23:30:00Z'), 'America/New_York'), '2026-12-07');
  assert.equal(mt.reminderAt('2026-12-11', NOW, 'UTC'), '2026-12-11T09:00:00.000Z');
  assert.equal(mt.reminderAt('2026-12-11', NOW, 'Europe/Warsaw'), '2026-12-11T08:00:00.000Z');
  assert.equal(mt.reminderAt('2026-12-07', Date.parse('2026-12-07T15:00:00Z'), 'UTC'), '2026-12-07T15:05:00.000Z', 'today, after nine: five minutes on');
  assert.equal(mt.reminderAt('2026-12-06', NOW, 'UTC'), null, 'over');
  assert.equal(mt.reminderAt('soon', NOW, 'UTC'), null);
  assert.equal(mt.reminderAt('2026-02-30', NOW, 'UTC'), null);
});

test('the tap: a to-do goes to its running project, a reminder to the chat, and a failure adds nothing and says why', async () => {
  const calls = [];
  const todos = { running: (id) => id === 'p1', add: (id, f) => calls.push(['add', id, f]), remind: (f) => calls.push(['remind', f]) };
  const todo = { text: 'Send it', day: '2026-12-11', project: { id: 'p1', name: 'Fernhill' }, mail: handed[0] };
  await prepared.perform('todo', todo, { todos, language: 'en', chatId: 'c1', now: () => NOW, zone: 'UTC' });
  await prepared.perform('todo', { ...todo, project: null }, { todos, language: 'en', chatId: 'c1', now: () => NOW, zone: 'UTC' });
  assert.deepEqual(calls, [['add', 'p1', { text: 'Send it', due: '2026-12-11' }], ['remind', { text: 'Send it', at: '2026-12-11T09:00:00.000Z', chatId: 'c1' }]]);
  await assert.rejects(prepared.perform('todo', { ...todo, project: { id: 'p2', name: 'Gone' } }, { todos, language: 'en', now: () => NOW }), { words: 'That project is not running any more, so nothing was added.' });
  await assert.rejects(prepared.perform('todo', { ...todo, project: null, day: '2026-12-01' }, { todos, language: 'en', now: () => NOW, zone: 'UTC' }), { words: 'That day has passed, so nothing was added.' });
  await assert.rejects(prepared.perform('todo', todo, { todos: { running: () => true, add: () => { throw new Error('disk full'); } }, language: 'en', now: () => NOW }), (e) => e.words === "botdot couldn't add it." && e.detail === 'disk full' && !e.unknown);
  assert.equal(calls.length, 2, 'a failure adds nothing');
});

test('the card as data in each state, in the kind\'s words; Not now folds it', () => {
  const card = (state, via = 'todo') => prepared.KINDS.todo.card({ state, via }, 'en');
  assert.deepEqual(card('ready'), { title: 'To-do', status: 'Not added', buttons: [{ answer: 'add', label: 'Add', primary: true }, { answer: 'no', label: 'Not now' }] });
  assert.deepEqual(card('sent'), { title: 'To-do', status: 'Added', buttons: [] });
  assert.deepEqual(card('sent', 'reminder'), { title: 'Reminder', status: 'Reminder set', buttons: [] });
  assert.equal(card('sending').status, 'Adding…');
  assert.deepEqual([card('unknown').status, card('unknown').buttons], ['Maybe added', []]);
  assert.deepEqual(card('failed').buttons.map((b) => b.answer), ['add', 'no']);
  assert.deepEqual(card('declined'), { title: 'To-do', status: 'Not added', folded: true, buttons: [] });
  assert.equal(prepared.badAnswer('todo', 'en'), 'Answer "add" or "no".');
  assert.deepEqual(prepared.KINDS.todo.answers, ['add', 'no']);
});

test('the card is spoken in the account\'s language', () => {
  const made = mt.resolve({ text: 'Wyślij umowę', day: '2026-12-11', project: 'Fernhill', mail: 'm100' }, handed, running, NOW, { language: 'pl', zone: 'UTC' });
  assert.match(made.lines[1], /^Na /);
  assert.equal(made.lines[2], 'Do zrobienia w projekcie Fernhill');
  assert.equal(prepared.KINDS.todo.card({ state: 'ready', via: 'todo' }, 'pl').title, 'Do zrobienia');
});
