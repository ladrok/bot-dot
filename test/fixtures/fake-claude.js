#!/usr/bin/env node
// A stand-in for the Claude Code CLI, for the tests: no model, no cost. Each run writes what it was
// given to $FAKE_OUT/run-<n>.json, once its stdin has ended (arguments, the self tools' env, the system prompt read
// from its private file and that file's path and mode, the CLAUDE_CODE_ variables of its environment, stdin), then
// answers with $FAKE_OUT/result.txt (or "Done."), with the refused tools in $FAKE_OUT/denials.json (for which it asks with ask_permission, unless $FAKE_OUT/no-ask exists), or fails with $FAKE_OUT/fail.txt on stderr, or ends with no result line at all while $FAKE_OUT/no-result exists. While $FAKE_OUT/hold exists, a run keeps going until
// $FAKE_OUT/done-<n> appears, so a test can use its run token meanwhile. $FAKE_OUT/background: see end(). A run ends when the process that started it is gone.
// While $FAKE_OUT/linger exists, a run that wrote its result line stays on until the file is gone, as Claude Code takes
// a moment to exit (#207); $FAKE_OUT/error-result.txt makes the result line an error with that text (is_error), and
// $FAKE_OUT/error-result-once.txt the next run's only.
// One bot of several (a group's members): a file named for the bot goes before the one for all. The bot is named as a
// mention names it, its name without spaces and signs ("Issue Writer" is IssueWriter): result-<Bot>.txt is its
// reply, so "PASS" there makes it pass and "@Reviewer have a look" makes it name a member; fail-<Bot>.txt makes its
// run fail; and while hold-<Bot> exists its runs are held as `hold` holds every run.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const args = process.argv.slice(2);
// Signed in, unless $FAKE_OUT/signed-out exists (a test writes and removes it). While $FAKE_OUT/auth-fails exists the
// check fails without a word, and while $FAKE_OUT/auth-unreadable exists a line stands before its answer.
// $FAKE_OUT/auth-fails-next lets one more check answer before the checks fail.
const has = (name) => !!process.env.FAKE_OUT && fs.existsSync(path.join(process.env.FAKE_OUT, name));
// `auth login` shows its sign-in link and ends once a code arrives on its stdin, as Claude Code does. Whether that
// signed it in is what the check says afterwards.
if (args[0] === 'auth' && args[1] === 'login') {
  console.log('Open https://claude.example/oauth/authorize?client=fake to sign in.');
  process.stdin.once('data', () => process.exit(0));
  return;
}
if (args[0] === 'auth' && has('auth-fails')) process.exit(1);
if (args[0] === 'auth' && args[1] === 'status' && has('auth-fails-next')) fs.renameSync(path.join(process.env.FAKE_OUT, 'auth-fails-next'), path.join(process.env.FAKE_OUT, 'auth-fails'));
if (args[0] === 'auth' && has('auth-unreadable')) console.log('Warning: a newer version of Claude Code is available.');
// A check that is late: when $FAKE_OUT/auth-late exists, the next check takes it as auth-late-held, sees the sign-in as
// it is then, and answers that only once the test removes auth-late-held.
if (args[0] === 'auth' && args[1] === 'status' && has('auth-late')) {
  const held = path.join(process.env.FAKE_OUT, 'auth-late-held');
  fs.renameSync(path.join(process.env.FAKE_OUT, 'auth-late'), held);
  const answer = JSON.stringify(has('signed-out') ? { loggedIn: false } : { loggedIn: true, email: 'test@example.com' });
  const t = setInterval(() => { if (!fs.existsSync(held)) { clearInterval(t); console.log(answer); } }, 10);
  return;
}
if (args[0] === 'auth') { console.log(JSON.stringify(process.env.FAKE_OUT && fs.existsSync(path.join(process.env.FAKE_OUT, 'signed-out')) ? { loggedIn: false } : { loggedIn: true, email: 'test@example.com' })); process.exit(0); }
if (args.includes('--version')) { console.log('2.1.280 (fake)'); process.exit(0); }
if (args.includes('--help')) { console.log('  --effort <level>  Effort (low, medium, high, xhigh, max)'); process.exit(0); }
// The appended prompt comes in a file (ADR 014). While $FAKE_OUT/old-claude exists this is a Claude Code from
// before that flag, and says what such a one says. A file that is not there is said as Claude Code says it: that
// is how botdot asks whether the flag is known (lib/setup.js claudeCode), with no stdin and no run.
const promptFile = args.includes('--append-system-prompt-file') ? args[args.indexOf('--append-system-prompt-file') + 1] : null;
if (promptFile !== null && has('old-claude')) { console.error("error: unknown option '--append-system-prompt-file'"); process.exit(1); }
if (promptFile !== null && !fs.existsSync(promptFile)) { console.error(`Error: Append system prompt file not found: ${promptFile}`); process.exit(1); }

const OUT = process.env.FAKE_OUT;
// The bot this run is of, from the session's name ("<emoji> <name>"), as a mention names it; '' when it has none.
const who = (() => { const i = args.indexOf('--name'); return i < 0 ? '' : String(args[i + 1] || '').replace(/^\S+\s+/, '').replace(/[^\p{L}\p{N}_-]/gu, ''); })();
const own = (name, ext = '') => (who && fs.existsSync(path.join(OUT, `${name}-${who}${ext}`)) ? `${name}-${who}${ext}` : `${name}${ext}`);
const n = `${Date.now()}-${process.pid}`;
// The session's id: fake-<n>, or one shaped as Claude Code's own with $FAKE_OUT/uuid-sessions (ADR 166).
const SID = require('fs').existsSync(require('path').join(process.env.FAKE_OUT || '.', 'uuid-sessions'))
  ? `00000000-0000-4000-8000-${String(process.pid).padStart(12, '0').slice(-12)}` : `fake-${n}`;
// What every result line reports as used (Token usage, #301).
const USAGE = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 300, cache_creation_input_tokens: 40 };
const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
// The group router's question (lib/group-router.js, ADR 081), told by its own system prompt: no run. It writes what
// it was asked to $FAKE_OUT/route-<n>.txt, then answers $FAKE_OUT/route.txt (or '{"members":[]}'), after
// $FAKE_OUT/route-ms.txt ms when that exists, or fails when $FAKE_OUT/route-fails exists.
if (String(val('--system-prompt') || '').startsWith('You route messages')) {
  let asked = '';
  process.stdin.on('data', (c) => { asked += c; });
  process.stdin.on('end', () => {
    const at = `${Date.now()}-${process.pid}`;
    fs.writeFileSync(path.join(OUT, `route-${at}.txt`), asked);
    const read = (f, d) => { try { return fs.readFileSync(path.join(OUT, f), 'utf8'); } catch { return d; } };
    setTimeout(() => {
      if (has('route-fails')) { console.error('overloaded'); process.exit(1); }
      console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: read('route.txt', '{"members":[]}'), session_id: `route-${at}`, usage: { input_tokens: 300, output_tokens: 10 } }));
      process.exit(0);
    }, Number(read('route-ms.txt', '0')) || 0);
  });
  return;
}
// The group's notes (lib/group-notes.js, ADR 139), told by their own system prompt: no run. It writes what it was
// asked to $FAKE_OUT/notes-<n>.txt and answers $FAKE_OUT/notes.txt (or '{"keep":[],"add":[]}').
if (String(val('--system-prompt') || '').startsWith('You keep the notes')) {
  let asked = '';
  process.stdin.on('data', (c) => { asked += c; });
  process.stdin.on('end', () => {
    const at = `${Date.now()}-${process.pid}`;
    fs.writeFileSync(path.join(OUT, `notes-${at}.txt`), asked);
    let answer = '{"keep":[],"add":[]}';
    try { answer = fs.readFileSync(path.join(OUT, 'notes.txt'), 'utf8'); } catch { /* the default */ }
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: answer, session_id: `notes-${at}`, usage: { input_tokens: 300, output_tokens: 10 } }));
    process.exit(0);
  });
  return;
}
// The Company's Team step (lib/company-team.js, #671), told by its own system prompt: no run. It writes what it was
// asked to $FAKE_OUT/company-<n>.txt and answers $FAKE_OUT/company-team.txt (the proposal) or
// $FAKE_OUT/company-chat.txt ("Change the team…"), or fails when $FAKE_OUT/company-fails exists.
if (/^You (design a company's team|change a company's proposed team)/.test(String(val('--system-prompt') || ''))) {
  const chat = String(val('--system-prompt')).startsWith('You change');
  let asked = '';
  process.stdin.on('data', (c) => { asked += c; });
  process.stdin.on('end', () => {
    const at = `${Date.now()}-${process.pid}`;
    fs.writeFileSync(path.join(OUT, `company-${at}.txt`), asked);
    if (has('company-fails')) { console.error('overloaded'); process.exit(1); }
    let answer = '{}';
    try { answer = fs.readFileSync(path.join(OUT, chat ? 'company-chat.txt' : 'company-team.txt'), 'utf8'); } catch { /* nothing */ }
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: answer, session_id: `company-${at}`, usage: { input_tokens: 300, output_tokens: 10 } }));
    process.exit(0);
  });
  return;
}
// The wake gate's question (lib/wake-gate.js, ADR 083), told by its own system prompt: no run. It writes what it was
// asked to $FAKE_OUT/gate-<n>.txt and answers $FAKE_OUT/gate.txt (or '{"decision":"run"}').
if (String(val('--system-prompt') || '').startsWith('You decide whether a message to an AI bot')) {
  let asked = '';
  process.stdin.on('data', (c) => { asked += c; });
  process.stdin.on('end', () => {
    const at = `${Date.now()}-${process.pid}`;
    fs.writeFileSync(path.join(OUT, `gate-${at}.txt`), asked);
    let answer = '{"decision":"run"}';
    try { answer = fs.readFileSync(path.join(OUT, 'gate.txt'), 'utf8'); } catch { /* run */ }
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: answer, session_id: `gate-${at}`, usage: { input_tokens: 300, output_tokens: 10 } }));
    process.exit(0);
  });
  return;
}
// The sorting of the owner's message to a bot at work (lib/follow-up.js, ADR 106), told by its own system prompt: no
// run. It writes what it was asked to $FAKE_OUT/follow-up-<n>.txt and answers $FAKE_OUT/follow-up.txt (or
// '{"decision":"new"}'), late for the message $FAKE_OUT/follow-up-slow.txt names.
if (String(val('--system-prompt') || '').startsWith("You sort the owner's messages")) {
  let asked = '';
  process.stdin.on('data', (c) => { asked += c; });
  process.stdin.on('end', () => {
    const at = `${Date.now()}-${process.pid}`;
    fs.writeFileSync(path.join(OUT, `follow-up-${at}.txt`), asked);
    const read = (f, d) => { try { return fs.readFileSync(path.join(OUT, f), 'utf8'); } catch { return d; } };
    // A message that holds $FAKE_OUT/follow-up-slow.txt's text is answered after 600 ms.
    const slow = read('follow-up-slow.txt', '');
    setTimeout(() => {
      console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: read('follow-up.txt', '{"decision":"new"}'), session_id: `follow-up-${at}`, usage: { input_tokens: 300, output_tokens: 10 } }));
      process.exit(0);
    }, slow && asked.includes(`The message: ${slow}`) ? 600 : 0);
  });
  return;
}
// The Chief's questions for a card on a project's board (lib/project-cards.js, #775), told by its own system prompt: no
// run. It writes what it was asked to $FAKE_OUT/card-<n>.txt and answers $FAKE_OUT/card-questions.txt (or no
// questions), or fails when $FAKE_OUT/card-fails exists.
if (String(val('--system-prompt') || '').startsWith('You help a person put a small live card')) {
  let asked = '';
  process.stdin.on('data', (c) => { asked += c; });
  process.stdin.on('end', () => {
    const at = `${Date.now()}-${process.pid}`;
    fs.writeFileSync(path.join(OUT, `card-${at}.txt`), asked);
    if (has('card-fails')) { console.error('overloaded'); process.exit(1); }
    let answer = '{"title":"","questions":[],"apps":[]}';
    try { answer = fs.readFileSync(path.join(OUT, 'card-questions.txt'), 'utf8'); } catch { /* none */ }
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: answer, session_id: `card-${at}`, usage: { input_tokens: 300, output_tokens: 10 } }));
    process.exit(0);
  });
  return;
}
// The Chief's questions for an app on the Board (lib/app-builds.js, #2226), told by its own system prompt: no run. It writes
// what it was asked to $FAKE_OUT/app-<n>.txt and answers $FAKE_OUT/app-questions.txt (or no questions), or fails when
// $FAKE_OUT/app-fails exists.
if (String(val('--system-prompt') || '').startsWith('You help a person put a small app on their Board')) {
  let asked = '';
  process.stdin.on('data', (c) => { asked += c; });
  process.stdin.on('end', () => {
    const at = `${Date.now()}-${process.pid}`;
    fs.writeFileSync(path.join(OUT, `app-${at}.txt`), asked);
    if (has('app-fails')) { console.error('overloaded'); process.exit(1); }
    let answer = '{"title":"","questions":[]}';
    try { answer = fs.readFileSync(path.join(OUT, 'app-questions.txt'), 'utf8'); } catch { /* none */ }
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: answer, session_id: `app-${at}`, usage: { input_tokens: 300, output_tokens: 10 } }));
    process.exit(0);
  });
  return;
}
// The Chief's help with a company's setup (lib/company-chief.js, #670), told by its own system prompt: no run. It
// writes what it was asked to $FAKE_OUT/company-<n>.txt and answers $FAKE_OUT/company.txt (or "No."), or fails when
// $FAKE_OUT/company-fails exists.
if (String(val('--system-prompt') || '').startsWith('You help a person set up')) {
  let asked = '';
  process.stdin.on('data', (c) => { asked += c; });
  process.stdin.on('end', () => {
    const at = `${Date.now()}-${process.pid}`;
    fs.writeFileSync(path.join(OUT, `company-${at}.txt`), asked);
    if (has('company-fails')) { console.error('overloaded'); process.exit(1); }
    let answer = 'No.';
    try { answer = fs.readFileSync(path.join(OUT, 'company.txt'), 'utf8'); } catch { /* no answer */ }
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: answer, session_id: `company-${at}`, usage: { input_tokens: 300, output_tokens: 10 } }));
    process.exit(0);
  });
  return;
}
// A replay's judge (lib/replay.js, ADR 101), told by its own system prompt: no run. It writes what it was asked to
// $FAKE_OUT/judge-<n>.txt and picks the reply that holds the text of $FAKE_OUT/judge-picks.txt (or neither).
if (String(val('--system-prompt') || '').startsWith('You compare two replies')) {
  let asked = '';
  process.stdin.on('data', (c) => { asked += c; });
  process.stdin.on('end', () => {
    const at = `${Date.now()}-${process.pid}`;
    fs.writeFileSync(path.join(OUT, `judge-${at}.txt`), asked);
    let pick = '';
    try { pick = fs.readFileSync(path.join(OUT, 'judge-picks.txt'), 'utf8').trim(); } catch { /* neither */ }
    const reply = (k) => (asked.match(new RegExp(`<reply-${k}>([\\s\\S]*?)</reply-${k}>`)) || [])[1] || '';
    const better = !pick ? 0 : reply(1).includes(pick) ? 1 : reply(2).includes(pick) ? 2 : 0;
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify({ better, why: 'fake' }), session_id: `judge-${at}`, usage: { input_tokens: 300, output_tokens: 10 } }));
    process.exit(0);
  });
  return;
}
let mcp = { mcpServers: {} };
try { const mc = val('--mcp-config'); mcp = JSON.parse(mc.trim().startsWith('{') ? mc : fs.readFileSync(mc, 'utf8')); } catch { /* none */ }
// system: the appended prompt, read now from its file: botdot removes the file when the run has ended.
const rec = { n, who, args, self: mcp.mcpServers.self || null, botdot: mcp.mcpServers.botdot || null, connectors: mcp.mcpServers.connectors || null, remote: mcp.mcpServers.remote || null, vault: mcp.mcpServers.vault || null, computer: mcp.mcpServers.computer || null, system: promptFile === null ? val('--append-system-prompt') : fs.readFileSync(promptFile, 'utf8'), stdin: '', at: Date.now() };
// What a secret must not be in (ADR 266): the whole MCP config as written, and the environment this process was started with.
try { const mc = val('--mcp-config'); rec.mcpText = mc.trim().startsWith('{') ? mc : fs.readFileSync(mc, 'utf8'); } catch { rec.mcpText = ''; }
rec.envText = JSON.stringify(process.env);
if (promptFile !== null) { const st = fs.statSync(promptFile); rec.promptFile = { path: promptFile, mode: st.mode & 0o777, uid: st.uid }; }
// The settings it was given (--settings, a private file): botdot's hook for a steered message (ADR 040), and that file's mode.
const settingsArg = val('--settings');
if (settingsArg) { try { rec.settings = JSON.parse(fs.readFileSync(settingsArg, 'utf8')); rec.settingsMode = fs.statSync(settingsArg).mode & 0o777; } catch { rec.settings = null; } }
rec.env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('CLAUDE_CODE_'))); // Claude Code's own switches
rec.git = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(GIT_|SSH_AUTH_SOCK$|BOTDOT_)/.test(k))); // where git stops, whose identity it has and how it signs in (ADR 090)
rec.apiKey = process.env.ANTHROPIC_API_KEY || null; // the Anthropic API key it runs on, in API-key mode only (#35)
rec.anthropic = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^ANTHROPIC_/.test(k))); // where it sends its requests and with what, on another provider (ADR 255)
rec.uid = process.getuid?.();
rec.cwd = process.cwd();
rec.path = process.env.PATH; // where its commands are looked for (a bot's installed tools come first)
// The skills of the plugins it was given (each --plugin-dir), as Claude Code lists them when it starts: "<plugin>:<skill>".
let skills = [];
const pluginDirs = args.flatMap((a, i) => (a === '--plugin-dir' ? [args[i + 1]] : []));
for (const dir of pluginDirs) {
  try {
    const plugin = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8'));
    rec.pluginReadable = rec.pluginReadable !== false;
    skills.push(...fs.readdirSync(path.join(dir, 'skills')).filter((name) => fs.existsSync(path.join(dir, 'skills', name, 'SKILL.md'))).map((name) => `${plugin.name}:${name}`));
  } catch { rec.pluginReadable = false; }
}
skills.sort();
rec.skills = skills;
rec.keyNames = Object.keys(process.env).filter((k) => /_KEY$/i.test(k));
rec.procKeyNames = process.platform === 'linux' ? fs.readFileSync('/proc/self/environ', 'utf8').split('\0').map((v) => v.split('=')[0]).filter((k) => /_KEY$/i.test(k)) : [];
const save = () => fs.writeFileSync(path.join(OUT, `run-${n}.json`), JSON.stringify(rec));
// A session to go on in that Claude Code does not have (ADR 166): $FAKE_OUT/no-session.
if (val('--resume') && fs.existsSync(path.join(OUT, 'no-session'))) {
  rec.stdin = fs.readFileSync(0, 'utf8');
  save();
  process.stderr.write(`No conversation found with session ID: ${val('--resume')}\n`);
  process.exit(1);
}
console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: SID, model: 'fake-model', skills }));

// A run whose server is gone (killed, or its test over) has nobody to answer: it ends, rather than hold for hours.
const parent = process.ppid;
setInterval(() => { if (process.ppid !== parent) process.exit(1); }, 50).unref();

let finished = false;
const finish = () => {
  if (finished) return;
  finished = true;
  try { process.stderr.write(fs.readFileSync(path.join(OUT, own('fail', '.txt')), 'utf8')); process.exit(1); } catch { /* it succeeds */ }
  if (fs.existsSync(path.join(OUT, 'no-result'))) process.exit(0); // like a Claude Code whose output botdot can't read
  let result = 'Done.';
  try { result = fs.readFileSync(path.join(OUT, own('result', '.txt')), 'utf8'); } catch { /* the default */ }
  // A run that has the library skill <name> answers $FAKE_OUT/result-with-<name>.txt when there is one (a replay's candidate, ADR 101).
  for (const k of skills) { try { result = fs.readFileSync(path.join(OUT, `result-with-${k.replace(/^[^:]*:/, '')}.txt`), 'utf8'); break; } catch { /* not this one */ } }
  // A run whose instructions hold a key of $FAKE_OUT/result-if-told.json answers its value (a replay's proposed main assignment, #596).
  try { for (const [told, reply] of Object.entries(JSON.parse(fs.readFileSync(path.join(OUT, 'result-if-told.json'), 'utf8')))) if (String(rec.system || '').includes(told)) { result = reply; break; } } catch { /* none */ }
  let denials = []; // the tools its settings refused, as Claude Code reports them: $FAKE_OUT/denials.json
  try { denials = JSON.parse(fs.readFileSync(path.join(OUT, 'denials.json'), 'utf8')); } catch { /* none */ }
  let failed = null;
  try { failed = fs.readFileSync(path.join(OUT, 'error-result.txt'), 'utf8'); } catch { /* it succeeds */ }
  // $FAKE_OUT/error-result-once.txt: the same, for this run only (the file goes with it).
  try { failed = fs.readFileSync(path.join(OUT, 'error-result-once.txt'), 'utf8'); fs.rmSync(path.join(OUT, 'error-result-once.txt')); } catch { /* none */ }
  // A refused tool asks nobody by itself (#279): like a bot that follows its prompt, this one asks the owner for each
  // permission it was refused with ask_permission, once, before it ends; not while $FAKE_OUT/no-ask exists.
  // Its tool calls first, through the PreToolUse hooks its settings name, as Claude Code runs them (ADR 067).
  const hooked = replayShell().then(preToolHooks);
  const asked = hooked.then(() => (denials.length && !fs.existsSync(path.join(OUT, 'no-ask')) ? askFor(denials) : undefined));
  const end = () => {
    // While $FAKE_OUT/background exists, it leaves a command running (Bash run_in_background), as Claude Code 2.1.310+
    // does when told not to sleep (#641): a first result that only says it waits, then, once the task is told as ended
    // ($FAKE_OUT/background-ms.txt ms later, default 300), a second turn whose result is the reply.
    // While $FAKE_OUT/helper.json exists, it starts a background helper as Claude Code 2.1.332 reports one (#1802): the
    // Agent call, system/task_started, a first result that only says it waits, then task_updated lines, task_notification
    // and a second result with the reply. Its fields: ms (how long the task runs, default 300), until (a file of $FAKE_OUT that ends it instead, once it exists), every (ms between
    // task_updated lines, none by default), status (of the notification, default "completed"), tool (false: no Agent call
    // before task_started, as for a kind of task botdot does not know by its tool name), notified (false: no
    // task_notification at all), deferred (as Claude Code 2.1.331 writes a run, #1815: `helpers` Agent calls with no
    // run_in_background, backgrounded by Claude Code itself; the text of a first turn and no result for it; then, `ms`
    // after each other, a task_notification, a top-level system/init and a short turn of its own, the last with the reply
    // ($FAKE_OUT/result.txt); and then ONE result, with the first turn's text, result_index 0 and that turn's duration).
    if (has('helper.json') && !end.waited) {
      end.waited = true;
      const o = JSON.parse(fs.readFileSync(path.join(OUT, 'helper.json'), 'utf8'));
      const line = (ev) => console.log(JSON.stringify({ session_id: SID, ...ev }));
      if (o.deferred) {
        const ids = Array.from({ length: o.helpers || 2 }, (_, i) => i + 1);
        const turn = (id, text) => line({ type: 'assistant', parent_tool_use_id: null, message: { id, content: [{ type: 'text', text }] } });
        for (const i of ids) {
          line({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_first', content: [{ type: 'tool_use', id: `toolu_ag${i}`, name: 'Agent', input: { description: `part ${i}`, prompt: 'check it' } }] } });
          line({ type: 'system', subtype: 'task_started', task_id: `h${i}`, tool_use_id: `toolu_ag${i}`, task_type: 'local_agent', is_backgrounded: true });
        }
        turn('msg_first', 'I will come back with the verdict.');
        line({ type: 'assistant', parent_tool_use_id: 'toolu_ag1', message: { id: 'msg_child', content: [{ type: 'text', text: 'A helper says: all fine.' }] } }); // a helper's own words are not the reply
        let step = 0;
        const next = () => {
          const i = ids[step++];
          line({ type: 'system', subtype: 'task_notification', task_id: `h${i}`, tool_use_id: `toolu_ag${i}`, status: 'completed', summary: `part ${i}` });
          line({ type: 'system', subtype: 'init', model: 'fake-model' });
          if (step < ids.length) { turn(`msg_turn${step}`, `Part ${i} is done. Waiting for the others.`); setTimeout(next, o.ms || 300); return; }
          turn('msg_last', result);
          line({ type: 'result', subtype: 'success', is_error: false, result: 'I will come back with the verdict.', total_cost_usd: 0.01, usage: USAGE, num_turns: 9, duration_ms: 5, result_index: 0, begun_message_ids: ['msg_first'] });
          const gone = () => { if (!fs.existsSync(path.join(OUT, 'linger'))) process.exit(0); };
          gone();
          setInterval(gone, 20);
        };
        setTimeout(next, o.ms || 300);
        return;
      }
      if (o.tool !== false) line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_ag1', name: 'Agent', input: { description: 'review', prompt: 'review it', run_in_background: true } }] } });
      line({ type: 'system', subtype: 'task_started', task_id: 'a1b2c3', tool_use_id: 'toolu_ag1', task_type: 'local_agent', description: 'review' });
      line({ type: 'result', subtype: 'success', is_error: false, result: 'Four reviewers are auditing it; I will merge their findings.', total_cost_usd: 0.01, usage: USAGE, num_turns: 1, duration_ms: 5 });
      if (o.every) setInterval(() => line({ type: 'system', subtype: 'task_updated', task_id: 'a1b2c3', patch: { status: 'running' } }), o.every).unref();
      const ended = () => {
        line({ type: 'system', subtype: 'task_updated', task_id: 'a1b2c3', patch: { status: o.status || 'completed' } });
        if (o.notified !== false) line({ type: 'system', subtype: 'task_notification', task_id: 'a1b2c3', tool_use_id: 'toolu_ag1', status: o.status || 'completed', summary: 'review' });
        end();
      };
      if (o.until) { const look = setInterval(() => { if (has(o.until)) { clearInterval(look); ended(); } }, 20); } else setTimeout(ended, o.ms || 300);
      return;
    }
    if (has('background') && !end.waited) {
      end.waited = true;
      console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'bg1', name: 'Bash', input: { command: 'until test -e ready; do sleep 2; done', run_in_background: true } }] } }));
      console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'I will reply once it is ready.', session_id: SID, total_cost_usd: 0.01, usage: USAGE, num_turns: 1, duration_ms: 5 }));
      setTimeout(() => { console.log(JSON.stringify({ type: 'system', subtype: 'task_notification', task_id: 'bg1', status: 'completed' })); end(); }, Number(has('background-ms.txt') ? fs.readFileSync(path.join(OUT, 'background-ms.txt'), 'utf8') : 300));
      return;
    }
    console.log(JSON.stringify(failed === null
      ? { type: 'result', subtype: 'success', is_error: false, result, session_id: SID, total_cost_usd: 0.01, usage: USAGE, num_turns: 1, duration_ms: 5, permission_denials: denials }
      : { type: 'result', subtype: 'success', is_error: true, result: failed, session_id: SID, total_cost_usd: 0.01, usage: USAGE, num_turns: 1, duration_ms: 5 }));
    const gone = () => { if (!fs.existsSync(path.join(OUT, 'linger'))) process.exit(failed === null ? 0 : 1); };
    gone();
    setInterval(gone, 20);
  };
  let stream = null;
  try { stream = JSON.parse(fs.readFileSync(path.join(OUT, own('stream', '.json')), 'utf8')); } catch { /* the reply comes whole */ }
  asked.then(() => (stream ? streamed(stream, result, end) : end()));
};
// A replay's run_shell (lib/replay-computer-mcp.js, ADR 104): with $FAKE_OUT/replay-command.txt, a run that has a copy
// of its computer runs that command there through botdot, as its MCP server does, and what came back is on the
// record, `replayShell`; $FAKE_OUT/replay-key.txt, when it exists, is the key it sends instead of its own.
function replayShell() {
  const env = rec.computer?.env;
  if (!env?.REPLAY_URL || !has('replay-command.txt')) return Promise.resolve();
  const key = has('replay-key.txt') ? fs.readFileSync(path.join(OUT, 'replay-key.txt'), 'utf8').trim() : env.REPLAY_KEY;
  return fetch(`${env.REPLAY_URL}/shell`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1', 'X-Replay-Key': key }, body: JSON.stringify({ command: fs.readFileSync(path.join(OUT, 'replay-command.txt'), 'utf8') }) })
    .then(async (r) => ({ status: r.status, ...(await r.json().catch(() => ({}))) }), (e) => ({ error: e.message }))
    .then((r) => { rec.replayShell = r; save(); });
}
// The tool calls of $FAKE_OUT/tool-calls.json ([{ tool_name, tool_input }]), each handed to every PreToolUse command
// hook of its settings on stdin, as Claude Code does: what each hook said is on the record, `hooks`: [{ tool, code,
// stderr }]. Exit 2 blocks the call; the fake makes no call either way.
function preToolHooks() {
  let calls = [];
  try { calls = JSON.parse(fs.readFileSync(path.join(OUT, 'tool-calls.json'), 'utf8')); } catch { return Promise.resolve(); }
  const commands = (rec.settings?.hooks?.PreToolUse || []).flatMap((m) => (m.hooks || []).filter((h) => h.type === 'command').map((h) => h.command));
  if (!commands.length) return Promise.resolve();
  rec.hooks = [];
  const one = (command, call) => new Promise((resolve) => {
    const child = require('child_process').spawn('sh', ['-c', command], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('close', (code) => { rec.hooks.push({ tool: call.tool_name, code, stderr: stderr.trim() }); save(); resolve(); });
    child.stdin.end(JSON.stringify({ hook_event_name: 'PreToolUse', ...call }));
  });
  return calls.reduce((p, call) => p.then(() => commands.reduce((q, c) => q.then(() => one(c, call)), Promise.resolve())), Promise.resolve());
}
// What a bot's ask_permission sends for the tools it was refused (lib/self-mcp.js): one ask per permission, with what
// it tried as its reason. What botdot refuses (asked lately, declined this week) the bot is told, and it goes on.
const PERMISSION_OF = { Bash: 'commands', Edit: 'files', Write: 'files', MultiEdit: 'files', NotebookEdit: 'files', WebSearch: 'web', WebFetch: 'web', Agent: 'helpers', Task: 'helpers' };
async function askFor(denials) {
  const env = rec.self?.env;
  if (!env?.SELF_URL || !env.RUN_TOKEN || env.SELF_CAN_EDIT === '0') return; // not in the memory review, which keeps to its tools
  const seen = new Set();
  for (const d of denials) {
    // A stand-in for an ask that is not a permission (every bot has the web and files, ADR 192, and helpers are given
    // at once): 'Override' asks to lift one of its rules for one action, as ask_override does.
    if (d.tool_name === 'Override') {
      try {
        await fetch(`${env.SELF_URL}/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1', 'X-Run-Token': env.RUN_TOKEN }, body: JSON.stringify({ kind: 'override', ...d.tool_input }) });
      } catch { /* botdot is gone */ }
      continue;
    }
    const permission = PERMISSION_OF[d.tool_name];
    if (!permission || seen.has(permission)) continue;
    seen.add(permission);
    const what = d.tool_input?.description || d.tool_input?.command || d.tool_input?.url || d.tool_input?.query || d.tool_input?.file_path || '';
    const reason = what ? `It tried to: ${String(what).replace(/\s+/g, ' ').slice(0, 200)}` : '';
    try {
      await fetch(`${env.SELF_URL}/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1', 'X-Run-Token': env.RUN_TOKEN }, body: JSON.stringify({ kind: 'permission', permission, reason }) });
    } catch { /* botdot is gone */ }
  }
}
// A reply written as Claude Code writes it with --include-partial-messages, while $FAKE_OUT/stream.json (or
// stream-<Bot>.json) exists: { chunk, everyMs, before: [text, …], partial, pauseAfter, endMs }. Each text of `before` is a
// message of its own that a tool call (Bash) follows, then the reply is a message whose text comes in `text_delta`s of
// `chunk` characters, `everyMs` apart, and ends its turn; each message then comes whole (`assistant`), as Claude Code
// sends it too. partial: false leaves the partial lines out (a Claude Code without the flag); after `pauseAfter`
// deltas the reply waits while $FAKE_OUT/stream-hold exists, and its result line comes `endMs` after its last line.
// The partial lines come only when botdot asked for them.
function streamed({ chunk = 8, everyMs = 20, before = [], partial = true, pauseAfter = -1, endMs = 250 }, reply, end) {
  const partials = partial && args.includes('--include-partial-messages');
  const line = (ev) => console.log(JSON.stringify({ ...ev, session_id: SID, parent_tool_use_id: null }));
  const say = (event) => { if (partials) line({ type: 'stream_event', event, uuid: crypto.randomUUID() }); };
  const steps = []; // what is written, in order: [what, how long to wait before it]; 'pause' waits for stream-hold
  const message = (text, tool) => {
    steps.push([() => say({ type: 'message_start', message: { role: 'assistant', content: [] } })]);
    steps.push([() => say({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })]);
    for (let i = 0; i < text.length; i += chunk) {
      const piece = text.slice(i, i + chunk);
      steps.push([() => say({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } }), everyMs]);
      if (!tool && i / chunk + 1 === pauseAfter) steps.push(['pause']);
    }
    steps.push([() => say({ type: 'content_block_stop', index: 0 })]);
    const content = [{ type: 'text', text }];
    if (tool) {
      steps.push([() => say({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: tool, name: 'Bash', input: {} } })]);
      steps.push([() => say({ type: 'content_block_stop', index: 1 })]);
      content.push({ type: 'tool_use', id: tool, name: 'Bash', input: { command: 'true' } });
    }
    steps.push([() => say({ type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn' } })]);
    steps.push([() => say({ type: 'message_stop' })]);
    steps.push([() => line({ type: 'assistant', message: { role: 'assistant', content } })]);
    if (tool) steps.push([() => line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content: '' }] } })]);
  };
  before.forEach((text, i) => message(text, `tool-${i}`));
  message(reply, null);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    for (const [step, ms = 0] of steps) {
      if (step === 'pause') { while (fs.existsSync(path.join(OUT, 'stream-hold'))) await wait(20); continue; }
      if (ms) await wait(ms);
      step();
    }
    await wait(endMs);
    end();
  })();
}
const released = () => !(fs.existsSync(path.join(OUT, 'hold')) || (who && fs.existsSync(path.join(OUT, `hold-${who}`)))) || fs.existsSync(path.join(OUT, `done-${n}`));
// The record is written once the whole prompt is in, so a test never sees a run with its stdin missing.
process.stdin.on('data', (c) => { rec.stdin += c; });
process.stdin.on('end', () => {
  save();
  // While $FAKE_OUT/stderr-noise exists a run writes a line to stderr first, as Claude Code may before it is ended.
  if (fs.existsSync(path.join(OUT, 'stderr-noise'))) process.stderr.write('Warning: the connection is slow\n');
  // Optional tool events, emitted before a held reply finishes.
  const eventsFile = path.join(OUT, 'events.json');
  if (fs.existsSync(eventsFile)) {
    for (const event of JSON.parse(fs.readFileSync(eventsFile, 'utf8'))) console.log(JSON.stringify(event));
  }
  let emitted = 0;
  const t = setInterval(() => {
    // Asked before the events are read: a test writes them and then lets the run go, and both may come in between.
    const ends = released();
    // Per-process append-only events let tests advance a held tool through its lifecycle.
    try {
      const events = JSON.parse(fs.readFileSync(path.join(OUT, `events-${n}.json`), 'utf8'));
      for (; emitted < events.length; emitted++) console.log(JSON.stringify(events[emitted]));
    } catch { /* no events yet */ }
    // While $FAKE_OUT/beat exists a held run says it is thinking, as Claude Code does while a model thinks (#2248).
    if (fs.existsSync(path.join(OUT, 'beat'))) console.log(JSON.stringify({ type: 'system', subtype: 'thinking_tokens', estimated_tokens: emitted }));
    if (ends) { clearInterval(t); finish(); }
  }, 50);
});
// While $FAKE_OUT/ignore-term exists a run does not end when asked to (SIGTERM), and says that it was asked in term-<n>: botdot
// has to kill it.
process.on('SIGTERM', () => { if (!fs.existsSync(path.join(OUT, 'ignore-term'))) process.exit(143); fs.writeFileSync(path.join(OUT, `term-${n}`), ''); });
