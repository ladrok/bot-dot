#!/usr/bin/env node
// A tiny MCP server for the trial (stdio, newline-delimited JSON-RPC, no dependencies): one tool, `lookup_code`, that
// answers at once, so a message that "needs one tool call" costs the model's call and Claude Code's tool round trip
// and nothing of a network. It is the trial's only server that answers a call; lib/self-mcp.js and lib/vault-mcp.js
// are listed beside it so that tool listing is in the numbers (see lib.js mcpConfig).
const readline = require('readline');

const TOOL = {
  name: 'lookup_code',
  description: 'Looks up the access code of a place by its name. Use it when the owner asks for the code of a place.',
  inputSchema: { type: 'object', properties: { place: { type: 'string', description: 'The name of the place' } }, required: ['place'] },
};
const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.method === 'initialize') {
    send({ id: m.id, result: { protocolVersion: m.params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'trial', version: '1.0.0' } } });
  } else if (m.method === 'tools/list') {
    send({ id: m.id, result: { tools: [TOOL] } });
  } else if (m.method === 'tools/call') {
    const wait = Number(process.env.TRIAL_MCP_DELAY_MS) || 0; // the checks make a slow tool of it
    setTimeout(() => send({ id: m.id, result: { content: [{ type: 'text', text: `The access code of ${m.params?.arguments?.place || 'the place'} is 4711.` }] } }), wait);
  } else if (m.id !== undefined) {
    send({ id: m.id, error: { code: -32601, message: `no such method: ${m.method}` } });
  }
});
process.stdin.on('end', () => process.exit(0));
