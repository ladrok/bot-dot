// The project's to-do and board as a bot or the Chief reads and changes them (#1883, ADR 115, ADR 247): a bot's list
// is sorted by due day with the late first and holds the first fifty, `handed` lists what it gave away; the Chief's
// to-do and card tools answer one line of the item, not the whole project, and it has read tools for both.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { startServer, makeBot, writeData, heldRun, self } = require('./helpers');
const { rpcClient } = require('./memory-helpers');
const { readKind } = require('../lib/chief-tools');

let srv; let a; let b;
before(async () => {
  srv = await startServer();
  a = await makeBot(srv, { name: 'List Lead', emoji: '📣' });
  b = await makeBot(srv, { name: 'List Helper', emoji: '🔎' });
  assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'A planner for busy parents' } })).status, 201);
  const c = (await srv.api('/company')).data.company;
  writeData(path.join(srv.data, 'company.json'), {
    ...c, name: 'Fernhill', phase: 'running', startedAt: new Date().toISOString(),
    teams: [{ id: 't1', name: 'Growth', bots: [a.id, b.id], lead: a.id }],
  });
});
after(() => { srv.unhold(); return srv.stop(); });

const todos = async () => (await srv.api('/company')).data.company.todos;
const chiefTools = (t) => rpcClient(t, 'mcp-server.js', { BOT_DOT_URL: srv.base, BOT_DOT_CHIEF_KEY: srv.chiefKey });

test('a bot\'s list puts the late first, then by day, undated last, and keeps the first fifty after that', async () => {
  const { token } = await heldRun(srv, a, 'List.');
  const add = (body) => srv.api('/company/todos', { method: 'POST', body }); // the owner's, so no bot handed them off
  await add({ text: 'Late one', due: '2020-01-02' });
  for (let n = 1; n <= 54; n++) await add({ text: `Filler ${n}`, due: n % 2 ? '2099-05-01' : undefined });
  await add({ text: 'Later but earlier day', due: '2020-01-01' });
  const r = (await self(srv, token, 'todos', { action: 'list' })).data;
  const lines = r.text.split('\n');
  assert.equal(lines.length, 50, 'the first fifty after sorting');
  assert.match(lines[0], /Later but earlier day.*due 2020-01-01/, 'the earliest day first, though added last');
  assert.match(lines[1], /Late one.*due 2020-01-02/, 'a late item added first is not dropped');
  assert.match(lines[2], /Filler 1 /, 'the later days next, in the order they were added');
  assert.ok(!lines.some((l) => /Filler 54\b/.test(l)), 'the undated ones come last, and the last of them are cut');
  assert.ok(lines.findIndex((l) => /Filler 2 /.test(l)) > lines.findIndex((l) => /Filler 53/.test(l)), 'undated after dated');
  srv.unhold();
});

test('the handed filter lists the open items a bot gave to the owner and teammates', async (t) => {
  const { token } = await heldRun(srv, a, 'Hand off.');
  await self(srv, token, 'todos', { action: 'add', text: 'Handed to the owner', assignee: 'you', due: '2099-03-03' });
  await self(srv, token, 'todos', { action: 'add', text: 'Handed to the helper', assignee: 'List Helper' });
  await self(srv, token, 'todos', { action: 'add', text: 'Kept for itself', assignee: 'me' });
  assert.equal((await self(srv, token, 'todos', { action: 'add', text: 'Handed and ticked', assignee: 'List Helper' })).data.ok, true);
  await srv.asChief(`/company/todos/${(await todos()).at(-1).id}`, { method: 'PUT', body: { done: true } });
  const r = (await self(srv, token, 'todos', { action: 'list', filter: 'handed' })).data;
  assert.match(r.text, /Handed to the owner/);
  assert.match(r.text, /Handed to the helper/);
  assert.doesNotMatch(r.text, /Kept for itself|Handed and ticked|Filler|Late one/);
  // Its next turn is told of them, and of the one that was ticked.
  srv.unhold();
  const next = await heldRun(srv, a, 'Again.');
  assert.match(next.rec.system, /Open items you handed off:\n- \[\w+\] Handed to the owner \(for the owner, due 2099-03-03\)/);
  assert.match(next.rec.system, /Items you handed off that were ticked recently:\n- \[\w+\] Handed and ticked \(for List Helper, done\)/);
  srv.unhold();
  const tools = rpcClient(t, 'self-mcp.js', next.rec.self.env);
  assert.deepEqual((await tools.request('tools/list')).tools.find((x) => x.name === 'list_project_todos').inputSchema.properties.filter.enum, ['open', 'mine', 'handed', 'done', 'all']);
});

test('the Project Manager\'s brief names the late and due-today to-dos of its project, any assignee', async (t) => {
  await srv.api('/company/todos', { method: 'POST', body: { text: 'Renew the domain', bot: b.id, due: '2020-02-01' } });
  const pm = await makeBot(srv, { name: 'List Boss', emoji: '🧭' });
  assert.equal((await srv.api('/company', { method: 'PATCH', body: { lead: pm.id } })).status, 200);
  t.after(() => srv.api('/company', { method: 'PATCH', body: { lead: null } }));
  const { rec } = await heldRun(srv, pm, 'Status?');
  assert.match(rec.stdin + rec.system, /Late or due today in the project's to-do:\n- To-do, overdue since 2020-01-01: Later but earlier day/);
  assert.match(rec.stdin + rec.system, /- To-do, overdue since 2020-02-01: Renew the domain \(List Helper\)/);
  srv.unhold();
});

test('the Chief\'s write tools answer one line of the item, and the web keeps the whole project', async () => {
  let r = await srv.asChief('/company/todos?brief=1', { method: 'POST', body: { text: 'Call the printer', bot: b.id, due: '2099-04-04' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual(Object.keys(r.data), ['text']);
  const item = (await todos()).find((x) => x.text === 'Call the printer');
  assert.equal(r.data.text, `Added: [${item.id}] Call the printer (for List Helper, due 2099-04-04)`);

  r = await srv.asChief(`/company/todos/${item.id}?brief=1`, { method: 'PUT', body: { done: true } });
  assert.equal(r.data.text, `Now: [${item.id}] Call the printer (for List Helper, due 2099-04-04, done)`);

  r = await srv.asChief('/company/todos?brief=1', { method: 'POST', body: { text: 'Weekly report', due: '2099-04-06', repeat: { every: 'week', days: [1] } } });
  const weekly = (await todos()).find((x) => x.text === 'Weekly report');
  r = await srv.asChief(`/company/todos/${weekly.id}?brief=1&project=${encodeURIComponent((await srv.api('/company')).data.company.id)}`, { method: 'PUT', body: { done: true } });
  assert.match(r.data.text, /^Now: \[\w+\] Weekly report \(for the owner, due 2099-04-06, every Monday, done\)\nIt comes back as \[\w+\] Weekly report \(for the owner, due 2099-04-\d\d, every Monday\)$/);

  // Without brief, the project as before.
  r = await srv.asChief('/company/todos', { method: 'POST', body: { text: 'Whole answer' } });
  assert.ok(Array.isArray(r.data.todos) && r.data.id, 'the whole project');
  assert.equal(r.data.text, undefined);
  r = await srv.api('/company/todos?brief=1', { method: 'POST', body: { text: 'The web asked for a line' } });
  assert.match(r.data.text, /^Added: /, 'any caller may ask for it');
});

test('the Chief reads the to-do with filters, late first, and the board\'s cards, as lines', async () => {
  let r = await srv.asChief('/company/todos');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const lines = r.data.text.split('\n');
  assert.match(lines[0], /Later but earlier day.*due 2020-01-01/);
  assert.equal(lines.length, 50, 'at most fifty');
  r = await srv.asChief('/company/todos?filter=late');
  assert.ok(r.data.text.split('\n').every((l) => /due 20(19|20)-/.test(l)), r.data.text);
  assert.match(r.data.text, /Renew the domain/);
  r = await srv.asChief('/company/todos?filter=owner');
  assert.match(r.data.text, /Handed to the owner/);
  assert.doesNotMatch(r.data.text, /Renew the domain|Handed to the helper/, 'the owner\'s alone');
  r = await srv.asChief('/company/todos?filter=done');
  assert.match(r.data.text, /Call the printer.*done\)/);
  assert.doesNotMatch(r.data.text, /Renew the domain/);
  r = await srv.asChief('/company/todos?filter=all');
  assert.match(r.data.text, /Call the printer/);
  assert.equal((await srv.asChief('/company/todos?project=nope')).status, 404);

  assert.equal((await srv.asChief('/company/cards')).data.text, 'The board has no cards.');
});

test('the Chief\'s card tools answer one line of the card', async () => {
  let r = await srv.asChief('/company/cards?brief=1', { method: 'POST', body: { ask: 'Open issues of Buildr' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual(Object.keys(r.data), ['text']);
  assert.match(r.data.text, /^Added card \w+ "Open issues of Buildr".* to the board\. It has no question: the Chief builds it at once\.$/); // it waited for the questions (#1885)
  const list = (await srv.asChief('/company/cards')).data.text;
  assert.match(list, /Open issues of Buildr/);
  const id = list.match(/card (\w+)/)[1];
  r = await srv.asChief(`/company/cards/${id}?brief=1`, { method: 'PUT', body: { textSize: 1.5 } });
  assert.match(r.data.text, /^Now card \w+ "Open issues of Buildr".*\.$/);
  r = await srv.asChief(`/company/cards/${id}?brief=1`, { method: 'PUT', body: { ask: 'Only bugs of Buildr' } });
  assert.match(r.data.text, /^Changing card \w+ .*Only bugs of Buildr/);
  r = await srv.asChief(`/company/cards/${id}`, { method: 'PUT', body: { textSize: 1 } });
  assert.ok(r.data.cards, 'without brief, the project');
  // The owner may read the lists too.
  assert.match((await srv.api('/company/cards')).data.text, /Buildr/);
});

test('the Chief has list_project_todos and list_project_cards, and its write tools ask for the short answer', async (t) => {
  const tools = chiefTools(t);
  const names = (await tools.request('tools/list')).tools;
  const get = (n) => names.find((x) => x.name === n);
  assert.ok(get('list_project_todos') && get('list_project_cards'));
  assert.deepEqual(get('list_project_todos').inputSchema.properties.filter.enum, ['open', 'owner', 'late', 'done', 'all']);
  assert.match(get('get_company').description, /project's shared to-do/);
  assert.doesNotMatch(get('get_company').description, /owner's tasks/);
  for (const n of ['add_project_todo', 'set_project_todo', 'add_project_card', 'change_project_card', 'remove_project_card']) {
    assert.match(get(n).description, /The answer is the item in one line/, n);
    assert.doesNotMatch(get(n).description, /The answer is the (project|company)/, n);
  }
  const said = JSON.parse(await tools.text('add_project_todo', { text: 'Through the tool', bot: b.id, due: '2020-03-01' })); // a string, as a tool's answer is JSON
  assert.match(said, /^Added: \[\w+\] Through the tool \(for List Helper, due 2020-03-01\)$/);
  assert.match(JSON.parse(await tools.text('list_project_todos', { filter: 'late' })), /Through the tool/);
  assert.match(JSON.parse(await tools.text('list_project_cards', {})), /Buildr/);
  const id = (await todos()).find((x) => x.text === 'Through the tool').id;
  assert.match(JSON.parse(await tools.text('set_project_todo', { id, done: true })), /^Now: \[\w+\] Through the tool .*done\)$/);
});

test('what the Chief reads of the to-do and the cards is a bot\'s and the web\'s, as what it writes is', () => {
  assert.equal(readKind('mcp__botdot__list_project_todos'), 'bot');
  assert.equal(readKind('mcp__botdot__list_project_cards'), 'web');
  assert.equal(readKind('mcp__botdot__add_project_todo'), 'bot');
  assert.equal(readKind('mcp__botdot__add_project_card'), 'web');
});
