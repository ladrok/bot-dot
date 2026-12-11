// The public Sign in with ChatGPT OSS OAuth and Responses endpoints.
const crypto = require('node:crypto');

const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const CLIENT = 'dynamic_agent_client';
const APP = 'botdot';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const PLAN_GRANT = ['offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct'];
const MODEL = /^[a-z0-9][a-z0-9._-]{0,73}$/i;
// The reasoning levels a Codex run takes (`effort` of its turn/start), the same for every model connection that runs on Codex.
const EFFORTS = ['low', 'medium', 'high', 'xhigh'];
const TOO_LONG = 1024 * 1024;
const fixture = process.env.BOT_DOT_TEST_TICK === '1' ? process.env.BOT_DOT_TEST_CHATGPT_URL : null;

function authorization({ clientId = CLIENT, hostId, redirect, state, nonce, verifier, idToken, consent }) {
  const url = new URL('/api/accounts/authorize', ISSUER);
  url.search = new URLSearchParams({
    client_id: clientId, ext_agent_host_id: hostId, ...(clientId === CLIENT ? { agent_name_hint: APP } : {}),
    ...(idToken ? { id_token_hint: idToken } : {}), ...(consent ? { prompt: 'consent' } : {}),
    response_type: 'code', redirect_uri: redirect, scope: SCOPES, resource: RESOURCE, state, nonce,
    code_challenge_method: 'S256', code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
  });
  return url.href;
}

function request(url, options = {}) {
  const target = fixture ? new URL(new URL(url).pathname, fixture) : url;
  return fetch(target, { ...options, redirect: 'error', signal: options.signal || AbortSignal.timeout(15_000) });
}

async function json(response) {
  let text = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    text += chunk;
    if (text.length > TOO_LONG) throw new Error('Invalid OpenAI response');
  }
  return JSON.parse(text);
}

async function providerError(response) {
  const content = await json(response).catch(() => null);
  const code = typeof content?.error === 'string' ? content.error : content?.error?.code;
  return Object.assign(new Error('OpenAI refused the request'), { status: response.status, code });
}

const postForm = (url, body, signal) => request(url, { method: 'POST', body: new URLSearchParams(body), signal });
async function tokens(body, signal) {
  const response = await postForm(ISSUER + '/api/accounts/oauth/token', { ...body, resource: RESOURCE }, signal);
  if (!response.ok) throw await providerError(response);
  return json(response);
}

async function metadata(signal) {
  const response = await request(ISSUER + '/.well-known/openid-configuration', { signal });
  if (!response.ok) throw await providerError(response);
  const data = await json(response);
  if (data.issuer !== ISSUER) throw new Error('Invalid OpenAI issuer');
  function endpoint(value) {
    const url = new URL(value);
    if (url.origin !== ISSUER || url.username || url.password || url.search || url.hash) throw new Error('Invalid OpenAI endpoint');
    return url.href;
  }
  return { jwks: endpoint(data.jwks_uri), revocation: endpoint(data.revocation_endpoint) };
}

async function identity(idToken, clientId, nonce, signal) {
  const format = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
  if (typeof idToken !== 'string' || idToken.length > 32_768 || !format.test(idToken)) throw new Error('Invalid ID token');
  const [headerPart, claimsPart, signature] = idToken.split('.');
  const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  const header = decode(headerPart);
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || header.crit) throw new Error('Invalid ID token algorithm');
  const { jwks } = await metadata(signal);
  const response = await request(jwks, { signal });
  if (!response.ok) throw await providerError(response);
  const { keys } = await json(response);
  const key = keys.find((k) => k.kid === header.kid && k.kty === 'RSA' && (!k.use || k.use === 'sig') && (!k.alg || k.alg === 'RS256'));
  if (!key || !crypto.verify('RSA-SHA256', Buffer.from(headerPart + '.' + claimsPart),
    crypto.createPublicKey({ format: 'jwk', key }), Buffer.from(signature, 'base64url'))) throw new Error('Invalid ID token signature');
  const claims = decode(claimsPart);
  const audience = [].concat(claims.aud);
  const now = Date.now() / 1000;
  if (claims.iss !== ISSUER || !audience.includes(clientId)
      || ((audience.length > 1 || claims.azp !== undefined) && claims.azp !== clientId)
      || !Number.isFinite(claims.exp) || claims.exp <= now
      || (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now))
      || (nonce && claims.nonce !== nonce)
      || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 512) throw new Error('Invalid ID token claims');
  return { sub: claims.sub, email: typeof claims.email === 'string' ? claims.email.slice(0, 320) : '' };
}

function grant(data, previousScopes = []) {
  const scopes = typeof data.scope === 'string' ? data.scope.split(/\s+/).filter(Boolean) : previousScopes;
  return PLAN_GRANT.every((scope) => scopes.includes(scope)) ? scopes : null;
}

function credential(data, scopes) {
  const token = (value) => typeof value === 'string' && value.length < 32768 && /^[\x21-\x7e]+$/.test(value);
  if (!token(data.access_token) || !token(data.refresh_token) || !/^bearer$/i.test(data.token_type)
      || !Number.isFinite(data.expires_in) || data.expires_in <= 0) throw new Error('Invalid OAuth credentials');
  return { access: data.access_token, refresh: data.refresh_token, expires: Date.now() + data.expires_in * 1000, scopes };
}

const access = (path, token, options = {}) => request(RESOURCE + path, {
  ...options, headers: { Authorization: 'Bearer ' + token, ...options.headers },
});

// A model of the catalog lists the reasoning levels it takes as `supported_reasoning_levels: [{ effort, description }]`
// and the one it uses unasked as `default_reasoning_level` (Codex's protocol/src/openai_models.rs). Only the levels a
// Codex run is given (EFFORTS) are kept, once each, in the catalog's order: the rest (none, minimal, max, ...) are left out.
const levels = (list) => [...new Set((Array.isArray(list) ? list : []).map((level) => level?.effort).filter((level) => EFFORTS.includes(level)))];

async function listModels(token, signal) {
  const response = await access('/models', token, { signal });
  if (!response.ok) throw await providerError(response);
  const catalog = await json(response);
  if (!Array.isArray(catalog.models)) throw new Error('Invalid model catalog');
  return catalog.models.filter((m) => m?.visibility === 'list' && typeof m.slug === 'string' && MODEL.test(m.slug)
    && typeof m.display_name === 'string' && m.display_name.trim()).map((m) => {
    const efforts = levels(m.supported_reasoning_levels);
    return {
      id: m.slug, name: m.display_name.trim().slice(0, 100), efforts,
      ...(efforts.includes(m.default_reasoning_level) ? { defaultEffort: m.default_reasoning_level } : {}),
    };
  });
}

async function responses(token, body, { signal, userAgent } = {}) {
  const response = await access('/responses', token, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', originator: APP, ...(userAgent ? { 'User-Agent': userAgent } : {}) },
    body: JSON.stringify({ ...body, stream: true, store: false }),
  });
  if (!response.ok) throw await providerError(response);
  const contentType = response.headers.get('content-type');
  // This route can omit the header. Read its terminal events before deciding whether inference worked.
  if (!response.body || (contentType !== null && !/^text\/event-stream\b/i.test(contentType))) {
    await response.body?.cancel();
    throw new Error('Invalid Responses stream');
  }
  return response.body;
}

// Inspect complete SSE events without buffering a turn or changing the bytes sent to Codex.
function observe(onEvent) {
  const decoder = new TextDecoder();
  let tail = '';
  return (chunk) => {
    tail += decoder.decode(chunk, { stream: true });
    let match;
    while ((match = /\r?\n\r?\n/.exec(tail))) {
      const frame = tail.slice(0, match.index);
      tail = tail.slice(match.index + match[0].length);
      const data = frame.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).replace(/^ /, '')).join('\n');
      let event;
      try { event = JSON.parse(data); } catch { continue; }
      onEvent(event);
    }
    if (tail.length > TOO_LONG) throw new Error('Invalid Responses event');
  };
}

async function probe(token, model, signal) {
  const stream = await responses(token, { model, input: [{ role: 'user', content: 'Reply with OK.' }] }, { signal });
  let completed = false;
  const inspect = observe((event) => {
    if (event?.type === 'response.completed' && event.response?.status === 'completed') completed = true;
    if (['response.failed', 'response.incomplete', 'error'].includes(event?.type)) {
      throw Object.assign(new Error('The model did not complete the request'), { code: event.response?.error?.code || event.error?.code || event.code });
    }
  });
  for await (const chunk of stream) inspect(chunk);
  if (!completed) throw new Error('The model did not complete the request');
}

async function revoke(clientId, refresh) {
  const signal = AbortSignal.timeout(4000);
  const { revocation } = await metadata(signal);
  const response = await postForm(revocation, { token: refresh, token_type_hint: 'refresh_token', client_id: clientId }, signal);
  await response.body?.cancel();
  return response.status;
}

module.exports = { CLIENT, MODEL, EFFORTS, authorization, tokens, identity, grant, credential, listModels, responses, observe, probe, revoke };
