const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { test } = require('node:test');
const { startServer, waitFor, makeBot } = require('./helpers');

const route = '/setup/vibe-plan';
const model = 'vibe:plan:default';
const bin = path.join(__dirname, 'fixtures', 'fake-vibe-plan.js');
async function fixture(t, env = {}) {
  const srv = await startServer({ env: { VIBE_APP_SERVER_BIN: bin, ...env } });
  t.after(() => srv.stop());
  const status = async () => (await srv.api(route)).data;
  const start = async () => {
    const response = await srv.api(route + '/login', { method: 'POST' });
    if (response.status === 200) assert.ok(response.data.login?.code, JSON.stringify(response.data));
    return response;
  };
  const approve = async () => {
    fs.writeFileSync(path.join(srv.dir, 'config', 'approve-vibe'), 'yes');
    const finished = await waitFor(async () => {
      const current = await status();
      return current.login ? null : current;
    }, { what: 'the Vibe plan' });
    assert.equal(finished.status, 'ready', JSON.stringify(finished));
  };
  return { srv, start, status, approve };
}

test('the owner can start and cancel Vibe device sign-in, isolated from other accounts', async t => {
  const { srv, start, status } = await fixture(t);
  assert.ok((await srv.api('/version')).data.features.includes('vibe-plan'));
  assert.equal((await srv.asChief(route + '/login', { method: 'POST' })).status, 403);
  const started = await start();
  assert.equal(started.status, 200);
  assert.equal(started.data.login.url, 'https://auth.mistral.ai/activate?code=ABCD');
  assert.equal(started.data.login.code, 'ABCD');
  assert.equal((await srv.api('/setup')).data.vibePlan.login.code, 'ABCD');
  assert.doesNotMatch(JSON.stringify(started.data), /private-attempt/);
  const other = await fixture(t);
  assert.deepEqual(await other.status(), { status: 'disconnected' });
  await srv.api(route + '/login', { method: 'DELETE' });
  assert.deepEqual(await status(), { status: 'disconnected' });
});

test('an expired device code cannot finish, and a fresh sign-in makes Vibe available without an API key', async t => {
  const { srv, start, status, approve } = await fixture(t);
  const expire = path.join(srv.dir, 'config', 'expire-vibe');
  fs.mkdirSync(path.dirname(expire), { recursive: true });
  fs.writeFileSync(expire, '');
  assert.equal((await start()).status, 200);
  await waitFor(async () => (await status()).error, { what: 'expired device code', timeout: 3000 });
  fs.unlinkSync(expire);
  assert.equal((await start()).status, 200);
  await approve();
  const setup = (await srv.api('/setup')).data;
  assert.equal(setup.vibePlan.status, 'ready');
  assert.equal(setup.mistralApiKey, undefined);
  assert.doesNotMatch(JSON.stringify(setup), /private-refresh|private-attempt|ABCD/);
  assert.ok((await srv.api('/settings')).data.models.some(m => m.id === model && m.provider === 'vibe-plan'));
  assert.equal((await srv.api(route, { method: 'DELETE' })).data.status, 'disconnected');
  assert.ok(!(await srv.api('/settings')).data.models.some(m => m.id === model));
});

test('Vibe plan replies use the bot’s approved tools and never fall back to a connected API key', async t => {
  const { fakeConnectedApp } = require('./helpers');
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const { mistralProvider, first } = require('./fixtures/mistral-api-key');
  const upstream = await mistralProvider();
  t.after(() => upstream.close());
  const { srv, start, approve } = await fixture(t, { ...app.env, BOT_DOT_VIBE_ENABLED: '1', BOT_DOT_TEST_MISTRAL_URL: upstream.url });
  await app.connect(srv);
  assert.equal((await start()).status, 200);
  await approve();
  assert.equal((await srv.api('/setup/mistral-api-key', { method: 'PUT', body: { key: first } })).status, 200);
  const count = upstream.requests.length;
  const bot = await makeBot(srv, { model, connectors: ['gmail'] });
  const send = () => srv.api('/bots/' + bot.id + '/run', { method: 'POST', body: { prompt: 'Send the Vibe fixture message.' } });
  const run = await send();
  assert.equal(run.status, 201);
  const card = await waitFor(async () => (await srv.api('/asks')).data.find(c => c.kind === 'connector-action'), { what: 'Vibe plan approval', timeout: 15000 });
  assert.equal(app.executed.filter(x => x.action === 'GMAIL_SEND_EMAIL').length, 0);
  await srv.api('/asks/' + card.id, { method: 'POST', body: { yes: true } });
  assert.equal((await srv.finished(run.data.id)).result, 'Sent through Vibe.');
  assert.equal(app.executed.filter(x => x.action === 'GMAIL_SEND_EMAIL').length, 1);
  await srv.api(route, { method: 'DELETE' });
  assert.equal((await srv.api('/setup/mistral-api-key')).data.status, 'ready');
  assert.equal((await srv.api('/bots/' + bot.id)).data.model, model);
  const next = await send();
  assert.equal(next.data.status, 'queued');
  assert.equal(upstream.requests.length, count);
});

test('explicit opt-out and managed servers never offer Vibe plan sign-in', async t => {
  for (const env of [{ BOT_DOT_VIBE_ENABLED: '0' }, { BOT_DOT_MANAGED: '1', BOT_DOT_VIBE_ENABLED: '1' }]) {
    const { srv, start } = await fixture(t, env);
    assert.ok(!(await srv.api('/version')).data.features.includes('vibe-plan'));
    assert.equal((await srv.api('/setup')).data.vibePlan, undefined);
    assert.equal((await start()).status, 404);
  }
});

test('a failed reconnect preserves the working plan and restart uses only its saved Vibe session', async t => {
  const { srv, start, status, approve } = await fixture(t);
  assert.equal((await start()).status, 200);
  await approve();
  const config = path.join(srv.dir, 'config');
  fs.unlinkSync(path.join(config, 'approve-vibe'));
  fs.writeFileSync(path.join(config, 'deny-vibe'), '');
  assert.equal((await start()).status, 200);
  await waitFor(async () => (await status()).error, { what: 'the refused replacement', timeout: 10000 });
  assert.equal((await status()).status, 'ready');
  await srv.stop();
  const restarted = await startServer({ dir: srv.dir, env: { VIBE_APP_SERVER_BIN: bin } });
  t.after(() => restarted.stop());
  assert.equal((await restarted.api(route)).data.status, 'ready');
  const bot = await makeBot(restarted, { model });
  const reply = await restarted.api('/bots/' + bot.id + '/run', { method: 'POST', body: { prompt: 'Check the plan' } });
  assert.equal((await restarted.finished(reply.data.id)).result, 'OK');
});

test('the Chief replies through the plan session, including after a cancelled replacement', async t => {
  const { srv, start, approve } = await fixture(t);
  assert.equal((await start()).status, 200);
  await approve();
  fs.unlinkSync(path.join(srv.dir, 'config', 'approve-vibe'));
  assert.equal((await start()).status, 200);
  await srv.api(route + '/login', { method: 'DELETE' });
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: model } })).status, 200);
  const chat = await srv.api('/chief/chats', { method: 'POST' });
  const url = '/chief/chats/' + chat.data.id;
  const sent = await srv.api(url + '/messages', { method: 'POST', body: { text: 'Reply from the Chief.' } });
  assert.equal(sent.status, 201);
  const done = await waitFor(async () => (await srv.api(url)).data.messages.find(m => m.role === 'chief' && !m.pending), { what: 'the Vibe plan reply', timeout: 15000 });
  assert.equal(done.text, 'The Chief replied through Vibe.', done.error);
  assert.deepEqual(srv.runs(), []);
});

test('a sign-in needs a valid plan credential with enough time left and a verified reply', async t => {
  const { srv, start, status } = await fixture(t);
  const config = path.join(srv.dir, 'config');
  for (const bad of ['short-token', 'bad-answer']) {
    assert.equal((await start()).status, 200);
    fs.writeFileSync(path.join(config, bad), '');
    fs.writeFileSync(path.join(config, 'approve-vibe'), '');
    await waitFor(async () => !(await status()).login, { what: 'the verification result' });
    assert.equal((await status()).status, 'disconnected');
    assert.ok((await status()).error);
    for (const name of [bad, 'approve-vibe']) fs.unlinkSync(path.join(config, name));
  }
});
