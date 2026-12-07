#!/usr/bin/env node
'use strict';
// Captures what a bot's run is really given, from this checkout, with nothing of the machine's own running: it starts a
// throwaway botdot server (the test helpers' one, in a scratch folder, with the stand-in for Claude Code), makes a bot,
// sends it a message, and writes what the stand-in was started with: the arguments (fixtures/real-run-args.json), the
// system prompt that lib/bots.js built (fixtures/bot-system-prompt.txt) and the MCP servers the run was given
// (fixtures/real-run-mcp-servers.json, without their tokens). The trial uses the prompt as its system prompt.
//
//   node capture-bot-run.js
const fs = require('fs');
const path = require('path');
const { REPO, HERE } = require('./lib');
const { startServer, makeBot } = require(path.join(REPO, 'test', 'helpers'));

(async () => {
  const srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Trial Bot', prompt: 'You are a helpful assistant. Keep replies short.' });
    const started = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Hello' } });
    if (started.status >= 300) throw new Error(`the run did not start: ${JSON.stringify(started.data)}`);
    const run = await srv.nextRun();
    const dir = path.join(HERE, 'fixtures');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'bot-system-prompt.txt'), run.system);
    // The arguments with the machine's paths named by what they are.
    const named = run.args.map((a, i) => (/^\/.*botdot-prompt-/.test(a) ? '<system prompt file>' : /\/mcp-[^/]*\.json$/.test(a) ? '<MCP config file>' : /\/settings-[^/]*\.json$/.test(a) ? '<settings file>' : /\/bot-skills$/.test(a) ? '<kit plugin dir>' : /^Read\(/.test(a) ? 'Read(<workspace>/uploads/**)' : a));
    fs.writeFileSync(path.join(dir, 'real-run-args.json'), `${JSON.stringify({ args: named, permissionMode: named[named.indexOf('--permission-mode') + 1], systemPromptChars: run.system.length, systemPromptWords: run.system.split(/\s+/).length, env: run.env, stdin: run.stdin }, null, 2)}\n`);
    const servers = JSON.parse(run.mcpText).mcpServers;
    const listed = Object.fromEntries(Object.entries(servers).map(([k, v]) => [k, { command: path.basename(v.command), script: path.relative(REPO, v.args?.[0] || ''), envNames: Object.keys(v.env || {}) }]));
    fs.writeFileSync(path.join(dir, 'real-run-mcp-servers.json'), `${JSON.stringify(listed, null, 2)}\n`);
    console.log(`system prompt: ${run.system.length} characters; arguments: ${run.args.length}; MCP servers: ${Object.keys(servers).join(', ')}`);
  } finally { await srv.stop(); }
})().catch((e) => { console.error(e); process.exit(1); });
