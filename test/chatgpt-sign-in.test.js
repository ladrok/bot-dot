const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { once } = require('node:events');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { startFrontDoor } = require('./front-door-helpers');
const passkey = require('./fixtures/soft-passkey');
const { startServer } = require('./helpers');

const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const CLIENT = 'oaiapp_fixture';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const { privateKey: wrongKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

async function openAI(t) {
  const calls = [];
  const fixture = { calls, exchange: {}, catalog: [{ slug: 'fixture-plan-model', display_name: 'Plan model', visibility: 'list' }] };
  const jwt = (aud, nonce) => {
    const { claims, badSignature } = fixture.exchange;
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const text = encode({ alg: 'RS256', kid: 'one' }) + '.' + encode({
      iss: ISSUER, aud, nonce, sub: 'person-one', email: 'person@example.test', exp: Math.floor(Date.now() / 1000) + 3600, ...claims,
    });
    return text + '.' + crypto.sign('sha256', Buffer.from(text), badSignature ? wrongKey : privateKey).toString('base64url');
  };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    calls.push({ path: req.url, auth: req.headers.authorization, raw });
    const json = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.url === '/.well-known/openid-configuration') return json({
      issuer: ISSUER, jwks_uri: ISSUER + '/.well-known/jwks.json', revocation_endpoint: ISSUER + '/api/accounts/oauth/revoke',
    });
    if (req.url === '/.well-known/jwks.json') return json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'one', use: 'sig', alg: 'RS256' }] });
    if (req.url === '/api/accounts/oauth/token') {
      const form = Object.fromEntries(new URLSearchParams(raw));
      if (form.grant_type === 'refresh_token' && fixture.refreshError) return json({ error: fixture.refreshError }, 400);
      if (form.grant_type === 'refresh_token') {
        return json({ access_token: 'fixture-fresh-access', refresh_token: 'fixture-fresh-refresh', token_type: 'Bearer', expires_in: 3600 });
      }
      return json({
        access_token: 'fixture-first-access', refresh_token: 'fixture-first-refresh', token_type: 'Bearer',
        expires_in: fixture.exchange.expiry ?? 3600, scope: fixture.exchange.scopes ?? SCOPES,
        id_token: jwt(form.client_id, fixture.nonce),
      });
    }
    if (req.url === '/api/accounts/oauth/revoke') { res.writeHead(fixture.revokeStatus ?? 200); return res.end(); }
    if (req.url === '/v1/models') return json({ models: fixture.catalog });
    if (req.url === '/v1/responses') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const data = fixture.event ?? { type: 'response.completed', response: { status: 'completed' } };
      return res.end('event: ' + data.type + '\r\ndata: ' + JSON.stringify(data) + '\r\n\r\n');
    }
    return json({}, 404);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  fixture.env = { BOT_DOT_REACH: 'local', BOT_DOT_TEST_CHATGPT_URL: `http://127.0.0.1:${server.address().port}` };
  return fixture;
}

async function begin(srv, provider, body = {}) {
  const started = await srv.api('/setup/chatgpt/login', { method: 'POST', body });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  const launch = await fetch(started.data.url, { redirect: 'manual' });
  assert.equal(launch.status, 302);
  const authorization = new URL(launch.headers.get('location'));
  assert.equal(authorization.origin + authorization.pathname, ISSUER + '/api/accounts/authorize');
  provider.nonce = authorization.searchParams.get('nonce');
  return authorization.searchParams;
}

async function callback(params, replacement = {}) {
  const url = new URL(params.get('redirect_uri'));
  url.search = new URLSearchParams({ state: params.get('state'), code: 'fixture-code', client_id: CLIENT, ...replacement });
  return fetch(url, { redirect: 'manual' });
}

test('the local owner registers botdot using OAuth and gets only models discovered with a completed inference', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: provider.env });
  t.after(() => srv.stop());
  const setupKey = 'a'.repeat(48);
  const door = await startFrontDoor({
    env: { FRONT_DOOR_ONE_ACCOUNT: 'tester', FRONT_DOOR_SETUP_KEY: setupKey },
    sockets: path.join(srv.dir, 'fd'),
  });
  t.after(() => door.stop());
  const browser = door.browser();
  const key = passkey.create({ rpId: door.rpId, origin: door.origin });
  const signUp = '/sign-up/' + setupKey;
  const options = await browser.post(signUp + '/options', { name: 'tester' });
  assert.equal(options.status, 200, options.text);
  assert.equal((await browser.post(signUp, { name: 'tester', credential: key.register(options.data.publicKey) })).status, 201);
  const viaDoor = { api: (url, opts = {}) => opts.method === 'POST'
    ? browser.post('/api' + url, opts.body) : browser.get('/api' + url) };
  assert.equal((await door.request('POST', '/api/setup/chatgpt/login', { body: {}, headers: { 'X-Bot-Dot': '1' } })).status, 401);
  assert.equal((await browser.get('/auth/callback')).status, 404);
  const params = await begin(viaDoor, provider);
  assert.equal(params.get('client_id'), 'dynamic_agent_client');
  assert.equal(params.get('agent_name_hint'), 'botdot');
  assert.match(params.get('ext_agent_host_id'), /^urn:uuid:/);
  assert.equal(params.get('scope'), SCOPES);
  assert.equal(params.get('resource'), RESOURCE);
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal(new URL(params.get('redirect_uri')).hostname, '127.0.0.1');
  assert.equal((await callback(params, { state: 'wrong-state' })).status, 400);
  assert.equal(provider.calls.length, 0);
  assert.equal((await callback(params)).status, 303);
  const exchange = Object.fromEntries(new URLSearchParams(provider.calls.find((call) => call.path.endsWith('/oauth/token')).raw));
  assert.equal(exchange.client_id, CLIENT);
  assert.equal(exchange.redirect_uri, params.get('redirect_uri'));
  assert.equal(exchange.resource, RESOURCE);
  assert.equal(crypto.createHash('sha256').update(exchange.code_verifier).digest('base64url'), params.get('code_challenge'));
  assert.equal((await callback(params)).status, 400);
  const { data } = await viaDoor.api('/setup/chatgpt');
  assert.equal(fs.statSync(path.join(srv.dir, 'config', 'chatgpt-plan.json')).mode & 0o777, 0o600);
  assert.equal(data.connections[0].status, 'ready');
  assert.equal(data.connections[0].email, 'person@example.test');
  assert.equal(data.connections[0].background, false);
  assert.deepEqual(data.connections[0].models, [{ id: 'fixture-plan-model', name: 'Plan model' }]);
  assert.ok(!JSON.stringify(data).includes('fixture-first-'));
  const modelCall = provider.calls.find((call) => call.path === '/v1/models');
  const inference = provider.calls.find((call) => call.path === '/v1/responses');
  assert.equal(modelCall.auth, 'Bearer fixture-first-access');
  assert.equal(inference.auth, modelCall.auth);
  assert.deepEqual(JSON.parse(inference.raw), {
    model: 'fixture-plan-model', input: [{ role: 'user', content: 'Reply with OK.' }], store: false, stream: true,
  });
});

test('declined consent and invalid identity never reach the model endpoints', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: provider.env });
  t.after(() => srv.stop());
  for (const exchange of [
    { badSignature: true },
    { claims: { nonce: 'another-attempt' } },
    { claims: { iss: 'https://other.invalid' } },
    { claims: { aud: 'oaiapp_different' } },
    { claims: { exp: 1 } },
  ]) {
    provider.exchange = exchange;
    await callback(await begin(srv, provider));
    assert.deepEqual((await srv.api('/setup/chatgpt')).data.connections, []);
  }
  provider.exchange = { scopes: SCOPES.replace(' chatgpt.tokens.use.direct', '') };
  await callback(await begin(srv, provider));
  const { data: { connections: [choice] } } = await srv.api('/setup/chatgpt');
  assert.equal(choice.status, 'consent_required');
  assert.ok(!provider.calls.some((call) => call.path.startsWith('/v1/')));
  provider.exchange = {};
  const next = await begin(srv, provider, { connection: choice.id, consent: true });
  assert.equal(next.get('client_id'), CLIENT);
  assert.equal(next.get('agent_name_hint'), null);
  assert.equal(next.get('prompt'), 'consent');
  assert.match(next.get('id_token_hint'), /\./);
  await callback(next, { client_id: CLIENT + '_different' });
  assert.equal((await srv.api('/setup/chatgpt')).data.connections[0].status, 'consent_required');
  const returning = await begin(srv, provider, { connection: choice.id });
  provider.exchange = { claims: { sub: 'person-two' } };
  await callback(returning);
  assert.equal((await srv.api('/setup/chatgpt')).data.connections[0].status, 'consent_required');
  const declined = await begin(srv, provider, { connection: choice.id });
  await callback(declined, { error: 'access_denied' });
  assert.ok(!provider.calls.some((call) => call.path.startsWith('/v1/')));
});

test('one refresh serves concurrent connection checks and sign-out revokes the last token after restart', async (t) => {
  const provider = await openAI(t);
  provider.exchange = { expiry: 10 };
  const srv = await startServer({ env: provider.env });
  t.after(() => srv.stop());
  const first = await begin(srv, provider);
  await callback(first);
  const { id } = (await srv.api('/setup/chatgpt')).data.connections[0];
  const check = () => srv.api('/setup/chatgpt/' + id + '/check', { method: 'POST' });
  const results = await Promise.all([check(), check(), check()]);
  assert.ok(results.every(({ status, data }) => status === 200 && data.status === 'ready'), JSON.stringify(results));
  const refreshes = provider.calls.filter(({ raw }) => new URLSearchParams(raw).get('grant_type') === 'refresh_token');
  assert.equal(refreshes.length, 1);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(refreshes[0].raw)), {
    grant_type: 'refresh_token', client_id: CLIENT, resource: RESOURCE, refresh_token: 'fixture-first-refresh',
  });
  assert.ok(provider.calls.some(({ path, auth }) => path === '/v1/responses' && auth === 'Bearer fixture-fresh-access'));
  await srv.stop();
  const restarted = await startServer({ dir: srv.dir, env: provider.env });
  t.after(() => restarted.stop());
  assert.equal((await restarted.api('/setup/chatgpt')).data.connections[0].status, 'ready');
  const out = await restarted.api('/setup/chatgpt/' + id, { method: 'DELETE' });
  assert.deepEqual(out.data, { revoked: true });
  assert.deepEqual(Object.fromEntries(new URLSearchParams(provider.calls.find(({ path }) => path.endsWith('/oauth/revoke')).raw)), {
    token: 'fixture-fresh-refresh', client_id: CLIENT, token_type_hint: 'refresh_token',
  });
  const reconnect = await begin(restarted, provider, { connection: id });
  assert.equal(reconnect.get('ext_agent_host_id'), first.get('ext_agent_host_id'));
  assert.equal(reconnect.get('client_id'), CLIENT);
  assert.equal(reconnect.get('id_token_hint'), null);
  const callbackUrl = new URL(reconnect.get('redirect_uri'));
  callbackUrl.search = new URLSearchParams({ state: reconnect.get('state'), code: 'fixture-code' });
  assert.equal((await fetch(callbackUrl, { redirect: 'manual' })).status, 303);
  assert.equal((await restarted.api('/setup/chatgpt')).data.connections[0].id, id);
});

test('an unfinished stream, a plan restriction and an unknown reset stay scoped to the registration', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: provider.env });
  t.after(() => srv.stop());
  provider.event = { type: 'response.output_text.delta', delta: 'OK' };
  await callback(await begin(srv, provider));
  const { id } = (await srv.api('/setup/chatgpt')).data.connections[0];
  assert.equal((await srv.api('/setup/chatgpt')).data.connections[0].status, 'unverified');
  provider.event = { type: 'response.failed', response: { error: { code: 'subscription_sharing_user_not_eligible' } } };
  const check = () => srv.api('/setup/chatgpt/' + id + '/check', { method: 'POST' });
  assert.equal((await check()).data.status, 'ineligible');
  provider.event = { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } };
  const held = await check();
  assert.equal(held.data.status, 'held');
  assert.equal(held.data.backAt, undefined);
  provider.event = { type: 'response.completed', response: { status: 'completed' } };
  await callback(await begin(srv, provider), { client_id: 'oaiapp_other' });
  assert.deepEqual((await srv.api('/setup/chatgpt')).data.connections.map((item) => item.status), ['held', 'ready']);
  assert.equal((await check()).data.status, 'ready');
});

test('remote installs, cross-origin writes, Chief tools and the internal listener cannot start OAuth', async (t) => {
  const provider = await openAI(t);
  const [local, remote, managed] = await Promise.all([
    startServer({ env: provider.env }),
    startServer({ env: { ...provider.env, BOT_DOT_REACH: 'public' } }),
    startServer({ env: { ...provider.env, BOT_DOT_MANAGED: '1' } }),
  ]);
  t.after(() => Promise.all([local, remote, managed].map((srv) => srv.stop())));
  const options = { method: 'POST', body: {} };
  assert.equal((await remote.api('/setup/chatgpt/login', options)).status, 404);
  assert.equal((await managed.api('/setup/chatgpt/login', options)).status, 404);
  assert.equal((await local.asChief('/setup/chatgpt/login', options)).status, 403);
  assert.equal((await local.api('/setup/chatgpt/login', { ...options, headers: { Origin: 'https://other.test' } })).status, 403);
  const internal = await fetch(`http://127.0.0.1:${local.botdotPort}/api/setup/chatgpt/login`, {
    method: 'POST', headers: { 'X-Bot-Dot': '1', 'X-Botdot-ChatGPT-Port': String(new URL(local.base).port) }, body: '{}',
  });
  assert.equal(internal.status, 403);
  assert.equal(provider.calls.length, 0);
});

test('terminal refresh clears the session, while failed remote revocation still signs out locally', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: provider.env });
  t.after(() => srv.stop());
  provider.exchange = { expiry: 10 };
  await callback(await begin(srv, provider));
  const { id } = (await srv.api('/setup/chatgpt')).data.connections[0];
  provider.refreshError = 'invalid_grant';
  assert.equal((await srv.api('/setup/chatgpt/' + id + '/check', { method: 'POST' })).data.status, 'reconnect');
  assert.ok(!(await begin(srv, provider, { connection: id })).has('id_token_hint'));
  provider.exchange = {};
  provider.refreshError = null;
  await callback(await begin(srv, provider, { connection: id }));
  provider.revokeStatus = 503;
  assert.deepEqual((await srv.api('/setup/chatgpt/' + id, { method: 'DELETE' })).data, { revoked: false });
  assert.equal(provider.calls.filter(({ path }) => path.endsWith('/oauth/revoke')).length, 3);
  assert.equal((await srv.api('/setup/chatgpt')).data.connections[0].status, 'signed_out');
  assert.ok(!fs.readFileSync(path.join(srv.dir, 'config', 'chatgpt-plan.json'), 'utf8').includes('fixture-first-'));
});
