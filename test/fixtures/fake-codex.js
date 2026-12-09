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

read.on('line', async (line) => {
  const { id, method, params } = JSON.parse(line);
  const reply = (result) => send({ id, result });
  if (method === 'initialize') reply({ userAgent: 'codex/test' });
  if (method === 'thread/start') {
    thread = params;
    reply({ thread: { id: threadId }, model: params.model });
  }
  if (method === 'turn/start') {
    const prompt = params.input[0].text;
    const cwd = fs.realpathSync(process.cwd());
    const servers = thread.config.mcp_servers;
    const rpc = (server, method, params) => fetch(server.url, {
      method: 'POST', headers: { ...server.http_headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }).then((res) => res.json());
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
      body: JSON.stringify({ model: thread.model, stream: true, store: true, input: [{ role: 'user', content: prompt }], observed, toolsListed: tools, servers }),
    });
    if (!model.ok) throw new Error(`The run's model connection answered ${model.status}`);
    const frame = JSON.parse((await model.text()).split('\n')[0].replace(/^data: /, ''));
    const fixture = frame.fixture;
    if (frame.type === 'response.failed') {
      reply({ turn: { id: turnId, status: 'inProgress' } });
      event('turn/completed', { threadId, turn: { id: turnId, status: 'failed' } });
      return;
    }
    if (!fixture) fs.writeFileSync('codex-test.json', JSON.stringify({ ...observed, tools: tools.self }));
    reply({ turn: { id: turnId, status: 'inProgress' } });
    let output;
    for (const [i, call] of (fixture?.calls || (fixture ? [] : [{ server: 'self', tool: 'list_jobs' }])).entries()) {
      const args = { ...call.args, ...(call.previousRun ? { runId: output?.id } : {}) };
      const tool = { type: 'mcpToolCall', id: `tool-${i}`, server: call.server, tool: call.tool, arguments: args, status: 'inProgress' };
      event('item/started', { threadId, turnId, item: tool });
      const { result, error } = await rpc(servers[call.server], 'tools/call', { name: call.tool, arguments: args });
      if (call.expectError !== undefined && call.expectError !== !!(error || result?.isError)) throw new Error(`Unexpected tool result for ${call.tool}`);
      try { output = JSON.parse(result.content[0].text); } catch { output = null; }
      event('item/completed', { threadId, turnId, item: { ...tool, status: error ? 'failed' : 'completed', result } });
    }
    const text = fixture ? fixture.text + (fixture.relay ? ` ${output?.result}` : '') : `A reply from Codex for ${prompt}\nIt reached the bot's own chat.`;
    event('item/started', { threadId, turnId, item: { type: 'agentMessage', id: itemId, text: '' } });
    event('item/agentMessage/delta', { threadId, turnId, itemId, delta: text });
    const complete = () => {
      event('item/completed', { threadId, turnId, item: { type: 'agentMessage', id: itemId, text } });
      event('turn/completed', { threadId, turn: { id: turnId, status: 'completed' } });
    };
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
});
