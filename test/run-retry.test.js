// "Try again" on a run that did not finish (docs/api.md, "Try again"): the bot starts the same request again, told that
// the owner pressed Try again and that what the run did may be done already. A failed run says in plain words that it
// could not finish, and what Claude Code said stays in `error` (Details). Against the stand-in for Claude.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot } = require('./helpers');
const { kit } = require('./carry-on-helpers');
const { mayRetry, withProblem } = require('../lib/problems');

let srv, lastRun, carriedOn, startsNothing;
before(async () => { srv = await startServer(); ({ lastRun, carriedOn, startsNothing } = kit(srv)); });
after(async () => { srv.unhold(); await srv.stop(); });

const RAW = 'df: /mnt/photos: Transport endpoint is not connected';
const breaks = () => fs.writeFileSync(path.join(srv.out, 'error-result.txt'), RAW);
const works = () => fs.rmSync(path.join(srv.out, 'error-result.txt'), { force: true });
const ask = async (bot, prompt) => srv.finished((await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt } })).data.id);
const retry = (run, as = srv.api) => as(`/runs/${run.id}/retry`, { method: 'POST' });

test('a failed run says it could not finish without what Claude Code said, and offers Try again', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('run-retry'));
  const bot = await makeBot(srv, { name: 'Drive Watch', emoji: '💽' });
  breaks();
  const failed = await ask(bot, 'Check the drive');
  works();
  assert.equal(failed.status, 'error');
  const run = (await srv.api(`/runs/${failed.id}`)).data;
  assert.deepEqual(run.failure, { text: "Something went wrong and I couldn't finish.", retry: true });
  assert.equal(run.error, RAW, 'the raw text stays in the run, for Details');
  assert.match(run.problem, /It said: “df: \/mnt\/photos: Transport endpoint is not connected”/, 'an app without `failure` still reads `problem`');
  assert.equal((await srv.api(`/runs?botId=${bot.id}`)).data.find((r) => r.id === failed.id).failure.retry, true, 'the list says it too');
});

test('Try again starts the same request again, once, and tells the bot what to check first', async () => {
  const bot = await makeBot(srv, { name: 'Mailer', emoji: '📮' });
  breaks();
  const failed = await ask(bot, 'Send the weekly summary to Anna');
  works();
  const r = await retry(failed);
  assert.equal(r.status, 202, JSON.stringify(r.data));
  assert.ok(['started', 'queued'].includes(r.data.status), r.data.status);
  const next = await carriedOn(bot, failed);
  assert.equal(next.status, 'success');
  assert.equal(next.prompt, 'Send the weekly summary to Anna');
  const said = (await lastRun(bot)).stdin;
  assert.match(said, /the owner pressed Try again/);
  assert.match(said, /check before you do any of it again/);
  assert.match(said, /Send the weekly summary to Anna/);
  // The same failure is tried again once: the run that carried on is its later run.
  const again = await retry(failed);
  assert.equal(again.status, 409);
  assert.match(again.data.error, /can't be tried again/);
  await startsNothing(bot, 2);
});

test('Try again is offered for a failure only, and is the owner\'s alone', async () => {
  const bot = await makeBot(srv, { name: 'Steady', emoji: '🧱' });
  const fine = await ask(bot, 'Say hello');
  assert.equal(fine.status, 'success');
  assert.equal((await srv.api(`/runs/${fine.id}`)).data.failure, undefined);
  assert.equal((await retry(fine)).status, 409, 'a run that finished well has nothing to try again');
  breaks();
  const failed = await ask(bot, 'Check the drive');
  works();
  assert.equal((await retry(failed, srv.asChief)).status, 403);
  assert.equal((await srv.api('/runs/not-a-run/retry', { method: 'POST' })).status, 404);
  assert.equal((await srv.api(`/runs?botId=${bot.id}`)).data.length, 2, 'nothing was started by the refusals');
});

test('mayRetry: an error in the bot\'s own chat within the day, started by the owner, a job or a teammate', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const run = { status: 'error', trigger: 'manual', startedAt: '2026-12-22T11:00:00Z', endedAt: '2026-12-22T11:01:00Z' };
  assert.equal(mayRetry(run, now), true);
  assert.equal(mayRetry({ ...run, trigger: 'schedule', jobId: 'j1' }, now), true, 'a job\'s run');
  assert.equal(mayRetry({ ...run, trigger: 'bot', fromBot: { id: 'b2', name: 'Mailer' } }, now), true, 'a teammate\'s request');
  for (const no of [{ status: 'stopped' }, { status: 'interrupted' }, { status: 'success' }, { startedBy: 'chief' }, { groupId: 'g1' }, { kind: 'script' }, { trigger: 'review' }, { carriesOnAfterLimit: true }, { endedAt: '2026-12-21T11:00:00Z' }]) {
    assert.equal(mayRetry({ ...run, ...no }, now), false, JSON.stringify(no));
  }
  assert.equal(withProblem({ ...run, endedAt: '2026-12-01T00:00:00Z', startedAt: '2026-12-01T00:00:00Z' }).failure.retry, undefined, 'an old failure has no Try again');
});
