const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { makeBot, startServer, waitFor } = require('./helpers');

const route = '/setup/mistral-api-key';
const { mistralProvider, model, modelId, first, second, rejected, answer } = require('./fixtures/mistral-api-key');
const { projectKeyProvider, firstKey: openaiKey, model: openaiModel } = require('./fixtures/openai-project-key');
const fake = path.join(__dirname, 'fixtures', 'fake-vibe-app-server.js');
const native = process.env.BOT_DOT_NATIVE_VIBE_APP_SERVER;
const broker = process.env.BOT_DOT_TEST_VIBE_BROKER === '1';

async function fixture(t, options = {}) {
  const upstream = await mistralProvider();
  t.after(() => upstream.close());
  const env = {
    BOT_DOT_VIBE_ENABLED: '1',
    VIBE_APP_SERVER_BIN: native || fake,
    BOT_DOT_TEST_MISTRAL_URL: upstream.url,
    ...options,
  };
  const srv = await startServer({ broker, env });
  t.after(() => srv.stop());
  const save = key => srv.api(route, { method: 'PUT', body: { key } });
  const chat = async (bot, prompt) => {
    const response = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt } });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    return response.data;
  };
  return { srv, save, chat, env, ...upstream };
}

test('the owner can connect, verify, replace and remove a Mistral key in Models', async (t) => {
  const { srv, save, requests } = await fixture(t);
  assert.ok((await srv.api('/version')).data.features.includes('mistral-api-key'));
  assert.equal((await srv.api(route)).data.status, 'disconnected');
  assert.equal((await srv.asChief(route, { method: 'PUT', body: { key: first } })).status, 403);
  assert.equal((await save(rejected)).status, 400);
  const added = await save(first);
  assert.deepEqual(added.data, { status: 'ready', key: '…1234', modelCount: 1 });
  assert.deepEqual(requests.map(req => req.path), ['/v1/models', '/v1/models', '/v1/chat/completions']);
  const settings = (await srv.api('/settings')).data;
  assert.deepEqual(settings.models.filter(m => m.provider === 'mistral-api-key').map(m => m.id), [modelId]);
  assert.equal(settings.settings.defaultModel, '');
  assert.equal((await save(rejected)).status, 400);
  assert.equal((await srv.api(route, { method: 'POST' })).data.key, '…1234');
  assert.equal((await save(second)).data.key, '…5678');
  assert.doesNotMatch(JSON.stringify((await srv.api('/setup')).data), /fixture-mistral-key/);
  assert.doesNotMatch(fs.readFileSync(path.join(srv.data, 'mistral-api-key.json'), 'utf8'), /fixture-mistral-key/);
  assert.equal((await srv.api(route, { method: 'DELETE' })).data.status, 'disconnected');
  assert.equal((await srv.api('/settings')).data.models.some(m => m.provider === 'mistral-api-key'), false);
});

test('Mistral, Claude and Codex share an account and rotating Mistral ends its old run', { timeout: 60_000 }, async (t) => {
  const openai = await projectKeyProvider();
  t.after(() => openai.close());
  const { srv, save, chat, requests, held, closed } = await fixture(t, {
    CLAUDE_CODE_OAUTH_TOKEN: 'claude-test-token', CODEX_BIN: path.join(__dirname, 'fixtures', 'fake-codex.js'),
    BOT_DOT_TEST_OPENAI_URL: openai.url,
  });
  assert.equal((await save(first)).status, 200);
  assert.equal((await srv.api('/setup/openai-project-key', { method: 'PUT', body: { key: openaiKey } })).status, 200);
  const selected = await makeBot(srv, { model: modelId });
  const claude = await makeBot(srv, { name: 'Claude bot', model: 'sonnet' });
  const codex = await makeBot(srv, { name: 'Codex bot', model: `codex:project-key:${openaiModel}` });
  assert.equal((await srv.api('/settings/models-in-use')).data.bots.find(bot => bot.id === selected.id)?.provider, 'Mistral');
  const done = await srv.finished((await chat(selected, 'MISTRAL_CHAT')).id);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.equal(done.modelUsed, model);
  assert.equal(done.result, answer);
  assert.equal(requests.at(-1).key, first);
  const prior = requests.length;
  assert.equal((await srv.finished((await chat(claude, 'CLAUDE_CHAT')).id)).status, 'success');
  assert.equal((await srv.finished((await chat(codex, 'CODEX_CHAT')).id)).result, 'Reply from the local OpenAI test provider.');
  assert.equal(requests.length, prior);
  assert.ok(srv.runs().some(run => run.stdin.includes('CLAUDE_CHAT')));
  assert.ok(openai.requests.some(request => request.body?.observed?.prompt.includes('CODEX_CHAT')));
  const waiting = await chat(selected, 'HOLD_MISTRAL');
  await waitFor(held, { what: 'the first key’s request' });
  assert.equal((await save(second)).status, 200);
  const ended = await srv.finished(waiting.id);
  assert.equal(ended.endedBy, 'model-connection-changed');
  await waitFor(closed, { what: 'the revoked request to close' });
  assert.equal((await srv.finished((await chat(selected, 'MISTRAL_RECONNECTED')).id)).status, 'success');
  assert.equal(requests.at(-1).key, second);
});

test('a Mistral key alone can finish Setup and gives new bots a working default', async (t) => {
  const { srv, save, chat } = await fixture(t);
  fs.writeFileSync(path.join(srv.out, 'signed-out'), '');
  assert.equal((await srv.api('/setup?fresh')).data.modelReady, false);
  assert.equal((await save(first)).status, 200);
  assert.equal((await srv.api('/setup')).data.modelReady, true);
  assert.equal((await srv.api('/setup', { method: 'PUT', body: { done: true } })).data.done, true);
  assert.equal((await srv.api('/settings')).data.settings.defaultModel, modelId);
  const bot = await makeBot(srv);
  assert.equal((await srv.finished((await chat(bot, 'MISTRAL_DEFAULT')).id)).status, 'success');
});

test('a server without the enabled Vibe runtime keeps the Mistral connection hidden', async (t) => {
  const { srv, save } = await fixture(t, { VIBE_APP_SERVER_BIN: '/vibe-is-not-installed' });
  assert.ok(!(await srv.api('/version')).data.features.includes('mistral-api-key'));
  assert.equal((await srv.api('/setup')).data.mistralApiKey, undefined);
  assert.equal((await save(first)).status, 404);
});

test('the Mistral opt-in is disabled on managed installations', async (t) => {
  const { srv, save, requests } = await fixture(t, { BOT_DOT_MANAGED: '1' });
  assert.ok(!(await srv.api('/version')).data.features.includes('mistral-api-key'));
  assert.equal((await save(first)).status, 404);
  assert.deepEqual(requests, []);
});

test('rolling back the opt-in preserves the account’s encrypted connection and model choices', { timeout: 60_000 }, async (t) => {
  const { srv, save, env, requests } = await fixture(t);
  assert.equal((await save(first)).status, 200);
  const bot = await makeBot(srv, { model: modelId });
  const before = requests.length;
  await srv.stop();
  const disabled = await startServer({ dir: srv.dir, broker, env: { ...env, BOT_DOT_VIBE_ENABLED: '0' } });
  t.after(() => disabled.stop());
  assert.equal((await disabled.api(route)).status, 404);
  assert.ok(!(await disabled.api('/version')).data.features.includes('mistral-api-key'));
  assert.equal((await disabled.api(`/bots/${bot.id}`)).data.model, modelId);
  assert.equal(requests.length, before);
  await disabled.stop();
  const restored = await startServer({ dir: srv.dir, broker, env });
  t.after(() => restored.stop());
  assert.equal((await restored.api(route)).data.status, 'ready');
  const message = await restored.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Check the restored connection.' } });
  assert.equal(message.status, 201);
  assert.equal((await restored.finished(message.data.id)).result, answer);
  assert.equal(requests.at(-1).key, first);
});

test('a rejected key is explained in the Vibe run and does not send its chat to Claude', async (t) => {
  const { srv, save, chat, invalid } = await fixture(t);
  assert.equal((await save(first)).status, 200);
  const bot = await makeBot(srv, { model: modelId });
  invalid.add(first);
  const done = await srv.finished((await chat(bot, 'MISTRAL_KEY_REJECTED')).id);
  assert.equal(done.status, 'error');
  assert.match(done.error, /Connect a Mistral API key or choose another model/);
  assert.equal((await srv.api(route)).data.status, 'invalid');
  assert.ok(!srv.runs().some(run => run.stdin.includes('MISTRAL_KEY_REJECTED')));
  assert.equal((await chat(bot, 'MISTRAL_KEY_WAITING')).status, 'queued');
  assert.equal((await save(second)).status, 200);
});

test('a model denied to a Mistral key does not take down its other models', async (t) => {
  const { srv, save, chat, denied, visible } = await fixture(t);
  const alternative = 'mistral-z-fixture';
  visible.add(alternative);
  denied.add(model);
  assert.equal((await save(first)).data.modelCount, 1);
  assert.deepEqual((await srv.api('/settings')).data.models.filter(m => m.provider === 'mistral-api-key').map(m => m.label), [alternative]);
  const restrictedBot = await makeBot(srv, { model: modelId });
  const allowedBot = await makeBot(srv, { name: 'Allowed model', model: 'vibe:mistral:' + alternative });
  const refused = await srv.finished((await chat(restrictedBot, 'Try the restricted model.')).id);
  assert.equal(refused.status, 'error');
  assert.match(refused.error, /This work needs another model/);
  assert.equal((await srv.api(route)).data.status, 'ready');
  assert.equal((await srv.finished((await chat(allowedBot, 'Try the available model.')).id)).status, 'success');
});
