const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { feed, makeBot, startServer, waitFor } = require('./helpers');
const { modelServer } = require('./fixtures/custom-responses');

const SETUP = '/setup/custom-responses';
const FIRST_KEY = 'test-first-responses-key';
const SECOND_KEY = 'test-second-responses-key';
const NATIVE = process.env.BOT_DOT_NATIVE_CODEX;

async function start(t, urls = [], env = {}) {
  const srv = await startServer({ env: {
    CODEX_BIN: NATIVE || path.join(__dirname, 'fixtures', 'fake-codex.js'),
    BOT_DOT_CUSTOM_RESPONSES_PRIVATE_URLS: urls.join(','),
    CLAUDE_CODE_OAUTH_TOKEN: 'claude-test-token',
    ...env,
  } });
  t.after(() => srv.stop());
  return srv;
}

const save = (srv, name, upstream, model, key, existing = '') => srv.api(`${SETUP}${existing ? `/${existing}` : ''}`, { method: existing ? 'PUT' : 'POST',
  body: { name, baseUrl: upstream.baseUrl, model, ...(key === undefined ? {} : { key }) } });
const modelId = (id, model) => `codex:${id}:${model}`;
const send = async (srv, bot, prompt) => {
  const res = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data;
};

test('Setup discovers optionally and saves only a completed stream with a working tool round trip', async (t) => {
  const first = await modelServer(t, '/gateway/one/v1', FIRST_KEY, 'local/First:latest', 'First reply.');
  const second = await modelServer(t, '/other/v2', '', 'other-model', 'Second reply.');
  const srv = await start(t, [first.baseUrl, second.baseUrl]);
  assert.equal((await srv.asChief(SETUP)).status, 403);
  const discovered = await srv.api(`${SETUP}/models`, { method: 'POST', body: { baseUrl: first.baseUrl, key: FIRST_KEY } });
  assert.deepEqual(discovered.data, { models: ['local/First:latest'] });
  assert.deepEqual((await srv.api(`${SETUP}/models`, { method: 'POST', body: { baseUrl: second.baseUrl } })).data, { models: [] });
  first.mode('wrong-protocol');
  const unsupported = await save(srv, 'First', first, 'local/First:latest', FIRST_KEY);
  assert.equal(unsupported.status, 502);
  assert.equal(unsupported.data.error, 'This model did not complete a streamed Responses reply.');
  first.mode('truncated');
  assert.equal((await save(srv, 'First', first, 'local/First:latest', FIRST_KEY)).status, 502);
  first.mode('ignore-tools');
  assert.equal((await save(srv, 'First', first, 'local/First:latest', FIRST_KEY)).status, 502);
  first.mode('ignore-result');
  assert.equal((await save(srv, 'First', first, 'local/First:latest', FIRST_KEY)).status, 502);
  assert.deepEqual((await srv.api(SETUP)).data.connections, []);
  first.mode('');
  const added = await save(srv, 'First', { baseUrl: first.baseUrl + '/' }, 'local/First:latest', FIRST_KEY);
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const { id } = added.data.connections[0];
  assert.equal(added.data.connections[0].baseUrl, first.baseUrl);
  assert.equal(added.data.connections[0].hasKey, true);
  assert.equal(added.data.connections[0].status, 'ready');
  assert.ok(!JSON.stringify(added.data).includes(FIRST_KEY));
  assert.ok(!fs.readFileSync(path.join(srv.data, 'custom-responses.json'), 'utf8').includes(FIRST_KEY));
  assert.equal(fs.statSync(path.join(srv.data, 'custom-responses.json')).mode & 0o777, 0o600);
  assert.equal((await save(srv, 'Second', second, 'other-model')).status, 201);
  const settings = (await srv.api('/settings')).data;
  assert.ok(settings.models.some((candidate) => candidate.id === modelId(id, 'local/First:latest') && candidate.group === 'First'));
  assert.ok(settings.models.some((candidate) => candidate.label === 'other-model' && candidate.group === 'Second'));
  assert.equal(settings.settings.defaultModel, '');
  assert.ok(first.calls.every((call) => call.url.startsWith('/gateway/one/v1/')));
  assert.ok(second.calls.every((call) => call.authorization === undefined));
});

test('two bots reach different Responses connections concurrently with only their own keys while Claude runs', async (t) => {
  const first = await modelServer(t, '/first/v1', FIRST_KEY, 'local/First:latest', 'First reply.');
  const second = await modelServer(t, '/second/v1', SECOND_KEY, 'local/Second:latest', 'Second reply.');
  const srv = await start(t, [first.baseUrl, second.baseUrl]);
  const firstSaved = await save(srv, 'First', first, 'local/First:latest', FIRST_KEY);
  assert.equal(firstSaved.status, 201, JSON.stringify(firstSaved.data));
  const secondSaved = await save(srv, 'Second', second, 'local/Second:latest', SECOND_KEY);
  assert.equal(secondSaved.status, 201, JSON.stringify(secondSaved.data));
  const [a, b] = secondSaved.data.connections;
  const amber = await makeBot(srv, { name: 'Amber', model: modelId(a.id, a.model) });
  const jade = await makeBot(srv, { name: 'Jade', model: modelId(b.id, b.model) });
  const pearl = await makeBot(srv, { name: 'Pearl', model: 'sonnet' });
  assert.equal(amber.model, modelId(a.id, a.model));
  srv.reply('A Claude reply.');
  const { promise, resolve } = Promise.withResolvers();
  first.block(promise);
  second.block(promise);
  t.after(resolve);
  const runs = await Promise.all([send(srv, amber, 'Amber request.'), send(srv, jade, 'Read your job list.'), send(srv, pearl, 'Pearl request.')]);
  await waitFor(() => first.calls.length === 3 && second.calls.length === 3, { what: 'both endpoints receiving a run at the same time' });
  const claude = await srv.nextRun((next) => next.stdin.includes('Pearl request.'));
  assert.match(claude.envText, /claude-test-token/);
  assert.ok(!claude.envText.includes(FIRST_KEY) && !claude.envText.includes(SECOND_KEY));
  assert.ok(first.calls.every((call) => call.authorization === `Bearer ${FIRST_KEY}`));
  assert.ok(second.calls.every((call) => call.authorization === `Bearer ${SECOND_KEY}`));
  const serialized = JSON.stringify([first.calls[2].body, second.calls[2].body]);
  for (const secret of [FIRST_KEY, SECOND_KEY, 'claude-test-token', 'BOT_DOT_CODEX_RUN_TOKEN', 'http://127.0.0.1']) assert.ok(!serialized.includes(secret));
  resolve();
  const finished = await Promise.all(runs.map(({ id }) => srv.finished(id)));
  assert.deepEqual(finished.map(({ status, result }) => [status, result]), [
    ['success', 'First reply.'], ['success', 'Second reply.'], ['success', 'A Claude reply.'],
  ], JSON.stringify(finished));
  if (NATIVE) {
    for (const upstream of [first, second]) {
      const result = upstream.calls.slice(2).flatMap(({ body }) => body.input).find(({ type }) => type === 'function_call_output');
      assert.ok(result, 'Codex sent back the bot’s real list_jobs result');
      assert.match(JSON.stringify(result.output), /\[\]/);
    }
  }

  first.mode('limited');
  assert.equal((await srv.finished((await send(srv, amber, 'Reach the limit.')).id)).status, 'error');
  const held = (await srv.api(SETUP)).data.connections;
  assert.ok(Date.parse(held[0].backAt) > Date.now());
  assert.equal(held[1].status, 'ready');
  const queued = await send(srv, amber, 'Wait for this connection.');
  assert.equal(queued.status, 'queued');
  assert.equal((await srv.finished((await send(srv, jade, 'Jade can still run.')).id)).status, 'success');
  first.mode('');
  assert.equal((await save(srv, 'First', first, a.model, undefined, a.id)).status, 200);
  assert.equal((await srv.finished(queued.id)).status, 'success');

  first.mode('stream-error');
  const errored = await srv.finished((await send(srv, amber, 'Receive a provider error.')).id);
  assert.equal(errored.status, 'error');
  assert.ok(!JSON.stringify(errored).includes(FIRST_KEY));
  assert.ok(!srv.log.join('').includes(FIRST_KEY));

  first.mode('revoked');
  assert.equal((await srv.finished((await send(srv, amber, 'Discover the refusal.')).id)).status, 'error');
  assert.equal((await srv.api(SETUP)).data.connections[0].status, 'invalid');
  first.mode('');
  assert.equal((await save(srv, 'First', first, a.model, FIRST_KEY, a.id)).status, 200);
  const activeReply = Promise.withResolvers();
  t.after(activeReply.resolve);
  const priorRequests = first.calls.length;
  first.block(activeReply.promise);
  const active = await send(srv, amber, 'The owner will remove this connection.');
  await waitFor(() => first.calls.length > priorRequests, { what: 'the active run’s request reaching its endpoint' });
  assert.equal((await srv.api(`${SETUP}/${a.id}`, { method: 'DELETE' })).status, 200);
  const stopped = await srv.finished(active.id);
  assert.equal(stopped.endedBy, 'model-connection-removed');
  assert.equal(stopped.problem, 'The model connection was removed.');
  assert.equal((await send(srv, amber, 'Hold without a fallback.')).status, 'queued');
  assert.equal((await srv.finished((await send(srv, jade, 'Jade still runs.')).id)).status, 'success');
});

test('changing or losing a Responses credential explains why active replies stopped', async (t) => {
  const upstream = await modelServer(t, '/models/v1', FIRST_KEY, 'local-model', 'A reply from the service.');
  const srv = await start(t, [upstream.baseUrl]);
  const added = await save(srv, 'Team models', upstream, 'local-model', FIRST_KEY);
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const [{ id, model }] = added.data.connections;
  const choice = modelId(id, model);
  const first = await makeBot(srv, { name: 'Writer', model: choice });
  const second = await makeBot(srv, { name: 'Reader', model: choice });
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: choice } })).status, 200);
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const reason = 'The model connection changed or became unavailable.';
  const say = async (text, attachments = []) => {
    const sent = await srv.api(`/chief/chats/${chat}/messages`, { method: 'POST', body: { text, attachments } });
    assert.equal(sent.status, 201, JSON.stringify(sent.data));
  };
  const expectChiefStopped = (from) => waitFor(async () => {
    const { data } = await srv.api(`/chief/chats/${chat}`);
    return data.messages.slice(from).findLast((reply) => reply.role === 'chief' && reply.error === reason);
  }, { what: 'the stopped Chief reply' }).then((reply) => assert.equal(reply.error, reason));
  const expectRunStopped = async (run) => {
    const finished = await srv.finished(run.id);
    assert.deepEqual([finished.status, finished.endedBy, finished.problem], ['error', 'model-connection-changed', reason]);
  };
  const block = async (prompt) => {
    const { promise, resolve } = Promise.withResolvers();
    upstream.block(promise);
    t.after(resolve);
    const before = upstream.calls.length;
    const from = (await srv.api(`/chief/chats/${chat}`)).data.messages.length;
    const run = await send(srv, first, prompt);
    await say(prompt);
    await waitFor(() => upstream.calls.length === before + 2, { what: 'both replies to reach the Responses endpoint' });
    return { run, resolve, from };
  };
  const rotating = await block('Finish the reply after rotation.');
  const queuedText = 'Continue the same work with the new key.';
  const file = (await srv.api('/uploads?to=chief', { method: 'POST', raw: Buffer.from('Figures for the resumed turn.'), headers: { 'X-File-Name': 'figures.txt' } })).data;
  await say(queuedText, [file]);
  assert.equal((await srv.api(`/chief/chats/${chat}`)).data.queued[0]?.text, queuedText);
  upstream.rotateKey(SECOND_KEY);
  assert.equal((await save(srv, 'Team models', upstream, model, SECOND_KEY, id)).status, 200);
  await Promise.all([expectRunStopped(rotating.run), expectChiefStopped(rotating.from)]);
  rotating.resolve();
  const resumed = await waitFor(() => upstream.calls.find(({ body }) =>
    JSON.stringify(body?.observed?.prompt || body?.input || '').includes(queuedText)), { what: 'the queued Chief turn on the rotated credential' });
  assert.equal(resumed.authorization, `Bearer ${SECOND_KEY}`);
  assert.match(JSON.stringify(resumed.body), /Finish the reply after rotation/);
  assert.match(JSON.stringify(resumed.body), /Figures for the resumed turn/);
  await waitFor(async () => !(await srv.api(`/chief/chats/${chat}`)).data.busy, { what: 'the Chief to finish on the new key' });
  assert.equal((await srv.finished((await send(srv, second, 'Use the new key.')).id)).result, 'A reply from the service.');

  const revoked = await block('This reply is still in progress.');
  upstream.mode('revoked');
  await srv.finished((await send(srv, second, 'Discover the revoked key.')).id);
  await Promise.all([expectRunStopped(revoked.run), expectChiefStopped(revoked.from)]);
  revoked.resolve();
  assert.equal((await srv.api(SETUP)).data.connections[0].status, 'invalid');
  assert.equal((await send(srv, second, 'Wait for a working key.')).status, 'queued');
});

test('editing a Responses model holds old assignments until they choose a model again', async (t) => {
  const first = await modelServer(t, '/first/v1', FIRST_KEY, 'old-model', 'Old reply.');
  const second = await modelServer(t, '/second/v1', SECOND_KEY, 'new-model', 'New reply.');
  const srv = await start(t, [first.baseUrl, second.baseUrl]);
  const added = await save(srv, 'Team models', first, 'old-model', FIRST_KEY);
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const [{ id }] = added.data.connections;
  const oldChoice = modelId(id, 'old-model');
  const newChoice = modelId(id, 'new-model');
  const bot = await makeBot(srv, { name: 'Writer', model: oldChoice });
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: oldChoice } })).status, 200);
  const events = await feed(srv);
  t.after(() => events.close());
  const edited = await save(srv, 'Team models', second, 'new-model', SECOND_KEY, id);
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  const waiting = await send(srv, bot, 'Hold this request.');
  assert.equal(waiting.status, 'queued');
  const held = await events.wait('claude', (data) => data.held?.some((h) => h.connection === id && h.disconnected));
  assert.match(held.data.held.find((h) => h.connection === id).problem, /choose another model/);
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const request = await srv.api(`/chief/chats/${chat}/messages`, { method: 'POST', body: { text: 'Hold this Chief request.' } });
  assert.equal(request.status, 201, JSON.stringify(request.data));
  assert.deepEqual(request.data.queued.map(({ text }) => text), ['Hold this Chief request.']);
  const job = await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Minute job', cron: '* * * * *', prompt: 'Check the minute.' } });
  assert.equal(job.status, 201, JSON.stringify(job.data));
  await srv.tick();
  const last = (await srv.api(`/bots/${bot.id}/jobs`)).data.find((item) => item.id === job.data.id).last;
  assert.equal(last.status, 'missed');
  assert.match(last.text, /model connection was unavailable/i);
  assert.equal((await srv.api(`/runs?botId=${bot.id}`)).data.length, 0);

  const available = await makeBot(srv, { name: 'Reader', model: newChoice });
  assert.equal((await srv.finished((await send(srv, available, 'The new model can work.')).id)).result, 'New reply.');
  assert.equal((await srv.api(`/bots/${bot.id}`, { method: 'PUT', body: { model: newChoice } })).status, 200);
  assert.equal((await srv.finished(waiting.id)).result, 'New reply.');
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: newChoice } })).status, 200);
  await waitFor(async () => (await srv.api(`/chief/chats/${chat}`)).data.messages.at(-1)?.text === 'New reply.', { what: 'the queued Chief reply' });
  await waitFor(() => events.events.slice(events.events.indexOf(held) + 1).some((event) =>
    event.type === 'claude' && !event.data.held?.some((h) => h.connection === id)), { what: 'the model hold to clear' });
});

test('Hosted defaults refuse private destinations; redirects and changed addresses cannot receive a saved key', async (t) => {
  const first = await modelServer(t, '/team/v1', FIRST_KEY, 'local-model', 'First reply.');
  const second = await modelServer(t, '/redirect/v1', SECOND_KEY, 'local-model', 'Second reply.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), require('./run').SCRATCH_PREFIX));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const addresses = path.join(dir, 'addresses');
  fs.writeFileSync(addresses, '127.0.0.1');
  const baseUrl = first.baseUrl.replace('127.0.0.1', 'models.test');
  const env = {
    NODE_OPTIONS: `--require=${path.join(__dirname, 'fixtures', 'responses-dns.js')}`,
    RESPONSES_TEST_ADDRESSES: addresses,
  };
  const hosted = await start(t, [], env);
  for (const url of [first.baseUrl, baseUrl.replace('http:', 'https:'), 'https://169.254.169.254/v1', 'https://[::ffff:7f00:1]/v1',
    'https://user:pass@models.test/v1', 'https://models.test/v1?key=secret', 'https://models.test/v1/%2e%2e']) {
    assert.equal((await save(hosted, 'Refused', { baseUrl: url }, 'local-model', FIRST_KEY)).status, 400, url);
  }
  assert.equal(first.calls.length, 0);
  const srv = await start(t, [baseUrl, second.baseUrl], env);
  first.redirectTo(second.baseUrl + '/responses');
  first.mode('redirect');
  assert.equal((await save(srv, 'First', { baseUrl }, 'local-model', FIRST_KEY)).status, 400);
  assert.equal((await srv.api(`${SETUP}/models`, { method: 'POST', body: { baseUrl, key: FIRST_KEY } })).status, 400);
  assert.deepEqual(second.calls, []);
  first.mode('');
  const saved = await save(srv, 'First', { baseUrl }, 'local-model', FIRST_KEY);
  assert.equal(saved.status, 201, JSON.stringify(saved.data));
  const [{ id, model }] = saved.data.connections;
  assert.equal((await save(srv, 'Changed destination', second, model, undefined, id)).status, 400);
  assert.ok(second.calls.every((call) => call.authorization === undefined));
  assert.equal((await srv.api(SETUP)).data.connections[0].baseUrl, baseUrl);
  const bot = await makeBot(srv, { name: 'Amber', model: modelId(id, model) });
  fs.writeFileSync(addresses, '127.0.0.1\n127.0.0.2');
  const before = first.calls.length;
  assert.equal((await srv.api(`${SETUP}/models`, { method: 'POST', body: { id, baseUrl } })).status, 400);
  assert.equal((await save(srv, 'First', { baseUrl }, model, undefined, id)).status, 400);
  assert.equal((await srv.finished((await send(srv, bot, 'Check the destination again.')).id)).status, 'error');
  assert.equal(first.calls.length, before, 'a DNS change is refused before a request is sent');
  assert.equal((await srv.api(SETUP)).data.connections[0].status, 'invalid');
  assert.equal((await send(srv, bot, 'Wait for this connection.')).status, 'queued');
});

test('a fresh account can finish Setup on a keyless Responses model', async (t) => {
  const upstream = await modelServer(t, '/v1', '', 'local-model', 'A local reply.');
  const srv = await start(t, [upstream.baseUrl], { CLAUDE_CODE_OAUTH_TOKEN: '' });
  fs.writeFileSync(path.join(srv.out, 'signed-out'), '');
  assert.equal((await srv.api('/setup?fresh')).data.modelReady, false);
  const saved = await save(srv, 'Local', upstream, 'local-model');
  assert.equal(saved.status, 201, JSON.stringify(saved.data));
  const setup = await srv.api('/setup?fresh');
  assert.equal(setup.data.modelReady, true);
  assert.deepEqual(setup.data.customResponses, saved.data.connections);
  assert.equal((await srv.api('/setup', { method: 'PUT', body: { done: true } })).data.done, true);
  const [{ id, model }] = saved.data.connections;
  assert.equal((await srv.api('/settings')).data.settings.defaultModel, modelId(id, model));
  const bot = await makeBot(srv, { name: 'Local bot' });
  const run = await srv.finished((await send(srv, bot, 'Reply on the local model.')).id);
  assert.equal(run.result, 'A local reply.');
  assert.ok(upstream.calls.every((call) => call.authorization === undefined));
});
