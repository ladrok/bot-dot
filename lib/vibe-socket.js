// The pinned Vibe app-server mounts a direct tool over a Unix socket. A direct tool has its own
// deadline, so it can wait through botdot's approval window without Vibe's 60-second program limit.
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const self = require('./self-mcp');

const { VERSION } = require('./vibe-runtime');
const requestBudget = 16 * 1024 * 1024; // Workspace text writes are up to 2 MiB before JSON escaping.
const requestTimeout = 10_000;
const BUILT_INS = ['todo', 'cron', 'get_goal', 'create_goal', 'update_goal', 'bash', 'read_file', 'write_file', 'edit', 'search_replace', 'grep', 'skill'];

// Callback names may collide with another server's tool or with a disabled Vibe tool.
async function describe(servers) {
  const groups = await Promise.all(Object.entries(servers).map(async ([name, server]) =>
    (await server.list()).map(tool => ({ server, tool, logName: `mcp__${name}__${tool.name}` }))));
  const definitions = groups.flat();
  const counts = new Map();
  for (const { tool } of definitions) counts.set(tool.name, (counts.get(tool.name) || 0) + 1);
  const capabilities = new Map();
  for (const { server, tool, logName } of definitions) {
    const name = counts.get(tool.name) === 1 && !BUILT_INS.includes(tool.name) ? tool.name : logName;
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name) || capabilities.has(`botdot.${name}`)) throw Error('Invalid Vibe tool name');
    capabilities.set(`botdot.${name}`, {
      definition: { namespace: 'botdot', name, description: tool.description, inputSchema: tool.inputSchema, modelAccess: 'direct' },
      logName,
      call: (input, signal) => server.call(tool.name, input, signal),
    });
  }
  return capabilities;
}

function pilot(env) {
  return { self: {
    async list() {
      const tools = self.create(env, { only: ['list_jobs'] });
      return (await tools.handle({ id: 1, method: 'tools/list' })).result.tools;
    },
    call(name, input, signal) {
      return self.create(env, { signal, only: ['list_jobs'] }).handle({ id: 1, method: 'tools/call', params: { name, arguments: input } });
    },
  } };
}

async function open(identity, principal, { capabilities, toolOutput, signal, beforeResult, testDelay }) {
  const shared = identity.agentDir(principal);
  const directory = shared || fs.mkdtempSync(path.join(os.tmpdir(), 'bd-vibe-'));
  const address = path.join(directory, `vibe-${crypto.randomBytes(8).toString('hex')}.sock`);
  const sockets = new Set();
  let readingBytes = 0;
  let sessionId;
  const server = net.createServer(socket => {
    sockets.add(socket);
    const disconnect = new AbortController();
    const lifetime = AbortSignal.any([signal, disconnect.signal]);
    socket.on('error', () => {});
    const timer = setTimeout(() => socket.destroy(), requestTimeout).unref();
    let bytes = 0;
    socket.once('close', () => {
      clearTimeout(timer);
      readingBytes -= bytes;
      sockets.delete(socket);
      disconnect.abort();
    });
    socket.setEncoding('utf8');
    let buffer = '';
    socket.on('data', read);
    async function read(chunk) {
      const length = Buffer.byteLength(chunk);
      bytes += length;
      readingBytes += length;
      if (readingBytes > requestBudget) { socket.destroy(); return; }
      buffer += chunk;
      if (!buffer.endsWith('\n')) return;
      socket.off('data', read);
      clearTimeout(timer);
      let id = null;
      try {
        const request = JSON.parse(buffer);
        buffer = '';
        readingBytes -= bytes;
        bytes = 0;
        id = request.id;
        if (request.jsonrpc !== '2.0' || !Number.isSafeInteger(id)) throw Error('Invalid Vibe tool request');
        const { method, params } = request;
        let result;
        if (method === 'agent/initialize') {
          if (params?.protocolVersion !== 2 || params.vibeVersion !== VERSION) throw Error('Unsupported Vibe tool protocol');
          result = { protocolVersion: 2, toolTimeoutSeconds: 900, tools: [...capabilities.values()].map(tool => tool.definition) };
        } else if (method === 'tools/call') {
          if (!sessionId || params?.caller?.sessionId !== sessionId || params.caller.rootSessionId !== sessionId) {
            throw Error('Vibe tool request is outside this session');
          }
          const tool = capabilities.get(params?.name);
          if (!tool) throw Error('Vibe tool unavailable for this run');
          const input = params.input ?? {};
          if (typeof input !== 'object' || Array.isArray(input)) throw Error('Vibe tool arguments must be an object');
          if (testDelay) await delay(testDelay, undefined, { signal: lifetime });
          const answer = await tool.call(input, lifetime);
          if (!lifetime.aborted) await beforeResult();
          lifetime.throwIfAborted();
          const parts = answer?.result?.content || [];
          const text = parts.filter(part => part.type === 'text').map(part => part.text).join('\n');
          result = answer?.error || answer?.result?.isError
            ? { error: { code: 'botdot_tool', message: text || answer.error?.message || 'The tool did not finish.' } }
            : { output: parts.some(part => part.type !== 'text') ? toolOutput(parts) : text };
        } else throw Error('Vibe tool unavailable for this run');
        if (!lifetime.aborted) socket.end(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
      } catch (error) {
        if (!lifetime.aborted) socket.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: error.message } }) + '\n');
      }
    }
  });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', close);
    for (const socket of sockets) socket.destroy();
    server.close(() => {
      if (!shared) fs.rmSync(directory, { recursive: true, force: true });
    });
  };
  try {
    signal.throwIfAborted();
    // The broker's 0710 agent directory is owned by botdot, with just this principal's group able
    // to traverse it. The socket must admit a different UID there. A local socket stays owner-only.
    await new Promise((resolve, reject) => server.once('error', reject).listen({ path: address, readableAll: !!shared, writableAll: !!shared }, resolve));
    if (!shared) fs.chmodSync(address, 0o600);
    signal.throwIfAborted();
    signal.addEventListener('abort', close, { once: true });
    return { address, close, bindSession: id => { sessionId = id; } };
  } catch (error) { close(); throw error; }
}

module.exports = { open, describe, pilot, BUILT_INS, VERSION };
