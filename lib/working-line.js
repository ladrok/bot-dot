// The words for a step of work, decided once (CONTEXT.md, "Working line"; docs/api.md, "The working line").
//
// A step goes in: a tool call of a bot or of the Chief of Staff ({ tool, input }), a phase ({ phase: 'computer' }: the bot's computer starts) or
// a job that runs ({ job: <its name> }). One short plain line comes out ("Reading nytimes.com"), or null for a
// step that has no words: the line then stays as it was.
//
// A line is plain text, cut here: a host name and not a whole address, a file's name and not its path, a
// command's description in the bot's own words (#232) or its tool's kind, never the command, and never what was
// typed, searched for or sent. No app tidies it.
//
// The same file holds the words a step has once it is done ("read https://…"), for the index of past runs and
// for the simple form of a run's stream, and the pace a line changes at.
const path = require('path');
const i18n = require('./i18n');
const { CHIEF, BOT } = require('./tool-facts'); // the words of the Chief's own tools and of a bot's

const MAX = 80; // the words of a step, in characters. An opening line passes as it was read: up to 120 (opening-line.js)
const OPENER_MAX = 120; // so a working line is at most this long
const EVERY_MS = Number(process.env.BOT_DOT_LINE_EVERY_MS) > 0 ? Number(process.env.BOT_DOT_LINE_EVERY_MS) : 1000; // a test sets it short

// A piece of a line that came from outside (a name, a host): on one line, without what is not text, cut.
const piece = (t, n) => {
  if (typeof t !== 'string') return '';
  const flat = [...t.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()];
  return flat.slice(0, n).join('').trim(); // no ellipsis: the apps draw their own after a line
};
// The host of a web address, without "www." and without the name or password an address may hold; '' for
// anything that is not one.
function hostOf(u) {
  try {
    const url = new URL(String(u));
    return /^https?:$/.test(url.protocol) ? piece(url.hostname.replace(/^www\./, ''), 60) : '';
  } catch { return ''; }
}
// A file's name, without the folders it is in.
const fileOf = (p) => (typeof p === 'string' ? piece(path.basename(p.replace(/\\/g, '/')), 40) : '');
// A name made of letters, digits and a few signs (a skill, a connected app): '' when it is anything else.
const nameOf = (t, n = 40) => (typeof t === 'string' && /^[\p{L}\p{N} _.:-]+$/u.test(t.trim()) ? piece(t, n) : '');

// A command step: the bot's own description of it, cut (in the owner's language: the bot's prompt asks for it), else
// the tool's own phrase.
//
// Every phrase below is English, said in the account's language (ADR 108, `lang`): a fixed one through i18n.said,
// one with a name in it through i18n.tr. The Chief and the bots never read these lines.
const told = (i, kind, lang) => piece(i.description, MAX) || i18n.said(lang, kind);

const COMPUTER = {
  open_browser: (i, lang) => (hostOf(i.url) ? i18n.tr(lang, 'Opening {host}', { host: hostOf(i.url) }) : i18n.said(lang, 'Opening the browser')),
  browser_goto: (i, lang) => (hostOf(i.url) ? i18n.tr(lang, 'Opening {host}', { host: hostOf(i.url) }) : i18n.said(lang, 'Opening a page')),
  type_login: (i, lang) => i18n.said(lang, 'Signing in with a saved login'),
  type_card: (i, lang) => i18n.said(lang, 'Paying with a saved card'),
  type_identity: (i, lang) => i18n.said(lang, 'Filling in a form'),
  run_shell: (i, lang) => told(i, 'Working on its computer', lang),
  run_with_login: (i, lang) => told(i, 'Running a command with a saved login', lang),
  run_with_ssh_key: (i, lang) => told(i, 'Running a command with a saved SSH key', lang),
  run_with_file: (i, lang) => told(i, 'Running a command with a saved file', lang),
  place_secret_file: (i, lang) => i18n.said(lang, 'Keeping a saved secret in a file'),
  start_program: (i, lang) => told(i, 'Starting a program on its computer', lang),
  screenshot: (i, lang) => i18n.said(lang, 'Looking at its screen'), click: (i, lang) => i18n.said(lang, 'Clicking'), type_text: (i, lang) => i18n.said(lang, 'Typing'), press_keys: (i, lang) => i18n.said(lang, 'Pressing keys'), scroll: (i, lang) => i18n.said(lang, 'Scrolling'),
  read_file: (i, lang) => i18n.said(lang, 'Reading a file on its computer'), write_file: (i, lang) => i18n.said(lang, 'Saving a file on its computer'), publish_interactive_page: (i, lang) => i18n.said(lang, 'Publishing a page'), start_interactive_page: (i, lang) => i18n.said(lang, 'Starting a page'),
};
const TOOLS = {
  WebFetch: (i, lang) => (hostOf(i.url) ? i18n.tr(lang, 'Reading {host}', { host: hostOf(i.url) }) : i18n.said(lang, 'Reading a web page')),
  WebSearch: (i, lang) => i18n.said(lang, 'Searching the web'),
  Bash: (i, lang) => told(i, 'Running a command', lang),
  Read: (i, lang) => (fileOf(i.file_path) ? i18n.tr(lang, 'Reading {file}', { file: fileOf(i.file_path) }) : i18n.said(lang, 'Reading a file')),
  Write: (i, lang) => (fileOf(i.file_path) ? i18n.tr(lang, 'Writing {file}', { file: fileOf(i.file_path) }) : i18n.said(lang, 'Writing a file')),
  Edit: (i, lang) => (fileOf(i.file_path) ? i18n.tr(lang, 'Changing {file}', { file: fileOf(i.file_path) }) : i18n.said(lang, 'Changing a file')),
  MultiEdit: (i, lang) => TOOLS.Edit(i, lang),
  NotebookEdit: (i, lang) => TOOLS.Edit({ file_path: i.notebook_path }, lang),
  Grep: (i, lang) => i18n.said(lang, 'Looking through its files'), Glob: (i, lang) => i18n.said(lang, 'Looking through its files'), LS: (i, lang) => i18n.said(lang, 'Looking through its files'),
  Task: (i, lang) => i18n.said(lang, 'Asking a helper'), Agent: (i, lang) => i18n.said(lang, 'Asking a helper'),
  Skill: (i, lang) => { const s = nameOf(String(i.skill || '').replace(/^botdot:/, '')); return s ? i18n.tr(lang, 'Using the skill {skill}', { skill: s }) : i18n.said(lang, 'Using a skill'); },
  mcp__vault__request_login: (i, lang) => i18n.said(lang, 'Asking you for a login'),
  mcp__vault__api_request: (i, lang) => (hostOf(i.url) ? i18n.tr(lang, 'Checking {host}', { host: hostOf(i.url) }) : i18n.said(lang, 'Checking a website')),
  mcp__connectors__connector_run: (i, lang) => (nameOf(i.app) ? i18n.tr(lang, 'Using {app}', { app: nameOf(i.app) }) : i18n.said(lang, 'Using a connected app')),
};
function workspaceStep(tool, input) {
  input ||= {};
  if (tool === 'mcp__workspace__read_file') return ['Read', { file_path: input.path }];
  if (tool === 'mcp__workspace__write_file') return ['Write', { file_path: input.path }];
  if (tool === 'mcp__workspace__list_files') return ['LS', input];
  if (tool === 'mcp__workspace__run_command') return ['Bash', input];
  if (tool === 'mcp__workspace__read_skill') return ['Skill', { skill: input.name }];
  return [tool, input];
}
const KINDS = [[/^mcp__computer__/, 'Using its computer'], [/^mcp__vault__/, 'Using a saved login'], [/^mcp__connectors__/, 'Using a connected app'], [/^mcp__remote__/, "Using one of your MCP servers"], [/^mcp__self__/, 'Looking after its notes and jobs']];

// The line of a tool call, or null. who(to): the name of the bot a message goes to, or '' (the caller knows the
// bots). whose(runId): the name of the bot whose run the Chief waits for, or ''. lang: the language it is said in.
function toolWords(tool, input, who, whose, lang) {
  if (typeof tool !== 'string') return null;
  const i = input && typeof input === 'object' ? input : {};
  if (tool === 'mcp__botdot__wait_for_run') {
    const name = piece(typeof whose === 'function' && typeof i.runId === 'string' ? whose(i.runId) : '', 40);
    if (name) return i18n.tr(lang, 'Waiting for {name}', { name });
  }
  if (tool.startsWith('mcp__botdot__')) return Object.hasOwn(CHIEF, tool.slice(13)) ? i18n.said(lang, CHIEF[tool.slice(13)].line) : null;
  if (tool === 'mcp__self__message_bot' || tool === 'mcp__self__ask_bot') {
    const name = piece(typeof who === 'function' ? who(i.to) : '', 40);
    if (name) return i18n.tr(lang, 'Messaging {name}', { name });
  }
  if (tool.startsWith('mcp__computer__') && Object.hasOwn(COMPUTER, tool.slice(15))) return COMPUTER[tool.slice(15)](i, lang);
  if (tool.startsWith('mcp__self__') && Object.hasOwn(BOT, tool.slice(11))) return i18n.said(lang, BOT[tool.slice(11)]);
  const [name, args] = workspaceStep(tool, i);
  if (Object.hasOwn(TOOLS, name)) return TOOLS[name](args, lang);
  const kind = KINDS.find(([re]) => re.test(tool))?.[1];
  return kind ? i18n.said(lang, kind) : null; // a tool nobody knows, or Claude Code's own housekeeping: no words
}

// A step in, one short plain line or null out.
//   { tool, input }       a tool call
//   { phase: 'computer' } the bot's computer starts
//   { phase: 'retry' }    Claude Code waits to ask Claude's busy servers again (its system/api_retry, #1095)
//   { job: 'Disk check' } a job runs
// who, whose: see toolWords. lang: the account's language (ADR 108), English when not given.
function words(step, { who, whose, lang = 'en' } = {}) {
  if (!step || typeof step !== 'object') return null;
  const said = step.phase === 'computer' ? i18n.said(lang, 'Starting its computer')
    : step.phase === 'retry' ? i18n.said(lang, "Waiting for Claude's servers")
    : typeof step.job === 'string' ? (piece(step.job, 60) ? i18n.tr(lang, 'Running {job}', { job: piece(step.job, 60) }) : null)
      : toolWords(step.tool, step.input, who, whose, lang);
  return said ? piece(said, MAX) || null : null;
}

// ---------- the spoken form (ADR 328, "What is said while it works") ----------

// The line of a working bot is a label in the third person ("Saving a file on its computer"). A voice conversation says it
// as the bot would, in the first person ("Saving a file on my computer."), and only when the line is one of the fixed
// phrases above: a line with a name in it (a host, a file, a teammate, a job), the bot's own description of a command and
// its opening line are never said aloud, so no name goes out to the speech service. A phrase that says "its" has its
// spoken form here; one that does not is said as it reads. The English is a key of the dictionary like any other
// (ADR 108): each is given its text in every language, and said(lang, ·) makes it.
const SPOKEN = {
  'Working on its computer': 'Working on my computer', 'Starting a program on its computer': 'Starting a program on my computer',
  'Looking at its screen': 'Looking at my screen', 'Reading a file on its computer': 'Reading a file on my computer', 'Saving a file on its computer': 'Saving a file on my computer',
  'Starting its computer': 'Starting my computer', 'Using its computer': 'Using my computer', 'Checking its computer': 'Checking my computer',
  'Looking through its files': 'Looking through my files', 'Looking through its memory': 'Looking through my memory', 'Looking after its notes and jobs': 'Looking after my notes and jobs',
  'Looking at its jobs': 'Looking at my jobs', 'Looking at its other runs': 'Looking at my other runs', 'Looking at its reminders': 'Looking at my reminders', 'Looking at its watches': 'Looking at my watches', 'Looking at its teammates': 'Looking at my teammates',
  'Proposing a change to itself': 'Proposing a change to myself', 'Changing its name': 'Changing my name', 'Checking its jobs': 'Checking my jobs',
  'Setting up a job of its own': 'Setting up a job of my own', 'Changing a job of its own': 'Changing a job of my own', 'Removing a job of its own': 'Removing a job of my own', 'Starting a job of its own': 'Starting a job of my own',
};
const ENDS = { ja: '。', 'zh-Hans': '。' };
const sentence = (t, lang) => (/[.!?…。！？]$/u.test(t) ? t : `${t}${ENDS[lang] || '.'}`);

// Every phrase of the tables that has no name or description in it, in English: what a step without them reads.
let fixedSet = null;
const fixedPhrases = () => (fixedSet ||= new Set([...TOOL_NAMES.map((tool) => words({ tool, input: {} })), words({ phase: 'computer' }), words({ phase: 'retry' })].filter(Boolean)));

// The line of a step, and how it is said aloud: { text, spoken }. `spoken` is null for a line that is not a fixed phrase.
function wording(step, opts = {}) {
  const text = words(step, opts);
  if (!text) return { text: null, spoken: null };
  const en = words(step, { ...opts, lang: 'en' });
  if (!en || !fixedPhrases().has(en)) return { text, spoken: null };
  const key = Object.hasOwn(SPOKEN, en) ? SPOKEN[en] : /\b(its|itself)\b/.test(en) ? null : en;
  const said = key && piece(i18n.said(opts.lang || 'en', key), MAX);
  return { text, spoken: said ? sentence(said, opts.lang) : null };
}

// No flicker: a line changes at most once in `everyMs`, and the last change always goes out. say(text) hands in
// what the line reads now; send(text) is called at once when the last change is old enough, else when it is, with
// the newest text only. A text that is the one already sent is not sent again. end(): nothing more goes out.
// now, later, cancel: the clock, for a test that does not wait.
function pacer(send, { everyMs = EVERY_MS, now = Date.now, later = setTimeout, cancel = clearTimeout } = {}) {
  let sent = null;
  let sentAt = -Infinity;
  let next = null; // what waits for its time
  let timer = null;
  let over = false;
  const go = () => {
    timer = null;
    const text = next;
    next = null;
    if (over || text === null || text === sent) return;
    sent = text;
    sentAt = now();
    send(text);
  };
  return {
    say(text) {
      if (over || typeof text !== 'string' || !text) return;
      next = text;
      if (timer !== null) return;
      const wait = sentAt + everyMs - now();
      if (wait <= 0) return go();
      timer = later(go, wait);
      timer?.unref?.();
    },
    end() { over = true; if (timer !== null) cancel(timer); timer = null; next = null; },
    // What was said so far is not the line: the change that waits is dropped and nothing is kept. Nothing is sent
    // (a line has no empty text), and the next change still waits for its second.
    forget() { if (timer !== null) cancel(timer); timer = null; next = null; sent = null; },
    sent: () => sent,
  };
}

// The working line of one run or one reply, as its work goes on. It reads, first of these that there is: the
// phase it is in, the words of its latest step that had words, its opening line, its job. (The step that comes
// with the opening line is what that line announced: who reads the run does not hand it in, see bots.js.)
// send(text, spoken): the line changed (paced, see pacer); `spoken` is how a voice says it, or null (see wording). opts: pacer's, and `who` and `lang` for words().
function follow(send, opts = {}) {
  let sentSpoken = null;
  const at = { job: null, opener: null, step: null, phase: null, stepSpoken: null, phaseSpoken: null };
  // How the text that goes out is said aloud (see wording): that of the phase or the step, never of an opening line or a job's name.
  const spokenOf = (t) => (t === at.phase ? at.phaseSpoken : t === at.step ? at.stepSpoken : null);
  const pace = pacer((text) => { sentSpoken = spokenOf(text); send(text, sentSpoken); }, opts);
  const say = () => pace.say(at.phase || at.step || at.opener || at.job || '');
  return {
    job(name) { at.job = words({ job: name }, opts); say(); },
    opener(text) { if (typeof text === 'string' && text.trim()) { at.opener = piece(text, OPENER_MAX); say(); } },
    step(tool, input) { const w = wording({ tool, input }, opts); if (w.text) { at.step = w.text; at.stepSpoken = w.spoken; say(); } },
    phase(name) { const w = name ? wording({ phase: name }, opts) : { text: null, spoken: null }; at.phase = w.text; at.phaseSpoken = w.spoken; say(); },
    // A new start of the same run (its sign-in was renewed): what the first start said is not its line. The line is
    // its job again, also for the apps: a change of the first start that still waited is dropped, and the job is
    // sent when something else was. A run that is no job's has no line again; the apps cannot be told that (a line
    // has no empty text), and need not be: bots.js starts a run again only when it took no step, so only a job's
    // name was ever sent.
    again() {
      at.opener = null; at.step = null; at.phase = null; at.stepSpoken = null; at.phaseSpoken = null;
      if (at.job) say(); else pace.forget();
    },
    end: pace.end,
    line: pace.sent, // what was sent last: what a client that comes now is given
    spoken: () => (pace.sent() === null ? null : sentSpoken), // and how it is said aloud, when it can be
  };
}

// ---------- a step that is done ----------

const clip = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const wholeHost = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

// A run step in plain words, for the index of past runs. Only the bot's own choices (where it went, what it
// searched for); clicks, screenshots and the like aren't worth recalling. These are read by the bot when it
// recalls a run and by the owner in a finished run's steps, never in the working line.
function describeStep(name, input = {}) {
  [name, input] = workspaceStep(name, input);
  const c = String(name || '').startsWith('mcp__computer__') ? name.slice(15) : null;
  if (c === 'open_browser') return `opened ${input.url ? clip(input.url, 120) : 'the browser'}`;
  if (c === 'browser_goto') return input.url ? `opened ${clip(input.url, 120)}` : null;
  if (c === 'type_login') return input.field === 'password' ? `signed in with the saved login ${clip(input.login, 60)}` : null;
  if (c === 'type_card') return input.field === 'number' ? `paid with the saved card ${clip(input.card, 40)}${input.amount ? ` (${clip(input.amount, 30)})` : ''}` : null;
  if (c === 'run_shell') return `ran a command on its computer: ${clip(input.command, 100)}`;
  if (c === 'run_with_login') return `ran a command with the saved login ${clip(input.login, 60)}: ${clip(input.command, 100)}`;
  if (c === 'run_with_ssh_key') return `ran a command with the saved SSH key ${clip(input.key, 60)}: ${clip(input.command, 100)}`;
  if (c === 'run_with_file') return `ran a command with the saved file ${clip(input.file, 60)}: ${clip(input.command, 100)}`;
  if (c === 'place_secret_file') return `kept saved secrets in the file ${clip(input.path, 100)}`;
  if (c) return null;
  if (name === 'WebFetch') return `read ${clip(input.url, 160)}`;
  if (name === 'WebSearch') return `searched the web for "${clip(input.query, 100)}"`;
  if (name === 'Bash') return input.description ? clip(input.description, 120) : `ran a command: ${clip(input.command, 80)}`;
  if (name === 'Write' || name === 'Edit' || name === 'MultiEdit') return `changed the file ${path.basename(String(input.file_path || ''))}`;
  if (name === 'Read') return `read the file ${path.basename(String(input.file_path || ''))}`;
  if (name === 'Skill') return `used the skill ${String(input.skill || '').replace(/^botdot:/, '')}`;
  if (name === 'mcp__vault__api_request') return `called ${wholeHost(input.url) || 'an API'} with the saved login ${clip(input.login, 60)}`;
  if (name === 'mcp__vault__request_login') return `asked the owner for the ${clip(input.site, 60)} login`;
  if (name === 'mcp__connectors__connector_run') return `used ${input.app}: ${String(input.action || '').toLowerCase().replace(/_/g, ' ')}`;
  if (name === 'mcp__self__add_job') return `set up the job "${clip(input.name, 60)}"`;
  return null;
}
// The same, with the two steps that name someone. label(to): the bot a message went to, as the run's steps say it.
const stepDone = (name, input, label) => (name === 'mcp__self__message_bot' ? `messaged ${label(input?.to)}`
  : name === 'mcp__self__send_to_chief' ? 'sent the Chief a suggestion' : describeStep(name, input));
// A step of the simple form of a run's stream (docs/api.md, `?simple`): every step has words there.
const GENERIC_STEP = [[/^mcp__computer__/, 'used its computer'], [/^mcp__self__/, 'looked after its notes and jobs'], [/^mcp__vault__/, 'used a saved login'], [/^mcp__connectors__/, 'used a connected app'], [/^mcp__remote__/, 'used one of the owner\'s MCP servers'], [/^(Grep|Glob|LS)$/, 'looked through its files'], [/^Task|^Agent$/, 'asked a helper']];
const simpleStep = (name, input, label) => stepDone(name, input, label) || GENERIC_STEP.find(([re]) => re.test(name))?.[1] || 'worked on it';

// Every tool with words of its own, for the test that each is said in every language.
const TOOL_NAMES = [...Object.keys(COMPUTER).map((n) => `mcp__computer__${n}`), ...Object.keys(BOT).map((n) => `mcp__self__${n}`), ...Object.keys(TOOLS), ...Object.keys(CHIEF).map((n) => `mcp__botdot__${n}`), ...KINDS.map(([re]) => `${re.source.slice(1)}x`)];

module.exports = { MAX, OPENER_MAX, EVERY_MS, words, wording, pacer, follow, describeStep, stepDone, simpleStep, TOOL_NAMES };
