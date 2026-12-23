const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { once } = require('node:events');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { startFrontDoor } = require('./front-door-helpers');
const passkey = require('./fixtures/soft-passkey');
const { startServer, makeBot, waitFor, fakeConnectedApp } = require('./helpers');
const { projectKeyProvider, firstKey, secondKey, model: projectModel } = require('./fixtures/openai-project-key');
const { modelServer } = require('./fixtures/custom-responses');
const { chatServer } = require('./fixtures/chat-completions');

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
      if (fixture.exchangeError) return json({ error: fixture.exchangeError }, 400);
      return json({
        access_token: 'fixture-first-access', refresh_token: 'fixture-first-refresh', token_type: 'Bearer',
        expires_in: fixture.exchange.expiry ?? 3600, scope: fixture.exchange.scopes ?? SCOPES,
        id_token: jwt(form.client_id, fixture.nonce),
      });
    }
    if (req.url === '/api/accounts/oauth/revoke') { res.writeHead(fixture.revokeStatus ?? 200); return res.end(); }
    if (req.url === '/v1/models') return json({ models: fixture.catalog });
    if (req.url === '/v1/responses') {
      const { responseType = 'text/event-stream' } = fixture;
      res.writeHead(200, responseType === null ? {} : { 'Content-Type': responseType });
      const body = JSON.parse(raw);
      if (body.observed && fixture.runGate) await fixture.runGate;
      const runEvent = body.observed && req.headers.authorization.startsWith('Bearer fixture-') && fixture.runEvent;
      const data = runEvent || fixture.event || { type: 'response.completed', response: { status: 'completed' } };
      if (fixture.native && !fixture.event) {
        const text = 'Codex used the ChatGPT plan.';
        const namespaces = body.tools || [];
        const tool = !body.input.some(({ type }) => type === 'function_call_output') && [
          ['mcp__self', 'list_jobs'], ['mcp__botdot', 'list_bots'],
        ].find(([namespace, name]) => namespaces.some((entry) => entry.name === namespace && entry.tools?.some((tool) => tool.name === name)));
        const item = tool
          ? { id: 'fc_1', type: 'function_call', namespace: tool[0], name: tool[1], call_id: 'call_1', arguments: '{}', status: 'completed' }
          : { id: 'msg_1', type: 'message', phase: 'final_answer', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }], status: 'completed' };
        const response = { id: tool ? 'resp_1' : 'resp_2', status: 'completed', model: body.model, output: [item],
          usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } };
        const send = (type, fields) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`);
        send('response.created', { response: { ...response, status: 'in_progress', output: [] } });
        send('response.output_item.added', { output_index: 0, item: { ...item, ...(tool ? { arguments: '' } : { content: [] }), status: 'in_progress' } });
        if (!tool) send('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: text });
        send('response.output_item.done', { output_index: 0, item });
        send('response.completed', { response });
        return res.end();
      }
      if (body.observed) data.fixture = fixture.runReply || { text: 'Reply for ' + body.observed.prompt };
      return res.end('data: ' + JSON.stringify(data) + '\r\n\r\n');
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
  assert.deepEqual(data.connections[0].models, [{ id: 'fixture-plan-model', name: 'Plan model', efforts: [] }]);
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


test('an expired code uses a fresh OAuth attempt with the issued client, without saving a registration early', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: provider.env });
  t.after(() => srv.stop());
  provider.exchangeError = 'invalid_grant';
  const first = await begin(srv, provider);
  await callback(first);
  assert.equal((await srv.api('/setup/chatgpt')).data.connections.length, 0);
  provider.exchangeError = null;
  const next = await begin(srv, provider);
  assert.equal(next.get('client_id'), CLIENT);
  assert.notEqual(next.get('state'), first.get('state'));
  assert.notEqual(next.get('code_challenge'), first.get('code_challenge'));
  await callback(next);
  assert.equal((await srv.api('/setup/chatgpt')).data.connections[0].status, 'ready');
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

  const ready = (await srv.api('/setup/chatgpt')).data.connections;
  provider.event = { type: 'response.failed', response: { error: { code: 'server_error' } } };
  const unavailable = await check();
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.data.error, 'ChatGPT could not check this connection. Try again.');
  assert.deepEqual((await srv.api('/setup/chatgpt')).data.connections, ready);
});

test('a Responses stream without a content type reports plan limits and still needs completed inference', async (t) => {
  const provider = await openAI(t);
  provider.responseType = null;
  provider.event = { type: 'response.failed', response: { status: 'failed', error: { code: 'subscription_sharing_usage_limit_exceeded' } } };
  const srv = await startServer({ env: provider.env });
  t.after(() => srv.stop());
  await callback(await begin(srv, provider));
  const { data: { connections: [held] } } = await srv.api('/setup/chatgpt');
  assert.equal(held.status, 'held');
  assert.deepEqual(held.models, []);
  const check = () => srv.api('/setup/chatgpt/' + held.id + '/check', { method: 'POST' });

  provider.event = { type: 'response.output_text.delta', delta: 'OK' };
  assert.equal((await check()).status, 503);
  assert.equal((await srv.api('/setup/chatgpt')).data.connections[0].status, 'held');

  provider.event = { type: 'response.completed', response: { status: 'completed' } };
  provider.responseType = 'application/json';
  assert.equal((await check()).status, 503);
  provider.responseType = null;
  const recovered = await check();
  assert.equal(recovered.data.status, 'ready');
  assert.deepEqual(recovered.data.models, [{ id: 'fixture-plan-model', name: 'Plan model', efforts: [] }]);
});

test('cross-origin writes, Chief tools and the internal listener cannot start OAuth', async (t) => {
  const provider = await openAI(t);
  const local = await startServer({ env: provider.env });
  t.after(() => local.stop());
  const options = { method: 'POST', body: {} };
  assert.equal((await local.asChief('/setup/chatgpt/login', options)).status, 403);
  assert.equal((await local.api('/setup/chatgpt/login', { ...options, headers: { Origin: 'https://other.test' } })).status, 403);
  const internal = await fetch(`http://127.0.0.1:${local.botdotPort}/api/setup/chatgpt/login`, {
    method: 'POST', headers: { 'X-Bot-Dot': '1', 'X-Botdot-ChatGPT-Port': String(new URL(local.base).port) }, body: '{}',
  });
  assert.equal(internal.status, 403);
  assert.equal(provider.calls.length, 0);
});

// A server the owner's browser is not on: public, tailnet or managed, or a machine of several accounts. Its front door
// sends no loopback port, so sign-in is by pasting the address back.
const REMOTE = [['public', { BOT_DOT_REACH: 'public' }], ['tailnet', { BOT_DOT_REACH: 'tailnet' }],
  ['managed', { BOT_DOT_REACH: 'public', BOT_DOT_MANAGED: '1' }]];

async function beginRemote(srv, provider, body = {}) {
  const started = await srv.api('/setup/chatgpt/login', { method: 'POST', body });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  assert.equal(started.data.paste, true);
  const authorization = new URL(started.data.url);
  assert.equal(authorization.origin + authorization.pathname, ISSUER + '/api/accounts/authorize');
  provider.nonce = authorization.searchParams.get('nonce');
  return authorization.searchParams;
}

// The address the browser is left on after consent, as the owner copies it.
function address(params, replacement = {}) {
  const url = new URL(params.get('redirect_uri'));
  url.search = new URLSearchParams({ state: params.get('state'), code: 'fixture-code', client_id: CLIENT, ...replacement });
  return url.href;
}
const paste = (srv, text) => srv.api('/setup/chatgpt/login/paste', { method: 'POST', body: { address: text } });

for (const [reach, env] of REMOTE) {
  test(`on a ${reach} install the plan is offered and the owner finishes sign-in by pasting the browser's address`, async (t) => {
    const provider = await openAI(t);
    const srv = await startServer({ env: { ...provider.env, ...env } });
    t.after(() => srv.stop());
    assert.ok((await srv.api('/version')).data.features.includes('chatgpt-plan'));
    const setup = (await srv.api('/setup')).data;
    assert.deepEqual(setup.chatgpt, { connections: [], signingIn: false, signInResult: null });
    assert.equal((await srv.api('/setup/chatgpt')).status, 200);

    const params = await beginRemote(srv, provider);
    assert.equal(params.get('client_id'), 'dynamic_agent_client');
    assert.equal(params.get('scope'), SCOPES);
    assert.equal(params.get('code_challenge_method'), 'S256');
    const redirect = new URL(params.get('redirect_uri'));
    assert.equal(redirect.origin, 'http://127.0.0.1:41735');
    assert.equal(redirect.pathname, '/auth/callback');
    assert.deepEqual((await srv.api('/setup/chatgpt')).data, { connections: [], signingIn: true, pasteBack: true, signInResult: null });

    const done = await paste(srv, '  ' + address(params) + '\n');
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.equal(done.data.signingIn, false);
    assert.equal(done.data.signInResult, 'ready');
    assert.equal(done.data.pasteBack, undefined);
    const [connection] = done.data.connections;
    assert.equal(connection.status, 'ready');
    assert.equal(connection.email, 'person@example.test');
    assert.deepEqual(connection.models, [{ id: 'fixture-plan-model', name: 'Plan model', efforts: [] }]);
    const exchange = Object.fromEntries(new URLSearchParams(provider.calls.find((call) => call.path.endsWith('/oauth/token')).raw));
    assert.equal(exchange.code, 'fixture-code');
    assert.equal(exchange.redirect_uri, params.get('redirect_uri'));
    assert.equal(crypto.createHash('sha256').update(exchange.code_verifier).digest('base64url'), params.get('code_challenge'));
    assert.ok(!JSON.stringify(done.data).includes('fixture-first-'));
    assert.equal(fs.statSync(path.join(srv.dir, 'config', 'chatgpt-plan.json')).mode & 0o777, 0o600);
    // The attempt is spent: the same address cannot finish anything again.
    assert.equal((await paste(srv, address(params))).status, 400);
    assert.equal(provider.calls.filter((call) => call.path.endsWith('/oauth/token')).length, 1);
    // Models of the plan are choices for the account, as on a local install.
    const choices = (await srv.api('/settings')).data.models.filter(({ provider: p }) => p === 'chatgpt:' + connection.id);
    assert.equal(choices.length, 1);
    const chosen = 'chatgpt:' + connection.id + ':fixture-plan-model';
    assert.equal((await srv.api('/setup', { method: 'PUT', body: { chatgptModel: chosen } })).status, 200);
    const after = (await srv.api('/setup')).data;
    assert.equal(after.chatgptModel, chosen);
    assert.equal(after.chatgptReady, true);
  });
}

const catchFlag = (srv, catching) => srv.api('/setup/chatgpt/login/catch', { method: 'PUT', body: { catching } });

test('an app that catches the redirect says so, the page waits, and the address it sends on finishes the attempt (ADR 346)', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: { ...provider.env, BOT_DOT_REACH: 'public' } });
  t.after(() => srv.stop());
  // An older app says nothing: the paste field, as before.
  const plain = await beginRemote(srv, provider);
  assert.deepEqual((await srv.api('/setup/chatgpt')).data, { connections: [], signingIn: true, pasteBack: true, signInResult: null });
  // The app listens after it opened the sign-in page, and takes it back when the port turns out busy.
  assert.equal((await catchFlag(srv, true)).data.catching, true);
  assert.deepEqual((await srv.api('/setup/chatgpt')).data, { connections: [], signingIn: true, pasteBack: true, catching: true, signInResult: null });
  assert.equal((await catchFlag(srv, false)).data.catching, undefined);
  assert.equal((await catchFlag(srv, 'yes')).data.catching, undefined, 'only true is true');
  await srv.api('/setup/chatgpt/login', { method: 'DELETE' });

  // An app that knows before it starts says so in the request, and the answer says it was heard.
  const params = await beginRemote(srv, provider, { catching: true });
  assert.notEqual(params.get('state'), plain.get('state'));
  const status = (await srv.api('/setup/chatgpt')).data;
  assert.equal(status.catching, true);
  assert.equal(status.pasteBack, true);
  // What the app forwards is the browser's address with the loopback host, as a pasted one: the same finish.
  const done = await paste(srv, address(params));
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(done.data.signInResult, 'ready');
  assert.equal(done.data.message, 'Signed in. You can close this tab and go back to botdot.');
  assert.equal(done.data.catching, undefined, 'a finished attempt is not waiting for anything');
  assert.equal((await catchFlag(srv, true)).status, 400, 'no attempt, nothing to catch');
});

test('an app cannot say it catches where there is no pasted-back attempt, and a wrong or second request ends nothing', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: { ...provider.env, BOT_DOT_REACH: 'public' } });
  t.after(() => srv.stop());
  assert.equal((await catchFlag(srv, true)).status, 400, 'no attempt');
  const params = await beginRemote(srv, provider, { catching: true });
  // Another attempt's state, or an address that is not the callback, is refused and the attempt stays.
  const other = await paste(srv, address(params, { state: 'someone-else' }));
  assert.equal(other.status, 400);
  assert.equal(other.data.message, undefined);
  assert.equal((await paste(srv, 'http://127.0.0.1:41735/other?code=c&state=' + params.get('state'))).status, 400);
  assert.equal((await srv.api('/setup/chatgpt')).data.catching, true);
  assert.equal((await paste(srv, address(params))).data.signInResult, 'ready');
  assert.equal((await paste(srv, address(params))).status, 400, 'the second request finishes nothing');
  assert.equal(provider.calls.filter((call) => call.path.endsWith('/oauth/token')).length, 1);
  // A denial is said as such, and an attempt that ran out says nothing is waiting.
  const denied = await beginRemote(srv, provider, { catching: true });
  const refusal = await paste(srv, address(denied, { code: undefined, error: 'access_denied' }));
  assert.equal(refusal.data.signInResult, 'denied');
  assert.equal(refusal.data.message, 'ChatGPT sign-in did not finish. Go back to botdot and start again.');
  // On a server of its own, where an attempt lasts 0.6 s: the ones above must not run out on a busy machine (#2604).
  const short = await startServer({ env: { ...provider.env, BOT_DOT_REACH: 'public', BOT_DOT_TEST_CHATGPT_ATTEMPT_MS: '600' } });
  t.after(() => short.stop());
  const late = await beginRemote(short, provider, { catching: true });
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal((await short.api('/setup/chatgpt')).data.catching, undefined);
  assert.equal((await catchFlag(short, true)).status, 400, 'an attempt that expired cannot be caught');
  assert.equal((await paste(short, address(late))).status, 400);
});

test('the paste answer and the catch call are the owner\'s own, as the other ChatGPT routes', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: { ...provider.env, BOT_DOT_REACH: 'public' } });
  t.after(() => srv.stop());
  await beginRemote(srv, provider);
  assert.equal((await srv.api('/setup/chatgpt/login/catch', { method: 'PUT', body: { catching: true }, headers: { Origin: 'https://other.test' } })).status, 403);
  assert.equal((await srv.asChief('/setup/chatgpt/login/catch', { method: 'PUT', body: { catching: true } })).status, 403);
  assert.equal((await srv.api('/setup/chatgpt/login/catch', { method: 'POST', body: { catching: true } })).status, 404);
  assert.equal((await srv.api('/setup/chatgpt')).data.catching, undefined);
});

test('a pasted address with another attempt\'s state, no code, or from another host does not finish or end the attempt', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: { ...provider.env, BOT_DOT_REACH: 'public' } });
  t.after(() => srv.stop());
  const params = await beginRemote(srv, provider);
  const refused = [
    [address(params, { state: 'wrong-state' }), 'Unknown or expired sign-in'],
    [address(params, { state: params.get('state') + 'x' }), 'Unknown or expired sign-in'],
    [address(params) + '&state=' + params.get('state'), 'Unknown or expired sign-in'],
    [address(params).replace(/code=[^&]*&?/, ''), 'That is not the address ChatGPT sent your browser to.'],
    [address(params).replace('127.0.0.1:41735', 'evil.test'), 'That is not the address ChatGPT sent your browser to.'],
    [address(params).replace('http://127.0.0.1', 'https://127.0.0.1'), 'That is not the address ChatGPT sent your browser to.'],
    [address(params).replace('127.0.0.1:41735', '127.0.0.1:9999'), 'That is not the address ChatGPT sent your browser to.'],
    [address(params).replace('/auth/callback', '/other'), 'That is not the address ChatGPT sent your browser to.'],
    [address(params).replace('http://', 'http://user:pass@'), 'That is not the address ChatGPT sent your browser to.'],
    ['https://auth.openai.com/api/accounts/authorize?code=fixture-code&state=' + params.get('state'), 'That is not the address ChatGPT sent your browser to.'],
    ['fixture-code', 'That is not the address ChatGPT sent your browser to.'],
    ['', 'That is not the address ChatGPT sent your browser to.'],
  ];
  for (const [text, error] of refused) {
    const result = await paste(srv, text);
    assert.equal(result.status, 400, text);
    assert.equal(result.data.error, error, text);
  }
  assert.equal((await srv.api('/setup/chatgpt/login/paste', { method: 'POST', body: { address: 42 } })).status, 400);
  assert.equal((await srv.api('/setup/chatgpt/login/paste', { method: 'POST', body: {} })).status, 400);
  assert.ok(!provider.calls.some((call) => call.path.endsWith('/oauth/token')));
  assert.equal((await srv.api('/setup/chatgpt')).data.signingIn, true);
  // The right address still finishes it afterwards, and localhost is the same loopback.
  const done = await paste(srv, address(params).replace('127.0.0.1', 'localhost'));
  assert.equal(done.data.connections[0].status, 'ready');
});

test('a pasted address after the attempt expired, was cancelled or was never begun finishes nothing', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: { ...provider.env, BOT_DOT_REACH: 'public', BOT_DOT_TEST_CHATGPT_ATTEMPT_MS: '600' } });
  t.after(() => srv.stop());
  const never = await paste(srv, 'http://127.0.0.1:41735/auth/callback?code=fixture-code&state=anything');
  assert.equal(never.status, 400);
  assert.equal(never.data.error, 'Unknown or expired sign-in');
  const params = await beginRemote(srv, provider);
  assert.equal((await srv.api('/setup/chatgpt/login', { method: 'DELETE' })).data.signingIn, false);
  assert.equal((await paste(srv, address(params))).status, 400);
  const expiring = await beginRemote(srv, provider);
  await new Promise((resolve) => setTimeout(resolve, 800));
  const late = await paste(srv, address(expiring));
  assert.equal(late.status, 400);
  assert.equal(late.data.error, 'Unknown or expired sign-in');
  const { data } = await srv.api('/setup/chatgpt');
  assert.deepEqual(data, { connections: [], signingIn: false, signInResult: 'failed' });
  assert.ok(!provider.calls.some((call) => call.path.endsWith('/oauth/token')));
});

test('a pasted address that OpenAI denied or that fails identity checks leaves no connection', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: { ...provider.env, BOT_DOT_REACH: 'public' } });
  t.after(() => srv.stop());
  const denied = await beginRemote(srv, provider);
  const refusal = await paste(srv, address(denied, { code: undefined, error: 'access_denied' }));
  assert.equal(refusal.status, 200);
  assert.equal(refusal.data.signInResult, 'denied');
  for (const exchange of [{ badSignature: true }, { claims: { nonce: 'another-attempt' } }, { claims: { aud: 'oaiapp_different' } }]) {
    provider.exchange = exchange;
    const params = await beginRemote(srv, provider);
    const result = await paste(srv, address(params));
    assert.equal(result.data.signInResult, 'failed');
    assert.deepEqual(result.data.connections, []);
  }
  assert.ok(!provider.calls.some((call) => call.path.startsWith('/v1/')));
  provider.exchange = { scopes: SCOPES.replace(' chatgpt.tokens.use.direct', '') };
  const missing = await paste(srv, address(await beginRemote(srv, provider)));
  assert.equal(missing.data.connections[0].status, 'consent_required');
  assert.ok(!provider.calls.some((call) => call.path.startsWith('/v1/')));
});

test('on a remote server the management routes answer the owner session only and keep the same-origin check', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: { ...provider.env, BOT_DOT_REACH: 'public' } });
  t.after(() => srv.stop());
  const login = { method: 'POST', body: {} };
  assert.equal((await srv.api('/setup/chatgpt/login', { ...login, headers: { Origin: 'https://other.test' } })).status, 403);
  assert.equal((await srv.api('/setup/chatgpt/login/paste', { method: 'POST', body: { address: 'x' }, headers: { Origin: 'https://other.test' } })).status, 403);
  assert.equal((await srv.asChief('/setup/chatgpt', {})).status, 403);
  assert.equal((await srv.asChief('/setup/chatgpt/login', login)).status, 403);
  assert.equal((await srv.asChief('/setup/chatgpt/login/paste', { method: 'POST', body: { address: 'x' } })).status, 403);
  for (const headers of [{ 'X-Botdot-Room': '1' }, { 'X-Botdot-Sandbox': '1' }]) {
    for (const refused of [await srv.api('/setup/chatgpt/login', { ...login, headers }), await srv.api('/setup/chatgpt', { headers })]) {
      assert.ok([403, 404, 405].includes(refused.status), JSON.stringify(headers));
    }
    const setup = await srv.api('/setup', { headers });
    assert.ok(setup.status !== 200 || !('chatgpt' in setup.data), JSON.stringify(headers));
  }
  const internal = await fetch(`http://127.0.0.1:${srv.botdotPort}/api/setup/chatgpt/login`, {
    method: 'POST', headers: { 'X-Bot-Dot': '1' }, body: '{}',
  });
  assert.ok([403, 404].includes(internal.status));
  assert.equal(provider.calls.length, 0);
  const sameOrigin = await srv.api('/setup/chatgpt/login', { ...login, headers: { Origin: srv.base } });
  assert.equal(sameOrigin.status, 200);
  assert.equal(sameOrigin.data.paste, true);
});

test('each account of a machine keeps its own ChatGPT connections', async (t) => {
  const provider = await openAI(t);
  const [first, second] = await Promise.all([
    startServer({ env: { ...provider.env, BOT_DOT_REACH: 'public' } }),
    startServer({ env: { ...provider.env, BOT_DOT_REACH: 'public' } }),
  ]);
  t.after(() => Promise.all([first, second].map((srv) => srv.stop())));
  await paste(first, address(await beginRemote(first, provider)));
  assert.equal((await first.api('/setup/chatgpt')).data.connections.length, 1);
  assert.deepEqual((await second.api('/setup/chatgpt')).data.connections, []);
  assert.ok(fs.existsSync(path.join(first.dir, 'config', 'chatgpt-plan.json')));
  assert.ok(!fs.existsSync(path.join(second.dir, 'config', 'chatgpt-plan.json')));
});

test('a damaged private record does not put its contents into an error or the log', async (t) => {
  const srv = await startServer({ env: { BOT_DOT_REACH: 'local' } });
  t.after(() => srv.stop());
  const config = path.join(srv.dir, 'config');
  fs.mkdirSync(config, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(config, 'chatgpt-plan.json'), 'fixture-credential-in-damaged-file', { mode: 0o600 });
  const result = await srv.api('/setup/chatgpt');
  assert.equal(result.status, 400);
  assert.match(result.data.error, /Invalid ChatGPT credential file/);
  assert.doesNotMatch(JSON.stringify(srv.log), /fixture-credential-in-damaged-file/);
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

test('Setup selects a plan for the Chief and two bots alongside Claude and each independently keyed Codex connection', async (t) => {
  const provider = await openAI(t);
  const project = await projectKeyProvider();
  t.after(() => project.close());
  const customKey = 'fixture-chatgpt-test-custom-key';
  const custom = await modelServer(t, '/custom/v1', customKey, projectModel, 'Reply from Custom Responses.', { native: false });
  const chatKey = 'fixture-chatgpt-test-chat-key';
  const compatibleChat = await chatServer(t, { model: projectModel, key: chatKey });
  provider.catalog = [{ slug: projectModel, display_name: 'Plan model', visibility: 'list' }];
  provider.exchange = { expiry: 10 };
  const fixture = path.join(__dirname, 'fixtures', 'fake-codex.js');
  const srv = await startServer({ env: { ...provider.env, CODEX_BIN: fixture,
    BOT_DOT_TEST_OPENAI_URL: project.url, BOT_DOT_CUSTOM_RESPONSES_PRIVATE_URLS: [custom.baseUrl, compatibleChat.baseUrl].join(',') } });
  t.after(() => srv.stop());
  const signedOut = path.join(srv.out, 'signed-out');
  fs.writeFileSync(signedOut, '');
  await srv.api('/setup?fresh');
  await callback(await begin(srv, provider));
  fs.writeFileSync(path.join(srv.dir, 'config', 'codex-api-key'), 'operator-preview', { mode: 0o600 });
  const { id } = (await srv.api('/setup/chatgpt')).data.connections[0];
  const model = `chatgpt:${id}:${projectModel}`;
  const before = await srv.api('/setup');
  assert.equal(before.data.chatgpt.connections[0].status, 'ready');
  assert.equal(before.data.chatgptReady, false);
  assert.equal(before.data.modelReady, false);
  assert.equal((await srv.api('/setup', { method: 'PUT', body: { done: true, chatgptModel: model } })).status, 200);
  assert.equal((await srv.api('/setup')).data.chatgptReady, true);
  assert.equal((await srv.api('/setup')).data.modelReady, true);
  const projectId = `codex:project-key:${projectModel}`;
  const operatorId = `codex:${projectModel}`;
  assert.equal((await srv.api('/setup/openai-project-key', { method: 'PUT', body: { key: firstKey } })).data.status, 'ready');
  const customSaved = await srv.api('/setup/custom-responses', { method: 'POST',
    body: { name: 'Custom fixture', baseUrl: custom.baseUrl, model: projectModel, key: customKey } });
  assert.equal(customSaved.status, 201, JSON.stringify(customSaved.data));
  const customId = `codex:${customSaved.data.connections[0].id}:${projectModel}`;
  const chatSaved = await srv.api('/setup/custom-responses', { method: 'POST', body: {
    name: 'Chat Completions fixture', baseUrl: compatibleChat.baseUrl, model: projectModel, key: chatKey, protocol: 'chat-completions',
  } });
  assert.equal(chatSaved.status, 201, JSON.stringify(chatSaved.data));
  const chatConnection = chatSaved.data.connections.find(({ protocol }) => protocol === 'chat-completions');
  const chatModel = `codex:${chatConnection.id}:${projectModel}`;
  const setup = (await srv.api('/setup')).data;
  assert.equal(setup.claude.loggedIn, false);
  assert.equal(setup.chatgptReady, true);
  assert.equal(setup.openaiProjectKey.status, 'ready');
  assert.equal(setup.customResponses[0].status, 'ready');
  const configure = await srv.api('/settings');
  assert.equal(configure.data.settings.chiefModel, model);
  assert.equal(configure.data.settings.defaultModel, model);
  for (const id of [model, projectId, customId, chatModel]) assert.ok(configure.data.models.some((m) => m.id === id), id);
  fs.unlinkSync(signedOut);
  assert.equal((await srv.api('/setup?fresh')).data.claude.loggedIn, true);
  srv.reply('Reply from Claude.');
  const [a, b, keyBot, customBot, chatBot, operatorBot, claudeBot] = await Promise.all([
    makeBot(srv, { name: 'Plan writer', model }),
    makeBot(srv, { name: 'Plan reader', model }),
    makeBot(srv, { name: 'Project key bot', model: projectId }),
    makeBot(srv, { name: 'Custom Responses bot', model: customId }),
    makeBot(srv, { name: 'Chat Completions bot', model: chatModel }),
    makeBot(srv, { name: 'Operator bot', model: operatorId }),
    makeBot(srv, { name: 'Claude bot', model: 'sonnet' }),
  ]);
  const chat = await srv.api('/chief/chats', { method: 'POST', body: {} });
  const chatId = chat.data.id;
  assert.ok(chatId, JSON.stringify(chat.data));
  const gate = Promise.withResolvers();
  t.after(gate.resolve);
  provider.runGate = gate.promise;
  custom.block(gate.promise);
  compatibleChat.block(gate.promise);
  const [first, second, keyed, compatible, completion, operator, claude, chief] = await Promise.all([
    srv.api(`/bots/${a.id}/run`, { method: 'POST', body: { prompt: 'Write the report' } }),
    srv.api(`/bots/${b.id}/run`, { method: 'POST', body: { prompt: 'Read the report' } }),
    srv.api(`/bots/${keyBot.id}/run`, { method: 'POST', body: { prompt: 'Project key request' } }),
    srv.api(`/bots/${customBot.id}/run`, { method: 'POST', body: { prompt: 'Custom Responses request' } }),
    srv.api(`/bots/${chatBot.id}/run`, { method: 'POST', body: { prompt: 'Chat Completions request' } }),
    srv.api(`/bots/${operatorBot.id}/run`, { method: 'POST', body: { prompt: 'Operator request' } }),
    srv.api(`/bots/${claudeBot.id}/run`, { method: 'POST', body: { prompt: 'Claude request' } }),
    srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'Check the report' } }),
  ]);
  assert.equal(chief.status, 201, JSON.stringify(chief.data));
  const planTurns = () => provider.calls.filter(({ path, raw }) => path === '/v1/responses' && JSON.parse(raw).observed);
  const responsesTurn = () => custom.calls.find(({ body }) => JSON.stringify(body?.input)?.includes('Custom Responses request'));
  const chatTurn = () => compatibleChat.calls.find(({ body }) =>
    body.messages.some(({ content }) => content === 'Chat Completions request'));
  await waitFor(() => planTurns().length === 3 && responsesTurn() && chatTurn(),
    { what: 'the Chief and four bots to reach their three model connections together' });
  gate.resolve();
  const runs = await Promise.all([first, second, keyed, compatible, completion, operator, claude].map(({ data }) => srv.finished(data.id)));
  assert.deepEqual(runs.map(({ status, result }) => [status, result]), [
    ['success', 'Reply for Write the report'], ['success', 'Reply for Read the report'],
    ['success', 'Reply from the local OpenAI test provider.'], ['success', 'Reply from Custom Responses.'],
    ['success', 'A Chat Completions reply.'],
    ['success', 'Reply from the local OpenAI test provider.'], ['success', 'Reply from Claude.'],
  ]);
  await waitFor(async () => (await srv.api('/chief/chats/' + chatId)).data.messages?.some((m) => JSON.stringify(m).includes('Reply for')), { what: 'the Chief to answer' });
  assert.equal(provider.calls.filter(({ raw }) => new URLSearchParams(raw).get('grant_type') === 'refresh_token').length, 1);
  const responses = planTurns();
  assert.equal(responses.length, 3);
  assert.ok(responses.every(({ auth }) => auth === 'Bearer fixture-fresh-access'));
  const keyedRequests = project.requests.filter(({ body }) => body?.observed);
  assert.deepEqual(Object.fromEntries(keyedRequests.map(({ key, body }) => [body.observed.prompt, key])),
    { 'Project key request': firstKey, 'Operator request': 'operator-preview' });
  const customRequest = responsesTurn();
  assert.equal(customRequest.authorization, `Bearer ${customKey}`);
  assert.ok(custom.calls.every(({ authorization }) => authorization === `Bearer ${customKey}`));
  assert.equal(customRequest.body.store, false);
  const completionRequest = chatTurn();
  assert.equal(completionRequest.authorization, `Bearer ${chatKey}`);
  assert.ok(compatibleChat.calls.every(({ authorization }) => authorization === `Bearer ${chatKey}`));
  for (const { raw } of responses) {
    const { observed, store, background } = JSON.parse(raw);
    assert.equal(store, false);
    assert.equal(background, undefined);
    assert.equal(observed.planToken, false);
    assert.equal(observed.ephemeral, true);
  }
  const followup = await srv.api(`/bots/${a.id}/run`, { method: 'POST', body: { prompt: 'Add a conclusion' } });
  assert.equal((await srv.finished(followup.data.id)).status, 'success');
  assert.match(provider.calls.at(-1).raw, /Write the report/);

  provider.runEvent = { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } };
  const failed = await srv.api(`/bots/${a.id}/run`, { method: 'POST', body: { prompt: 'Try the ChatGPT plan' } });
  assert.equal((await srv.finished(failed.data.id)).status, 'error');
  const held = (await srv.api('/setup/chatgpt')).data.connections[0];
  assert.equal(held.status, 'held');
  assert.equal(held.backAt, undefined);
  const queued = await srv.api(`/bots/${a.id}/run`, { method: 'POST', body: { prompt: 'Wait for the connection' } });
  assert.equal(queued.data.status, 'queued');
  const unrelated = await Promise.all([keyBot, customBot, chatBot, operatorBot].map((bot) =>
    srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'The other connection still works' } })));
  for (const { data } of unrelated) assert.equal((await srv.finished(data.id)).status, 'success');
  provider.runEvent = null;
  await srv.api('/setup/chatgpt/' + id + '/check', { method: 'POST' });
  assert.equal((await srv.finished(queued.data.id)).status, 'success');

  provider.catalog = [{ slug: 'another-plan-model', display_name: 'Another plan model', visibility: 'list' }];
  assert.equal((await srv.api('/setup/chatgpt/' + id + '/check', { method: 'POST' })).data.status, 'ready');
  const after = (await srv.api('/setup')).data;
  assert.equal(after.chatgptModel, model);
  assert.equal(after.chatgptReady, false);
  assert.equal(after.modelReady, true);
});

test('background consent applies when a scheduled job starts, and cannot authorize a shared room', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: { ...provider.env, CODEX_BIN: path.join(__dirname, 'fixtures', 'fake-codex.js') } });
  t.after(() => srv.stop());
  await callback(await begin(srv, provider));
  const { id } = (await srv.api('/setup/chatgpt')).data.connections[0];
  const model = 'chatgpt:' + id + ':fixture-plan-model';
  const bot = await makeBot(srv, { name: 'Evening report', model, rooms: { whoMayMention: 'anyone' } });
  const job = await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Check the report', kind: 'ai', cron: '* * * * *', prompt: 'Check the report' } });
  assert.equal(job.status, 201);
  const actual = () => provider.calls.filter(({ path, raw }) => path === '/v1/responses' && JSON.parse(raw).observed);
  const scheduled = (n) => waitFor(async () => {
    const { data } = await srv.api('/runs?botId=' + bot.id);
    const runs = data.filter((run) => run.trigger === 'schedule' && run.status !== 'running');
    return runs.length === n && runs;
  }, { what: 'the scheduled job to end' });
  await srv.tick();
  assert.match((await scheduled(1))[0].error, /Allow background work/);
  assert.equal(actual().length, 0);
  const consent = (background) => srv.api('/setup/chatgpt/' + id, { method: 'PUT', body: { background } });
  assert.equal((await consent(true)).data.background, true);
  await srv.tick();
  assert.ok((await scheduled(2)).some((run) => run.status === 'success'));
  assert.equal(actual().length, 1);
  const room = await srv.api('/room-turn', {
    method: 'POST', headers: { 'X-Botdot-Room': '1' },
    body: { bot: bot.id, room: { id: 'abc', name: 'Shared room' },
      messages: [{ account: 'other', name: 'Other', bot: false, text: 'Look at the report' }] },
  });
  assert.equal(room.status, 403, JSON.stringify(room.data));
  assert.match(room.data.error, /ChatGPT plans cannot be used in shared rooms/);
  assert.equal(actual().length, 1);
  assert.equal((await consent(false)).data.background, false);
  await srv.tick();
  await scheduled(3);
  assert.equal(actual().length, 1);
});

test('an owner message in a local group works with ChatGPT background consent off', async (t) => {
  const provider = await openAI(t);
  const srv = await startServer({ env: { ...provider.env, CODEX_BIN: path.join(__dirname, 'fixtures', 'fake-codex.js') } });
  t.after(() => srv.stop());
  await callback(await begin(srv, provider));
  const { id, background } = (await srv.api('/setup/chatgpt')).data.connections[0];
  assert.equal(background, false);
  const bot = await makeBot(srv, { name: 'Planner', model: `chatgpt:${id}:fixture-plan-model` });
  const other = await makeBot(srv, { name: 'Reader', model: 'sonnet' });
  const group = await srv.api('/group-chats', { method: 'POST', body: { name: 'Planning', members: [bot.id, other.id] } });
  assert.equal(group.status, 201, JSON.stringify(group.data));
  const sent = await srv.api(`/group-chats/${group.data.id}/messages`, { method: 'POST', body: { text: '@Planner Read the report.' } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const turn = await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}&group=${group.data.id}`)).data[0], { what: 'the group turn' });
  const done = await srv.finished(turn.id);
  assert.equal(done.status, 'success', done.error);
  assert.ok(provider.calls.some(({ path, raw }) => path === '/v1/responses' && JSON.parse(raw).observed?.prompt.includes('Read the report.')));
});

test('owner-approved bot and Chief continuations work with ChatGPT background consent off', async (t) => {
  const provider = await openAI(t);
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const srv = await startServer({ env: { ...provider.env, ...app.env, BOT_DOT_CONNECTOR_WAIT_MS: '100', CODEX_BIN: path.join(__dirname, 'fixtures', 'fake-codex.js') } });
  t.after(() => srv.stop());
  await app.connect(srv);
  await callback(await begin(srv, provider));
  const { id, background } = (await srv.api('/setup/chatgpt')).data.connections[0];
  assert.equal(background, false);
  const model = `chatgpt:${id}:fixture-plan-model`;
  const bot = await makeBot(srv, { name: 'Mailer', model, connectors: ['gmail'] });
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: model } })).status, 200);
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const urlOf = `/chief/chats/${chat}`;
  const mail = { recipient_email: 'owner@example.test', subject: 'Friday', body: 'Friday is free.' };
  const call = { server: 'connectors', tool: 'connector_run', args: { app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: mail } };
  provider.runReply = { text: 'Waiting for approval.', calls: [{ ...call, expectError: true, expect: 'has not answered' }] };
  const first = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Send the Friday update.' } });
  assert.equal(first.status, 201);
  assert.equal((await srv.finished(first.data.id)).result, 'Waiting for approval.');
  assert.equal((await srv.api(`${urlOf}/messages`, { method: 'POST', body: { text: 'Send the Friday update.' } })).status, 201);
  const idle = async () => { const { data } = await srv.api(urlOf); return !data.busy && data; };
  assert.equal((await waitFor(idle)).messages.at(-1).text, 'Waiting for approval.');
  assert.ok(!app.executed.some(({ action }) => action === 'GMAIL_SEND_EMAIL'));

  const cards = (await srv.api('/asks')).data.filter((ask) => ask.action === 'GMAIL_SEND_EMAIL');
  assert.equal(cards.length, 2);
  provider.runReply = { text: 'Sent after approval.', calls: [call] };
  for (const card of cards) assert.equal((await srv.api(`/asks/${card.id}`, { method: 'POST', body: { yes: true } })).status, 200);
  const carried = await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.find((item) => item.continues === first.data.id));
  const done = await srv.finished(carried.id);
  assert.equal(done.result, 'Sent after approval.', done.error);
  const continuedChat = await waitFor(idle);
  assert.equal(continuedChat.messages.at(-1).text, 'Sent after approval.', continuedChat.messages.at(-1).error);
  assert.deepEqual(app.executed.filter(({ action }) => action === 'GMAIL_SEND_EMAIL').map(({ args }) => args), [mail, mail]);
  assert.equal((await srv.api('/setup/chatgpt')).data.connections[0].background, false);
});

const NATIVE = process.env.BOT_DOT_NATIVE_CODEX;
test('pinned app-server uses role-scoped tools on the plan while project and custom connections run beside it', { skip: !NATIVE && 'set BOT_DOT_NATIVE_CODEX to the pinned executable' }, async (t) => {
  const provider = await openAI(t);
  const project = await projectKeyProvider();
  t.after(() => project.close());
  provider.native = true;
  provider.responseType = null;
  provider.catalog = [{ slug: projectModel, display_name: 'Plan model', visibility: 'list' }];
  const customKey = 'fixture-native-custom-key';
  const custom = await modelServer(t, '/models/v1', customKey, projectModel, 'Codex used Custom Responses.');
  const srv = await startServer({ env: { ...provider.env, CODEX_BIN: NATIVE, BOT_DOT_TEST_OPENAI_URL: project.url,
    BOT_DOT_CUSTOM_RESPONSES_PRIVATE_URLS: custom.baseUrl } });
  t.after(() => srv.stop());
  await callback(await begin(srv, provider));
  const { id } = (await srv.api('/setup/chatgpt')).data.connections[0];
  const planModel = `chatgpt:${id}:${projectModel}`;
  const projectId = `codex:project-key:${projectModel}`;
  const keyPath = '/setup/openai-project-key';
  const save = (key) => srv.api(keyPath, { method: 'PUT', body: { key } });
  assert.equal((await save(firstKey)).data.status, 'ready');
  const customSaved = await srv.api('/setup/custom-responses', { method: 'POST',
    body: { name: 'Custom fixture', baseUrl: custom.baseUrl, key: customKey, model: projectModel } });
  assert.equal(customSaved.status, 201, JSON.stringify(customSaved.data));
  const customId = `codex:${customSaved.data.connections[0].id}:${projectModel}`;
  assert.equal((await srv.api('/setup', { method: 'PUT', body: { done: true, chatgptModel: planModel } })).status, 200);
  const { models, settings } = (await srv.api('/settings')).data;
  assert.equal(settings.defaultModel, planModel);
  assert.equal(settings.chiefModel, planModel);
  assert.ok(models.some(({ id }) => id === planModel));
  assert.ok(models.some(({ id }) => id === projectId));
  assert.ok(models.some(({ id }) => id === customId));
  const planBot = await makeBot(srv, { name: 'Plan writer', model: planModel });
  const keyBot = await makeBot(srv, { name: 'Project key writer', model: projectId });
  const customBot = await makeBot(srv, { name: 'Custom writer', model: customId });
  const { id: chat } = (await srv.api('/chief/chats', { method: 'POST' })).data;
  const run = async (bot, prompt) => {
    const started = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt } });
    assert.ok(started.data.id, JSON.stringify(started.data));
    return srv.finished(started.data.id);
  };
  const [planReply, projectReply, customReply, chief] = await Promise.all([
    run(planBot, 'List your jobs on the plan.'),
    run(keyBot, 'A new project key turn.'),
    run(customBot, 'A new Custom Responses turn.'),
    srv.api(`/chief/chats/${chat}/messages`, { method: 'POST', body: { text: 'List my bots on the plan.' } }),
  ]);
  assert.equal(planReply.status, 'success', JSON.stringify(planReply));
  assert.equal(planReply.result, 'Codex used the ChatGPT plan.');
  assert.equal(projectReply.status, 'success', JSON.stringify(projectReply));
  assert.equal(projectReply.result, 'Reply from the local OpenAI test provider.');
  assert.equal(customReply.status, 'success', JSON.stringify(customReply));
  assert.equal(customReply.result, 'Codex used Custom Responses.');
  assert.equal(chief.status, 201, JSON.stringify(chief.data));
  await waitFor(async () => (await srv.api(`/chief/chats/${chat}`)).data.messages.at(-1)?.text === 'Codex used the ChatGPT plan.',
    { what: 'the pinned Codex Chief to answer' });
  const upstream = provider.calls.find(({ raw }) => raw.includes('List your jobs on the plan.'));
  assert.equal(upstream.auth, 'Bearer fixture-first-access');
  const body = JSON.parse(upstream.raw);
  assert.ok(Array.isArray(body.input));
  assert.equal(body.store, false);
  assert.equal(body.stream, true);
  assert.equal(body.previous_response_id, undefined);
  const planTools = (prompt) => provider.calls.filter(({ raw }) => raw.includes(prompt))
    .map(({ raw }) => JSON.parse(raw)).flatMap(({ input }) => input).find(({ type }) => type === 'function_call_output');
  assert.match(JSON.stringify(planTools('List your jobs on the plan.').output), /\[\]/);
  assert.match(JSON.stringify(planTools('List my bots on the plan.').output), /Custom writer/);
  assert.ok(body.tools.every(({ name }) => name.startsWith('mcp__')));
  const customTurn = custom.calls.find(({ body }) => JSON.stringify(body?.input).includes('A new Custom Responses turn.'));
  assert.equal(customTurn.authorization, `Bearer ${customKey}`);
  const projectTurn = (prompt) => project.requests.find(({ body }) => body && JSON.stringify(body.input).includes(prompt));
  assert.equal(projectTurn('A new project key turn.').key, firstKey);

  assert.equal((await save(secondKey)).data.status, 'ready');
  assert.equal((await run(keyBot, 'Turn after key rotation.')).status, 'success');
  assert.equal(projectTurn('Turn after key rotation.').key, secondKey);
  assert.equal((await srv.api(keyPath, { method: 'DELETE' })).data.status, 'disconnected');
  const held = await srv.api(`/bots/${keyBot.id}/run`, { method: 'POST', body: { prompt: 'Wait for a new key.' } });
  assert.equal(held.data.status, 'queued');
  assert.equal((await run(planBot, 'Plan turn after key removal.')).status, 'success');
  assert.equal(provider.calls.find(({ raw }) => raw.includes('Plan turn after key removal.')).auth, 'Bearer fixture-first-access');
  assert.ok(provider.calls.filter(({ path }) => path.startsWith('/v1/')).every(({ auth }) => auth === 'Bearer fixture-first-access'));
  assert.ok(project.requests.every(({ key }) => key === firstKey || key === secondKey));
  assert.equal(project.requests.some(({ body }) => JSON.stringify(body).includes('Wait for a new key.')), false);
});
