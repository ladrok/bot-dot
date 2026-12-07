// What `GET /api/chief` says as `catchUp` (ADR 298, docs/api.md "The catch-up line"): the server's one line for the Chief's row, from the cards
// that wait, the jobs that failed and the reports not read yet; none when nothing holds, or within the hour after a brief; gone with what it
// was about (a card answered, the bot's chat read, the bot deleted); in the account's language; and announced in `features`.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { startServer, makeBot, seedRuns, writeData, waitFor } = require('./helpers');

let srv, coder, research, mail, job;
const REPORT = { trigger: 'schedule', notify: 'report-only', jobId: 'jr', jobName: 'Daily research', customPrompt: false, reporting: 'delivered', ownerReport: { message: 'Done.', urgent: false }, result: 'Done.' };
const askFor = (bot, id, more = {}) => ({ id, kind: 'permission', botId: bot.id, permission: 'files', reason: '', at: new Date(Date.now() + 50).toISOString(), runs: [], ...more });
const chief = async () => (await srv.api('/chief')).data;
const lineOf = async () => (await chief()).catchUp || null;
const restart = async (seed) => { await srv.stop(); seed(srv.data); srv = await startServer({ dir: srv.dir }); };

before(async () => {
  srv = await startServer();
  coder = await makeBot(srv, { name: 'Coder', emoji: '💻' });
  research = await makeBot(srv, { name: 'Research', emoji: '🔎' });
  mail = await makeBot(srv, { name: 'Mail Bot', emoji: '✉️' });
  job = (await srv.api(`/bots/${mail.id}/jobs`, { method: 'POST', body: { name: 'Morning check', cron: '0 3 1 1 *', prompt: 'Check the inbox.' } })).data;
});
after(() => srv.stop());

test('nothing holds: no catchUp, and `features` says the line is there', async () => {
  assert.equal(await lineOf(), null);
  assert.ok((await srv.api('/version')).data.features.includes('catch-up-line'));
});

test('a report that is ready and unread; reading its bot\'s chat takes it away', async () => {
  await restart(() => seedRuns(srv, research, [REPORT]));
  const line = await lineOf();
  assert.equal(line.text, "Research's report is ready");
  assert.deepEqual(line.target, { kind: 'bot', id: research.id });
  assert.match(line.key, /^[0-9a-f]{12}$/);
  assert.equal((await srv.api('/read', { method: 'POST', body: { app: 'a1', chat: `bot:${research.id}` } })).status, 200);
  await srv.api('/read', { method: 'POST', body: { app: 'a1', chat: null } });
  assert.equal(await lineOf(), null, 'read');
});

test('a job that failed and has not been read ranks above a report; a deleted bot leaves it', async () => {
  const [runId] = seedRuns(srv, mail, [{ trigger: 'schedule', status: 'error', result: null, error: 'boom', jobId: job.id, jobName: 'Morning check', customPrompt: false }]);
  await restart((data) => {
    writeData(path.join(data, 'job-state.json'), { [job.id]: { status: 'error', error: 'boom', runId, at: new Date(Date.now() + 100).toISOString() } });
    seedRuns(srv, research, [{ ...REPORT }]);
  });
  const line = await lineOf();
  assert.equal(line.text, "Mail Bot's job failed");
  assert.deepEqual(line.target, { kind: 'bot', id: mail.id });
  assert.equal((await srv.api(`/bots/${mail.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await lineOf()).text, "Research's report is ready", 'the deleted bot is no longer named');
});

test('a card ranks above both; a card a run waits on above another; the card answered takes the line away', async () => {
  const run = seedRuns(srv, coder, [{ prompt: 'p' }])[0];
  await restart((data) => writeData(path.join(data, 'asks.json'), [askFor(coder, 'c1', { runs: [{ id: run, at: new Date().toISOString() }] })]));
  const line = await lineOf();
  assert.equal(line.text, 'Coder has a card in Needs you', 'no run waits on it: it waits for the brief (ADR 185)');
  assert.deepEqual(line.target, { kind: 'needs' });
  // With the looks off every card rings, so each is one a run waits on.
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { unaskedPerDay: 0 } })).status, 200);
  assert.equal((await lineOf()).text, 'Coder waits for your OK');
  await srv.api('/settings', { method: 'PUT', body: { unaskedPerDay: 3 } });
  const had = line.key;
  assert.equal((await srv.api('/asks/c1', { method: 'POST', body: { yes: false } })).status, 200);
  const after = await lineOf();
  assert.equal(after.text, "Research's report is ready");
  assert.notEqual(after.key, had);
});

test('it is not the count of unread: no digit, no chat, no dot of its own', async () => {
  const c = await chief();
  assert.equal(c.unread, c.chats.reduce((n, x) => n + x.unread, 0), 'the unread is the chats\'');
  assert.doesNotMatch(JSON.stringify(c.catchUp.text), /\d/);
  assert.equal(c.chats.length, 0, 'it is in no chat');
});

test('in the hour after a brief the line is not sent', async () => {
  await restart((data) => writeData(path.join(data, 'looks.json'), { day: '2026-12-07', posted: 1, raised: [{ id: 'b1', chatId: 'x', at: new Date().toISOString(), text: 'Morning', kind: 'brief' }] }));
  assert.equal(await lineOf(), null);
  await restart((data) => writeData(path.join(data, 'looks.json'), { day: '2026-12-07', posted: 1, raised: [{ id: 'b1', chatId: 'x', at: new Date(Date.now() - 61 * 60000).toISOString(), text: 'Morning', kind: 'brief' }] }));
  assert.ok(await lineOf(), 'an hour later it is');
});

test('a failure of more than a day ago, and one in a chat the owner has read since, are not the line', async () => {
  const old = await makeBot(srv, { name: 'Old Job', emoji: '🕰️' });
  const oldJob = (await srv.api(`/bots/${old.id}/jobs`, { method: 'POST', body: { name: 'Nightly', cron: '0 3 1 1 *', prompt: 'Check.' } })).data;
  await restart((data) => writeData(path.join(data, 'job-state.json'), { [oldJob.id]: { status: 'error', error: 'boom', runId: 'x', at: new Date(Date.now() - 2 * 86400e3).toISOString() } }));
  assert.equal((await lineOf()).text, "Research's report is ready", 'two days old: not the line');
  await restart((data) => writeData(path.join(data, 'job-state.json'), { [oldJob.id]: { status: 'error', error: 'boom', runId: 'x', at: new Date(Date.now() + 100).toISOString() } }));
  assert.equal((await lineOf()).text, "Old Job's job failed");
  await srv.api('/read', { method: 'POST', body: { app: 'a2', chat: `bot:${old.id}` } });
  await srv.api('/read', { method: 'POST', body: { app: 'a2', chat: null } });
  assert.equal((await lineOf()).text, "Research's report is ready", 'its chat was read: the owner knows');
});

test('it speaks the account\'s language', async () => {
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { language: 'pl' } })).status, 200);
  assert.equal((await lineOf()).text, 'Raport bota Research jest gotowy');
});
