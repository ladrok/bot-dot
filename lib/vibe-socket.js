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
const TOOL = 'botdot.list_jobs';
const limit = 16_384;

async function open(identity, principal, { env, signal, beforeResult, testDelay }) {
  const shared = identity.agentDir(principal);
  const directory = shared || fs.mkdtempSync(path.join(os.tmpdir(), 'bd-vibe-'));
  const address = path.join(directory, `vibe-${crypto.randomBytes(8).toString('hex')}.sock`);
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    const disconnect = new AbortController();
    const lifetime = AbortSignal.any([signal, disconnect.signal]);
    socket.on('error', () => {});
    socket.once('close', () => { sockets.delete(socket); disconnect.abort(); });
    socket.setEncoding('utf8');
    let buffer = '';
    socket.on('data', read);
    async function read(chunk) {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > limit) { socket.destroy(); return; }
      if (!buffer.endsWith('\n')) return;
      socket.off('data', read);
      let id = null;
      try {
        const request = JSON.parse(buffer);
        id = request.id;
        if (request.jsonrpc !== '2.0' || !Number.isSafeInteger(id)) throw Error('Invalid Vibe tool request');
        const { method, params } = request;
        const tools = self.create(env, { signal: lifetime, only: ['list_jobs'] });
        let result;
        if (method === 'agent/initialize') {
          if (params?.protocolVersion !== 2 || params.vibeVersion !== VERSION) throw Error('Unsupported Vibe tool protocol');
          const listed = await tools.handle({ id, method: 'tools/list' });
          const [job] = listed.result.tools;
          result = { protocolVersion: 2, toolTimeoutSeconds: 900, tools: [{
            namespace: 'botdot', name: job.name, description: job.description, inputSchema: job.inputSchema, modelAccess: 'direct',
          }] };
        } else if (method === 'tools/call' && params?.name === TOOL) {
          if (testDelay) await delay(testDelay, undefined, { signal: lifetime });
          const answer = await tools.handle({ id, method: 'tools/call', params: { name: 'list_jobs', arguments: {} } });
          if (!lifetime.aborted) await beforeResult();
          if (answer.error || answer.result?.isError) throw Error('Could not read the jobs for this run');
          result = { output: answer.result.content.map(part => part.text).join('\n') };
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
    return { address, close };
  } catch (error) { close(); throw error; }
}

module.exports = { open, VERSION, TOOL };
