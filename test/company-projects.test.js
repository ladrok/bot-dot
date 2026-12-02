// Several projects per account (#689, ADR 120): the company of ADR 110 becomes the first project of a list. Every
// route takes `?project=<id>`, without it the first, as older apps had their one company; each project keeps its own
// teams, goal and objectives, and a bot is in at most one team of each project.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, makeBot, writeData, feed, heldRun, self } = require('./helpers');
const companyLib = require('../lib/company');

let srv; let a; let b;
before(async () => {
  srv = await startServer();
  a = await makeBot(srv, { name: 'Outreach', emoji: '📣' });
  b = await makeBot(srv, { name: 'Lead Finder', emoji: '🔎' });
});
after(async () => { await srv.stop(); });

const at = (p, id) => `${p}?project=${encodeURIComponent(id)}`;

test('the company there was is the first project, kept as it was in its file', async () => {
  writeData(path.join(srv.data, 'company.json'), { id: 'old1', name: 'Fernhill', start: 'fernhill.app', kind: 'site', phase: 'running', startedAt: new Date().toISOString(), goal: '50 sign-ups', teams: [{ id: 't1', name: 'Growth', bots: [a.id], lead: a.id }] });
  assert.ok((await srv.api('/version')).data.features.includes('projects-many'));
  const r = await srv.api('/company/list');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.projects.map((c) => [c.id, c.name, c.goal]), [['old1', 'Fernhill', '50 sign-ups']]);
  assert.match(r.data.projects[0].color, /^#[0-9a-f]{6}$/);
  assert.equal((await srv.api('/company')).data.company.id, 'old1');
  assert.equal((await srv.asChief('/company/list')).status, 200, 'the Chief may read the list');
});

test('a second project is made beside the first; each keeps its own teams, goal and objectives', async () => {
  const live = await feed(srv);
  let r = await srv.api('/company', { method: 'POST', body: { start: 'A meal-planning app for busy parents' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const second = r.data.id;
  assert.notEqual(second, 'old1');
  assert.notEqual(r.data.color, (await srv.api('/company')).data.company.color, 'a colour of its own');
  await live.wait('project', (d) => d.id === second && d.project?.id === second);
  // Older apps are never handed the second: their `company` is the first.
  assert.ok(live.events.filter((e) => e.type === 'company').every((e) => e.data.company?.id === 'old1'));

  r = await srv.api(at('/company', second), { method: 'PATCH', body: { name: 'Mealwise', goal: '10 parents a week', objectives: [{ name: 'Parents', target: 10, current: 2 }] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // The same bot leads a team in each project.
  r = await srv.api(at('/company/teams', second), { method: 'POST', body: { name: 'Kitchen', bots: [a.id, b.id] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.teams.map((t) => [t.name, t.lead]), [['Kitchen', a.id]]);
  const first = (await srv.api('/company')).data.company;
  assert.deepEqual([first.name, first.goal, first.objectives, first.teams.map((t) => t.bots)], ['Fernhill', '50 sign-ups', [], [[a.id]]]);
  const list = (await srv.api('/company/list')).data.projects;
  assert.deepEqual(list.map((c) => [c.name, c.goal]), [['Fernhill', '50 sign-ups'], ['Mealwise', '10 parents a week']]);

  // The Chief's tools name the project; one that is not there is 404.
  r = await srv.asChief(at(`/company/objectives/${list[1].objectives[0].id}`, second), { method: 'PUT', body: { current: 4 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.objectives[0].current, 4);
  assert.equal((await srv.asChief(at('/company', 'nope'))).status, 404);

  // Each project's teams have their chats (#697).
  const chats = (await srv.api('/group-chats')).data.filter((g) => g.team).map((g) => g.name).sort();
  assert.deepEqual(chats, ['Growth', 'Kitchen']);
  // With two projects the file holds them both.
  const kept = JSON.parse(fs.readFileSync(path.join(srv.data, 'company.json'), 'utf8'));
  assert.deepEqual(kept.projects.map((c) => c.id), ['old1', second]);
  live.close();
});

test('a deleted bot leaves its team in every project', async () => {
  const extra = await makeBot(srv, { name: 'Temp', emoji: '🧪' });
  const second = (await srv.api('/company/list')).data.projects[1].id;
  await srv.api('/company/teams', { method: 'POST', body: { name: 'One', bots: [extra.id] } });
  await srv.api(at('/company/teams/' + (await srv.api(at('/company', second))).data.company.teams[0].id, second), { method: 'PUT', body: { bots: [a.id, b.id, extra.id] } });
  assert.equal((await srv.api(`/bots/${extra.id}`, { method: 'DELETE' })).status, 200);
  const list = (await srv.api('/company/list')).data.projects;
  assert.ok(list.every((c) => c.teams.every((t) => !t.bots.includes(extra.id))), JSON.stringify(list.map((c) => c.teams)));
});

test('#1820: a bot in a team of one project and the Project Manager of another reaches both to-dos, and names which', async () => {
  const [first, second] = (await srv.api('/company/list')).data.projects.map((c) => c.id);
  const pm = await makeBot(srv, { name: 'Both Ways', emoji: '🧭' });
  assert.equal((await srv.api(at('/company/teams', first), { method: 'POST', body: { name: 'Ops', bots: [pm.id] } })).status, 200);
  assert.equal((await srv.api(at('/company', second), { method: 'PATCH', body: { lead: pm.id } })).status, 200);
  await srv.api(at('/company/todos', first), { method: 'POST', body: { text: 'Fernhill chore' } });
  await srv.api(at('/company/todos', second), { method: 'POST', body: { text: 'Mealwise chore' } });
  const { rec, token } = await heldRun(srv, pm, 'What is on the lists?');
  assert.equal(rec.self.env.SELF_TODOS, '1');
  let r = (await self(srv, token, 'todos', { action: 'list' })).data;
  assert.equal(r.ok, false);
  assert.match(r.error, /You work on several projects \("Fernhill", "Mealwise"\): say which with project/);
  r = (await self(srv, token, 'todos', { action: 'list', project: 'Fernhill' })).data;
  assert.match(r.text, /Fernhill chore/);
  r = (await self(srv, token, 'todos', { action: 'list', project: 'Mealwise' })).data;
  assert.match(r.text, /Mealwise chore/);
  const chore = (await srv.api(at('/company', second))).data.company.todos.find((x) => x.text === 'Mealwise chore');
  r = (await self(srv, token, 'todos', { action: 'set', id: chore.id, done: true, project: 'Mealwise' })).data;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok((await srv.api(at('/company', second))).data.company.todos.find((x) => x.id === chore.id).done);
  r = (await self(srv, token, 'todos', { action: 'list', project: 'Nowhere' })).data;
  assert.match(r.error, /You work on no project called "Nowhere"\. Yours: "Fernhill", "Mealwise"/);
  // Its other project tools are the team's only: the cards of the project it runs stay shut, those of its team open.
  r = (await self(srv, token, 'cards', { action: 'list', project: 'Mealwise' })).data;
  assert.match(r.error, /no team of a project called "Mealwise"/);
  srv.unhold();
  await srv.api(at('/company', second), { method: 'PATCH', body: { lead: null } });
});

test('a bot on teams of two projects is told the to-dos of each and names the project its tools work on', async () => {
  const [first, second] = (await srv.api('/company/list')).data.projects.map((c) => c.id);
  assert.equal((await srv.api(at('/company/teams', first), { method: 'POST', body: { name: 'Writers', bots: [b.id] } })).status, 200);
  await srv.api(at('/company/todos', first), { method: 'POST', body: { text: 'Write the Fernhill post', bot: b.id, due: '2099-01-05' } });
  await srv.api(at('/company/todos', second), { method: 'POST', body: { text: 'Plan the Mealwise menu', bot: b.id, due: '2099-01-05' } });
  const { rec, token } = await heldRun(srv, b, 'What is on your list?');
  assert.match(rec.system, /Project "Fernhill"[^]*Write the Fernhill post[^]*Project "Mealwise"[^]*Plan the Mealwise menu/);
  let r = (await self(srv, token, 'todos', { action: 'list' })).data;
  assert.equal(r.ok, false);
  assert.match(r.error, /several projects \("Fernhill", "Mealwise"\)/);
  r = (await self(srv, token, 'todos', { action: 'list', project: 'mealwise' })).data;
  assert.match(r.text, /Plan the Mealwise menu/);
  assert.doesNotMatch(r.text, /Fernhill post/);
  r = (await self(srv, token, 'todos', { action: 'add', text: 'Buy flour', project: 'Mealwise' })).data;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok((await srv.api(at('/company', second))).data.company.todos.some((x) => x.text === 'Buy flour'));
  assert.ok(!(await srv.api('/company')).data.company.todos.some((x) => x.text === 'Buy flour'));
  // The owner's decisions too: each project's own.
  assert.equal((await srv.api(at('/company/decisions', second), { method: 'POST', body: { text: 'Vegetarian menus only' } })).status, 201);
  r = (await self(srv, token, 'decisions', { action: 'list' })).data;
  assert.equal(r.ok, false);
  r = (await self(srv, token, 'decisions', { action: 'list', project: 'Mealwise' })).data;
  assert.deepEqual(r.decisions.map((d) => d.text), ['Vegetarian menus only']);
  r = (await self(srv, token, 'decisions', { action: 'list', project: 'Fernhill' })).data;
  assert.deepEqual(r.decisions, []);
  // And the calendar: each project's own events.
  assert.equal((await srv.api(at('/company/events', second), { method: 'POST', body: { title: 'Menu launch', day: '2099-01-06' } })).status, 201);
  r = (await self(srv, token, 'calendar', { action: 'list', from: '2099-01-05', to: '2099-01-07', project: 'Mealwise' })).data;
  assert.match(r.text, /Menu launch/);
  r = (await self(srv, token, 'calendar', { action: 'list', from: '2099-01-05', to: '2099-01-07', project: 'Fernhill' })).data;
  assert.doesNotMatch(r.text, /Menu launch/);
  r = (await self(srv, token, 'calendar', { action: 'add', title: 'Tasting', day: '2099-01-07', project: 'Mealwise' })).data;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual((await srv.api(at('/company', second))).data.company.events.map((e) => e.title).sort(), ['Menu launch', 'Tasting']);
  assert.deepEqual((await srv.api('/company')).data.company.events, []);
  r = (await srv.api(`/company/calendar?from=2099-01-05&to=2099-01-07&project=${second}`)).data;
  assert.ok(r.items.some((x) => x.kind === 'event' && x.title === 'Tasting'));
  // It leads a team in one project only: its report rhythm goes there without naming it.
  r = (await self(srv, token, 'report-rhythm', { every: 'weekly' })).data;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal((await srv.api(at('/company', first))).data.company.teams.find((t) => t.lead === b.id).report, 'weekly');
  srv.unhold();
});

test('deleting the first makes the next one the first, and older apps are told', async () => {
  const live = await feed(srv);
  const [first, second] = (await srv.api('/company/list')).data.projects.map((c) => c.id);
  assert.equal((await srv.api(at('/company', first), { method: 'DELETE' })).status, 200);
  await live.wait('project', (d) => d.id === first && d.project === null);
  await live.wait('company', (d) => d.company?.id === second);
  assert.equal((await srv.api('/company')).data.company.id, second);
  // One project again: the file is its record, as an older server reads it.
  assert.equal(JSON.parse(fs.readFileSync(path.join(srv.data, 'company.json'), 'utf8')).id, second);
  live.close();
});

test('the Chief is told each project with its id', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-'));
  const file = path.join(dir, 'company.json');
  fs.writeFileSync(file, JSON.stringify({ projects: [{ id: 'p1', name: 'Fernhill', start: 'x', goal: 'G1' }, { id: 'p2', name: 'Mealwise', start: 'y', goal: 'G2' }, { id: 'p1', name: 'dup', start: 'z' }] }));
  const s = companyLib.create({ file });
  assert.deepEqual(s.list().map((c) => c.id), ['p1', 'p2'], 'a repeated id is read once');
  const note = s.promptNote();
  assert.match(note, /project p1: Fernhill .*project: "p1"/);
  assert.match(note, /project p2: Mealwise .*project: "p2"/);
  assert.match(note, /90-day goal: G2/);
  assert.equal(s.of('p2').read().name, 'Mealwise');
  // A bot in a team of each project is told of both.
  fs.writeFileSync(file, JSON.stringify({ projects: [{ id: 'p1', name: 'Fernhill', start: 'x', teams: [{ id: 't1', name: 'Growth', bots: ['b1'] }] }, { id: 'p2', name: 'Mealwise', start: 'y', teams: [{ id: 't2', name: 'Kitchen', bots: ['b2', 'b1'] }] }] }));
  const told = s.botNote('b1');
  assert.match(told, /You lead team "Growth" in the owner's project "Fernhill"/);
  assert.match(told, /You are on team "Kitchen" in the owner's project "Mealwise"/);
  const todos = s.todoNote('b1');
  assert.match(todos, /Project "Fernhill"/);
  assert.match(todos, /Project "Mealwise"/);
  assert.equal(s.of('gone').read(), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a look is told only what is due by tomorrow or waits for the owner, per running project (#1225)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-due-'));
  const file = path.join(dir, 'company.json');
  const now = new Date(2026, 9, 14, 9, 0); // 14 October, this machine's day
  const started = new Date(2026, 9, 3, 9, 0).toISOString();
  fs.writeFileSync(file, JSON.stringify({ projects: [
    { id: 'p1', name: 'Fernhill', start: 'x', phase: 'running', startedAt: started,
      todos: [
        { id: 'a', text: 'Send the deck', due: '2026-10-14' },
        { id: 'b', text: 'Call the printer', due: '2026-10-11', bot: 'b1' },
        { id: 'c', text: 'Book the venue', due: '2026-10-15' },
        { id: 'd', text: 'Later thing', due: '2026-10-20' },
        { id: 'e', text: 'Done thing', due: '2026-10-13', done: true },
        { id: 'f', text: 'No day' },
      ],
      events: [{ id: 'e1', title: 'Launch call', day: '2026-10-14', time: '15:00' }, { id: 'e2', title: 'Next week', day: '2026-10-21' }],
      plan: { items: [{ text: 'Ship the page' }], approved: false },
      suggestion: { name: 'Pricing Scout', why: 'x', prompt: 'y' } },
    { id: 'p2', name: 'Quiet', start: 'y', phase: 'running', startedAt: started, todos: [{ id: 'z', text: 'Far', due: '2026-12-01' }] },
    { id: 'p3', name: 'Draft', start: 'z', phase: 'setup', todos: [{ id: 'y', text: 'Overdue in setup', due: '2026-10-01' }] },
  ] }));
  const s = companyLib.create({ file, now: () => now });
  const note = s.dueNote((b) => (b === 'b1' ? 'Outreach' : b));
  assert.equal(note.split('\n')[0], 'Project "Fernhill" (day 12 of 90):');
  const lines = note.split('\n').slice(1);
  assert.deepEqual(lines.slice(0, 3), [
    '- To-do, overdue since 2026-10-11: Call the printer (Outreach)',
    '- To-do, due today: Send the deck',
    '- To-do, due tomorrow: Book the venue',
  ], 'the earliest first, a bot\'s named');
  assert.ok(lines.includes('- Event today at 15:00: Launch call'));
  assert.ok(lines.includes('- This week\'s plan waits for the owner\'s OK.'));
  assert.ok(lines.includes('- A suggested bot waits for the owner: Pricing Scout.'));
  assert.doesNotMatch(note, /Later thing|Done thing|No day|Next week/);
  assert.doesNotMatch(note, /Quiet|Draft/, 'a project with nothing due, or not running, says nothing');
  fs.rmSync(dir, { recursive: true, force: true });
});
