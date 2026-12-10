// One ACP v1 process per ordinary chat turn in the development pilot.
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { tr } = require('./i18n');
const inference = require('./routes/vibe');

const TOOL = 'mcp_self.list_jobs';
const TOKEN_ENV = 'BOTDOT_VIBE_TOKEN';
const failed = (lang) => tr(lang, "Something went wrong and I couldn't finish.");
const model = () => /^[\w.-]{1,100}$/.test(process.env.BOT_DOT_VIBE_MODEL || '') ? process.env.BOT_DOT_VIBE_MODEL : null;
const wasSelected = (id) => typeof id === 'string' && id.startsWith('vibe:');
const forChat = (id, identity, { ownerChat, prompt, attachments, sideQuestion, card, room }) =>
  !identity.enabled && process.getuid?.() !== 0 && id === process.env.BOT_DOT_VIBE_PILOT_BOT && ownerChat === true
  && typeof prompt === 'string' && !!prompt.trim() && !prompt.trimStart().startsWith('/')
  && !attachments?.length && !sideQuestion && !card && !room;
const modelId = (name = model()) => `vibe:${name || 'unconfigured'}`;

function start(identity, principal, { instructions, model, lang }) {
  const bin = process.env.BOT_DOT_VIBE_ACP_BIN;
  if (!path.isAbsolute(bin || '') || !model) throw Error(failed(lang));
  const home = identity.runHome(principal, 'vibe');
  let connection;
  const tidy = () => { connection?.close(); identity.removePrivate(home, { recursive: true }); };
  try {
    connection = inference.open(model);
    const cwd = path.join(home, 'work');
    const prompts = path.join(home, 'prompts');
    const agents = path.join(home, 'agents');
    for (const dir of [cwd, prompts, agents]) fs.mkdirSync(dir, { mode: 0o700 });
    fs.writeFileSync(path.join(prompts, 'botdot.md'), instructions, { mode: 0o600 });
    fs.writeFileSync(path.join(agents, 'botdot.toml'), 'system_prompt_id = "botdot"\n', { mode: 0o600 });
    fs.writeFileSync(path.join(home, 'config.toml'), `active_model = "botdot"
default_agent = "botdot"
include_project_context = false
enable_model_catalog = false
enable_telemetry = false
enable_update_checks = false
enable_auto_update = false
enable_connectors = false
enable_subagents = false
enable_background_processes = false
default_approval_policy = "ask"
disabled_tools = ["todo", "cron", "get_goal", "create_goal", "update_goal", "bash", "read_file", "write_file", "edit", "search_replace", "grep", "skill"]
[session_logging]
enabled = false
[[providers]]
name = "botdot"
api_base = ${JSON.stringify(connection.url)}
api_key_env_var = "${TOKEN_ENV}"
api_style = "openai"
[[models]]
name = ${JSON.stringify(model)}
alias = "botdot"
provider = "botdot"
[tools.self_list_jobs]
permission = "always"
${['bash', 'read_file', 'write_file', 'edit', 'search_replace', 'grep', 'skill'].map(tool => `[tools.${tool}]\npermission = "never"\n`).join('')}`, { mode: 0o600 });
    const child = identity.spawn(bin, [], {
      cwd, env: { HOME: home, VIBE_HOME: home, PATH: process.env.PATH || '/usr/bin:/bin', [TOKEN_ENV]: connection.token },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.once('close', tidy);
    return { child, cwd, close: connection.close };
  } catch {
    tidy();
    throw Error(failed(lang));
  }
}

function drive(child, { cwd, model, prompt, lang, mcp, onEvent, onActivity }) {
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  const calls = new Set();
  let sessionId, ended = false, stopping = false, reply = '';
  let awaiting = 1;
  const write = (value) => { if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n'); };
  const partial = (event) => onEvent({ type: 'stream_event', event });
  const end = (ok) => {
    if (ended) return;
    ended = true;
    lines.close();
    child.stdin.end();
    if (stopping) return;
    if (!ok || !reply.trim()) onEvent({ type: 'result', is_error: true, result: failed(lang) });
    else {
      partial({ type: 'message_delta', delta: { stop_reason: 'end_turn' } });
      onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } });
      onEvent({ type: 'result', result: reply });
    }
  };
  function update(params) {
    if (stopping || !sessionId || params?.sessionId !== sessionId) return;
    const u = params.update;
    if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text' && typeof u.content.text === 'string') {
      if (!reply) partial({ type: 'message_start' });
      reply += u.content.text;
      partial({ type: 'content_block_delta', delta: { type: 'text_delta', text: u.content.text } });
    } else if (u?.sessionUpdate === 'tool_call' && u._meta?.tool_name === TOOL && typeof u.toolCallId === 'string') {
      calls.add(u.toolCallId);
      reply = '';
      partial({ type: 'content_block_start', content_block: { type: 'tool_use' } });
      onEvent({ type: 'assistant', message: { content: [{ type: 'tool_use', id: u.toolCallId, name: 'mcp__self__list_jobs', input: {} }] } });
    } else if (u?.sessionUpdate === 'tool_call_update' && ['completed', 'failed'].includes(u.status) && calls.delete(u.toolCallId)) {
      onEvent({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: u.toolCallId, is_error: u.status === 'failed' }] } });
    }
  }
  function response({ id, result, error }) {
    if (id !== awaiting) return;
    if (stopping) return end(false);
    if (error || !result) return end(false);
    if (id === 1) {
      if (result.protocolVersion !== 1 || result.agentCapabilities?.mcpCapabilities?.http !== true) return end(false);
      awaiting = 2;
      write({ id: 2, method: 'session/new', params: { cwd, mcpServers: [{ type: 'http', name: 'self', url: mcp.url,
        headers: Object.entries(mcp.headers).map(([name, value]) => ({ name, value })) }] } });
    } else if (id === 2) {
      if (typeof result.sessionId !== 'string' || !result.sessionId) return end(false);
      sessionId = result.sessionId;
      onEvent({ type: 'system', subtype: 'init', model });
      awaiting = 3;
      write({ id: 3, method: 'session/prompt', params: { sessionId, prompt: [{ type: 'text', text: prompt }] } });
    } else end(result.stopReason === 'end_turn');
  }
  child.stdin.on('error', () => {});
  child.once('close', () => { ended = true; lines.close(); });
  lines.on('line', (line) => {
    if (ended || !line.trim()) return;
    onActivity();
    let message;
    try { message = JSON.parse(line); } catch { return end(false); }
    if (!message || typeof message !== 'object') return end(false);
    if (!message.method) response(message);
    else if (!Object.hasOwn(message, 'id')) { if (message.method === 'session/update') update(message.params); }
    else if (message.method === 'session/request_permission') write({ id: message.id, result: { outcome: { outcome: 'cancelled' } } });
    else write({ id: message.id, error: { code: -32601, message: 'Method not supported' } });
  });
  write({ id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'botdot', version: '1' } } });
  return { interrupt() {
    if (ended) return true;
    if (!sessionId) { stopping = true; end(false); return false; }
    stopping = true;
    write({ method: 'session/cancel', params: { sessionId } });
    return true;
  } };
}

module.exports = { forChat, wasSelected, model, modelId, failed, start, drive };
