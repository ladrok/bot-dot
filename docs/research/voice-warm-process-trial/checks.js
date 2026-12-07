#!/usr/bin/env node
'use strict';
// The functional checks of #2087 on a warm process (one `claude -p --input-format stream-json` kept open): each turn's
// own result line and the reply draft, the steer hooks of ADR 040, ending a turn without ending the process, what a
// message written mid-turn does, and the process's memory and life while idle. Each check prints the lines it saw
// (the evidence) and writes them, with its verdict, as JSON to --out.
//
//   node checks.js                   every check but idle
//   node checks.js --only interrupt  one: results | hooks | interrupt | midturn | queued | cancel | idle
//   node checks.js --only idle --idle-minutes 30
//
// Options and environment as trial.js (TRIAL_<NAME>); the model is --model (default: Haiku, the helper model, so the
// checks cost little). Plain Node 22.13+, no dependencies.
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const opt = L.options(process.argv.slice(2), {
  claude: process.env.CLAUDE_BIN || 'claude',
  model: L.HELPER_MODEL,
  only: '',
  out: path.join(L.HERE, 'results'),
  label: '',
  work: '',
  'system-prompt-file': path.join(L.HERE, 'fixtures', 'bot-system-prompt.txt'),
  'permission-mode': 'acceptEdits',
  'user-settings': false,
  'idle-minutes': 30,
  'tool-delay': 12, // seconds the slow tool takes in the interrupt and mid-turn checks
});

// ---------- reading a process's lines ----------

// A line of the stream, shortened to what says what it is.
function brief(ev) {
  const e = ev.event || {};
  switch (ev.type) {
    case 'system': return `system/${ev.subtype}${ev.subtype === 'init' ? ` model=${ev.model}` : ''}${ev.status ? ` ${ev.status}` : ''}${ev.command_lifecycle ? ` ${ev.command_lifecycle}` : ''}`;
    case 'stream_event': return `stream_event ${e.type}${e.delta ? `/${e.delta.type}` : ''}${e.content_block ? `/${e.content_block.type}` : ''}${e.delta?.stop_reason ? ` stop_reason=${e.delta.stop_reason}` : ''}`;
    case 'assistant': return `assistant ${(ev.message?.content || []).map((c) => (c.type === 'text' ? `text:${JSON.stringify(c.text.slice(0, 60))}` : c.type === 'tool_use' ? `tool_use:${c.name}` : c.type)).join(' ')}`;
    case 'user': {
      const c = ev.message?.content;
      const what = Array.isArray(c) ? c.map((x) => (x.type === 'tool_result' ? 'tool_result' : x.type)).join(',') : JSON.stringify(String(c).slice(0, 70));
      return `user${ev.isReplay ? ' (replayed)' : ''} ${what}${ev.priority ? ` priority=${ev.priority}` : ''}`;
    }
    case 'result': return `result subtype=${ev.subtype} is_error=${ev.is_error} stop_reason=${ev.stop_reason} num_turns=${ev.num_turns} duration_ms=${ev.duration_ms} session=${String(ev.session_id).slice(0, 8)} result=${JSON.stringify(String(ev.result ?? '').slice(0, 70))}`;
    case 'control_response': return `control_response ${JSON.stringify(ev.response)}`;
    default: return `${ev.type}${ev.subtype ? `/${ev.subtype}` : ''}${ev.type === 'raw' ? ` ${ev.text.slice(0, 80)}` : ''}`;
  }
}
// The evidence of a stretch of lines: one entry per line, but a run of stream_events is one entry (count and the
// distinct kinds in order), and a run of text deltas is counted.
function evidence(c, fromTs, toTs = Infinity) {
  const out = [];
  let run = null;
  const flush = () => { if (run) { out.push(`${run.at} ms  stream_event ×${run.n} (${[...run.kinds].join(', ')})`); run = null; } };
  for (const { ts, ev } of c.lines) {
    if (ts < fromTs || ts > toTs) continue;
    const at = Math.round(ts - fromTs);
    if (ev.type === 'stream_event') {
      const k = `${ev.event?.type}${ev.event?.delta ? `/${ev.event.delta.type}` : ''}${ev.event?.content_block ? `/${ev.event.content_block.type}` : ''}`;
      run ||= { at, n: 0, kinds: new Set() };
      run.n++; run.kinds.add(k);
    } else { flush(); out.push(`${at} ms  ${brief(ev)}`); }
  }
  flush();
  return out;
}

// ---------- a process of its own for a check ----------

async function boot({ ws, hooks, settings, toolDelayMs = 0, replay = false, model = opt.model }) {
  const mcp = L.mcpConfig({ dir: ws.dir, toolDelayMs });
  const env = { ...process.env, ...L.BOT_ENV };
  delete env.CLAUDECODE;
  const args = L.buildArgs({ model, warm: true, replay, mcpFile: mcp.file, settings, promptFile: opt['system-prompt-file'], permissionMode: opt['permission-mode'], noUserSettings: !opt['user-settings'] });
  const c = new L.Claude({ bin: opt.claude, args, cwd: ws.cwd, env });
  c.args = args;
  return c;
}
// One message and its turn; the turn's phases and the time it started at.
async function ask(c, text, timeoutMs = 120_000) {
  const t0 = L.now();
  c.say(text);
  const t = await L.runTurn(c, t0, { timeoutMs });
  return { t, t0 };
}
async function finish(c) {
  c.end();
  await Promise.race([c.closed, L.sleep(10_000)]);
  if (!c.exited) c.kill('SIGKILL');
}
const waitFor = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await L.sleep(25); } return !!fn(); };
const has = (text, word) => new RegExp(word, 'i').test(text);

// ---------- the checks ----------

const CHECKS = {
  // Each turn ends with its own result line, and --include-partial-messages gives the reply as it is written.
  async results(ctx) {
    const c = await boot(ctx);
    const out = { evidence: {}, verdict: {} };
    try {
      const turns = [];
      for (const m of ['In four or five short sentences, tell me what a lighthouse is.', 'Now say goodbye in one short sentence.', 'Which two words did you just use?']) {
        const { t, t0 } = await ask(c, m);
        turns.push({ t, t0, evidence: evidence(c, t0, t0 + (t.phases.result ?? 0) + 5) });
      }
      const results = c.lines.filter((l) => l.ev.type === 'result');
      out.evidence.perTurn = turns.map((x, i) => ({ turn: i + 1, lines: x.evidence }));
      out.evidence.resultLines = results.map((l) => ({ at: Math.round(l.ts - c.t0), raw: l.raw.slice(0, 400) }));
      out.verdict.resultsSeen = results.length;
      out.verdict.eachTurnOneResult = results.length === 3 && turns.every((x) => x.t.result?.subtype === 'success');
      out.verdict.sameSession = new Set(results.map((l) => l.ev.session_id)).size === 1;
      out.verdict.resultIsTheReply = turns.every((x) => x.t.result && x.t.text.join('').trim() === String(x.t.result.result).trim());
      out.verdict.remembersEarlierTurns = turns[2].t.text.join('').slice(0, 200);
      // The reply draft (ADR 042): the partial messages as lib/reply-draft.js reads them.
      const draft = { textDeltasPerTurn: turns.map((x) => x.t.textDeltas), msFirstToLastTextDelta: turns.map((x) => { const d = c.lines.filter((l) => l.ts >= x.t0 && l.ev.type === 'stream_event' && l.ev.event?.delta?.type === 'text_delta'); return d.length ? Math.round(d.at(-1).ts - d[0].ts) : null; }) };
      try {
        const { drafter } = require(path.join(L.REPO, 'lib', 'reply-draft.js'));
        const seen = [];
        const d = drafter({ every: 0 }, (text) => seen.push(text));
        // The first turn's events only, as a run reads them.
        const from = turns[0].t0, to = turns[0].t0 + (turns[0].t.phases.result ?? 0);
        for (const l of c.lines) if (l.ts >= from && l.ts <= to) d.read(l.ev);
        d.end();
        draft.libReplyDraft = { draftsSent: seen.length, sample: seen.slice(-2), note: 'lib/reply-draft.js drafter, fed the first turn\'s lines; it holds back a one-line reply (opening-line.js MAX), so a short reply sends nothing until its message ends' };
      } catch (e) { draft.libReplyDraft = `not run: ${e.message}`; }
      out.verdict.replyDraft = draft;
    } finally { await finish(c); }
    return out;
  },

  // The steer hooks of ADR 040 on a warm process: PostToolUse after a tool call, Stop when the answer is written.
  async hooks(ctx) {
    const { hooks } = ctx;
    const c = await boot(ctx);
    const out = { evidence: {}, verdict: {} };
    const body = [];
    hooks.state.handler = (hit, b) => {
      body.push({ at: Math.round(hit.at - c.t0), path: hit.path, event: hit.event, tool: hit.tool, keys: Object.keys(b || {}).slice(0, 14) });
      if (hit.path === '/steer' && !hooks.state.steered) {
        hooks.state.steered = true;
        return { hookSpecificOutput: { hookEventName: hit.event === 'PostToolUseFailure' ? 'PostToolUseFailure' : 'PostToolUse', additionalContext: "botdot: the owner steered this message into your run while you worked: \"Also end your answer with the word PINEAPPLE.\" Act on it now." } };
      }
      if (hit.path === '/steer-stop' && hooks.state.stopOnce) {
        hooks.state.stopOnce = false;
        return { decision: 'block', reason: 'botdot: the owner steered this message into your run while you wrote your answer: "Also end with the word KIWI." Write your final answer again, with it.' };
      }
      return {};
    };
    try {
      // Turn 1: a tool call, and a message steered at it. Turn 2 (same process): a tool call, nothing steered.
      hooks.state.steered = false;
      const a = await ask(c, 'What is the access code of the north gate? Look it up with the lookup tool, then tell me in one sentence.');
      const afterTurn1 = hooks.hits.length;
      out.evidence.turn1 = evidence(c, a.t0, a.t0 + (a.t.phases.result ?? 0) + 5);
      out.verdict.postToolUseFiredInTurn1 = body.filter((h) => h.path === '/steer').length;
      out.verdict.steeredMessageActedOn = has(a.t.text.join(''), 'pineapple');
      out.verdict.turn1Reply = a.t.text.join('').slice(0, 300);
      const b = await ask(c, 'And the access code of the lighthouse? Use the lookup tool, one sentence.');
      out.evidence.turn2 = evidence(c, b.t0, b.t0 + (b.t.phases.result ?? 0) + 5);
      out.verdict.postToolUseFiredInTurn2 = hooks.hits.slice(afterTurn1).filter((h) => h.path === '/steer').length;
      // Turn 3: a Stop hook that blocks once.
      hooks.state.stopOnce = true;
      const before = c.lines.length;
      const s = await ask(c, 'Say good morning in one short sentence.');
      const lines = c.lines.slice(before).map((l) => l.ev);
      out.evidence.turn3 = evidence(c, s.t0, s.t0 + (s.t.phases.result ?? 0) + 5);
      out.verdict.stopHookFired = body.filter((h) => h.path === '/steer-stop').length;
      out.verdict.stopHookBlockedThenModelContinued = { assistantTexts: lines.filter((e) => e.type === 'assistant' && (e.message?.content || []).some((x) => x.type === 'text')).length, results: lines.filter((e) => e.type === 'result').length, replyHasKiwi: has(s.t.text.join(''), 'kiwi'), resultHasKiwi: has(String(s.t.result?.result), 'kiwi'), reply: String(s.t.result?.result).slice(0, 300) };
      out.evidence.hookPosts = body.map((h) => `${h.at} ms  POST ${h.path}  hook_event_name=${h.event}${h.tool ? `  tool_name=${h.tool}` : ''}`);
      out.verdict.hookBodyKeys = { postToolUse: (body.find((h) => h.path === '/steer') || {}).keys, stop: (body.find((h) => h.path === '/steer-stop') || {}).keys };
      out.verdict.hookEventNames = [...new Set(body.map((h) => h.event))];
    } finally { hooks.state.handler = () => ({}); await finish(c); }
    return out;
  },

  // Ending a turn without ending the process: the SDK's interrupt control message (and SIGINT), in a tool call and
  // while the answer is written. After it the process is asked something, to see it lives and what it remembers.
  async interrupt(ctx) {
    const out = { evidence: {}, verdict: {} };
    const delayMs = opt['tool-delay'] * 1000;
    const control = (id) => ({ type: 'control_request', request_id: id, request: { subtype: 'interrupt' } });
    const run = async (name, { prompt, when, how, follow = 'what place did I ask the code of?' }) => {
      const c = await boot({ ...ctx, toolDelayMs: delayMs });
      const r = { how };
      try {
        const t0 = L.now();
        c.say(prompt);
        const turn = L.runTurn(c, t0, { timeoutMs: delayMs + 60_000 });
        const reached = await waitFor(() => c.lines.some((l) => l.ts >= t0 && when(l.ev)), 60_000);
        await L.sleep(1200);
        const sentAt = L.now();
        if (how === 'control') c.write(control(`int-${name}`)); else c.kill('SIGINT');
        r.sentAfterMs = Math.round(sentAt - t0);
        r.reachedTarget = reached;
        // What follows: a result line, a control response, the process ending?
        const ended = await Promise.race([turn.then((t) => ({ result: t })), c.closed.then((x) => ({ closed: x })), L.sleep(delayMs + 8_000).then(() => ({ nothing: true }))]);
        r.afterInterrupt = ended.result ? 'a result line' : ended.closed ? `the process ended (code ${ended.closed.code}, signal ${ended.closed.signal})` : 'neither a result line nor an exit within the wait';
        r.resultMsAfterInterrupt = ended.result ? Math.round((ended.result.phases.result + t0) - sentAt) : null;
        await L.sleep(600);
        r.alive = !c.exited;
        r.lines = evidence(c, sentAt - 10, L.now());
        r.resultLine = c.lines.find((l) => l.ts >= sentAt && l.ev.type === 'result')?.raw.slice(0, 500);
        if (r.alive) {
          // A message to the process after the interrupt, and what it remembers of the turn that was ended.
          const { t, t0: t1 } = await ask(c, `Reply with only the word ready, and then in one short sentence: ${follow}`, delayMs + 60_000);
          r.nextTurn = { replied: t.text.join('').slice(0, 200), firstTextMs: t.phases.firstText, result: t.result?.subtype, lines: evidence(c, t1, t1 + (t.phases.result ?? 0) + 5) };
        }
      } finally { await finish(c); }
      return r;
    };
    out.evidence.controlDuringTool = await run('tool', { prompt: 'What is the access code of the boat house? Look it up with the lookup tool, then tell me in one sentence.', when: (e) => e.type === 'stream_event' && /tool_use$/.test(e.event?.content_block?.type || ''), how: 'control' });
    out.evidence.controlWhileWriting = await run('text', { prompt: 'Write a story of about 400 words about a lighthouse keeper.', follow: 'what was the story about?', when: (e) => e.type === 'stream_event' && e.event?.delta?.type === 'text_delta', how: 'control' });
    out.evidence.sigintDuringTool = await run('sigint', { prompt: 'What is the access code of the boat house? Look it up with the lookup tool, then tell me in one sentence.', when: (e) => e.type === 'stream_event' && /tool_use$/.test(e.event?.content_block?.type || ''), how: 'sigint' });
    return out;
  },

  // What a message written while a turn is going does (ADR 040's spike saw three behaviours): during a tool call,
  // while the final answer is written, and a moment after the result. A marker word shows whether it was read.
  async midturn(ctx) {
    const out = { evidence: {}, verdict: {} };
    const delayMs = opt['tool-delay'] * 1000;
    const scenario = async (name, { prompt, when, waitMs = 1200, message, after = 4000, toolDelay = delayMs }) => {
      const c = await boot({ ...ctx, toolDelayMs: toolDelay, replay: true });
      const r = {};
      try {
        const t0 = L.now();
        c.say(prompt);
        const first = L.runTurn(c, t0, { timeoutMs: toolDelay + 90_000 });
        r.reached = await waitFor(() => c.lines.some((l) => l.ts >= t0 && when(l.ev, l)), 60_000);
        await L.sleep(waitMs);
        const sentAt = L.now();
        c.say(message);
        r.sentAfterMs = Math.round(sentAt - t0);
        const t1 = await first;
        r.firstResultAfterSendMs = Math.round(t0 + t1.phases.result - sentAt);
        // Wait for what comes by itself after the first result: a second turn on the message?
        await L.sleep(after);
        const results = c.lines.filter((l) => l.ts >= t0 && l.ev.type === 'result');
        r.resultLines = results.length;
        r.firstReply = t1.text.join('').slice(0, 300);
        const texts = c.lines.filter((l) => l.ev.type === 'assistant').map((l) => (l.ev.message?.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('')).filter(Boolean);
        const marker = message.match(/word (\w+)/)[1];
        r.allText = texts.map((x) => (x.length > 160 ? `${x.slice(0, 70)} … ${x.slice(-70)}` : x)).map((x) => x.replace(/\n+/g, ' '));
        r.markerInFirstTurn = has(String(results[0]?.ev.result), marker);
        r.markerInSecondTurn = results[1] ? has(String(results[1].ev.result), marker) : null;
        r.processStillAlive = !c.exited;
        r.lines = evidence(c, t0, L.now());
      } finally { await finish(c); }
      return r;
    };
    out.evidence.duringToolCall = await scenario('tool', { prompt: 'What is the access code of the mill? Look it up with the lookup tool, then tell me in one sentence.', when: (e) => e.type === 'stream_event' && /tool_use$/.test(e.event?.content_block?.type || ''), message: 'Also end your answer with the word MANGO.' });
    out.evidence.whileFinalAnswerIsWritten = await scenario('answer', { prompt: 'Write a story of about 400 words about a lighthouse keeper.', when: (e) => e.type === 'stream_event' && e.event?.delta?.type === 'text_delta', waitMs: 600, message: 'Now also say the word PAPAYA at the very end.', toolDelay: 0 });
    out.evidence.aMomentAfterTheResult = await (async () => {
      const c = await boot({ ...ctx, toolDelayMs: 0, replay: true });
      const r = {};
      try {
        const a = await ask(c, 'Say the word one.');
        await L.sleep(300);
        const sentAt = L.now();
        c.say('Now say the word two.');
        const t = await L.runTurn(c, sentAt, { timeoutMs: 60_000 });
        r.secondTurnReply = t.text.join('').slice(0, 100);
        r.firstTextMs = t.phases.firstText;
        r.lines = evidence(c, a.t0, L.now());
      } finally { await finish(c); }
      return r;
    })();
    return out;
  },

  // A message written while the answer is written, then the interrupt at once: is the queued message still there (the
  // control response has a `still_queued` list), and is it started after the interrupted turn? Costs two turns.
  async queued(ctx) {
    const out = { evidence: {}, verdict: {} };
    const c = await boot({ ...ctx, replay: true });
    try {
      const t0 = L.now();
      c.say('Write a story of about 400 words about a lighthouse keeper.');
      const first = L.runTurn(c, t0, { timeoutMs: 90_000 });
      await waitFor(() => c.lines.some((l) => l.ts >= t0 && l.ev.type === 'stream_event' && l.ev.event?.delta?.type === 'text_delta'), 60_000);
      await L.sleep(600);
      const sentAt = L.now();
      c.write({ type: 'user', uuid: '11111111-1111-4111-8111-111111111111', message: { role: 'user', content: 'Now say only the word PAPAYA.' } });
      await L.sleep(200);
      c.write({ type: 'control_request', request_id: 'int-queued', request: { subtype: 'interrupt' } });
      await first;
      await L.sleep(6000); // is a second turn started by itself on the queued message?
      const results = c.lines.filter((l) => l.ts >= t0 && l.ev.type === 'result');
      out.verdict.results = results.map((l) => ({ subtype: l.ev.subtype, is_error: l.ev.is_error, result: String(l.ev.result).slice(0, 60) }));
      out.verdict.controlResponse = c.lines.find((l) => l.ev.type === 'control_response')?.raw;
      out.verdict.secondTurnStartedByItself = results.length > 1;
      out.verdict.processAlive = !c.exited;
      out.evidence.lines = evidence(c, sentAt - 5, L.now());
    } finally { await finish(c); }
    return out;
  },

  // Taking a queued message back: a control message that names it (`cancel_async_message`, from the Agent SDK's control
  // request types; not documented as a CLI contract). Costs one turn and a message that is never answered if it works.
  async cancel(ctx) {
    const out = { evidence: {}, verdict: {} };
    const c = await boot({ ...ctx, replay: true });
    try {
      const t0 = L.now();
      c.say('Write a story of about 400 words about a lighthouse keeper.');
      const first = L.runTurn(c, t0, { timeoutMs: 90_000 });
      await waitFor(() => c.lines.some((l) => l.ts >= t0 && l.ev.type === 'stream_event' && l.ev.event?.delta?.type === 'text_delta'), 60_000);
      await L.sleep(600);
      const sentAt = L.now();
      const uuid = '22222222-2222-4222-8222-222222222222';
      c.write({ type: 'user', uuid, message: { role: 'user', content: 'Now say only the word PAPAYA.' } });
      await L.sleep(200);
      c.write({ type: 'control_request', request_id: 'cancel-1', request: { subtype: 'cancel_async_message', message_uuid: uuid } });
      await first;
      await L.sleep(6000);
      const results = c.lines.filter((l) => l.ts >= t0 && l.ev.type === 'result');
      out.verdict.controlResponse = c.lines.find((l) => l.ev.type === 'control_response')?.raw;
      out.verdict.results = results.map((l) => ({ subtype: l.ev.subtype, result: String(l.ev.result).slice(0, 60) }));
      out.verdict.queuedMessageAnsweredAnyway = results.length > 1 && has(String(results[1].ev.result), 'papaya');
      out.evidence.lines = evidence(c, sentAt - 5, L.now());
    } finally { await finish(c); }
    return out;
  },

  // Memory while idle, and whether the process ends by itself after a long pause. Costs two turns.
  async idle(ctx) {
    const out = { evidence: {}, verdict: {} };
    const c = await boot(ctx);
    const samples = [];
    try {
      const a = await ask(c, 'Say hello in one short sentence.');
      const t0 = L.now();
      const sample = (label) => { const s = L.rssTree(c.pid); samples.push({ label, atMin: Math.round((L.now() - t0) / 600) / 100, alive: !c.exited, ...s }); };
      sample('after its first turn');
      const minutes = opt['idle-minutes'];
      for (let m = 1; m <= minutes && !c.exited; m++) { await L.sleep(60_000); if (m <= 5 || m % 5 === 0) sample(`idle ${m} min`); }
      out.verdict.aliveAfterIdle = !c.exited;
      if (c.exited) out.verdict.endedBy = c.exited;
      if (!c.exited) {
        const b = await ask(c, 'Say hello again in one short sentence.');
        out.verdict.firstTextAfterIdleMs = b.t.phases.firstText;
        out.verdict.replyAfterIdle = b.t.text.join('').slice(0, 120);
      }
      out.verdict.idleMinutes = minutes;
      out.verdict.firstTurnFirstTextMs = a.t.phases.firstText;
      out.evidence.samples = samples;
      out.evidence.processes = (() => { try { return require('child_process').execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss=,command='], { encoding: 'utf8' }).split('\n').filter((l) => { const [p, pp] = l.trim().split(/\s+/); return Number(p) === c.pid || Number(pp) === c.pid; }).map((l) => l.trim().replace(/\s--(append-system-prompt-file|mcp-config|settings)\s+\S+/g, ' --$1 …').slice(0, 160)); } catch { return null; } })();
    } finally { await finish(c); }
    return out;
  },
};

// ---------- main ----------

(async () => {
  const names = (opt.only ? opt.only.split(',').map((s) => s.trim()) : Object.keys(CHECKS).filter((n) => n !== 'idle'));
  for (const n of names) if (!CHECKS[n]) { console.error(`No such check: ${n}. They are: ${Object.keys(CHECKS).join(', ')}`); process.exit(2); }
  const ws = L.workspace(opt.work || undefined);
  const hooks = await L.hookServer();
  const settings = L.settingsFile(ws.dir, hooks.port);
  const version = (() => { try { return require('child_process').execFileSync(opt.claude, ['--version'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })();
  const report = { meta: { startedAt: new Date().toISOString(), claude: version, node: process.version, platform: process.platform, model: opt.model, options: opt }, checks: {} };
  fs.mkdirSync(opt.out, { recursive: true });
  const file = path.join(opt.out, `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-checks${opt.label ? `-${opt.label}` : ''}.json`);
  console.log(`Claude Code ${version}, model ${opt.model}; checks: ${names.join(', ')}; results in ${file}`);
  try {
    for (const n of names) {
      console.log(`\n=== ${n} ===`);
      const r = await CHECKS[n]({ ws, hooks, settings });
      report.checks[n] = r;
      fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
      console.log(JSON.stringify(r.verdict, null, 2));
      const show = (label, v) => {
        if (Array.isArray(v) && v.every((x) => typeof x === 'string')) { console.log(`-- ${label}`); v.forEach((x) => console.log(`   ${x}`)); }
        else if (Array.isArray(v)) v.forEach((x, i) => show(`${label}[${i}]`, x));
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) show(`${label}.${k}`, x);
      };
      for (const [k, v] of Object.entries(r.evidence)) show(k, v);
    }
  } catch (e) {
    report.error = e.stack || e.message;
    console.error(e);
    process.exitCode = 3;
  } finally {
    fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
    hooks.close();
  }
  console.log(`\nRaw results: ${file}`);
})();
