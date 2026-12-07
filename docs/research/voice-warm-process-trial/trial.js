#!/usr/bin/env node
'use strict';
// The timing trial of #2087: how long from a message to the first spoken sentence, for a fresh `claude -p` per message
// (as a bot's run is today), for the same with --resume (as the Chief of Staff's turns start), and for one process kept
// open with a message per turn on its stdin (--input-format stream-json), right after each other and after a pause.
//
//   node trial.js --plan                      what would run, and how many model turns it would spend
//   node trial.js                             the ticket's matrix (about 115 model turns)
//   node trial.js --only warm:default:small   one case; several: --only a,b
//
// Every option is also an environment variable TRIAL_<NAME>; see README.md. Results are printed as a table and written
// as JSON (every message, every figure) to --out. Plain Node 22.13+, no dependencies.
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('./lib');

const opt = L.options(process.argv.slice(2), {
  claude: process.env.CLAUDE_BIN || 'claude',
  models: `default,${L.HELPER_MODEL}`, // 'default': no --model, what a bot runs on
  turns: 10, // measured turns per case (a warm process has one more: its first, which includes the start)
  'pause-short': 30, // seconds
  'pause-long': 300,
  'long-turns': 3, // turns after the long pause: 5 minutes each
  gap: 1, // seconds between turns that follow each other
  only: '', // case ids, comma separated (see --plan)
  matrix: 'ticket', // ticket | full | quick
  out: path.join(L.HERE, 'results'),
  label: '',
  work: '', // a folder under which the throwaway working directory is made (default: the system's temporary folder)
  'system-prompt-file': path.join(L.HERE, 'fixtures', 'bot-system-prompt.txt'),
  'mcp-config': '', // a real run's MCP file instead of the trial's
  'permission-mode': 'acceptEdits',
  'user-settings': false, // keep the settings, plugins and hooks of the machine's user (a bot's HOME has none)
  'max-turns': 150, // model turns this process may spend in all
  'turn-timeout': 180,
  plan: false,
});

// Short messages, each its own: a voice conversation's small talk, which needs no tool; and a request for one lookup.
const SMALL = ['Hi! How is your morning going?', 'Tell me one nice thing about Mondays.', 'What is a good name for a goldfish?', 'Is tea better than coffee?', 'Give me a quick tip for falling asleep.', 'What colour is the sky at sunset?', 'Say something encouraging, please.', 'Which is your favourite season?', 'Name a fun fact about owls.', 'What should I have for lunch?', 'Tell me a short riddle.', 'How do you say good night in Spanish?'];
const PLACES = ['the Harbour Cafe', 'the old library', 'the north gate', 'the rooftop garden', 'the blue workshop', 'the boat house', 'the market hall', 'the lighthouse', 'the glass pavilion', 'the mill', 'the tea room', 'the clock tower'];
const message = (kind, i) => (kind === 'tool' ? `What is the access code of ${PLACES[i % PLACES.length]}? Look it up with the lookup tool, then tell me in one sentence.` : SMALL[i % SMALL.length]);

// ---------- the cases ----------

// mode: fresh | resume | warm | prestarted; pause in ms (warm only).
function matrix(o) {
  const models = o.models.split(',').map((m) => m.trim()).filter(Boolean);
  const [def, helper] = [models[0], models[1] || models[0]];
  const c = (mode, model, kind, extra = {}) => ({ id: `${mode}${extra.pause ? `-pause${extra.pause / 1000 >= 60 ? `${extra.pause / 60000}m` : `${extra.pause / 1000}s`}` : ''}:${model}:${kind}`, mode, model, kind, turns: o.turns, ...extra });
  const short = o['pause-short'] * 1000;
  const long = o['pause-long'] * 1000;
  if (o.matrix === 'quick') return [c('fresh', def, 'small', { turns: 3 }), c('warm', def, 'small', { turns: 3 })];
  if (o.matrix === 'full') {
    return models.flatMap((m) => ['small', 'tool'].flatMap((k) => [c('fresh', m, k), c('resume', m, k), c('warm', m, k), c('warm', m, k, { pause: short }), c('warm', m, k, { pause: long, turns: o['long-turns'] }), c('prestarted', m, k, { turns: 5 })]));
  }
  // The ticket's matrix, the headline cases first, so that a stop keeps them.
  return [
    c('fresh', def, 'small'), c('resume', def, 'small'), c('warm', def, 'small'), c('warm', def, 'small', { pause: short }), c('warm', def, 'small', { pause: long, turns: o['long-turns'] }),
    c('fresh', helper, 'small'), c('warm', helper, 'small'), // the helper model's pause case is left out of the ticket's matrix to keep to the spend; `--matrix full` has it
    c('fresh', def, 'tool'), c('warm', def, 'tool'), c('fresh', helper, 'tool'), c('warm', helper, 'tool'),
    c('prestarted', def, 'small', { turns: 5 }),
  ];
}
const spend = (spec) => (spec.mode === 'warm' || spec.mode === 'resume' ? spec.turns + 1 : spec.turns);

// ---------- one case ----------

async function runCase(spec, ctx) {
  const { opt: o, mcp, settings, hooks, cwd, promptFile, env } = ctx;
  const model = spec.model;
  const args = (extra) => L.buildArgs({ model, mcpFile: mcp.file, settings, promptFile, permissionMode: o['permission-mode'], noUserSettings: !o['user-settings'], ...extra });
  const turns = [];
  const record = (i, t, claude, extra = {}) => { const s = t.summary(); s.n = i; s.pid = claude.pid; Object.assign(s, extra); turns.push(s); return s; };
  const guard = (t, claude) => { const why = L.refusal(t, claude); if (why) throw Object.assign(new L.StopTrial(why), { partial: { spec, turns } }); };
  const timeoutMs = o['turn-timeout'] * 1000;
  const start = (a) => new L.Claude({ bin: o.claude, args: a, cwd, env });
  const say = (kind, i) => message(kind, i);

  if (spec.mode === 'fresh' || spec.mode === 'resume') {
    let session = null;
    for (let i = 0; i <= (spec.mode === 'resume' ? spec.turns : spec.turns - 1); i++) {
      const resume = spec.mode === 'resume' && i > 0 ? session : null;
      const c = start(args({ warm: false, resume }));
      c.child.stdin.end(say(spec.kind, i)); // the prompt on stdin, closed at once, as a bot's run is started
      const t = await L.runTurn(c, c.t0, { timeoutMs });
      await Promise.race([c.closed, L.sleep(15_000)]);
      if (!c.exited) c.kill('SIGKILL');
      const s = record(i, t, c, { resumed: !!resume });
      const resultAt = c.lines.find((l) => l.ev.type === 'result')?.ts;
      s.exitAfterResultMs = c.exited && resultAt ? Math.round(c.exited.at - resultAt) : null; // how long Claude Code takes to end after its result
      session = t.result?.session_id || session;
      guard(t, c);
      if (t.error) break;
      await L.sleep(o.gap * 1000);
    }
    return { spec, turns };
  }

  // warm (and prestarted): one process, a user message per turn on its stdin.
  const c = start(args({ warm: true }));
  try {
    if (spec.mode === 'prestarted') {
      // The process has been started with the conversation; its first message comes when it is ready.
      const ready = Date.now();
      while (!c.lines.some((l) => l.ev.type === 'system' && l.ev.subtype === 'init') && Date.now() - ready < 30_000 && !c.exited) await L.sleep(50);
      const readyAfter = Math.round(L.now() - c.t0);
      await L.sleep(2000);
      const t0 = L.now();
      c.say(say(spec.kind, 0));
      const t = await L.runTurn(c, t0, { timeoutMs });
      record(0, t, c, { prestarted: true, initReadyAfterSpawnMs: readyAfter });
      guard(t, c);
      return { spec, turns };
    }
    for (let i = 0; i <= spec.turns; i++) {
      if (i > 0 && spec.pause) {
        await L.sleep(spec.pause);
        if (c.exited) { turns.push({ n: i, error: `the process had ended during the pause (code ${c.exited.code}, signal ${c.exited.signal})` }); break; }
      } else if (i > 0) await L.sleep(o.gap * 1000);
      const t0 = i === 0 ? c.t0 : L.now();
      c.say(say(spec.kind, i));
      const t = await L.runTurn(c, t0, { timeoutMs });
      record(i, t, c, { cold: i === 0, afterPauseMs: i > 0 ? spec.pause || 0 : 0, rss: i === 0 ? L.rssTree(c.pid) : undefined });
      guard(t, c);
      if (t.error) break;
    }
  } finally {
    c.end();
    await Promise.race([c.closed, L.sleep(10_000)]);
    if (!c.exited) c.kill('SIGKILL');
  }
  return { spec, turns };
}

// A prestarted case is N separate processes, one message each: it is the first message of a conversation.
async function runPrestarted(spec, ctx) {
  const turns = [];
  for (let i = 0; i < spec.turns; i++) {
    const one = await runCase({ ...spec, turns: 1, mode: 'prestarted' }, ctx).catch((e) => {
      // A refusal keeps the whole case: the turns measured before it and the refused one, under the case's own spec.
      if (e.partial) { e.partial.turns.forEach((t) => { t.n = i; turns.push(t); }); e.partial = { spec, turns }; }
      throw e;
    });
    one.turns.forEach((t) => { t.n = i; turns.push(t); });
    if (one.turns.some((t) => t.error)) break;
    await L.sleep(ctx.opt.gap * 1000);
  }
  return { spec, turns };
}

// ---------- the figures ----------

const COLUMNS = ['init', 'firstToken', 'firstText', 'firstSentence', 'answerText', 'answerSentence', 'result'];
// A case's counted turns: all of a fresh case's; a resume case's resumed ones; a warm case's but its first (the start).
const counted = (r) => r.turns.filter((t) => !t.error && t.phases && (r.spec.mode === 'warm' || r.spec.mode === 'resume' ? t.n > 0 : true));
function summarize(r) {
  const ts = counted(r);
  const col = (name) => ts.map((t) => t.phases[name]);
  return { id: r.spec.id, n: ts.length, ...Object.fromEntries(COLUMNS.flatMap((k) => [[`${k}Median`, L.median(col(k))], [`${k}P90`, L.p90(col(k))]])) };
}
function show(results) {
  const rows = results.map((r) => {
    const s = summarize(r);
    return [s.id, s.n, ...['firstText', 'firstSentence', 'answerText', 'answerSentence', 'result'].map((k) => `${L.fmt(s[`${k}Median`])} / ${L.fmt(s[`${k}P90`])}`)];
  });
  return L.table(rows, ['case (median / p90)', 'n', 'first text', 'first sentence', 'answer text', 'answer sentence', 'result']);
}

// ---------- main ----------

(async () => {
  const cases = matrix(opt).filter((c) => !opt.only || opt.only.split(',').map((s) => s.trim()).includes(c.id));
  const total = cases.reduce((n, c) => n + spend(c), 0);
  if (opt.plan) {
    console.log(L.table(cases.map((c) => [c.id, c.mode, c.model, c.kind, c.pause ? `${c.pause / 1000} s` : '-', spend(c)]), ['id', 'mode', 'model', 'kind', 'pause', 'model turns']));
    console.log(`\n${total} model turns in all (a turn with a tool call is two requests to the model); the 5-minute pauses alone take ${cases.filter((c) => c.pause >= 300_000).reduce((n, c) => n + c.turns * 5, 0)} minutes.`);
    return;
  }
  if (total > opt['max-turns']) { console.error(`This would spend ${total} model turns, over --max-turns ${opt['max-turns']}. Narrow it with --only.`); process.exit(2); }
  const ws = L.workspace(opt.work || undefined);
  const hooks = await L.hookServer();
  const settings = L.settingsFile(ws.dir, hooks.port);
  const mcp = L.mcpConfig({ dir: ws.dir, mcpFile: opt['mcp-config'] });
  const env = { ...process.env, ...L.BOT_ENV };
  delete env.CLAUDECODE; // don't look like a nested session (lib/bots.js launch)
  const version = (() => { try { return require('child_process').execFileSync(opt.claude, ['--version'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })();
  fs.mkdirSync(opt.out, { recursive: true });
  const file = path.join(opt.out, `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}${opt.label ? `-${opt.label}` : ''}.json`);
  const out = {
    meta: {
      startedAt: new Date().toISOString(), claude: version, node: process.version, platform: `${os.platform()} ${os.release()} ${os.arch()}`, cwd: ws.cwd,
      systemPromptChars: fs.readFileSync(opt['system-prompt-file'], 'utf8').length, mcpServers: mcp.servers, permissionMode: opt['permission-mode'],
      userSettings: opt['user-settings'], options: opt, args: L.buildArgs({ model: 'MODEL', warm: true, mcpFile: 'MCP', settings: 'SETTINGS', promptFile: 'PROMPT', permissionMode: opt['permission-mode'], noUserSettings: !opt['user-settings'] }),
    },
    cases: [], stopped: null,
  };
  const save = () => fs.writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
  const ctx = { opt, mcp, settings, hooks, cwd: ws.cwd, promptFile: opt['system-prompt-file'], env };
  console.log(`Claude Code ${version}; ${cases.length} cases, ${total} model turns; results in ${file}`);
  try {
    for (const spec of cases) {
      const t = Date.now();
      const r = await (spec.mode === 'prestarted' ? runPrestarted : runCase)(spec, ctx);
      out.cases.push(r);
      save();
      const s = summarize(r);
      console.log(`${spec.id}: ${s.n} counted turns in ${Math.round((Date.now() - t) / 1000)} s; first text ${L.fmt(s.firstTextMedian)} (median), result ${L.fmt(s.resultMedian)}; ${r.turns.filter((x) => x.error).map((x) => x.error).join('; ')}`);
    }
  } catch (e) {
    if (e instanceof L.StopTrial) {
      out.stopped = e.message;
      if (e.partial) out.cases.push({ ...e.partial, stopped: true });
      console.error(`\nSTOPPED, the sign-in or a limit refused a turn: ${e.message}\nWhat was measured so far is kept. Nothing was tried with another credential.`);
    } else { out.stopped = `error: ${e.stack || e.message}`; console.error(e); }
  } finally {
    save();
    hooks.close();
  }
  console.log(`\n${show(out.cases)}\n\nRaw results: ${file}`);
  if (out.stopped) process.exitCode = 3;
})();
