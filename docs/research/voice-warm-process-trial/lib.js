'use strict';
// What trial.js and checks.js share: the options, the stand-in for a bot's run (arguments, environment, MCP file,
// hooks), a Claude Code process whose stdout is read line by line with a timestamp, and the figures. Plain Node,
// no dependencies. Read README.md first.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const HERE = __dirname;
const REPO = path.resolve(HERE, '..', '..', '..');
const HELPER_MODEL = 'claude-haiku-5-5'; // lib/helper-model.js
const now = () => performance.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- options: --name value, --name=value or TRIAL_NAME ----------

function options(argv, defaults) {
  const given = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z0-9-]+)(?:=(.*))?$/.exec(argv[i]);
    if (!m) continue;
    given[m[1]] = m[2] !== undefined ? m[2] : (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : 'true');
  }
  const out = {};
  for (const [k, d] of Object.entries(defaults)) {
    const env = process.env[`TRIAL_${k.toUpperCase().replace(/-/g, '_')}`];
    const v = given[k] ?? env ?? d;
    out[k] = typeof d === 'number' ? Number(v) : typeof d === 'boolean' ? v === true || v === 'true' || v === '1' : v;
  }
  return out;
}

// ---------- what a bot's run is given ----------

// Claude Code's own memory and its non-essential traffic are off for a bot's process, and its plan tool is TodoWrite
// (lib/identity.js OWN_MEMORY_OFF, PLAN_TOOL_ON); a tool call may take up to 15 minutes (lib/bots.js launch).
const BOT_ENV = {
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  CLAUDE_CODE_ENABLE_TODO_TOOLS: '1', CLAUDE_CODE_ENABLE_TASKS: 'false', MCP_TOOL_TIMEOUT: String(15 * 60_000),
};
// The tools a bot of the Chief's making is allowed (lib/bots.js buildArgs, as captured from a real run by
// capture-bot-run.js); mcp__trial is the trial's own tool.
const ALLOWED = ['WebSearch', 'WebFetch', 'Edit', 'Write', 'Bash', 'Agent', 'Task', 'Skill', 'mcp__vault', 'mcp__self', 'mcp__trial'];
const DENIED = ['ListAgents', 'SendMessage', 'FetchInboxMessage']; // lib/bots.js CLAUDE_PEER_TOOLS

// The throwaway folder of one trial run: the bot's working directory, its private files, its hook server's address.
function workspace(base) {
  const dir = fs.mkdtempSync(path.join(base || os.tmpdir(), 'warm-trial-'));
  const cwd = path.join(dir, 'workspace');
  fs.mkdirSync(cwd, { recursive: true });
  return { dir, cwd };
}

// The MCP file: the trial's own server (it answers a call), and the two of botdot's own that need nothing running to
// list their tools (lib/self-mcp.js, lib/vault-mcp.js) when this checkout has them, so listing costs are in the
// numbers. --mcp-config <file> replaces all of it (on a botdot machine: the file of a real run).
function mcpConfig({ dir, mcpFile, repo = REPO, toolDelayMs = 0 }) {
  if (mcpFile) return { file: mcpFile, servers: JSON.parse(fs.readFileSync(mcpFile, 'utf8')).mcpServers ? Object.keys(JSON.parse(fs.readFileSync(mcpFile, 'utf8')).mcpServers) : [] };
  const servers = { trial: { command: process.execPath, args: [path.join(HERE, 'trial-mcp.js')], env: { TRIAL_MCP_DELAY_MS: String(toolDelayMs) } } };
  const own = { vault: { file: 'vault-mcp.js', env: { VAULT_URL: 'http://127.0.0.1:9/api/vault', VAULT_TOKEN: 'trial' } },
    self: { file: 'self-mcp.js', env: { SELF_URL: 'http://127.0.0.1:9/api/self/session', RUN_TOKEN: 'trial', SELF_MEMORY: '1', SELF_CAN_EDIT: '1', SELF_SKILLS: '1', SELF_CHIEF: '1', SELF_NOTIFY: '0', SELF_FILES: '1', SELF_APPS: '1', SELF_SUGGEST: '1', SELF_BESIDE: '1', SELF_HANDS: '1' } } };
  for (const [name, s] of Object.entries(own)) {
    const f = path.join(repo, 'lib', s.file);
    if (fs.existsSync(f)) servers[name] = { command: process.execPath, args: [f], env: s.env };
  }
  const file = path.join(dir, `mcp-${toolDelayMs}.json`);
  fs.writeFileSync(file, JSON.stringify({ mcpServers: servers }), { mode: 0o600 });
  return { file, servers: Object.keys(servers) };
}

// The hooks a bot's run is given for steering (lib/bots.js steerSettings, withStopHook): http hooks to botdot's own
// address. Here they go to the trial's hook server, which answers at once with {} unless a check tells it otherwise.
function settingsFile(dir, port) {
  const hook = (p) => [{ matcher: '*', hooks: [{ type: 'http', url: `http://127.0.0.1:${port}${p}`, headers: { 'X-Bot-Dot': '1', 'X-Run-Token': 'trial' }, timeout: 10 }] }];
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ hooks: { PostToolUse: hook('/steer'), PostToolUseFailure: hook('/steer'), Stop: [{ hooks: hook('/steer-stop')[0].hooks }] } }), { mode: 0o600 });
  return file;
}

// A hook server: records every post (the time, the event, the tool) and answers what handler(hit) says, {} by default.
function hookServer() {
  const hits = [];
  const state = { handler: () => ({}) };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not JSON */ }
      const hit = { at: now(), path: req.url, event: body.hook_event_name, tool: body.tool_name, agent: body.agent_id, stopActive: body.stop_hook_active };
      hits.push(hit);
      let answer = {};
      try { answer = state.handler(hit, body) || {}; } catch { /* answers {} */ }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answer));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    port: server.address().port, hits, state, close: () => server.close(),
  })));
}

// The arguments of a bot's run (the capture of a real one: fixtures/real-run-args.json), plus what this trial adds:
// --input-format stream-json for a warm process. The prompt is on stdin for a fresh one (closed at once) and
// written as a user message for a warm one.
function buildArgs({ model, resume, warm, replay, mcpFile, settings, promptFile, permissionMode, noUserSettings, name = '🧪 Trial Bot' }) {
  const args = ['-p'];
  if (warm) args.push('--input-format', 'stream-json');
  args.push('--output-format', 'stream-json', '--verbose', '--include-partial-messages');
  if (warm && replay) args.push('--replay-user-messages');
  args.push('--name', name, '--permission-mode', permissionMode);
  if (resume) args.push('--resume', resume);
  args.push('--append-system-prompt-file', promptFile);
  if (model && model !== 'default') args.push('--model', model);
  args.push('--mcp-config', mcpFile, '--strict-mcp-config', '--settings', settings);
  // A bot's own HOME has no settings of the machine's user; here HOME stays (the sign-in is in it), so its settings,
  // plugins and hooks are left out.
  if (noUserSettings) args.push('--setting-sources', '');
  args.push('--allowedTools', ...ALLOWED, '--disallowedTools', ...DENIED);
  return args;
}

// ---------- a Claude Code process ----------

class StopTrial extends Error {}
const REFUSED = /rate.?limit|usage limit|limit reached|credit balance|not logged in|please run \/login|invalid api key|authentication|unauthorized|overloaded/i;

class Claude {
  // onLine(ev, ts, raw): every line of stdout. onClose(code, signal).
  constructor({ bin, args, cwd, env }) {
    this.t0 = now();
    this.child = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.pid = this.child.pid;
    this.lines = []; // [{ ts (ms since spawn), ev }]
    this.stderr = '';
    this.exited = null;
    this.waiters = [];
    this.listeners = new Set();
    let buf = '';
    this.child.stdout.on('data', (chunk) => {
      const ts = now();
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const raw = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!raw) continue;
        let ev;
        try { ev = JSON.parse(raw); } catch { ev = { type: 'raw', text: raw }; }
        this.lines.push({ ts, ev, raw });
        for (const l of this.listeners) l(ev, ts, raw);
      }
    });
    this.child.stderr.on('data', (c) => { this.stderr += c; });
    this.child.stdin.on('error', () => { /* a closed process */ });
    this.closed = new Promise((resolve) => this.child.on('close', (code, signal) => { this.exited = { code, signal, at: now() }; resolve(this.exited); }));
  }
  listen(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  // A user message on stdin, as the Agent SDK writes one (--input-format stream-json).
  say(text) { this.child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`); }
  write(obj) { this.child.stdin.write(`${JSON.stringify(obj)}\n`); }
  end() { try { this.child.stdin.end(); } catch { /* closed */ } }
  kill(sig = 'SIGTERM') { try { this.child.kill(sig); } catch { /* gone */ } }
}

// What one turn of a process shows, from the moment t0 on: when each phase was reached, and the reply. `phases` are
// ms since t0. firstToken counts thinking and a tool's input too (lib/bots.js phaseClock); firstText is the first
// text_delta of the main agent; the sentence ends at ". ", "! ", "? " or a newline in the text so far, or where its
// text block ends. For a turn with a tool call, answerText and answerSentence are the same, for the text after the
// tool's result (the first text can be a line before the call).
class Turn {
  constructor(t0) {
    this.t0 = t0;
    this.phases = {};
    this.text = [];
    this.textBlocks = new Set();
    this.acc = ''; // the text written since the first text, or since the tool's result
    this.afterTool = false;
    this.toolCalls = 0;
    this.deltas = 0;
    this.textDeltas = 0;
    this.result = null;
    this.inits = 0;
    this.model = null;
    this.error = null;
    this.sentenceSeen = false;
    this.answerSentenceSeen = false;
    this.done = new Promise((resolve) => { this.finish = resolve; });
  }
  mark(name, ts) { if (this.phases[name] === undefined) this.phases[name] = Math.round(ts - this.t0); }
  see(ev, ts) {
    if (ev.type === 'system' && ev.subtype === 'init') { this.inits++; if (ts >= this.t0) this.mark('init', ts); this.model = ev.model || this.model; return; }
    if (ev.type === 'user' && !ev.isReplay && Array.isArray(ev.message?.content) && ev.message.content.some((c) => c.type === 'tool_result')) { this.mark('toolResult', ts); this.afterTool = true; this.acc = ''; return; }
    if (ev.type === 'result') { this.mark('result', ts); this.result = ev; this.finish(this); return; }
    if (ev.type !== 'stream_event' || ev.parent_tool_use_id) return;
    const e = ev.event || {};
    if (e.type === 'content_block_start') {
      if (e.content_block?.type === 'text') this.textBlocks.add(e.index);
      if (/tool_use$/.test(e.content_block?.type || '')) { this.toolCalls++; this.mark('toolStart', ts); }
    } else if (e.type === 'content_block_delta') {
      this.deltas++;
      this.mark('firstToken', ts);
      if (e.delta?.type === 'text_delta' && typeof e.delta.text === 'string') {
        this.textDeltas++;
        this.mark('firstText', ts);
        this.text.push(e.delta.text);
        this.acc += e.delta.text;
        const sentence = /[.!?…。！？]["')\]]*\s/.test(this.acc.trimStart());
        if (this.afterTool) { this.mark('answerText', ts); if (sentence) this.mark('answerSentence', ts); }
        else if (sentence) this.mark('firstSentence', ts);
      }
    } else if (e.type === 'content_block_stop' && this.textBlocks.has(e.index)) {
      this.textBlocks.delete(e.index);
      if (this.afterTool) this.mark('answerSentence', ts); else this.mark('firstSentence', ts);
    }
  }
  summary() {
    const r = this.result || {};
    const phases = { ...this.phases };
    // No tool call: the answer is the first text. With one: the first sentence is the first anywhere in the turn.
    if (!this.toolCalls) { phases.answerText = phases.firstText; phases.answerSentence = phases.firstSentence; }
    else phases.firstSentence ??= phases.answerSentence;
    return {
      phases, init: this.inits, model: this.model, toolCalls: this.toolCalls, textDeltas: this.textDeltas, deltas: this.deltas,
      text: this.text.join('').slice(0, 400), isError: !!r.is_error, subtype: r.subtype, stopReason: r.stop_reason, sessionId: r.session_id,
      durationMs: r.duration_ms, durationApiMs: r.duration_api_ms, numTurns: r.num_turns, costUsd: r.total_cost_usd,
      usage: r.usage ? { in: r.usage.input_tokens, out: r.usage.output_tokens, cacheRead: r.usage.cache_read_input_tokens, cacheWrite: r.usage.cache_creation_input_tokens } : undefined,
      error: this.error || (r.is_error ? String(r.result || '').slice(0, 300) : undefined),
    };
  }
}

// Feeds the lines of a process into a turn that starts at t0; the process says nothing else meanwhile.
function runTurn(claude, t0, { timeoutMs = 180_000 } = {}) {
  const turn = new Turn(t0);
  // lines that came before the turn was set up (a fast process) are not lost: the ones since t0.
  for (const l of claude.lines) if (l.ts >= t0) turn.see(l.ev, l.ts);
  const off = claude.listen((ev, ts) => turn.see(ev, ts));
  const timer = setTimeout(() => { turn.error = `no result in ${timeoutMs} ms`; turn.finish(turn); }, timeoutMs);
  claude.closed.then(() => { if (!turn.result) { turn.error = `the process ended without a result (code ${claude.exited.code})${claude.stderr ? `: ${claude.stderr.slice(0, 300)}` : ''}`; turn.finish(turn); } });
  return turn.done.then(() => { off(); clearTimeout(timer); return turn; });
}

// If a turn says the sign-in or a limit refused it, nothing more is spent.
function refusal(turn, claude) {
  const text = [turn.error, turn.result?.is_error ? turn.result.result : '', claude.stderr].filter(Boolean).join(' ');
  return REFUSED.test(text) ? text.slice(0, 300) : null;
}

// ---------- the memory of a process and its children ----------

function rssTree(pid) {
  let out;
  try { out = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss='], { encoding: 'utf8' }); } catch { return null; }
  const rows = out.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const kids = new Map();
  for (const [p, pp, rss] of rows) { if (!kids.has(pp)) kids.set(pp, []); kids.get(pp).push({ p, rss }); }
  const own = rows.find((r) => r[0] === pid);
  if (!own) return null;
  let total = own[2]; let count = 1;
  const stack = [pid];
  while (stack.length) for (const k of kids.get(stack.pop()) || []) { total += k.rss; count++; stack.push(k.p); }
  return { rssKb: own[2], treeKb: total, processes: count };
}

// ---------- the figures ----------

const sorted = (xs) => xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
// The median, and the 90th percentile by the nearest rank (the value at rank ceil(0.9 n): the 9th of 10).
function median(xs) { const s = sorted(xs); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); }
function p90(xs) { const s = sorted(xs); return s.length ? s[Math.ceil(0.9 * s.length) - 1] : null; }
const fmt = (ms) => (ms === null || ms === undefined ? '-' : ms >= 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${(ms / 1000).toFixed(2)} s`);

function table(rows, head) {
  const all = [head, ...rows].map((r) => r.map(String));
  const w = head.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  return all.map((r, i) => `${r.map((c, j) => (j === 0 ? c.padEnd(w[j]) : c.padStart(w[j]))).join('  ')}${i === 0 ? `\n${w.map((n) => '-'.repeat(n)).join('  ')}` : ''}`).join('\n');
}

module.exports = { HERE, REPO, HELPER_MODEL, now, sleep, options, BOT_ENV, workspace, mcpConfig, settingsFile, hookServer, buildArgs, Claude, Turn, runTurn, refusal, StopTrial, rssTree, median, p90, fmt, table };
