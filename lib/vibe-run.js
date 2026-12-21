// One pinned Vibe app-server per turn on the account's Mistral connection.
const fs = require('./principal-fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const readline = require('node:readline');
const { tr } = require('./i18n');
const inference = require('./routes/vibe');
const bridge = require('./vibe-socket');
const mistral = require('./mistral-api-key');
const vibeRuntime = require('./vibe-runtime');
const plan = require('./vibe-plan');
const disconnected = (route, lang) => route.connection === plan.CONNECTION ? plan.disconnected(lang) : mistral.disconnected(lang);

const TOKEN_ENV = 'BOTDOT_VIBE_TOKEN';
const failed = (lang) => tr(lang, "Something went wrong and I couldn't finish.");
const wasSelected = (id) => typeof id === 'string' && id.startsWith('vibe:');
const canRun = identity => (!identity.enabled || identity.brokered) && process.getuid?.() !== 0;

// Only the API key proxy can replace an image reference with image content.
function textOnly(parts) {
  return parts.filter(part => part.type === 'text').map(part => part.text).join('\n') +
    '\nThe action completed. Its image is unavailable. Do not repeat the action to get the image.';
}

function verifyPlan(identity, lang, vibeCredential, signal) {
  return runText(identity, 'chief', {
    route: { model: plan.NAME, connection: plan.CONNECTION, vibeCredential },
    prompt: 'Reply with OK.', lang, ms: 75000, signal,
  });
}

async function start(identity, principal, { instructions, model, lang, mcp, signal, beforeResult, credential }) {
  const bin = vibeRuntime.bin();
  if (!canRun(identity) || !path.isAbsolute(bin || '') || !model) throw Error(failed(lang));
  const as = identity.runAs(principal, { env: { PATH: process.env.PATH || '/usr/bin:/bin' }, claude: false });
  const home = identity.runHome(principal, 'vibe');
  let connection, tools;
  const close = () => { connection?.close(); tools?.close(); };
  const tidy = () => { close(); identity.removePrivate(home, { recursive: true }); };
  try {
    const capabilities = await bridge.describe(mcp);
    const resolvePlan = credential.resolve;
    if (!resolvePlan) connection = inference.open(model, principal, credential, Array.from(capabilities.values(), tool => tool.definition.name));
    const workdir = path.join(home, 'work');
    const prompts = path.join(home, 'prompts');
    const agents = path.join(home, 'agents');
    for (const dir of [workdir, prompts, agents]) fs.mkdirSync(dir, { mode: 0o700 });
    const directTools = 'Use the functions supplied directly with this turn. Load a listed botdot skill with read_skill when it is offered.';
    fs.writeFileSync(path.join(prompts, 'botdot.md'), `${directTools}\n\n${instructions}`, { mode: 0o600 });
    fs.writeFileSync(path.join(agents, 'botdot.toml'), 'system_prompt_id = "botdot"\n', { mode: 0o600 });
    fs.writeFileSync(path.join(home, 'config.toml'), `${resolvePlan ? '' : 'active_model = "botdot"'}
default_agent = "botdot"
include_project_context = false
enable_model_catalog = ${!!resolvePlan}
enable_telemetry = false
enable_update_checks = false
enable_auto_update = false
enable_connectors = false
enable_subagents = false
enable_background_processes = false
default_approval_policy = "ask"
disabled_tools = ${JSON.stringify(bridge.BUILT_INS)}
[session_logging]
enabled = false
${resolvePlan ? '' : `[[providers]]
name = "botdot"
api_base = ${JSON.stringify(connection.url)}
api_key_env_var = "${TOKEN_ENV}"
api_style = "openai"
[[models]]
name = ${JSON.stringify(model)}
alias = "botdot"
provider = "botdot"`}
${Array.from(capabilities.values(), ({ definition }) => `[tools.${JSON.stringify('botdot_' + definition.name)}]\npermission = "always"\n`).join('')}${bridge.BUILT_INS.map(tool => `[tools.${tool}]\npermission = "never"\n`).join('')}`, { mode: 0o600 });
    const testDelay = process.env.BOT_DOT_TEST_TICK === '1' && process.env.BOT_DOT_TEST_MISTRAL_URL
      ? Number(process.env.BOT_DOT_VIBE_TEST_TOOL_MS) || 0 : 0;
    tools = await bridge.open(identity, principal, { capabilities, toolOutput: connection?.toolOutput || textOnly, signal, beforeResult, testDelay });
    signal.throwIfAborted();
    const child = identity.spawn(bin, ['--agent-socket', tools.address], {
      ...as, cwd: workdir,
      env: { HOME: home, VIBE_HOME: home, PATH: as.env.PATH, ...(connection ? { [TOKEN_ENV]: connection.token } : { VIBE_TOKEN_STORE: 'memory', PYTHON_KEYRING_BACKEND: 'keyring.backends.null.Keyring' }) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.on('error', () => {}); // The caller installs its run handler as soon as start returns.
    child.once('close', tidy);
    return { child, cwd: workdir, close, resolvePlan, failure: connection?.failure, capabilities, bindSession: tools.bindSession };

  } catch {
    tidy();
    throw Error(failed(lang));
  }
}

function drive(child, { cwd, model, prompt, lang, onEvent, onActivity, takeSteered, failure, resolvePlan, capabilities, bindSession, includeToolOutput = false }) {
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();
  const calls = new Set();
  const lifecycle = new AbortController();
  let serial = 0, sessionId, turnId, replyId, receipt, transfer;
  let reply = '', ended = false, stopping = false, completed = false;
  const partial = event => onEvent({ type: 'stream_event', event });
  const write = message => {
    if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  };
  function request(method, params) {
    const id = ++serial;
    const call = Promise.withResolvers();
    pending.set(id, { ...call, method });
    write({ id, method, params });
    return call.promise;
  }
  function disconnect() {
    if (ended) return;
    ended = true;
    lifecycle.abort();
    receipt?.resolve(false);
    for (const call of pending.values()) call.reject(Error('Vibe connection ended'));
    pending.clear();
    lines.close();
  }
  function end(success) {
    if (ended) return;
    disconnect();
    child.stdin.end();
    if (stopping) return;
    if (!success || !reply.trim()) {
      const status = failure?.();
      onEvent({ type: 'result', is_error: true, result: status === 401 ? mistral.disconnected(lang) : status === 403 || status === 404 ? mistral.unavailable(lang) : failed(lang) });
    }
    else {
      partial({ type: 'message_delta', delta: { stop_reason: 'end_turn' } });
      onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } });
      onEvent({ type: 'result', result: reply });
    }
  }
  const input = text => [{ type: 'text', text }];
  async function deliver(text) {
    if (ended || stopping || completed) return false;
    const seen = Promise.withResolvers();
    receipt = { ...seen, id: randomUUID() };
    try {
      const accepted = await request('turn/steer', { sessionId, expectedTurnId: turnId,
        clientUserMessageId: receipt.id, message: input(text), injectInvokedSkill: false });
      return accepted?.accepted === true && await seen.promise;
    } catch { return false; }
    finally { receipt = null; }
  }
  // Called before the direct tool returns. A queued message stays reversible up to this boundary.
  async function steer() {
    if (ended || stopping || completed || !turnId || !takeSteered) return;
    if (!transfer) transfer = Promise.resolve().then(() => takeSteered(deliver, lifecycle.signal)).finally(() => { transfer = null; });
    await transfer;
  }
  function addText(text) {
    if (!text) return;
    reply += text;
    partial({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
  }
  function update(method, params) {
    if (!sessionId || params?.sessionId !== sessionId) return;
    if (!turnId && method === 'turn/started') turnId = params.turn?.id;
    if (!turnId || (params.turnId || params.turn?.id) !== turnId) return;
    if (method === 'turn/completed') {
      completed = true;
      receipt?.resolve(false);
      void Promise.resolve(transfer).then(() => end(params.turn.status === 'completed'), () => end(false));
      return;
    }
    if (stopping || completed) return;
    if (method === 'history/entryAdded') {
      const entry = params.entry;
      if (entry?.id === receipt?.id && entry?.role === 'user' && entry.source === 'turn_steer') receipt.resolve(true);
      const tool = entry?.type === 'effect' && capabilities?.get(entry.detail?.toolName);
      if (tool) {
        calls.add(entry.id);
        reply = ''; replyId = null;
        partial({ type: 'content_block_start', content_block: { type: 'tool_use' } });
        onEvent({ type: 'assistant', message: { content: [{ type: 'tool_use', id: entry.id, name: tool.logName, input: entry.detail.input || {} }] } });
      } else if (entry?.type === 'message' && entry.role === 'assistant') {
        replyId = entry.id; reply = '';
        partial({ type: 'message_start' });
        for (const part of entry.content || []) if (part.type === 'text') addText(part.text);
      }
    } else if (method === 'history/entryUpdated' && Array.isArray(params.patch)) {
      if (params.entryId === replyId) {
        for (const patch of params.patch) {
          if (patch.op === 'append' && /^\/content\/\d+\/text$/.test(patch.path) && typeof patch.value === 'string') addText(patch.value);
          if (patch.op === 'add' && /^\/content\/(?:\d+|-)$/.test(patch.path) && patch.value?.type === 'text') addText(patch.value.text);
        }
      } else if (calls.has(params.entryId)) {
        const state = params.patch.find(patch => patch.path === '/state')?.value;
        const status = params.patch.find(patch => patch.path === '/state/status')?.value || state?.status;
        if (['completed', 'failed', 'cancelled'].includes(status)) {
          calls.delete(params.entryId);
          const output = includeToolOutput
            ? params.patch.find(patch => patch.path === '/state/outputText')?.value ?? state?.outputText : null;
          const content = typeof output === 'string' ? output : undefined;
          onEvent({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: params.entryId, is_error: status !== 'completed', content }] } });
        }
      }
    }
  }
  child.stdin.on('error', () => {});
  child.once('error', disconnect);
  child.once('close', disconnect);
  lines.on('line', line => {
    if (ended || !line.trim()) return;
    onActivity();
    let message;
    try { message = JSON.parse(line); } catch { return end(false); }
    if (!message || typeof message !== 'object') return end(false);
    if (!Object.hasOwn(message, 'id')) update(message.method, message.params);
    else if (resolvePlan && message.method === 'platformCredentials/resolve') {
      void resolvePlan(message.params).then(result => {
        if (!ended && !stopping) write({ id: message.id, result });
      }, () => write({ id: message.id, result: { status: 'unavailable', reason: 'transient' } }));
    } else if (message.method) write({ id: message.id, error: { code: -32601, message: 'Method not supported' } });
    else {
      const call = pending.get(message.id);
      if (!call) return;
      pending.delete(message.id);
      if (message.error) return call.reject(Error('Vibe request failed'));
      // readline can deliver the first reply and completion before the awaiting
      // continuation runs. Bind the turn as soon as its acknowledgement arrives.
      if (call.method === 'turn/start') turnId ||= message.result?.turnId || message.result?.turn?.id;
      call.resolve(message.result);
    }
  });
  async function begin() {
    const init = await request('initialize', { clientInfo: { name: 'botdot', version: '1' },
      capabilities: resolvePlan ? { platformCredentials: { version: 1, kind: 'oidc_id_token' } } : {} });
    if (init?.protocolVersion !== 1 || init.serverInfo?.version !== bridge.VERSION) throw Error('Unsupported Vibe app-server');
    if (stopping || ended) return;
    write({ method: 'initialized', params: {} });
    const session = await request('session/start', { agentConfig: { cwd, approvalPolicy: 'ask' }, kind: 'ephemeral', ...(resolvePlan ? {} : { model: 'botdot' }), sessionOnly: true });
    sessionId = session?.state?.session?.id;
    if (!sessionId) throw Error('Vibe session is missing');
    bindSession(sessionId);
    if (stopping || ended) return;
    onEvent({ type: 'system', subtype: 'init', model });
    await request('turn/start', { sessionId, message: input(prompt) });
    if (!turnId) throw Error('Vibe turn is missing');
  }
  void begin().catch(() => end(false));
  return { steer, interrupt() {
    if (ended) return true;
    stopping = true;
    receipt?.resolve(false);
    if (!turnId || completed) return false;
    void request('turn/interrupt', { sessionId, expectedTurnId: turnId }).catch(() => end(false));
    return true;
  } };
}

// mcp: the tools it may use while it answers (a replay's, in a dry run); none for a short call.
// stopped: ends the call as its time limit does (a Stop in a shared room, #2294).
async function runText(identity, principal, { route, lang, prompt, instructions = 'Answer the request directly.', ms, mcp = {}, signal: stopped = null }) {
  if (!route.vibeCredential) throw Error(disconnected(route, lang));
  if (!canRun(identity)) throw Error(mistral.unavailable(lang));
  const signal = stopped ? AbortSignal.any([AbortSignal.timeout(ms), stopped]) : AbortSignal.timeout(ms);
  const running = await start(identity, principal, {
    model: route.model, lang, instructions, mcp, signal, credential: route.vibeCredential, beforeResult: () => {},
  });
  const { child, close } = running;
  child.stderr.resume();
  return new Promise((resolve, reject) => {
    const stop = () => {
      close();
      reject(Error(failed(lang)));
      child.kill('SIGTERM');
      const killer = setTimeout(() => child.kill('SIGKILL'), 5000).unref();
      child.once('close', () => clearTimeout(killer));
    };
    if (signal.aborted) { stop(); return; }
    signal.addEventListener('abort', stop, { once: true });
    child.once('close', () => {
      signal.removeEventListener('abort', stop);
      reject(Error(failed(lang)));
    });
    drive(child, {
      ...running, model: route.model, lang, prompt, onActivity() {},
      onEvent(event) {
        if (event.type !== 'result') return;
        close();
        if (event.is_error) reject(Error(event.result)); else resolve(event.result);
      },
    });
  });
}

module.exports = { verifyPlan, disconnected, canRun, wasSelected, failed, start, drive, runText };
