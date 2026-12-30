// One pinned Antigravity CLI (`agy acp`) per turn of the operator pilot (ADR 352): Agent Client Protocol as newline-delimited
// JSON-RPC over the process's stdin and stdout. botdot keeps the chat, the instructions and the tools; `agy` runs the model's turn.
// The tools are the run's own, as every engine has them (ADR 355): botdot's MCP route answers them, each server named as it is for Claude.
const fs = require('./principal-fs');
const nativeFs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { tr } = require('./i18n');
const runtime = require('./agy-runtime');
const failure = require('./agy-failure');
const tools = require('./agy-tools');

const CONNECTION = 'agy';
const AGENT = 'botdot'; // the agent file of the run: it names no tool, so agy's own shell, file, schedule, subagent, web and messaging tools are not offered
// How long agy waits for one tool call of ours (mcp_config.json `timeoutSeconds`, default 180): the owner's answer on a card in
// Needs you may take ten minutes (ADR 010), and Codex and Claude Code give a tool 15.
const TOOL_SECONDS = 15 * 60;
const failed = (lang) => tr(lang, "Something went wrong and I couldn't finish.");
// How agy writes a failure of its own (the model refused, the quota, the connection) into the reply: a whole chunk of one line, between line breaks.
const AGY_ERROR = /^\n⚠ [^\n]*\n$/;
const wasSelected = (id) => typeof id === 'string' && id.startsWith('agy:');
const modelId = (name = runtime.model()) => `agy:${name || 'unconfigured'}`;
const canRun = (identity) => (!identity.enabled || identity.brokered) && process.getuid?.() !== 0;
// A text message of the owner's own in a bot's chat (not a Board tile's request): the only turn that goes through agy.
const ownerText = ({ ownerChat, othersWords, prompt, attachments, sideQuestion, card, room }) =>
  ownerChat === true && typeof prompt === 'string' && !!prompt.trim() && !prompt.trimStart().startsWith('/')
  && !attachments?.length && !sideQuestion && !card && !room && !othersWords;
// The one bot the operator named, in its own chat with the owner: nothing else goes through the pilot.
const forChat = (id, identity, input) => canRun(identity) && runtime.available() && id === runtime.bot() && ownerText(input);
// A bot on a model of the account's Google connection, in any work of a bot that has its tools and is not a short background call (ADR 358): a job, a
// watch, a group's turn, a room mention, the Chief's task. Never a side question or a memory run, which are single calls with no tools of their own.
const canWork = (identity, { sideQuestion = false, memoryOnly = false } = {}) => canRun(identity) && runtime.accountAvailable() && !sideQuestion && !memoryOnly;

// The tests answer for the model themselves, as a loopback server (AGY_LLM_GATEWAY_URL); never a setting of an install.
const testGateway = () => {
  const url = process.env.BOT_DOT_AGY_TEST_GATEWAY;
  if (process.env.BOT_DOT_TEST_TICK !== '1' || !url) return null;
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(url)) throw Error('Invalid Antigravity test gateway address');
  return url;
};
// How long a botdot tool call waits before it answers, to test a call longer than agy's default 3 minutes without waiting for one.
const testToolDelay = () => (testGateway() ? Number(process.env.BOT_DOT_AGY_TEST_TOOL_MS) || 0 : 0);
// The limit the tests give agy's wait for a tool call, to see the setting is the one that decides, without a wait of minutes.
const toolSeconds = () => (testGateway() && Number(process.env.BOT_DOT_AGY_TEST_TOOL_SECONDS)) || TOOL_SECONDS;

// What an operator's hand sign-in left (see agy-runtime signInDir), copied into the run's own private folder: the run changes
// its copy and the next starts from the operator's. Only the credential files `agy --login` writes, by name and place, in the
// folder's layout (`--gemini-dir`, then the app-data folder `antigravity-cli` inside it): the token, the installation id and the
// sign-in method it was made with. Nothing else of that folder is read, so an instruction file, a rule, a skill or a setting that
// hand use of `agy` left there (GEMINI.md, AGENTS.md, rules/, skills/, config/, .agents/, at any depth) never reaches a run.
const TOKEN = ['antigravity-cli', 'antigravity-oauth-token'];
const SIGN_IN_FILES = [
  TOKEN,
  ['antigravity-cli', 'installation_id'],
  ['antigravity-cli', 'cache', 'acp-auth-state.json'],
  ['cache', 'acp-auth-state.json'],
];
// The token as the run's folder holds it, or null: a file that is not one, empty or larger than a token is not kept.
function readToken(file) {
  try {
    const data = fs.readFileSync(file);
    return data.length > 1 && data.length <= 64 * 1024 ? data : null;
  } catch { return null; }
}
function copySignIn(from, to) {
  if (!nativeFs.statSync(from).isDirectory()) throw Error('The Antigravity sign-in folder is not a folder');
  for (const parts of SIGN_IN_FILES) {
    const source = path.join(from, ...parts);
    let stat;
    try { stat = nativeFs.lstatSync(source); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') continue; throw e; }
    if (!stat.isFile()) continue; // a link or a folder under a credential's name is not one
    const data = nativeFs.readFileSync(source);
    for (let i = 1; i < parts.length; i++) {
      try { fs.mkdirSync(path.join(to, ...parts.slice(0, i)), { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
    fs.writeFileSync(path.join(to, ...parts), data, { mode: 0o600 });
  }
}

const AGENT_FILE = `---\nname: ${AGENT}\ndescription: A bot of botdot\ntools: []\nmainAgent: true\nsubagent: false\n---\n\n# System Prompt\nYou are a bot of botdot, the owner's team of AI helpers. Your instructions follow.\n`;

// The tools of a run as `agy` is to be told of them (lib/agy-tools.js): { server: [definition] } from the servers `mcp` names, shaped for Gemini.
async function describe(mcp) {
  const servers = {};
  for (const [name, config] of Object.entries(mcp || {})) {
    const enabled = new Set(config.enabled_tools || []);
    servers[name] = tools.shape(await config.list()).filter((tool) => enabled.has(tool.name));
  }
  return tools.plan(servers);
}

// The run's private folder, in the order agy reads it: HOME is the folder itself, `gemini` is --gemini-dir (settings, the
// agent file, the MCP file, its conversations: all removed with the run), `work` is the empty working directory.
// `mcp` is { server: { url, http_headers, enabled_tools, list } } as lib/mcp-sessions.js serves them for an engine that connects over HTTP.
async function start(identity, principal, { instructions, mcp, model, lang, signIn = null }) {
  const bin = runtime.bin();
  if (!canRun(identity) || !path.isAbsolute(bin || '') || !model || !mcp) throw Error(failed(lang));
  const as = identity.runAs(principal, { env: { PATH: process.env.PATH || '/usr/bin:/bin' }, claude: false });
  const user = identity.agyUser(principal); // `agy`'s own user for this bot or the Chief, whose commands can't open the run's folder (ADR 380)
  const home = identity.runHome(principal, 'agy');
  const tidy = () => identity.removePrivate(home, { recursive: true });
  try {
    const plan = await describe(mcp);
    for (const { tool, problems } of plan.refused) console.error(`[agy] ${tool} is not offered: Gemini refuses its schema (${problems.map((p) => `${p.path}: ${p.problem}`).join('; ')})`);
    const gemini = path.join(home, 'gemini');
    const work = path.join(home, 'work');
    for (const dir of [gemini, work, path.join(gemini, 'config'), path.join(gemini, 'config', 'agents')]) fs.mkdirSync(dir, { mode: 0o700 });
    // The account's own sign-in (ADR 356), or the operator's by hand (the pilot): each run works on a copy of the credential files.
    const source = signIn?.dir || runtime.signInDir();
    if (source) copySignIn(source, gemini);
    const tokenFile = path.join(gemini, ...TOKEN);
    const tokenAtStart = signIn?.keep ? readToken(tokenFile) : null;
    // A main agent that is offered no tool of agy's own (and none it could be told of): verified against agy 1.5.29, whose
    // `disabledTools` and permission rules in settings.json do not remove or stop them.
    fs.writeFileSync(path.join(gemini, 'config', 'agents', `${AGENT}.md`), AGENT_FILE, { mode: 0o600 });
    // The tools come from botdot's own MCP route, with the run's token as a header: here, not over ACP, because only this
    // file can set the time a call may take. The tools botdot chose to have declared are eager, the others lazy (lib/agy-tools.js).
    const servers = {};
    for (const [name, config] of Object.entries(mcp)) {
      const offered = Object.fromEntries([...plan.offered].filter(([key]) => key.startsWith(`${name}/`)).map(([key]) => [key.slice(name.length + 1), { eager: plan.eager.has(key) }]));
      if (Object.keys(offered).length) servers[name] = { serverUrl: config.url, headers: config.http_headers, timeoutSeconds: toolSeconds(), tools: offered };
    }
    fs.writeFileSync(path.join(gemini, 'config', 'mcp_config.json'), JSON.stringify({ mcpServers: servers }), { mode: 0o600 });
    const gateway = testGateway();
    const child = identity.spawn(bin, ['acp', `--gemini-dir=${gemini}`, '--app-data-dir=antigravity-cli', '--disable-telemetry', `--agent=${AGENT}`], {
      ...as, ...(user ? { botdotPrincipal: user } : {}), cwd: work,
      env: { HOME: home, BOTDOT_AGY_HOME: home, PATH: as.env.PATH, AGY_CLI_DISABLE_AUTO_UPDATE: 'true', AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', ...runtime.serviceKey(),
        ...(gateway ? { AGY_LLM_GATEWAY_URL: gateway, AGY_LLM_GATEWAY_API_KEY: 'test' } : {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.on('error', () => {}); // The caller installs its run handler as soon as start returns.
    // A run that ended by itself may have renewed the token: the account keeps the newer one, so that the next run does not start from
    // the old (the connection checks it still is the sign-in the run started with). A run that was cut off may have left half of it.
    child.once('close', (code) => {
      try {
        const now = code === 0 && tokenAtStart ? readToken(tokenFile) : null;
        if (now && !now.equals(tokenAtStart)) signIn.keep(now);
      } catch (e) { console.error(`[agy] could not keep the renewed sign-in: ${e.message}`); }
      tidy();
    });
    // Every server of the file has answered agy its tools/list (lib/routes/mcp.js): drive() starts the turn only after that.
    const ready = Promise.all(Object.keys(servers).map((name) => mcp[name].listed).filter(Boolean));
    return { child, cwd: work, close: () => {}, offered: new Set(plan.offered.keys()), ready, instructions: [instructions, plan.doc].filter(Boolean).join('\n\n') };
  } catch (e) {
    console.error(`[agy] the run could not start: ${e.message}`);
    tidy();
    throw Error(failed(lang));
  }
}

// Which of the run's tools a call of agy's is, as { server, tool }: one it declared itself (`mcp_<server>_<tool>`) or one the model
// asks for through `call_mcp_tool` (ServerName, ToolName, Arguments). `offered` is the run's own tools, 'server/tool'. Anything else is none.
function toolOf(call, offered) {
  if (call?.name === 'call_mcp_tool') {
    const { ServerName: server, ToolName: tool } = call.rawInput || {};
    return typeof server === 'string' && typeof tool === 'string' && offered.has(`${server}/${tool}`) ? { server, tool, input: call.rawInput.Arguments } : null;
  }
  if (typeof call?.name !== 'string' || !call.name.startsWith('mcp_')) return null;
  for (const key of offered) {
    const [server, ...rest] = key.split('/');
    const tool = rest.join('/');
    if (call.name === `mcp_${server}_${tool}`) {
      const { toolSummary, ...input } = call.rawInput || {};
      return { server, tool, input };
    }
  }
  return null;
}
// A request for permission is answered yes only for a call of the tools of this run. Anything else agy asks is refused: what the
// owner may be asked and what a tool may do is decided in botdot's own tool handlers and its Needs you cards, never in this prompt.
const allowed = (request, offered) => !!toolOf(request?.toolCall, offered);

// agy answers session/new before it has taken in the tools its MCP servers listed, and a prompt sent at once can reach the model without
// them, for good: measured on agy 1.5.29 with the Chief's 84 tools, about one turn in twenty went without botdot's (none in 30 with a wait).
// So the turn starts once each server has answered agy its list (`ready`, lib/agy-run.js start), and SETTLE_MS after that.
const SETTLE_MS = 400;
const READY_MS = 20_000; // a server agy never lists in this time is not waited for: the turn starts without it, as it would have

function drive(child, { cwd, model, instructions, prompt, offered, lang, onEvent, onActivity, onFailure, includeToolOutput = false, ready = null }) {
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();
  const calls = new Map(); // tool call id -> its name in the run's events, while it runs
  let serial = 0, sessionId, reply = '', ended = false, stopping = false, started = false, broken = false, brokenText = '';
  const partial = (event) => onEvent({ type: 'stream_event', event });
  const write = (message) => {
    if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  };
  function request(method, params) {
    const id = ++serial;
    const call = Promise.withResolvers();
    pending.set(id, call);
    write({ id, method, params });
    return call.promise;
  }
  const halted = Promise.withResolvers(); // the turn ended before its prompt: nothing more is waited for
  function disconnect() {
    if (ended) return;
    ended = true;
    halted.resolve(false);
    for (const call of pending.values()) call.reject(Error('agy connection ended'));
    pending.clear();
    lines.close();
  }
  function end(success, cause) {
    if (ended) return;
    disconnect();
    child.stdin.end();
    // A server that has answered its turn is asked to go; one that stays is ended, and its folder with it.
    setTimeout(() => child.kill('SIGTERM'), 3000).unref();
    if (stopping) return;
    if (!success || !reply.trim()) {
      // Google's side of the failure, said plainly (lib/agy-failure.js); one that is none of the known ones is the usual sentence.
      const why = cause?.failure || failure.classify(cause?.agy) || failure.classify(brokenText);
      if (why) { try { onFailure?.(why); } catch (e) { console.error(`[agy] ${e.message}`); } }
      onEvent({ type: 'result', is_error: true, result: why ? failure.message(lang, why, { model }) : failed(lang) });
    }
    else {
      partial({ type: 'message_delta', delta: { stop_reason: 'end_turn' } });
      onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } });
      onEvent({ type: 'result', result: reply });
    }
  }
  function addText(text) {
    if (!text) return;
    reply += text;
    partial({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
  }
  function update(params) {
    if (stopping || !sessionId || params?.sessionId !== sessionId) return;
    const u = params.update;
    if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
      // A failed model request is not an error of the protocol: agy ends the turn with the failure as its own line of text.
      if (AGY_ERROR.test(u.content.text)) { broken = true; brokenText ||= u.content.text.trim().replace(/^⚠\s*/u, ''); return; }
      if (!reply) partial({ type: 'message_start' });
      addText(u.content.text);
    } else if (u?.sessionUpdate === 'tool_call') {
      const tool = toolOf(u, offered);
      if (!tool || calls.has(u.toolCallId)) return;
      calls.set(u.toolCallId, tool);
      reply = '';
      partial({ type: 'content_block_start', content_block: { type: 'tool_use' } });
      onEvent({ type: 'assistant', message: { content: [{ type: 'tool_use', id: u.toolCallId, name: `mcp__${tool.server}__${tool.tool}`, input: tool.input && typeof tool.input === 'object' ? tool.input : {} }] } });
    } else if (u?.sessionUpdate === 'tool_call_update' && calls.has(u.toolCallId) && ['completed', 'failed', 'cancelled'].includes(u.status)) {
      calls.delete(u.toolCallId);
      // The Chief reads what a call answered (the run it started, the bot it made) for the links under its reply, as on Vibe.
      const output = includeToolOutput ? u.rawOutput ?? (u.content || []).map((c) => c?.content?.text || '').join('') : null;
      onEvent({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: u.toolCallId, is_error: u.status !== 'completed', content: typeof output === 'string' ? output : undefined }] } });
    }
  }
  child.stdin.on('error', () => {});
  child.once('error', disconnect);
  child.once('close', disconnect);
  lines.on('line', (line) => {
    if (ended || !line.trim()) return;
    onActivity();
    let message;
    try { message = JSON.parse(line); } catch { return end(false); }
    if (!message || typeof message !== 'object') return end(false);
    if (message.method && Object.hasOwn(message, 'id')) {
      if (message.method === 'session/request_permission') {
        const yes = !stopping && allowed(message.params, offered);
        const option = (message.params?.options || []).find((o) => o.kind === (yes ? 'allow_once' : 'reject_once'));
        write({ id: message.id, result: { outcome: stopping || !option ? { outcome: 'cancelled' } : { outcome: 'selected', optionId: option.optionId } } });
      } else write({ id: message.id, error: { code: -32601, message: 'Method not supported' } });
    } else if (message.method) {
      if (message.method === 'session/update') update(message.params);
    } else {
      const call = pending.get(message.id);
      if (!call) return;
      pending.delete(message.id);
      // What agy says of an error of its protocol is kept for the reader of the failure ("Authentication required" when signed out).
      if (message.error) call.reject(Object.assign(Error('agy request failed'), { agy: String(message.error.message || '') })); else call.resolve(message.result);
    }
  });
  async function begin() {
    const init = await request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'botdot', version: '1' } });
    if (init?.protocolVersion !== 1) throw Error('Unsupported agy protocol');
    if (stopping || ended) return;
    const session = await request('session/new', { cwd, mcpServers: [], _meta: { antigravity: { systemPrompt: { append: instructions } } } });
    sessionId = session?.sessionId;
    if (!sessionId) throw Error('agy session is missing');
    // The model is one the account offers: a model it does not list is a failed run, never another one.
    const choice = (session.configOptions || []).find((option) => option.id === 'model');
    if (!choice?.options?.some((option) => option.value === model)) throw Object.assign(Error('agy does not offer this model'), { failure: { kind: 'model', model } });
    if (choice.currentValue !== model) await request('session/set_config_option', { sessionId, configId: 'model', value: model });
    if (stopping || ended) return;
    if (ready) {
      let timer;
      const late = new Promise((resolve) => { timer = setTimeout(resolve, READY_MS); timer.unref?.(); });
      const outcome = await Promise.race([ready.then(() => 'listed', () => 'listed'), late.then(() => 'late'), halted.promise.then(() => 'ended')]);
      clearTimeout(timer);
      if (outcome === 'late') console.error('[agy] a tool server was not listed in time: the turn starts without waiting for it');
      if (!stopping && !ended) await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    }
    if (stopping || ended) return;
    onEvent({ type: 'system', subtype: 'init', model });
    started = true;
    const done = await request('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] });
    end(done?.stopReason === 'end_turn' && !broken);
  }
  void begin().catch((e) => end(false, e));
  return { interrupt() {
    if (ended) return true;
    stopping = true;
    if (started && sessionId) write({ method: 'session/cancel', params: { sessionId } });
    else end(false);
    return true;
  } };
}

module.exports = { CONNECTION, TOOL_SECONDS, SETTLE_MS, wasSelected, modelId, failed, forChat, canWork, canRun, testGateway, testToolDelay, copySignIn, TOKEN, AGENT, AGENT_FILE, readToken, toolOf, allowed, describe, start, drive };
