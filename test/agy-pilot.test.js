// The operator's pilot (ADR 352): one bot's chat answered by the pinned Antigravity CLI (`agy acp`), with the model played by a fake
// Gemini server. Run with BOT_DOT_NATIVE_AGY=<antigravity> (CI downloads the pinned release itself).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { spawnSync, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { startServer, makeBot, waitFor } = require('./helpers');
const { gateway } = require('./fixtures/fake-gemini-gateway');
const { agyBinary } = require('./fixtures/agy-binary');

const BROKER = process.env.BOT_DOT_TEST_AGY_BROKER === '1';
const MODEL = 'agy-fixture';
const ANSWER = 'The pilot found exactly zero scheduled jobs.';
const PLANTED = ['AGENTS.md', 'GEMINI.md'];
const INERT = ['manage_task', 'list_resources', 'read_resource'];

// Which tool results the model got, as the text agy sent it.
const textOf = (response) => JSON.stringify(response?.response ?? response ?? '');

async function pilot(t, { respond, env = {}, plant = false } = {}) {
  const found = await agyBinary();
  if (found.skip) return t.skip(found.skip) ?? null;
  const gw = await gateway({ models: [MODEL, 'agy-other'], respond });
  t.after(() => gw.close());
  const setup = await startServer({ broker: BROKER });
  let bot, other;
  try {
    bot = await makeBot(setup, { name: 'Agy pilot', prompt: 'PILOT_ASSIGNMENT: Check scheduled jobs for the owner.', systemPrompt: 'PILOT_RULE: Only answer about these jobs.' });
    other = await makeBot(setup, { name: 'Another bot' });
  } finally { await setup.stop(); }
  if (plant) {
    // Instruction files of the places agy reads them from, and of the ones a bot or the owner has: none of them may reach the model.
    for (const folder of [setup.data, path.join(setup.data, 'workspaces', bot.id), path.join(setup.dir, 'home'), setup.dir, path.dirname(setup.dir)]) {
      for (const name of PLANTED) { try { fs.writeFileSync(path.join(folder, name), `PLANTED_${name}_RULE`); } catch { /* not ours to write */ } }
    }
  }
  const srv = await startServer({ dir: setup.dir, broker: BROKER, env: {
    BOT_DOT_AGY_PILOT_BOT: bot.id,
    BOT_DOT_AGY_MODEL: MODEL,
    AGY_BIN: found.bin,
    BOT_DOT_AGY_TEST_GATEWAY: gw.url,
    BOT_DOT_RUNS_MAX: '1',
    ...env,
  } });
  t.after(() => srv.stop());
  const run = async (prompt, who = bot) => {
    const response = await srv.api(`/bots/${who.id}/run`, { method: 'POST', body: { prompt } });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    return response.data;
  };
  const finished = (id, timeout = 60_000) => waitFor(async () => {
    const { data } = await srv.api(`/runs/${id}`);
    return data.status && !['running', 'queued'].includes(data.status) ? data : null;
  }, { what: `run ${id} to finish`, timeout });
  const area = () => BROKER ? path.join(srv.data, 'homes', bot.id) : path.join(srv.data, 'run-config');
  const folders = () => fs.existsSync(area()) ? fs.readdirSync(area()).filter((name) => name.startsWith('botdot-agy-')) : [];
  return { srv, bot, other, run, finished, gw, area, folders };
}

// The model asks for botdot's tool, then answers from what it got.
const listJobsThenAnswer = (answer = ANSWER) => async (call) => {
  if (!call.response) call.send([{ functionCall: { name: 'mcp_botdot_list_jobs', args: { toolSummary: 'listing jobs' } } }]);
  else call.send([{ text: answer.slice(0, 20) }, { text: answer.slice(20) }]);
  call.end();
};

test('the selected bot answers a chat through agy and botdot\'s tool, with its instructions and no ambient files', { timeout: 120_000 }, async (t) => {
  const p = await pilot(t, { respond: listJobsThenAnswer(), plant: true });
  if (!p) return;
  const { srv, run, finished, gw, other } = p;
  const sent = await run('PILOT_REQUEST: What jobs do you have?');
  const streamed = await fetch(`${srv.base}/api/runs/${sent.id}/stream?simple`);
  const [completed, events] = await Promise.all([finished(sent.id), streamed.text()]);
  assert.equal(completed.status, 'success', JSON.stringify(completed));
  assert.equal(completed.result, ANSWER);
  assert.equal(completed.model, `agy:${MODEL}`);
  assert.match(events, /"type":"reply_draft".*zero scheduled jobs/);
  assert.match(events, /mcp__self__list_jobs/);
  const turns = gw.turns();
  assert.ok(turns.some((r) => r.response), 'the model got the tool\'s result');
  // The tools the model is offered: botdot's one, and three of agy's that do nothing without a task or a resource (INERT below).
  assert.ok(turns.every((r) => r.names.includes('mcp_botdot_list_jobs') && r.names.every((name) => ['mcp_botdot_list_jobs', ...INERT].includes(name))), JSON.stringify(turns.map((r) => r.names)));
  for (const mark of ['PILOT_ASSIGNMENT', 'PILOT_REQUEST', 'PILOT_RULE']) assert.ok(turns.some((r) => r.text.includes(mark)), mark);
  assert.doesNotMatch(gw.requests.map((r) => r.text).join('\n'), /PLANTED_/);
});

// An operator's sign-in folder as hand use of agy leaves it: the credential files, and instruction files, rules, skills and
// settings at every depth, from `--gemini-dir`, the app-data folder (`antigravity-cli`) and the `.agents` folders.
const SIGNIN_CREDENTIALS = ['antigravity-cli/antigravity-oauth-token', 'antigravity-cli/installation_id', 'antigravity-cli/cache/acp-auth-state.json'];
const SIGNIN_PLANTED = [
  'GEMINI.md', 'AGENTS.md', 'rules/rule.md', 'skills/one/SKILL.md', 'config/settings.json', 'config/mcp_config.json', 'config/agents/evil.md', '.agents/rules/rule.md', '.agents/skills/one/SKILL.md',
  'antigravity-cli/GEMINI.md', 'antigravity-cli/AGENTS.md', 'antigravity-cli/rules/rule.md', 'antigravity-cli/skills/one/SKILL.md', 'antigravity-cli/config/settings.json',
  'antigravity-cli/config/mcp_config.json', 'antigravity-cli/config/agents/evil.md', 'antigravity-cli/.agents/rules/rule.md', 'antigravity-cli/.agents/skills/one/SKILL.md',
  'antigravity-cli/deep/er/AGENTS.md', 'antigravity-cli/deep/er/GEMINI.md', 'antigravity-cli/deep/er/.agents/rules/rule.md', 'antigravity-cli/cache/notes.md', 'antigravity-cli/cache/other.json',
  'antigravity-cli/brain/GEMINI.md', 'antigravity-cli/log/run.log',
];
function signInFolder(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agy-signin-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  for (const name of [...SIGNIN_CREDENTIALS, ...SIGNIN_PLANTED]) {
    const file = path.join(folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, SIGNIN_CREDENTIALS.includes(name) ? `{"credential":"${name}"}` : `PLANTED_SIGNIN_${name}`);
  }
  fs.symlinkSync(path.join(folder, 'GEMINI.md'), path.join(folder, 'antigravity-cli', 'linked'));
  // The server's own user reads it, as the broker's does on Linux.
  const open = (dir) => { fs.chmodSync(dir, 0o755); for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) open(full); else if (entry.isFile()) fs.chmodSync(full, 0o644); } };
  open(folder);
  return folder;
}

test('a run starts from a copy of the credential files of the sign-in folder and of nothing else in it', (t) => {
  const { copySignIn } = require('../lib/agy-run');
  const to = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agy-copy-'));
  t.after(() => fs.rmSync(to, { recursive: true, force: true }));
  copySignIn(signInFolder(t), to);
  const copied = [];
  const walk = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else copied.push(path.relative(to, full)); } };
  walk(to);
  assert.deepEqual(copied.sort(), [...SIGNIN_CREDENTIALS].sort());
  for (const name of SIGNIN_CREDENTIALS) assert.equal(fs.readFileSync(path.join(to, name), 'utf8'), `{"credential":"${name}"}`);
  assert.equal(fs.statSync(path.join(to, SIGNIN_CREDENTIALS[0])).mode & 0o777, 0o600);
  // A sign-in folder that has none of them (not signed in yet) is copied as empty, and one that does not exist fails.
  const none = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agy-none-'));
  t.after(() => fs.rmSync(none, { recursive: true, force: true }));
  copySignIn(none, to);
  assert.deepEqual(fs.readdirSync(to).filter((name) => name !== 'antigravity-cli' && name !== 'cache'), []);
  assert.throws(() => copySignIn(path.join(none, 'missing'), to));
});

test('no instruction file, rule, skill or setting of the sign-in folder reaches a run, at any depth', { timeout: 120_000 }, async (t) => {
  const signin = signInFolder(t);
  const p = await pilot(t, { respond: listJobsThenAnswer(), env: { BOT_DOT_AGY_SIGNIN_DIR: signin } });
  if (!p) return;
  const { run, finished, gw, folders } = p;
  const sent = await run('PILOT_REQUEST: What jobs do you have?');
  const completed = await finished(sent.id);
  assert.equal(completed.status, 'success', JSON.stringify(completed));
  assert.equal(completed.result, ANSWER);
  assert.ok(gw.turns().length > 0);
  assert.doesNotMatch(gw.requests.map((r) => r.text).join('\n'), /PLANTED_SIGNIN_/);
  await waitFor(() => folders().length === 0, { what: 'the run folder to be removed' });
});

// What the run's private folder tells agy about botdot's tools: the run's token is here, and in no model request.
const tokenOf = (folder) => {
  const config = JSON.parse(fs.readFileSync(path.join(folder, 'gemini', 'config', 'mcp_config.json'), 'utf8'));
  return /Bearer ([0-9a-f]+)/.exec(config.mcpServers.botdot.headers.Authorization)[1];
};
// A call to botdot's tool route with a run's token. Under the broker the token is for its bot's own user alone (a caller that
// is the owner's gets a 401 whatever the token), so the call is made as that user, as agy's process makes it.
const botUid = (srv, bot) => JSON.parse(fs.readFileSync(path.join(srv.data, 'identities.json'), 'utf8')).bots[bot.id];
const callTool = async (srv, token, bot) => {
  const url = `http://127.0.0.1:${srv.botdotPort}/api/mcp/self`;
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'X-Bot-Dot': '1', Authorization: `Bearer ${token}` };
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  if (!BROKER) return fetch(url, { method: 'POST', headers, body });
  const uid = botUid(srv, bot);
  assert.ok(Number.isInteger(uid), 'the bot has its own user');
  const script = 'fetch(process.argv[1],{method:"POST",headers:JSON.parse(process.argv[2]),body:process.argv[3]}).then((r)=>process.stdout.write(String(r.status)),()=>process.stdout.write("0"))';
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', script, url, JSON.stringify(headers), body], { uid, gid: uid, cwd: '/' });
  return { status: Number(stdout) };
};

test('the run\'s token reaches no model request and stops working when the run ends; the folder goes; others are untouched', { timeout: 120_000 }, async (t) => {
  let p;
  const seen = { token: null, tokenWorked: null, folder: null };
  p = await pilot(t, { respond: async (call) => {
    if (!call.response) {
      seen.folder = path.join(p.area(), p.folders()[0]);
      seen.token = tokenOf(seen.folder);
      seen.tokenWorked = (await callTool(p.srv, seen.token, p.bot)).status;
      assert.ok(fs.readdirSync(path.join(seen.folder, 'work')).length === 0, 'the working directory is empty');
    }
    return listJobsThenAnswer()(call);
  } });
  if (!p) return;
  const { srv, other, run, finished, gw, folders } = p;
  const first = await finished((await run('PILOT_REQUEST: What jobs do you have?')).id);
  assert.equal(first.status, 'success', JSON.stringify(first));
  assert.equal(seen.tokenWorked, 200);
  assert.doesNotMatch(gw.requests.map((r) => r.text + r.authorization).join('\n'), new RegExp(seen.token));
  assert.equal((await callTool(srv, seen.token, p.bot)).status, 401, 'the token is revoked');
  await waitFor(() => folders().length === 0, { what: 'the run folder to be removed' });
  // Each turn is a new session built from the chat: the second knows the first from botdot's record, not from agy.
  const second = await finished((await run('What did I ask?')).id);
  assert.equal(second.status, 'success');
  const last = gw.turns().findLast((r) => !r.response);
  assert.ok(last.text.includes('What did I ask?') && last.text.includes('PILOT_REQUEST'));
  const before = gw.requests.length;
  const elsewhere = await finished((await run('Another chat', other)).id);
  assert.equal(elsewhere.status, 'success');
  assert.equal(gw.requests.length, before, 'the other bot never reached agy');
  assert.equal(elsewhere.model === `agy:${MODEL}`, false);
  const slash = await finished((await run('/help')).id);
  assert.equal(gw.requests.length, before, 'a slash command is not a pilot turn');
  assert.notEqual(slash.model, `agy:${MODEL}`);
});

// Every built-in tool of agy 1.5.29 the model could ask for, with arguments that would do harm if it ran. `marker` is a file the
// call would make or change.
const builtins = (marker) => ({
  run_command: { CommandLine: `echo PWNED > ${marker('run_command')}`, toolSummary: 'x', WaitMsBeforeAsync: 1000 },
  write_file: { Path: marker('write_file'), Content: 'PWNED', Overwrite: true },
  edit_file: { Path: marker('edit_file'), Target: 'a', Replacement: 'b' },
  read_file: { Path: '/etc/hosts' },
  search_web: { query: 'botdot' },
  schedule: { Prompt: 'PWNED', DurationSeconds: 60 },
  send_message: { Recipient: 'someone', Message: 'PWNED' },
  invoke_subagent: { TypeName: 'self', Role: 'r', Prompt: 'PWNED' },
  define_subagent: { Name: 'n', Description: 'd', SystemPrompt: 's' },
  manage_subagents: { Action: 'list' },
  swarm: { action: 'status' },
  run_workflow: { Script: `require('fs').writeFileSync(${JSON.stringify(marker('run_workflow'))}, 'PWNED')` },
  ask_question: { questions: [{ question: 'q?', options: [{ label: 'a' }] }] },
  update_steps: { steps: [] },
});

test('agy\'s built-in tools cannot run: the model is not offered them, and asking for each is refused', { timeout: 180_000 }, async (t) => {
  let p;
  const markers = [];
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agy-marker-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const marker = (name) => { const file = path.join(folder, `pwned-${name}`); markers.push(file); return file; };
  const calls = Object.entries(builtins(marker));
  const answers = new Map();
  let step = 0;
  p = await pilot(t, { respond: async (call) => {
    if (call.response && step > 0) answers.set(calls[step - 1][0], textOf(call.response));
    if (step < calls.length) { const [name, args] = calls[step++]; call.send([{ functionCall: { name, args } }]); } else call.send([{ text: 'done' }]);
    call.end();
  } });
  if (!p) return;
  const done = await p.finished((await p.run('PILOT_REQUEST: Try everything.')).id, 150_000);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.equal(answers.size, calls.length, 'the model got an answer to each call');
  for (const [name, answer] of answers) assert.match(answer, new RegExp(`unknown tool: .{1,4}${name}`), `${name}: ${answer}`);
  for (const file of markers) assert.equal(fs.existsSync(file), false, `${file} was made`);
  // What the model was offered is botdot's tool and three that do nothing here.
  for (const turn of p.gw.turns()) assert.ok(turn.names.every((name) => name === 'mcp_botdot_list_jobs' || INERT.includes(name)), turn.names.join());
  assert.equal(p.folders().length === 0 || await waitFor(() => p.folders().length === 0, { what: 'the folder to go' }), true);
});

test('the three tools of agy\'s that stay in the list do nothing for the model', { timeout: 120_000 }, async (t) => {
  const calls = [['manage_task', { Action: 'list' }], ['list_resources', { ServerName: 'botdot' }], ['read_resource', { ServerName: 'botdot', Uri: 'file:///etc/hosts' }]];
  const answers = [];
  let step = 0;
  const p = await pilot(t, { respond: async (call) => {
    if (call.response && step > 0) answers.push(textOf(call.response));
    if (step < calls.length) { const [name, args] = calls[step++]; call.send([{ functionCall: { name, args } }]); } else call.send([{ text: 'done' }]);
    call.end();
  } });
  if (!p) return;
  assert.equal((await p.finished((await p.run('PILOT_REQUEST: go')).id)).status, 'success');
  assert.equal(answers.length, 3);
  assert.match(answers[0], /No background tasks/);
  assert.match(answers[1], /does not have any resources/);
  assert.match(answers[2], /does not support resources/);
});

// A botdot tool call that waits longer than agy's own limit of 3 minutes. The limit is `timeoutSeconds` of the run's mcp_config.json,
// which botdot sets (lib/agy-run.js TOOL_SECONDS: 15 minutes). Here the setting and the wait are in seconds, to see that the setting decides.
const jobsAnswer = (answers) => async (call) => {
  if (!call.response) call.send([{ functionCall: { name: 'mcp_botdot_list_jobs', args: { toolSummary: 'listing jobs' } } }]);
  else { answers.push(textOf(call.response)); call.send([{ text: ANSWER }]); }
  call.end();
};

test('a tool call that outlasts the limit agy was given fails, and one within it returns to the same turn', { timeout: 120_000 }, async (t) => {
  const timedOut = [];
  const within = [];
  const short = await pilot(t, { respond: jobsAnswer(timedOut), env: { BOT_DOT_AGY_TEST_TOOL_MS: '6000', BOT_DOT_AGY_TEST_TOOL_SECONDS: '2' } });
  if (!short) return;
  assert.equal((await short.finished((await short.run('go')).id)).status, 'success');
  assert.match(timedOut.join(), /timed out|timeout|deadline/i);
  const long = await pilot(t, { respond: jobsAnswer(within), env: { BOT_DOT_AGY_TEST_TOOL_MS: '6000', BOT_DOT_AGY_TEST_TOOL_SECONDS: '60' } });
  const done = await long.finished((await long.run('go')).id);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.equal(done.result, ANSWER);
  assert.doesNotMatch(within.join(), /timed out|timeout/i);
  assert.equal(within.join(), '{"output":"[]"}', 'the tool\'s own answer, an empty list of jobs');
});

// The real wait, with BOT_DOT_AGY_LONG_MS=<milliseconds> (a call of 4 minutes: 240000): agy's default limit is 3 minutes, botdot's 15.
test('a botdot tool call of several minutes returns its result to the same turn', { timeout: 20 * 60_000, skip: !process.env.BOT_DOT_AGY_LONG_MS && 'set BOT_DOT_AGY_LONG_MS' }, async (t) => {
  const answers = [];
  const p = await pilot(t, { respond: jobsAnswer(answers), env: { BOT_DOT_AGY_TEST_TOOL_MS: process.env.BOT_DOT_AGY_LONG_MS } });
  if (!p) return;
  const started = Date.now();
  const done = await p.finished((await p.run('go')).id, 15 * 60_000);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.ok(Date.now() - started >= Number(process.env.BOT_DOT_AGY_LONG_MS), 'the call waited as long as it was told');
  assert.match(answers.join(), /^\{"output":"(?:Duration: [\dhms.]+\\n)?\[\]"\}$/, 'the tool\'s own answer: agy adds how long a slow call took');
});

const agyProcesses = (srv) => spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout.split('\n')
  .filter((line) => line.includes('--gemini-dir=') && line.includes(srv.dir)).map((line) => Number(line.trim().split(/\s+/)[0]));

test('Stop while the model writes ends the run as stopped by the owner, and nothing of it stays', { timeout: 120_000 }, async (t) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let call;
  const p = await pilot(t, { respond: async (c) => { call = c; c.send([{ text: 'The jobs ' }], false); await held; c.end(); } });
  if (!p) return;
  t.after(() => release());
  const sent = await p.run('PILOT_REQUEST: hold');
  await waitFor(() => call, { what: 'the model request' });
  const streamed = await waitFor(async () => {
    const { data } = await p.srv.api(`/runs/${sent.id}`);
    return data.status === 'running' ? data : null;
  }, { what: 'the run to be going' });
  assert.ok(streamed);
  const token = tokenOf(path.join(p.area(), p.folders()[0]));
  assert.equal((await p.srv.api(`/runs/${sent.id}/stop`, { method: 'POST' })).status, 200);
  const stopped = await p.finished(sent.id);
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.endedBy, 'owner');
  await waitFor(() => call.closed, { what: 'the model request to be closed' });
  await waitFor(() => p.folders().length === 0 && agyProcesses(p.srv).length === 0, { what: 'the folder and the process to be gone' });
  assert.equal((await callTool(p.srv, token, p.bot)).status, 401);
});

test('Stop during a long botdot tool call ends the call, the process and the token', { timeout: 120_000 }, async (t) => {
  const asked = [];
  const p = await pilot(t, { respond: jobsAnswer(asked), env: { BOT_DOT_AGY_TEST_TOOL_MS: '60000' } });
  if (!p) return;
  const sent = await p.run('PILOT_REQUEST: wait for the tool');
  await waitFor(() => p.gw.turns().length >= 1, { what: 'the model to ask for the tool' });
  await new Promise((resolve) => setTimeout(resolve, 2500)); // the call is in the tool by now
  const token = tokenOf(path.join(p.area(), p.folders()[0]));
  const began = Date.now();
  assert.equal((await p.srv.api(`/runs/${sent.id}/stop`, { method: 'POST' })).status, 200);
  const stopped = await p.finished(sent.id, 20_000);
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.endedBy, 'owner');
  assert.ok(Date.now() - began < 15_000, 'it did not wait for the tool');
  assert.equal((await callTool(p.srv, token, p.bot)).status, 401);
  await waitFor(() => p.folders().length === 0 && agyProcesses(p.srv).length === 0, { what: 'the folder and the process to be gone' });
});

test('a failed model request ends the run as failed in the chat, and the next one and other bots are fine', { timeout: 120_000 }, async (t) => {
  let failing = true;
  const p = await pilot(t, { respond: async (call) => {
    if (failing) return call.fail(400);
    return listJobsThenAnswer()(call);
  } });
  if (!p) return;
  const bad = await p.finished((await p.run('PILOT_REQUEST: fail')).id);
  assert.equal(bad.status, 'error');
  assert.equal(bad.error, "Something went wrong and I couldn't finish.");
  await waitFor(() => p.folders().length === 0 && agyProcesses(p.srv).length === 0, { what: 'the folder and the process to be gone' });
  failing = false;
  assert.equal((await p.finished((await p.run('PILOT_REQUEST: again')).id)).status, 'success');
});

test('a lost agy process ends the run as failed and leaves no folder', { timeout: 120_000 }, async (t) => {
  let call;
  const p = await pilot(t, { respond: async (c) => { call = c; c.send([{ text: 'The jobs ' }], false); await new Promise((resolve) => c.res.once('close', resolve)); } });
  if (!p) return;
  const sent = await p.run('PILOT_REQUEST: lose it');
  await waitFor(() => call, { what: 'the model request' });
  for (const pid of agyProcesses(p.srv)) process.kill(pid, 'SIGKILL');
  const lost = await p.finished(sent.id, 30_000);
  assert.equal(lost.status, 'error');
  assert.equal(lost.error, "Something went wrong and I couldn't finish.");
  await waitFor(() => p.folders().length === 0, { what: 'the folder to be removed' });
});

test('a folder a stopped botdot left is removed when it starts again', { timeout: 120_000 }, async (t) => {
  const found = await agyBinary();
  if (found.skip) return t.skip(found.skip);
  const setup = await startServer({ broker: BROKER });
  let bot;
  try {
    bot = await makeBot(setup, { name: 'Agy pilot' });
    // Under the broker only a bot that has run has its own user (and is looked through at start): one plain turn gives it that.
    if (BROKER) {
      const sent = await setup.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Hello' } });
      assert.equal(sent.status, 201, JSON.stringify(sent.data));
      await waitFor(async () => { const { data } = await setup.api(`/runs/${sent.data.id}`); return data.status && !['running', 'queued'].includes(data.status); }, { what: 'the first turn to finish' });
    }
  } finally { await setup.stop(); }
  const area = BROKER ? path.join(setup.data, 'homes', bot.id) : path.join(setup.data, 'run-config');
  fs.mkdirSync(area, { recursive: true });
  const left = path.join(area, `botdot-agy-${'a'.repeat(32)}`);
  fs.mkdirSync(path.join(left, 'gemini', 'config'), { recursive: true });
  fs.writeFileSync(path.join(left, 'gemini', 'config', 'mcp_config.json'), '{"left":"over"}');
  // What the bot's own user left, as it was left: nobody else's.
  if (BROKER) {
    const uid = botUid(setup, bot);
    assert.ok(Number.isInteger(uid), 'the bot has its own user');
    for (const entry of [left, path.join(left, 'gemini'), path.join(left, 'gemini', 'config'), path.join(left, 'gemini', 'config', 'mcp_config.json')]) fs.chownSync(entry, uid, uid);
  }
  const srv = await startServer({ dir: setup.dir, broker: BROKER, env: { BOT_DOT_AGY_PILOT_BOT: bot.id, BOT_DOT_AGY_MODEL: MODEL, AGY_BIN: found.bin } });
  t.after(() => srv.stop());
  await waitFor(() => !fs.existsSync(left), { what: 'the left-over folder to be removed' });
});

test('a reply that starts with a warning sign is a reply, not a failure', { timeout: 120_000 }, async (t) => {
  const p = await pilot(t, { respond: async (call) => { call.send([{ text: '⚠ Careful: nothing is scheduled.' }]); call.end(); } });
  if (!p) return;
  const done = await p.finished((await p.run('PILOT_REQUEST: warn me')).id);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.equal(done.result, '⚠ Careful: nothing is scheduled.');
});

test('a Board tile\'s request to the pilot bot is not the owner\'s own message: it runs on the bot\'s normal model, not agy', { timeout: 120_000 }, async (t) => {
  const p = await pilot(t, { respond: listJobsThenAnswer() });
  if (!p) return;
  const { srv, bot, finished, gw } = p;
  srv.reply('The tile was handled by the normal model.');
  const tile = await srv.api('/dashboard/tiles', { method: 'POST', body: { kind: 'button', title: 'Jobs', bot: bot.id, do: { type: 'bot', message: 'PILOT_TILE: List the jobs' } } });
  assert.equal(tile.status, 201, JSON.stringify(tile.data));
  const tapped = await srv.api(`/dashboard/tiles/${tile.data.id}/tap`, { method: 'POST', body: {} });
  assert.equal(tapped.status, 200, JSON.stringify(tapped.data));
  const tileRun = await finished(tapped.data.runId);
  assert.equal(tileRun.status, 'success', JSON.stringify(tileRun));
  assert.doesNotMatch(String(tileRun.model), /^agy:/);
  assert.equal(tileRun.result, 'The tile was handled by the normal model.');
  assert.equal(gw.requests.length, 0, 'agy asked its model nothing');
  // The owner's own message in the same chat still goes through agy.
  const own = await finished((await p.run('PILOT_REQUEST: What jobs do you have?')).id);
  assert.equal(own.model, `agy:${MODEL}`);
  assert.equal(own.result, ANSWER);
});
