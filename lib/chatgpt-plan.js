// Account-local ChatGPT plan registrations. Only this process holds or refreshes OAuth credentials.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { keyDir } = require('./vault');
const { httpError } = require('./routes/http');
const openai = require('./chatgpt-openai');

const available = process.env.BOT_DOT_REACH === 'local' && process.env.BOT_DOT_MANAGED !== '1';
const file = () => path.join(keyDir(), 'chatgpt-plan.json');
const random = () => crypto.randomBytes(32).toString('base64url');
const ATTEMPT_MS = 10 * 60_000;
const COMMIT_MS = 45_000;
const idPattern = /^[a-f0-9-]{36}$/;
const REFRESH_EARLY = 60_000;
const terminalRefresh = new Set([
  'invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired',
  'refresh_token_invalidated', 'refresh_token_reused',
]);
const refreshing = new Map();
const checking = new Map();
const signingOut = new Set();
let data;
let pending;

function load() {
  if (data) return data;
  if (!available) throw httpError(404, 'Unknown endpoint');
  let fd;
  try {
    fd = fs.openSync(file(), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const info = fs.fstatSync(fd);
    if (!info.isFile() || (info.mode & 0o077) || info.uid !== process.getuid()) throw new Error('Unsafe ChatGPT credential file');
    data = JSON.parse(fs.readFileSync(fd, 'utf8'));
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
  save({ ...current, connections: { ...current.connections, [connection.id]: connection } });
}

const saved = (id) => available && typeof id === 'string' && idPattern.test(id) ? load().connections[id] : null;
const visible = ({ id, email, status, models = [], background = false }) => ({ id, email, status, models, background });
function signIn() {
  if (pending && pending.expires <= Date.now()) pending = null;
  return pending;
}
function status() {
  return {
    connections: Object.values(load().connections).map(visible),
    signingIn: signIn() ? true : false,
  };
}

function begin(port, { connection, consent } = {}) {
  if (signingOut.size || signIn()?.working) throw httpError(409, 'Wait for ChatGPT sign-in to finish.');
  const record = connection === undefined ? null : saved(connection);
  if (connection !== undefined && !record) throw httpError(404, 'Unknown endpoint');
  const current = load();
  save(current); // Keep the same host identifier even if the first sign-in is interrupted.
  const origin = 'http://127.0.0.1:' + port;
  const launch = random();
  pending = {
    launch, redirect: origin + openai.CALLBACK, hostId: current.hostId, state: random(), nonce: random(), verifier: random(),
    expires: Date.now() + ATTEMPT_MS, record, consent: !!record && consent === true,
  };
  return { url: origin + openai.LAUNCH + '?start=' + launch };
}

function launch(key) {
  const attempt = signIn();
  if (!attempt || !attempt.launch || attempt.launch !== key) return null;
  attempt.launch = null;
  return openai.authorization({ ...attempt, clientId: attempt.record?.clientId, idToken: attempt.record?.idToken });
}

async function finish(params, redirect) {
  const attempt = signIn();
  if (!attempt || attempt.launch || attempt.working || attempt.redirect !== redirect
      || params.getAll('state').length !== 1 || params.get('state') !== attempt.state) return null;
  attempt.working = true;
  attempt.expires = Date.now() + COMMIT_MS;
  const signal = AbortSignal.timeout(COMMIT_MS);
  try {
    if (params.get('error')) return 'denied';
    if (params.getAll('code').length !== 1 || !params.get('code') || params.getAll('client_id').length > 1) return 'failed';
    const clientId = params.get('client_id') || attempt.record?.clientId;
    if (!/^oaiapp_[A-Za-z0-9_-]{1,250}$/.test(clientId || '') || (attempt.record && attempt.record.clientId !== clientId)) return 'failed';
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
    return next.status;
  } catch {
    return 'failed';
  } finally {
    if (pending === attempt) pending = null;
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
        if (current?.access === record.access && !signingOut.has(id)) put({ ...next, background: !!current.background && !!next.access });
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
}

async function signOut(id) {
  const record = saved(id);
  if (!record) throw httpError(404, 'Unknown endpoint');
  if (signingOut.has(id)) throw httpError(409, 'Wait for ChatGPT sign-out to finish.');
  signingOut.add(id);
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

module.exports = { available, status, begin, launch, finish, cancel, currentCredential, check, background, signOut };
