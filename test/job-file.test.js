// A job that starts when a new file arrives in a folder of its bot's files (ADR 302): the scheduler reads the folder
// each minute, starts one run per new file whose size stood still, never for a file that was there, within 20 an
// hour, and a change of the folder waits beside the approved job. This file loads lib/bots.js itself, on a scratch data
// folder and the stand-in for Claude, and hands the scheduler its clock: no test waits for a minute to come.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-file-job-'));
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
const jobsLib = require('../lib/jobs');
const fileTrigger = require('../lib/file-trigger');

after(() => { B.stopAllRuns(); fs.rmSync(dir, { recursive: true, force: true }); });

const MIN = 60_000;
let clock = Date.UTC(2031, 5, 3, 10, 0);
const tick = () => { clock += MIN; B.tick(new Date(clock)); };
const workspace = (bot) => path.join(process.env.BOT_DOT_DATA, 'workspaces', bot.id);
const drop = (bot, rel, text = 'data') => { const f = path.join(workspace(bot), rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const runsOf = (bot) => B.listRuns({ botId: bot.id }).filter((m) => m.trigger === 'file');
const ended = (bot, n) => waitFor(() => { const all = runsOf(bot); return all.length === n && all.every((m) => m.status !== 'running') ? all : null; }, { what: `${n} ended file runs of ${bot.name}` });
const makeBot = (name, job = {}, extra = {}) => B.bots.create({ name, emoji: '🧪', prompt: 'Do the task.', jobs: [{ name: 'Invoices', folder: 'invoices', names: '*.pdf', prompt: 'File the invoice.', ...job }], ...extra });
const jobOf = (bot) => B.bots.get(bot.id).jobs[0];

test('a job that names a folder has no schedule, says the folder in words, and is approved as any job is', () => {
  const bot = makeBot('Words');
  const job = jobOf(bot);
  assert.equal(job.folder, 'invoices');
  assert.equal(job.names, '*.pdf');
  assert.equal(job.approved, true);
  assert.equal(job.cron, jobsLib.NEVER_CRON);
  assert.equal(jobsLib.whenWords(job), 'When a file named *.pdf arrives in invoices/');
  assert.equal(jobsLib.whenWords({ ...job, names: undefined }), 'When a file arrives in invoices/');
  assert.equal(jobsLib.nextRun(job), null);
  assert.throws(() => makeBot('Up', { folder: '../secret' }), /folder is a folder of the bot's files/);
  assert.throws(() => makeBot('Hidden', { folder: '.jobs/x' }), /not a hidden one/);
  assert.throws(() => makeBot('Names', { names: 'a/b' }), /names is the file names/);
});

test('a file put into the folder starts one run, told its path and marked as started by a file; the files that were there start nothing', async () => {
  const bot = makeBot('Finance');
  drop(bot, 'invoices/before.pdf');
  drop(bot, 'invoices/notes.txt');
  tick(); // the list begins: what is there starts nothing
  tick();
  tick();
  assert.equal(runsOf(bot).length, 0);
  drop(bot, 'invoices/march.pdf', 'invoice for March');
  drop(bot, 'invoices/march.txt');
  tick(); // seen
  assert.equal(runsOf(bot).length, 0, 'seen once is not enough');
  tick(); // its size stood still
  const [run] = await ended(bot, 1);
  assert.equal(run.trigger, 'file');
  assert.equal(run.jobName, 'Invoices');
  assert.match(run.prompt, /File the invoice\./);
  assert.match(run.prompt, /<file-path>\ninvoices\/march\.pdf\n<\/file-path>/);
  assert.deepEqual(run.outside, ['arrived']);
  assert.equal(run.readOutside, true);
  tick();
  tick();
  assert.equal(runsOf(bot).length, 1, 'once for the file');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('a file that is still growing starts nothing until its size stood still', async () => {
  const bot = makeBot('Growing');
  tick();
  drop(bot, 'invoices/big.pdf', 'a');
  tick();
  drop(bot, 'invoices/big.pdf', 'aaaa'); // it grew
  tick();
  drop(bot, 'invoices/big.pdf', 'aaaaaaaa');
  tick();
  assert.equal(runsOf(bot).length, 0, 'it grew at every look');
  tick();
  await ended(bot, 1);
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('a name that does not count starts nothing; the job\'s own output in another folder starts nothing', async () => {
  const bot = makeBot('Picky');
  tick();
  drop(bot, 'invoices/readme.txt');
  drop(bot, 'reports/out.pdf');
  tick();
  tick();
  tick();
  assert.equal(runsOf(bot).length, 0);
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('three files at once start three runs, one after another', async () => {
  const bot = makeBot('Three');
  tick();
  for (const n of ['a', 'b', 'c']) drop(bot, `invoices/${n}.pdf`);
  tick();
  tick();
  const runs = await ended(bot, 3);
  assert.deepEqual(runs.map((r) => r.prompt.match(/invoices\/(\w)\.pdf/)[1]).sort(), ['a', 'b', 'c']);
  const [first, second, third] = runs.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  assert.ok(first.endedAt <= second.startedAt && second.endedAt <= third.startedAt, 'one after another');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('a twenty-first run within an hour waits, and starts once the hour has moved on', async () => {
  const bot = makeBot('Busy');
  tick();
  // Nineteen runs have started this hour already, by this clock; the account's list says so.
  const file = path.join(process.env.BOT_DOT_DATA, 'file-triggers.json');
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  kept.starts = Array.from({ length: 19 }, (_, i) => clock - (i + 1) * 10_000);
  fs.writeFileSync(file, JSON.stringify(kept));
  for (const n of ['x', 'y']) drop(bot, `invoices/${n}.pdf`);
  tick();
  tick();
  await ended(bot, 1); // the twentieth
  tick();
  tick();
  assert.equal(runsOf(bot).length, 1, 'the twenty-first waits');
  assert.deepEqual(Object.values(JSON.parse(fs.readFileSync(file, 'utf8')).jobs[`${bot.id}/${jobOf(bot).id}`].files).map((f) => !!f.done).sort(), [false, true]);
  clock += 60 * MIN;
  tick();
  await ended(bot, 2);
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('changing the folder of an approved job waits beside it: the approved one keeps its folder', () => {
  const bot = makeBot('Waits');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), folder: 'receipts' }] }, { by: 'bot', runId: 'r1' });
  assert.equal(jobOf(bot).folder, 'invoices', 'as approved');
  assert.equal(jobOf(bot).change.job.folder, 'receipts');
  assert.equal(jobsLib.whenWords(jobOf(bot)), 'When a file named *.pdf arrives in invoices/');
  assert.equal(jobsLib.whenWords(jobOf(bot).change.job), 'When a file named *.pdf arrives in receipts/');
  const yes = B.bots.approveJob(bot.id, jobOf(bot).id);
  assert.equal(yes.folder, 'receipts');
  // Another names is a change too; a bot that makes it a scheduled job takes the folder away on the yes.
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), names: '*.png' }] }, { by: 'bot', runId: 'r2' });
  assert.equal(jobOf(bot).names, '*.pdf');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), folder: null, cron: '0 9 * * *' }] }, { by: 'bot', runId: 'r3' });
  const back = B.bots.approveJob(bot.id, jobOf(bot).id);
  assert.equal(back.folder, undefined);
  assert.equal(back.names, undefined);
  assert.equal(back.cron, '0 9 * * *');
});

test('the owner\'s yes to a change replaces the definition: what the change leaves out is gone from the job', () => {
  const bot = makeBot('Replace', { names: '*.pdf' });
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), names: '' }] }, { by: 'bot', runId: 'r1' });
  assert.equal(jobOf(bot).names, '*.pdf', 'as approved until the yes');
  assert.equal(jobOf(bot).change.job.names, undefined);
  const proposed = jobOf(bot).change.job;
  const yes = B.bots.approveJob(bot.id, jobOf(bot).id);
  assert.equal(yes.names, undefined, 'every name counts now');
  assert.equal(yes.folder, 'invoices');
  assert.equal(jobsLib.whenWords(yes), 'When a file arrives in invoices/');
  assert.deepEqual(jobsLib.definitionOf(yes), proposed, 'what runs is what was approved');
  // The same for each field a change can take away.
  const own = B.bots.create({ name: 'Replace more', emoji: '🧪', prompt: 'Do the task.', jobs: [{ name: 'Daily', kind: 'script', script: 'echo hi', aiWhen: 'never', cron: '0 9 * * *', logins: ['x'], around: true, prompt: '' }] });
  const before = jobOf(own);
  B.bots.update(own.id, { jobs: [{ ...before, around: false, logins: [], folder: 'drop', names: '*.csv' }] }, { by: 'bot', runId: 'r2' });
  const got = B.bots.approveJob(own.id, jobOf(own).id);
  assert.deepEqual(jobsLib.definitionOf(got), jobOf(own).change?.job ?? jobsLib.definitionOf(got));
  assert.equal(got.folder, 'drop');
  assert.equal(got.around, undefined);
  assert.equal(got.logins, undefined);
  B.bots.update(own.id, { jobs: [{ ...jobOf(own), names: '' }] }, { by: 'bot', runId: 'r3' });
  assert.equal(B.bots.approveJob(own.id, jobOf(own).id).names, undefined);
});

test('a job that starts on a file has no time: an at is refused, on create and on update, and nothing changes', () => {
  assert.throws(() => makeBot('Timed', { at: '2031-06-04T07:00' }), /has no time of its own/);
  const bot = makeBot('Untimed');
  assert.throws(() => B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), at: '2031-06-04T07:00' }] }), /has no time of its own/, 'no folder given: the job\'s own');
  assert.throws(() => B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), folder: 'receipts', at: '2031-06-04T07:00' }] }, { by: 'bot', runId: 'r1' }), /has no time of its own/);
  assert.equal(jobOf(bot).folder, 'invoices');
  assert.equal(jobOf(bot).at, null);
  assert.equal(jobOf(bot).change, undefined, 'no change waits');
  // Sent back as it is (at: null), it is no at; and taking the folder away makes the time possible.
  assert.doesNotThrow(() => B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), at: null }] }));
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), folder: '', at: '2031-06-04T07:00' }] });
  assert.equal(jobOf(bot).folder, undefined);
  assert.equal(jobOf(bot).at, '2031-06-04T07:00:00.000Z');
  // The refusal is in every language the interface offers.
  const { said, offered } = require('../lib/i18n');
  let message;
  try { makeBot('Timed again', { at: '2031-06-04T07:00' }); } catch (e) { message = e.message; }
  for (const lang of offered().filter((l) => l !== 'en')) assert.notEqual(said(lang, message), message, `${lang} has the refusal`);
});

test('a job a bot sets up for itself waits for the OK before it reads anything; the files there at the OK start nothing', async () => {
  const bot = B.bots.create({ name: 'Own', emoji: '🧪', prompt: 'Do the task.' });
  B.bots.update(bot.id, { jobs: [{ name: 'Mine', folder: 'in', prompt: 'Go.' }] }, { by: 'bot', runId: 'r1' });
  assert.equal(jobOf(bot).approved, false);
  drop(bot, 'in/a.txt');
  tick();
  tick();
  assert.equal(runsOf(bot).length, 0, 'not approved');
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.BOT_DOT_DATA, 'file-triggers.json'), 'utf8')).jobs[`${bot.id}/${jobOf(bot).id}`], undefined);
  B.bots.approveJob(bot.id, jobOf(bot).id);
  tick();
  tick();
  tick();
  assert.equal(runsOf(bot).length, 0, 'what was there at the OK starts nothing');
  drop(bot, 'in/b.txt');
  tick();
  tick();
  await ended(bot, 1);
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('a job switched off, and a job removed, stop being read: nothing is kept for them, and on again it begins afresh', async () => {
  const bot = makeBot('Pause');
  tick();
  const file = path.join(process.env.BOT_DOT_DATA, 'file-triggers.json');
  const key = `${bot.id}/${jobOf(bot).id}`;
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).jobs[key]);
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
  drop(bot, 'invoices/while-off.pdf');
  tick();
  tick();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).jobs[key], undefined, 'nothing kept while it is off');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: true }] });
  tick();
  tick();
  tick();
  assert.equal(runsOf(bot).length, 0, 'what came while it was off starts nothing');
  B.bots.update(bot.id, { jobs: [] });
  tick();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).jobs[key], undefined, 'removed: nothing kept');
});

test('a bot that is deleted leaves nothing of its folders behind', () => {
  const bot = makeBot('Gone');
  tick();
  const file = path.join(process.env.BOT_DOT_DATA, 'file-triggers.json');
  const key = `${bot.id}/${jobOf(bot).id}`;
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).jobs[key]);
  B.bots.remove(bot.id);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).jobs[key], undefined);
});

test('a folder that cannot be read keeps its list: no file is new when it can be read again', async () => {
  const bot = makeBot('Unread');
  drop(bot, 'invoices/keep.pdf');
  tick();
  const ws = workspace(bot);
  const moved = `${ws}-moved`;
  fs.renameSync(ws, moved); // the whole workspace is out of reach for a minute
  tick();
  tick();
  fs.renameSync(moved, ws);
  tick();
  tick();
  assert.equal(runsOf(bot).length, 0);
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('a script job is told the path on its input, once for the file', async () => {
  const bot = makeBot('Script', { kind: 'script', script: 'cat >> "$JOB_STATE_DIR/got"; echo', aiWhen: 'never', names: undefined, prompt: '' });
  const got = path.join(workspace(bot), '.jobs', jobOf(bot).id, 'got');
  tick();
  drop(bot, 'invoices/s.pdf');
  tick();
  tick();
  await waitFor(() => fs.existsSync(got) && fs.readFileSync(got, 'utf8') === 'invoices/s.pdf', { what: 'the script told the path' });
  tick();
  tick();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(fs.readFileSync(got, 'utf8'), 'invoices/s.pdf', 'once');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('a bot that skips every check takes no new job that starts on a file', () => {
  const bot = B.bots.create({ name: 'Unchecked', emoji: '🧪', prompt: 'Do the task.', permissionMode: 'bypassPermissions' });
  assert.throws(() => B.bots.update(bot.id, { jobs: [{ name: 'F', folder: 'in', prompt: 'Go.' }] }), /none of its jobs can start when a file arrives/);
});

test('a run that saves into its own folder starts itself again, at most twenty times an hour, and is told not to', async () => {
  clock += 61 * MIN; // the starts of the tests before are more than an hour old
  const bot = makeBot('Loop', { names: undefined });
  tick();
  drop(bot, 'invoices/seed.txt');
  // Every minute the runs so far have left one more file in the folder, as a job that saves its output there would.
  for (let i = 0; i < 40; i++) {
    drop(bot, `invoices/out-${i}.txt`, `output ${i}`);
    tick();
    await waitFor(() => runsOf(bot).every((m) => m.status !== 'running') || null, { what: 'the run of this minute ended' }); // its output is in the folder before the next look
  }
  const runs = runsOf(bot);
  assert.equal(runs.length, 20, 'the hour\'s limit stops it');
  assert.match(runs[0].prompt, /Never save what you make into invoices\/: a new file there starts this job again/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.BOT_DOT_DATA, 'file-triggers.json'), 'utf8')).starts.length, 20);
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

// A file is `done` only when its run has started or waits in the bot's queue. While botdot holds the bot's runs, as the
// scheduler holds a scheduled job's (tick), nothing starts and nothing is marked: the file starts once they are let go.
const doneOf = (bot) => Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(process.env.BOT_DOT_DATA, 'file-triggers.json'), 'utf8')).jobs[`${bot.id}/${jobOf(bot).id}`]?.files || {}).map(([n, f]) => [n, !!f.done]));

test('while Claude is signed out a new file starts nothing and is not marked done: it starts once Claude is signed in', async (t) => {
  t.after(() => B.claudeIs(true));
  clock += 61 * MIN; // the starts of the tests before are more than an hour old
  const bot = makeBot('SignedOut');
  tick();
  B.claudeIs(false);
  drop(bot, 'invoices/lost.pdf');
  for (let i = 0; i < 4; i++) tick(); // seen, still, and then the minutes of waiting
  assert.equal(runsOf(bot).length, 0, 'no run that would fail at the sign-in');
  assert.deepEqual(doneOf(bot), { 'lost.pdf': false }, 'not done: no run started for it');
  B.claudeIs(true);
  tick();
  const [run] = await ended(bot, 1);
  assert.equal(run.status, 'success');
  assert.match(run.prompt, /invoices\/lost\.pdf/);
  assert.deepEqual(doneOf(bot), { 'lost.pdf': true });
  tick();
  tick();
  assert.equal(runsOf(bot).length, 1, 'once for the file');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('while the bot\'s connection is over its usage limit an AI job\'s new file waits, but a script job\'s starts (it uses no AI)', async (t) => {
  t.after(() => B.clearClaudeLimit());
  const ai = makeBot('Limited');
  const script = makeBot('LimitedScript', { kind: 'script', script: 'cat >> "$JOB_STATE_DIR/got"; echo', aiWhen: 'never', names: undefined, prompt: '' });
  tick();
  B.limitReached(Date.now() + 3600_000);
  drop(ai, 'invoices/a.pdf');
  drop(script, 'invoices/s.pdf');
  for (let i = 0; i < 3; i++) tick();
  assert.equal(runsOf(ai).length, 0, 'held for the reset');
  assert.deepEqual(doneOf(ai), { 'a.pdf': false });
  await waitFor(() => fs.existsSync(path.join(workspace(script), '.jobs', jobOf(script).id, 'got')) || null, { what: 'the script ran' });
  assert.deepEqual(doneOf(script), { 's.pdf': true });
  B.clearClaudeLimit();
  tick();
  await ended(ai, 1);
  assert.deepEqual(doneOf(ai), { 'a.pdf': true });
  for (const b of [ai, script]) B.bots.update(b.id, { jobs: [{ ...jobOf(b), enabled: false }] });
});

test('a run that failed because Claude was signed out, or did not start, is the file\'s to run again, at most three times, and its failure is not told', async () => {
  const bot = makeBot('Retry');
  tick();
  drop(bot, 'invoices/r.pdf');
  fs.writeFileSync(path.join(out, 'fail.txt'), 'Not logged in · Please run /login'); // the stand-in's next run fails with its sign-in
  tick();
  tick();
  const [first] = await ended(bot, 1);
  assert.equal(first.status, 'error');
  assert.equal(first.reporting, 'quiet', 'not told: the file runs again');
  assert.deepEqual(doneOf(bot), { 'r.pdf': false }, 'its run did not do the job: the file is open again');
  // Its time is five minutes after the failure, by the real clock; the scheduler here runs by the test's own.
  const file = path.join(process.env.BOT_DOT_DATA, 'file-triggers.json');
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  const entry = kept.jobs[`${bot.id}/${jobOf(bot).id}`].files['r.pdf'];
  assert.equal(entry.tries, 1);
  assert.ok(Math.abs(Date.parse(entry.retryAt) - Date.now() - 5 * MIN) < MIN, 'in five minutes');
  entry.retryAt = new Date(clock + 5 * MIN).toISOString();
  fs.writeFileSync(file, JSON.stringify(kept));
  tick(); // five minutes have not passed
  assert.equal(runsOf(bot).length, 1);
  fs.rmSync(path.join(out, 'fail.txt'));
  clock += 6 * MIN;
  tick();
  const runs = await ended(bot, 2);
  assert.equal(runs.filter((m) => m.status === 'success').length, 1, 'the second try ran');
  assert.deepEqual(doneOf(bot), { 'r.pdf': true });
  tick();
  tick();
  assert.equal(runsOf(bot).length, 2, 'a file that was done is not run again');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('fileTrigger.MAX_PER_HOUR is the twenty the scheduler keeps to', () => assert.equal(fileTrigger.MAX_PER_HOUR, 20));
