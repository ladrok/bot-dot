const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { startServer, makeBot, waitFor } = require('./helpers');

const FAKE = path.join(__dirname, 'fixtures', 'fake-vibe-acp.js');
const NATIVE = process.env.BOT_DOT_NATIVE_VIBE_ACP;
const MODEL = 'mistral-pilot-fixture';
const ANSWER = 'The read-only pilot found exactly zero scheduled jobs.';

async function pilot(t, bin, handleModel) {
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

  const setup = await startServer();
  let bot, other;
  try {
    bot = await makeBot(setup, { name: 'Vibe pilot', prompt: 'PILOT_ASSIGNMENT: Check scheduled jobs for the owner.', systemPrompt: 'PILOT_RULE: Only answer about these jobs.' });
    other = await makeBot(setup, { name: 'Another bot' });
  } finally { await setup.stop(); }
  const config = path.join(setup.dir, 'config');
  fs.mkdirSync(config, { mode: 0o700, recursive: true });
  fs.writeFileSync(path.join(config, 'vibe-api-key'), 'fixture-mistral-secret', { mode: 0o600 });
  fs.writeFileSync(path.join(setup.data, 'AGENTS.md'), 'AMBIENT_RULE_MUST_STAY_OUT');
  const srv = await startServer({ dir: setup.dir, env: {
    BOT_DOT_VIBE_PILOT_BOT: bot.id,
    BOT_DOT_VIBE_ACP_BIN: bin,
    BOT_DOT_VIBE_MODEL: MODEL,
    BOT_DOT_VIBE_TEST_CHAT_URL: `http://127.0.0.1:${model.address().port}/v1/chat/completions`,
    BOT_DOT_RUNS_MAX: '1',
  } });
  t.after(() => srv.stop());
  const run = async (prompt, who = bot) => {
    const response = await srv.api(`/bots/${who.id}/run`, { method: 'POST', body: { prompt } });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    return response.data;
  };
  const finished = (id) => waitFor(async () => {
    const { data } = await srv.api(`/runs/${id}`);
    return data.status && !['running', 'queued'].includes(data.status) ? data : null;
  }, { what: `run ${id} to finish`, timeout: 35_000 });
  return { srv, other, run, requests, finished };
}

function chunk(res, delta, finish = null) {
  res.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: MODEL,
    choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
}
function replyModel(res, body) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  chunk(res, { role: 'assistant' });
  const tools = body.tools || [];
  const result = body.messages.findLast(m => m.role === 'tool');
  if (!result && tools.some(t => t.function?.name === 'run_typescript')) {
    chunk(res, { tool_calls: [{ index: 0, id: 'call_jobs', type: 'function', function: {
      name: 'run_typescript', arguments: JSON.stringify({ code: 'return await tools.mcp_self.list_jobs({});' }),
    } }] });
    chunk(res, {}, 'tool_calls');
  } else {
    chunk(res, { content: ANSWER });
    chunk(res, {}, 'stop');
  }
  res.end(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: MODEL,
    choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } })}\n\ndata: [DONE]\n\n`);
}

for (const [label, bin] of [['ACP fixture', FAKE], ['pinned Vibe', NATIVE]]) {
  test(`${label} answers a normal chat from the selected bot through its read-only tool`, { skip: !bin && 'set BOT_DOT_NATIVE_VIBE_ACP', timeout: 60_000 }, async (t) => {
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
    assert.ok(requests.every(r => !r.authorization && (r.tools || []).every(tool => ['search_tool_functions', 'run_typescript'].includes(tool.function?.name))));
    const next = await run('What did I ask?');
    assert.equal((await finished(next.id)).status, 'success');
    assert.ok(requests.some(r => JSON.stringify(r).includes('What did I ask?') && JSON.stringify(r).includes('PILOT_REQUEST')));
    const previous = requests.length;
    await finished((await run('Another chat', other)).id);
    assert.equal(requests.length, previous, 'the other bot did not contact the pilot model');
  });
}

for (const [label, bin] of [['ACP fixture', FAKE], ['pinned Vibe', NATIVE]]) {
  test(`${label} releases the current model request on Stop`, { skip: !bin && 'set BOT_DOT_NATIVE_VIBE_ACP', timeout: 60_000 }, async (t) => {
    let waiting = false;
    let closed = false;
    const { srv, run, finished } = await pilot(t, bin, (res, body) => {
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
    await waitFor(() => !fs.readdirSync(path.join(srv.data, 'run-config')).some(name => name.startsWith('botdot-vibe-')), { what: 'private Vibe home to be removed' });
  });
}

test('a failed Vibe reply stays failed and does not go to another engine', { timeout: 30_000 }, async (t) => {
  const { srv, run } = await pilot(t, FAKE, (res) => res.writeHead(503).end());
  const finished = await srv.finished((await run('FAIL_REQUEST')).id);
  assert.equal(finished.status, 'error');
  assert.equal(finished.model, `vibe:${MODEL}`);
  assert.ok(!srv.runs().some(r => r.stdin.includes('FAIL_REQUEST')), 'Claude did not receive the Vibe prompt');
});

test('a misconfigured loopback model fails closed', () => {
  const key = 'BOT_DOT_VIBE_TEST_CHAT_URL';
  const previous = process.env[key];
  process.env[key] = 'http://localhost:9000/v1/chat/completions';
  try { assert.throws(() => require('../lib/routes/vibe').open(MODEL), /Invalid Vibe test model address/); }
  finally { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; }
});
