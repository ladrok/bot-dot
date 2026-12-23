const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const file = require('node:path');
const os = require('node:os');
const { startServer, makeBot, waitFor } = require('./helpers');

const path = '/setup/openai-project-key';
const { projectKeyProvider, firstKey, secondKey, badKey, model } = require('./fixtures/openai-project-key');

async function provider(t) {
  const upstream = await projectKeyProvider();
  t.after(() => upstream.close());
  return upstream;
}

const save = (srv, key) => srv.api(path, { method: 'PUT', body: { key } });

test('a project key is ready only after model discovery and streamed inference; failed rotation keeps the saved connection', async (t) => {
  const upstream = await provider(t);
  const srv = await startServer({ env: { BOT_DOT_TEST_OPENAI_URL: upstream.url, CLAUDE_CODE_OAUTH_TOKEN: 'claude-test-token' } });
  t.after(() => srv.stop());
  assert.equal((await srv.api(path)).data.status, 'disconnected');
  assert.equal((await srv.asChief(path, { method: 'PUT', body: { key: firstKey } })).status, 403);
  const before = (await srv.api('/setup')).data.claude;
  const invalid = await save(srv, badKey);
  assert.equal(invalid.status, 400);
  assert.ok(!JSON.stringify(invalid.data).includes(badKey));
  assert.equal((await srv.api(path)).data.status, 'disconnected');
  const added = await save(srv, firstKey);
  assert.deepEqual(added.data, { status: 'ready', key: '…1234', modelCount: 2 });
  assert.deepEqual(upstream.requests.map(({ path }) => path), ['/v1/models', '/v1/responses', '/v1/models', '/v1/responses']);
  assert.equal(upstream.requests.at(-1).body.model, model);
  assert.equal((await save(srv, badKey)).status, 400);
  assert.equal((await srv.api(path)).data.key, '…1234');
  upstream.truncated.add(secondKey);
  assert.equal((await save(srv, secondKey)).status, 502);
  assert.equal((await srv.api(path)).data.key, '…1234');
  upstream.truncated.delete(secondKey);
  const rotated = await save(srv, secondKey);
  assert.equal(rotated.data.key, '…5678');
  assert.equal((await srv.api(path, { method: 'POST' })).data.status, 'ready');
  const cfg = await srv.api('/settings');
  assert.deepEqual(cfg.data.models.filter((m) => m.provider === 'openai-project-key').map((m) => m.id).sort(), ['codex:project-key:gpt-5.4', `codex:project-key:${model}`]);
  assert.equal(cfg.data.settings.defaultModel, '');
  assert.deepEqual((await srv.api('/setup')).data.claude, before);
  assert.equal((await srv.api(path, { method: 'DELETE' })).data.status, 'disconnected');
  assert.deepEqual((await srv.api('/setup')).data.claude, before);
  assert.ok(!srv.log.join('').includes(badKey));
});

test('an OpenAI account with no credits is told so: the key works, and no other reason is given (#2610)', async (t) => {
  const upstream = await provider(t);
  const srv = await startServer({ env: { BOT_DOT_TEST_OPENAI_URL: upstream.url, CLAUDE_CODE_OAUTH_TOKEN: 'claude-test-token' } });
  t.after(() => srv.stop());
  const said = 'This OpenAI project key works, but the OpenAI account has no credits left.';
  for (const set of [upstream.noCredits, upstream.noCredits429]) {
    set.add(firstKey);
    const refused = await save(srv, firstKey);
    assert.equal(refused.status, 402);
    assert.equal(refused.data.error, said);
    assert.equal((await srv.api(path)).data.status, 'disconnected', 'it is not connected: nothing could be run on it');
    set.delete(firstKey);
  }
  // In Polish too: the message is the server's, and the phones show it as it is.
  upstream.noCredits.add(firstKey);
  await srv.api('/settings', { method: 'PUT', body: { language: 'pl' } });
  assert.match((await save(srv, firstKey)).data.error, /OpenAI/);
  assert.notEqual((await save(srv, firstKey)).data.error, said);
  // A rate limit is still no sign of it.
  upstream.noCredits.delete(firstKey);
  upstream.limited.add(firstKey);
  assert.equal((await save(srv, firstKey)).data.error.includes('credits'), false);
  upstream.limited.delete(firstKey);
  assert.equal((await save(srv, firstKey)).status, 200);
});

const NATIVE = process.env.BOT_DOT_NATIVE_CODEX;
const MODEL_ID = `codex:project-key:${model}`;
const FAKE_CODEX = file.join(__dirname, 'fixtures', 'fake-codex.js');
const send = async (srv, bot, prompt) => {
  const res = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data;
};

test('a project key can finish Setup and run a bot when its catalog only has GPT-6 text models', async (t) => {
  const upstream = await provider(t);
  const sol = 'gpt-6.2-sol';
  upstream.catalogs.set(firstKey, [sol, 'whisper-1', 'gpt-6.2-sol-realtime-preview']);
  const srv = await startServer({ env: { CODEX_BIN: NATIVE || FAKE_CODEX, BOT_DOT_TEST_OPENAI_URL: upstream.url } });
  t.after(() => srv.stop());
  fs.writeFileSync(file.join(srv.out, 'signed-out'), '');
  assert.equal((await srv.api('/setup?fresh')).data.modelReady, false);

  const added = await save(srv, firstKey);
  assert.equal(added.status, 200, JSON.stringify(added.data));
  assert.equal(added.data.modelCount, 1);
  assert.equal((await srv.api('/setup', { method: 'PUT', body: { done: true, chiefName: 'Alex' } })).data.done, true);
  const { data: settings } = await srv.api('/settings');
  assert.equal(settings.settings.defaultModel, 'codex:project-key:gpt-6.2-sol');
  assert.deepEqual(settings.models.filter(({ provider }) => provider === 'openai-project-key').map(({ id }) => id),
    ['codex:project-key:gpt-6.2-sol']);
  const bot = await makeBot(srv);
  const done = await srv.finished((await send(srv, bot, 'Reply once.')).id);
  assert.equal(done.status, 'success', done.error);
  assert.equal(done.modelUsed, sol);
  assert.equal(done.result, 'Reply from the local OpenAI test provider.');
  assert.deepEqual(upstream.requests.filter(({ body }) => body).map(({ body }) => body.model), [sol, sol]);
});

test('a project key can verify and keep working when one of its models returns 403', async (t) => {
  const upstream = await provider(t);
  upstream.forbidden.add(model);
  const srv = await startServer({ env: { CODEX_BIN: FAKE_CODEX, BOT_DOT_TEST_OPENAI_URL: upstream.url } });
  t.after(() => srv.stop());
  const added = await save(srv, firstKey);
  assert.equal(added.status, 200, JSON.stringify(added.data));
  assert.equal(added.data.status, 'ready');
  assert.deepEqual(upstream.requests.filter((r) => r.body).map((r) => r.body.model), [model, 'gpt-5.4']);

  const restricted = await makeBot(srv, { name: 'Restricted', model: MODEL_ID });
  const available = await makeBot(srv, { name: 'Available', model: 'codex:project-key:gpt-5.4' });
  assert.equal((await srv.finished((await send(srv, restricted, 'Try the restricted model.')).id)).status, 'error');
  assert.equal((await srv.api(path)).data.status, 'ready');
  assert.equal((await srv.finished((await send(srv, available, 'Try the available model.')).id)).status, 'success');
});

test('a fresh account can finish Setup and the Chief and two bots use its only connection', async (t) => {
  const upstream = await provider(t);
  const srv = await startServer({ env: { CODEX_BIN: NATIVE || FAKE_CODEX, BOT_DOT_TEST_OPENAI_URL: upstream.url } });
  t.after(() => srv.stop());
  fs.writeFileSync(file.join(srv.out, 'signed-out'), '');
  assert.equal((await srv.api('/setup?fresh')).data.modelReady, false);
  assert.equal((await save(srv, firstKey)).status, 200);
  const setup = (await srv.api('/setup?fresh')).data;
  assert.equal(setup.claude.loggedIn, false);
  assert.equal(setup.modelReady, true);
  assert.equal((await srv.api('/setup', { method: 'PUT', body: { done: true, chiefName: 'Alex' } })).data.done, true);
  assert.equal((await srv.api('/settings')).data.settings.defaultModel, MODEL_ID);
  const amber = await makeBot(srv, { name: 'Amber' });
  const jade = await makeBot(srv, { name: 'Jade', model: MODEL_ID });
  const sent = await Promise.all([send(srv, amber, 'Amber request.'), send(srv, jade, 'Jade request.')]);
  const done = await Promise.all(sent.map(({ id }) => srv.finished(id)));
  for (const found of done) {
    assert.equal(found.status, 'success', found.error);
    assert.equal(found.result, 'Reply from the local OpenAI test provider.');
    assert.equal(found.modelUsed, model);
  }
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  assert.equal((await srv.api(`/chief/chats/${chat}/messages`, { method: 'POST', body: { text: 'Chief request.' } })).status, 201);
  await waitFor(async () => (await srv.api(`/chief/chats/${chat}`)).data.messages.at(-1)?.text === 'Reply from the local OpenAI test provider.', { what: 'the Chief’s reply' });
  assert.deepEqual(srv.runs(), []);
  assert.ok(upstream.requests.every(({ key }) => key === firstKey));
});

test('project-key holds, rotation and removal leave the Claude subscription and old server-file route independent', async (t) => {
  const upstream = await provider(t);
  const dir = fs.mkdtempSync(file.join(os.tmpdir(), require('./run').SCRATCH_PREFIX));
  const config = file.join(dir, 'config');
  fs.mkdirSync(config);
  const previewKey = file.join(config, 'codex-api-key');
  fs.writeFileSync(previewKey, 'operator-preview', { mode: 0o600 });
  const env = { CODEX_BIN: FAKE_CODEX, BOT_DOT_TEST_OPENAI_URL: upstream.url, CLAUDE_CODE_OAUTH_TOKEN: 'claude-test-token' };
  const first = await startServer({ dir, env });
  t.after(() => first.stop());
  assert.equal((await save(first, firstKey)).status, 200);
  await first.stop();
  const srv = await startServer({ dir, env });
  t.after(() => srv.stop());
  assert.equal((await srv.api(path)).data.key, '…1234');
  const stored = fs.readFileSync(file.join(srv.data, 'openai-project-key.json'), 'utf8');
  assert.ok(!stored.includes(firstKey));
  assert.equal(fs.statSync(file.join(srv.data, 'openai-project-key.json')).mode & 0o777, 0o600);
  const project = await makeBot(srv, { name: 'Project', model: MODEL_ID });
  const preview = await makeBot(srv, { name: 'Preview', model: `codex:${model}` });
  const claude = await makeBot(srv, { name: 'Claude', model: 'sonnet' });
  srv.hold();
  srv.reply('A Claude subscription reply.');
  const [projectRun, previewRun, otherRun] = await Promise.all([
    send(srv, project, 'Use the saved project key.'), send(srv, preview, 'Use the server-file connection.'), send(srv, claude, 'Use the subscription.'),
  ]);
  assert.equal((await srv.finished(projectRun.id)).status, 'success');
  assert.equal((await srv.finished(previewRun.id)).status, 'success');
  const claudeProcess = await srv.nextRun((next) => next.stdin.includes('Use the subscription.'));
  assert.match(claudeProcess.envText, /claude-test-token/);
  assert.ok(!claudeProcess.envText.includes(firstKey));
  const authOf = (prompt) => upstream.requests.find(({ body }) => body?.observed?.prompt === prompt);
  for (const [prompt, key] of [['Use the saved project key.', firstKey], ['Use the server-file connection.', 'operator-preview']]) {
    const request = authOf(prompt);
    assert.equal(request.key, key);
    assert.equal(request.body.store, false);
    assert.equal(request.body.observed.claudeToken, false);
    assert.equal(request.body.observed.openaiKey, false);
    assert.ok(!JSON.stringify(request.body).includes(key));
    const leaked = await srv.api('/codex/responses', { method: 'POST', headers: { Authorization: `Bearer ${request.body.observed.token}` }, body: { model, stream: true } });
    assert.equal(leaked.status, 404);
  }
  upstream.limited.add(firstKey);
  assert.equal((await srv.finished((await send(srv, project, 'Reach the limit.')).id)).status, 'error');
  const limited = (await srv.api(path)).data;
  assert.equal(limited.status, 'limited');
  assert.ok(Date.parse(limited.backAt) > Date.now());
  const queued = await send(srv, project, 'Wait for a working key.');
  assert.equal(queued.status, 'queued');
  assert.equal((await srv.finished((await send(srv, preview, 'The preview can still answer.')).id)).status, 'success');
  assert.equal((await srv.api(`/runs/${otherRun.id}`)).data.status, 'running');
  upstream.catalogs.set(secondKey, ['gpt-5.4']);
  assert.equal((await save(srv, secondKey)).data.key, '…5678');
  assert.ok(!(await srv.api('/settings')).data.models.some((candidate) => candidate.id === MODEL_ID));
  assert.equal((await srv.finished(queued.id)).status, 'success');
  assert.equal(authOf('Wait for a working key.').key, secondKey);

  upstream.revoked.add(secondKey);
  assert.equal((await srv.finished((await send(srv, project, 'Discover the revocation.')).id)).status, 'error');
  assert.equal((await srv.api(path)).data.status, 'invalid');
  assert.equal((await srv.api(path, { method: 'POST' })).status, 400);
  const waits = await send(srv, project, 'Send after the owner chooses a route.');
  assert.equal(waits.status, 'queued');
  assert.equal((await srv.api(path, { method: 'DELETE' })).data.status, 'disconnected');
  assert.equal((await srv.api(`/bots/${project.id}`)).data.model, MODEL_ID);
  assert.equal((await srv.api(`/runs/${waits.id}`)).data.status, 'queued');
  assert.equal((await srv.finished((await send(srv, preview, 'The preview still works after removal.')).id)).status, 'success');
  assert.equal(fs.readFileSync(previewKey, 'utf8'), 'operator-preview');
  assert.equal((await srv.api(`/bots/${project.id}`, { method: 'PUT', body: { model: `codex:${model}` } })).status, 200);
  assert.equal((await srv.finished(waits.id)).status, 'success');
  assert.equal(authOf('Send after the owner chooses a route.').key, 'operator-preview');
  srv.release(claudeProcess);
  assert.equal((await srv.finished(otherRun.id)).result, 'A Claude subscription reply.');
  assert.ok(!srv.log.join('').includes(firstKey));
  assert.ok(!srv.log.join('').includes(secondKey));
});

test('removing the project key names what stopped the bot and Chief', async (t) => {
  const upstream = await provider(t);
  const srv = await startServer({ env: { CODEX_BIN: FAKE_CODEX, BOT_DOT_TEST_OPENAI_URL: upstream.url, CLAUDE_CODE_OAUTH_TOKEN: 'claude-test-token' } });
  t.after(() => srv.stop());
  assert.equal((await save(srv, firstKey)).status, 200);
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: MODEL_ID } })).status, 200);
  upstream.replies.set('Bot reply in progress.', { text: 'Still working.', hold: true });
  upstream.replies.set('Chief reply in progress.', { text: 'Still working.', hold: true });
  const bot = await makeBot(srv, { name: 'Writer', model: MODEL_ID });
  const working = await send(srv, bot, 'Bot reply in progress.');
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  assert.equal((await srv.api(`/chief/chats/${chat}/messages`, { method: 'POST', body: { text: 'Chief reply in progress.' } })).status, 201);
  await waitFor(() => upstream.requests.filter(({ body }) => body?.observed).length === 2, { what: 'the bot and the Chief to reach OpenAI' });

  assert.equal((await srv.api(path, { method: 'DELETE' })).data.status, 'disconnected');
  const ended = await srv.finished(working.id);
  assert.deepEqual([ended.status, ended.endedBy, ended.problem], [
    'error', 'project-key-removed', 'This run was stopped because the OpenAI project key was removed.',
  ]);
  const reply = await waitFor(async () => {
    const { data } = await srv.api(`/chief/chats/${chat}`);
    const last = data.messages.at(-1);
    return last?.role === 'chief' && !last.pending && last;
  }, { what: 'the Chief’s stopped reply' });
  assert.equal(reply.error, 'This reply was stopped because the OpenAI project key was removed.');
  assert.equal((await srv.api('/setup')).data.claude.loggedIn, true);
});

test('the Chief on a project key can delegate to a bot on the same connection', async (t) => {
  const upstream = await provider(t);
  const srv = await startServer({ env: { CODEX_BIN: FAKE_CODEX, BOT_DOT_TEST_OPENAI_URL: upstream.url } });
  t.after(() => srv.stop());
  assert.equal((await save(srv, firstKey)).status, 200);
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: MODEL_ID, defaultModel: MODEL_ID } })).status, 200);
  const bot = await makeBot(srv, { name: 'Scheduler' });
  upstream.replies.set('Delegate the check.', { text: 'The result was', relay: true, calls: [
    { server: 'botdot', tool: 'run_bot', args: { id: bot.id, prompt: 'Check Friday.' }, expectError: false },
    { server: 'botdot', tool: 'wait_for_run', args: {}, previousRun: true, expectError: false },
  ] });
  upstream.replies.set('Check Friday.', { text: 'Friday is free.' });
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  assert.equal((await srv.api(`/chief/chats/${chat}/messages`, { method: 'POST', body: { text: 'Delegate the check.' } })).status, 201);
  const reply = await waitFor(async () => {
    const { data } = await srv.api(`/chief/chats/${chat}`);
    return data.messages.find((message) => message.role === 'chief' && !message.pending);
  }, { what: 'the Chief’s answer to the delegated task' });
  assert.equal(reply.text, 'The result was Friday is free.', JSON.stringify(reply));
  const [{ runId }] = reply.actions;
  const run = await srv.finished(runId);
  assert.equal(run.status, 'success', run.error);
  assert.equal(run.startedBy, 'chief');
  assert.equal(run.botId, bot.id);
});

test('a /btw to a busy project-key bot waits as an ordinary Codex chat message', async (t) => {
  const upstream = await provider(t);
  const srv = await startServer({ env: { CODEX_BIN: FAKE_CODEX, BOT_DOT_TEST_OPENAI_URL: upstream.url, BOT_DOT_RUNS_MAX: '1' } });
  t.after(() => srv.stop());
  assert.equal((await save(srv, firstKey)).status, 200);
  upstream.replies.set('Hold this reply.', { text: 'The earlier reply.', hold: true });
  const bot = await makeBot(srv, { name: 'Writer', model: MODEL_ID });
  const working = await send(srv, bot, 'Hold this reply.');
  await waitFor(() => upstream.requests.some(({ body }) => body?.observed?.prompt === 'Hold this reply.'), { what: 'the bot to start its reply' });
  const waiting = await send(srv, bot, '/btw Are you ready?');
  assert.equal(waiting.status, 'queued');
  fs.writeFileSync(file.join(srv.data, 'workspaces', bot.id, 'codex-finish'), '');
  assert.equal((await srv.finished(working.id)).result, 'The earlier reply.');
  assert.equal((await srv.finished(waiting.id)).result, 'Reply from the local OpenAI test provider.');
  assert.ok(upstream.requests.some(({ body }) => body?.observed?.prompt.endsWith('Are you ready?')));
  assert.deepEqual(srv.runs(), []);
});

test('Setup keeps the selected Claude default when its sign-in check cannot tell', async (t) => {
  const upstream = await provider(t);
  const srv = await startServer({ env: { BOT_DOT_TEST_OPENAI_URL: upstream.url } });
  t.after(() => srv.stop());
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { defaultModel: 'sonnet' } })).status, 200);
  assert.equal((await save(srv, firstKey)).status, 200);
  fs.writeFileSync(file.join(srv.out, 'auth-fails'), '');
  const setup = (await srv.api('/setup?fresh')).data;
  assert.ok(setup.claude.error);
  assert.equal(setup.modelReady, true);
  assert.equal((await srv.api('/setup', { method: 'PUT', body: { done: true } })).data.done, true);
  assert.equal((await srv.api('/settings')).data.settings.defaultModel, 'sonnet');
});

test('verifying the same key preserves holds reported by work already in flight', async (t) => {
  const upstream = await provider(t);
  const srv = await startServer({ env: { CODEX_BIN: FAKE_CODEX, BOT_DOT_TEST_OPENAI_URL: upstream.url } });
  t.after(() => srv.stop());
  assert.equal((await save(srv, firstKey)).status, 200);
  const bot = await makeBot(srv, { name: 'Writer', model: MODEL_ID });
  const prompt = 'Wait for verification before replying.';
  let resume;
  upstream.delays.set(prompt, new Promise((resolve) => { resume = resolve; }));
  const running = await send(srv, bot, prompt);
  try {
    await waitFor(() => upstream.requests.some(({ body }) => body?.observed?.prompt === prompt), { what: 'the original request to reach OpenAI' });
    assert.equal((await srv.api(path, { method: 'POST' })).data.status, 'ready');
    upstream.limited.add(firstKey);
  } finally { resume(); }
  assert.equal((await srv.finished(running.id)).status, 'error');
  assert.equal((await srv.api(path)).data.status, 'limited');
});

test('changing only the default restarts waiting bots that inherit it', async (t) => {
  const upstream = await provider(t);
  const srv = await startServer({ env: { CODEX_BIN: FAKE_CODEX, BOT_DOT_TEST_OPENAI_URL: upstream.url } });
  t.after(() => srv.stop());
  await save(srv, firstKey);
  const settings = body => srv.api('/settings', { method: 'PUT', body });
  await settings({ defaultModel: MODEL_ID, chiefModel: 'sonnet', backgroundModel: 'haiku' });
  const inherited = await makeBot(srv, { name: 'Planner' });
  const pinned = await makeBot(srv, { name: 'Reader', model: MODEL_ID });
  await srv.api(path, { method: 'DELETE' });
  const first = await send(srv, inherited, 'Resume after switching.');
  const second = await send(srv, pinned, 'Wait for my own connection.');
  assert.deepEqual([first.status, second.status], ['queued', 'queued']);
  assert.equal((await settings({ defaultModel: 'opus' })).status, 200);
  await waitFor(async () => (await srv.api('/runs/' + first.id)).data.status === 'success', { timeout: 5000, what: 'the original message' });
  assert.equal((await srv.api('/runs/' + second.id)).data.status, 'queued');
});
