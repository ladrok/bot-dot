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
    const self = thread.config.mcp_servers.self;
    const tools = await fetch(self.url, {
      method: 'POST', headers: { ...self.http_headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    }).then((res) => res.json()).then((data) => data.result.tools.map((tool) => tool.name));
    const model = await fetch(`${url}/responses`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: thread.model, stream: true, store: true }),
    });
    if (!model.ok) throw new Error(`The run's model connection answered ${model.status}`);
    await model.text();
    fs.writeFileSync('codex-test.json', JSON.stringify({
      pid: process.pid, uid: process.getuid(), cwd, prompt, tools, url, token,
      instructions: thread.developerInstructions,
      model: thread.model, effort: params.effort, ephemeral: thread.ephemeral,
      openaiKey: Object.values(process.env).includes('openai-test-key'),
      claudeToken: !!process.env.CLAUDE_CODE_OAUTH_TOKEN,
      promptInArgs: process.argv.some((arg) => arg.includes(prompt)),
    }));
    reply({ turn: { id: turnId, status: 'inProgress' } });
    const tool = { type: 'mcpToolCall', id: 'list-jobs', server: 'self', tool: 'list_jobs', arguments: {}, status: 'inProgress' };
    event('item/started', { threadId, turnId, item: tool });
    event('item/completed', { threadId, turnId, item: { ...tool, status: 'completed', result: { content: [] } } });
    const text = `A reply from Codex for ${prompt}\nIt reached the bot's own chat.`;
    event('item/started', { threadId, turnId, item: { type: 'agentMessage', id: itemId, text: '' } });
    event('item/agentMessage/delta', { threadId, turnId, itemId, delta: text });
    const wait = setInterval(() => {
      if (!fs.existsSync('codex-finish')) return;
      clearInterval(wait);
      event('item/completed', { threadId, turnId, item: { type: 'agentMessage', id: itemId, text } });
      event('turn/completed', { threadId, turn: { id: turnId, status: 'completed' } });
    }, 20);
  }
});
