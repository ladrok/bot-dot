// Vibe owns device sign-in, storage and renewal. This app-server never opens a chat or runs a tool.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { randomUUID, createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { keyDir } = require('./vault');
const { tr } = require('./i18n');
const runtime = require('./vibe-runtime');

const CONNECTION = 'vibe-plan';
const MODEL = 'vibe:plan:default';
const NAME = 'Mistral Vibe';
const error = lang => tr(lang, 'Could not verify the Mistral sign-in. Try again.');
const disconnected = lang => tr(lang, 'Sign in with Mistral or choose another model.');

function open(home) {
  const child = spawn(runtime.bin(), [], { cwd: home, env: {
    HOME: home, VIBE_HOME: home, PATH: process.env.PATH, VIBE_TOKEN_STORE: 'file',
    VIBE_CLI_OIDC_ENABLED: '1', PYTHON_KEYRING_BACKEND: 'keyring.backends.null.Keyring',
  } });
  child.stderr.resume();
  const calls = new Map();
  let serial = 0;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    for (const call of calls.values()) call.reject(Error('Vibe stopped'));
    calls.clear();
    child.stdin.end();
    if (child.exitCode === null) setTimeout(() => child.kill('SIGKILL'), 1500).unref();
  }
  child.on('error', close);
  child.stdin.on('error', close);
  const gone = new Promise(resolve => child.once('close', () => { close(); resolve(); }));
  readline.createInterface({ input: child.stdout }).on('line', line => {
    let reply;
    try { reply = JSON.parse(line); } catch { close(); return; }
    const call = calls.get(reply?.id);
    if (!call || reply.method) return;
    calls.delete(reply.id);
    if (reply.error) call.reject(Error('Vibe request failed'));
    else call.resolve(reply.result);
  });
  const send = msg => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
  async function request(method, params = {}) {
    if (closed) throw Error('Vibe stopped');
    const id = ++serial;
    const call = Promise.withResolvers();
    calls.set(id, call);
    const timer = setTimeout(close, 30000);
    try {
      send({ id, method, params });
      return await call.promise;
    } finally { clearTimeout(timer); }
  }
  async function initialize() {
    const init = await request('initialize', { clientInfo: { name: 'botdot', version: '1', entrypoint: 'cli' }, capabilities: {} });
    if (init?.protocolVersion !== 1 || init.serverInfo?.version !== runtime.VERSION) throw Error('Unsupported Vibe');
    send({ method: 'initialized', params: {} });
  }
  return { initialize, request, close, gone };
}

function deviceLogin(result) {
  const url = new URL(result.verificationUriComplete || result.verificationUri);
  if (!['https://auth.mistral.ai', 'https://console.mistral.ai', 'https://chat.mistral.ai'].includes(url.origin) ||
      url.username || url.password || !/^[A-Za-z0-9 -]{1,32}$/.test(result.userCode || '') ||
      !Number.isFinite(result.expiresIn) || result.expiresIn <= 0) throw Error('Invalid Vibe sign-in');
  return { url: url.href, code: result.userCode, expiresAt: Date.now() + Math.min(result.expiresIn, 600) * 1000 };
}

// The app-server in each turn asks over its private stdio. Only Vibe resolves the
// account's credential. Refresh tokens and the sign-in directory stay out of runs.
function credential(version, current, getClient) {
  async function resolve({ audience, rejectedRevision, minimumValidityMs = 0 }) {
    const unavailable = { status: 'unavailable', reason: 'reauthentication_required' };
    if (audience !== 'https://api.mistral.ai' || !current()) return unavailable;
    const client = await getClient();
    const { headers } = await client.request('platformCredentials/headers', { url: 'https://api.mistral.ai/v1/chat/completions' });
    if (!current()) return unavailable;
    const token = /^Bearer ([^ ]+)$/.exec(headers.Authorization)?.[1];
    if (!token) return unavailable;
    const revision = createHash('sha256').update(token).digest('hex');
    // Vibe already validated this token. Read only the expiry for the app-server's lending protocol.
    const expiresAt = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).exp * 1000;
    if (revision === rejectedRevision || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() + minimumValidityMs) return unavailable;
    return { status: 'ready', kind: 'oidc_id_token', token, revision, audience, expiresAt,
      organizationId: headers['x-external-organization-id'], workspaceId: headers['x-external-workspace-id'] };
  }
  return { version, resolve };
}

function create() {
  const root = path.join(keyDir(), 'vibe-plan');
  const saved = path.join(root, 'active');
  let active, attempt, failure, lender;
  if (fs.existsSync(saved)) {
    const version = fs.readFileSync(saved, 'utf8');
    if (/^[a-f0-9-]{36}$/.test(version) && fs.existsSync(path.join(root, version, 'oidc_tokens.json'))) active = version;
  }
  const ready = () => !!active && runtime.planAvailable();
  function status() {
    return { status: ready() ? 'ready' : 'disconnected', ...(attempt?.login ? { login: attempt.login } : {}), ...(failure ? { error: failure } : {}) };
  }
  function forRun() {
    if (!ready()) return null;
    const version = active;
    return credential(version, () => active === version, () => {
      if (!lender) {
        const client = open(path.join(root, version));
        const initialized = client.initialize().then(() => client, err => { client.close(); throw err; });
        lender = { client, initialized };
        void client.gone.then(() => { if (lender?.client === client) lender = null; });
      }
      return lender.initialized;
    });
  }
  async function retire(version) {
    if (!version) return;
    const home = path.join(root, version);
    const old = lender;
    lender = null;
    const client = old?.client || open(home);
    try {
      await (old ? old.initialized : client.initialize());
      await client.request('setup/oidc-clear');
    } catch { /* Local sign-out must also work offline. */ }
    client.close();
    await client.gone;
    fs.rmSync(home, { recursive: true, force: true });
  }
  async function signOut(changed) {
    cancel();
    const version = active;
    fs.rmSync(saved, { force: true });
    active = null;
    const removing = retire(version);
    changed(version, true);
    await removing;
  }
  function cancel() {
    failure = null;
    const old = attempt;
    if (!old) return;
    attempt = null;
    clearTimeout(old.timer);
    if (old.id) void old.client.request('setup/oidc-cancel', { attemptId: old.id }).catch(() => {});
    old.client.close();
    old.controller.abort();
    void old.client.gone.then(() => fs.promises.rm(old.home, { recursive: true, force: true })).catch(() => {});
  }
  async function begin(lang, verify, changed) {
    cancel();
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    const version = randomUUID();
    const home = path.join(root, version);
    fs.mkdirSync(home, { mode: 0o700 });
    fs.writeFileSync(path.join(home, 'config.toml'), 'enable_telemetry = false\nenable_update_checks = false\nenable_auto_update = false\n');
    const client = open(home);
    const mine = attempt = { home, version, client, controller: new AbortController(), id: null, login: null, timer: null };
    function fail() {
      if (attempt !== mine) return;
      cancel();
      failure = error(lang);
    }
    async function finish() {
      while (attempt === mine) {
        await delay(1000);
        if (attempt !== mine) return;
        const result = await client.request('setup/oidc-poll', { attemptId: mine.id });
        if (attempt !== mine) return;
        if (['waiting', 'exchanging'].includes(result.status)) continue;
        if (result.status !== 'completed' || result.cliAuthMechanism !== 'oidc') return fail();
        clearTimeout(mine.timer);
        mine.timer = setTimeout(fail, 90000);
        mine.login = { checking: true };
        const reply = await verify(credential(version, () => attempt === mine, () => client), mine.controller.signal);
        if (!/^ok[.!]?$/i.test(reply.trim())) return fail();
        if (attempt !== mine) return;
        const previous = active;
        fs.writeFileSync(saved + '.tmp', version, { mode: 0o600 });
        fs.renameSync(saved + '.tmp', saved);
        active = version;
        attempt = failure = null;
        clearTimeout(mine.timer);
        client.close();
        void retire(previous).catch(() => {});
        changed(previous);
        return;
      }
    }
    mine.timer = setTimeout(fail, 45000);
    try {
      await client.initialize();
      const started = await client.request('setup/oidc-start', { flow: 'device', delegated: true });
      if (!started?.attemptId || started.flow !== 'device') throw Error('Vibe device sign-in unavailable');
      mine.id = started.attemptId;
      while (attempt === mine) {
        const result = await client.request('setup/oidc-poll', { attemptId: mine.id });
        // A new device flow must show its approval code before any credentials can be accepted.
        if (attempt !== mine || result.status !== 'waiting') throw Error('Vibe sign-in ended');
        if (result.verificationUriComplete || result.verificationUri) {
          mine.login = deviceLogin(result);
          clearTimeout(mine.timer);
          mine.timer = setTimeout(fail, mine.login.expiresAt - Date.now());
          void finish().catch(fail);
          return;
        }
        await delay(250);
      }
    } catch {
      fail();
      throw Object.assign(Error(error(lang)), { status: 502 });
    }
  }
  return { status, begin, cancel, ready, signOut, credential: forRun };
}

module.exports = { create, CONNECTION, MODEL, NAME, disconnected };
