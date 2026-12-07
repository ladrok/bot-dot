// The to-do card can add to the owner's own list in Todoist or Google Tasks (ADR 321, #1958): the card of #1943 that names no project
// says the app by name ("To-do in your Todoist"), and its Add puts one task there, with the words, the day and the mail it comes from,
// in the owner's own default list and nobody assigned. With neither app connected it sets a reminder, as before; with both, the
// one the block names. The tap is the OK for exactly what the card shows. Through the real server, the look's tools for connected
// apps, the stand-in for Claude and the stand-in connected app.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, fakeConnectedApp, waitFor, writeData } = require('./helpers');
const { rpcClient } = require('./memory-helpers');
const mailTodos = require('../lib/mail-todos');
const preparedLib = require('../lib/prepared-actions');

const answers = {};
const fails = {};
const breaks = {};
let app, srv;
before(async () => {
  app = await fakeConnectedApp({ connected: ['gmail', 'todoist'], fails, breaks, answers, authed: ['TODOIST_CREATE_TASK', 'GOOGLETASKS_INSERT_TASK'] });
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
const made = () => app.executed.filter((e) => /^(TODOIST_CREATE_TASK|GOOGLETASKS_INSERT_TASK)$/.test(e.action)); // the tasks written to the apps
const freshDay = () => { const f = path.join(srv.data, 'looks.json'); const s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; fs.writeFileSync(f, JSON.stringify({ ...s, posted: 0, bots: 0, overDay: undefined })); };
// The apps connected now: the stand-in lists them, and botdot is asked to read the list again.
const connectOnly = async (...apps) => { app.connected.splice(0, app.connected.length, 'gmail', ...apps); await srv.api('/connectors'); };

const zone = async () => (await srv.api('/settings/quiet-hours')).data.timeZone;
const ahead = async (days) => mailTodos.dayOf(Date.now() + days * 86400e3, await zone());
const gmail = () => ({ messageId: 'm100', threadId: 't100', sender: 'Anna Kowalska <anna@example.com>', subject: 'Contract for Friday' });
const block = (fields) => `[[todo]]\n${Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join('\n')}\n[[/todo]]`;
const MAIL_LINE = 'From Anna Kowalska: Contract for Friday';
const MAIL_NOTE = `${MAIL_LINE}\nhttps://mail.google.com/mail/u/0/#all/m100`;

// A plain look that reads the mail and ends its message with `reply`. Returns the chat, the message's place and the message, and the
// look's own run (what it was told).
async function look(t, reply) {
  freshDay();
  srv.hold();
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const rec = await srv.nextRun(isLook, 'the look');
  answers.GMAIL_FETCH_EMAILS = { messages: [gmail()] };
  const tools = rpcClient(t, 'connectors-mcp.js', rec.connectors.env);
  const r = await tools.call('connector_run', { app: 'gmail', action: 'GMAIL_FETCH_EMAILS', arguments: { query: 'is:unread' } });
  assert.ok(!r.isError, JSON.stringify(r));
  srv.reply(reply);
  srv.unhold();
  srv.release(rec);
  const done = (await looking).data;
  assert.deepEqual([done.looked, done.posted], [true, true], JSON.stringify(done));
  const chat = await chatOf(done.chatId);
  return { chatId: done.chatId, index: chat.messages.length - 1, message: chat.messages.at(-1), rec };
}
const said = (day, over = {}) => `Anna wants the contract.\n\n${block({ Text: 'Send the signed contract to Anna', Day: day, Mail: 'm100', ...over })}`;

test('with Todoist connected the card says the app by name, with the words, the day and the mail, and Add and Not now', async (t) => {
  await connectOnly('todoist');
  const day = await ahead(3);
  const { message, rec } = await look(t, said(day));
  assert.match(rec.stdin, /Where a to-do with no Project goes: the owner's own Todoist\./);
  const p = message.prepared;
  assert.deepEqual([p.kind, p.state, p.via, p.app], ['todo', 'ready', 'list', 'Todoist']);
  assert.equal(p.lines[0], 'Send the signed contract to Anna');
  assert.match(p.lines[1], /^Due \w{3}, \w{3} \d+$/);
  assert.deepEqual(p.lines.slice(2), ['To-do in your Todoist', MAIL_LINE, 'https://mail.google.com/mail/u/0/#all/m100']);
  assert.deepEqual(p.card, { title: 'To-do', status: 'Not added', buttons: [{ answer: 'add', label: 'Add', primary: true }, { answer: 'no', label: 'Not now' }] });
  assert.equal(p.contents, undefined, 'the contents stay with the server');
  assert.deepEqual(made(), [], 'the look wrote nothing');
});

test('Add makes one task in Todoist with the words, the day and the mail, and nothing else: no project, no assignee; no Chief turn, no second card, no reminder', async (t) => {
  await connectOnly('todoist');
  const day = await ahead(4);
  const { chatId, index } = await look(t, said(day));
  const before = { turns: chiefTurns(), todos: (await todos()).length, reminders: (await reminders()).length, made: made().length };
  const r = await tap(chatId, index, 'add');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.state, 'sent');
  assert.equal(made().length, before.made + 1);
  assert.deepEqual(made().at(-1), { action: 'TODOIST_CREATE_TASK', args: { content: 'Send the signed contract to Anna', description: MAIL_NOTE, due_date: day }, account: 'ca_todoist' });
  assert.equal(chiefTurns(), before.turns, 'no model ran between the tap and the task');
  assert.deepEqual(await cards(), [], 'no second card');
  assert.equal((await todos()).length, before.todos, 'no to-do in a project');
  assert.equal((await reminders()).length, before.reminders, 'no reminder');
  const m = (await chatOf(chatId)).messages[index];
  assert.equal(m.prepared.state, 'sent');
  assert.deepEqual(m.prepared.card, { title: 'To-do', status: 'Added to Todoist', buttons: [] });
  assert.deepEqual(r.data.message.prepared, m.prepared);
});

test('a second tap, one in another app and two at the same moment make no second task', async (t) => {
  await connectOnly('todoist');
  const { chatId, index } = await look(t, said(await ahead(4), { Text: 'Send the second contract' }));
  const n = made().length;
  const both = await Promise.all([tap(chatId, index, 'add'), tap(chatId, index, 'add')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const again = await tap(chatId, index, 'add');
  assert.equal(again.status, 409);
  assert.equal(again.data.error, 'It was added already.');
  assert.equal((await tap(chatId, index, 'no')).status, 409);
  assert.equal(made().length, n + 1);
});

test('with Google Tasks connected the card says Google Tasks, and Add makes one task in the owner\'s default list', async (t) => {
  await connectOnly('googletasks');
  const day = await ahead(5);
  const { chatId, index, message, rec } = await look(t, said(day));
  assert.match(rec.stdin, /the owner's own Google Tasks\./);
  assert.equal(message.prepared.lines[2], 'To-do in your Google Tasks');
  const r = await tap(chatId, index, 'add');
  assert.equal(r.data.state, 'sent', JSON.stringify(r.data));
  assert.deepEqual(made().at(-1), { action: 'GOOGLETASKS_INSERT_TASK', args: { tasklist_id: '@default', title: 'Send the signed contract to Anna', notes: MAIL_NOTE, due: `${day}T00:00:00.000Z` }, account: 'ca_googletasks' });
  assert.equal(r.data.message.prepared.card.status, 'Added to Google Tasks');
});

test('a to-do the mail gives no day for goes to the list without one: no day line, no due', async (t) => {
  await connectOnly('todoist');
  const { chatId, index, message } = await look(t, said(undefined, { Text: 'Send the undated contract' }));
  assert.equal(message.prepared.lines.length, 4, 'no day line');
  assert.equal((await tap(chatId, index, 'add')).data.state, 'sent');
  assert.deepEqual(made().at(-1).args, { content: 'Send the undated contract', description: MAIL_NOTE });
});

test('a day that is over or is no day gets no card, even for a list', async (t) => {
  await connectOnly('todoist');
  for (const [what, day] of [['a day that is over', await ahead(-2)], ['a day that is no day', '2026-02-30'], ['a day in words', 'Friday']]) {
    const { message } = await look(t, said(day));
    assert.equal(message.prepared, undefined, what);
    assert.equal(message.text, 'Anna wants the contract.', what);
  }
});

test('a project named wins over the list: the to-do goes to the project and nothing is written to the app', async (t) => {
  await connectOnly('todoist');
  const { chatId, index, message } = await look(t, said(await ahead(3), { Text: 'Send the project contract', Project: 'Fernhill' }));
  assert.equal(message.prepared.via, 'todo');
  assert.equal(message.prepared.lines[2], 'To-do in Fernhill');
  const n = made().length;
  assert.equal((await tap(chatId, index, 'add')).data.state, 'sent');
  assert.equal(made().length, n, 'no task in the app');
  assert.ok((await todos()).some((x) => x.text === 'Send the project contract'));
});

test('with neither app connected the card sets a reminder, as before, and a block with no day gets no card', async (t) => {
  await connectOnly();
  const day = await ahead(5);
  const { chatId, index, message, rec } = await look(t, said(day, { Text: 'Send the reminded contract' }));
  assert.doesNotMatch(rec.stdin, /Where a to-do with no Project goes/);
  assert.equal(message.prepared.via, 'reminder');
  assert.equal(message.prepared.lines[2], 'A reminder in this chat');
  const n = made().length;
  const before = (await reminders()).length;
  assert.equal((await tap(chatId, index, 'add')).data.state, 'sent');
  assert.equal((await reminders()).length, before + 1);
  assert.equal(made().length, n, 'no task in an app');
  assert.equal((await look(t, said(undefined))).message.prepared, undefined, 'a reminder needs a day');
});

test('with both connected, the block names the app: Todoist or Google Tasks; with none named it is a reminder, and the look is told to ask once', async (t) => {
  await connectOnly('todoist', 'googletasks');
  const day = await ahead(3);
  const google = await look(t, said(day, { App: 'Google Tasks', Text: 'Send it to Google' }));
  assert.match(google.rec.stdin, /the owner has Todoist and Google Tasks connected/);
  assert.match(google.rec.stdin, /Where the owner keeps their to-dos is a habit you may ask about/);
  assert.equal(google.message.prepared.via, 'list');
  assert.equal(google.message.prepared.lines[2], 'To-do in your Google Tasks');
  assert.equal((await tap(google.chatId, google.index, 'add')).data.state, 'sent');
  assert.equal(made().at(-1).action, 'GOOGLETASKS_INSERT_TASK');
  const todoist = await look(t, said(day, { App: 'todoist', Text: 'Send it to Todoist' }));
  assert.equal(todoist.message.prepared.lines[2], 'To-do in your Todoist');
  assert.equal((await tap(todoist.chatId, todoist.index, 'add')).data.state, 'sent');
  assert.equal(made().at(-1).action, 'TODOIST_CREATE_TASK');
  const none = await look(t, said(day, { Text: 'Send it to neither' }));
  assert.equal(none.message.prepared.via, 'reminder', 'the owner named none');
  const other = await look(t, said(day, { App: 'Asana', Text: 'Send it to Asana' }));
  assert.equal(other.message.prepared.via, 'reminder', 'only Todoist and Google Tasks are written to');
  const n = made().length;
  assert.equal((await tap(none.chatId, none.index, 'add')).data.state, 'sent');
  assert.equal(made().length, n, 'a reminder writes to no app');
  assert.equal((await look(t, said(undefined, { App: 'Asana' }))).message.prepared, undefined, 'no list and no day');
});

test('the app named but not connected is not written to: one connected goes there, as the card says', async (t) => {
  await connectOnly('googletasks');
  const { message } = await look(t, said(await ahead(3), { App: 'Todoist' }));
  assert.equal(message.prepared.lines[2], 'To-do in your Google Tasks');
});

test('a failed task says why, adds nothing and can be tapped again; an answer lost on the way is "maybe added" and asks to look in the app', async (t) => {
  await connectOnly('todoist');
  const { chatId, index } = await look(t, said(await ahead(3), { Text: 'Send the failing contract' }));
  fails.TODOIST_CREATE_TASK = 'invalid';
  const n = made().length;
  const r = await tap(chatId, index, 'add');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.state, 'failed');
  assert.equal(r.data.message.prepared.error, "Todoist couldn't add it.");
  assert.deepEqual(r.data.message.prepared.card.buttons.map((b) => b.answer), ['add', 'no']);
  assert.equal(r.data.message.prepared.card.status, 'Not added');
  delete fails.TODOIST_CREATE_TASK;
  breaks.TODOIST_CREATE_TASK = 'drop';
  const lost = await tap(chatId, index, 'add');
  assert.equal(lost.data.state, 'unknown', JSON.stringify(lost.data));
  assert.match(lost.data.message.prepared.error, /^botdot did not get a clear answer from Todoist, so it may or may not have been added\. Look in Todoist;/);
  assert.equal(lost.data.message.prepared.card.status, 'Maybe added');
  assert.equal(made().length, n + 2);
  delete breaks.TODOIST_CREATE_TASK;
  const again = await tap(chatId, index, 'add');
  assert.equal(again.status, 409);
  assert.match(again.data.error, /^It may have been added already: look in Todoist first\./);
});

test('an app disconnected before the tap is not written to: the card fails, saying it is not connected, and works once it is again', async (t) => {
  await connectOnly('todoist');
  const { chatId, index } = await look(t, said(await ahead(3), { Text: 'Send the late contract' }));
  await connectOnly();
  const n = made().length;
  const r = await tap(chatId, index, 'add');
  assert.equal(r.data.state, 'failed', JSON.stringify(r.data));
  assert.equal(r.data.message.prepared.error, 'Todoist is not connected any more, so nothing was added. Connect it again on the Apps page, then tap again.');
  assert.equal(made().length, n);
  await connectOnly('todoist');
  assert.equal((await tap(chatId, index, 'add')).data.state, 'sent');
  assert.equal(made().length, n + 1);
});

test('the Chief is told once that botdot added it itself, in the owner\'s own app, and that it should not add it again', async (t) => {
  await connectOnly('todoist');
  const { chatId, index } = await look(t, said(await ahead(3), { Text: 'Send the told contract' }));
  assert.equal((await tap(chatId, index, 'add')).data.state, 'sent');
  srv.reply('Good.');
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'ok' } });
  await quiet(chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /I tapped Add on the card of the to-do "Send the told contract": botdot added it itself, exactly as the card said, as a task in my own Todoist\. Don't add it again yourself\./);
});

test('the Chief that answers the owner in that chat is told the card adds the task to the owner\'s own app', async (t) => {
  await connectOnly('todoist');
  const { chatId } = await look(t, said(await ahead(3), { Text: 'Send the waiting contract' }));
  srv.reply('Sure.');
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'What time is it?' } });
  await quiet(chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /A card under it with Add and Not now adds the task to my own Todoist "Send the waiting contract": it waits for my tap, and botdot does it itself/);
});

test('Not now writes nothing to the app', async (t) => {
  await connectOnly('todoist');
  const { chatId, index } = await look(t, said(await ahead(3), { Text: 'Send the refused contract' }));
  const n = made().length;
  assert.equal((await tap(chatId, index, 'no')).status, 200);
  assert.equal(made().length, n);
  assert.equal((await chatOf(chatId)).messages[index].prepared.state, 'declined');
});

test('the look and the card write only the one task: the look is never given the app, and only the tap writes', async (t) => {
  await connectOnly('todoist', 'googletasks');
  app.executed.length = 0;
  const { rec } = await look(t, said(await ahead(3), { App: 'Todoist' }));
  assert.deepEqual(rec.connectors.env.CONNECTOR_APPS.split(',').filter((a) => ['todoist', 'googletasks'].includes(a)), [], 'its session reads mail, not the lists');
  assert.deepEqual(made(), []);
});

// ---------- the pieces ----------

test('the lists a card may write to: an app of the two with exactly one working account', () => {
  const c = (toolkit, id = toolkit, status = 'ACTIVE') => ({ id, toolkit, status });
  assert.deepEqual(mailTodos.listsOf([c('todoist'), c('googletasks'), c('gmail')]), ['todoist', 'googletasks']);
  assert.deepEqual(mailTodos.listsOf([c('todoist', 'a'), c('todoist', 'b')]), [], 'two accounts: it could not say which');
  assert.deepEqual(mailTodos.listsOf([c('todoist', 'a'), c('todoist', 'b', 'EXPIRED')]), ['todoist'], 'one that works');
  assert.deepEqual(mailTodos.listsOf([c('todoist', 'a', 'EXPIRED'), c('linear'), c('asana'), c('jira')]), [], 'a signed-out one, and the apps a team sees, are left out');
  assert.deepEqual(mailTodos.listsOf(null), []);
  assert.equal(mailTodos.listFor(['todoist'], 'googletasks'), 'todoist');
  assert.equal(mailTodos.listFor(['todoist', 'googletasks'], 'googletasks'), 'googletasks');
  assert.equal(mailTodos.listFor(['todoist', 'googletasks'], null), null);
  assert.equal(mailTodos.listFor([], 'todoist'), null);
});

test('the block names an app only as one of the two lists', () => {
  const parse = (app) => mailTodos.split(`x\n[[todo]]\nText: a\nDay: 2030-01-01\nApp: ${app}\nMail: m1\n[[/todo]]`).todo.app;
  assert.deepEqual(['Todoist', 'todoist', 'Google Tasks', 'google-tasks', 'GOOGLETASKS'].map(parse), ['todoist', 'todoist', 'googletasks', 'googletasks', 'googletasks']);
  assert.deepEqual(['Asana', 'Jira', 'Linear', 'ClickUp', '', 'Todoist; DROP'].map(parse), [null, null, null, null, null, null]);
});

// The tap's own work, with a stand-in for the apps.
const contents = (over = {}) => ({ text: 'Send it', day: null, project: null, list: { app: 'todoist', name: 'Todoist' }, mail: { app: 'gmail', id: 'm1', from: 'Anna', subject: 'Hi', url: null }, ...over });
const stand = (over = {}) => {
  const calls = [];
  return { calls, connections: async () => [{ id: 'c1', toolkit: 'todoist', status: 'ACTIVE', label: 'me@example.com' }, { id: 'c2', toolkit: 'googletasks', status: 'ACTIVE' }], execute: async (...a) => { calls.push(a); return {}; }, ...over };
};
const perform = (c, connectors, over = {}) => preparedLib.perform('todo', c, { connectors, language: 'en', account: { id: 'c1', label: 'me@example.com' }, now: () => Date.parse('2030-01-05T10:00:00Z'), zone: 'UTC', ...over });

test('the tap writes through the account the card was made for, and its one-use permission fits only that action', async () => {
  const connectors = stand();
  await perform(contents({ day: '2030-01-09' }), connectors);
  assert.equal(connectors.calls.length, 1);
  const [app, action, args, , permit, opts] = connectors.calls[0];
  assert.deepEqual([app, action, opts], ['todoist', 'TODOIST_CREATE_TASK', { account: 'c1' }]);
  assert.deepEqual(args, { content: 'Send it', description: 'From Anna: Hi', due_date: '2030-01-09' });
  const tool = { slug: 'TODOIST_CREATE_TASK', toolkit: { slug: 'todoist' }, input_parameters: { properties: { content: {}, description: {}, due_date: {} } } };
  permit(tool);
  assert.throws(() => permit(tool), /one use/, 'used once');
  assert.throws(() => connectors.calls[0][4]({ ...tool, slug: 'TODOIST_DELETE_TASK' }), /one use|another action/);
});

test('a mail with no sender is named by its app as the card names it: "From Gmail", never the slug', async () => {
  const connectors = stand();
  await perform(contents({ mail: { app: 'gmail', id: 'm1', from: '', subject: 'Hi', url: null } }), connectors);
  assert.equal(connectors.calls[0][2].description, 'From Gmail: Hi');
});

test('a field the app\'s action does not have is refused, not dropped: nothing is made', async () => {
  const connectors = stand({ execute: async (app, action, args, f, permit) => { permit({ slug: action, toolkit: { slug: app }, input_parameters: { properties: { content: {} } } }); } });
  await assert.rejects(() => perform(contents({ day: '2030-01-09' }), connectors), (e) => e.words === "Todoist couldn't add it." && /has no field "description"|has changed/.test(e.detail));
});

test('a day that has passed by the tap makes nothing; a card made for an account that is gone makes nothing, and never goes through another', async () => {
  const connectors = stand();
  await assert.rejects(() => perform(contents({ day: '2030-01-04' }), connectors), (e) => e.words === 'That day has passed, so nothing was added.');
  await assert.rejects(() => perform(contents(), connectors, { account: { id: 'gone', label: 'other@example.com' } }), (e) => /^Todoist is not connected any more/.test(e.words));
  await assert.rejects(() => perform(contents({ list: { app: 'googletasks', name: 'Google Tasks' } }), connectors, { account: { id: 'c1', label: 'x' } }), (e) => /^Google Tasks is not connected any more/.test(e.words), 'an account of another app is not used');
  await assert.rejects(() => perform(contents(), connectors, { account: null }), (e) => /not connected any more/.test(e.words));
  assert.deepEqual(connectors.calls, []);
});

test('an account connected again (another id, the same address) is the one the task goes through', async () => {
  const connectors = stand({ connections: async () => [{ id: 'c9', toolkit: 'todoist', status: 'ACTIVE', label: 'ME@example.com', createdAt: '2030-01-02' }] });
  await perform(contents(), connectors);
  assert.equal(connectors.calls[0][5].account, 'c9');
});

test('an account with no label, connected again under another id, is still the one the task goes through; two of them are not guessed between', async () => {
  const connectors = stand({ connections: async () => [{ id: 'new', toolkit: 'todoist', status: 'ACTIVE' }] });
  await perform(contents(), connectors, { account: { id: 'old', label: null } });
  assert.equal(connectors.calls[0][5].account, 'new');
  const two = stand({ connections: async () => [{ id: 'a', toolkit: 'todoist', status: 'ACTIVE' }, { id: 'b', toolkit: 'todoist', status: 'ACTIVE' }] });
  await assert.rejects(() => perform(contents(), two, { account: { id: 'old', label: null } }), (e) => /not connected any more/.test(e.words));
  const named = stand({ connections: async () => [{ id: 'new', toolkit: 'todoist', status: 'ACTIVE', label: 'someone-else@example.com' }] });
  await assert.rejects(() => perform(contents(), named, { account: { id: 'old', label: 'me@example.com' } }), (e) => /not connected any more/.test(e.words), 'an account named is never swapped for another');
});

test('the failures are told in words: signed out, busy, down, and an answer that did not come', async () => {
  const words = async (error) => perform(contents(), stand({ execute: async () => { throw error; } })).catch((e) => e);
  assert.equal((await words(Object.assign(new Error('x'), { code: 'app-signed-out' }))).words, 'Todoist needs to be connected again: reconnect it on the Apps page, then tap again.');
  assert.equal((await words(Object.assign(new Error('x'), { code: 'app-busy' }))).words, 'Todoist is busy. Try again in a minute.');
  assert.equal((await words(Object.assign(new Error('x'), { code: 'app-down' }))).words, "Todoist can't be reached right now. Try again later.");
  const lost = await words(Object.assign(new Error('x'), { outcomeUnknown: true }));
  assert.equal(lost.unknown, true);
  assert.match(lost.words, /may or may not have been added/);
  assert.equal((await words(new Error('boom'))).unknown, undefined, 'a failure that is known is not unknown');
});
