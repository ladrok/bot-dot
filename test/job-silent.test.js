// A job the owner asked to hear nothing about (`notify: "never"`, #2534, ADR 378): no notification, no new reply, no
// failed face, no look, care message or catch-up line for its scheduled runs, however they end, and all of them in the
// run history. This file loads lib/bots.js itself and hands the scheduler its clock, as test/job-row.test.js does.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-silent-'));
const out = path.join(dir, 'fake');
fs.mkdirSync(out);
Object.assign(process.env, {
  BOT_DOT_DATA: path.join(dir, 'data'), BOT_DOT_VAULT_KEY_FILE: path.join(dir, 'vault.key'), BOT_DOT_SEPARATE_USERS: '0',
  CLAUDE_BIN: path.join(__dirname, 'fixtures', 'fake-claude.js'), FAKE_OUT: out, HOME: path.join(dir, 'home'), TZ: 'UTC',
});
fs.mkdirSync(process.env.HOME);

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { waitFor } = require('./helpers');
const B = require('../lib/bots');
const feed = require('../lib/events');
const care = require('../lib/care');
const attention = require('../lib/attention');
const { normalizeJob } = require('../lib/jobs');
const { finishReport, silent } = require('../lib/reporting');
const { quietRun, withProblem } = require('../lib/problems');
const { runCounts } = require('../lib/read');
const { overview } = require('../lib/project-overview');

const events = [];
feed.subscribe((ev) => events.push(ev));
const finishedOf = (id) => events.filter((e) => e.type === 'run_finished' && e.data.id === id).map((e) => [e.data.quiet, !!e.data.new]);
const fails = () => fs.writeFileSync(path.join(out, 'fail.txt'), 'boom');
const works = () => fs.rmSync(path.join(out, 'fail.txt'), { force: true });
const hold = () => fs.writeFileSync(path.join(out, 'hold'), '');
const letGo = () => fs.rmSync(path.join(out, 'hold'), { force: true });
after(() => { works(); letGo(); B.stopAllRuns(); fs.rmSync(dir, { recursive: true, force: true }); });

const hour = new Date().getUTCHours();
const day = () => B.settings.update({ quietHours: { start: 0, end: 0, timeZone: 'UTC' } });
const night = () => B.settings.update({ quietHours: { start: hour, end: (hour + 2) % 24, timeZone: 'UTC' } });
const MORNING_MS = 3 * 3600_000;
let clock = Date.now();
const nextMinute = () => new Date(clock += 60_000);
const botWith = (name, job) => B.bots.create({ name, emoji: '🧪', prompt: 'Do the task.', jobs: [{ name: 'Check', cron: '* * * * *', prompt: 'Check it', notify: 'never', ...job }] });
const jobOf = (bot) => B.bots.get(bot.id).jobs[0];
const edit = (bot, change) => B.bots.update(bot.id, { jobs: B.bots.get(bot.id).jobs.map((j) => ({ ...j, ...change })) });
const done = (bot) => edit(bot, { enabled: false });
const ended = (bot, n) => waitFor(() => { const all = B.listRuns({ botId: bot.id }); return all.length === n && all.every((m) => m.status !== 'running') ? all : null; }, { what: `${n} ended runs of ${bot.name}` });
const scheduled = async (bot, n) => { B.tick(nextMinute()); return (await ended(bot, n))[0]; };
const face = (bot) => B.lastStatuses()[bot.id];

const off = { start: 0, end: 0, timeZone: 'UTC' };
const nights = { start: 22, end: 7, timeZone: 'UTC' };
const at = new Date('2026-10-06T01:00:00Z');
const ran = (meta, { config = off, row = null } = {}) => { const m = { trigger: 'schedule', notify: 'never', status: 'success', jobId: 'j1', result: 'All fine.', ...meta }; finishReport(m, at, config, row); return m; };

test('the rule: every ended run of such a job is quiet, whatever it says and however it ends', () => {
  for (const extra of [{}, { ownerReport: { message: 'Look!', urgent: true } }, { oneTime: true }, { trigger: 'call' }, { trigger: 'file' }, { kind: 'script', result: 'printed' }, { status: 'error', error: 'boom' }, { status: 'error', oneTime: true }, { status: 'stopped' }, { status: 'interrupted' }]) {
    const m = ran(extra);
    assert.deepEqual([m.reporting, quietRun(m), withProblem(m).quiet, runCounts(m)], ['quiet', true, true, false], JSON.stringify(extra));
  }
  assert.equal(quietRun({ trigger: 'schedule', notify: 'never', status: 'interrupted', jobId: 'j1' }), true, 'cut off by a restart: nothing finished it');
  assert.equal(quietRun({ trigger: 'schedule', notify: 'never', status: 'running' }), false, 'at work');
  assert.deepEqual([ran({}).result, ran({}).rawResult], ['', 'All fine.'], 'its reply is private and kept');
  assert.equal(ran({ kind: 'script', result: 'printed' }).result, 'printed', "a script's output stays in its history");
  assert.equal(ran({ status: 'error', result: 'half' }, { config: nights }).reporting, 'quiet', 'never held for the morning');
});

test('what needs the owner still reaches them: a question, and a Reconnect card', () => {
  const asks = ran({ result: 'Shall I?', choices: ['Yes', 'No'] });
  assert.deepEqual([asks.reporting, quietRun(asks), runCounts(asks), asks.result], ['delivered', false, true, 'Shall I?']);
  assert.equal(ran({ result: 'Shall I?', choices: ['Yes', 'No'] }, { config: nights }).reporting, 'held');
  for (const status of ['success', 'error']) assert.equal(quietRun(ran({ status, reconnect: [{ app: 'gmail' }] })), false, status);
});

test('a row that was never told: its next failure is told as the first', () => {
  const next = (row, config) => ran({ notify: 'report-only', status: 'error' }, { row, config }).reporting;
  assert.deepEqual([next({ failures: 4, untold: true }), next({ failures: 4, untold: true }, nights), next({ failures: 4 })], [undefined, 'held', 'quiet']);
});

test('setting it is a change like any other: it waits for the owner beside the approved job', () => {
  const prev = { ...normalizeJob({ name: 'Check', cron: '0 9 * * *', prompt: 'Check it' }), approved: true };
  const asked = normalizeJob({ notify: 'never' }, prev, 'bot');
  assert.deepEqual([asked.notify, asked.change?.job.notify], ['report-only', 'never']);
  assert.equal(normalizeJob({ notify: 'never' }, prev, 'you').notify, 'never');
  assert.throws(() => normalizeJob({ notify: 'sometimes' }), /report-only, always or never/);
});

test('it fails again and again: nobody is told, the face stays, and the history has it all', async () => {
  day();
  const bot = botWith('Silent', {});
  fails();
  const first = await scheduled(bot, 1);
  const second = await scheduled(bot, 2);
  const third = await scheduled(bot, 3);
  assert.deepEqual([first, second, third].map((r) => [r.status, r.notify, finishedOf(r.id)]), Array(3).fill(['error', 'never', [[true, false]]]));
  assert.equal(B.unreadOfBot(bot.id).unread, 0);
  assert.equal(face(bot), undefined, 'no run of it counts for the face');
  assert.match(withProblem(first).problem, /boom/);
  assert.equal(B.jobLast(jobOf(bot).id).failures, 3, 'its line on the jobs screen says so');
  // No look, no care message, no catch-up line.
  const facts = B.attentionFacts();
  assert.deepEqual([facts.jobs, attention.signals(facts), care.signals(facts), B.catchUpFacts()], [[], [], [], { jobs: [], reports: [] }]);
  assert.throws(() => B.runFailedJobAgain(B.bots.get(bot.id), jobOf(bot)), (e) => e.status === 409 && /hear nothing/.test(e.message));
  // "Run now" is the owner's: it answers.
  B.runJob(B.bots.get(bot.id), jobOf(bot), 'manual');
  const mine = (await ended(bot, 4))[0];
  assert.deepEqual([mine.notify, finishedOf(mine.id), face(bot)], [undefined, [[false, true]], 'error']);
  // The next silent failure passes over: the face is still the one that run left.
  works();
  B.runJob(B.bots.get(bot.id), jobOf(bot), 'manual');
  await ended(bot, 5);
  fails();
  await scheduled(bot, 6);
  assert.equal(face(bot), 'success');
  // Back to telling: the first failure is told, though it failed before in silence, and the next is quiet.
  edit(bot, { notify: 'report-only' });
  const told = await scheduled(bot, 7);
  const repeat = await scheduled(bot, 8);
  assert.deepEqual([finishedOf(told.id), finishedOf(repeat.id), face(bot)], [[[false, true]], [[true, false]], 'error']);
  done(bot);
  works();
});

test('a failure told before the job was silenced does not keep the face failed once it ran again', async () => {
  day();
  const bot = botWith('Told Then Silenced', { notify: 'report-only' });
  fails();
  await scheduled(bot, 1);
  assert.equal(face(bot), 'error');
  edit(bot, { notify: 'never' });
  assert.equal(face(bot), 'error', 'it was told, and nothing ran since');
  await scheduled(bot, 2);
  assert.equal(face(bot), undefined);
  // The owner asks for it by hand: the Chief may run it again then.
  assert.ok(B.runFailedJobAgain(B.bots.get(bot.id), jobOf(bot), undefined, { byOwner: true }));
  await ended(bot, 3);
  assert.equal(face(bot), 'error', '"Run now" answers');
  done(bot);
  works();
});

test('silenced while a run went that a restart then cut off: it is not new', () => {
  const bot = botWith('Cut Off', { enabled: false });
  const data = path.join(dir, 'restarted');
  fs.cpSync(B.DATA_DIR, data, { recursive: true });
  const meta = { id: '20261222080000-abcdef', botId: bot.id, botName: bot.name, kind: 'ai', trigger: 'schedule', status: 'running', jobId: jobOf(bot).id, jobName: 'Check', notify: 'report-only', startedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(data, 'runs', `${meta.id}.json`), JSON.stringify(meta));
  const r = spawnSync(process.execPath, ['-e', `const B = require('./lib/bots'); const m = B.readMeta('${meta.id}'); console.log('RESULT ' + JSON.stringify([m.status, m.notify, require('./lib/problems').quietRun(m)])); process.exit(0)`], { cwd: path.join(__dirname, '..'), env: { ...process.env, BOT_DOT_DATA: data }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(r.stdout.match(/^RESULT (.*)$/m)?.[1] || 'null'), ['interrupted', 'never', true], r.stderr);
});

test('a missed run is not brought up', () => {
  const quiet = botWith('Missed Silent', { cron: '0 0 29 2 *' });
  const loud = botWith('Missed Loud', { cron: '0 0 29 2 *', notify: 'report-only' });
  const state = path.join(B.DATA_DIR, 'job-state.json');
  assert.ok(fs.existsSync(state));
  B.claudeIs(false);
  for (const b of [quiet, loud]) edit(b, { cron: '* * * * *' });
  B.tick(nextMinute());
  B.claudeIs(true);
  assert.deepEqual([quiet, loud].map((b) => B.jobLast(jobOf(b).id).status), ['missed', 'missed']);
  assert.deepEqual(B.attentionFacts().jobs.map((j) => j.botName), ['Missed Loud']);
  done(quiet);
  done(loud);
});

test('a script job: what it prints and its failure stay in its history', async () => {
  day();
  const bot = botWith('Silent Script', { kind: 'script', script: 'echo found; exit 0' });
  const printed = await scheduled(bot, 1);
  assert.deepEqual([printed.status, printed.result.trim(), printed.notify, finishedOf(printed.id)], ['success', 'found', 'never', [[true, false]]]);
  edit(bot, { script: 'echo broke; exit 3' });
  const broke = await scheduled(bot, 2);
  assert.deepEqual([broke.status, broke.exitCode, finishedOf(broke.id), face(bot)], ['error', 3, [[true, false]], 'success']);
  assert.equal(B.unreadOfBot(bot.id).unread, 0);
  done(bot);
});

test('the owner says it while a run goes, or while a failure waits for the morning: it is not told after that', async () => {
  day();
  const going = botWith('Silenced Midway', { notify: 'always' });
  hold();
  B.tick(nextMinute());
  await waitFor(() => B.isBotRunning(going.id), { what: 'its run' });
  edit(going, { notify: 'never', enabled: false });
  letGo();
  const run = (await ended(going, 1))[0];
  assert.deepEqual([run.reporting, run.result, run.rawResult, finishedOf(run.id)], ['quiet', '', 'Done.', [[true, false]]]);

  night();
  const bot = botWith('Silenced At Night', { notify: 'report-only' });
  fails();
  const held = await scheduled(bot, 1);
  assert.equal(held.reporting, 'held');
  edit(bot, { notify: 'never', enabled: false });
  B.tick(new Date(clock + MORNING_MS));
  assert.deepEqual([B.readMeta(held.id).reporting, finishedOf(held.id), B.unreadOfBot(bot.id).unread, face(bot)], ['quiet', [[true, false]], 0, undefined]);
  assert.equal(B.jobLast(jobOf(bot).id).status, 'error');
  clock += MORNING_MS;
  // It was never told, so once the owner wants to hear again the next failure is.
  day();
  edit(bot, { notify: 'report-only', enabled: true });
  const told = await scheduled(bot, 2);
  assert.deepEqual(finishedOf(told.id), [[false, true]]);
  done(bot);
  works();
});

test('such a run has no way to report, and is told so', async () => {
  day();
  const bot = botWith('No Report', {});
  hold();
  B.tick(nextMinute());
  const run = await waitFor(() => B.listRuns({ botId: bot.id }).find((r) => r.status === 'running'), { what: 'its run' });
  assert.throws(() => B.notifyOwner(run.id, { message: 'Look!', urgent: true }), /hear nothing/);
  assert.equal(B.replyPrivate(run.id), true);
  done(bot);
  letGo();
  await ended(bot, 1);
});

test("a project's overview leaves its failure out", () => {
  const c = { id: 'p', name: 'P', lead: 'b1', teams: [], todos: [], objectives: [] };
  const run = { id: 'r1', botId: 'b1', status: 'error', error: 'boom', trigger: 'schedule', jobId: 'j1', startedAt: '2026-12-22T08:00:00Z', endedAt: '2026-12-22T08:01:00Z' };
  const failed = (notify) => overview(c, { bots: [{ id: 'b1', name: 'Reader' }], runs: [{ ...run, notify }] }).blockers.length;
  assert.deepEqual([failed('report-only'), failed('never')], [1, 0]);
  // A failure told before the job was silenced goes with its next run, whichever way that one ends.
  const later = (status) => overview(c, { bots: [{ id: 'b1', name: 'Reader' }], runs: [run, { ...run, id: 'r2', status, notify: 'never', reporting: 'quiet', startedAt: '2026-12-22T09:00:00Z', endedAt: '2026-12-22T09:01:00Z' }] }).blockers.length;
  assert.deepEqual([later('success'), later('error'), later('stopped')], [0, 0, 1]);
  assert.equal(silent({ ...run, notify: 'never' }), true);
});
