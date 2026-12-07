// A job that starts when a new file arrives (ADR 302), through a real server: the routes take `folder` and `names` and
// hand them out with the job and its words, a new schedule takes the folder away, a change to the folder waits beside
// the approved job, the card the owner reads says the folder in words, and `features` announces it.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, makeBot } = require('./helpers');
const asksLib = require('../lib/asks');

let srv;
let bot;
before(async () => { srv = await startServer(); bot = await makeBot(srv, { name: 'Finance' }); });
after(() => srv.stop());

test('the server announces file jobs in features', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('file-jobs'));
});

test('a job on a folder of the account\'s computer: announced, handed out with its place and its words, a script and a wrong place refused (ADR 310)', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('file-jobs-computer'));
  const r = await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Downloads', folder: 'Downloads', root: 'computer', names: '*.pdf', prompt: 'File it.' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.root, 'computer');
  assert.equal(r.data.when, 'When a file named *.pdf arrives in Downloads/ on the computer');
  assert.equal(r.data.cron, '0 0 31 2 *');
  const listed = (await srv.api(`/bots/${bot.id}/jobs`)).data.find((j) => j.id === r.data.id);
  assert.equal(listed.root, 'computer');
  const script = await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'S', kind: 'script', script: 'echo hi', folder: 'Downloads', root: 'computer' } });
  assert.equal(script.status, 400);
  assert.match(script.data.error, /script job cannot start when a file arrives on the computer/);
  const wrong = await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'W', folder: 'Downloads', root: 'moon', prompt: 'x' } });
  assert.equal(wrong.status, 400);
  // The owner's own edit is made at once (a bot's or the Chief's waits beside the job: test/job-file-computer.test.js).
  const moved = await srv.api(`/bots/${bot.id}/jobs/${r.data.id}`, { method: 'PUT', body: { root: 'server', summary: 'Look at the bot\'s files here' } });
  assert.equal(moved.status, 200, JSON.stringify(moved.data));
  assert.equal(moved.data.root, undefined);
  assert.equal(moved.data.when, 'When a file named *.pdf arrives in Downloads/');
});

test('the owner adds a job on a folder: no schedule, the folder in words, no next run', async () => {
  const r = await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Invoices', folder: 'invoices/', names: '*.pdf', prompt: 'File it.' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const job = r.data;
  assert.equal(job.folder, 'invoices');
  assert.equal(job.names, '*.pdf');
  assert.equal(job.cron, '0 0 31 2 *');
  assert.equal(job.when, 'When a file named *.pdf arrives in invoices/');
  assert.equal(job.nextRunAt, null);
  assert.equal(job.approved, true);
  const any = (await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Any', folder: 'receipts', prompt: 'File it.' } })).data;
  assert.equal(any.names, undefined);
  assert.equal(any.when, 'When a file arrives in receipts/');
  assert.equal((await srv.api(`/bots/${bot.id}/jobs`)).data.find((j) => j.id === any.id).when, 'When a file arrives in receipts/');
});

test('a folder outside the bot\'s files, a hidden one and a bad names are refused', async () => {
  for (const folder of ['../x', '/etc', '.jobs/a', 'a/../../b']) {
    const r = await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Bad', folder, prompt: 'x' } });
    assert.equal(r.status, 400, folder);
    assert.match(r.data.error, /folder is a folder of the bot's files/);
  }
  const names = await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Bad', folder: 'in', names: '../*', prompt: 'x' } });
  assert.equal(names.status, 400);
});

test('an edit that does not name the schedule keeps the folder; a new schedule takes it away; the schedule it has, sent back, keeps it', async () => {
  const made = (await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Keep', folder: 'keep', prompt: 'x' } })).data;
  const renamed = (await srv.api(`/bots/${bot.id}/jobs/${made.id}`, { method: 'PUT', body: { name: 'Keep 2' } })).data;
  assert.equal(renamed.folder, 'keep');
  const same = (await srv.api(`/bots/${bot.id}/jobs/${made.id}`, { method: 'PUT', body: { cron: made.cron } })).data;
  assert.equal(same.folder, 'keep', 'the web page sends the schedule it was given');
  const scheduled = (await srv.api(`/bots/${bot.id}/jobs/${made.id}`, { method: 'PUT', body: { cron: '0 9 * * *' } })).data;
  assert.equal(scheduled.folder, undefined);
  assert.equal(scheduled.names, undefined);
  assert.equal(scheduled.when, 'Daily at 09:00');
  const again = (await srv.api(`/bots/${bot.id}/jobs/${made.id}`, { method: 'PUT', body: { folder: 'keep', names: '*.txt' } })).data;
  assert.equal(again.when, 'When a file named *.txt arrives in keep/');
  assert.equal(again.cron, '0 0 31 2 *');
  const off = (await srv.api(`/bots/${bot.id}/jobs/${made.id}`, { method: 'PUT', body: { folder: null, cron: '30 7 * * *' } })).data;
  assert.equal(off.folder, undefined);
  assert.equal(off.when, 'Daily at 07:30');
});

test('the Chief sets it up by chat, and changing its folder waits beside the approved job', async () => {
  const made = (await srv.asChief(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Chief files', folder: 'inbox', names: '*.pdf', prompt: 'File it.', assessment: 'Needs AI: it reads the invoice.' } })).data;
  assert.equal(made.when, 'When a file named *.pdf arrives in inbox/');
  assert.equal(made.approved, true, 'an AI job of the Chief, as any');
  // A script job on a folder waits for the owner, and a change to its folder waits beside it once approved.
  const script = (await srv.asChief(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Script files', kind: 'script', script: 'cat', folder: 'in2', assessment: 'No AI needed.' } })).data;
  assert.equal(script.approved, false);
  assert.equal((await srv.api(`/bots/${bot.id}/jobs/${script.id}/approve`, { method: 'POST', body: { approve: true } })).status, 200);
  const changed = (await srv.asChief(`/bots/${bot.id}/jobs/${script.id}`, { method: 'PUT', body: { folder: 'in3', summary: 'Reads in3 instead of in2.' } })).data;
  assert.equal(changed.folder, 'in2', 'the approved job keeps its folder');
  assert.equal(changed.when, 'When a file arrives in in2/');
  assert.equal(changed.change.folder, 'in3');
  assert.equal(changed.change.when, 'When a file arrives in in3/');
  const yes = (await srv.api(`/bots/${bot.id}/jobs/${script.id}/approve`, { method: 'POST', body: { approve: true } })).data;
  assert.equal(yes.folder, 'in3');
  assert.equal(yes.change, undefined);
});

test('the card the owner reads says the folder and the names in the words of the job\'s line, never the schedule that never comes', () => {
  const ask = { kind: 'chief-action', botId: null, chatId: 'c1', method: 'POST', path: 'bots/b1/jobs', title: 'Add the job “Invoices” to Finance',
    body: { name: 'Invoices', kind: 'ai', folder: 'invoices', names: '*.pdf', assessment: 'Needs AI.' } };
  const rows = (lang) => asksLib.proposalView(ask, 'Finance', { lang }).rows.map((r) => [r.label, r.value]);
  assert.deepEqual(rows('en'), [['Name', 'Invoices'], ['Kind', 'A run of the bot, with AI'], ['When', 'When a file named *.pdf arrives in invoices/'], ['Why this kind', 'Needs AI.']]);
  assert.equal(rows('pl')[2][1], 'Gdy w invoices/ pojawi się plik o nazwie *.pdf');
  const away = { ...ask, path: 'bots/b1/jobs/j1', method: 'PUT', body: { folder: null, cron: '0 9 * * *' } };
  assert.deepEqual(asksLib.proposalView(away, 'Finance').rows.map((r) => [r.label, r.value]), [['When', 'Daily at 09:00']]);
});

test('an at on a job that starts on a file is refused, by the owner and the Chief, on create and on update (ADR 302)', async () => {
  const body = { name: 'Timed', folder: 'timed', prompt: 'x', assessment: 'Needs AI.' };
  const noTime = /has no time of its own/;
  const made = await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { ...body, at: '2031-06-04T07:00' } });
  assert.equal(made.status, 400, JSON.stringify(made.data));
  assert.match(made.data.error, noTime);
  assert.equal((await srv.asChief(`/bots/${bot.id}/jobs`, { method: 'POST', body: { ...body, at: '2031-06-04T07:00' } })).status, 400);
  const job = (await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body })).data;
  for (const ask of [srv.api, srv.asChief]) {
    const r = await ask(`/bots/${bot.id}/jobs/${job.id}`, { method: 'PUT', body: { at: '2031-06-04T07:00', summary: 'Runs once.' } });
    assert.equal(r.status, 400, 'an at without a folder falls back to the job\'s own folder');
    assert.match(r.data.error, noTime);
  }
  const after = (await srv.api(`/bots/${bot.id}/jobs`)).data.find((j) => j.id === job.id);
  assert.equal(after.folder, 'timed');
  assert.equal(after.change, undefined);
  assert.equal(after.nextRunAt, null);
  const once = await srv.api(`/bots/${bot.id}/jobs/${job.id}`, { method: 'PUT', body: { folder: '', at: '2031-06-04T07:00' } });
  assert.equal(once.status, 200, JSON.stringify(once.data));
  assert.equal(once.data.folder, undefined);
  assert.ok(once.data.nextRunAt);
});
