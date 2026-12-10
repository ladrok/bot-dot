#!/usr/bin/env node
// A protocol stand-in. The opt-in test also drives the pinned Vibe binary with the same model fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const sessionId = 'test-session';
const write = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const answer = (id, result) => write({ id, result });
const update = data => write({ method: 'session/update', params: { sessionId, update: data } });
const home = process.env.VIBE_HOME;
const config = fs.readFileSync(path.join(home, 'config.toml'), 'utf8');
const model = JSON.parse(/^name = ("mistral-[^"]+")$/m.exec(config)[1]);
const base = JSON.parse(/^api_base = ("[^"]+")$/m.exec(config)[1]);
const system = fs.readFileSync(path.join(home, 'prompts', 'botdot.md'), 'utf8');
const controller = new AbortController();
const modelTool = name => ({ type: 'function', function: { name, parameters: { type: 'object' } } });
let mcp;
let promptId;
let rpcId = 0;

async function tool(method, params) {
  const res = await fetch(mcp.url, { method: 'POST', headers: { ...Object.fromEntries(mcp.headers.map(h => [h.name, h.value])),
    'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  assert.equal(res.status, 200);
  if (res.headers.get('content-type').includes('application/json')) return res.json();
  return JSON.parse((await res.text()).split('\n').find(line => line.startsWith('data: ')).slice(6));
}

async function complete(messages) {
  const response = await fetch(`${base}/chat/completions`, { method: 'POST', headers: {
    'Content-Type': 'application/json', Authorization: `Bearer ${process.env.BOTDOT_VIBE_TOKEN}`,
  }, body: JSON.stringify({ model, messages, stream: true, tools: ['run_typescript', 'bash'].map(modelTool) }), signal: controller.signal });
  if (!response.ok) throw Error(`upstream ${response.status}`);
  return (await response.text()).split('\n').filter(l => l.startsWith('data: {')).flatMap(l => JSON.parse(l.slice(6)).choices.map(c => c.delta));
}

async function prompt(id, params) {
  promptId = id;
  try {
    const messages = [{ role: 'system', content: system }, { role: 'user', content: params.prompt[0].text }];
    const first = await complete(messages);
    if (!first.some(d => d.tool_calls)) throw Error('expected a tool call');
    const listing = await tool('tools/list');
    assert.deepEqual(listing.result.tools.map(t => t.name), ['list_jobs']);
    const writeAttempt = await tool('tools/call', { name: 'add_job', arguments: {} });
    assert.ok(writeAttempt.error || writeAttempt.result?.isError);
    update({ sessionUpdate: 'tool_call', toolCallId: 'jobs', _meta: { tool_name: 'mcp_self.list_jobs' } });
    const jobs = await tool('tools/call', { name: 'list_jobs', arguments: {} });
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'jobs', status: 'completed' });
    const result = await complete([...messages, { role: 'tool', content: jobs.result.content[0].text }]);
    for (const delta of result) if (delta.content) update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: delta.content } });
    answer(id, { stopReason: 'end_turn' });
  } catch (error) {
    if (!controller.signal.aborted) write({ id, error: { code: -32603, message: error.message } });
  }
}

readline.createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  switch (method) {
    case 'initialize':
      assert.equal(process.env.MISTRAL_API_KEY, undefined);
      assert.equal(params.protocolVersion, 1);
      answer(id, { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } });
      break;
    case 'session/new':
      [mcp] = params.mcpServers;
      assert.equal(params.mcpServers.length, 1);
      answer(id, { sessionId });
      break;
    case 'session/prompt': void prompt(id, params); break;
    case 'session/cancel': controller.abort(); answer(promptId, { stopReason: 'cancelled' }); break;
  }
});
