#!/usr/bin/env node
// Stand-in at the Codex app-server stdio boundary. A test releases one process by its own workspace.
const fs = require('node:fs');
const readline = require('node:readline');
const read = readline.createInterface({ input: process.stdin });
read.on('close', () => process.exit(0));
const send = (data) => process.stdout.write(JSON.stringify(data) + '\n');
const event = (method, params) => send({ method, params });
const threadId = 'codex-test-thread';
const turnId = 'codex-test-turn';
const itemId = 'codex-test-reply';
const url = JSON.parse(process.argv.find((arg) => arg.startsWith('model_providers.botdot_openai.base_url=')).split('=').slice(1).join('='));
const token = process.env.BOT_DOT_CODEX_RUN_TOKEN;
let thread;
let steer;
let finish;
let steeredUser;

async function onLine(line) {
  const { id, method, params } = JSON.parse(line);
  const reply = (result) => send({ id, result });
  if (method === 'turn/steer') {
    if (params.threadId !== threadId || params.expectedTurnId !== turnId) throw new Error('Steer targeted the wrong turn');
    fs.writeFileSync('codex-steer', params.input[0].text);
    steeredUser = { type: 'userMessage', clientId: params.clientUserMessageId };
    reply({ turnId });
    if (steer === 'finish') finish();
    else if (steer === 'accept') {
      event('item/completed', { threadId, turnId, item: steeredUser });
      finish('I took the change into account.');
    }
  }
  if (method === 'turn/interrupt') {
    if (params.threadId !== threadId || params.turnId !== turnId) throw new Error('Stop targeted the wrong turn');
    fs.writeFileSync('codex-interrupt', turnId);
    reply({});
    if (steeredUser) event('item/completed', { threadId, turnId, item: steeredUser });
    event('item/completed', { threadId, turnId: 'stale-turn', item: { type: 'agentMessage', id: itemId, text: 'Late answer' } });
    event('item/completed', { threadId, turnId, item: { type: 'agentMessage', id: itemId, text: 'Completed after Stop' } });
    event('turn/completed', { threadId, turn: { id: turnId, status: 'interrupted' } });
  }
  if (method === 'initialize') reply({ userAgent: 'codex/test' });
  if (method === 'thread/start') {
    // Codex 0.177 refuses an MCP server field it does not know, and so does this stand-in.
    const known = new Set(['url', 'http_headers', 'enabled_tools', 'default_tools_approval_mode', 'tool_timeout_sec']);
    for (const [name, server] of Object.entries(params.config?.mcp_servers || {})) {
      const unknown = Object.keys(server).find((field) => !known.has(field));
      if (unknown) return send({ id, error: { code: -32600, message: `unknown configuration field \`mcp_servers.${name}.${unknown}\`` } });
    }
    thread = params;
    reply({ thread: { id: threadId }, model: params.model });
  }
  if (method === 'turn/start') {
    const prompt = params.input[0].text;
    const cwd = fs.realpathSync(process.cwd());
    const servers = thread.config.mcp_servers;
    const rpc = async (server, method, params) => {
      const res = await fetch(server.url, {
        method: 'POST', headers: { ...server.http_headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (!res.ok) return { status: res.status };
      if (!res.headers.get('content-type').includes('text/event-stream')) return res.json();
      let buffer = '';
      for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
        buffer += chunk;
        for (let end; (end = buffer.indexOf('\n\n')) >= 0;) {
          const line = buffer.slice(0, end).split('\n').find((l) => l.startsWith('data: '));
          buffer = buffer.slice(end + 2);
          if (!line) continue;
          const frame = JSON.parse(line.slice(6));
          if (frame.id === 1) return frame;
          if (frame.method === 'notifications/progress') {
            event('fixture/progress', frame.params);
            fs.writeFileSync('codex-progress', JSON.stringify(frame.params));
          }
        }
      }
      throw new Error('The MCP stream ended before its result');
    };
    const tools = Object.fromEntries(await Promise.all(Object.entries(servers).map(async ([name, server]) => [name, (await rpc(server, 'tools/list')).result.tools.map((tool) => tool.name)])));
    const observed = {
      pid: process.pid, uid: process.getuid(), cwd, prompt, url, token,
      instructions: thread.developerInstructions,
      model: thread.model, effort: params.effort, ephemeral: thread.ephemeral,
      sandbox: thread.sandbox, approvals: thread.approvalPolicy, codexHome: process.env.CODEX_HOME,
      openaiKey: [...Object.values(process.env), ...process.argv].some((value) => /openai-test-key|sk-proj-test-|operator-preview/.test(value)),
      claudeToken: !!process.env.CLAUDE_CODE_OAUTH_TOKEN,
      planToken: Object.values(process.env).some((value) => /fixture-(first|fresh)-(access|refresh)/.test(value)),
      promptInArgs: process.argv.some((arg) => arg.includes(prompt)),
    };
    const model = await fetch(`${url}/responses`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: thread.model, stream: true, store: true, observed, toolsListed: tools, servers,
        instructions: thread.developerInstructions, input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }] }] }),
    });
    const data = model.ok
      ? (await model.text()).split('\n').filter((row) => row.startsWith('data: {')).map((row) => JSON.parse(row.slice(6)))
      : [];
    if (!model.ok || data.some(({ type }) => type === 'error' || type === 'response.failed')) {
      reply({ turn: { id: turnId, status: 'inProgress' } });
      event('turn/completed', { threadId, turn: { id: turnId, status: 'failed' } });
      return;
    }
    const completed = data.find(({ type }) => type === 'response.completed');
    const streamed = completed?.response.output?.find(({ type }) => type === 'message')?.content[0]?.text;
    const fixture = data[0]?.fixture ?? (streamed === undefined ? null : { text: streamed });
    if (!fixture) fs.writeFileSync('codex-test.json', JSON.stringify({ ...observed, tools: tools.self }));
    reply({ turn: { id: turnId, status: 'inProgress' } });
    for (const { server, status } of fixture?.probes || []) {
      const got = await rpc(server, 'tools/list');
      if (got.status !== status) throw new Error(`The foreign tool token answered ${got.status ?? 'with a tool list'}`);
    }
    let output;
    for (const [i, call] of (fixture?.calls || (fixture ? [] : [{ server: 'self', tool: 'list_jobs' }])).entries()) {
      const args = { ...call.args, ...(call.previousRun ? { runId: output?.id } : {}) };
      const tool = { type: 'mcpToolCall', id: `tool-${i}`, server: call.server, tool: call.tool, arguments: args, status: 'inProgress' };
      event('item/started', { threadId, turnId, item: tool });
      const { result, error } = await rpc(servers[call.server], 'tools/call', { name: call.tool, arguments: args, _meta: { progressToken: tool.id } });
      if (call.expectError !== undefined && call.expectError !== !!(error || result?.isError)) throw new Error(`Unexpected tool result for ${call.tool}: ${error?.message || result?.content[0]?.text || 'no result'}`);
      const value = result?.content[0]?.type === 'image' ? result.content[0].mimeType : result?.content[0]?.text;
      if (call.expect && !String(value ?? error?.message).includes(call.expect)) throw new Error(`Unexpected response for ${call.tool}: ${value ?? error?.message ?? 'no result'}`);
      try { output = JSON.parse(value); } catch { output = value; }
      event('item/completed', { threadId, turnId, item: { ...tool, status: error ? 'failed' : 'completed', result } });
    }
    const text = fixture ? fixture.text + (fixture.relay ? ` ${output?.result ?? output}` : '') : `A reply from Codex for ${prompt}\nIt reached the bot's own chat.`;
    event('item/started', { threadId, turnId, item: { type: 'agentMessage', id: itemId, text: '' } });
    event('item/agentMessage/delta', { threadId, turnId, itemId, delta: text });
    const complete = (answer = text) => {
      event('item/completed', { threadId, turnId, item: { type: 'agentMessage', id: itemId, text: answer } });
      event('turn/completed', { threadId, turn: { id: turnId, status: 'completed' } });
    };
    steer = fixture?.steer;
    finish = complete;
    if (fixture && !fixture.hold) complete();
    else {
      const release = typeof fixture?.hold === 'string' ? fixture.hold : 'codex-finish';
      const wait = setInterval(() => {
        if (!fs.existsSync(release)) return;
        clearInterval(wait);
        complete();
      }, 20);
    }
  }
}
read.on('line', (line) => onLine(line).catch((error) => {
  fs.writeFileSync('codex-fixture-error', error.message);
  process.exit(1);
}));
