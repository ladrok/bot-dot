// Claude Code's Monitor (#641): since 2.1.310 Bash refuses a command that starts with a long `sleep` and points to
// Monitor or run_in_background. Monitor is checked against the run's Bash rules, so a bot that may run commands has it
// with no rule of its own; a Monitor rule in a bot's settings is dropped (a bare one runs any command), and a run
// without Bash has Monitor taken away. Work left running keeps the run going past its first result, to the reply.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, makeBot, heldRun } = require('./helpers');
const fs = require('fs');
const path = require('path');
const { withoutMonitor, monitorDenied, backgroundWork } = require('../lib/bots');

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.stop());

// The tools a run was given: what follows --allowedTools, up to the next flag.
const listOf = (rec, flag) => {
  const from = rec.args.indexOf(flag) + 1;
  const end = rec.args.findIndex((a, i) => i >= from && a.startsWith('--'));
  return rec.args.slice(from, end < 0 ? undefined : end);
};
async function toolsOf(allowedTools, name) {
  const bot = await makeBot(srv, { name, allowedTools });
  const h = await heldRun(srv, bot);
  const tools = { allowed: listOf(h.rec, '--allowedTools'), denied: listOf(h.rec, '--disallowedTools') };
  srv.release(h.rec);
  await srv.finished(h.run.id);
  srv.unhold();
  return tools;
}

test('a Monitor rule never reaches a run, and Monitor is denied only without Bash', () => {
  assert.deepEqual(withoutMonitor(['Read', 'Bash', 'Monitor', 'Monitor(rm *)']), ['Read', 'Bash']);
  assert.deepEqual(withoutMonitor(['Bash(git log *)', 'MonitorX']), ['Bash(git log *)', 'MonitorX']);
  assert.deepEqual(monitorDenied(['Read', 'Bash']), []);
  assert.deepEqual(monitorDenied(['Read', 'Bash(git log *)']), []);
  assert.deepEqual(monitorDenied(['Read', 'BashOutput']), ['Monitor']);
  assert.deepEqual(monitorDenied([]), ['Monitor']);
});

test('a bot that may run commands keeps Monitor, with no rule of its own', async () => {
  const { allowed, denied } = await toolsOf(['Read', 'Bash', 'Monitor'], 'Waiter');
  assert.ok(allowed.includes('Bash'), allowed.join(' '));
  assert.ok(!allowed.some((t) => /^Monitor/.test(t)), allowed.join(' '));
  assert.ok(!denied.includes('Monitor'), denied.join(' '));
});

test('a narrow Bash rule is all a bot has, even when its settings name Monitor', async () => {
  const { allowed, denied } = await toolsOf(['Read', 'Bash(git log *)', 'Monitor'], 'Logger');
  assert.ok(allowed.includes('Bash(git log *)'), allowed.join(' '));
  assert.ok(!allowed.some((t) => /^Monitor/.test(t)), allowed.join(' '));
  assert.ok(!denied.includes('Monitor'), denied.join(' '));
});

test('work left running keeps the run going to the reply after it, not its first result', async () => {
  const bot = await makeBot(srv, { name: 'Deployer', allowedTools: ['Read', 'Bash'] });
  fs.writeFileSync(path.join(srv.out, 'background'), '');
  fs.writeFileSync(path.join(srv.out, 'result.txt'), 'The page is ready.');
  try {
    const r = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Tell me when the page is ready' } });
    const meta = await srv.finished(r.data.id);
    assert.equal(meta.status, 'success', meta.error);
    assert.equal(meta.result, 'The page is ready.');
  } finally {
    fs.rmSync(path.join(srv.out, 'background'), { force: true });
    fs.rmSync(path.join(srv.out, 'result.txt'), { force: true });
  }
});

test('a run that wrote its reply and left a command running ends with that reply when the idle stop ends it (#1096)', async () => {
  const quiet = await startServer({ env: { BOT_DOT_RUN_IDLE_MS: '1500' } });
  try {
    const bot = await makeBot(quiet, { name: 'Server Starter', allowedTools: ['Read', 'Bash'] });
    fs.writeFileSync(path.join(quiet.out, 'background'), '');
    fs.writeFileSync(path.join(quiet.out, 'background-ms.txt'), '600000'); // a dev server: it never ends
    const r = await quiet.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Start the dev server' } });
    const meta = await quiet.finished(r.data.id);
    assert.equal(meta.status, 'success', meta.error);
    assert.equal(meta.backgroundStopped, 'idle');
    assert.equal(meta.result, 'I will reply once it is ready.\n\n_botdot stopped what this run left running in the background._');
    assert.equal(meta.endedBy, undefined, 'nobody ended a reply that was written');
  } finally { await quiet.stop(); }
});

// A background subagent (#1802): Claude Code 2.1.332 reports each task it starts, whatever its kind: the Agent call,
// system/task_started with the task's id, a first result that only says what it waits for, task_updated while it works,
// task_notification when it ends (completed, failed or killed) and a second result with the reply. The first result
// must not end the run: botdot ends Claude Code 5 s after it, and the subagents with it.
const subagent = (srv, spec) => fs.writeFileSync(path.join(srv.out, 'subagent.json'), JSON.stringify(spec));
const noSubagent = (srv) => { fs.rmSync(path.join(srv.out, 'subagent.json'), { force: true }); fs.rmSync(path.join(srv.out, 'result.txt'), { force: true }); };
async function subagentRun(server, spec, name) {
  const bot = await makeBot(server, { name, allowedTools: ['Read'] });
  subagent(server, spec);
  fs.writeFileSync(path.join(server.out, 'result.txt'), 'Merged: no blockers.');
  try {
    const r = await server.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Have it reviewed' } });
    return await server.finished(r.data.id);
  } finally { noSubagent(server); }
}

test('a background subagent keeps the run going to the reply it brings, past the first result and the 5 s that follow it', async () => {
  const slow = await startServer({ env: { BOT_DOT_KILL_AFTER_MS: '200' } });
  try {
    const meta = await subagentRun(slow, { ms: 1200 }, 'Auditor');
    assert.equal(meta.status, 'success', meta.error);
    assert.equal(meta.result, 'Merged: no blockers.');
    assert.equal(meta.backgroundStopped, undefined);
  } finally { await slow.stop(); }
});

for (const status of ['failed', 'killed']) {
  test(`a background subagent that ${status} lets the run end with the reply after it`, async () => {
    const meta = await subagentRun(srv, { ms: 300, status }, `Auditor ${status}`);
    assert.equal(meta.status, 'success', meta.error);
    assert.equal(meta.result, 'Merged: no blockers.');
  });
}

test('a task of a kind botdot does not know by its tool name is counted by its task_started too', async () => {
  const slow = await startServer({ env: { BOT_DOT_KILL_AFTER_MS: '200' } });
  try {
    const meta = await subagentRun(slow, { ms: 1200, tool: false }, 'Workflow Runner');
    assert.equal(meta.status, 'success', meta.error);
    assert.equal(meta.result, 'Merged: no blockers.');
  } finally { await slow.stop(); }
});

test('a task that reports as it works is not cut by the idle stop, and one that goes quiet is, with its reply so far (#1802)', async () => {
  const quiet = await startServer({ env: { BOT_DOT_RUN_IDLE_MS: '1000', BOT_DOT_KILL_AFTER_MS: '200' } });
  try {
    // 3.5 s of work in a run whose idle limit is 1 s: each task_updated line starts the 1 s again.
    const worked = await subagentRun(quiet, { ms: 3500, every: 300 }, 'Long Auditor');
    assert.equal(worked.status, 'success', worked.error);
    assert.equal(worked.result, 'Merged: no blockers.');
    assert.equal(worked.backgroundStopped, undefined);
    // The same task with nothing said for 3.5 s is silent for longer than the limit.
    const silent = await subagentRun(quiet, { ms: 3500 }, 'Quiet Auditor');
    assert.equal(silent.status, 'success', silent.error);
    assert.equal(silent.backgroundStopped, 'idle');
    assert.match(silent.result, /^Four reviewers are auditing it/);
  } finally { await quiet.stop(); }
});

test('background work is counted by the tasks Claude Code reports, and a call that never started one stays counted', () => {
  const call = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const started = (task_id, tool_use_id) => ({ type: 'system', subtype: 'task_started', task_id, tool_use_id });
  const ended = (task_id, tool_use_id, status) => ({ type: 'system', subtype: 'task_notification', task_id, tool_use_id, status });
  const w = backgroundWork();
  w.see(call('t1', 'Agent', { run_in_background: true }));
  w.see(call('t2', 'Agent', { prompt: 'in the foreground' }));
  w.see(call('t3', 'Bash', { command: 'ls' }));
  assert.equal(w.count, 1, 'only a call that asks for the background counts by its name');
  w.see(started('a1', 't1'));
  assert.equal(w.count, 1, 'its task replaces the call, it is not counted twice');
  w.see(started('b2', 't9')); // a kind of task with no call botdot knows by name
  assert.equal(w.count, 2);
  w.see(call('t4', 'Monitor', { command: 'tail -f log' })); // refused: no task is ever reported for it
  assert.equal(w.count, 3);
  w.see(ended('a1', 't1', 'completed'));
  w.see(ended('b2', 't9', 'killed'));
  assert.equal(w.count, 1, 'what never started is left until Claude Code exits');
  w.see(ended('zz', 'nothing', 'failed')); // a notification for a task botdot never saw start ends the oldest call that waits
  assert.equal(w.count, 0);
  w.see(ended('zz', 'nothing', 'failed'));
  assert.equal(w.count, 0, 'never below none');
});
