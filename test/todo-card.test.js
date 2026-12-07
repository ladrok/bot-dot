// A look can prepare a to-do or a reminder from a mail as a card (ADR 317, #1943): the look reads the owner's mail in its
// read-only session, and its message may end with a block naming a thing the mail asks of the owner. The server makes the card
// from the mail that read returned (sender, subject, web address) and refuses any other; the owner's tap on Add adds the
// to-do to a running project of theirs, or sets a reminder for the day in the chat, and nothing more, with no Chief turn, no
// second card and no connected app written to. Through the real server, the look's tools for connected apps, the stand-in
// for Claude and the stand-in connected app.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, fakeConnectedApp, waitFor, writeData } = require('./helpers');
const { rpcClient } = require('./memory-helpers');
const mailTodos = require('../lib/mail-todos');

const answers = {};
let app, srv;
before(async () => {
  app = await fakeConnectedApp({ connected: ['gmail', 'outlook'], answers });
  srv = await startServer({ env: { ...app.env, BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await app.connect(srv);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
  await srv.api('/settings', { method: 'PUT', body: { unaskedPerDay: 10 } });
  writeData(path.join(srv.data, 'company.json'), { id: 'p1', name: 'Fernhill', start: 'fernhill.app', phase: 'running', startedAt: new Date().toISOString() });
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); app.close(); });

const isLook = (x) => x.args.includes('🧭 Chief of Staff · look');
const isChief = (x) => x.args.includes('🧭 Chief of Staff');
const chiefTurns = () => srv.runs().filter(isChief).length;
const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const quiet = (id) => waitFor(async () => { const c = await chatOf(id); return !c.busy && !c.queued.length && !c.messages.at(-1)?.pending ? c : null; }, { what: 'the Chief to finish' });
const tap = (chatId, index, answer) => srv.api(`/chief/chats/${chatId}/messages/${index}/prepared`, { method: 'POST', body: { answer } });
const cards = async () => (await srv.api('/asks')).data.filter((a) => a.kind === 'connector-action');
const todos = async () => (await srv.api('/company?project=p1')).data.company.todos;
const reminders = async () => (await srv.api('/chief/reminders')).data;
const WRITES = (e) => /SEND|CREATE|PATCH|UPDATE|DELETE|ACCEPT|DECLINE|REPLY|FORWARD/.test(e.action); // what the app was written to with, among the reads botdot makes on its own
const freshDay = () => { const f = path.join(srv.data, 'looks.json'); const s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; fs.writeFileSync(f, JSON.stringify({ ...s, posted: 0, bots: 0, overDay: undefined })); };

const zone = async () => (await srv.api('/settings/quiet-hours')).data.timeZone;
const ahead = async (days) => mailTodos.dayOf(Date.now() + days * 86400e3, await zone());
const gmail = (over = {}) => ({ messageId: 'm100', threadId: 't100', sender: 'Anna Kowalska <anna@example.com>', subject: 'Contract for Friday', ...over });
const outlookMail = (over = {}) => ({ id: 'AAMkMAIL1', subject: 'Budget form', from: { emailAddress: { name: 'Bea Nowak', address: 'bea@example.com' } }, receivedDateTime: new Date().toISOString(), webLink: 'https://outlook.office365.com/owa/?ItemID=AAMkMAIL1&exvsurl=1&viewmodel=ReadMessageItem', ...over });
const block = (fields) => `[[todo]]\n${Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join('\n')}\n[[/todo]]`;

// A plain look that reads mail (`read`: the app, its action, the arguments and what it answers with) and ends its message with
// `reply`. Returns the chat, the message's place and the message.
async function look(t, reply, read = { app: 'gmail', action: 'GMAIL_FETCH_EMAILS', args: { query: 'is:unread' }, answer: { messages: [gmail()] } }) {
  freshDay();
  srv.hold();
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const rec = await srv.nextRun(isLook, 'the look');
  if (read) {
    answers[read.action] = read.answer;
    const tools = rpcClient(t, 'connectors-mcp.js', rec.connectors.env);
    const r = await tools.call('connector_run', { app: read.app, action: read.action, arguments: read.args });
    assert.ok(!r.isError, JSON.stringify(r));
  }
  srv.reply(reply);
  srv.unhold();
  srv.release(rec);
  const r = (await looking).data;
  assert.deepEqual([r.looked, r.posted], [true, true], JSON.stringify(r));
  const chat = await chatOf(r.chatId);
  return { chatId: r.chatId, index: chat.messages.length - 1, message: chat.messages.at(-1) };
}

test('the look is told it may prepare a to-do or a reminder from a mail it read', async () => {
  srv.hold();
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const rec = await srv.nextRun(isLook, 'the look');
  assert.match(rec.system, /A thing a mail you read in this look asks of the owner/);
  assert.match(rec.system, /\[\[todo\]\]\nText: the thing to do, in a few words, in that language\nDay: 2026-12-11\nProject: a name from "The owner's projects"\nApp: Todoist\nMail: the email's id, exactly as the app returned it\n\[\[\/todo\]\]/);
  srv.reply('NOTHING');
  srv.unhold();
  srv.release(rec);
  await looking;
});

test('a block for a mail the look read, with a project, becomes a card: the words, the day, the project, the mail and its address; Add and Not now', async (t) => {
  const day = await ahead(3);
  const { message } = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send the signed contract to Anna', Day: day, Project: 'fernhill', Mail: 'm100' })}`);
  assert.equal(message.text, 'Anna wants the contract.', 'the block is not in the text');
  const p = message.prepared;
  assert.deepEqual([p.kind, p.state, p.via], ['todo', 'ready', 'todo']);
  assert.equal(p.lines[0], 'Send the signed contract to Anna');
  assert.match(p.lines[1], /^Due \w{3}, \w{3} \d+$/);
  assert.deepEqual(p.lines.slice(2), ['To-do in Fernhill', 'From Anna Kowalska: Contract for Friday', 'https://mail.google.com/mail/u/0/#all/m100']);
  assert.deepEqual(p.card, { title: 'To-do', status: 'Not added', buttons: [{ answer: 'add', label: 'Add', primary: true }, { answer: 'no', label: 'Not now' }] });
  assert.equal(p.contents, undefined, 'the contents stay with the server');
  assert.equal(message.choices, undefined, 'the card has its own buttons');
});

test('Add with a project puts the to-do in that project with its day, added by the Chief, with no Chief turn, no second card and nothing written to an app', async (t) => {
  const day = await ahead(4);
  const { chatId, index } = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send the signed contract to Anna', Day: day, Project: 'Fernhill', Mail: 'm100' })}`);
  const before = { turns: chiefTurns(), todos: (await todos()).length };
  const r = await tap(chatId, index, 'add');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.state, 'sent');
  const list = await todos();
  assert.equal(list.length, before.todos + 1);
  const made = list.at(-1);
  assert.deepEqual([made.text, made.due, made.by, made.done], ['Send the signed contract to Anna', day, 'chief', false]);
  assert.equal(made.bot, undefined, 'it starts nothing: it is the owner\'s to do');
  assert.equal(chiefTurns(), before.turns, 'no model ran between the tap and the to-do');
  assert.deepEqual(await cards(), [], 'no second card');
  assert.deepEqual(app.executed.filter(WRITES), [], 'no connected app was written to');
  const m = (await chatOf(chatId)).messages[index];
  assert.equal(m.prepared.state, 'sent');
  assert.deepEqual(m.prepared.card, { title: 'To-do', status: 'Added', buttons: [] });
  assert.deepEqual(r.data.message.prepared, m.prepared);
});

test('Add without a project sets a reminder for that day in the chat the card is in', async (t) => {
  const day = await ahead(5);
  const { chatId, index, message } = await look(t, `Bea needs the form.\n\n${block({ Text: 'Fill in the budget form', Day: day, Mail: 'AAMkMAIL1' })}`, { app: 'outlook', action: 'OUTLOOK_LIST_MESSAGES', args: { top: 10 }, answer: { value: [outlookMail()] } });
  assert.equal(message.prepared.via, 'reminder');
  assert.deepEqual(message.prepared.lines.slice(2), ['A reminder in this chat', 'From Bea Nowak: Budget form', 'https://outlook.office365.com/owa/?ItemID=AAMkMAIL1&exvsurl=1&viewmodel=ReadMessageItem']);
  assert.equal(message.prepared.card.title, 'Reminder');
  assert.match(message.prepared.lines[1], /^Remind me on \w{3}, \w{3} \d+$/);
  const before = (await reminders()).length;
  const r = await tap(chatId, index, 'add');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.state, 'sent');
  assert.equal(r.data.message.prepared.card.status, 'Reminder set');
  const list = await reminders();
  assert.equal(list.length, before + 1);
  const set = list.find((x) => x.text === 'Fill in the budget form');
  assert.equal(set.chatId, chatId);
  assert.equal(set.at, mailTodos.reminderAt(day, Date.now(), await zone()), 'nine in the morning of that day');
  assert.deepEqual(app.executed.filter(WRITES), [], 'nothing was written to Outlook');
});

test('a second tap, one in another app and two at the same moment add nothing more', async (t) => {
  const day = await ahead(4);
  const { chatId, index } = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send the second contract', Day: day, Project: 'Fernhill', Mail: 'm100' })}`);
  const n = (await todos()).length;
  const both = await Promise.all([tap(chatId, index, 'add'), tap(chatId, index, 'add')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const again = await tap(chatId, index, 'add');
  assert.equal(again.status, 409);
  assert.equal(again.data.error, 'It was added already.');
  assert.equal((await tap(chatId, index, 'no')).status, 409);
  assert.equal((await todos()).length, n + 1);
});

test('a project that is not one of the owner\'s running ones is refused: the message is its text alone', async (t) => {
  const day = await ahead(4);
  const n = (await todos()).length;
  const other = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send it', Day: day, Project: 'Somebody Else', Mail: 'm100' })}`);
  assert.equal(other.message.text, 'Anna wants the contract.');
  assert.equal(other.message.prepared, undefined);
  assert.equal((await todos()).length, n, 'nothing was added');
  writeData(path.join(srv.data, 'company.json'), { id: 'p1', name: 'Fernhill', start: 'fernhill.app', phase: 'running', archived: true, startedAt: new Date().toISOString() });
  const archived = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send it', Day: day, Project: 'Fernhill', Mail: 'm100' })}`);
  assert.equal(archived.message.prepared, undefined, 'an archived project is not running');
  writeData(path.join(srv.data, 'company.json'), { id: 'p1', name: 'Fernhill', start: 'fernhill.app', phase: 'setup' });
  const setup = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send it', Day: day, Project: 'Fernhill', Mail: 'm100' })}`);
  assert.equal(setup.message.prepared, undefined, 'a project not started is not running');
  writeData(path.join(srv.data, 'company.json'), { id: 'p1', name: 'Fernhill', start: 'fernhill.app', phase: 'running', startedAt: new Date().toISOString(), todos: [] });
});

test('a project that stopped running before the tap is not added to: the card fails with why and nothing is added', async (t) => {
  const { chatId, index } = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send the late contract', Project: 'Fernhill', Mail: 'm100' })}`);
  writeData(path.join(srv.data, 'company.json'), { id: 'p1', name: 'Fernhill', start: 'fernhill.app', phase: 'running', archived: true, startedAt: new Date().toISOString() });
  const r = await tap(chatId, index, 'add');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.state, 'failed');
  assert.equal(r.data.message.prepared.error, 'That project is not running any more, so nothing was added.');
  assert.deepEqual(r.data.message.prepared.card.buttons.map((b) => b.answer), ['add', 'no'], 'it can be tapped again');
  writeData(path.join(srv.data, 'company.json'), { id: 'p1', name: 'Fernhill', start: 'fernhill.app', phase: 'running', startedAt: new Date().toISOString() });
  const again = await tap(chatId, index, 'add');
  assert.equal(again.data.state, 'sent');
  assert.equal((await todos()).filter((x) => x.text === 'Send the late contract').length, 1);
});

test('a to-do with no day is added with none; a reminder with no day, a day that is over and a day that is no day get no card', async (t) => {
  const none = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send the undated contract', Project: 'Fernhill', Mail: 'm100' })}`);
  assert.equal(none.message.prepared.lines.length, 4, 'no day line');
  assert.equal((await tap(none.chatId, none.index, 'add')).data.state, 'sent');
  assert.equal((await todos()).find((x) => x.text === 'Send the undated contract').due, undefined);
  const reminder = await ahead(-2);
  for (const [what, fields] of [
    ['a reminder with no day', { Text: 'Send it', Mail: 'm100' }],
    ['a day that is over', { Text: 'Send it', Day: reminder, Mail: 'm100' }],
    ['a day that is no day', { Text: 'Send it', Day: '2026-02-30', Mail: 'm100' }],
    ['a day in words', { Text: 'Send it', Day: 'Friday', Project: 'Fernhill', Mail: 'm100' }],
    ['no words', { Day: await ahead(3), Project: 'Fernhill', Mail: 'm100' }],
  ]) {
    const { message } = await look(t, `Anna wants the contract.\n\n${block(fields)}`);
    assert.equal(message.prepared, undefined, what);
    assert.equal(message.text, 'Anna wants the contract.', what);
  }
});

test('a day that is over by the tap sets no reminder: the card fails with why', async (t) => {
  const day = await mailTodos.dayOf(Date.now(), await zone());
  const { chatId, index } = await look(t, `Bea needs the form.\n\n${block({ Text: 'Fill in the form today', Day: day, Mail: 'm100' })}`);
  const sooner = await reminders();
  const r = await tap(chatId, index, 'add'); // today: it goes off soon, not at nine
  assert.equal(r.data.state, 'sent');
  const set = (await reminders()).find((x) => x.text === 'Fill in the form today');
  assert.ok(Date.parse(set.at) >= Date.now() - 60e3);
  assert.equal((await reminders()).length, sooner.length + 1);
  assert.equal(mailTodos.reminderAt('2000-01-01', Date.now(), 'UTC'), null, 'a day that has passed has no time');
});

test('a mail the look was not handed is refused: the message is its text alone', async (t) => {
  const day = await ahead(3);
  const { message } = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send it', Day: day, Project: 'Fernhill', Mail: 'someone-elses-mail' })}`);
  assert.equal(message.text, 'Anna wants the contract.');
  assert.equal(message.prepared, undefined);
});

test('a mail of a look that read nothing is refused, and so is one an earlier look read', async (t) => {
  const day = await ahead(3);
  const text = `Anna wants the contract.\n\n${block({ Text: 'Send it', Day: day, Project: 'Fernhill', Mail: 'm100' })}`;
  assert.equal((await look(t, text, null)).message.prepared, undefined, 'it read no mail in this look');
  assert.ok((await look(t, text)).message.prepared);
  assert.equal((await look(t, text, null)).message.prepared, undefined, 'what an earlier look was handed is not handed again');
});

test('an event the look read is no mail: a calendar read hands it none', async (t) => {
  const day = await ahead(3);
  const event = { id: 'evt1', summary: 'Workshop', start: { dateTime: new Date(Date.now() + 30 * 3600e3).toISOString() }, end: { dateTime: new Date(Date.now() + 31 * 3600e3).toISOString() } };
  const { message } = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send it', Day: day, Project: 'Fernhill', Mail: 'evt1' })}`, { app: 'outlook', action: 'OUTLOOK_GET_CALENDAR_VIEW', args: {}, answer: { value: [{ id: 'evt1', subject: 'Workshop', start: { dateTime: event.start.dateTime.replace('Z', ''), timeZone: 'UTC' } }] } });
  assert.equal(message.prepared, undefined);
});

test('Not now adds nothing and puts the card away; the Chief is told with its next turn', async (t) => {
  const day = await ahead(3);
  const { chatId, index } = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send the refused contract', Day: day, Project: 'Fernhill', Mail: 'm100' })}`);
  const n = (await todos()).length;
  const r = await tap(chatId, index, 'no');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await todos()).length, n);
  const m = (await chatOf(chatId)).messages[index];
  assert.deepEqual([m.prepared.state, m.prepared.card.folded, m.prepared.card.buttons], ['declined', true, []]);
  assert.equal((await tap(chatId, index, 'add')).status, 409, 'a no is final for the card');
  srv.reply('Noted.');
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'Thanks' } });
  await quiet(chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /I tapped Not now on the card of the to-do "Send the refused contract": nothing was added\./);
});

test('the Chief is told once that botdot added it itself, and that it should not add it again', async (t) => {
  const day = await ahead(3);
  const { chatId, index } = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send the told contract', Day: day, Project: 'Fernhill', Mail: 'm100' })}`);
  assert.equal((await tap(chatId, index, 'add')).data.state, 'sent');
  srv.reply('Good.');
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'ok' } });
  await quiet(chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /I tapped Add on the card of the to-do "Send the told contract": botdot added it itself, exactly as the card said, to the project's to-dos, as added by you\. Don't add it again yourself\./);
});

test('the Chief that answers the owner in that chat is told the card is there, and that botdot adds it itself', async (t) => {
  const day = await ahead(3);
  const { chatId } = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send the waiting contract', Day: day, Project: 'Fernhill', Mail: 'm100' })}`);
  srv.reply('Sure.');
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'What time is it?' } });
  await quiet(chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /A card under it with Add and Not now adds the to-do "Send the waiting contract": it waits for my tap, and botdot does it itself/);
});

test('a card takes the answers of its kind: a to-do not yes and not accept, and another message nothing', async (t) => {
  const day = await ahead(3);
  const { chatId, index } = await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send the strict contract', Day: day, Project: 'Fernhill', Mail: 'm100' })}`);
  const bad = await tap(chatId, index, 'yes');
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error, 'Answer "add" or "no".');
  assert.equal((await tap(chatId, index, 'accept')).status, 400);
  assert.equal((await tap(chatId, 99, 'add')).status, 404);
  assert.equal((await chatOf(chatId)).messages[index].prepared.state, 'ready');
});

test('the look still writes nothing: only reads reached the app before the tap', async (t) => {
  app.executed.length = 0;
  const day = await ahead(3);
  await look(t, `Anna wants the contract.\n\n${block({ Text: 'Send the quiet contract', Day: day, Project: 'Fernhill', Mail: 'm100' })}`);
  assert.deepEqual(app.executed.filter(WRITES), []);
});
