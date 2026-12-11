// Account-local ChatGPT plan registrations. Only this process holds or refreshes OAuth credentials.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { keyDir } = require('./vault');
const { httpError } = require('./routes/http');
const { tr } = require('./i18n');
const openai = require('./chatgpt-openai');
const { CALLBACK, LAUNCH, PASTE_PORT } = require('./chatgpt-loopback');

const file = () => path.join(keyDir(), 'chatgpt-plan.json');
const random = () => crypto.randomBytes(32).toString('base64url');
// A test shortens the ten minutes an attempt waits for the owner.
const ATTEMPT_MS = (process.env.BOT_DOT_TEST_TICK === '1' && Number(process.env.BOT_DOT_TEST_CHATGPT_ATTEMPT_MS)) || 10 * 60_000;
const COMMIT_MS = 45_000;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const PREFIX = 'chatgpt:';
const isConnection = (connection) => typeof connection === 'string' && connection.startsWith(PREFIX) && idPattern.test(connection.slice(PREFIX.length));
function selection(id) {
  if (typeof id !== 'string' || !id.startsWith(PREFIX)) return null;
  const [kind, registration, model, ...extra] = id.split(':');
  return idPattern.test(registration) && openai.MODEL.test(model || '') && !extra.length ? { registration, model, connection: kind + ':' + registration } : null;
}
const REFRESH_EARLY = 60_000;
const terminalRefresh = new Set([
  'invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired',
  'refresh_token_invalidated', 'refresh_token_reused',
]);
const refreshing = new Map();
const checking = new Map();
const signingOut = new Set();
const streams = new Map();
const watchers = [];
const onChange = (watch) => watchers.push(watch);
function endStreams(id, onlyBackground = false) {
  const running = streams.get(id);
  if (!running) return;
  for (const [stream, role] of running) if (!onlyBackground || role === 'background') stream.abort();
}
function changed(next, previous) {
  if (next.status !== previous?.status || next.background !== previous.background) {
    for (const watch of watchers) watch(PREFIX + next.id, next.status);
  }
}
let data;
let pending;
let signInResult = null;
let retryClientId = null;

function load() {
  if (data) return data;
  let fd;
  try {
    fd = fs.openSync(file(), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const info = fs.fstatSync(fd);
    if (!info.isFile() || (info.mode & 0o077) || info.uid !== process.getuid()) throw new Error('Unsafe ChatGPT credential file');
    try {
      const record = JSON.parse(fs.readFileSync(fd, 'utf8'));
      if (typeof record?.hostId !== 'string' || !record.connections || Array.isArray(record.connections)
          || typeof record.connections !== 'object') throw new Error();
      data = record;
    } catch { throw new Error('Invalid ChatGPT credential file'); }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    data = { hostId: 'urn:uuid:' + crypto.randomUUID(), connections: {} };
  } finally { if (fd !== undefined) fs.closeSync(fd); }
  return data;
}

function save(next) {
  const target = file();
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const temp = target + '.' + random();
  try {
    fs.writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx', flush: true });
    fs.renameSync(temp, target);
  } finally { fs.rmSync(temp, { force: true }); }
  data = next;
}

function put(connection) {
  const current = load();
  const previous = current.connections[connection.id];
  save({ ...current, connections: { ...current.connections, [connection.id]: connection } });
  if (previous?.access && ['reconnect', 'signed_out', 'consent_required'].includes(connection.status)) endStreams(connection.id);
  if (previous?.background && !connection.background) endStreams(connection.id, true);
  changed(connection, previous);
}

const saved = (id) => typeof id === 'string' && idPattern.test(id) ? load().connections[id] : null;
const connectionStatus = (connection) => saved(connection.slice(PREFIX.length))?.status || 'signed_out';
function accountLabel(record) {
  const email = record.email || 'ChatGPT';
  const sameEmail = Object.values(load().connections).some((other) => other.id !== record.id && other.email === record.email);
  return sameEmail ? email + ' (' + record.id.slice(0, 8) + ')' : email;
}
const connectionName = (connection) => {
  const record = saved(connection.slice(PREFIX.length));
  return record?.email ? 'ChatGPT (' + accountLabel(record) + ')' : 'ChatGPT';
};
// The reasoning levels a model takes, as the catalog listed them when it was last read: none for a model, or a record
// saved before levels were kept, that lists none (a run then goes on the model's own).
const levelsOf = (model) => (Array.isArray(model?.efforts) ? model.efforts.filter((level) => openai.EFFORTS.includes(level)) : []);
const choices = () => Object.values(load().connections).filter((record) => record.status === 'ready').flatMap((record) =>
  record.models.map((model) => ({ id: PREFIX + record.id + ':' + model.id, label: model.name, group: connectionName(PREFIX + record.id),
    provider: PREFIX + record.id, effort: levelsOf(model).length > 0, efforts: levelsOf(model) })));
// The levels of one selection (`chatgpt:<registration>:<model>`) a run on it may be given.
const efforts = (id) => {
  const plan = selection(id);
  return plan ? levelsOf(saved(plan.registration)?.models?.find((model) => model.id === plan.model)) : [];
};

// A connection saved before the catalog's levels were kept has none: read the catalog again, without the inference
// probe a check makes, so its models take a level at once. A failed read changes nothing; the next check or start tries again.
async function backfillLevels() {
  if (!fs.existsSync(file())) return; // nothing saved: leave the file to be read when it is first asked for
  for (const { id, status, models } of Object.values(load().connections)) {
    if (status !== 'ready' || !models?.length || models.every((model) => Array.isArray(model.efforts))) continue;
    try {
      const record = await currentCredential(id);
      if (!record?.access || record.status !== 'ready' || signingOut.has(id)) continue;
      const listed = await openai.listModels(record.access);
      const current = saved(id);
      if (current?.access !== record.access || signingOut.has(id) || current.status !== 'ready') continue;
      put({ ...current, models: current.models.map((model) => ({ ...model, ...listed.find((other) => other.id === model.id) })) });
    } catch { /* offline or refused: the levels come with the next check */ }
  }
}

function problem(id, model, role, lang) {
  const record = saved(id);
  if (role === 'external') return tr(lang, 'Shared rooms and outside calls cannot use ChatGPT plans.');
  if (!record || signingOut.has(id) || record.status !== 'ready') return tr(lang, 'This ChatGPT connection is unavailable.');
  if (!record.models?.some(({ id }) => id === model)) return tr(lang, 'This model is unavailable on your ChatGPT connection.');
  if (role !== 'owner' && !record.background) return tr(lang, 'Allow background work for this ChatGPT connection in Settings.');
  return '';
}
const visible = (record) => {
  const { id, email, status, models = [], background = false } = record;
  return { id, email, label: accountLabel(record), status, models, background };
};
function signIn() {
  if (pending && pending.expires <= Date.now()) { pending = null; signInResult = 'failed'; }
  return pending;
}
function status() {
  return {
    connections: Object.values(load().connections).map(visible),
    signingIn: !!signIn(),
    ...(signIn()?.paste ? { pasteBack: true } : {}),
    ...(signIn()?.catching ? { catching: true } : {}),
    signInResult,
  };
}

// port: where the owner's browser reaches this server's loopback callback (the local install's front door), or null
// where the browser is on another computer: OpenAI still redirects to a loopback address, and the owner pastes it back,
// or an app on that computer (`catching`) listens on that address for the one request and sends it on (ADR 346).
function begin(port, { connection, consent, catching } = {}) {
  if (signingOut.size || signIn()?.working) throw httpError(409, 'Wait for ChatGPT sign-in to finish.');
  const record = connection === undefined ? null : saved(connection);
  if (connection !== undefined && !record) throw httpError(404, 'Unknown endpoint');
  const current = load();
  save(current); // Keep the same host identifier even if the first sign-in is interrupted.
  const paste = port === null;
  const origin = 'http://127.0.0.1:' + (paste ? PASTE_PORT : port);
  const launch = paste ? null : random();
  signInResult = null;
  const clientId = record?.clientId || (retryClientId?.expires > Date.now() ? retryClientId.id : undefined);
  retryClientId = null;
  pending = {
    launch, paste, clientId, redirect: origin + CALLBACK, hostId: current.hostId, state: random(), nonce: random(), verifier: random(),
    expires: Date.now() + ATTEMPT_MS, record, consent: !!record && consent === true, catching: paste && catching === true,
  };
  return paste ? { url: authorize(pending), paste: true, ...(pending.catching ? { catching: true } : {}) }
    : { url: origin + LAUNCH + '?start=' + launch };
}

// An app on the owner's computer says it listens for the redirect (true), or that it cannot after all, as the port is
// busy (false): the web page then asks for the pasted address instead of waiting. It changes nothing else of the attempt.
function catching(flag) {
  const attempt = signIn();
  if (!attempt || !attempt.paste || attempt.launch || attempt.working) throw httpError(400, 'Unknown or expired sign-in');
  attempt.catching = flag === true;
  return status();
}

const authorize = (attempt) => openai.authorization({ ...attempt, idToken: attempt.record?.idToken });

function launch(key) {
  const attempt = signIn();
  if (!attempt || !attempt.launch || attempt.launch !== key) return null;
  attempt.launch = null;
  return authorize(attempt);
}

// The address the owner's browser was sent to after consent, pasted back where that browser is not on this server.
// It can only finish the attempt this server began: finish() checks its state, and the code and the PKCE verifier
// stay as they were.
async function paste(address) {
  const attempt = signIn();
  if (!attempt || attempt.launch || attempt.working) throw httpError(400, 'Unknown or expired sign-in');
  let url;
  try { url = new URL(typeof address === 'string' && address.length <= 8192 ? address.trim() : ''); } catch { url = null; }
  const redirect = new URL(attempt.redirect);
  if (!url || url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== redirect.port
      || url.pathname !== CALLBACK || url.username || url.password
      || (!url.searchParams.has('code') && !url.searchParams.has('error'))) {
    throw httpError(400, 'That is not the address ChatGPT sent your browser to.');
  }
  if (!await finish(url.searchParams, attempt.redirect)) throw httpError(400, 'Unknown or expired sign-in');
  return status();
}

async function finish(params, redirect) {
  const attempt = signIn();
  if (!attempt || attempt.launch || attempt.working || attempt.redirect !== redirect
      || params.getAll('state').length !== 1 || params.get('state') !== attempt.state) return null;
  attempt.working = true;
  attempt.expires = Date.now() + COMMIT_MS;
  const signal = AbortSignal.timeout(COMMIT_MS);
  let outcome = 'failed';
  let clientId;
  try {
    if (params.get('error')) return (outcome = 'denied');
    if (params.getAll('code').length !== 1 || !params.get('code') || params.getAll('client_id').length > 1) return 'failed';
    clientId = params.get('client_id') || attempt.clientId;
    if (!/^oaiapp_[A-Za-z0-9_-]{1,250}$/.test(clientId || '') || (attempt.clientId && attempt.clientId !== clientId)) return 'failed';
    const result = await openai.tokens({
      grant_type: 'authorization_code', client_id: clientId, code: params.get('code'),
      code_verifier: attempt.verifier, redirect_uri: redirect,
    }, signal);
    const { sub, email } = await openai.identity(result.id_token, clientId, attempt.nonce, signal);
    const existing = Object.values(load().connections).find((record) => record.clientId === clientId);
    if (existing && existing.sub !== sub) return 'failed';
    const record = {
      id: existing?.id || crypto.randomUUID(), clientId, sub, email,
      idToken: result.id_token, background: existing?.background || false,
    };
    const scopes = openai.grant(result);
    let next = { ...record, status: 'consent_required' };
    if (scopes) {
      next = { ...record, ...openai.credential(result, scopes), status: 'unverified' };
      next = await verify(next, signal);
    }
    if (pending !== attempt) return 'failed';
    // Keep an already verified connection if a returning authorization fails during a transient outage.
    if (next.status !== 'unverified' || existing?.status !== 'ready') put(next);
    return (outcome = next.status);
  } catch (e) {
    if (pending === attempt && e.code === 'invalid_grant' && clientId && !attempt.record) {
      // The code cannot be retried, but the client was already registered by OpenAI.
      retryClientId = { id: clientId, expires: Date.now() + ATTEMPT_MS };
    }
    return 'failed';
  } finally {
    if (pending === attempt) { pending = null; signInResult = outcome; }
  }
}

async function verify(record, signal = AbortSignal.timeout(COMMIT_MS)) {
  try {
    const models = await openai.listModels(record.access, signal);
    if (!models.length) return { ...record, status: 'ineligible' };
    await openai.probe(record.access, models[0].id, signal);
    return { ...record, status: 'ready', models };
  } catch (e) {
    const status = inferenceStatus(e) || 'unverified';
    return status === 'reconnect' ? withoutTokens(record, status) : { ...record, status };
  }
}

function inferenceStatus(error) {
  if (error.code === 'subscription_sharing_usage_limit_exceeded') return 'held';
  if (error.code === 'subscription_sharing_user_not_eligible') return 'ineligible';
  if (error.code === 'subscription_sharing_invalid_user' || error.status === 401) return 'reconnect';
  if (['chatpass_v2_scope_not_authorized', 'chatpass_v2_invalid_authorization_context'].includes(error.code)) return 'consent_required';
  return null;
}

function withoutTokens(record, status) {
  const { id, clientId, sub, email } = record;
  return { id, clientId, sub, email, status };
}

function refresh(record) {
  const { id } = record;
  if (refreshing.has(id)) return refreshing.get(id);
  const renewal = (async () => {
    try {
      const result = await openai.tokens({ grant_type: 'refresh_token', client_id: record.clientId, refresh_token: record.refresh });
      const current = saved(id);
      if (!current || current.refresh !== record.refresh) return current;
      const scopes = openai.grant(result, record.scopes);
      const next = scopes
        ? { ...current, ...openai.credential(result, scopes) }
        : { ...withoutTokens(current, 'consent_required'), idToken: current.idToken };
      if (!signingOut.has(id)) put(next);
      return next;
    } catch (e) {
      if (!terminalRefresh.has(e.code)) throw e;
      const current = saved(id);
      if (current?.refresh !== record.refresh) return current;
      const next = withoutTokens(current, 'reconnect');
      if (!signingOut.has(id)) put(next);
      return next;
    }
  })().finally(() => refreshing.delete(id));
  refreshing.set(id, renewal);
  return renewal;
}

async function currentCredential(id) {
  const record = saved(id);
  if (!record || signingOut.has(id)) return null;
  if (!record.refresh || record.expires > Date.now() + REFRESH_EARLY) return record;
  return refresh(record);
}

function check(id) {
  if (!saved(id)) throw httpError(404, 'Unknown endpoint');
  if (checking.has(id)) return checking.get(id);
  const checkingPlan = (async () => {
    try {
      const record = await currentCredential(id);
      if (record?.access && !signingOut.has(id)) {
        const next = await verify(record);
        const current = saved(id);
        if (current?.access === record.access && !signingOut.has(id)) {
          if (next.status === 'unverified') throw new Error('ChatGPT verification did not complete');
          put({ ...next, background: !!current.background && !!next.access });
        }
      }
    } catch {
      throw httpError(503, 'ChatGPT could not check this connection. Try again.');
    }
    return visible(saved(id));
  })().finally(() => checking.delete(id));
  checking.set(id, checkingPlan);
  return checkingPlan;
}

function background(id, allow) {
  const record = saved(id);
  if (!record) throw httpError(404, 'Unknown endpoint');
  if (typeof allow !== 'boolean') throw httpError(400, 'Choose whether ChatGPT can run background work.');
  if (signingOut.has(id) || (allow && record.status !== 'ready')) throw httpError(409, 'Connect ChatGPT before allowing background work.');
  const next = { ...record, background: allow };
  put(next);
  return visible(next);
}

function cancel() {
  pending = null;
  signInResult = null;
  retryClientId = null;
}

async function signOut(id) {
  const record = saved(id);
  if (!record) throw httpError(404, 'Unknown endpoint');
  if (signingOut.has(id)) throw httpError(409, 'Wait for ChatGPT sign-out to finish.');
  signingOut.add(id);
  endStreams(id);
  cancel();
  try {
    let renewable = record.refresh;
    if (refreshing.has(id)) {
      // A rotating response can have invalidated the old refresh token already.
      const last = await refreshing.get(id).catch(() => null);
      if (last) renewable = last.refresh;
    }
    put(withoutTokens(record, 'signed_out'));
    if (!renewable) return { revoked: true };
    for (const delay of [0, 250, 1000]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      const result = await openai.revoke(record.clientId, renewable).catch(() => 503);
      if (result === 200) return { revoked: true };
      if (result < 500) break;
    }
    return { revoked: false };
  } finally { signingOut.delete(id); }
}

async function response(id, role, body, signal, userAgent) {
  const request = new AbortController();
  const running = streams.get(id) || new Map();
  running.set(request, role);
  streams.set(id, running);
  let record;
  const close = () => {
    running.delete(request);
    if (!running.size) streams.delete(id);
  };
  const failed = (error) => {
    const current = saved(id);
    const status = inferenceStatus(error);
    if (!status || !record?.access || current?.access !== record.access || signingOut.has(id)) return;
    if (status === 'reconnect') put(withoutTokens(current, status));
    else put({ ...current, status });
  };
  try {
    if (problem(id, body.model, role)) throw httpError(403, 'ChatGPT plan unavailable');
    record = await currentCredential(id);
    const combined = AbortSignal.any([signal, request.signal]);
    if (problem(id, body.model, role) || !record?.access || combined.aborted) throw httpError(403, 'ChatGPT plan unavailable');
    const stream = await openai.responses(record.access, body, { signal: combined, userAgent });
    const inspect = openai.observe((event) => {
      if (event?.type === 'response.failed' || event?.type === 'error') {
        failed({ code: event.response?.error?.code || event.error?.code || event.code });
      }
    });
    return { stream, inspect, close };
  } catch (e) {
    try { failed(e); } finally { close(); }
    throw e;
  }
}

module.exports = {
  status, begin, launch, finish, paste, catching, cancel, check, background, signOut,
  selection, isConnection, connectionStatus, connectionName, choices, efforts, backfillLevels, problem, response, onChange,
  EFFORTS: openai.EFFORTS,
};
