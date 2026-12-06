// Attention (ADR 175): what botdot notices by itself between the Chief's looks (signals), what stays open (the agenda),
// and the one item that starts a look now (wake): a weight-3 item does, once; a new weight-2 item is put to Jev once,
// when the admin chose Jev, and waits for the next look otherwise.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const attention = require('../lib/attention');

const local = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi); // this machine's clock, as projects keep it
const NOW = local(2026, 10, 14, 9, 0);
const project = (over = {}) => ({
  id: 'p1', name: 'Fernhill', phase: 'running',
  events: [
    { id: 'e1', title: 'Launch call', day: '2026-10-14', time: '09:45' },
    { id: 'e2', title: 'Review', day: '2026-10-14', time: '10:30' },
    { id: 'e3', title: 'Late', day: '2026-10-14', time: '15:00' },
    { id: 'e4', title: 'Gone', day: '2026-10-14', time: '08:00' },
    { id: 'e5', title: 'All day', day: '2026-10-14' },
  ],
  todos: [
    { id: 't1', text: 'Send the deck', due: '2026-10-14' },
    { id: 't2', text: 'Call the printer', due: '2026-10-11', bot: 'b1' },
    { id: 't3', text: 'Tomorrow', due: '2026-10-15' },
    { id: 't4', text: 'Done', due: '2026-10-10', done: true },
  ],
  ...over,
});

test('signals: a timed event within two hours, today\'s and overdue to-dos, a card waiting 12 hours; nothing of a project not running', () => {
  const asks = [{ id: 'c1', at: new Date(NOW - 13 * 3600e3).toISOString(), text: 'Asks to send mail' }, { id: 'c2', at: new Date(NOW - 3600e3).toISOString(), text: 'Fresh' }];
  const found = attention.signals({ projects: [project(), project({ id: 'p2', phase: 'setup' })], asks, nameOfBot: (b) => (b === 'b1' ? 'Outreach' : b), now: NOW });
  assert.deepEqual(found.map((f) => [f.key, f.weight]), [
    ['event:p1:e1:2026-10-14', 3],
    ['event:p1:e2:2026-10-14', 2],
    ['todo:p1:t1:2026-10-14', 1],
    ['todo:p1:t2:2026-10-11', 2],
    ['card:c1', 2],
  ]);
  assert.equal(found[0].text, 'Fernhill: "Launch call" starts at 09:45, in 45 min');
  assert.equal(found[3].text, 'Fernhill: to-do overdue since 2026-10-11: Call the printer (Outreach)');
  assert.equal(found[4].text, 'A card waits in Needs you for 13 h: Asks to send mail');
});

test('the agenda keeps what is open, closes what is gone, and is written only when it changes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agenda-'));
  const a = attention.create({ dataDir: dir, config: () => ({ router: 'haiku' }) });
  const first = a.refresh(attention.signals({ projects: [project()], now: NOW }), NOW);
  assert.deepEqual(first.map((i) => i.weight), [3, 2, 2, 1], 'the weightiest first');
  const file = path.join(dir, 'agenda.json');
  const written = fs.statSync(file).mtimeMs;
  a.refresh(attention.signals({ projects: [project()], now: NOW }), NOW);
  assert.equal(fs.statSync(file).mtimeMs, written, 'nothing changed, nothing written');
  const later = new Date(NOW.getTime() + 60_000);
  const left = a.refresh(attention.signals({ projects: [project({ todos: [] })], now: later }), later);
  assert.deepEqual(left.map((i) => i.kind), ['event', 'event'], 'the to-dos ticked are closed');
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).items['todo:p1:t1:2026-10-14'].closedAt);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wake: a weight-3 item starts a look once; without Jev a weight-2 item waits for the next look', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agenda-'));
  let asked = 0;
  const a = attention.create({ dataDir: dir, config: () => ({ router: 'haiku' }), fetch: async () => { asked++; throw new Error('not asked'); } });
  a.refresh(attention.signals({ projects: [project()], now: NOW }), NOW);
  const item = await a.wake({ now: NOW });
  assert.equal(item.key, 'event:p1:e1:2026-10-14');
  a.woke(item.key, NOW);
  assert.equal(await a.wake({ now: NOW }), null, 'once');
  assert.equal(asked, 0, 'no Jev, nothing asked');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wake with Jev: each weight-2 item is asked once; a likely "now" starts a look', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agenda-'));
  const bodies = [];
  const answers = [0.2, 0.9];
  const fetch = async (url, opts) => { bodies.push(JSON.parse(opts.body)); return { ok: true, json: async () => ({ answers: { now: { noul: answers.shift() } } }) }; };
  const a = attention.create({ dataDir: dir, config: () => ({ router: 'jev', key: 'k-12345678' }), fetch, log: () => {} });
  const asks = [{ id: 'c1', at: new Date(NOW - 13 * 3600e3).toISOString(), text: 'Asks to send mail' }];
  a.refresh(attention.signals({ projects: [project({ events: [] })], asks, now: NOW }), NOW);
  const item = await a.wake({ now: NOW, nextLook: '11:10' });
  assert.equal(bodies.length, 2, 'asked one by one until one is likely');
  assert.equal(bodies[0].state.next_look, '11:10');
  assert.match(bodies[0].state.noticed, /Call the printer/);
  assert.equal(item.key, 'card:c1');
  assert.equal(item.gate, 0.9);
  assert.equal(await a.wake({ now: NOW }), null, 'each is asked once');
  assert.equal(bodies.length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('what a look is told: why it starts now, and the open items', () => {
  const items = [{ key: 'event:x', kind: 'event', weight: 3, text: 'Fernhill: "Launch call" starts at 09:45, in 45 min' }, { key: 'card:c1', kind: 'card', weight: 2, text: 'A card waits' }];
  const block = attention.promptBlock(items, items[0]);
  assert.match(block, /^Why this look starts now: Fernhill: "Launch call" starts at 09:45, in 45 min\. Raise it first/);
  assert.match(block, /- \[now\] Fernhill: "Launch call"/);
  assert.match(block, /- \[today\] A card waits/);
  assert.equal(attention.promptBlock([]), '');
});

test('a quiet kind starts no look (P6)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agenda-'));
  const a = attention.create({ dataDir: dir, config: () => ({ router: 'haiku' }) });
  a.refresh(attention.signals({ projects: [project()], now: NOW }), NOW);
  assert.equal(await a.wake({ now: NOW, quiet: ['event'] }), null);
  assert.equal((await a.wake({ now: NOW })).kind, 'event');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a check the Chief set itself is a weight-3 item from its time on, and never quiet (P3)', async () => {
  const loops = [{ id: 'r1', text: 'Did Anna answer about the quote?', at: new Date(NOW - 60_000).toISOString(), createdAt: '2026-10-10T08:00:00Z', check: true }, { id: 'r2', text: 'Later', at: new Date(NOW.getTime() + 3600e3).toISOString(), check: true }];
  const found = attention.signals({ loops, now: NOW });
  assert.deepEqual(found.map((f) => [f.key, f.weight]), [['loop:r1', 3]]);
  assert.match(found[0].text, /^You set yourself, on 2026-10-10, to check: Did Anna answer about the quote\?\. Look whether it happened/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agenda-'));
  const a = attention.create({ dataDir: dir, config: () => ({ router: 'haiku' }) });
  a.refresh(found, NOW);
  assert.equal((await a.wake({ now: NOW, quiet: ['loop'] })).key, 'loop:r1');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bad news and delays: a job that failed or did not run today, and a job\'s run far longer than its last', () => {
  const jobs = [
    { botId: 'b1', botName: 'Prices', jobId: 'j1', jobName: 'Morning prices', status: 'error', runId: 'r9', at: new Date(NOW - 3600e3).toISOString(), text: 'Last run at 08:00: failed. It said: "403".' },
    { botId: 'b1', botName: 'Prices', jobId: 'j2', jobName: 'Weekly', status: 'missed', at: new Date(NOW - 2 * 3600e3).toISOString(), text: 'Did not run at 07:00: botdot was off.' },
    { botId: 'b1', botName: 'Prices', jobId: 'j3', jobName: 'Old', status: 'error', runId: 'r1', at: new Date(NOW - 30 * 3600e3).toISOString(), text: 'x' },
  ];
  const running = [
    { runId: 'r10', botName: 'Coder', jobName: 'Nightly build', startedAt: new Date(NOW - 45 * 60000).toISOString(), usualMs: 10 * 60000 },
    { runId: 'r11', botName: 'Coder', jobName: 'Quick', startedAt: new Date(NOW - 15 * 60000).toISOString(), usualMs: 60000 },
    { runId: 'r12', botName: 'Coder', jobName: 'New', startedAt: new Date(NOW - 90 * 60000).toISOString(), usualMs: null },
  ];
  const found = attention.signals({ jobs, running, now: NOW });
  assert.deepEqual(found.map((f) => [f.key, f.weight]), [['job:j1:r9', 2], [`job:j2:${jobs[1].at}`, 2], ['late:r10', 2]], 'a day old, under 20 minutes, or nothing to compare with: no signal');
  assert.match(found[0].text, /^Prices's job "Morning prices" failed: .*bring the fix with the news/);
  assert.match(found[2].text, /^Coder's job "Nightly build" has been running for 45 min; its last run took 10 min\./);
});

// ---------- without Jev: what plainly cannot wait starts a look (ADR 287, changes ADR 175) ----------

const failed = (n, runId, over = {}) => ({ botId: 'b1', botName: 'Prices', jobId: 'j1', jobName: 'Morning prices', status: 'error', runId, at: new Date(NOW - 600e3).toISOString(), text: 'Last run failed.', failures: n, since: '2026-10-14T06:00:00.000Z', ...over });
const agenda = (config = () => ({ router: 'haiku' }), extra = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agenda-'));
  return { dir, a: attention.create({ dataDir: dir, config, log: () => {}, ...extra }) };
};

test('signals: a failed job carries how often it failed in a row and since when, one run of failures being one streak', () => {
  const [one] = attention.signals({ jobs: [failed(2, 'r2')], now: NOW });
  assert.equal(one.failures, 2);
  assert.equal(one.streak, 'job:j1:2026-10-14T06:00:00.000Z');
  const [missed] = attention.signals({ jobs: [{ ...failed(0, 'r3'), status: 'missed', failures: 0, since: null }], now: NOW });
  assert.equal(missed.failures, 0, 'a job that did not run did not fail');
});

test('wake without Jev: a job that failed twice in a row starts one look; the third failure of the same run of failures starts none', async () => {
  const { dir, a } = agenda();
  a.refresh(attention.signals({ jobs: [failed(1, 'r1')], now: NOW }), NOW);
  assert.equal(await a.wake({ now: NOW, nextInMin: 90 }), null, 'one failure waits for the next look');
  a.refresh(attention.signals({ jobs: [failed(2, 'r2')], now: NOW }), NOW);
  const item = await a.wake({ now: NOW, nextInMin: 90 });
  assert.equal(item.kind, 'job');
  assert.equal(item.weight, 2, 'it is not urgent');
  a.woke(item.key, NOW);
  assert.equal(await a.wake({ now: NOW, nextInMin: 90 }), null, 'once');
  a.refresh(attention.signals({ jobs: [failed(3, 'r3')], now: NOW }), NOW);
  assert.equal(await a.wake({ now: NOW, nextInMin: 90 }), null, 'a third failure of the same run of failures starts none');
  a.refresh(attention.signals({ jobs: [failed(2, 'r9', { since: '2026-10-14T08:00:00.000Z' })], now: NOW }), NOW);
  assert.equal((await a.wake({ now: NOW, nextInMin: 90 })).kind, 'job', 'a new run of failures starts one again');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wake without Jev: the third failure starts none even when the second one woke a look and left the agenda meanwhile', async () => {
  const { dir, a } = agenda();
  a.refresh(attention.signals({ jobs: [failed(2, 'r2')], now: NOW }), NOW);
  a.woke((await a.wake({ now: NOW, nextInMin: 90 })).key, NOW);
  a.refresh([], NOW); // the item is closed, not forgotten
  a.refresh(attention.signals({ jobs: [failed(3, 'r3')], now: NOW }), NOW);
  assert.equal(await a.wake({ now: NOW, nextInMin: 90 }), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wake without Jev: a job that failed twice before botdot noticed the first one still starts one look', async () => {
  const { dir, a } = agenda();
  a.refresh(attention.signals({ jobs: [failed(3, 'r3')], now: NOW }), NOW);
  assert.equal((await a.wake({ now: NOW, nextInMin: 90 })).kind, 'job', 'three in a row, none yet raised: one look');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wake without Jev: a card that waited 12 hours starts one look', async () => {
  const { dir, a } = agenda();
  const asks = [{ id: 'c1', at: new Date(NOW - 13 * 3600e3).toISOString(), text: 'Asks to send mail' }];
  a.refresh(attention.signals({ asks, now: NOW }), NOW);
  const item = await a.wake({ now: NOW, nextInMin: 90 });
  assert.equal(item.key, 'card:c1');
  assert.equal(item.weight, 2);
  a.woke(item.key, NOW);
  assert.equal(await a.wake({ now: NOW, nextInMin: 90 }), null, 'once');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wake without Jev: nothing starts when the next look by the clock is 45 minutes away or less; more than that starts it; no look today starts it', async () => {
  const { dir, a } = agenda();
  const asks = [{ id: 'c1', at: new Date(NOW - 13 * 3600e3).toISOString(), text: 'Asks to send mail' }];
  a.refresh(attention.signals({ asks, jobs: [failed(2, 'r2')], now: NOW }), NOW);
  assert.equal(await a.wake({ now: NOW, nextInMin: 45 }), null, '45 minutes: it waits for the look');
  assert.equal(await a.wake({ now: NOW, nextInMin: 0 }), null);
  assert.equal((await a.wake({ now: NOW, nextInMin: 46 })).weight, 2, 'tried again later, it starts');
  assert.equal((await a.wake({ now: NOW, nextInMin: null })) !== null, true, 'no look by the clock ahead');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wake without Jev: new mail, an overdue to-do, a late run, a job that failed once, and one that did not run all wait for the next look', async () => {
  const { dir, a } = agenda();
  const found = [
    ...attention.signals({ projects: [project()], jobs: [failed(1, 'r1'), { ...failed(0, 'r2'), jobId: 'j2', status: 'missed', failures: 0, since: null }], running: [{ runId: 'r10', botName: 'Coder', jobName: 'Nightly build', startedAt: new Date(NOW - 45 * 60000).toISOString(), usualMs: 10 * 60000 }], now: NOW }),
    { key: 'mail:m1', kind: 'mail', weight: 2, text: 'New mail' },
  ].filter((f) => f.kind !== 'event');
  assert.deepEqual([...new Set(found.map((f) => f.kind))].sort(), ['late', 'mail', 'job', 'todo'].sort());
  a.refresh(found, NOW);
  assert.equal(await a.wake({ now: NOW, nextInMin: 90 }), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wake without Jev: a kind the owner leaves unanswered starts none', async () => {
  const { dir, a } = agenda();
  a.refresh(attention.signals({ jobs: [failed(2, 'r2')], now: NOW }), NOW);
  assert.equal(await a.wake({ now: NOW, nextInMin: 90, quiet: ['job'] }), null);
  assert.equal((await a.wake({ now: NOW, nextInMin: 90 })).kind, 'job');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wake with Jev chosen: its answer decides and the rule does not; when the call fails the rule decides, as soon as the look may start', async () => {
  const jev = { router: 'jev', key: 'k-12345678' };
  const answer = (p) => async () => ({ ok: true, json: async () => ({ answers: { now: { noul: p } } }) });
  // It answers "can wait": the rule does not override it.
  let d = agenda(() => jev, { fetch: answer(0.2) });
  d.a.refresh(attention.signals({ jobs: [failed(2, 'r2')], now: NOW }), NOW);
  assert.equal(await d.a.wake({ now: NOW, nextInMin: 90 }), null);
  assert.equal(await d.a.wake({ now: NOW, nextInMin: 90 }), null, 'asked once');
  fs.rmSync(d.dir, { recursive: true, force: true });
  // It fails (an error, a late answer, an answer without a number): the rule decides.
  for (const fetch of [async () => { throw new Error('down'); }, async () => ({ ok: false, status: 500, json: async () => ({}) }), async () => ({ ok: true, json: async () => ({ answers: {} }) })]) {
    let asked = 0;
    d = agenda(() => jev, { fetch: async (...x) => { asked++; return fetch(...x); } });
    d.a.refresh(attention.signals({ jobs: [failed(2, 'r2')], now: NOW }), NOW);
    assert.equal(await d.a.wake({ now: NOW, nextInMin: 30 }), null, 'the next look is near: it waits');
    const item = await d.a.wake({ now: NOW, nextInMin: 90 });
    assert.equal(item?.kind, 'job', 'later the rule starts it');
    assert.equal(asked, 1, 'Jev is not asked again');
    d.a.woke(item.key, NOW);
    assert.equal(await d.a.wake({ now: NOW, nextInMin: 90 }), null, 'once');
    fs.rmSync(d.dir, { recursive: true, force: true });
  }
  // A failed call on something the rule does not start still waits.
  d = agenda(() => jev, { fetch: async () => { throw new Error('down'); } });
  d.a.refresh(attention.signals({ projects: [project({ events: [] })], now: NOW }), NOW);
  assert.equal(await d.a.wake({ now: NOW, nextInMin: 90 }), null, 'an overdue to-do waits for the next look');
  fs.rmSync(d.dir, { recursive: true, force: true });
});
