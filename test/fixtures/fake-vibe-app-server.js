#!/usr/bin/env node
// The same model fixture is also used with the pinned Vibe binary.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const readline = require('node:readline');

const sessionId = randomUUID();
const turnId = 'test-turn';
const write = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const answer = (id, result) => write({ id, result });
const update = (method, params) => write({ method, params: { sessionId, turnId, ...params } });
const home = process.env.VIBE_HOME;
const config = fs.readFileSync(path.join(home, 'config.toml'), 'utf8');
const model = JSON.parse(/^name = ("mistral-[^"]+")$/m.exec(config)[1]);
const base = JSON.parse(/^api_base = ("[^"]+")$/m.exec(config)[1]);
const system = fs.readFileSync(path.join(home, 'prompts', 'botdot.md'), 'utf8');
const controller = new AbortController();
const steered = [];
let tools = [];

async function requestTool(method, params) {
  if (method === 'tools/call' && !params.caller) params = { ...params, caller: { sessionId, rootSessionId: sessionId } };
  const socket = net.createConnection(process.argv[3]);
  socket.setEncoding('utf8');
  socket.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n');
  let reply = '';
  for await (const chunk of socket) reply += chunk;
  return JSON.parse(reply);
}

async function complete(messages) {
  const response = await fetch(base + '/chat/completions', { method: 'POST', headers: {
    'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.BOTDOT_VIBE_TOKEN,
  }, body: JSON.stringify({ model, messages, stream: true, tools: [...tools.map(({ name, inputSchema }) => ({ type: 'function', function: { name, parameters: inputSchema } })),
    { type: 'function', function: { name: 'bash', parameters: { type: 'object' } } }] }), signal: controller.signal });
  if (!response.ok) throw Error('upstream ' + response.status);
  return (await response.text()).split('\n').filter(l => l.startsWith('data: {')).flatMap(l => JSON.parse(l.slice(6)).choices.map(c => c.delta));
}

async function prompt(params) {
  try {
    const messages = [{ role: 'system', content: system }, { role: 'user', content: params.message[0].text }];
    let result = await complete(messages);
    for (let n = 0; result.some(delta => delta.tool_calls); n++) {
      if (n >= 15) throw Error('Too many fixture tools');
      const [call] = result.flatMap(delta => delta.tool_calls || []);
      const { name, arguments: args } = call.function;
      const tool = tools.find(tool => tool.name === name);
      assert.ok(tool, `missing direct tool ${name}`);
      if (tools.length === 1 && name === 'list_jobs') {
        assert.ok((await requestTool('tools/call', { name: 'botdot.add_job', input: {} })).error);
      }
      const input = JSON.parse(args);
      const full = tool.namespace + '.' + name;
      assert.match((await requestTool('tools/call', { name: full, input, caller: { sessionId: 'old-session', rootSessionId: 'old-session' } })).error?.message, /outside this session/);
      const effect = 'tool-' + n;
      update('history/entryAdded', { entry: { id: effect, type: 'effect', detail: { toolName: full, input } } });
      const outcome = await requestTool('tools/call', { name: full, input, toolCallId: call.id });
      const failed = outcome.error || outcome.result?.error;
      update('history/entryUpdated', { entryId: effect, patch: [
        { path: '/state/status', value: failed ? 'failed' : 'completed' },
        { path: '/state/outputText', value: outcome.result?.output },
      ] });
      const content = failed ? JSON.stringify(failed) : typeof outcome.result.output === 'string' ? outcome.result.output : JSON.stringify(outcome.result.output);
      messages.push({ role: 'assistant', tool_calls: [call] }, { role: 'tool', content, tool_call_id: call.id }, ...steered.splice(0));
      result = await complete(messages);
    }
    const content = result.filter(d => d.content).map(d => ({ type: 'text', text: d.content }));
    update('history/entryAdded', { entry: { id: 'answer', type: 'message', role: 'assistant', content } });
    update('turn/completed', { turn: { id: turnId, status: 'completed' } });
  } catch {
    if (!controller.signal.aborted) update('turn/completed', { turn: { id: turnId, status: 'failed' } });
  }
}

async function receive(line) {
  const { id, method, params } = JSON.parse(line);
  switch (method) {
    case 'initialize':
      assert.equal(process.env.MISTRAL_API_KEY, undefined);
      assert.equal(process.argv[2], '--agent-socket');
      assert.equal(process.env.HOME, home);
      assert.equal(fs.realpathSync(process.cwd()), fs.realpathSync(path.join(home, 'work')));
      answer(id, { protocolVersion: 1, serverInfo: { version: '3.2.2' } });
      break;
    case 'session/start': {
      assert.equal(params.kind, 'ephemeral');
      const discovery = await requestTool('agent/initialize', { protocolVersion: 2, vibeVersion: '3.2.2' });
      assert.equal(discovery.result.toolTimeoutSeconds, 900);
      tools = discovery.result.tools;
      assert.ok(tools.every(tool => tool.namespace === 'botdot' && tool.modelAccess === 'direct'));
      answer(id, { state: { session: { id: sessionId } } });
      break;
    }
    case 'turn/start': answer(id, { turnId }); void prompt(params); break;
    case 'turn/steer':
      assert.equal(params.expectedTurnId, turnId);
      steered.push({ role: 'user', content: params.message[0].text });
      update('history/entryAdded', { entry: { id: params.clientUserMessageId, type: 'message', role: 'user', source: 'turn_steer' } });
      answer(id, { accepted: true });
      break;
    case 'turn/interrupt':
      controller.abort();
      answer(id, { accepted: true });
      update('turn/completed', { turn: { id: turnId, status: 'interrupted' } });
      break;
  }
}
readline.createInterface({ input: process.stdin }).on('line', line => { void receive(line); });
