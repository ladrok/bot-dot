// refresh() runs once at a time (#1066): a refresh asked for while one is under way runs once more after it, however
// many asked, each caller is answered when the one that read its change is done, and an answer older than a later
// read is dropped. The page's own refresh, cut out of public/app.js, against a stand-in api whose answers wait.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { cut } = require('./web-page');

function page() {
  const asked = [];
  const pending = [];
  // Each request waits until the test lets it answer: { path, answer(value) }.
  const api = (path) => new Promise((resolve) => { asked.push(path); pending.push({ path, answer: resolve }); });
  const drawn = { renders: 0, needs: 0 };
  const state = { features: ['x'], view: 'chief' };
  const ctx = vm.createContext({
    state, api, Date, Promise, Array, Object, console: { warn() {} },
    fresh: { check() {} }, loadSkillLib: () => Promise.resolve(), loadMentionPages() {}, loadMentionProjects() {}, loadGroups: () => Promise.resolve([]),
    Unread: { count: () => 0 }, takeChiefName: () => false, openingLines: { sync() {} }, OpeningLine: { ofRun: () => '' }, chiefTurns: new Map(),
    report: { shown: () => null }, Figure: { saw() {} }, redrawMarks() {}, showJobApprovals() {}, MEMORY_WAITS: '/memory/waits',
    showNeeds: () => { drawn.needs++; }, renderContacts() {}, render: () => { drawn.renders++; },
  });
  vm.runInContext(`${cut('// ---------- data ----------', 'function render()')} this.refresh = refresh;`, ctx);
  // Answer every request that waits: the lists, then (a tick later) what is read after them.
  const answerAll = async (tag, rounds = 5) => {
    for (let i = 0; i < rounds; i++) {
      for (const p of pending.splice(0)) {
        p.answer(p.path === '/bots' ? [{ id: tag }] : p.path === '/chief' ? { chats: [], busy: false } : p.path === '/asks?vault-switch=1&vault-remove=1&vault-save=1&vault-file=1&override=1&chief-action=1&room-tool=1&room-post=1&computer-step=1&connect-app=1&update=1' ? [tag] : p.path.startsWith('/runs') ? [] : {});
      }
      await new Promise((r) => setImmediate(r));
    }
  };
  return { ctx, state, asked, pending, drawn, answerAll };
}

test('web: a refresh asked for while one is under way runs once after it, and every caller waits for that one (#1066)', async () => {
  const p = page();
  const first = p.ctx.refresh();
  await new Promise((r) => setImmediate(r));
  const lists = p.asked.filter((x) => x === '/bots').length;
  assert.equal(lists, 1);
  // Three more while it reads: none starts now.
  const more = [p.ctx.refresh(), p.ctx.refresh(), p.ctx.refresh()];
  await new Promise((r) => setImmediate(r));
  assert.equal(p.asked.filter((x) => x === '/bots').length, 1, 'no second read while one is under way');
  let answered = 0;
  more.forEach((m) => m.then(() => answered++));
  await p.answerAll('one', 1); // the first read's lists only
  await first;
  assert.equal(p.state.bots[0].id, 'one');
  assert.equal(answered, 0, 'those asked later wait for the read after theirs');
  assert.equal(p.asked.filter((x) => x === '/bots').length, 2, 'one more read for all three');
  await p.answerAll('two');
  await Promise.all(more);
  assert.equal(answered, 3);
  assert.equal(p.state.bots[0].id, 'two');
  assert.equal(p.asked.filter((x) => x === '/bots').length, 2, 'and no third');
  // With none under way, a refresh reads at once.
  const again = p.ctx.refresh();
  await new Promise((r) => setImmediate(r));
  assert.equal(p.asked.filter((x) => x === '/bots').length, 3);
  await p.answerAll('three');
  await again;
});

test('web: an answer read after the lists that comes after a later refresh began is dropped (#1066)', async () => {
  const p = page();
  const asks = '/asks?vault-switch=1&vault-remove=1&vault-save=1&vault-file=1&override=1&chief-action=1&room-tool=1&room-post=1&computer-step=1&connect-app=1&update=1';
  const first = p.ctx.refresh();
  await new Promise((r) => setImmediate(r));
  // The lists answer; its asks are asked and wait.
  for (const q of p.pending.splice(0)) q.answer(q.path === '/chief' ? { chats: [], busy: false } : q.path.startsWith('/runs') ? [] : [{ id: 'one' }]);
  await first;
  const slow = p.pending.find((q) => q.path === asks);
  assert.ok(slow, 'its asks are read after the lists');
  p.pending.splice(p.pending.indexOf(slow), 1);
  // A later refresh reads all and answers first.
  const second = p.ctx.refresh();
  await p.answerAll('new');
  await second;
  assert.deepEqual([...p.state.asks], ['new']);
  slow.answer(['old']);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([...p.state.asks], ['new'], 'the older answer does not draw what was already read anew');
});

test('web: a read that hangs holds the others back for 30 s at most (#1066)', async () => {
  const p = page();
  let now = 1_000_000;
  p.ctx.Date = { now: () => now };
  const hung = p.ctx.refresh();
  await new Promise((r) => setImmediate(r));
  const waiting = p.ctx.refresh();
  let answered = false;
  waiting.then(() => { answered = true; });
  p.pending.splice(0); // never answered
  now += 31_000;
  const next = p.ctx.refresh();
  await new Promise((r) => setImmediate(r));
  assert.equal(p.asked.filter((x) => x === '/bots').length, 2, 'a new read starts');
  await p.answerAll('fresh');
  await next;
  await new Promise((r) => setImmediate(r));
  assert.equal(answered, true, 'and answers who waited behind the one that hung');
  assert.equal(p.state.bots[0].id, 'fresh');
  void hung;
});

// A refresh reads the two views of the same history through the server's paging interface.
async function history(rows, { groups = true, rejectGroups = false } = {}) {
  const { ctx, state, answerAll } = page();
  if (groups) state.features.push('groups');
  if (groups === null) {
    state.features = [];
    ctx.loadFeatures = async () => { state.features = ['groups']; };
    ctx.syncRead = () => {};
  }
  vm.runInContext(cut("function activityRuns()", "function activityRows("), ctx);
  const api = ctx.api;
  const reads = [];
  ctx.api = async (path) => {
    if (!path.startsWith('/runs?')) return api(path);
    const query = new URL(path, 'http://localhost').searchParams;
    reads.push(path);
    if (query.has('groups') && rejectGroups) throw new Error('Unsupported request');
    const list = query.has('groups') ? rows : rows.filter((r) => !r.groupId);
    const start = query.has('before') ? list.findIndex((r) => r.id === query.get('before')) + 1 : 0;
    return list.slice(start, start + Number(query.get('limit')));
  };
  const done = ctx.refresh();
  await answerAll('test');
  await done;
  return { reads, waitingFor: state.runs[0]?.waitingFor, own: Array.from(state.runs, r => r.id), activity: Array.from(ctx.activityRuns(), r => r.id) };
}

test("a full page of bot chats supplies both the list and Activity in one read", async () => {
  const rows = Array.from({ length: 201 }, (_, n) => ({ id: String(n), startedAt: new Date(500 - n).toISOString() }));
  rows[0].waitingFor = 'ok';
  const { reads, own, activity, waitingFor } = await history(rows);
  assert.equal(waitingFor, 'ok', 'refresh keeps the live waiting line');
  assert.equal(reads.length, 1);
  assert.equal(own.length, 200);
  assert.equal(own[199], '199');
  assert.deepEqual(activity, own);
});

test('a busy group cannot crowd direct replies out of a bot chat', async () => {
  const groups = Array.from({ length: 205 }, (_, n) => ({ id: 'g' + n, groupId: 'team', startedAt: new Date(500 - n).toISOString() }));
  const bot = { id: 'bot', startedAt: new Date(10).toISOString() };
  const full = await history([...groups, bot]);
  assert.deepEqual(full.own, ['bot']);
  assert.equal(full.activity.length, 201);
  assert.deepEqual(full.activity.slice(-2), ['g199', 'bot']);
  const mixed = await history([groups[0], { id: 'one', startedAt: new Date(499).toISOString() }, ...groups.slice(2), bot]);
  assert.deepEqual(mixed.own, ['one', 'bot']);
  assert.equal(mixed.activity.length, 201);
  assert.deepEqual(mixed.activity.slice(0, 3), ['g0', 'one', 'g2']);
  const short = await history([groups[0], bot]);
  assert.equal(short.reads.length, 1);
  assert.deepEqual(short.own, ['bot']);
  assert.deepEqual(short.activity, ['g0', 'bot']);
});

test('older servers and a failed Activity read still supply direct chat history', async () => {
  for (const options of [{ groups: false }, { rejectGroups: true }]) {
    const { own, activity, reads } = await history([{ id: 'a' }], options);
    assert.deepEqual(own, ['a']);
    assert.deepEqual(activity, ['a']);
    assert.equal(reads.length, options.groups === false ? 1 : 2);
  }
});

test('Activity includes group replies even when features are learned after the first refresh', async () => {
  const { activity } = await history([{ id: 'group-reply', groupId: 'team' }], { groups: null });
  assert.deepEqual(activity, ['group-reply']);
});

test('a slow group list never holds the bot list or replaces a later refresh', async () => {
  const p = page();
  let release;
  p.ctx.loadGroups = () => new Promise(resolve => { release = resolve; });
  const first = p.ctx.refresh();
  await p.answerAll('old');
  assert.equal(p.state.bots?.[0].id, 'old');
  await first;
  p.ctx.loadGroups = async () => [{ id: 'new' }];
  const next = p.ctx.refresh();
  await p.answerAll('new');
  await next;
  release([{ id: 'old' }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.state.groups[0].id, 'new');
  assert.equal(p.state.bots[0].id, 'new');
});

test('a group opened directly starts reporting once its delayed row can draw', async () => {
  const p = page();
  let release;
  const reports = [];
  p.ctx.loadGroups = () => new Promise(resolve => { release = resolve; });
  p.ctx.syncRead = () => reports.push(p.state.groups[0].id);
  const first = p.ctx.refresh();
  await p.answerAll('bots');
  await first;
  Object.assign(p.state, { view: 'group', groupId: 'team' });
  assert.deepEqual(reports, []);
  release([{ id: 'team' }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reports, ['team']);
});
