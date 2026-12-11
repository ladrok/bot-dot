const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { startServer, makeBot, streamOf, waitFor } = require('./helpers');

const FAKE = path.join(__dirname, 'fixtures', 'fake-vibe-app-server.js');
const NATIVE = process.env.BOT_DOT_NATIVE_VIBE_APP_SERVER;
const BROKER = process.env.BOT_DOT_TEST_VIBE_BROKER === '1';
const LONG = process.env.BOT_DOT_NATIVE_VIBE_LONG === '1';
const MODEL = 'mistral-pilot-fixture';
const ANSWER = 'The read-only pilot found exactly zero scheduled jobs.';

async function pilot(t, bin, handleModel, { toolDelay = 0 } = {}) {
  const requests = [];
  const model = http.createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      requests.push({ ...body, authorization: req.headers.authorization });
      handleModel(res, body);
    } catch { res.writeHead(500).end(); }
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  t.after(() => { model.closeAllConnections(); return new Promise(resolve => model.close(resolve)); });

  const setup = await startServer({ broker: BROKER });
  let bot, other;
  try {
    bot = await makeBot(setup, { name: 'Vibe pilot', prompt: 'PILOT_ASSIGNMENT: Check scheduled jobs for the owner.', systemPrompt: 'PILOT_RULE: Only answer about these jobs.' });
    other = await makeBot(setup, { name: 'Another bot' });
  } finally { await setup.stop(); }
  const config = path.join(setup.dir, 'config');
  fs.mkdirSync(config, { mode: 0o700, recursive: true });
  fs.writeFileSync(path.join(config, 'vibe-api-key'), 'fixture-mistral-secret', { mode: 0o600 });
  fs.writeFileSync(path.join(setup.data, 'AGENTS.md'), 'AMBIENT_RULE_MUST_STAY_OUT');
  const srv = await startServer({ dir: setup.dir, broker: BROKER, env: {
    BOT_DOT_VIBE_PILOT_BOT: bot.id,
    VIBE_APP_SERVER_BIN: bin,
    BOT_DOT_VIBE_MODEL: MODEL,
    BOT_DOT_VIBE_TEST_CHAT_URL: `http://127.0.0.1:${model.address().port}/v1/chat/completions`,
    BOT_DOT_RUNS_MAX: '1',
    BOT_DOT_VIBE_TEST_TOOL_MS: String(toolDelay),
  } });
  t.after(() => srv.stop());
  const run = async (prompt, who = bot, attachments = []) => {
    const response = await srv.api(`/bots/${who.id}/run`, { method: 'POST', body: { prompt, attachments } });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    return response.data;
  };
  const finished = (id, timeout = 35_000) => waitFor(async () => {
    const { data } = await srv.api(`/runs/${id}`);
    return data.status && !['running', 'queued'].includes(data.status) ? data : null;
  }, { what: `run ${id} to finish`, timeout });
  const queued = id => `/bots/${bot.id}/queued/${id}`;
  return { srv, bot, other, run, requests, finished, queued };
}

function chunk(res, delta, finish = null) {
  res.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: MODEL,
    choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
}
function replyModel(res, body, { tool = true } = {}) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  chunk(res, { role: 'assistant' });
  const tools = body.tools || [];
  const result = body.messages.findLast(m => m.role === 'tool');
  if (tool && !result && tools.some(t => t.function?.name === 'list_jobs')) {
    chunk(res, { tool_calls: [{ index: 0, id: 'call_jobs', type: 'function', function: {
      name: 'list_jobs', arguments: '{}',
    } }] });
    chunk(res, {}, 'tool_calls');
  } else {
    chunk(res, { content: ANSWER });
    chunk(res, {}, 'stop');
  }
  res.end(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: MODEL,
    choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } })}\n\ndata: [DONE]\n\n`);
}

const runtimes = [['app-server fixture', FAKE], ['pinned Vibe', NATIVE]];

for (const [label, bin] of runtimes) {
  test(`${label} answers a normal chat from the selected bot through its read-only tool`, { skip: !bin && 'set BOT_DOT_NATIVE_VIBE_APP_SERVER', timeout: 60_000 }, async (t) => {
    const gate = Promise.withResolvers();
    const { srv, other, run, requests, finished } = await pilot(t, bin, (res, body) => {
      void gate.promise.then(() => replyModel(res, body));
    });
    const sent = await run('PILOT_REQUEST: What jobs do you have?');
    const streamed = await fetch(`${srv.base}/api/runs/${sent.id}/stream?simple`);
    assert.equal(streamed.status, 200);
    gate.resolve();
    const [completed, events] = await Promise.all([finished(sent.id), streamed.text()]);
    assert.equal(completed.status, 'success', JSON.stringify(completed));
    assert.equal(completed.modelUsed, MODEL);
    assert.equal(completed.result, ANSWER);
    assert.match(events, /"type":"reply_draft".*zero scheduled jobs/);
    assert.match(events, /mcp__self__list_jobs/);
    assert.equal((await srv.api('/vibe/chat/completions', { method: 'POST', body: {} })).status, 404);
    assert.ok(requests.some(r => r.messages.some(m => m.role === 'tool' && m.content === '[]')));
    assert.ok(requests.some(r => ['PILOT_ASSIGNMENT', 'PILOT_REQUEST', 'PILOT_RULE'].every(mark => JSON.stringify(r).includes(mark))));
    assert.doesNotMatch(JSON.stringify(requests), /AMBIENT_RULE_MUST_STAY_OUT|fixture-mistral-secret/);
    assert.ok(requests.every(r => !r.authorization && (r.tools || []).every(tool => tool.function?.name === 'list_jobs')));
    const next = await run('What did I ask?');
    assert.equal((await finished(next.id)).status, 'success');
    assert.ok(requests.some(r => JSON.stringify(r).includes('What did I ask?') && JSON.stringify(r).includes('PILOT_REQUEST')));
    const previous = requests.length;
    await finished((await run('Another chat', other)).id);
    assert.equal(requests.length, previous, 'the other bot did not contact the pilot model');
  });
}

for (const [label, bin] of runtimes) {
  test(`${label} releases the current model request on Stop`, { skip: !bin && 'set BOT_DOT_NATIVE_VIBE_APP_SERVER', timeout: 60_000 }, async (t) => {
    let waiting = false;
    let closed = false;
    const { srv, bot, run, finished } = await pilot(t, bin, (res, body) => {
      if (body.messages.at(-1)?.content === 'HOLD_REQUEST') {
        waiting = true;
        res.once('close', () => { closed = true; });
      } else res.writeHead(503).end();
    });
    const held = await run('HOLD_REQUEST');
    await waitFor(() => waiting, { what: 'the Vibe model call', timeout: 35_000 });
    assert.equal((await srv.api(`/runs/${held.id}/stop`, { method: 'POST' })).status, 200);
    const stopped = await finished(held.id);
    assert.equal(stopped.status, 'stopped');
    assert.equal(stopped.endedBy, 'owner');
    assert.equal(stopped.result, null);
    await waitFor(() => closed, { what: 'the cancelled model request to close' });
    await waitFor(() => {
      const area = BROKER ? path.join(srv.data, 'homes', bot.id) : path.join(srv.data, 'run-config');
      return !fs.readdirSync(area).some(name => name.startsWith('botdot-vibe-'));
    }, { what: 'private Vibe home to be removed' });
  });
}

for (const [label, bin] of runtimes) {
  const skip = !bin && 'set BOT_DOT_NATIVE_VIBE_APP_SERVER';

  test(`${label} steers a waiting message once and lets the owner take another back`, { skip, timeout: 60_000 }, async (t) => {
    const gate = Promise.withResolvers();
    t.after(() => gate.resolve());
    const { srv, bot, run, finished, requests, queued } = await pilot(t, bin, (res, body) => {
      void gate.promise.then(() => replyModel(res, body));
    });
    const first = await run('Read the jobs before you answer.');
    await waitFor(() => requests.length, { what: 'the first model request' });
    const kept = await run('Include STEERED_ONCE.');
    const recalled = await run('Exclude TAKEN_BACK.');
    for (const waiting of [kept, recalled]) {
      assert.equal(waiting.status, 'queued');
      assert.equal((await srv.api(queued(waiting.id) + '/steer', { method: 'POST' })).status, 200);
    }
    assert.equal((await srv.api(queued(recalled.id), { method: 'DELETE' })).status, 200);
    const uploaded = await srv.api(`/uploads?to=bot:${bot.id}`, { method: 'POST', raw: Buffer.from('file contents'), headers: { 'X-File-Name': 'jobs.txt' } });
    assert.equal(uploaded.status, 201);
    const withFile = await run('Read the file', bot, [uploaded.data]);
    assert.equal(withFile.status, 'queued');
    assert.equal((await srv.api(queued(withFile.id) + '/steer', { method: 'POST' })).status, 409);
    assert.deepEqual((await srv.api(queued(withFile.id), { method: 'DELETE' })).data.attachments.map(file => file.file), [uploaded.data.file]);
    gate.resolve();
    const done = await finished(first.id);
    assert.equal(done.status, 'success', JSON.stringify(done));
    assert.deepEqual(done.steered.map(entry => entry.id), [kept.id]);
    assert.equal(JSON.stringify(requests).split('STEERED_ONCE').length - 1, 1);
    assert.doesNotMatch(JSON.stringify(requests), /TAKEN_BACK/);
  });

  test(`${label} runs an unread steered message after the first reply finishes`, { skip, timeout: 60_000 }, async (t) => {
    const gate = Promise.withResolvers();
    t.after(() => gate.resolve());
    const { srv, run, finished, requests, queued } = await pilot(t, bin, (res, body) => {
      void gate.promise.then(() => replyModel(res, body, { tool: false }));
    });
    const first = await run('Reply without a tool');
    await waitFor(() => requests.length, { what: 'the first model request' });
    const waiting = await run('Run LATER as its own message');
    assert.equal(waiting.status, 'queued');
    assert.equal((await srv.api(queued(waiting.id) + '/steer', { method: 'POST' })).status, 200);
    gate.resolve();
    assert.equal((await finished(first.id)).steered?.length ?? 0, 0);
    assert.equal((await finished(waiting.id)).status, 'success');
    assert.deepEqual(requests.map(req => req.messages.at(-1)?.content), ['Reply without a tool', 'Run LATER as its own message']);
  });

  test(`${label} ends a pending tool on Stop`, { skip, timeout: 60_000 }, async (t) => {
    const { srv, run, finished, requests } = await pilot(t, bin, replyModel, { toolDelay: 90_000 });
    const first = await run('Read the jobs');
    await streamOf(srv, `/runs/${first.id}/stream?simple`, /mcp__self__list_jobs/);
    assert.equal((await srv.api(`/runs/${first.id}/stop`, { method: 'POST' })).status, 200);
    const stopped = await finished(first.id);
    assert.equal(stopped.status, 'stopped');
    assert.equal(stopped.endedBy, 'owner');
    assert.equal(stopped.result, null);
    assert.equal(requests.length, 1);
  });

  test(`${label} reports a failed Vibe reply without going to another engine`, { skip, timeout: 60_000 }, async (t) => {
    const { srv, run, finished } = await pilot(t, bin, (res) => res.writeHead(400).end());
    const done = await finished((await run('FAIL_REQUEST')).id);
    assert.equal(done.status, 'error');
    assert.equal(done.model, `vibe:${MODEL}`);
    assert.ok(!srv.runs().some(r => r.stdin.includes('FAIL_REQUEST')), 'Claude did not receive the Vibe prompt');
  });
}

test('the pinned Vibe runtime returns a tool result after a minute', { skip: !(NATIVE && LONG), timeout: 110_000 }, async (t) => {
  const { run, finished, requests } = await pilot(t, NATIVE, replyModel, { toolDelay: 63_000 });
  const start = Date.now();
  const done = await finished((await run('List the jobs.')).id, 100_000);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.equal(done.result, ANSWER);
  assert.ok(Date.now() - start > 60_000);
  assert.equal(requests.length, 2);
  assert.ok(requests[1].messages.some(m => m.role === 'tool' && m.content === '[]'));
});

test('Linux isolates the pinned runtime and ends its process and tool socket on Stop', { skip: !(NATIVE && BROKER), timeout: 60_000 }, async (t) => {
  const { srv, bot, other, run, finished, requests } = await pilot(t, NATIVE, replyModel, { toolDelay: 90_000 });
  await finished((await run('Set up the other bot', other)).id);
  const held = await run('Read the jobs from the selected bot.');
  await streamOf(srv, `/runs/${held.id}/stream?simple`, /mcp__self__list_jobs/);
  const { bots: uids } = JSON.parse(fs.readFileSync(path.join(srv.data, 'identities.json')));
  assert.ok(Number.isInteger(uids[bot.id]) && Number.isInteger(uids[other.id]));
  assert.notEqual(uids[bot.id], uids[other.id]);
  const agentDir = path.join(srv.data, 'agents', String(uids[bot.id]));
  const [address] = fs.globSync('vibe-*.sock', { cwd: agentDir }).map(name => path.join(agentDir, name));
  assert.ok(address);
  const pid = fs.readdirSync('/proc').filter(name => /^\d+$/.test(name)).find(name => {
    try {
      const command = fs.readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0');
      return command[0].trim() === 'vibe-app-server' || command.includes(address) && !command.includes('botdot-run');
    } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'EACCES' && error.code !== 'ESRCH') throw error; }
  });
  assert.ok(pid, 'the broker started a Vibe process');
  assert.match(fs.readFileSync(`/proc/${pid}/status`, 'utf8'), new RegExp(`^Uid:\\s+${uids[bot.id]}\\s`, 'm'));
  const as = (uid, program, args, input) => spawnSync(process.execPath, ['-e', program, ...args], { uid, gid: uid, input, encoding: 'utf8', timeout: 5000 });
  const deniedSocket = as(uids[other.id], `
    require('node:net').createConnection(process.argv[1])
      .on('connect', function () { this.destroy(); process.exitCode = 1; })
      .on('error', error => { process.exitCode = error.code === 'EACCES' ? 0 : 2; });
  `, [address]);
  assert.equal(deniedSocket.status, 0, 'the other bot could not connect to the socket');

  assert.equal((await srv.api(`/runs/${held.id}/stop`, { method: 'POST' })).status, 200);
  assert.equal((await finished(held.id)).status, 'stopped');
  await waitFor(() => !fs.existsSync(address) && !fs.existsSync(`/proc/${pid}`), { what: 'Vibe process and socket to be gone' });
  assert.equal(requests.length, 1);
});

test('a misconfigured loopback model fails closed', () => {
  const key = 'BOT_DOT_VIBE_TEST_CHAT_URL';
  const previous = process.env[key];
  process.env[key] = 'http://localhost:9000/v1/chat/completions';
  try { assert.throws(() => require('../lib/routes/vibe').open(MODEL), /Invalid Vibe test model address/); }
  finally { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; }
});

test('a Vibe model token belongs to one bot and is revoked when its run closes', async (t) => {
  const vibe = require('../lib/routes/vibe');
  const key = 'BOT_DOT_VIBE_TEST_CHAT_URL';
  const previous = process.env[key];
  process.env[key] = 'http://127.0.0.1:9/v1/chat/completions';
  let run, next;
  try {
    run = vibe.open(MODEL, 'selected-bot');
    next = vibe.open(MODEL, 'selected-bot');
  }
  finally { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; }
  const proxy = http.createServer((req, res) => vibe.forward(req, res, {
    local: true, enabled: true, who: { bot: req.headers['x-fixture-bot'] },
  }));
  t.after(() => { run.close(); next.close(); proxy.closeAllConnections(); return new Promise(resolve => proxy.close(resolve)); });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  async function status(bot, token = run.token) {
    const response = await fetch(`http://127.0.0.1:${proxy.address().port}${vibe.PATH}`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Fixture-Bot': bot }, body: '{}',
    });
    await response.body?.cancel();
    return response.status;
  }
  // An invalid body gets as far as validation only for the selected bot.
  assert.equal(await status('selected-bot'), 400);
  assert.equal(await status('another-bot'), 401);
  run.close();
  assert.equal(await status('selected-bot'), 401);
  assert.notEqual(next.token, run.token);
  assert.equal(await status('selected-bot', next.token), 400);
});

test('a computer action keeps its successful result when Vibe cannot display the image', async (t) => {
  const vibe = require('../lib/routes/vibe');
  const bridge = require('../lib/vibe-socket');
  const run = vibe.open(MODEL, 'selected-bot', { key: 'synthetic', version: 'test' });
  t.after(() => run.close());
  const text = { type: 'text', text: 'Clicked the confirmation button.' };
  const unsupported = run.toolOutput([text, { type: 'image', data: 'dGVzdA==', mimeType: 'image/svg+xml' }]);
  assert.match(unsupported, /Clicked the confirmation button\.[\s\S]*The action completed\.[\s\S]*format is unsupported/);
  let clicks = 0;
  const capabilities = await bridge.describe({ computer: {
    list: () => [{ name: 'click', description: 'Click the button.', inputSchema: { type: 'object' } }],
    call: async () => {
      clicks++;
      return { result: { content: [text, { type: 'image', data: 'A'.repeat(24 * 1024 * 1024), mimeType: 'image/png' }] } };
    },
  } });
  const abort = new AbortController();
  const socket = await bridge.open({ agentDir: () => null }, 'selected-bot', {
    capabilities, signal: abort.signal, toolOutput: run.toolOutput, beforeResult() {},
  });
  t.after(() => abort.abort());
  socket.bindSession('selected-session');
  const client = net.createConnection(socket.address);
  t.after(() => client.destroy());
  client.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'botdot.click', caller: { sessionId: 'selected-session', rootSessionId: 'selected-session' } } }) + '\n');
  let wire = '';
  for await (const chunk of client) wire += chunk;
  const reply = JSON.parse(wire);
  assert.equal(reply.error, undefined);
  assert.match(reply.result.output, /Clicked the confirmation button\.[\s\S]*The action completed\.[\s\S]*image limit/);
  assert.equal(clicks, 1);
});
