// What went wrong in a run is said in the account's language (ADR 108): the run's `problem`, a Chief reply's `error`
// and the line under a job, on the web page and in the Android app alike. The raw error inside the quotes stays as
// Claude Code wrote it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const i18n = require('../lib/i18n');
const problems = require('../lib/problems');
const { friendlyProblem, withProblem, claudeTooOld } = problems;
const { lastOf } = require('../lib/jobs');

const OTHERS = i18n.offered().filter((l) => l !== 'en');
const PAYMENT = 'API Error: 402 Insufficient Balance (request_id: abc123)';

test('a failed run is said in the account\'s language, with the raw error left as it came', () => {
  const run = { status: 'error', error: PAYMENT };
  assert.equal(friendlyProblem(run, undefined, { language: 'en' }), `Something went wrong and I couldn't finish. It said: “${PAYMENT}”. The details show everything that happened.`);
  assert.equal(friendlyProblem(run, undefined, { language: 'pl' }), `Coś poszło nie tak i nie mogłem skończyć. Komunikat: „${PAYMENT}”. Szczegóły pokazują wszystko, co się stało.`);
  assert.equal(withProblem({ ...run, id: 'r1' }, 'pl').problem, friendlyProblem(run, undefined, { language: 'pl' }));
  assert.equal(friendlyProblem(run, '', { details: false, language: 'pl' }), `Coś poszło nie tak i nie mogłem skończyć. Komunikat: „${PAYMENT}”.`);
});

test('every kind of problem has its text in every offered language', () => {
  const kinds = [
    { status: 'error', error: PAYMENT },
    { status: 'error' },
    { status: 'error', error: 'Not logged in · Please run /login' },
    { status: 'error', error: 'Failed to authenticate. API Error: 401' },
    { status: 'error', error: 'Failed to authenticate. API Error: 401', jobName: 'Mail' },
    { status: 'error', error: 'Input must be provided either through stdin' },
    { status: 'error', error: 'Reached max turns (30)' },
    { status: 'error', error: 'getaddrinfo ENOTFOUND api.anthropic.com' },
    { status: 'error', error: 'ECONNRESET', steps: 3, jobName: 'Mail' },
    { status: 'error', error: 'You have hit your usage limit' },
    { status: 'error', error: 'You have hit your usage limit', limitOf: 'Z.ai' },
    { status: 'error', error: 'x', carriesOnAfterLimit: true },
    { status: 'error', error: 'x', carriesOnAfterLimit: true, limitOf: 'Z.ai' },
    { status: 'error', error: '529 overloaded' },
    { status: 'error', error: 'No space left on device' },
    { status: 'error', error: 'Claude Code (2.1.0) finished without a reply botdot could read. A Claude Code update may have changed how it answers; botdot needs an update to match.' },
    { status: 'error', error: claudeTooOld('1.0.2') },
    { status: 'error', error: claudeTooOld('') },
    { status: 'stopped' }, { status: 'interrupted' },
    ...Object.keys(problems.ENDED).map((endedBy) => ({ status: 'stopped', endedBy })),
  ];
  for (const lang of OTHERS) {
    for (const k of kinds) {
      const english = friendlyProblem(k, undefined, { language: 'en' });
      const said = friendlyProblem(k, undefined, { language: lang });
      assert.notEqual(said, english, `${lang}: ${JSON.stringify(k)} is still English`);
      assert.equal(said.includes('{'), false, `${lang}: ${said}`);
    }
  }
  for (const lang of OTHERS) for (const endedBy of Object.keys(problems.REPLY_ENDED)) assert.notEqual(i18n.said(lang, problems.REPLY_ENDED[endedBy]), problems.REPLY_ENDED[endedBy], `${lang}: reply ${endedBy}`);
});

test('a limit or an outage names the provider and keeps its words', () => {
  assert.equal(friendlyProblem({ status: 'error', error: 'hit your usage limit', limitOf: 'Z.ai' }, undefined, { language: 'pl' }), 'Limit użycia Z.ai się wyczerpał, więc się zatrzymałem. Spróbuj ponownie, gdy się odnowi.');
  assert.equal(friendlyProblem({ status: 'error', error: 'ECONNRESET', steps: 2, jobName: 'Mail' }, undefined, { language: 'pl' }), 'Straciłem połączenie z serwerami Claude, więc nie skończyłem. Ten komputer nie miał internetu. Spróbuję ponownie o następnej zaplanowanej porze.');
});

test('a run that was ended, a Claude Code that is too old and no space are said in the language too', () => {
  assert.equal(friendlyProblem({ status: 'stopped', endedBy: 'owner' }, undefined, { language: 'pl' }), 'Zatrzymałeś ten przebieg, zanim się skończył.');
  assert.match(friendlyProblem({ status: 'error', error: claudeTooOld('1.0.2') }, undefined, { language: 'pl' }), /^Claude Code na tym komputerze jest zbyt stary dla botdot \(1\.0\.2\)/);
  assert.equal(friendlyProblem({ status: 'error', error: 'ENOSPC: no space left on device' }, undefined, { language: 'pl' }), 'Brak miejsca na serwerze.');
  assert.equal(i18n.said('pl', problems.REPLY_ENDED.owner), 'Zatrzymałeś tę odpowiedź.');
});

test('a failure held through the night says how often, in the language', () => {
  const held = { status: 'error', error: PAYMENT, reporting: 'delivered', row: { failures: 3, since: new Date(2026, 9, 6, 2, 0).toISOString() } };
  assert.match(withProblem(held, 'en').problem, /^Failed 3 times since 02:00\. Something went wrong/);
  assert.match(withProblem(held, 'pl').problem, /^Nie udało się 3 razy od 02:00\. Coś poszło nie tak/);
});

test('without a language the account\'s own is used', () => {
  try {
    problems.use(() => 'pl');
    assert.match(withProblem({ status: 'error', error: PAYMENT }).problem, /^Coś poszło nie tak/);
    problems.use(() => 'xx'); // not offered: English
    assert.match(withProblem({ status: 'error', error: PAYMENT }).problem, /^Something went wrong/);
    problems.use(() => { throw new Error('no settings'); });
    assert.match(withProblem({ status: 'error', error: PAYMENT }).problem, /^Something went wrong/);
  } finally { problems.use(() => 'en'); }
});

test('the line under a job is in the language, with the problem inside it', () => {
  const now = new Date(2026, 9, 6, 15, 0);
  const at = new Date(2026, 9, 6, 14, 0).toISOString();
  const since = new Date(2026, 9, 5, 9, 0).toISOString();
  const problem = friendlyProblem({ status: 'error', error: PAYMENT }, undefined, { language: 'pl' });
  assert.equal(lastOf({ status: 'error', at, row: { failures: 1, since: at } }, { now, problem, lang: 'pl' }).text, `Ostatni przebieg o 14:00: nie udało się. ${problem}`);
  assert.equal(lastOf({ status: 'error', at, row: { failures: 5, since } }, { now, lang: 'pl' }).text, 'Ostatni przebieg o 14:00: nie udało się, 5 razy z rzędu od 5 paź o 09:00.');
  assert.equal(lastOf({ status: 'error', at, row: { failures: 5, since } }, { now, lang: 'en' }).text, 'Last run at 14:00: failed, 5 times in a row since 5 Oct at 09:00.');
  assert.equal(lastOf({ status: 'missed', at, why: 'botdot was off.' }, { now, lang: 'pl' }).text, 'Nie uruchomiono o 14:00: botdot był wyłączony.');
  assert.equal(lastOf({ status: 'missed', at: since, why: 'Mail Bot had 4 things waiting.' }, { now, lang: 'pl' }).text, 'Nie uruchomiono 5 paź o 09:00: W kolejce bota Mail Bot czekało 4 rzeczy.');
  assert.equal(lastOf({ status: 'missed', at, why: "Z.ai's usage limit was reached." }, { now, lang: 'en' }).text, "Did not run at 14:00: Z.ai's usage limit was reached.");
  for (const lang of OTHERS) {
    for (const state of [{ status: 'error', at, row: { failures: 2, since } }, { status: 'success', at: since }, { status: 'held', at }, { status: 'missed', at, why: 'Claude was signed out.' }]) {
      const text = lastOf(state, { now, lang }).text;
      assert.notEqual(text, lastOf(state, { now, lang: 'en' }).text, `${lang}: ${JSON.stringify(state)}`);
      assert.equal(/\{|undefined|NaN/.test(text), false, `${lang}: ${text}`);
    }
  }
});

// ---- through the server ----
const fs = require('fs');
const path = require('path');
const { startServer, makeBot } = require('./helpers');

test('a Polish account is shown a failed run in Polish, by the run and the run list', async () => {
  const srv = await startServer();
  try {
    assert.equal((await srv.api('/settings', { method: 'PUT', body: { language: 'pl' } })).status, 200);
    const bot = await makeBot(srv, { name: 'Payer', emoji: '💸' });
    fs.writeFileSync(path.join(srv.out, 'error-result.txt'), PAYMENT);
    const run = (await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Pay it' } })).data;
    const ended = await srv.finished(run.id);
    const POLISH = `Coś poszło nie tak i nie mogłem skończyć. Komunikat: „${PAYMENT}”. Szczegóły pokazują wszystko, co się stało.`;
    assert.equal(ended.status, 'error');
    assert.equal(ended.problem, POLISH);
    assert.equal((await srv.api(`/runs/${run.id}`)).data.problem, POLISH);
    assert.equal((await srv.api(`/runs?botId=${bot.id}`)).data.find((r) => r.id === run.id).problem, POLISH);
    // Back to English: the same run reads in English, nothing is kept in the other language.
    assert.equal((await srv.api('/settings', { method: 'PUT', body: { language: 'en' } })).status, 200);
    assert.equal((await srv.api(`/runs/${run.id}`)).data.problem, `Something went wrong and I couldn't finish. It said: “${PAYMENT}”. The details show everything that happened.`);
  } finally {
    fs.rmSync(path.join(srv.out, 'error-result.txt'), { force: true });
    await srv.stop();
  }
});

const { restartServer, waitFor } = require('./helpers');

test('a Polish account is told in Polish that a job of the Chief could not run', async () => {
  const srv = await startServer();
  try {
    assert.equal((await srv.api('/settings', { method: 'PUT', body: { language: 'pl' } })).status, 200);
    const job = (await srv.api('/chief/jobs', { method: 'POST', body: { name: 'HN watch', task: 'Look on Hacker News', cron: '0 9 * * 1' } })).data;
    fs.writeFileSync(path.join(srv.out, 'error-result.txt'), PAYMENT);
    assert.equal((await srv.api(`/chief/jobs/${job.id}/run`, { method: 'POST' })).status, 202);
    const said = await waitFor(async () => {
      const chat = (await srv.api('/chief')).data.chats.find((c) => c.title === 'HN watch');
      return chat ? chat.preview : null;
    }, { what: 'the job to say it could not run' });
    assert.match(said, /^Twoje zadanie „HN watch” nie mogło się uruchomić: /);
    assert.doesNotMatch(said, /could not run/);
  } finally {
    fs.rmSync(path.join(srv.out, 'error-result.txt'), { force: true });
    await srv.stop();
  }
});

test('a Polish account reads the line under a failed job of a bot in Polish', async () => {
  const srv = await startServer();
  try {
    assert.equal((await srv.api('/settings', { method: 'PUT', body: { language: 'pl' } })).status, 200);
    const bot = await makeBot(srv, { name: 'Scripter', emoji: '📜' });
    const job = (await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { kind: 'script', name: 'Fails', cron: '0 3 * * *', script: 'exit 3', aiWhen: 'never', assessment: 'No AI' } })).data;
    if (!job.approved) await srv.api(`/bots/${bot.id}/jobs/${job.id}/approve`, { method: 'POST', body: { approve: true } });
    assert.deepEqual((await srv.api(`/bots/${bot.id}/jobs/${job.id}/run`, { method: 'POST' })).data, { started: 'script' });
    const last = await waitFor(async () => { const l = (await srv.api(`/bots/${bot.id}`)).data.jobs[0].last; return l?.status === 'error' ? l : null; }, { what: 'the job to fail' });
    assert.match(last.text, /^Ostatni przebieg o \d\d:\d\d: nie udało się/);
    assert.doesNotMatch(last.text, /Last run/);
  } finally {
    await srv.stop();
  }
});

test('a reply that a restart cut off says so in the account\'s language', async (t) => {
  let own = await startServer();
  t.after(async () => { own.unhold(); await own.stop(); });
  assert.equal((await own.api('/settings', { method: 'PUT', body: { language: 'pl' } })).status, 200);
  const chat = (await own.api('/chief/chats', { method: 'POST' })).data;
  own.hold();
  await own.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Count the stars' } });
  await own.nextRun((x) => !!x.botdot && x.stdin.includes('Count the stars'), 'the Chief turn');
  own = await restartServer(own, (data) => fs.rmSync(path.join(data, '..', 'fake', 'hold'), { force: true }));
  const done = (await own.api(`/chief/chats/${chat.id}`)).data;
  assert.equal(done.messages.at(-1).error, 'Tę odpowiedź przerwano, bo botdot uruchomił się ponownie.');
});

test('successful and quiet runs need no account language lookup', () => {
  let reads = 0;
  try {
    problems.use(() => { reads++; return 'pl'; });
    withProblem({ status: 'success', result: 'Done' });
    assert.equal(withProblem({ status: 'success', passed: true }).quiet, true);
    assert.equal(reads, 0);
    assert.equal(withProblem({ status: 'error', error: 'ENOSPC: no space left on device' }).problem, 'Brak miejsca na serwerze.');
    assert.equal(reads, 1);
  } finally { problems.use(() => 'en'); }
});
