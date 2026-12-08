// A job that starts when a new file arrives in a folder of the account's computer (ADR 310): the computer is read once a
// minute on a timer of its own, only while it runs and never started for it; a file that came while it was off starts
// its run after it is on; the job's line says when it cannot be read; a slow or failed read delays no other job. This
// file loads lib/bots.js itself on a scratch data folder and the stand-in for Claude, and stands in for the computer: a
// folder listing it answers in the format of the real script (lib/file-trigger-computer.js), and a clock it is handed.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-file-job-computer-'));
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
const { onLinux } = require('./linux');
const B = require('../lib/bots');
const jobsLib = require('../lib/jobs');
const fc = require('../lib/file-trigger-computer');

after(() => { B.stopAllRuns(); fs.rmSync(dir, { recursive: true, force: true }); });

const MIN = 60_000;
let clock = Date.UTC(2031, 5, 3, 10, 0);
const advance = () => { clock += MIN; return new Date(clock); };
const tick = () => B.tick(advance()); // the scheduler's minute: it never reads the computer
const look = () => B.computerFileTick(advance()); // the computer's own timer

// The account's computer, stood in for: on or off, and for each folder the files it holds. `calls` are the commands
// botdot ran on it, `started` how often it was asked to start; `hold`: a bot id whose read never answers until released.
const computer = { on: true, folders: {}, calls: [], started: 0, hold: new Map(), code: 0, unfinished: false };
const record = (name, size, mtimeMs = 1_000_000, ino = 1) => ({ name, size, mtimeMs, ino });
const put = (folder, file) => { computer.folders[folder] = [...(computer.folders[folder] || []).filter((f) => f.name !== file.name), file]; };
B.computers.inspect = async () => ({ state: computer.on ? 'running' : 'stopped' });
B.computers.ensure = async () => { computer.started++; return 'c'; };
B.computers.ensureMachine = B.computers.ensure;
B.computers.runShell = async (botId, { command }) => {
  computer.calls.push(botId);
  if (computer.hold.has(botId)) await computer.hold.get(botId);
  if (computer.code) return { code: computer.code, stdout: '', stderr: 'boom', timedOut: false };
  const folder = /q='([^']*)'/.exec(command)[1];
  const files = computer.folders[folder];
  if (!files) return { code: 0, stdout: 'gone\n', stderr: '' };
  if (computer.unfinished) return { code: 0, stdout: 'ok\n', stderr: '' }; // a find that failed prints no end
  return { code: 0, stdout: `ok\n${files.map((f) => `${f.size}/${f.mtimeMs / 1000}/${f.ino}/${f.name}\0`).join('')}end\0`, stderr: '' };
};

const runsOf = (bot) => B.listRuns({ botId: bot.id }).filter((m) => m.trigger === 'file');
const ended = (bot, n) => waitFor(() => { const all = runsOf(bot); return all.length === n && all.every((m) => m.status !== 'running') ? all : null; }, { what: `${n} ended file runs of ${bot.name}` });
const makeBot = (name, job = {}, extra = {}) => B.bots.create({ name, emoji: '🧪', prompt: 'Do the task.', jobs: [{ name: 'Downloads', folder: 'Downloads', root: 'computer', names: '*.pdf', prompt: 'File the invoice.', ...job }], ...extra });
const jobOf = (bot) => B.bots.get(bot.id).jobs[0];
const line = (bot) => B.fileJobLine(jobOf(bot), jobsLib.whenWords(jobOf(bot)));
const reset = () => { Object.assign(computer, { on: true, folders: {}, calls: [], started: 0, code: 0, unfinished: false }); computer.hold.clear(); };

test('a job names a folder of the computer: no schedule, the place in words, approved as any job is', () => {
  reset();
  const bot = makeBot('Words');
  const job = jobOf(bot);
  assert.equal(job.folder, 'Downloads');
  assert.equal(job.root, 'computer');
  assert.equal(job.cron, jobsLib.NEVER_CRON);
  assert.equal(job.approved, true);
  assert.equal(jobsLib.whenWords(job), 'When a file named *.pdf arrives in Downloads/ on the computer');
  assert.equal(jobsLib.whenWords({ ...job, names: undefined }), 'When a file arrives in Downloads/ on the computer');
  assert.equal(jobsLib.whenWords({ ...job, root: undefined }), 'When a file named *.pdf arrives in Downloads/', 'a folder of the bot\'s files is as it was');
  const here = makeBot('Here', { root: 'server' });
  assert.equal(jobOf(here).root, undefined, 'the default place is no field');
  const plain = makeBot('Plain', { folder: undefined, root: 'computer', cron: '0 9 * * *' });
  assert.equal(jobOf(plain).root, undefined, 'no folder, no place');
  assert.throws(() => makeBot('Where', { root: 'moon' }), /root is "server"/);
  assert.throws(() => makeBot('Script', { kind: 'script', script: 'echo hi', root: 'computer' }), /script job cannot start when a file arrives on the computer/);
});

test('a file put into a folder of the running computer starts one run, told its path there; the files that were there start nothing', async () => {
  reset();
  const bot = makeBot('Finance');
  put('Downloads', record('before.pdf', 10));
  put('Downloads', record('notes.txt', 10));
  await look(); // the list begins: what is there starts nothing
  await look();
  assert.equal(runsOf(bot).length, 0);
  put('Downloads', record('march.pdf', 500, 2_000_000, 2));
  put('Downloads', record('march.txt', 5, 2_000_000, 3));
  await look(); // seen
  assert.equal(runsOf(bot).length, 0, 'seen once is not enough');
  put('Downloads', record('growing.pdf', 100, 3_000_000, 4));
  await look(); // march.pdf stood still; growing.pdf is seen
  const [run] = await ended(bot, 1);
  assert.equal(run.trigger, 'file');
  assert.match(run.prompt, /File the invoice\./);
  assert.match(run.prompt, /<file-path>\nDownloads\/march\.pdf\n<\/file-path>/);
  assert.match(run.prompt, /of your folder on your computer/);
  assert.deepEqual(run.outside, ['arrived']);
  assert.equal(run.readOutside, true);
  put('Downloads', record('growing.pdf', 900, 3_000_500, 4)); // still being written
  await look();
  assert.equal(runsOf(bot).length, 1, 'a file still growing starts nothing');
  await look();
  await ended(bot, 2);
  tick(); // the scheduler's minute does not read the computer, nor forget what it saw of it
  tick();
  await look();
  assert.equal(runsOf(bot).length, 2, 'once for each file');
  assert.equal(computer.started, 0, 'the computer was never started');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('with the computer off nothing is read and nothing starts it; the line says it is off', async () => {
  reset();
  const bot = makeBot('Off');
  put('Downloads', record('seed.pdf', 1));
  await look(); // the list begins
  assert.equal(line(bot), 'When a file named *.pdf arrives in Downloads/ on the computer', 'nothing to say while it is read');
  computer.on = false;
  computer.calls.length = 0;
  put('Downloads', record('a.pdf', 10));
  await look();
  await look();
  tick();
  assert.deepEqual(computer.calls, [], 'no command was run on it');
  assert.equal(computer.started, 0, 'and nothing started it');
  assert.equal(runsOf(bot).length, 0);
  assert.equal(line(bot), 'When a file named *.pdf arrives in Downloads/ on the computer (the computer is off)');
  assert.equal(B.fileJobLine(jobOf(bot), 'When…', 'pl'), 'When… (komputer jest wyłączony)', 'in the reader\'s language');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
  await look();
  assert.equal(line(bot), 'When a file named *.pdf arrives in Downloads/ on the computer', 'a job that is off says nothing more');
});

test('a file that came while the computer was off starts its run after it is on again', async () => {
  reset();
  const bot = makeBot('Caught up');
  put('Downloads', record('old.pdf', 10));
  await look(); // the list begins with old.pdf
  computer.on = false;
  put('Downloads', record('while-off.pdf', 20, 5_000_000, 9));
  await look();
  await look();
  await look();
  assert.equal(runsOf(bot).length, 0);
  computer.on = true;
  await look(); // the first read after it is on: seen
  assert.equal(line(bot), 'When a file named *.pdf arrives in Downloads/ on the computer', 'the line is clear again');
  assert.equal(runsOf(bot).length, 0);
  await look(); // its size stood still
  const [run] = await ended(bot, 1);
  assert.match(run.prompt, /Downloads\/while-off\.pdf/);
  await look();
  assert.equal(runsOf(bot).length, 1, 'old.pdf, which was there, started nothing');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('a folder that is missing is said, nothing starts, and when it comes what arrives is new', async () => {
  reset();
  const bot = makeBot('Missing');
  await look();
  await look();
  assert.equal(line(bot), 'When a file named *.pdf arrives in Downloads/ on the computer (the folder is not on the computer)');
  assert.equal(runsOf(bot).length, 0);
  put('Downloads', record('first.pdf', 10));
  await look(); // seen
  assert.equal(line(bot), 'When a file named *.pdf arrives in Downloads/ on the computer');
  await look();
  const [run] = await ended(bot, 1);
  assert.match(run.prompt, /Downloads\/first\.pdf/);
  // A folder that goes away keeps what was seen: when it is back, what stayed in it is not new.
  delete computer.folders.Downloads;
  await look();
  assert.match(line(bot), /\(the folder is not on the computer\)$/);
  put('Downloads', record('first.pdf', 10));
  await look();
  await look();
  assert.equal(runsOf(bot).length, 1);
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('a read that fails says so, keeps the list, and the files that came start once it can be read', async () => {
  reset();
  const bot = makeBot('Failing');
  put('Downloads', record('a.pdf', 10));
  await look();
  computer.code = 1;
  put('Downloads', record('b.pdf', 10, 7_000_000, 7));
  await look();
  await look();
  assert.equal(line(bot), 'When a file named *.pdf arrives in Downloads/ on the computer (the folder could not be read on the computer)');
  assert.equal(runsOf(bot).length, 0);
  computer.code = 0;
  await look();
  await look();
  const [run] = await ended(bot, 1);
  assert.match(run.prompt, /Downloads\/b\.pdf/);
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('a listing that did not finish is a read that failed: the list is kept, and nothing already there starts when it can be read', async () => {
  reset();
  const bot = makeBot('Unfinished');
  put('Downloads', record('a.pdf', 10));
  put('Downloads', record('b.pdf', 10, 2_000_000, 2));
  await look(); // the list begins with both
  computer.unfinished = true; // find failed: nothing but "ok"
  await look();
  await look();
  assert.equal(line(bot), 'When a file named *.pdf arrives in Downloads/ on the computer (the folder could not be read on the computer)');
  computer.unfinished = false;
  await look();
  await look();
  assert.equal(runsOf(bot).length, 0, 'what was there started nothing');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
});

test('a slow read delays no other job: the other bot, the scheduler\'s minute and a second look go on', async () => {
  reset();
  const slow = makeBot('Slow', { folder: 'Slow' });
  const quick = makeBot('Quick', { folder: 'Quick' });
  const here = B.bots.create({ name: 'Server files', emoji: '🧪', prompt: 'Do the task.', jobs: [{ name: 'Here', folder: 'invoices', prompt: 'File it.' }] });
  put('Slow', record('a.pdf', 1));
  put('Quick', record('a.pdf', 1));
  await look();
  await look();
  let release;
  computer.hold.set(slow.id, new Promise((r) => { release = r; }));
  put('Slow', record('b.pdf', 1, 8_000_000, 5));
  put('Quick', record('b.pdf', 1, 8_000_000, 5));
  const readsOf = (b) => computer.calls.filter((id) => id === b.id).length;
  const [slowBefore, quickBefore] = [readsOf(slow), readsOf(quick)];
  const stuck = look(); // the slow bot's read does not answer
  await waitFor(() => (readsOf(slow) > slowBefore && readsOf(quick) > quickBefore ? true : null), { what: 'both reads to begin' });
  await new Promise((r) => setTimeout(r, 50)); // the quick bot's read is over, the slow one's is not
  const second = await Promise.race([look().then(() => 'done'), new Promise((r) => setTimeout(() => r('waiting'), 3000))]);
  assert.equal(second, 'done', 'the next look does not wait for the slow bot\'s read');
  await ended(quick, 1);
  const wsHere = path.join(process.env.BOT_DOT_DATA, 'workspaces', here.id, 'invoices');
  fs.mkdirSync(wsHere, { recursive: true });
  tick(); // the scheduler's own minute, and the folders here, are not held by it either
  fs.writeFileSync(path.join(wsHere, 'x.pdf'), 'x');
  tick();
  tick();
  await ended(here, 1);
  assert.equal(runsOf(slow).length, 0, 'the slow bot has started nothing yet');
  release();
  await stuck;
  await look();
  await ended(slow, 1);
  for (const b of [slow, quick, here]) B.bots.update(b.id, { jobs: [{ ...jobOf(b), enabled: false }] });
});

test('a computer is reached as it is: a boat.dev machine only while it is up and by a look that counts as no use, this machine\'s by its own check', async () => {
  const calls = [];
  const boat = { isUp: (id) => { calls.push(['isUp', id]); return boat.up; }, lookShell: async (id, o) => { calls.push(['lookShell', id, o.timeoutSeconds]); return { code: 0, stdout: 'ok\nend\0' }; }, up: true };
  const computers = { inspect: async () => ({ state: computers.state }), runShell: async (id) => { calls.push(['runShell', id]); return { code: 0, stdout: 'ok\nend\0' }; }, state: 'running' };
  const deps = { computers, boat, computerRoot: (id) => `/workspace/${id}` };
  const onBoat = fc.reach({ id: 'b1', computer: 'boat' }, deps);
  assert.equal(onBoat.root, '.', 'a command there starts in the bot\'s folder');
  assert.equal(await onBoat.on(), true);
  boat.up = false;
  assert.equal(await onBoat.on(), false, 'a machine that is not up is off: it is never started for the read');
  boat.up = true;
  assert.deepEqual(await fc.readFolder(onBoat.shell, { id: 'b1' }, { folder: 'D' }, onBoat.root), { files: [] });
  assert.deepEqual(calls.filter(([k]) => k !== 'isUp'), [['lookShell', 'b1', fc.READ_SECONDS]], 'by lookShell, never runShell, which would keep the machine from resting');
  const here = fc.reach({ id: 'b2', computer: 'linux' }, deps);
  assert.equal(here.root, '/workspace/b2');
  assert.equal(await here.on(), true);
  computers.state = 'stopped';
  assert.equal(await here.on(), false);
  computers.inspect = async () => { throw new Error('docker is down'); };
  assert.equal(await here.on(), false, 'a computer that cannot be asked is not on');
  await fc.readFolder(here.shell, { id: 'b2' }, { folder: 'D' }, here.root);
  assert.deepEqual(calls.at(-1), ['runShell', 'b2']);
  assert.equal(await fc.reach({ id: 'b3', computer: 'none' }, deps).on(), false);
  // The machine rested between the check and the read: the line says the computer is off.
  assert.deepEqual(await fc.readFolder(async () => ({ off: true }), { id: 'b1' }, { folder: 'D' }, '.'), { why: 'off' });
});

test("the owner's own PC is read through its connector's call, only while connected, and its line says the PC is away (ADR 333)", async () => {
  reset();
  // The PC, stood in for: linked, connected or not; a command on it goes through the facade as the bot's other commands do.
  let pcOn = true;
  const status = B.ownPc.status;
  const connected = B.ownPc.connected;
  B.ownPc.status = () => ({ linked: true, connected: pcOn });
  B.ownPc.connected = () => pcOn;
  const place = B.settings.get().computerPlace;
  B.settings.update({ computerPlace: 'own' }); // the account's computer is the PC
  try {
    const bot = makeBot('On the PC');
    assert.equal(B.bots.get(bot.id).computer, 'own');
    const at = fc.reach(B.bots.get(bot.id), { computers: B.computers, boat: null, ownPc: B.ownPc, computerRoot: (id) => `/workspace/${id}` });
    assert.deepEqual([at.root, at.away, await at.on()], [`/workspace/${bot.id}`, true, true]);
    put(`/workspace/${bot.id}`, record('x.pdf', 1)); // not the folder asked for
    put('Downloads', record('seed.pdf', 1));
    await look(); // the list begins, read through the facade's runShell: the connector's call 1 for this bot
    assert.ok(computer.calls.includes(bot.id), 'asked of its folder, as a command of the bot');
    assert.equal(computer.started, 0);
    assert.equal(line(bot), 'When a file named *.pdf arrives in Downloads/ on the computer', 'nothing to say while it is read');
    pcOn = false;
    computer.calls.length = 0;
    put('Downloads', record('a.pdf', 10));
    await look();
    await look();
    assert.ok(!computer.calls.includes(bot.id), 'no command was sent for it, to the PC or to any computer in its place');
    assert.equal(runsOf(bot).length, 0);
    assert.equal(line(bot), 'When a file named *.pdf arrives in Downloads/ on the computer (your own PC is away)', 'not "the computer is off"');
    assert.equal(B.fileJobLine(jobOf(bot), 'When…', 'pl'), 'When… (twój własny komputer jest niedostępny)', "in the reader's language");
    pcOn = true;
    await look(); // it is back: what arrived meanwhile is seen again, and the line says nothing more
    assert.equal(line(bot), 'When a file named *.pdf arrives in Downloads/ on the computer');
    B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), enabled: false }] });
  } finally {
    B.ownPc.status = status;
    B.ownPc.connected = connected;
    B.settings.update({ computerPlace: place || 'linux' });
  }
});

test('a read that never answers is let go of after its limit', async () => {
  let called = 0;
  const hang = () => { called++; return new Promise(() => {}); };
  const t0 = Date.now();
  const r = await fc.readFolder(hang, { id: 'x' }, { folder: 'Downloads', names: '' }, '/workspace/x', 40);
  assert.deepEqual(r, { why: 'failed' });
  assert.equal(called, 1);
  assert.ok(Date.now() - t0 < 2000);
  assert.deepEqual(await fc.readFolder(async () => { throw new Error('no'); }, { id: 'x' }, { folder: 'D' }, '.'), { why: 'failed' });
  assert.deepEqual(await fc.readFolder(async () => ({ code: null, timedOut: true, stdout: '' }), { id: 'x' }, { folder: 'D' }, '.'), { why: 'failed' });
});

test('changing the place of an approved job waits beside it, and the yes replaces it whole', () => {
  reset();
  const bot = makeBot('Moves', { root: undefined, folder: 'invoices' });
  assert.equal(jobOf(bot).root, undefined);
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), root: 'computer' }] }, { by: 'bot', runId: 'r1' });
  assert.equal(jobOf(bot).root, undefined, 'as approved: the bot\'s files here');
  assert.equal(jobOf(bot).change.job.root, 'computer');
  assert.equal(jobsLib.whenWords(jobOf(bot).change.job), 'When a file named *.pdf arrives in invoices/ on the computer');
  const yes = B.bots.approveJob(bot.id, jobOf(bot).id);
  assert.equal(yes.root, 'computer');
  assert.deepEqual(jobsLib.definitionOf(yes).root, 'computer');
  B.bots.update(bot.id, { jobs: [{ ...jobOf(bot), root: 'server' }] }, { by: 'bot', runId: 'r2' });
  assert.equal(jobOf(bot).root, 'computer', 'as approved until the yes');
  assert.equal(B.bots.approveJob(bot.id, jobOf(bot).id).root, undefined, 'what the change leaves out is gone');
});

test('a list is kept apart for each place: a job whose place changes begins a new list', () => {
  const ft = require('../lib/file-trigger');
  const base = { folder: 'a', names: '*.pdf' };
  assert.notEqual(ft.sigOf(base), ft.sigOf({ ...base, root: 'computer' }));
  assert.equal(ft.sigOf(base), ft.sigOf({ ...base, root: undefined }));
  assert.equal(ft.sigOf(base), 'a\u0000*.pdf', 'a folder here is kept as it was');
});

test('the script\'s answer is read as the computer lists it: plain files by name, the job\'s names, no hidden or odd name', () => {
  const stdout = ['ok\nend', '10/1700000000.5/11/a.pdf', '20/1/1/x', '300/1700000001.25/12/B.PDF', '5/1/13/notes.txt', '7/1/14/bad\u0001.pdf', 'not a record', ''].join('\0');
  const got = fc.parseScan(stdout, '*.pdf');
  assert.deepEqual(got.files.map((f) => f.name), ['a.pdf', 'B.PDF']);
  assert.deepEqual(got.files[0], { name: 'a.pdf', size: 10, mtimeMs: 1700000000500, ino: 11 });
  assert.deepEqual(fc.parseScan('gone\n'), { why: 'missing' });
  assert.deepEqual(fc.parseScan('not-folder\n'), { why: 'missing' });
  assert.deepEqual(fc.parseScan('link\n'), { why: 'failed' });
  assert.deepEqual(fc.parseScan(''), { why: 'failed' });
  assert.deepEqual(fc.parseScan('ok\nend\0', null), { files: [] });
  assert.deepEqual(fc.parseScan('ok\n', null), { why: 'failed' }, 'a find that did not finish is no empty folder');
  assert.deepEqual(fc.parseScan('ok\n10/1/1/a.pdf\0', null), { why: 'failed' }, 'nor a part of one');
  assert.match(fc.scanScript('/workspace/b', "My Folder's/x"), /q='My Folder'\\''s\/x'/, 'a name is quoted for the shell');
});

test('the script run by a real shell lists plain files only, refuses a link on the way, and says when the folder is missing', onLinux('GNU find, realpath and sort'), () => {
  const { execFileSync } = require('node:child_process');
  const root = fs.mkdtempSync(path.join(dir, 'root-'));
  fs.mkdirSync(path.join(root, 'Downloads/sub'), { recursive: true });
  fs.mkdirSync(path.join(root, 'elsewhere'));
  fs.writeFileSync(path.join(root, 'Downloads/a.pdf'), 'aaaa');
  fs.writeFileSync(path.join(root, 'Downloads/.hidden.pdf'), 'x');
  fs.writeFileSync(path.join(root, 'Downloads/notes.txt'), 'x');
  fs.writeFileSync(path.join(root, 'secret.pdf'), 'x');
  fs.symlinkSync(path.join(root, 'secret.pdf'), path.join(root, 'Downloads/link.pdf'));
  fs.symlinkSync(path.join(root, 'elsewhere'), path.join(root, 'out'));
  const run = (folder) => execFileSync('sh', ['-c', fc.scanScript(root, folder)], { encoding: 'utf8' });
  const got = fc.parseScan(run('Downloads'), '*.pdf');
  assert.deepEqual(got.files.map((f) => [f.name, f.size]), [['a.pdf', 4]], 'no hidden file, no link, no folder, only the names that count');
  assert.deepEqual(fc.parseScan(run('Nope')), { why: 'missing' });
  assert.deepEqual(fc.parseScan(run('Downloads/a.pdf')), { why: 'missing' }, 'a file is no folder');
  assert.deepEqual(fc.parseScan(run('out')), { why: 'failed' }, 'a link is never followed');
  assert.deepEqual(fc.parseScan(execFileSync('sh', ['-c', fc.scanScript(path.join(root, 'none'), 'x')], { encoding: 'utf8' })), { why: 'missing' });
});
