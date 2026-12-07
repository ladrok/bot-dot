// The list of runs between two days (#1927, docs/decisions/2026-12-07-the-long-hand-off-look-reads-90-days.md): what the
// long hand-off look reads to see what comes back every month. GET /api/runs?from=&to= and the Chief's list_runs tool.
// Days are the owner's (the time zone of their quiet hours), both ends included, and reading them changes nothing.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, waitFor } = require('./helpers');
const { rpcClient } = require('./memory-helpers');

let srv, chiefEnv;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-between-'));
const BOTS = { a: 'bot-invoices', b: 'bot-reports' };
const RUNS = [
  ['r-sep-30', 'a', '2026-09-30T21:30:00.000Z'], // 23:30 on 30 September in Warsaw
  ['r-oct-01', 'a', '2026-09-30T22:30:00.000Z'], // 00:30 on 1 October in Warsaw (UTC+2 until 25 October)
  ['r-oct-15', 'b', '2026-10-15T08:00:00.000Z'],
  ['r-nov-01', 'a', '2026-10-31T23:30:00.000Z'], // 00:30 on 1 November in Warsaw (UTC+1)
  ['r-nov-30', 'a', '2026-11-30T22:59:00.000Z'], // 23:59 on 30 November in Warsaw
  ['r-dec-01', 'b', '2026-11-30T23:00:00.000Z'], // 00:00 on 1 December in Warsaw
];
const ids = (list) => list.map((r) => r.id);

before(async () => {
  fs.mkdirSync(path.join(dir, 'data', 'runs'), { recursive: true });
  for (const [id, who, startedAt] of RUNS) {
    fs.writeFileSync(path.join(dir, 'data', 'runs', `${id}.json`), JSON.stringify({ id, botId: BOTS[who], botName: who === 'a' ? 'Invoices' : 'Reports', kind: 'ai', trigger: 'schedule', status: 'success', prompt: 'p', customPrompt: true, startedAt, endedAt: startedAt, result: `Result ${id}`, error: null, notificationAudience: 'owner' }));
  }
  srv = await startServer({ dir });
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { quietHours: { start: 22, end: 7, timeZone: 'Europe/Warsaw' } } })).status, 200);
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Start the tools' } });
  chiefEnv = (await srv.nextRun((x) => x.botdot)).botdot.env;
  await waitFor(async () => { const c = (await srv.api(`/chief/chats/${chat.id}`)).data; return !c.busy ? c : null; }, { what: 'the Chief reply to finish' });
});
after(async () => { await srv?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test('GET /runs between two days returns the runs of those owner days, both ends in, newest first', async () => {
  const get = async (q) => ids((await srv.api(`/runs?${q}`)).data);
  assert.deepEqual(await get('from=2026-10-01&to=2026-10-31'), ['r-oct-15', 'r-oct-01'], 'the owner\'s day, not UTC: 23:30 on 30 September is not October, 00:30 on 1 November is not October');
  assert.deepEqual(await get('from=2026-11-01&to=2026-11-30'), ['r-nov-30', 'r-nov-01']);
  assert.deepEqual(await get('from=2026-10-15&to=2026-10-15'), ['r-oct-15'], 'one day');
  assert.deepEqual(await get('from=2026-11-01'), ['r-dec-01', 'r-nov-30', 'r-nov-01'], 'no last day: up to now');
  assert.deepEqual(await get('to=2026-09-30'), ['r-sep-30'], 'no first day: from the start');
  assert.deepEqual(await get('from=2026-10-01&to=2026-11-30&botId=bot-reports'), ['r-oct-15'], 'one bot');
  assert.deepEqual(await get('from=2026-10-01&to=2026-11-30&limit=2'), ['r-nov-30', 'r-nov-01'], 'a limit still counts');
  assert.deepEqual(await get('from=2026-10-01&to=2026-11-30&limit=2&before=r-nov-30'), ['r-nov-01', 'r-oct-15'], 'the page after a run');
  assert.deepEqual(await get(''), ['r-dec-01', 'r-nov-30', 'r-nov-01', 'r-oct-15', 'r-oct-01', 'r-sep-30'], 'without days, as it was');
});

test('GET /runs refuses a day that is no day, or a first day after the last, in the language of the request', async () => {
  for (const q of ['from=yesterday', 'to=2026-13-01', 'from=2026-02-30', 'from=2026-10-01&to=', 'from=2026-11-01&to=2026-10-01', 'from=26-10-01']) {
    const r = await srv.api(`/runs?${q}`);
    assert.equal(r.status, 400, q);
    assert.match(r.data.error, /^Give from and to as days like 2026-10-01/, q);
  }
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { language: 'pl' } })).status, 200);
  try {
    const pl = await srv.api('/runs?from=yesterday');
    assert.equal(pl.status, 400);
    assert.match(pl.data.error, /2026-10-01/);
    assert.doesNotMatch(pl.data.error, /^Give from and to/, 'translated');
  } finally { await srv.api('/settings', { method: 'PUT', body: { language: 'en' } }); }
});

test('the Chief\'s list_runs takes a first and a last day and a bot, in a look as in a turn, and changes nothing', async (t) => {
  const before = fs.readdirSync(path.join(dir, 'data', 'runs')).sort();
  const turn = rpcClient(t, 'mcp-server.js', chiefEnv);
  const look = rpcClient(t, 'mcp-server.js', { ...chiefEnv, BOT_DOT_LOOK: '1' });
  for (const client of [turn, look]) {
    await client.request('initialize', { protocolVersion: '2025-06-18' });
    const tool = (await client.request('tools/list')).tools.find((x) => x.name === 'list_runs');
    assert.ok(tool, 'offered');
    assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ['botId', 'from', 'limit', 'to']);
    assert.match(tool.description, /first and last day/i);
    assert.deepEqual((await client.json('list_runs', { from: '2026-10-01', to: '2026-11-30' })).map((r) => r.id), ['r-nov-30', 'r-nov-01', 'r-oct-15', 'r-oct-01']);
    assert.deepEqual((await client.json('list_runs', { from: '2026-10-01', to: '2026-11-30', botId: 'bot-reports' })).map((r) => r.id), ['r-oct-15']);
    assert.equal((await client.json('list_runs', { botId: 'bot-reports', limit: 1 }))[0].id, 'r-dec-01', 'without days, as it was');
    const bad = await client.call('list_runs', { from: 'last month' });
    assert.equal(bad.isError, true);
    assert.match(JSON.stringify(bad.content), /Give from and to as days/);
  }
  assert.deepEqual(fs.readdirSync(path.join(dir, 'data', 'runs')).sort(), before, 'only reads');
});
