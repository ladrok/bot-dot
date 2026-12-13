// One private Codex app-server per call (ADR 338). Translate only the events botdot consumes.
const crypto = require('node:crypto');
const readline = require('node:readline');
const { readModelKey } = require('./model-key-file');
const { tr } = require('./i18n');
const openai = require('./openai-project-key');
const custom = require('./custom-responses');
const responses = require('./routes/codex');
const chatgpt = require('./chatgpt-plan');

const BIN = process.env.CODEX_BIN || '/usr/local/bin/codex';
const CONNECTION = 'codex';
const TOKEN_ENV = 'BOT_DOT_CODEX_RUN_TOKEN';
const connectionProblems = new WeakMap();
const selected = (id) => typeof id === 'string' && (/^codex:/i.test(id) || /^chatgpt:/.test(id));
const modelOf = (id) => chatgpt.selection(id)?.model || /^codex:([a-z0-9][a-z0-9._-]{0,73})$/i.exec(id || '')?.[1] || null;
const supportsEffort = (effort) => chatgpt.EFFORTS.includes(effort);
const unavailable = (lang) => tr(lang, 'Codex is available for messages in a bot’s own chat.');
const disconnected = (lang) => tr(lang, 'Set up the OpenAI project key on the server to use Codex.');
const failed = (lang) => tr(lang, 'Codex could not finish this reply.');
function problem(route, lang, role = 'background') {
  if (!route.model) return failed(lang);
  if (route.plan) return chatgpt.problem(route.plan, route.model, role, lang);
  if (custom.isConnection(route.connection)) return route.customResponses ? '' : custom.disconnected(lang);
  if (route.key) return '';
  return route.connection === openai.CONNECTION ? openai.disconnected(lang) : disconnected(lang);
}

function start(identity, principal, { cwd, route, lang, mcp = {}, role = 'background' }) {
  const blocked = problem(route, lang, role);
  if (blocked) throw new Error(blocked);
  const as = identity.runAs(principal, { cwd, env: { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin' }, claude: false });
  const home = identity.runHome(principal, 'codex');
  const tools = new Map(Object.entries(mcp).map(([name, config]) => [`mcp__${name}`, config.enabled_tools]));
  const connection = responses.open({ route, principal, tools, role, lang });
  const tidy = () => { connection.close(); identity.removePrivate(home, { recursive: true }); };
  try {
    const child = identity.spawn(BIN, args(cwd, connection.url), {
      cwd, ...as, env: { ...as.env, HOME: home, CODEX_HOME: home, [TOKEN_ENV]: connection.token }, stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.once('close', tidy);
    connectionProblems.set(child, connection.problem);
    return { child, close: connection.close };
  } catch (e) { tidy(); throw e; }
}

// A short question in its own process. It cannot reach any MCP server.
function ask(identity, options) {
  return runText(identity, 'chief', { ...options, mcp: {} });
}

// signal: ends the call as its time limit does, failing "stopped" (a Stop in a shared room, #2294).
function runText(identity, principal, { cwd, route, lang, prompt, instructions, ms, mcp = {}, role = 'background', signal = null }) {
  return new Promise((resolve, reject) => {
    const { child, close } = start(identity, principal, { cwd, route, lang, mcp, role });
    let result;
    let timer;
    const end = (error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onStop);
      close();
      if (error || result?.is_error || typeof result?.result !== 'string') reject(error || new Error(result?.result || failed(lang)));
      else resolve(result.result);
    };
    const cut = (error) => {
      end(error);
      child.kill('SIGTERM');
      const killer = setTimeout(() => child.kill('SIGKILL'), 5000).unref();
      child.once('close', () => clearTimeout(killer));
    };
    const onStop = () => cut(new Error('stopped'));
    timer = setTimeout(() => cut(new Error(failed(lang))), ms);
    if (signal?.aborted) onStop(); else signal?.addEventListener('abort', onStop, { once: true });
    child.stderr.resume();
    child.once('error', () => end(new Error(failed(lang))));
    child.once('close', (code) => end(code === 0 ? null : new Error(failed(lang))));
    drive(child, { cwd, model: route.model, effort: route.effort, instructions, prompt, lang, mcp, onEvent(ev) {
      if (ev.type === 'result') { result = ev; close(); }
    } });
  });
}

const readKey = () => readModelKey('codex-api-key');

function args(cwd, url) {
  const settings = {
    model_provider: 'botdot_openai',
    'model_providers.botdot_openai.name': 'OpenAI',
    'model_providers.botdot_openai.base_url': url,
    'model_providers.botdot_openai.env_key': TOKEN_ENV,
    'model_providers.botdot_openai.wire_api': 'responses',
    'model_providers.botdot_openai.requires_openai_auth': false,
    'model_providers.botdot_openai.supports_websockets': false,
    'features.shell_tool': false,
    'features.shell_snapshot': false,
    'features.apps': false,
    'features.enable_request_compression': false,
    'features.goals': false,
    'features.hooks': false,
    'features.image_generation': false,
    'features.memories': false,
    'features.multi_agent': false,
    'features.multi_agent_v2': false,
    'features.skip_host_skill_discovery': true,
    'features.skill_mcp_dependency_install': false,
    'features.view_image': false,
    'history.persistence': 'none',
    'memories.use_memories': false,
    'memories.generate_memories': false,
    project_doc_max_bytes: 0,
    [`projects.${JSON.stringify(cwd)}.trust_level`]: 'untrusted',
    web_search: 'disabled',
  };
  return ['app-server', '--listen', 'stdio://', '--strict-config', ...Object.entries(settings).flatMap(([key, value]) => ['-c', `${key}=${JSON.stringify(value)}`])];
}

// The servers as Codex reads them: only its own fields, since Codex 0.177 refuses one it does not know and
// lib/mcp-sessions.js adds others for Antigravity's CLI (`list`, `listed`).
const SERVER_FIELDS = ['url', 'http_headers', 'enabled_tools', 'default_tools_approval_mode', 'tool_timeout_sec'];
const codexServers = (mcp) => Object.fromEntries(Object.entries(mcp).map(([name, config]) => [name,
  Object.fromEntries(SERVER_FIELDS.filter((field) => Object.hasOwn(config, field)).map((field) => [field, config[field]]))]));

function drive(child, { cwd, model, effort, instructions, prompt, mcp = {}, onEvent, onActivity = () => {}, takeSteered, lang }) {
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  let threadId;
  let turnId;
  let awaiting = 1;
  let reply = null;
  let ended = false;
  let stopping = false;
  let finished = false;
  let transfer;
  let pending;
  let wake = false;
  let serial = 3;
  const lifecycle = new AbortController();
  const early = [];
  const input = (text) => [{ type: 'text', text, text_elements: [] }];
  const write = (value) => { if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.write(JSON.stringify(value) + '\n'); };
  const partial = (event) => onEvent({ type: 'stream_event', event });
  function settle(accepted) {
    const sent = pending;
    pending = null;
    sent?.resolve(accepted);
  }
  function end(text) {
    if (ended) return;
    disconnected();
    child.stdin.end();
    if (!stopping) onEvent(text === null
      ? { type: 'result', is_error: true, result: connectionProblems.get(child)?.() || failed(lang) }
      : { type: 'result', result: text });
  }
  function deliver(text) {
    if (ended || stopping || finished) return false;
    return new Promise((resolve) => {
      const id = ++serial;
      const clientId = crypto.randomUUID();
      pending = { id, clientId, resolve };
      write({ id, method: 'turn/steer', params: { threadId, expectedTurnId: turnId, clientUserMessageId: clientId, input: input(text) } });
    });
  }
  function steer() {
    if (!takeSteered || ended || stopping || finished) return;
    if (!turnId || transfer) { wake = true; return; }
    wake = false;
    transfer = Promise.resolve().then(() => takeSteered(deliver, lifecycle.signal))
      .catch((e) => {
        console.error(`[codex] could not deliver a steered message: ${e.message}`);
        end(null);
      })
      .finally(() => { transfer = null; if (wake) steer(); });
  }
  function disconnected() {
    ended = true;
    lifecycle.abort();
    settle(false);
    lines.close();
  }
  function interrupt() {
    if (ended) return true;
    stopping = true;
    lifecycle.abort();
    settle(false);
    if (!turnId || finished) return false;
    write({ id: ++serial, method: 'turn/interrupt', params: { threadId, turnId } });
    return true;
  }
  function response({ id, result, error }) {
    if (stopping || finished) return;
    if (pending?.id === id) {
      if (error || result?.turnId !== turnId) settle(false);
      return;
    }
    if (awaiting === null || id !== awaiting) return;
    if (error || !result) return end(null);
    if (id === 1) {
      awaiting = 2;
      write({ method: 'initialized' });
      write({ id: 2, method: 'thread/start', params: {
        cwd, model, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', developerInstructions: instructions,
        config: { mcp_servers: codexServers(mcp) },
      } });
    } else if (id === 2) {
      threadId = result.thread?.id;
      if (typeof threadId !== 'string' || !threadId) return end(null);
      onEvent({ type: 'system', subtype: 'init', model: result.model || model });
      awaiting = 3;
      write({ id: 3, method: 'turn/start', params: { threadId, ...(effort ? { effort } : {}), input: input(prompt) } });
    } else {
      if (typeof result.turn?.id !== 'string' || !result.turn.id) return end(null);
      turnId = result.turn.id;
      awaiting = null;
      for (const [method, params] of early.splice(0)) notification(method, params);
      steer();
    }
  }
  function notification(method, params) {
    if (!threadId || params?.threadId !== threadId) return;
    const eventTurn = params.turnId || params.turn?.id;
    if (typeof eventTurn !== 'string' || ended || finished) return;
    if (!turnId) {
      if (awaiting === 3 && early.length < 1024) early.push([method, params]);
      return;
    }
    if (eventTurn !== turnId) return;
    const item = params.item;
    if (method === 'turn/completed') {
      finished = true;
      lifecycle.abort();
      settle(false); // a steer RPC can succeed without Codex having taken its pending input
      const result = params.turn.status === 'completed' ? reply : null;
      if (transfer) void transfer.then(() => end(result));
      else end(result);
      return;
    }
    if (stopping) return;
    if (method === 'item/completed' && item?.type === 'userMessage' && pending && item.clientId === pending.clientId) settle(true);
    if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
      partial({ type: 'content_block_delta', delta: { type: 'text_delta', text: params.delta } });
    } else if (method === 'item/started' && item?.type === 'agentMessage') {
      partial({ type: 'message_start' });
    } else if (method === 'item/completed' && item?.type === 'agentMessage' && typeof item.text === 'string') {
      if (item.phase !== 'commentary') reply = item.text;
      onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: item.text }] } });
    } else if (item?.type === 'mcpToolCall' && Object.hasOwn(mcp, item.server) && mcp[item.server].enabled_tools.includes(item.tool)) {
      if (method === 'item/started') {
        partial({ type: 'content_block_start', content_block: { type: 'tool_use' } });
        onEvent({ type: 'assistant', message: { content: [{ type: 'tool_use', id: item.id, name: `mcp__${item.server}__${item.tool}`, input: item.arguments }] } });
      } else if (method === 'item/completed') {
        onEvent({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: item.id, is_error: item.status !== 'completed' || !!item.result?.isError, content: item.result?.content }] } });
      }
    }
  }
  child.stdin.on('error', () => {}); // The child can go away while an RPC is being written.
  child.once('error', disconnected);
  child.once('close', disconnected);
  lines.on('line', (line) => {
    if (ended || !line.trim()) return;
    onActivity();
    let message;
    try { message = JSON.parse(line); } catch { return end(null); }
    if (!message || typeof message !== 'object') return end(null);
    if (!Object.hasOwn(message, 'id')) notification(message.method, message.params);
    else if (!message.method) response(message);
    else write({ id: message.id, error: { code: -32601, message: 'Method not supported' } });
  });
  write({ id: 1, method: 'initialize', params: { clientInfo: { name: 'botdot', title: 'botdot', version: '1' } } });
  return { steer, interrupt };
}

module.exports = { CONNECTION, selected, modelOf, supportsEffort, unavailable, failed, problem, readKey, start, drive, ask, runText };
