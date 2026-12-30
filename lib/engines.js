// The engines that run a model's turn, behind one seam (ADR 370): Claude Code, Codex, Vibe (Mistral) and Google's Antigravity CLI.
// settings.runRoute says which engine a model runs on and with what credential; `of(route)` is that engine, and every caller (a bot's
// run, the Chief's turn, a look, a replay, a short call) asks it the same questions. Callers never name an engine: one botdot does not
// know is an error here, and never Claude by falling through.
//
// An engine:
//   appServer      botdot rebuilds the turn from its own records and hands it its tools (Codex, Vibe, agy). Claude Code keeps a session of its own.
//   pinsAccount    a connected app's card keeps the account it was made for
//   cardCarriesOn  a reply of the Chief's that a restart cut off while its card waits goes on with the owner's answer, not by itself
//   nudged         it can be handed a message at any moment of its turn, not only with a tool's result
//   staysOn        a run that began on it is never carried on by another engine (ADR 355)
//   computerTools  how the prompt names the computer's tools, where the usual words would mislead it
//   may(work)      whether it does this kind of work at all (Google's terms keep short calls and replays off agy, ADR 358)
//   problem(ask)   why this work can't start on this route now, in the owner's words, or ''
//   failed(lang)   what the owner reads of a failure it can't say more about; '' for Claude Code, whose own words say it
//   tools(ask)     how botdot's tool servers are offered to it (mcp-sessions.js group)
//   open(ask)      one turn: { start, drive, nudge, interrupt, close, driving }
//   ask(ask)       one call that only answers: a short question, or a replay with dry-run tools
//
// `work` says what is to run: { kind: 'run', routed, stopped, sideQuestion, memoryOnly } a bot's run, { kind: 'turn' } the Chief's turn,
// { kind: 'look', what } a look, a checkup or another of the Chief's own, { kind: 'aside' } a "/btw", { kind: 'replay' }, and
// { kind: 'short', what } a background call, whose `what` is how it names itself (agy-google.js feature).
//
// Claude Code's arguments differ with the work and stay with the caller, which hands over `claude`: the function that starts its process,
// or for `ask` the one that asks it. No other engine calls it.
const { tr } = require('./i18n');
const codex = require('./codex-run');
const vibe = require('./vibe-run');
const agy = require('./agy-run');
const agyGoogle = require('./agy-google');
const agyRuntime = require('./agy-runtime');
const agyTools = require('./agy-tools');
const mistral = require('./mistral-api-key');

const LOOKS = ['look', 'checkup', 'review', 'job', 'objective', 'card'];
// The Chief's looks that have tools: its memory review is a single call, which never goes through agy (ADR 358).
const AGY_LOOKS = LOOKS.filter((what) => what !== 'review');

const claude = {
  name: 'claude',
  appServer: false,
  pinsAccount: false,
  may: () => true,
  problem: ({ claude: said = '' }) => said || '',
  failed: () => '',
  tools: () => ({}),
  open: () => ({
    driving: false,
    start: ({ claude: spawn }) => spawn(),
    drive: (child, { prompt }) => { child.stdin.end(prompt); },
    nudge() {}, interrupt: () => false, close() {},
  }),
  ask: async ({ claude: run }) => run(),
};

// What the three app-server engines share: a turn's control and its end. `begin` starts the process and returns what `run` drives it with.
// The process is returned as it was started (at once, or as a promise): a caller listens to it before anything else can happen.
function session(engine, { lang }, { begin, run, onClose = () => {} }) {
  let running = null;
  let control = null;
  let closed = false;
  const take = (started) => {
    if (closed) { // stopped while it was starting
      started.close();
      started.child.on('error', () => {});
      started.child.kill('SIGTERM');
      throw new Error(engine.failed(lang));
    }
    running = started;
    return started.child;
  };
  return {
    get driving() { return !!control; },
    start(input) {
      const started = begin(input, () => control?.steer?.());
      return started?.then ? started.then(take) : take(started);
    },
    drive(child, io) { control = run(child, running, { lang, ...io }); },
    // A message was marked for this turn: an engine that takes one at any moment reads it now, the others with the next tool's result.
    nudge() { if (engine.nudged) control?.steer(); },
    interrupt: () => !!control?.interrupt(),
    close() { closed = true; onClose(); running?.close(); },
  };
}

const codexEngine = {
  name: 'codex',
  appServer: true,
  pinsAccount: false,
  nudged: true,
  may: (work) => work.kind === 'run' ? !!work.routed : work.kind !== 'look' || LOOKS.includes(work.what),
  problem({ route, lang, role = 'background', work }) {
    if (!this.may(work)) return work.kind === 'look' ? needsClaude(lang) : codex.unavailable(lang);
    return codex.problem(route, lang, role);
  },
  failed: codex.failed,
  tools: ({ room = null } = {}) => ({ codex: true, roomToken: room?.token ?? null }),
  open(ask) {
    const { identity, principal, cwd, route, role, takeSteered } = ask;
    return session(this, ask, {
      begin: ({ instructions, mcp }) => ({ ...codex.start(identity, principal, { cwd, route, lang: ask.lang, mcp, role }), instructions, mcp }),
      run: (child, { instructions, mcp }, io) => codex.drive(child, { cwd, model: route.model, effort: route.effort, instructions, mcp, takeSteered: takeSteered || undefined, ...io }),
    });
  },
  async ask({ identity, principal, cwd, route, lang, prompt, instructions, ms, role, mcp, signal }) {
    return codex.runText(identity, principal, { cwd, route, lang, prompt, instructions, ms, role, mcp, signal });
  },
};

const vibeEngine = {
  name: 'vibe',
  appServer: true,
  pinsAccount: true,
  cardCarriesOn: true,
  computerTools: 'run_shell and the computer file tools',
  may: codexEngine.may,
  problem({ route, identity, lang, work }) {
    if (work.kind === 'look' && !this.may(work)) return needsClaude(lang);
    if (!route.vibeCredential) return vibe.disconnected(route, lang);
    return this.may(work) && vibe.canRun(identity) ? '' : mistral.unavailable(lang);
  },
  failed: vibe.failed,
  tools: ({ room = null } = {}) => ({ direct: true, beforeTool: room?.before ?? null }),
  open(ask) {
    const { identity, principal, route, lang, takeSteered, includeToolOutput = false } = ask;
    const lifetime = new AbortController();
    return session(this, ask, {
      begin: ({ instructions, mcp }, steer) => vibe.start(identity, principal, {
        instructions, mcp, model: route.model, lang, signal: lifetime.signal, credential: route.vibeCredential, beforeResult: steer,
      }),
      run: (child, running, io) => vibe.drive(child, { ...running, model: route.model, includeToolOutput, takeSteered: takeSteered || undefined, ...io }),
      onClose: () => lifetime.abort(),
    });
  },
  ask: ({ identity, principal, route, lang, prompt, instructions, ms, mcp, signal }) => vibe.runText(identity, principal, { route, lang, prompt, instructions, ms, mcp, signal }),
};

const agyEngine = {
  name: 'agy',
  appServer: true,
  pinsAccount: true,
  cardCarriesOn: true,
  staysOn: true,
  may(work) {
    switch (work.kind) {
      case 'run': return !!work.routed && !work.sideQuestion && !work.memoryOnly && (!work.stopped || !!agyGoogle.modelOf(work.stopped.model));
      case 'turn': return true;
      case 'look': return AGY_LOOKS.includes(work.what);
      default: return false; // a single call with no tools of its own, and a replay: only what ADR 358 lists runs there
    }
  },
  problem({ route, identity, lang, work }) {
    if (route.pilot) return '';
    if (['short', 'replay'].includes(work.kind)) return agyGoogle.backgroundNeeds(lang, work.what);
    if (work.kind === 'look' && !this.may(work)) return agyGoogle.unavailable(lang);
    if (!route.google) return agyGoogle.disconnected(lang);
    return this.may(work) && agy.canRun(identity) && agyRuntime.accountAvailable() ? '' : agyGoogle.unavailable(lang);
  },
  failed: agy.failed,
  // It connects as Codex does. It has no call to hand it a message mid-turn: what the owner steered in is read with the result of its next tool (ADR 355).
  tools: ({ room = null, steered = null } = {}) => ({ codex: true, agy: true, roomToken: room?.token ?? null, delayMs: agy.testToolDelay(), shape: agyTools.shape, ...(steered ? { afterTool: steered } : {}) }),
  open(ask) {
    const { identity, principal, route, lang, includeToolOutput = false, onFailure } = ask;
    return session(this, ask, {
      begin: ({ instructions, mcp }) => agy.start(identity, principal, { instructions, mcp, model: route.model, lang, signIn: route.google }),
      run: (child, { cwd, instructions, offered, ready }, io) => agy.drive(child, { cwd, model: route.model, instructions, offered, ready, includeToolOutput, onFailure, ...io }),
    });
  },
  async ask({ route, identity, lang, work }) { throw new Error(this.problem({ route, identity, lang, work }) || agyGoogle.unavailable(lang)); },
};

const needsClaude = (lang) => tr(lang, 'This Chief of Staff task needs a Claude model.');

const ENGINES = { claude, codex: codexEngine, vibe: vibeEngine, agy: agyEngine };
const known = (name) => (typeof name === 'string' && Object.hasOwn(ENGINES, name) ? ENGINES[name] : null);

// The engine of a route (settings.runRoute).
function of(route) {
  const engine = known(route?.engine);
  if (!engine) throw new Error(`botdot has no engine called "${route?.engine}"`);
  return engine;
}
// The engine a run was on, by the model its record names. Ids an engine no longer offers are still its own.
function ofModel(model) {
  if (codex.selected(model)) return codexEngine;
  if (vibe.wasSelected(model)) return vibeEngine;
  return agy.wasSelected(model) ? agyEngine : claude;
}
// The engine a chat keeps by name (`sessionHome`), or null: a chat of Claude Code's names the user its session lives under.
const byName = known;
// Whether the engine a chat or a turn names rebuilds its turns from botdot's records.
const isAppServer = (name) => !!known(name)?.appServer;

// The version of the credential a route runs with, so that a change of it can end what still runs on the old one.
const credentialVersion = (route) => route.google?.version || route.vibeCredential?.version || route.customResponses?.version;

// The operator's pilot (ADR 352): the Antigravity CLI in the one bot's own chat, whatever that bot's model is. A run that carries on
// goes on where its first turn was (ADR 355). Returns the pilot's route, or null when this run is none of its.
function pilotRoute(route, { bot, identity, stopped = null, chat = false, input = {} }) {
  if (route.engine === 'agy') return null;
  const on = stopped
    ? agy.wasSelected(stopped.model) && agy.canRun(identity) && !agyGoogle.modelOf(stopped.model) && agyRuntime.available() && bot.id === agyRuntime.bot()
    : chat && agy.forChat(bot.id, identity, input);
  return on ? { engine: 'agy', connection: agy.CONNECTION, model: agyRuntime.model(), llm: { model: agy.modelId(), effort: '' }, effort: '', google: null, pilot: true } : null;
}

module.exports = { of, ofModel, byName, isAppServer, credentialVersion, pilotRoute, ENGINES };
