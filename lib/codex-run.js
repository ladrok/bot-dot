// One private Codex app-server per call (ADR 338). Translate only the events botdot consumes.
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { keyDir } = require('./vault');
const { tr } = require('./i18n');
const openai = require('./openai-project-key');
const responses = require('./routes/codex');
const chatgpt = require('./chatgpt-plan');

const BIN = process.env.CODEX_BIN || '/usr/local/bin/codex';
const CONNECTION = 'codex';
const TOKEN_ENV = 'BOT_DOT_CODEX_RUN_TOKEN';
const TOOLS = ['list_jobs'];
const selected = (id) => typeof id === 'string' && (/^codex:/i.test(id) || /^chatgpt:/.test(id));
const modelOf = (id) => chatgpt.selection(id)?.model || /^codex:([a-z0-9][a-z0-9._-]{0,73})$/i.exec(id || '')?.[1] || null;
const supportsEffort = (effort) => ['low', 'medium', 'high', 'xhigh'].includes(effort);
const unavailable = (lang) => tr(lang, 'Codex is available for messages in a bot’s own chat.');
const attachmentsUnavailable = (lang) => tr(lang, 'Codex can’t read attached files yet.');
const disconnected = (lang) => tr(lang, 'Set up the OpenAI project key on the server to use Codex.');
const failed = (lang) => tr(lang, 'Codex could not finish this reply.');
function problem(route, lang, role = 'background') {
  if (!route.model) return failed(lang);
  if (route.plan) return chatgpt.problem(route.plan, route.model, role, lang);
  if (route.key) return '';
  return route.connection === openai.CONNECTION ? openai.disconnected(lang) : disconnected(lang);
}

function start(identity, principal, { cwd, route, lang, mcp = {}, role = 'background' }) {
  const blocked = problem(route, lang, role);
  if (blocked) throw new Error(blocked);
  const as = identity.runAs(principal, { cwd, env: { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin' }, claude: false });
  const home = identity.codexHome(principal);
  const tools = new Map(Object.entries(mcp).map(([name, config]) => [`mcp__${name}`, config.enabled_tools]));
  const connection = responses.open({ key: route.key, projectKeyVersion: route.projectKeyVersion, plan: route.plan, model: route.model, principal, tools, role });
  const tidy = () => { connection.close(); identity.removePrivate(home, { recursive: true }); };
  try {
    const child = identity.spawn(BIN, args(cwd, connection.url), {
      cwd, ...as, env: { ...as.env, HOME: home, CODEX_HOME: home, [TOKEN_ENV]: connection.token }, stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.once('close', tidy);
    return { child, close: connection.close };
  } catch (e) { tidy(); throw e; }
}

function mcpServer({ url, headers }, tools) {
  return { url, http_headers: headers, enabled_tools: tools, default_tools_approval_mode: 'approve' };
}

// A short question in its own process. It cannot reach any MCP server.
function ask(identity, { cwd, route, lang, prompt, instructions, ms, role }) {
  return new Promise((resolve, reject) => {
    const { child, close } = start(identity, 'chief', { cwd, route, lang, role });
    let result;
    let timer;
    const end = (error) => {
      clearTimeout(timer);
      close();
      if (error || result?.is_error || typeof result?.result !== 'string') reject(error || new Error(failed(lang)));
      else resolve(result.result);
    };
    timer = setTimeout(() => {
      end(new Error(failed(lang)));
      child.kill('SIGTERM');
      const killer = setTimeout(() => child.kill('SIGKILL'), 5000).unref();
      child.once('close', () => clearTimeout(killer));
    }, ms);
    child.stderr.resume();
    child.once('error', () => end(new Error(failed(lang))));
    child.once('close', (code) => end(code === 0 ? null : new Error(failed(lang))));
    drive(child, { cwd, model: route.model, effort: route.effort, instructions, prompt, lang, onEvent(ev) {
      if (ev.type === 'result') { result = ev; close(); }
    } });
  });
}

function readKey() {
  const file = path.join(keyDir(), 'codex-api-key');
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.mode & 0o077 || info.size > 4096) return null;
    const key = fs.readFileSync(fd, 'utf8').trim();
    return /^[\x21-\x7e]+$/.test(key) ? key : null;
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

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

function drive(child, { cwd, model, effort, instructions, prompt, mcp = {}, onEvent, onActivity = () => {}, lang }) {
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  let threadId;
  let turnId;
  let awaiting = 1;
  let reply = null;
  let ended = false;
  const write = (value) => { if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.write(JSON.stringify(value) + '\n'); };
  const partial = (event) => onEvent({ type: 'stream_event', event });
  function end(text) {
    if (ended) return;
    ended = true;
    lines.close();
    child.stdin.end();
    onEvent(text === null ? { type: 'result', is_error: true, result: failed(lang) } : { type: 'result', result: text });
  }
  function response({ id, result, error }) {
    if (id !== awaiting) return;
    if (error || !result) return end(null);
    if (id === 1) {
      awaiting = 2;
      write({ method: 'initialized' });
      write({ id: 2, method: 'thread/start', params: {
        cwd, model, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', developerInstructions: instructions,
        config: { mcp_servers: mcp },
      } });
    } else if (id === 2) {
      threadId = result.thread?.id;
      if (typeof threadId !== 'string' || !threadId) return end(null);
      onEvent({ type: 'system', subtype: 'init', model: result.model || model });
      awaiting = 3;
      write({ id: 3, method: 'turn/start', params: { threadId, ...(effort ? { effort } : {}), input: [{ type: 'text', text: prompt, text_elements: [] }] } });
    } else {
      if (!result.turn?.id || (turnId && turnId !== result.turn.id)) return end(null);
      turnId = result.turn.id;
      awaiting = null;
    }
  }
  function notification(method, params) {
    if (!threadId || params?.threadId !== threadId) return;
    const eventTurn = params.turnId || params.turn?.id;
    if (typeof eventTurn !== 'string' || (turnId && eventTurn !== turnId)) return;
    turnId ||= eventTurn;
    const item = params.item;
    if (method === 'turn/completed') return end(params.turn.status === 'completed' ? reply : null);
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
}

module.exports = { CONNECTION, TOOLS, selected, modelOf, supportsEffort, unavailable, attachmentsUnavailable, failed, problem, readKey, start, mcpServer, drive, ask };
