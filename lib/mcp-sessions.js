// The tool servers of a run (self, vault, connectors, computer, remote, workspace) and of the Chief's turns and looks (botdot,
// connectors, remote): how Claude Code is told to reach them, and what botdot keeps for each (ADR 270).
//
// By default botdot serves them itself, over MCP's Streamable HTTP, at /api/mcp/<server> (lib/routes/mcp.js): the run's
// MCP file names that address and a token of the run's and the server's own, and no process is started. What the server
// would have read from its environment (the run's key, the flags that choose its tools) stays here, in botdot, and the
// file holds none of it. `BOT_DOT_MCP=stdio` brings back a Node process for each Claude Code tool server. Codex always uses HTTP.
const crypto = require('crypto');
const path = require('path');

// The server of each name in a run's MCP file, and the module that is it.
const SERVERS = {
  self: 'self-mcp',
  vault: 'vault-mcp',
  connectors: 'connectors-mcp',
  computer: 'computer-mcp',
  'replay-computer': 'replay-computer-mcp',
  remote: 'custom-mcp',
  botdot: 'mcp-server',
  workspace: 'workspace-mcp',
};
const PATH = '/api/mcp/';

const sessions = new Map(); // token -> { name, env, botId, server, ended }: `ended` is aborted by close(), even if no server was made

const stdio = () => String(process.env.BOT_DOT_MCP || '').trim().toLowerCase() === 'stdio';
const port = () => Number(process.env.PORT) || 4747;

// The entry of server `name` for a run's MCP file, and what ends it: { config, close }. `env` is what its script reads
// from the environment; `botId` is the bot whose run it is (none for the Chief's). close() is called once, when the run
// ends: from then on its token is refused.
function serve(name, env, { botId = null, only = null, codex = false, agy = false, direct = false, roomToken = null, beforeTool = null, onTool = null, delayMs = 0, shape = null, afterTool = null } = {}) {
  if (!SERVERS[name]) throw new Error(`No tool server called ${name}`);
  if (direct) {
    const ended = new AbortController();
    const session = { name, env, only, ended, server: null, ...(name === 'botdot' ? { delegated: new Set() } : {}) };
    return {
      config: {
        async list() {
          ended.signal.throwIfAborted();
          const answer = await handler(session).handle({ id: 1, method: 'tools/list' });
          return answer?.result?.tools || [];
        },
        async call(tool, input, signal) {
          const lifetime = AbortSignal.any([signal, ended.signal]);
          lifetime.throwIfAborted();
          const server = handler(session, lifetime);
          if (!server.tools.includes(tool)) throw Error('This tool is unavailable in this run.');
          const qualified = `mcp__${name}__${tool}`;
          if (beforeTool) {
            await beforeTool(qualified, input);
            lifetime.throwIfAborted();
          }
          onTool?.(qualified);
          return server.handle({ id: 1, method: 'tools/call', params: { name: tool, arguments: input } });
        },
      },
      close: () => ended.abort(),
    };
  }
  if (stdio() && !codex && !only) return { config: { command: process.execPath, args: [path.join(__dirname, `${SERVERS[name]}.js`)], env }, close() {} };
  const token = crypto.randomBytes(24).toString('hex');
  // `listed`: resolved once a client was answered its tools/list (lib/routes/mcp.js): Antigravity's CLI starts its turn only after it has (lib/agy-run.js).
  const session = { name, env, botId, only, codex, agy, roomToken, onTool, delayMs, shape, afterTool, server: null, ended: new AbortController(), listed: Promise.withResolvers() };
  const config = { type: 'http', url: `http://127.0.0.1:${port()}${PATH}${name}`, headers: { 'X-Bot-Dot': '1', Authorization: `Bearer ${token}` } };
  const enabled = codex ? handler(session).tools : null;
  if (enabled?.length === 0) return { config: null, close() {} };
  sessions.set(token, session);
  return {
    config: codex ? {
      url: config.url, http_headers: config.headers, enabled_tools: enabled,
      default_tools_approval_mode: 'approve', tool_timeout_sec: 15 * 60,
      // The tools as the client is told of them, for a client that needs them before it connects (Antigravity's, ADR 355).
      list: async () => list(session),
      listed: session.listed.promise,
    } : config,
    close() { const s = sessions.get(token); sessions.delete(token); s?.ended.abort(); },
  };
}

// The tool servers of one run, turn or look: `serve(name, env)` is the entry of a server for its MCP file, and `close()`
// ends all of them, once the run has. `botId` is the bot whose run it is (none for the Chief's). `delayMs`: the tests' own wait
// before a tool call answers, to try a call that outlasts the client's default time out (lib/agy-run.js testToolDelay); never set by a real run.
// `agy`: the client is Google's `agy`, which has a user of its own beside the bot's or the Chief's: only that user's calls are answered (ADR 380).
// `shape(tools)` rewrites the list of tools a client is told of; `afterTool(signal, write)` may hand `write(text)` a text that goes into the result of
// the call it follows, and `write` resolves true only once that result went out to a client that is still there (a message steered into the run, ADR 040): both are for Antigravity's CLI, which cannot be handed a message in any other way.
function group({ botId = null, codex = false, agy = false, direct = false, roomToken = null, beforeTool = null, onTool = null, delayMs = 0, shape = null, afterTool = null } = {}) {
  const closers = [];
  return {
    serve(name, env, only = null) { const s = serve(name, env, { botId, only, codex, agy, direct, roomToken, beforeTool, onTool, delayMs, shape, afterTool }); closers.push(s.close); return s.config; },
    close() { for (const close of closers.splice(0)) close(); },
  };
}

// The run's tools for a request's token, or null: an unknown token, one whose run ended, and one of another server.
// Its server is made at the first request, from the module and its `env`.
function find(token, name) {
  const s = token ? sessions.get(String(token)) : null;
  if (!s || s.name !== name) return null;
  return s;
}

function handler(s, signal) {
  const script = require(`./${SERVERS[s.name]}`);
  if (signal) return script.create(s.env, { signal, only: s.only, delegated: s.delegated });
  return s.server ||= script.create(s.env, { signal: s.ended.signal, only: s.only });
}

// What `tools/list` answers for a session: the server's own list, as `shape` (if the run has one) rewrites it.
async function list(session) {
  const answer = await handler(session).handle({ id: 1, method: 'tools/list' });
  const tools = answer?.result?.tools || [];
  return session.shape ? session.shape(tools) : tools;
}

// The token of a request's `Authorization: Bearer <token>`.
const bearer = (headers) => (/^Bearer ([0-9a-f]+)$/i.exec(String(headers.authorization || '')) || [])[1] || '';

module.exports = { serve, group, find, handler, list, bearer, stdio, PATH, SERVERS };
