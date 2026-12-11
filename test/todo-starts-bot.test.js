// The owner's dated item for a bot starts that bot on its day (ADR 190, #1118): once for its due day, outside the
// quiet hours, and never for an item the Chief or a bot added (ADR 115).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { startServer, makeBot, writeData, waitFor, serverDay, heldRun, self } = require('./helpers');

let srv; let mine; let theirs; let old; let mover;
before(async () => {
  srv = await startServer({ env: { BOT_DOT_COMPANY_EVERY_MS: '300', BOT_DOT_LEAD_DELAY_MS: 'off' } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
  mine = await makeBot(srv, { name: 'Due Bot', emoji: '📅' });
  theirs = await makeBot(srv, { name: 'Chief Item Bot', emoji: '🗂' });
  old = await makeBot(srv, { name: 'Old Item Bot', emoji: '🗃' });
  mover = await makeBot(srv, { name: 'Mover Bot', emoji: '🚚' });
  assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'A planner for busy parents' } })).status, 201);
  const c = (await srv.api('/company')).data.company;
  const day = serverDay();
  writeData(path.join(srv.data, 'company.json'), {
    ...c, name: 'Fernhill', phase: 'running', startedAt: new Date().toISOString(),
    teams: [{ id: 't1', name: 'Growth', bots: [mine.id, theirs.id, old.id, mover.id], lead: mine.id }],
    todos: [
      { id: 'due1', text: 'Send the weekly numbers', bot: mine.id, due: day, by: 'you', done: false, at: new Date().toISOString() },
      { id: 'chief1', text: 'Tidy the board', bot: theirs.id, due: day, by: 'chief', done: false, at: new Date().toISOString() },
      { id: 'old1', text: 'Something from last month', bot: old.id, due: '2026-01-05', by: 'you', done: false, at: new Date().toISOString() },
      // The owner's items that others will re-date, reassign or give a repeat (#1870).
      { id: 'later1', text: 'Redate by Chief', bot: mine.id, due: '2099-01-01', by: 'you', done: false, at: new Date().toISOString() },
      { id: 'later2', text: 'Redate by bot', bot: mine.id, due: '2099-01-01', by: 'you', done: false, at: new Date().toISOString() },
      // Due today and not started, for a bot that is gone (so the sweep leaves it): reassigned, it must not start.
      { id: 'away1', text: 'Reassign me', bot: 'gone-bot', due: day, by: 'you', done: false, at: new Date().toISOString() },
      { id: 'toggle1', text: 'Toggle me', bot: mine.id, due: day, started: day, by: 'you', done: false, at: new Date().toISOString() },
      { id: 'trip1', text: 'Round trip', bot: old.id, due: '2099-01-01', by: 'you', done: false, at: new Date().toISOString() },
      { id: 'undated1', text: 'Repeat me', bot: mine.id, by: 'you', done: false, at: new Date().toISOString() },
      // The owner edits it in place (#1882): another bot, a later day, today.
      { id: 'edit1', text: 'Edited in place', bot: old.id, due: '2099-03-03', by: 'you', done: false, at: new Date().toISOString() },
    ],
  });
});
after(() => srv.stop());

// The runs of a bot on an item: a lead's own question (ADR 118) is not one.
const runsOf = async (bot) => (await srv.api(`/runs?botId=${bot.id}`)).data.filter((r) => /Send the weekly numbers|Tidy the board|Something from last month/.test(r.prompt || ''));
const item = async (id) => (await srv.api('/company')).data.company.todos.find((t) => t.id === id);

test("the owner's item due today starts its bot once, as the owner's message", async () => {
  const runs = await waitFor(async () => { const r = await runsOf(mine); return r.length ? r : null; }, { what: 'the bot started on its item' });
  assert.equal(runs.length, 1);
  assert.match(runs[0].prompt, /Send the weekly numbers/);
  assert.equal((await item('due1')).started, serverDay());
  await new Promise((r) => setTimeout(r, 1200)); // a few more rounds
  assert.equal((await runsOf(mine)).length, 1, 'once for its day');
});

test("the Chief's item and an old one start nothing", async () => {
  assert.equal((await runsOf(theirs)).length, 0);
  assert.equal((await runsOf(old)).length, 0);
  assert.equal((await item('chief1')).started, undefined);
});

// ---------- #1870: what someone else re-dates, reassigns or repeats is not the owner's start ----------

const yesterday = () => new Date(new Date(`${serverDay()}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
const runsOn = async (bot, text) => (await srv.api(`/runs?botId=${bot.id}`)).data.filter((r) => (r.prompt || '').includes(text));
const quiet = (ms = 1500) => new Promise((r) => setTimeout(r, ms)); // a few rounds of the sweep

test("the Chief moves the owner's later item to today: no run, and it counts as started that day", async () => {
  const r = await srv.asChief('/company/todos/later1', { method: 'PUT', body: { due: serverDay() } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await quiet();
  assert.equal((await runsOn(mine, 'Redate by Chief')).length, 0);
  const t = await item('later1');
  assert.equal(t.due, serverDay());
  assert.equal(t.started, t.due);
  assert.equal(t.by, 'you');
});

test("the Chief moves it to today, the owner moves it away and back: the owner's move starts it", async () => {
  const r = await srv.asChief('/company/todos/trip1', { method: 'PUT', body: { due: serverDay() } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await item('trip1')).started, serverDay());
  assert.equal((await srv.api('/company/todos/trip1', { method: 'PUT', body: { due: '2099-02-02' } })).status, 200);
  assert.equal((await item('trip1')).started, undefined, "the owner's own move clears the Chief's mark");
  assert.equal((await srv.api('/company/todos/trip1', { method: 'PUT', body: { due: serverDay() } })).status, 200);
  const runs = await waitFor(async () => { const x = await runsOn(old, 'Round trip'); return x.length ? x : null; }, { what: 'the bot started on the owner\'s move' });
  assert.equal(runs.length, 1);
  assert.equal((await item('trip1')).started, serverDay());
});

test("the Chief reassigns the owner's item that is due today and not yet started: no run", async () => {
  const r = await srv.asChief('/company/todos/away1', { method: 'PUT', body: { bot: theirs.id } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await quiet();
  assert.equal((await runsOn(theirs, 'Reassign me')).length, 0);
  assert.equal((await item('away1')).started, serverDay());
});

test("the Chief gives a repeat to the owner's undated item for a bot: no run (the repeat makes it due today)", async () => {
  const r = await srv.asChief('/company/todos/undated1', { method: 'PUT', body: { repeat: { every: 'day' } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await quiet();
  assert.equal((await runsOn(mine, 'Repeat me')).length, 0);
  const t = await item('undated1');
  assert.equal(t.due, serverDay());
  assert.equal(t.started, t.due);
});

test('the owner re-dates it afterwards: it starts, once', async () => {
  const r = await srv.api('/company/todos/undated1', { method: 'PUT', body: { due: yesterday(), repeat: null } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const runs = await waitFor(async () => { const x = await runsOn(mine, 'Repeat me'); return x.length ? x : null; }, { what: 'the owner\'s own move starting the bot' });
  await quiet();
  assert.equal((await runsOn(mine, 'Repeat me')).length, runs.length);
  assert.equal(runs.length, 1);
  assert.equal((await item('undated1')).started, yesterday());
});

test("a bot moves, toggles and reassigns the owner's items: no run (POST /api/self/session/todos)", async () => {
  const { token } = await heldRun(srv, mover, 'Hold on.');
  try {
    const todo = (body) => self(srv, token, 'todos', { action: 'set', ...body });
    // A later item moved to today.
    let r = (await todo({ id: 'later2', due: serverDay() })).data;
    assert.equal(r.ok, true, JSON.stringify(r));
    // A today/yesterday/today toggle on an item already started today.
    for (const due of [yesterday(), serverDay(), yesterday(), serverDay()]) assert.equal((await todo({ id: 'toggle1', due })).data.ok, true);
    // Reassigned to another bot.
    r = (await todo({ id: 'later2', assignee: 'Chief Item Bot' })).data;
    assert.equal(r.ok, true, JSON.stringify(r));
    await quiet();
    assert.equal((await runsOn(mine, 'Redate by bot')).length, 0);
    assert.equal((await runsOn(theirs, 'Redate by bot')).length, 0);
    assert.equal((await runsOn(mine, 'Toggle me')).length, 0);
    for (const id of ['later2', 'toggle1']) { const t = await item(id); assert.equal(t.started, t.due, id); }
  } finally { srv.unhold(); }
});

// ---------- #1882: the owner's edit of an item in place is the owner's own move ----------

test("the owner edits an item in place: the words alone start nothing, a move to today starts its bot, once", async () => {
  assert.equal((await srv.api('/company/todos/edit1', { method: 'PUT', body: { text: 'Edited in place, with a fix' } })).status, 200);
  await quiet();
  assert.equal((await runsOn(old, 'Edited in place')).length, 0, 'a typo starts nothing');
  // The sweep runs every 300 ms and starts the bot on the item the moment it is due today, which sets `started`:
  // between the PUT and the read below it can already have run. srv.hold() holds the bots' runs, not the sweep;
  // what holds the sweep is the owner's quiet hours (startDueTodos does nothing in them), here the current and the
  // next hour, until the mark has been read.
  const hour = new Date().getUTCHours(); // the server runs in UTC (test/helpers.js)
  const quietNow = { start: hour, end: (hour + 2) % 24 };
  assert.equal((await srv.api('/settings/quiet-hours', { method: 'PUT', body: quietNow })).status, 200);
  try {
    const r = await srv.api('/company/todos/edit1', { method: 'PUT', body: { due: serverDay() } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    await quiet(); // a few rounds of the sweep, which start nothing in the quiet hours
    assert.equal((await runsOn(old, 'Edited in place')).length, 0);
    assert.equal((await item('edit1')).started, undefined, "the owner's move clears the mark, so the next look starts it");
  } finally {
    assert.equal((await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } })).status, 200);
  }
  const runs = await waitFor(async () => { const x = await runsOn(old, 'Edited in place'); return x.length ? x : null; }, { what: 'the bot started on the item the owner moved to today' });
  assert.equal(runs.length, 1);
  await quiet();
  assert.equal((await runsOn(old, 'Edited in place')).length, 1, 'once for its day');
  assert.equal((await item('edit1')).by, 'you', 'the edit is the owner\'s and keeps who added it');
});
