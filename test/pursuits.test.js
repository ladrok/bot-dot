// What a bot keeps after in the background (lib/pursuits.js, ADR 381): when a step starts, what makes it wait longer,
// rest or come forward, what it may report, and the projects' goals kept the same way. The clock is the test's.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../lib/pursuits');

const HOUR = 3600e3, DAY = 24 * HOUR;
const HELENA = { name: "Helena's papers", goal: 'Find a document about great-grandmother Helena', missing: 'Any document with her name', known: ['Born about 1910 near Lviv'] };
const FOUND = { result: 'found', what: 'Searched the school archive', found: 'A 1926 school report signed Helena K.', source: 'https://archive.example/1926/7', check: 'Read the scan: the village fits; that it is her is not proven' };

function world(t, over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pursuits-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const w = { dir, t: Date.parse('2026-12-31T08:00:00Z'), wrote: 0, started: [], busy: new Set(), gone: new Set(), left: new Set(), queued: new Set(), halted: [], projects: [], n: 0 };
  w.wrote = w.t;
  const open = () => P.create({ dataDir: dir, now: () => new Date(w.t), lastMessageAt: () => w.wrote, busy: (b) => w.busy.has(b), alive: (b) => !w.gone.has(b), left: (r) => w.left.has(r), projects: () => w.projects, waits: (id) => w.queued.has(id), halt: (r) => w.halted.push(r), log: () => {},
    start: (p, prompt) => { w.started.push({ id: p.id, botId: p.botId, prompt }); return 'started'; }, ...over });
  w.p = open();
  w.reopen = () => { w.p = open(); };
  // A whole step: due, started, logged, ended.
  w.step = (log, end = { status: 'success' }) => {
    const p = w.p.tick();
    if (!p) return null;
    const run = `r${++w.n}`;
    w.p.started({ id: run, pursuit: p.id });
    if (log) w.p.step(p.id, run, log);
    w.p.ended({ id: run, pursuit: p.id, ...end }, { told: log?.result === 'found' && end.status === 'success', ...end });
    return p;
  };
  w.nextIn = (id) => { const x = w.p.all().pursuits.find((y) => y.id === id); return x.nextAt === null ? null : (Date.parse(x.nextAt) - w.t) / DAY; };
  return w;
}

test('it is tried by itself hours later, with what is known and what was tried', (t) => {
  const w = world(t);
  const kept = w.p.add('b1', HELENA, { run: 'chat1' });
  assert.equal(w.p.tick(), null, 'not at once');
  w.t += 3 * HOUR;
  w.step({ result: 'nothing', what: 'Searched the parish registers', next: 'Try the school archives' });
  const { prompt } = w.started[0];
  assert.match(prompt, /great-grandmother Helena/);
  assert.match(prompt, /Born about 1910 near Lviv/);
  w.t += DAY;
  w.step(FOUND);
  assert.match(w.started[1].prompt, /nothing: Searched the parish registers Next: Try the school archives/);
  assert.equal(w.p.list('b1')[0].id, kept.id, 'it goes on until the owner has it');
});

test('steps that bring nothing wait longer, then rest; something new brings it back', (t) => {
  const w = world(t);
  const { id } = w.p.add('b1', HELENA);
  const waits = [];
  w.t += 3 * HOUR;
  for (let i = 0; i < P.REST_AFTER; i++) { w.wrote = w.t; w.step({ result: 'nothing', what: `Way ${i}` }); waits.push(w.nextIn(id)); w.t += (waits.at(-1) || 0) * DAY; }
  assert.deepEqual(waits, [1, 2, 4, 7, null]);
  w.wrote = w.t += 30 * DAY;
  assert.equal(w.p.tick(), null, 'it rests');
  w.p.update(id, 'b1', { known: ['Born about 1910 near Lviv'] });
  assert.equal(w.nextIn(id), null, 'what is known already is nothing new');
  w.p.update(id, 'b1', { known: ['Her maiden name was Kowal'] });
  w.t += HOUR;
  assert.equal(w.p.tick()?.id, id);
  assert.match(w.started.at(-1).prompt, /Kowal/);
});

test('a step its run did not log counts as nothing; one that failed is tried again sooner, and is no empty one', (t) => {
  const w = world(t);
  const { id } = w.p.add('b1', HELENA);
  w.t += 3 * HOUR;
  w.step(null, { status: 'error' });
  assert.equal(w.nextIn(id), 3 / 24);
  w.t += 3 * HOUR;
  w.step(null);
  assert.equal(w.nextIn(id), 1);
});

test('only a finding logged in the same run, with its source and its check, may be reported, and never twice', (t) => {
  const w = world(t);
  const { id } = w.p.add('b1', HELENA);
  w.t += 3 * HOUR;
  w.p.tick();
  assert.throws(() => w.p.step(id, 'r1', FOUND), /Only the run botdot started/);
  w.p.started({ id: 'r1', pursuit: id });
  assert.equal(w.p.mayReport(id, 'r1'), false);
  assert.throws(() => w.p.step(id, 'r1', { ...FOUND, check: '' }), /A finding needs/);
  w.p.step(id, 'r1', { result: 'progress', what: 'Found a list of schools' });
  assert.equal(w.p.mayReport(id, 'r1'), false);
  w.p.step(id, 'r1', FOUND);
  assert.equal(w.p.mayReport(id, 'r1'), true);
  assert.equal(w.p.mayReport(id, 'r2'), false);
  w.p.ended({ id: 'r1', pursuit: id, status: 'success' }, { told: true });
  w.t += DAY;
  w.p.tick();
  w.p.started({ id: 'r2', pursuit: id });
  assert.throws(() => w.p.step(id, 'r2', { ...FOUND, found: 'The 1926 school report signed Helena K.' }), /The owner was told that already on 2026-12-31/);
  w.p.step(id, 'r2', { ...FOUND, found: 'Her marriage record of 1931, with both parents named', source: 'https://archive.example/1931/2', done: true });
  w.p.ended({ id: 'r2', pursuit: id, status: 'success' }, { told: true });
  assert.deepEqual(w.p.list('b1'), [], 'done: it ends');
});

test('a question only the owner can answer rests it until they do', (t) => {
  const w = world(t);
  const { id } = w.p.add('b1', HELENA);
  w.t += 3 * HOUR;
  w.step({ result: 'nothing', what: 'Searched by surname' }, { status: 'success', asked: 'Was she ever married?' });
  assert.equal(w.nextIn(id), null);
  w.p.update(id, 'b1', { known: ['Never married'] });
  w.t += HOUR;
  w.p.tick();
  assert.match(w.started.at(-1).prompt, /Asked the owner: Was she ever married\?/, 'and it does not ask that again');
});

test('a finding the owner never got is no old news: its run failed, or ended without telling them', (t) => {
  const w = world(t);
  const { id } = w.p.add('b1', HELENA);
  w.t += 3 * HOUR;
  w.step({ ...FOUND, done: true }, { status: 'error' });
  w.t += 3 * HOUR;
  w.step({ ...FOUND, done: true }, { status: 'success', told: false });
  assert.equal(w.p.list('b1')[0].id, id, 'not over while they do not know');
  w.t += DAY;
  w.step({ ...FOUND, done: true });
  assert.match(w.started.at(-1).prompt, /The owner was not told yet/);
  assert.deepEqual(w.p.list('b1'), []);
});

test('a run that carries on after it was cut off has what that one logged, and tells it once', (t) => {
  const w = world(t);
  const { id } = w.p.add('b1', HELENA);
  w.t += 3 * HOUR;
  w.p.tick();
  w.p.started({ id: 'r1', pursuit: id });
  w.p.step(id, 'r1', FOUND);
  w.p.ended({ id: 'r1', pursuit: id, status: 'interrupted' });
  w.p.started({ id: 'r2', pursuit: id, continues: 'r1' });
  assert.equal(w.p.mayReport(id, 'r2'), true);
  w.p.ended({ id: 'r2', pursuit: id, status: 'success' }, { told: true });
  w.p.started({ id: 'r2b', pursuit: id, continues: 'r2' });
  assert.equal(w.p.mayReport(id, 'r2b'), false, 'told: a run that carries on after it does not tell it again');
  w.p.ended({ id: 'r2b', pursuit: id, status: 'success' });
  w.t += DAY;
  w.p.tick();
  w.p.started({ id: 'r3', pursuit: id });
  assert.throws(() => w.p.step(id, 'r3', FOUND), /was told that already/);
});

test('stopped or turned off, a step that goes on ends and one that waits its turn does not start', (t) => {
  const w = world(t);
  const { id } = w.p.add('b1', HELENA);
  w.t += 3 * HOUR;
  w.p.tick();
  assert.equal(w.p.wanted(id), true);
  w.p.started({ id: 'r1', pursuit: id });
  w.p.setOff(true);
  assert.deepEqual([w.halted, w.p.wanted(id)], [['r1'], false]);
  w.p.setOff(false);
  w.p.stop(id, 'b1');
  assert.deepEqual([w.halted, w.p.wanted(id)], [['r1', 'r1'], false]);
});

test('a step its queue dropped blocks nothing', (t) => {
  const w = world(t);
  const { id } = w.p.add('b1', HELENA);
  w.t += 3 * HOUR;
  w.p.tick();
  w.queued.add(id);
  w.t += 4 * HOUR;
  assert.equal(w.p.tick(), null, 'it waits its turn');
  w.queued.clear();
  assert.equal(w.p.tick(), null);
  w.t += 3 * HOUR;
  assert.equal(w.p.tick()?.id, id);
});

test('what a step may ask of botdot is named; anything else is refused', () => {
  for (const [route, action] of [['notify'], ['recall'], ['pursuits', 'step'], ['watches', 'list'], ['project-files', 'read']]) assert.equal(P.stepRefuses(route, action), false, `${route} ${action}`);
  for (const [route, action] of [['reminders', 'add'], ['reminders'], ['watches', 'add'], ['jobs', 'add'], ['pursuits'], ['ask'], ['message'], ['hands', 'add'], ['constructor'], ['a-new-one']]) assert.equal(P.stepRefuses(route, action), true, `${route} ${action}`);
  assert.deepEqual([P.stepRefusesVault('http'), P.stepRefusesVault('http', 'post'), P.stepRefusesVault('request'), P.stepRefusesVault('type'), P.stepRefusesVault('computer', 'GET', 'go')], [false, true, true, false, true]);
});

test('one step at a time, a few a day, none for a bot at work and none while the owner is away', (t) => {
  const w = world(t);
  for (const b of ['b1', 'b2', 'b3', 'b4', 'b5', 'b6']) w.p.add(b, HELENA);
  w.t += 3 * HOUR;
  w.busy.add('b1');
  assert.equal(w.p.tick().botId, 'b2');
  w.queued.add(w.started[0].id);
  assert.equal(w.p.tick(), null, 'while one goes on');
  w.p.started({ id: 'x', pursuit: w.started[0].id });
  w.p.ended({ id: 'x', pursuit: w.started[0].id, status: 'success' });
  let n = 1;
  while (w.step({ result: 'nothing', what: 'x' })) n++;
  assert.equal(n, P.RUNS_A_DAY);
  w.busy.clear();
  w.t = w.wrote + (P.IDLE_DAYS + 1) * DAY;
  assert.equal(w.p.tick(), null, 'the owner wrote nothing for a week');
  w.wrote = w.t;
  w.p.setOff(true);
  assert.equal(w.p.tick(), null, 'off');
  w.p.setOff(false);
  assert.ok(w.p.tick());
});

test('kept on disk; a run that is never heard of again, a deleted bot and a forgotten chat leave nothing behind', (t) => {
  const w = world(t);
  const { id } = w.p.add('b1', HELENA, { run: 'chat1' });
  w.p.add('b2', { ...HELENA, goal: 'Find a cheaper flat' }, { run: 'chat2' });
  w.t += 3 * HOUR;
  w.p.tick();
  w.p.started({ id: 'r1', pursuit: id });
  w.reopen();
  assert.equal(w.p.tick(), null, 'its run may still go on');
  w.t += 7 * HOUR;
  w.p.tick();
  assert.ok(w.p.all().pursuits.find((p) => p.id === id), 'still kept');
  w.gone.add('b2');
  w.left.add('chat1');
  w.p.tick();
  assert.deepEqual(w.p.all().pursuits, []);
  assert.doesNotMatch(fs.readFileSync(path.join(w.dir, 'pursuits.json'), 'utf8'), /Helena|Lviv/);
});

test('a bot keeps a few, the same goal once, and only its own', (t) => {
  const w = world(t);
  const a = w.p.add('b1', HELENA);
  assert.equal(w.p.add('b1', { ...HELENA, known: ['A teacher'] }).id, a.id);
  for (let i = 1; i < P.MAX_PER_BOT; i++) w.p.add('b1', { goal: `Goal ${i}`, missing: 'x' });
  assert.throws(() => w.p.add('b1', { goal: 'One more', missing: 'x' }), /at most/);
  assert.throws(() => w.p.update(a.id, 'b2', { close: true }), /Nothing is kept/);
  assert.throws(() => w.p.add('b2', { goal: 'No gap named' }), /missing/);
  w.p.update(a.id, 'b1', { close: true });
  assert.match(w.p.note('b1'), /Goal 1/);
  assert.doesNotMatch(w.p.note('b1'), /Helena/);
});

const project = (over = {}) => ({ id: 'c1', name: 'Shop', phase: 'running', goal: 'Sell 100 mugs', objectives: [{ id: 'o1', name: 'Mugs sold', target: 100, current: 3 }], teams: [{ id: 't1', bots: ['b1', 'b2'], lead: 'b1' }], todos: [], decisions: [], ...over });

test("a running project's goals are pursued by its bots in turn, at most a step a day, and stop for good when closed", (t) => {
  const w = world(t);
  w.projects = P.projectsOf([project()]);
  w.p.tick();
  assert.deepEqual(w.p.list('b1'), [], 'no chip: nobody set it');
  const by = [];
  for (let i = 0; i < 3; i++) { w.t += DAY; w.wrote = w.t; by.push(w.step({ result: 'progress', what: `Step ${i}` }).botId); }
  assert.deepEqual(by, ['b1', 'b2', 'b1']);
  assert.match(w.started[1].prompt, /Mugs sold: 3 of 100/);
  assert.match(w.started[1].prompt, /progress: Step 0/, "a bot reads the other's steps");
  assert.throws(() => w.p.update('pc1', 'b9', { close: true }), /Nothing is kept/, 'a bot outside the project does not end it');
  w.p.update('pc1', 'b2', { close: true });
  w.projects = P.projectsOf([project({ archived: true })]);
  w.p.tick();
  w.projects = P.projectsOf([project({ goal: 'Sell 500 mugs' })]);
  w.wrote = w.t += 2 * DAY;
  assert.equal(w.p.tick(), null);
  w.p.update('pc1', 'b1', { resume: true });
  w.t += DAY;
  assert.equal(w.p.tick()?.project, 'c1');
});

test("a project's goal that changed brings its next step forward; a question of its bot's does not end it", (t) => {
  const w = world(t);
  w.projects = P.projectsOf([project()]);
  w.p.tick();
  w.t += DAY;
  w.step({ result: 'nothing', what: 'x' }, { status: 'success', asked: 'Which shop?' });
  assert.equal(w.nextIn('pc1'), 3);
  w.projects = P.projectsOf([project({ goal: 'Sell 500 mugs' })]);
  w.p.tick();
  assert.equal(w.nextIn('pc1'), 1 / 24);
});

test('a project with no open goal, archived or not started has nothing to pursue; a bot\'s own to-do is nothing new', () => {
  assert.ok(P.projectsOf([project({ archived: true }), project({ phase: 'setup' }), project({ objectives: [{ id: 'o', name: 'x', target: 1, current: 1 }] })]).every((c) => !c.open));
  const key = (c) => P.projectsOf([c])[0].key;
  assert.equal(key(project()), key(project({ todos: [{ id: 'x', by: 'b1' }] })));
  assert.notEqual(key(project()), key(project({ todos: [{ id: 'x', by: 'you' }] })));
  assert.equal(key(project()), key(project({ objectives: [{ id: 'o1', name: 'Mugs sold', target: 100, current: 50 }] })), 'a number that moved is no new wish');
});
