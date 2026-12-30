// The owner's Google sign-in for the Antigravity CLI (ADR 356): one per account, made in Setup or Models on a server with no browser.
// botdot runs `agy acp --login` with the link printed instead of opened, shows the owner Google's link, and gives the code the owner
// pastes back to that process. The token `agy` makes stays in a private folder of this account's configuration, apart from the data
// folder and its backups, and only `agy` reads it: botdot never sends it anywhere and never calls Google's APIs with it. A run works on
// a copy of the credential files (lib/agy-run.js) and the account keeps the token the run renewed. The model list and the readiness
// check come from `agy` itself, as one real turn on synthetic text.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { tr } = require('./i18n');
const { keyDir } = require('./vault');
const { httpError } = require('./routes/http');
const runtime = require('./agy-runtime');
const failure = require('./agy-failure');
const run = require('./agy-run');

const CONNECTION = 'agy-google';
const NAME = 'Google';
const PREFIX = 'agy:google:';
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const MAX_MODELS = 100;
const modelId = (name) => PREFIX + name;
const modelOf = (id) => typeof id === 'string' && id.startsWith(PREFIX) && MODEL.test(id.slice(PREFIX.length)) ? id.slice(PREFIX.length) : null;
const disconnected = (lang) => tr(lang, 'Sign in with Google or choose another model.');
const unavailable = (lang) => tr(lang, 'This work needs another model.');
// Why Google sign-in can't be offered on this server, said so that the owner can act on it (ADR 359, agy-runtime problem).
function whyNot(lang, problem = runtime.problem()) {
  switch (problem) {
    case '': return '';
    case 'root': return tr(lang, "Google sign-in doesn't work while botdot runs as root. Run botdot as an ordinary user, as the installer sets it up.");
    case 'unsupported': return tr(lang, "Google sign-in isn't available for this machine's system.");
    case 'downloading': return tr(lang, 'botdot is getting Google sign-in ready. Look again in a few minutes.');
    case 'missing': return tr(lang, "This server doesn't download what Google sign-in needs. Run botdot as the installer sets it up, or set AGY_BIN to Google's Antigravity CLI.");
    default: return tr(lang, "botdot couldn't download what Google sign-in needs. It tries again every 30 minutes and at each restart: check that this machine can reach github.com.");
  }
}
// The status of a server where Google can't be used, in place of the connection's own.
const notHere = (lang) => ({ status: 'unavailable', reason: whyNot(lang) });
// A short background call of botdot's own is never run through the Antigravity CLI (Google's terms, clause 6: it is no raw model proxy; ADR 358).
// Which one it is, in the owner's words: `what` is how that call names itself to botdot's logs. When Google is the only working connection,
// this is what the owner is told instead of a call to `agy`.
function feature(lang, what) {
  switch (what) {
    case 'who a group message is for': return tr(lang, 'Choosing who answers a group message');
    case "for the group's notes": return tr(lang, "A group's notes");
    case 'whether a note needs a run': return tr(lang, 'Checking whether a note or a call needs a run');
    case 'what a message to a busy bot is': return tr(lang, 'Sorting a message to a busy bot');
    case 'for a room turn': return tr(lang, "A bot's answer in a shared room");
    case 'to review memory': return tr(lang, 'The weekly memory review');
    case 'whether a shadow script told the same': return tr(lang, 'Checking a shadow script against the AI');
    case 'to explain an error': return tr(lang, "Explaining an app's error");
    case 'about the team': return tr(lang, "A project's team proposal");
    default: return tr(lang, 'This background work');
  }
}
const backgroundNeeds = (lang, what) => tr(lang, "{feature} can't run on your Google sign-in. It needs another connection in Models.", { feature: feature(lang, what) });
// How long a sign-in waits for the owner's code. A test shortens it.
const ATTEMPT_MS = (process.env.BOT_DOT_TEST_TICK === '1' && Number(process.env.BOT_DOT_TEST_AGY_ATTEMPT_MS)) || 10 * 60_000;
const LINK_MS = 20_000;
const CODE_MS = 60_000;
const CHECK_MS = 120_000;
const SYNTHETIC = 'Reply with OK.';
const GOOGLE_HOST = 'accounts.google.com';
// What a code is, or the page Google lands the browser on (`agy` takes either): one line, no spaces.
const CODE = /^[\w\-./~+%=]{8,2048}$/;
const CALLBACK = /^https:\/\/antigravity\.google\/oauth-callback\?[^\s]{8,4096}$/;

const random = () => crypto.randomBytes(16).toString('hex');
// A folder of this account's own that only the server's user can enter, for one sign-in, check or logout.
function privateFolder(prefix) {
  fs.mkdirSync(keyDir(), { recursive: true, mode: 0o700 });
  return fs.mkdtempSync(path.join(keyDir(), prefix));
}
const exists = (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } };

// The environment `agy` is given outside a run: its own few settings, a home of its own and (in the tests) the fake model server.
function agyEnv(home, extra = {}) {
  const gateway = run.testGateway();
  return { HOME: home, PATH: process.env.PATH || '/usr/bin:/bin', AGY_CLI_DISABLE_AUTO_UPDATE: 'true', AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', ...runtime.serviceKey(),
    ...(gateway ? { AGY_LLM_GATEWAY_URL: gateway, AGY_LLM_GATEWAY_API_KEY: 'test' } : {}), ...extra };
}
const agyArgs = (gemini, ...more) => ['acp', ...more, `--gemini-dir=${gemini}`, '--app-data-dir=antigravity-cli', '--disable-telemetry'];

// A small client of the Agent Client Protocol for what botdot does itself with `agy`: list the models, one turn, log out.
function client(child) {
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();
  let serial = 0, dead = false, text = '', sawError = '';
  const write = (message) => { if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n'); };
  const down = () => { dead = true; for (const call of pending.values()) call.reject(Error('agy connection ended')); pending.clear(); lines.close(); };
  child.stdin.on('error', () => {});
  child.once('error', down);
  child.once('close', down);
  lines.on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (!message || typeof message !== 'object') return;
    if (message.method && Object.hasOwn(message, 'id')) {
      // Nothing is asked of the owner here and nothing may run: every request of agy's is refused.
      write({ id: message.id, ...(message.method === 'session/request_permission' ? { result: { outcome: { outcome: 'cancelled' } } } : { error: { code: -32601, message: 'Method not supported' } }) });
    } else if (message.method === 'session/update') {
      const update = message.params?.update;
      if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
        if (/^\n⚠ [^\n]*\n$/u.test(update.content.text)) sawError ||= update.content.text.trim().replace(/^⚠\s*/u, '');
        else text += update.content.text;
      }
    } else if (!message.method) {
      const call = pending.get(message.id);
      if (!call) return;
      pending.delete(message.id);
      if (message.error) call.reject(Object.assign(Error('agy request failed'), { agy: String(message.error.message || '') })); else call.resolve(message.result);
    }
  });
  return {
    request(method, params, ms = 30_000) {
      if (dead) return Promise.reject(Error('agy connection ended'));
      const id = ++serial;
      const call = Promise.withResolvers();
      pending.set(id, call);
      const timer = setTimeout(() => { pending.delete(id); call.reject(Error('agy did not answer in time')); }, ms);
      write({ id, method, params });
      return call.promise.finally(() => clearTimeout(timer));
    },
    reset() { text = ''; sawError = ''; },
    reply: () => ({ text, error: sawError }),
  };
}

// The pinned executable outside a run, as the server's own user, in a folder of its own that is removed afterwards. Never as root.
async function withAgy(gemini, { args = [], ms = CHECK_MS } = {}, work) {
  if (!runtime.accountAvailable()) throw httpError(404, 'Unknown endpoint');
  const root = privateFolder('agy-run-');
  const child = spawn(runtime.bin(), agyArgs(gemini, ...args), { cwd: root, env: agyEnv(root), stdio: ['pipe', 'pipe', 'pipe'] });
  child.on('error', () => {});
  child.stderr.resume();
  const timer = setTimeout(() => child.kill('SIGKILL'), ms);
  const gone = new Promise((resolve) => child.once('close', resolve));
  try {
    const acp = client(child);
    await acp.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'botdot', version: '1' } });
    return await work(acp, root);
  } finally {
    clearTimeout(timer);
    // The folder goes only once `agy` has: it writes its log as it ends, and would make it again.
    child.stdin.end();
    const late = setTimeout(() => child.kill('SIGKILL'), 3000);
    if (child.exitCode === null && child.signalCode === null) await gone;
    clearTimeout(late);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// The models `agy` lists for the sign-in, as { id, label }: every one it offers (Gemini, Claude, GPT-OSS), none left out.
function modelsOf(session) {
  const choice = (session?.configOptions || []).find((option) => option?.id === 'model');
  const listed = choice?.options?.length ? choice.options.map((o) => ({ id: o?.value, label: o?.name }))
    : (session?.models?.availableModels || []).map((m) => ({ id: m?.modelId, label: m?.name }));
  const seen = new Set();
  return listed.filter((m) => typeof m.id === 'string' && MODEL.test(m.id) && !seen.has(m.id) && seen.add(m.id))
    .slice(0, MAX_MODELS).map((m) => ({ id: m.id, label: typeof m.label === 'string' && m.label.trim() ? m.label.trim().slice(0, 100) : m.id }));
}

const problem = (lang, why, model) => Object.assign(new Error(failure.message(lang, why, { model })), { status: 400, invalid: why.kind === 'signedOut' });
const unverified = (lang) => Object.assign(new Error(tr(lang, 'Could not verify the Google sign-in. Try again.')), { status: 502 });

// The readiness check: the runtime is there (withAgy), the model list is read, and one turn with synthetic text completes. It works
// on a copy of the sign-in, as a run does, and says the token if the turn renewed it. Returns { models, verifiedModel, token? }.
async function check(source, lang, preferred) {
  const root = privateFolder('agy-check-');
  try {
    const gemini = path.join(root, 'gemini');
    for (const dir of [gemini, path.join(gemini, 'config'), path.join(gemini, 'config', 'agents')]) fs.mkdirSync(dir, { mode: 0o700, recursive: true });
    run.copySignIn(source, gemini);
    fs.writeFileSync(path.join(gemini, 'config', 'agents', `${run.AGENT}.md`), run.AGENT_FILE, { mode: 0o600 });
    const before = run.readToken(path.join(gemini, ...run.TOKEN));
    const done = await withAgy(gemini, { args: [`--agent=${run.AGENT}`] }, async (acp, cwd) => {
      let models = [];
      let last = null;
      const tried = [];
      for (let attempt = 0; attempt < 3; attempt++) {
        const session = await acp.request('session/new', { cwd, mcpServers: [] }, 60_000);
        if (!attempt) models = modelsOf(session);
        const order = [...models].sort((a, b) => score(b.id) - score(a.id) || a.id.localeCompare(b.id));
        function score(id) { return id === preferred ? 2 : /flash|lite|mini|small|haiku/i.test(id) ? 1 : 0; }
        const model = order.find((m) => !tried.includes(m.id));
        if (!model) break;
        tried.push(model.id);
        acp.reset();
        try {
          if (session.configOptions?.find((o) => o.id === 'model')?.currentValue !== model.id) {
            await acp.request('session/set_config_option', { sessionId: session.sessionId, configId: 'model', value: model.id });
          }
          const done = await acp.request('session/prompt', { sessionId: session.sessionId, prompt: [{ type: 'text', text: SYNTHETIC }] }, 90_000);
          const { text, error } = acp.reply();
          if (done?.stopReason === 'end_turn' && !error && text.trim()) return { models, verifiedModel: model.id };
          last = failure.classify(error);
        } catch (e) { last = failure.classify(e.agy) || last; }
        // Only a failure of this model is tried on another: what is wrong with the account stops the check.
        if (last && last.kind !== 'capacity') break;
      }
      if (!models.length) throw unverified(lang);
      throw last ? problem(lang, last, tried.at(-1)) : unverified(lang);
    }).catch((e) => {
      const why = failure.classify(e.agy);
      throw e.status ? e : why ? problem(lang, why) : unverified(lang);
    });
    const after = run.readToken(path.join(gemini, ...run.TOKEN));
    return { ...done, ...(after && before && !after.equals(before) ? { token: after } : {}) };
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

function create() {
  const dir = () => path.join(keyDir(), 'agy-google');
  const file = () => path.join(keyDir(), 'agy-google.json');
  const tokenFile = () => path.join(dir(), ...run.TOKEN);
  const load = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(file(), 'utf8'));
      return Array.isArray(saved?.models) && /^[0-9a-f]{32}$/.test(saved.version || '') ? saved : null;
    } catch { return null; }
  };
  const write = (saved) => {
    fs.mkdirSync(keyDir(), { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${file()}.tmp`, JSON.stringify(saved), { mode: 0o600 });
    fs.renameSync(`${file()}.tmp`, file());
  };
  // The token only `agy` reads: replaced whole, and only while it is still the sign-in the writer started with.
  function keepToken(version, bytes) {
    const saved = load();
    if (!saved || saved.invalid || saved.version !== version || !exists(tokenFile())) return;
    try {
      fs.writeFileSync(`${tokenFile()}.tmp`, bytes, { mode: 0o600 });
      fs.renameSync(`${tokenFile()}.tmp`, tokenFile());
    } finally { fs.rmSync(`${tokenFile()}.tmp`, { force: true }); }
  }
  const usable = (saved) => !!saved && !saved.invalid && exists(tokenFile());
  let attempt = null; // the sign-in that waits for the owner's code: { root, gemini, child, link, expires, timer, closed, tried }
  let pending = Promise.resolve();
  function change(action) {
    const result = pending.then(action);
    pending = result.then(() => {}, () => {});
    return result;
  }
  function endAttempt(which = attempt) {
    if (!which) return;
    clearTimeout(which.timer);
    try { which.child.kill('SIGKILL'); } catch { /* gone already */ }
    fs.rmSync(which.root, { recursive: true, force: true });
    if (attempt === which) attempt = null;
  }
  function status() {
    const saved = load();
    const signIn = attempt?.link ? { signIn: { link: attempt.link, expiresAt: new Date(attempt.expires).toISOString() } } : {};
    if (!saved) return { status: 'disconnected', ...signIn };
    return { status: usable(saved) ? 'ready' : 'invalid', modelCount: saved.models.length, ...signIn };
  }
  async function beginSignIn(lang) {
    if (!runtime.accountAvailable()) throw httpError(404, 'Unknown endpoint');
    endAttempt();
    const root = privateFolder('agy-login-');
    const gemini = path.join(root, 'gemini');
    fs.mkdirSync(gemini, { mode: 0o700 });
    // With a connection from a shell, `agy` prints the link and reads the code from its input instead of opening a browser.
    const child = spawn(runtime.bin(), agyArgs(gemini, '--login'), { cwd: root, stdio: ['pipe', 'pipe', 'pipe'],
      env: agyEnv(root, { SSH_CONNECTION: '127.0.0.1 1 127.0.0.1 22' }) });
    const next = { root, gemini, child, link: null, expires: Date.now() + ATTEMPT_MS, closed: new Promise((resolve) => child.once('close', (code) => resolve(code))), tried: false };
    child.on('error', () => {});
    child.stdin.on('error', () => {});
    child.stderr.resume();
    let out = '';
    const seen = Promise.withResolvers();
    child.stdout.on('data', (chunk) => {
      out = (out + chunk).slice(-16384);
      if (next.link) return;
      const found = /https:\/\/accounts\.google\.com\/[^\s]+/.exec(out)?.[0];
      let url; try { url = found && new URL(found); } catch { /* not a link */ }
      if (url && url.protocol === 'https:' && url.hostname === GOOGLE_HOST) { next.link = url.href; seen.resolve(); }
    });
    next.closed.then(() => seen.resolve());
    next.timer = setTimeout(() => endAttempt(next), ATTEMPT_MS);
    next.timer.unref();
    attempt = next;
    const limit = setTimeout(() => seen.resolve(), LINK_MS);
    await seen.promise;
    clearTimeout(limit);
    if (!next.link) {
      endAttempt(next);
      throw httpError(502, tr(lang, 'Could not start the Google sign-in. Try again.'));
    }
    return status();
  }
  // One change at a time: a sign-in starts only after a sign-out or a code in progress has ended.
  const begin = (lang) => change(() => beginSignIn(lang));
  const cancel = () => { endAttempt(); return status(); };

  // The owner's code, from the page Google ended on: the whole page address or only the code. It goes to `agy`, which exchanges it.
  const paste = (input, lang) => change(async () => {
    const mine = attempt;
    if (!mine?.link || mine.tried) throw httpError(409, tr(lang, 'Start the Google sign-in first.'));
    const text = typeof input === 'string' ? input.trim() : '';
    let code = text;
    try { code = text.includes('://') ? new URL(text).searchParams.get('code') || '' : text; } catch { code = ''; }
    if (!(CODE.test(code) && (text === code || CALLBACK.test(text)))) throw httpError(400, tr(lang, 'That is not the code Google gave you.'));
    mine.tried = true; // one code for one sign-in: a wrong one ends it
    clearTimeout(mine.timer); // the window is for the owner's code: once it is handed over, CODE_MS and the check's own limits bound the rest, and a token Google just gave is not removed under it
    mine.child.stdin.write(`${text}\n`);
    const limit = setTimeout(() => endAttempt(mine), CODE_MS);
    const exit = await mine.closed;
    clearTimeout(limit);
    if (attempt !== mine) throw httpError(409, tr(lang, 'Start the Google sign-in first.'));
    try {
      if (exit !== 0 || !exists(path.join(mine.gemini, ...run.TOKEN))) throw httpError(400, tr(lang, 'Google did not accept that code. Start the sign-in again.'));
      const saved = load();
      const checked = await check(mine.gemini, lang, saved?.verifiedModel);
      if (attempt !== mine) throw httpError(409, tr(lang, 'Start the Google sign-in first.'));
      if (checked.token) fs.writeFileSync(path.join(mine.gemini, ...run.TOKEN), checked.token, { mode: 0o600 });
      // Only now is the account's own sign-in replaced: a failed attempt leaves the one it had.
      const folder = `${dir()}.new-${random()}`;
      fs.mkdirSync(folder, { mode: 0o700 });
      run.copySignIn(mine.gemini, folder);
      fs.rmSync(dir(), { recursive: true, force: true });
      fs.renameSync(folder, dir());
      const version = random();
      write({ version, models: checked.models, verifiedModel: checked.verifiedModel, signedInAt: new Date().toISOString() });
      return { status: status(), replaced: saved?.version };
    } finally { endAttempt(mine); }
  });

  // Check the saved sign-in again: the model list and a turn. A sign-in that is gone or refused makes the connection invalid.
  const verify = (lang) => change(async () => {
    const saved = load();
    if (!saved) throw httpError(409, disconnected(lang));
    const out = () => Object.assign(problem(lang, { kind: 'signedOut' }), { keyVersion: saved.version });
    if (!exists(tokenFile())) { write({ ...saved, invalid: true }); throw out(); }
    try {
      const started = run.readToken(tokenFile());
      const checked = await check(dir(), lang, saved.verifiedModel);
      // A run may have renewed the token while the check ran: its newer one stays.
      if (checked.token && started && run.readToken(tokenFile())?.equals(started)) keepToken(saved.version, checked.token);
      write({ ...saved, models: checked.models, verifiedModel: checked.verifiedModel, invalid: false });
      return status();
    } catch (error) {
      if (error.invalid) { write({ ...saved, invalid: true }); error.keyVersion = saved.version; }
      throw error;
    }
  });

  // Sign out: `agy`'s own logout, then the files. Its logout does not revoke the sign-in at Google, so the files go whatever it says.
  const signOut = () => change(async () => {
    const saved = load();
    endAttempt();
    if (exists(tokenFile())) {
      try { await withAgy(dir(), { ms: 20_000 }, (acp) => acp.request('logout', {}, 10_000)); } catch { /* the files go anyway */ }
    }
    fs.rmSync(dir(), { recursive: true, force: true });
    fs.rmSync(file(), { force: true });
    return { status: status(), removed: saved?.version };
  });

  return {
    status, begin, cancel, paste, verify, signOut,
    ready: () => usable(load()),
    models: () => { const saved = load(); return usable(saved) ? saved.models : []; },
    preferred: () => { const saved = load(); return usable(saved) ? modelId(saved.verifiedModel) : ''; },
    current: (version) => { const saved = load(); return !!saved && !saved.invalid && saved.version === version; },
    // What a run needs: the folder of credential files to copy, which sign-in it is and how to keep the token the run renews.
    credential() {
      const saved = load();
      if (!usable(saved)) return null;
      return { dir: dir(), version: saved.version, keep: (bytes) => keepToken(saved.version, bytes) };
    },
    // A run found the sign-in refused: the connection is out until the owner signs in again. Says whether it was this one.
    invalidate(version) {
      const saved = load();
      if (!saved || saved.invalid || saved.version !== version) return false;
      write({ ...saved, invalid: true });
      return true;
    },
    // A model Google no longer lists for the sign-in is not offered again; a bot that chose it keeps the choice and says so.
    forget(version, model) {
      const saved = load();
      if (!saved || saved.version !== version || !saved.models.some((m) => m.id === model)) return false;
      write({ ...saved, models: saved.models.filter((m) => m.id !== model) });
      return true;
    },
  };
}

module.exports = { CONNECTION, NAME, PREFIX, modelId, modelOf, disconnected, unavailable, whyNot, notHere, backgroundNeeds, create };
