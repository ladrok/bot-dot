// botdot's real tool definitions, all of them at once, through the pinned `agy` and a fake Gemini server (ADR 355): what the model is
// declared, what Gemini would refuse in it, and that no tool is lost to the CLI's budget for the schemas of an MCP server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { gateway } = require('./fixtures/fake-gemini-gateway');
const { agyBinary } = require('./fixtures/agy-binary');
const tools = require('../lib/agy-tools');

const signal = new AbortController().signal;
const lib = (name) => require(`../lib/${name}`);
// Every server of a run, as a run that has every permission would have it: the most tools botdot ever offers one run.
function everyTool() {
  const self = { SELF_URL: 'http://127.0.0.1:1', RUN_TOKEN: 't' };
  for (const key of ['MEMORY', 'CAN_EDIT', 'SKILLS', 'CHIEF', 'TEAM', 'ASK', 'TILES', 'SUGGEST', 'BESIDE', 'HANDS', 'NOTIFY', 'FILES', 'TOOLS', 'APPS', 'ROOMS', 'GROUPS', 'GROUP_NOTE', 'GROUP_REPLY', 'PROJECT', 'TODOS', 'PM', 'LEAD', 'FOLDER']) self[`SELF_${key}`] = '1';
  self.SELF_DECISIONS = '2';
  return {
    self: lib('self-mcp').create(self, { signal }),
    vault: lib('vault-mcp').create({ VAULT_URL: 'http://127.0.0.1:1', VAULT_TOKEN: 't' }, { signal }),
    connectors: lib('connectors-mcp').create({ CONNECTORS_URL: 'http://127.0.0.1:1', RUN_TOKEN: 't', CONNECTOR_APPS: 'gmail,slack' }, { signal }),
    computer: lib('computer-mcp').create({ COMPUTER_CONTAINER: 'c', VAULT_URL: 'http://127.0.0.1:1', VAULT_TOKEN: 't' }, { signal }),
    remote: lib('custom-mcp').create({ CUSTOM_MCP_URL: 'http://127.0.0.1:1', RUN_TOKEN: 't', CUSTOM_MCP_SERVERS: JSON.stringify([{ id: 'a', name: 'A' }]) }, { signal }),
    workspace: lib('workspace-mcp').create({ cwd: os.tmpdir(), attachments: new Set(), canRead: true, canReadUploads: true, canWrite: true, skills: new Map([['botdot:x', os.tmpdir()]]), command: async () => ({}) }, { signal }),
  };
}
async function definitions() {
  const out = {};
  for (const [name, server] of Object.entries(everyTool())) out[name] = (await server.handle({ id: 1, method: 'tools/list' })).result.tools;
  return out;
}
const all = (servers) => Object.entries(servers).flatMap(([server, list]) => list.map((tool) => ({ server, tool })));

test('every tool of botdot, as it is, is told to Gemini in a form it accepts, or is named as refused', async () => {
  const servers = await definitions();
  const before = all(servers).filter(({ tool }) => tools.problems(tool.inputSchema).length).map(({ server, tool }) => `${server}/${tool.name}`);
  // What Gemini refused before botdot rewrote it: a list of tools, so that a tool that is changed to this is seen.
  assert.ok(before.length > 0, 'the definitions have shapes Gemini refuses, which `shape` is for');
  const shaped = Object.fromEntries(Object.entries(servers).map(([server, list]) => [server, tools.shape(list)]));
  const still = all(shaped).flatMap(({ server, tool }) => tools.problems(tool.inputSchema).map((p) => `${server}/${tool.name} ${p.path}: ${p.problem}`));
  assert.deepEqual(still, [], 'a tool Gemini would refuse');
  const plan = tools.plan(shaped);
  assert.deepEqual(plan.refused, []);
  assert.equal(plan.offered.size, all(shaped).length, 'every tool is offered');
  // The rewrite keeps what the tool accepts: a number enum is still a number in the tool's own schema.
  assert.deepEqual(servers.self.find((tool) => tool.name === 'change_project_card').inputSchema.properties.textSize.enum, [1, 1.25, 1.5, 2]);
  assert.equal(tools.shapeSchema({ type: ['string', 'null'], enum: ['a', null] }).nullable, true);
  assert.deepEqual(tools.shapeSchema({ type: 'array' }).items, { type: 'string' });
  assert.deepEqual(tools.shapeSchema({ type: 'string', enum: [] }).enum, undefined);
});

// A server of MCP tools that agy connects to: only the tool list matters, and a call answers with nothing.
async function mcpServer(servers) {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const message = JSON.parse(raw || '{}');
      const name = req.url.slice(1);
      res.setHeader('Content-Type', 'application/json');
      if (message.method === 'initialize') return res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name, version: '1' } } }));
      if (message.method === 'tools/list') return res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: servers[name] || [] } }));
      if (message.method === 'tools/call') return res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'ok' }] } }));
      res.statusCode = 202;
      res.end();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

// Gemini's own spelling of a schema (`OBJECT`, `STRING`) as the rules of `problems` read it.
const lower = (node) => Array.isArray(node) ? node.map(lower) : node && typeof node === 'object'
  ? Object.fromEntries(Object.entries(node).map(([key, value]) => [key, key === 'type' && typeof value === 'string' ? value.toLowerCase() : lower(value)])) : node;

// Agy never runs as root (`canRun`), and this test starts it from the test's own process with a hand-made identity, not through the
// privilege broker: in the server image's job, which runs the agy tests as root, it is left to the normal server tests, which run as a user.
test('through agy, every tool is declared or told in the instructions, and what agy declares is what Gemini accepts', { timeout: 120_000, skip: process.getuid?.() === 0 && 'agy never runs as root: this starts it in the test\'s own process, so the server tests (a user) run it' }, async (t) => {
  const found = await agyBinary();
  if (found.skip) return t.skip(found.skip);
  const servers = await definitions();
  const stub = await mcpServer(Object.fromEntries(Object.entries(servers).map(([name, list]) => [name, tools.shape(list)])));
  t.after(() => stub.close());
  const gw = await gateway({ models: ['gemini-2.5-pro'], respond: async (call) => { call.send([{ text: 'done' }]); call.end(); } });
  t.after(() => gw.close());
  const agy = lib('agy-run');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agy-schemas-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  process.env.BOT_DOT_TEST_TICK = '1';
  process.env.BOT_DOT_AGY_TEST_GATEWAY = gw.url;
  process.env.AGY_BIN = found.bin;
  const identity = {
    enabled: false, runAs: () => ({ env: { PATH: process.env.PATH } }), runHome: () => home, agyUser: () => null, removePrivate: (dir) => fs.rmSync(dir, { recursive: true, force: true }),
    spawn: (bin, args, options) => spawn(bin, args, options),
  };
  const mcp = Object.fromEntries(Object.entries(servers).map(([name, list]) => [name, {
    url: `${stub.url}/${name}`, http_headers: { Authorization: 'Bearer x' }, enabled_tools: list.map((tool) => tool.name), list: async () => list,
  }]));
  const plan = await agy.describe(mcp);
  const running = await agy.start(identity, 'schemas', { instructions: 'SCHEMAS_INSTRUCTIONS', mcp, model: 'gemini-2.5-pro', lang: 'en' });
  const done = Promise.withResolvers();
  agy.drive(running.child, { cwd: running.cwd, model: 'gemini-2.5-pro', instructions: running.instructions, prompt: 'go', offered: running.offered, lang: 'en', onActivity() {},
    onEvent: (event) => { if (event.type === 'result') done.resolve(event); } });
  assert.equal((await done.promise).result, 'done');
  const turn = gw.turns()[0];
  const declared = turn.body.tools.flatMap((tool) => tool.functionDeclarations);
  const names = new Set(declared.map((d) => d.name));
  // What botdot chose to have declared is declared: the CLI dropped none of them for its budget.
  const missing = [...plan.eager].filter((key) => !names.has(`mcp_${key.replace('/', '_')}`));
  assert.deepEqual(missing, [], 'tools botdot meant agy to declare');
  assert.ok(plan.eager.size > 30, `${plan.eager.size} tools are declared`);
  // The rest are told of in the instructions, in full, and agy gives the model call_mcp_tool for them.
  assert.ok(plan.lazy.length > 0 && names.has('call_mcp_tool'));
  const system = JSON.stringify(turn.body.systemInstruction);
  for (const key of plan.lazy) {
    const [server, tool] = [key.split('/')[0], key.split('/').slice(1).join('/')];
    assert.ok(system.includes(`ServerName \\"${server}\\", ToolName \\"${tool}\\"`), `${key} is told to the model`);
  }
  assert.equal(plan.eager.size + plan.lazy.length, plan.offered.size);
  // Nothing a tool of botdot declared is a shape Gemini refuses. Each declared tool is botdot's own, and agy's `call_mcp_tool` and the three it keeps.
  const refused = declared.filter((d) => d.parameters).flatMap((d) => tools.problems(lower(d.parameters)).map((p) => `${d.name} ${p.path}: ${p.problem}`));
  assert.deepEqual(refused, []);
  assert.ok(declared.every((d) => /^mcp_[a-z]+_/.test(d.name) || ['call_mcp_tool', 'manage_task', 'list_resources', 'read_resource'].includes(d.name)), [...names].join());
  // Every tool of a server of agy's own that is not botdot's is out.
  assert.ok(declared.every((d) => !['run_command', 'read_file', 'write_file', 'search_web', 'schedule'].includes(d.name)));
});

test('a tool whose schema Gemini would still refuse is named and left out, and the tools that do not fit are told in the instructions', () => {
  const small = (name) => ({ name, description: `Does ${name}.`, inputSchema: { type: 'object', properties: { a: { type: 'string' } } } });
  const big = { name: 'big', description: 'x'.repeat(500), inputSchema: { type: 'object', properties: {} } };
  const bad = { name: 'odd', description: 'Odd.', inputSchema: { type: 'object', properties: { a: { type: 'object', properties: { b: { type: 'array' } } } } } };
  const plan = tools.plan({ one: [small('x'), big, bad], two: [small('y')] }, { budget: 400 });
  assert.deepEqual(plan.refused.map((r) => r.tool), ['one/odd']);
  assert.deepEqual(plan.refused[0].problems, [{ path: 'parameters.a.b', problem: 'an array whose items have no type' }]);
  assert.deepEqual([...plan.eager].sort(), ['one/x', 'two/y']);
  assert.deepEqual(plan.lazy, ['one/big']);
  assert.deepEqual([...plan.offered.keys()].sort(), ['one/big', 'one/x', 'two/y']);
  assert.match(plan.doc, /ServerName "one", ToolName "big": x{500}\n  Arguments schema: \{"type":"object"/);
  assert.equal(tools.plan({ one: [small('x')] }).doc, '', 'nothing is told of when everything is declared');
  // The rules `shape` applies, one by one.
  const shaped = tools.shapeSchema({ type: 'object', properties: {
    size: { type: 'number', enum: [1, 1.5] }, mode: { type: ['string', 'null'] }, ids: { type: 'array' }, any: { type: 'array', items: {} }, none: { type: 'string', enum: [] },
  }, required: [] });
  assert.equal(shaped.properties.size.enum, undefined);
  assert.match(shaped.properties.size.description, /One of: 1, 1.5\./);
  assert.deepEqual([shaped.properties.mode.type, shaped.properties.mode.nullable], ['string', true]);
  assert.deepEqual(shaped.properties.ids.items, { type: 'string' });
  assert.deepEqual(shaped.properties.any.items, { type: 'string' });
  assert.equal(shaped.required, undefined);
  assert.deepEqual(tools.problems(shaped), []);
});
