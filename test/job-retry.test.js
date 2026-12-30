// A repeating job's scheduled run that fails for a passing reason runs again 5, 10 and 15 minutes after each failure,
// quietly (ADR 182): the owner hears of it only when the last try fails too. This file loads lib/bots.js itself, on a
// scratch data folder and the stand-in for Claude, and hands the scheduler its clock (as job-row.test.js).
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-retry-'));
const out = path.join(dir, 'fake');
fs.mkdirSync(out);
Object.assign(process.env, {
  BOT_DOT_RESTART_CARRY_ON: 'on',
  BOT_DOT_DATA: path.join(dir, 'data'), BOT_DOT_VAULT_KEY_FILE: path.join(dir, 'vault.key'), BOT_DOT_SEPARATE_USERS: '0', BOT_DOT_TRANSIENT_RETRY_MS: '1',
  CLAUDE_BIN: path.join(__dirname, 'fixtures', 'fake-claude.js'), FAKE_OUT: out, HOME: path.join(dir, 'home'), TZ: 'UTC',
});
fs.mkdirSync(process.env.HOME);

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { waitFor, startServer, restartServer, makeBot, readData, setQueue, seedRuns } = require('./helpers');
const B = require('../lib/bots');
const { withProblem } = require('../lib/problems');

const BUSY = 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}';
const busy = () => fs.writeFileSync(path.join(out, 'error-result.txt'), BUSY);
const broken = () => fs.writeFileSync(path.join(out, 'error-result.txt'), 'boom');
const works = () => fs.rmSync(path.join(out, 'error-result.txt'), { force: true });
after(() => { works(); B.stopAllRuns(); fs.rmSync(dir, { recursive: true, force: true }); });
B.settings.update({ quietHours: { start: 0, end: 0, timeZone: 'UTC' } });

// The scheduler's clock, which a test hands in. A try's time is the real clock's (the run's end), so each bot's job is
// due at the minute after now, and in the hour after it only a try starts it.
let clock = Date.now();
const at = (ms) => new Date(clock = ms);
let n = 0;
const due = new Map(); // bot id -> its job's minute, a minute of its own: the scheduler looks at a minute once
let nextDue = 0;
function botWith(name) {
  const d = new Date(Math.max(Date.now() + 60_000, nextDue));
  d.setUTCSeconds(0, 0);
  nextDue = d.getTime() + 60_000;
  const bot = B.bots.create({ name, emoji: '🧪', prompt: 'Do the task.', jobs: [{ name: 'Check', cron: `${d.getUTCMinutes()} * * * *`, prompt: 'Check it' }] });
  due.set(bot.id, d);
  return bot;
}
const dueMinute = (bot) => at(due.get(bot.id).getTime());
const runsOf = (bot, count) => waitFor(() => { const all = B.listRuns({ botId: bot.id }); return all.length === count && all.every((m) => m.status !== 'running') ? all.map(withProblem) : null; }, { what: `${count} ended runs of ${bot.name}` });
const done = (bot) => B.bots.update(bot.id, { jobs: B.bots.get(bot.id).jobs.map((j) => ({ ...j, enabled: false })) });
const minutesBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 60_000);

test('Claude busy: tried again 5, 10 and 15 minutes after each failure, quietly; the owner hears once, when the last try fails', async () => {
  busy();
  const bot = botWith(`Busy ${++n}`);
  const job = B.bots.get(bot.id).jobs[0];
  B.tick(dueMinute(bot));
  let runs = await runsOf(bot, 1);
  const waits = [];
  for (let i = 0; i < 3; i++) {
    const last = runs[0];
    assert.equal(last.status, 'error');
    assert.equal(last.quiet, true, `try ${i + 1} is quiet`);
    assert.ok(last.retryAt, 'it says when it runs again');
    waits.push(minutesBetween(last.endedAt, last.retryAt));
    assert.equal(B.jobLast(job.id)?.failures, undefined, 'the row does not count a try');
    // A minute before: nothing starts.
    B.tick(at(Date.parse(last.retryAt) - 60_000));
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(B.listRuns({ botId: bot.id }).length, i + 1);
    B.tick(at(Date.parse(last.retryAt)));
    runs = await runsOf(bot, i + 2);
    assert.equal(runs[0].trigger, 'schedule');
  }
  assert.deepEqual(waits, [5, 10, 15]);
  const final = runs[0];
  assert.deepEqual([final.status, !!final.quiet, final.retryAt, final.retried], ['error', false, undefined, 3]);
  assert.equal(B.jobLast(job.id).failures, 1, 'told as the first failure of the row');
  assert.equal(B.unreadOfBot(bot.id).unread, 1, 'one dot for the four runs');
  // No fifth try: the next is the job's own minute.
  B.tick(at(clock + 20 * 60_000));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(B.listRuns({ botId: bot.id }).length, 4);
  done(bot);
});

test('a try that works ends the tries; the next busy run starts from 5 minutes again', async () => {
  busy();
  const bot = botWith(`Busy ${++n}`);
  B.tick(dueMinute(bot));
  const first = (await runsOf(bot, 1))[0];
  works();
  B.tick(at(Date.parse(first.retryAt)));
  const well = (await runsOf(bot, 2))[0];
  assert.deepEqual([well.status, well.retryAt], ['success', undefined]);
  busy();
  B.tick(dueMinute(bot));
  const again = (await runsOf(bot, 3))[0];
  assert.equal(minutesBetween(again.endedAt, again.retryAt), 5);
  done(bot);
});

test('a failure that is no passing one is told at once and not tried again; nor is "Run now"', async () => {
  broken();
  const bot = botWith(`Broken ${++n}`);
  const job = B.bots.get(bot.id).jobs[0];
  B.tick(dueMinute(bot));
  const run = (await runsOf(bot, 1))[0];
  assert.deepEqual([run.status, !!run.quiet, run.retryAt], ['error', false, undefined]);
  busy();
  B.runJob(B.bots.get(bot.id), job, 'manual');
  const manual = (await runsOf(bot, 2))[0];
  assert.deepEqual([manual.trigger, !!manual.quiet, manual.retryAt], ['manual', false, undefined]);
  done(bot);
});

test('a job switched off loses its next try', async () => {
  busy();
  const bot = botWith(`Off ${++n}`);
  B.tick(dueMinute(bot));
  const first = (await runsOf(bot, 1))[0];
  done(bot);
  B.tick(at(Date.parse(first.retryAt)));
  B.bots.update(bot.id, { jobs: B.bots.get(bot.id).jobs.map((j) => ({ ...j, enabled: true })) });
  B.tick(at(clock + 60_000));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(B.listRuns({ botId: bot.id }).length, 1);
  done(bot);
});

// The runs of a bot that have started, and holding them: a try that takes longer than a minute (#2631).
const hold = () => fs.writeFileSync(path.join(out, 'hold'), '');
const letGo = () => fs.rmSync(path.join(out, 'hold'), { force: true });
const count = (bot) => B.listRuns({ botId: bot.id }).length;
const started = (bot, total) => waitFor(() => count(bot) === total, { what: `run ${total} of ${bot.name} to start` });
const kept = () => JSON.parse(fs.readFileSync(path.join(B.DATA_DIR, 'queue.json'), 'utf8')).jobRetries || {};
// The look at which a try is due: its minute, or the next one when the scheduler has looked at that already.
const lookFor = (run) => B.tick(at(Math.max(Date.parse(run.retryAt), clock + 60_000)));
// Five looks of the scheduler, a minute apart, from the clock's time on.
async function lookOn(bot, total) {
  for (let i = 0; i < 5; i++) B.tick(at(clock + 60_000));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(count(bot), total, 'no second start');
  assert.deepEqual(B.queuedOf(bot.id), [], 'and nothing waits behind it');
}

test('a try that takes several minutes is started once, and its good end ends the tries', async () => {
  busy();
  const bot = botWith(`Slow ${++n}`);
  B.tick(dueMinute(bot));
  const first = (await runsOf(bot, 1))[0];
  works(); hold();
  try {
    lookFor(first);
    await started(bot, 2);
    await lookOn(bot, 2);
  } finally { letGo(); }
  const second = (await runsOf(bot, 2))[0];
  assert.equal(second.status, 'success');
  assert.deepEqual(kept(), {});
  B.tick(at(clock + 60_000));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(count(bot), 2, 'done once');
  done(bot);
});

test('a long outage with slow tries: three tries, and the owner is told once', async () => {
  busy();
  const bot = botWith(`Outage ${++n}`);
  B.tick(dueMinute(bot));
  let runs = await runsOf(bot, 1);
  for (let i = 0; i < 3; i++) {
    hold();
    try {
      lookFor(runs[0]);
      await started(bot, i + 2);
      await lookOn(bot, i + 2);
    } finally { letGo(); }
    runs = await runsOf(bot, i + 2);
    assert.equal(!!runs[0].retryAt, i < 2);
  }
  assert.deepEqual([runs[0].status, !!runs[0].quiet, runs[0].retried], ['error', false, 3]);
  assert.equal(B.unreadOfBot(bot.id).unread, 1);
  assert.deepEqual(kept(), {});
  await lookOn(bot, 4);
  done(bot);
});

test('"Run now" that works takes the waiting try away; one that fails leaves it', async () => {
  busy();
  const bot = botWith(`Manual ${++n}`);
  const job = B.bots.get(bot.id).jobs[0];
  B.tick(dueMinute(bot));
  const first = (await runsOf(bot, 1))[0];
  B.runJob(B.bots.get(bot.id), job, 'manual');
  await runsOf(bot, 2);
  assert.deepEqual(kept()[job.id], { tries: 1, at: first.retryAt });
  works(); hold();
  try {
    // Still going as the try comes due: the try waits for its end.
    B.runJob(B.bots.get(bot.id), job, 'manual');
    await started(bot, 3);
    lookFor(first);
    await lookOn(bot, 3);
  } finally { letGo(); }
  await runsOf(bot, 3);
  assert.deepEqual(kept(), {});
  await lookOn(bot, 3);
  done(bot);
});

test('a try that finds the queue full stays due, and starts once there is room', async () => {
  busy();
  const bot = botWith(`Full ${++n}`);
  B.bots.update(bot.id, { jobs: [...B.bots.get(bot.id).jobs, ...Array.from({ length: 13 }, (_, i) => ({ name: `Other ${i}`, cron: '0 0 29 2 *', prompt: 'Else' }))] });
  const [job, ...others] = B.bots.get(bot.id).jobs;
  B.tick(dueMinute(bot));
  const first = (await runsOf(bot, 1))[0];
  works(); hold();
  try {
    // One goes (jobs go one at a time), ten wait: full.
    for (const j of others.slice(0, 11)) B.runJob(B.bots.get(bot.id), j, 'manual');
    assert.throws(() => B.runJob(B.bots.get(bot.id), others[11], 'manual'), { status: 429 });
    lookFor(first);
    assert.deepEqual(kept()[job.id], { tries: 1, at: first.retryAt });
    assert.equal(B.jobLast(job.id), null, 'the line stays as it was');
    assert.equal(B.takeJobAway(bot.id, `job:${others[10].id}`), true);
    for (let i = 0; i < 3; i++) B.tick(at(clock + 60_000));
    assert.equal(JSON.parse(fs.readFileSync(path.join(B.DATA_DIR, 'queue.json'), 'utf8')).queues[bot.id].filter((x) => x.jobId === job.id).length, 1, 'it waits its turn once');
  } finally { letGo(); }
  const runs = await runsOf(bot, 12);
  assert.equal(runs.filter((r) => r.jobId === job.id).length, 2);
  assert.deepEqual(kept(), {});
  done(bot);
});

test('a restart during a try: it carries on, is not started a second time, and its tries are still counted', async () => {
  let srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Cut Off', emoji: '✂️' });
    const add = await srv.asChief(`/bots/${bot.id}/jobs`, { method: 'POST', body: { kind: 'ai', name: 'Digest', cron: '0 0 29 2 *', prompt: 'Write it', assessment: 'Needs AI' } });
    assert.equal(add.status, 201);
    const entry = { tries: 2, at: new Date(Date.now() - 60_000).toISOString() };
    const all = async () => (await srv.api(`/runs?botId=${bot.id}`)).data;
    srv.hold();
    srv = await restartServer(srv, (data) => setQueue(data, (q) => { q.jobRetries = { [add.data.id]: entry }; }));
    await waitFor(async () => (await all()).length === 1, { what: 'the try to start' });
    srv = await restartServer(srv); // lets the held run go, whose botdot is gone
    srv.hold();
    await waitFor(async () => (await all()).length === 2, { what: 'the try to carry on' });
    assert.deepEqual(readData(srv.data, 'queue.json').jobRetries, { [add.data.id]: entry });
    srv.unhold();
    const runs = await waitFor(async () => { const r = await all(); return r.every((x) => x.status !== 'running') ? r : null; }, { what: 'it to end' });
    assert.deepEqual(runs.map((r) => r.status), ['success', 'interrupted']);
    assert.equal(runs[0].continues, runs[1].id);
    assert.equal(readData(srv.data, 'queue.json').jobRetries, undefined);
  } finally { srv.unhold(); await srv.stop(); }
});

// A script job whose AI looks at what it printed (#2632). The script counts its starts in its bot's workspace.
const SCRIPT = { kind: 'script', prompt: 'Say what it found', aiWhen: 'output' };
const FINDS_ONCE = 'echo x >> "$BOT_WORKSPACE/starts"; [ -f "$JOB_STATE_DIR/seen" ] || { touch "$JOB_STATE_DIR/seen"; echo "Three new flats"; }';
const startsOf = (bot) => fs.readFileSync(path.join(B.WORKSPACES_DIR, bot.id, 'starts'), 'utf8').trim().split('\n').length;
const looksOf = (bot) => B.listRuns({ botId: bot.id }).filter((r) => r.parentRunId);
function scriptBot(name, fields) {
  const bot = botWith(name);
  B.bots.update(bot.id, { jobs: B.bots.get(bot.id).jobs.map((j) => ({ ...j, ...SCRIPT, ...fields })) });
  return bot;
}
const prompts = () => fs.readdirSync(out).filter((f) => f.startsWith('run-')).map((f) => fs.readFileSync(path.join(out, f), 'utf8'));

test('the look at what a script found fails: the look runs again with the same output, and the script does not', async () => {
  busy();
  const bot = scriptBot(`Finds ${++n}`, { script: FINDS_ONCE });
  B.tick(dueMinute(bot));
  const [look, script] = await runsOf(bot, 2);
  assert.deepEqual([look.status, look.quiet, !!look.retryAt, look.parentRunId, script.quiet], ['error', true, true, script.id, true]);
  for (let i = 0; i < 3; i++) B.tick(at(clock + 60_000));
  assert.equal(startsOf(bot), 1);
  works(); hold();
  try { lookFor(look); await started(bot, 3); await lookOn(bot, 3); } finally { letGo(); }
  const again = (await runsOf(bot, 3))[0];
  assert.deepEqual([again.status, again.parentRunId, again.trigger], ['success', script.id, 'schedule']);
  assert.equal(prompts().filter((p) => /Three new flats/.test(JSON.parse(p).stdin)).length >= 2, true, 'with what the script printed');
  assert.deepEqual(kept(), {});
  await lookOn(bot, 3);
  assert.equal(startsOf(bot), 1, 'the script was started once');
  done(bot);
});

test('the look fails for good: its failure is told once, and what the script found shows', async () => {
  busy();
  const bot = scriptBot(`Given up ${++n}`, { script: FINDS_ONCE });
  B.tick(dueMinute(bot));
  let runs = await runsOf(bot, 2);
  for (let i = 0; i < 3; i++) { lookFor(runs[0]); runs = await runsOf(bot, i + 3); }
  const script = runs.at(-1);
  assert.deepEqual([runs[0].status, !!runs[0].quiet, runs[0].retried], ['error', false, 3]);
  assert.deepEqual([script.kind, !!script.quiet, script.result.trim()], ['script', false, 'Three new flats']);
  assert.deepEqual([startsOf(bot), looksOf(bot).length, kept()], [1, 4, {}]);
  await lookOn(bot, 5);
  done(bot);
});

test('two finds of one job have tries of their own; a job switched off gives them up and shows the finds', async () => {
  busy();
  const bot = scriptBot(`Two ${++n}`, { script: 'echo found' });
  const job = B.bots.get(bot.id).jobs[0];
  B.tick(dueMinute(bot));
  await runsOf(bot, 2);
  B.tick(at(due.get(bot.id).getTime() + 3600_000));
  // An hour on by the scheduler's clock the first look is due as well, and is tried beside the second find.
  await waitFor(() => Object.keys(kept()).length === 2 && !B.isBotRunning(bot.id) && !B.queuedOf(bot.id).length, { what: 'both looks to have a try' });
  assert.ok(Object.values(kept()).every((r) => r.jobId === job.id && r.botId === bot.id));
  done(bot);
  B.tick(at(clock + 60_000));
  assert.deepEqual(kept(), {});
  assert.deepEqual(B.listRuns({ botId: bot.id }).filter((r) => r.kind === 'script').map((r) => !!withProblem(r).quiet), [false, false]);
});

test('a try of the look that fails for another reason, in a row the owner heard of: what the script found shows, as new', async () => {
  const bot = scriptBot(`Row ${++n}`, { script: 'echo found' });
  const job = B.bots.get(bot.id).jobs[0];
  broken();
  B.tick(dueMinute(bot));
  await runsOf(bot, 2);
  assert.equal(B.jobLast(job.id).failures, 1);
  B.runJob(B.bots.get(bot.id), job, 'manual');
  await runsOf(bot, 4);
  busy();
  B.tick(at(due.get(bot.id).getTime() + 3600_000));
  const [look, script] = await runsOf(bot, 6);
  assert.deepEqual([!!look.retryAt, script.quiet], [true, true]);
  const { unread } = B.unreadOfBot(bot.id);
  broken();
  lookFor(look);
  const runs = await runsOf(bot, 7);
  assert.deepEqual([runs[0].quiet, !!runs.find((r) => r.id === script.id).quiet, kept()], [true, false, {}]);
  assert.equal(B.unreadOfBot(bot.id).unread, unread + 1);
  done(bot);
});

test('a job made a one-time one while its look waits for a try: the look is given up and the find shows', async () => {
  busy();
  const bot = scriptBot(`Once ${++n}`, { script: 'echo found' });
  B.tick(dueMinute(bot));
  const [look, script] = await runsOf(bot, 2);
  B.bots.update(bot.id, { jobs: B.bots.get(bot.id).jobs.map(({ cron, ...j }) => ({ ...j, at: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 16) })) });
  works();
  lookFor(look);
  await lookOn(bot, 2);
  assert.deepEqual([kept(), !!B.listRuns({ botId: bot.id }).map(withProblem).find((r) => r.id === script.id).quiet], [{}, false]);
  done(bot);
});

test('aiWhen "failed": the look at a failed script is tried again, and the script is not', async () => {
  busy();
  const bot = scriptBot(`Health ${++n}`, { aiWhen: 'failed', script: 'echo x >> "$BOT_WORKSPACE/starts"; echo down; exit 1' });
  B.tick(dueMinute(bot));
  const [look] = await runsOf(bot, 2);
  const unread = B.unreadOfBot(bot.id).unread;
  works();
  lookFor(look);
  const runs = await runsOf(bot, 3);
  assert.deepEqual([runs[0].status, runs[0].parentRunId], ['success', look.parentRunId]);
  await lookOn(bot, 3);
  assert.deepEqual([startsOf(bot), kept()], [1, {}]);
  assert.ok(B.unreadOfBot(bot.id).unread <= unread + 1);
  done(bot);
});

test('a restart: a look that waits for its try runs then, and the entry an older botdot left on a script job is cleared', async () => {
  let srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Restarted', emoji: '🔁' });
    const add = (name) => srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { ...SCRIPT, name, cron: '0 0 29 2 *', script: 'echo x >> "$BOT_WORKSPACE/starts"; echo found' } }).then((r) => { assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; });
    const [waits, old] = [await add('Waits'), await add('Old')];
    const past = new Date(Date.now() - 60_000).toISOString();
    const [scriptRun] = seedRuns(srv, bot, [{ kind: 'script', jobId: waits.id, jobName: 'Waits', trigger: 'schedule', result: 'Three new flats', exitCode: 0, handedOver: true }]);
    srv = await restartServer(srv, (data) => setQueue(data, (q) => { q.jobRetries = { [scriptRun]: { botId: bot.id, jobId: waits.id, tries: 1, at: past }, [old.id]: { tries: 1, at: past } }; }));
    const runs = await waitFor(async () => { const r = (await srv.api(`/runs?botId=${bot.id}`)).data; return r.length === 2 && r.every((x) => x.status !== 'running') ? r : null; }, { what: 'the look to run' });
    assert.deepEqual([runs[0].parentRunId, runs[0].status], [scriptRun, 'success']);
    assert.match(srv.runs().at(-1).stdin, /Three new flats/);
    assert.equal(readData(srv.data, 'queue.json').jobRetries, undefined);
    assert.equal(fs.existsSync(path.join(srv.data, 'workspaces', bot.id, 'starts')), false, 'no script was started');
  } finally { srv.unhold(); await srv.stop(); }
});
