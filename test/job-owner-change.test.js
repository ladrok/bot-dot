// A change a bot makes to its approved job in the run the owner started (ADR 345, changing ADR 013 and ADR 178): the
// owner asked for it in their own message, so a plain AI job is changed at once, with no "change" card, as a new one
// is (ADR 178). After outside content, in a run the owner did not start, and for a script, a call, a notify address or
// a new login, and for a change from a script job to an AI job, the change still waits beside the approved job (ADR 013).
process.env.TZ = 'UTC';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { normalizeJob } = require('../lib/jobs');
const { startServer, makeBot, self, waitFor } = require('./helpers');
const { isRunOf } = require('./carry-on-helpers');

const base = { name: 'Weekly summary', kind: 'ai', cron: '0 9 * * 1', prompt: 'Summarize the week.', assessment: 'Needs AI.' };
const approved = () => normalizeJob(base, null, 'you');
const owners = { runId: 'r1', ownerRun: true, ownerClean: true };

test('a bot changes the prompt or the time of an approved AI job at once in a clean run of the owner\'s', () => {
  const job = approved();
  const changed = normalizeJob({ ...job, prompt: 'First ask which days; then make the plan.', cron: '0 18 * * 0' }, job, 'bot', owners);
  assert.equal(changed.approved, true);
  assert.equal(changed.change, undefined, 'no change waits');
  assert.equal(changed.prompt, 'First ask which days; then make the plan.');
  assert.equal(changed.cron, '0 18 * * 0');
});

test('such a change drops a change that waited, as the owner\'s own edit does', () => {
  const job = approved();
  const waiting = normalizeJob({ ...job, prompt: 'Something proposed after a web page.' }, job, 'bot', { runId: 'r0' });
  assert.ok(waiting.change, 'it waits outside the owner\'s run');
  const changed = normalizeJob({ ...waiting, prompt: 'What the owner asked.' }, waiting, 'bot', owners);
  assert.equal(changed.change, undefined);
  assert.equal(changed.prompt, 'What the owner asked.');
});

test('the same change still waits in a run the owner did not start, or one that read outside', () => {
  const job = approved();
  const edit = { ...job, prompt: 'Different.' };
  for (const [what, from] of [['a run the owner did not start', { runId: 'r1' }], ['a run that read outside', { runId: 'r1', ownerRun: true }]]) {
    const r = normalizeJob(edit, job, 'bot', from);
    assert.ok(r.change, what);
    assert.equal(r.prompt, 'Summarize the week.', `${what}: the approved job runs as it was`);
    assert.equal(r.approved, true);
  }
});

test('a script, a call, a notify address and a new login still wait, also in a clean run of the owner\'s', () => {
  const job = approved();
  assert.ok(normalizeJob({ ...job, kind: 'script', script: 'echo hi', aiWhen: 'never' }, job, 'bot', owners).change, 'a script');
  assert.ok(normalizeJob({ ...job, call: true }, job, 'bot', owners).change, 'a call');
  assert.ok(normalizeJob({ ...job, notifyUrl: 'https://example.com/hook' }, job, 'bot', owners).change, 'a notify address');
  const script = normalizeJob({ name: 'S', kind: 'script', script: 'echo hi', aiWhen: 'never', cron: '0 9 * * *', logins: [] }, null, 'you');
  assert.ok(normalizeJob({ ...script, script: 'echo changed' }, script, 'bot', owners).change, 'a change of a script job');
  assert.ok(normalizeJob({ ...script, logins: ['Bank'] }, script, 'bot', owners).change, 'a new login');
  const changedBack = normalizeJob({ ...script, kind: 'ai', script: '', prompt: 'Do what the script did.', aiWhen: 'always' }, script, 'bot', owners);
  assert.ok(changedBack.change, 'a script job changed to an AI job');
  assert.equal(changedBack.kind, 'script', 'the approved script keeps running as it was');
  const called = { ...approved(), call: true, callMode: 'bearer' }; // a job the owner let take calls
  assert.ok(normalizeJob({ ...called, prompt: 'Different.' }, called, 'bot', owners).change, 'a job that takes calls is not a plain AI job');
});

let srv;
before(async () => { srv = await startServer(); });
after(async () => { srv.unhold?.(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); });

// The held run reads outside content (a web fetch), as Claude Code reports it; returns once botdot has noted it.
async function readsOutside(rec, runId) {
  const events = [{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'WebFetch', input: {} }] } }];
  fs.writeFileSync(path.join(srv.out, `events-${rec.n}.json`), JSON.stringify(events));
  await waitFor(async () => ((await srv.api(`/runs/${runId}`)).data.events || []).some((e) => e.type === 'assistant'), { what: 'the run to have read outside' });
}

// A bot with an approved AI job, in a run (the owner's, or the Chief's) that changes the job; answers what update said.
async function changeIn(job, { chief = false, outside = false } = {}) {
  const bot = await makeBot(srv, { name: `Gym Coach ${Math.random().toString(36).slice(2, 6)}` });
  const made = (await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { ...base, ...job.start } })).data;
  srv.hold();
  const prompt = `Change the job ${Math.random().toString(36).slice(2, 8)}`;
  const started = await (chief ? srv.asChief : srv.api)(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt } });
  const rec = await srv.nextRun((x) => x.self?.env && isRunOf(bot)(x) && x.stdin.includes(prompt), 'the run');
  let changed;
  try {
    if (outside) await readsOutside(rec, started.data.id);
    changed = await self(srv, rec.self.env.RUN_TOKEN, 'jobs', { action: 'update', id: made.id, ...job.edit });
  } finally { srv.reply('Done.'); srv.release(rec); }
  await srv.finished(started.data.id);
  srv.unhold();
  return { made, ...changed.data, saved: (await srv.api(`/bots/${bot.id}`)).data.jobs.find((j) => j.id === made.id) };
}
const PROMPT = { edit: { prompt: 'First ask which days; then make the plan.', summary: 'Ask first.' } };

test('through the server: the bot changes its approved job in the owner\'s clean run and no card waits', async () => {
  const r = await changeIn(PROMPT);
  assert.equal(r.ok, true);
  assert.equal(r.needsApproval, false);
  assert.equal(r.saved.approved, true);
  assert.equal(r.saved.change, undefined);
  assert.equal(r.saved.prompt, PROMPT.edit.prompt, 'the job is the changed one');
});

test('through the server: the same change waits after outside content and in a run the Chief started', async () => {
  for (const [what, opts] of [['after outside content', { outside: true }], ['in the Chief\'s run', { chief: true }]]) {
    const r = await changeIn(PROMPT, opts);
    assert.equal(r.needsApproval, true, what);
    assert.ok(r.saved.change, what);
    assert.equal(r.saved.prompt, base.prompt, `${what}: the approved job runs as it was`);
  }
});

test('through the server: a script of the job still waits in the owner\'s clean run', async () => {
  const r = await changeIn({ edit: { kind: 'script', script: 'echo hi', aiWhen: 'never', summary: 'Run a script.' } });
  assert.equal(r.needsApproval, true);
  assert.ok(r.saved.change);
});
