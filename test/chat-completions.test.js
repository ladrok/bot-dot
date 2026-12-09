const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const path = require('node:path');
const { test } = require('node:test');
const { fakeConnectedApp, makeBot, startServer, waitFor } = require('./helpers');
const { chatServer } = require('./fixtures/chat-completions');
const { modelServer } = require('./fixtures/custom-responses');
const privateResponses = require('../lib/routes/codex');

const SETUP = '/setup/custom-responses';
const MODEL = 'same-model';
const CHAT_KEY = 'test-chat-key';
const RESPONSES_KEY = 'test-mixed-responses-key';
const NATIVE = process.env.BOT_DOT_NATIVE_CODEX;

async function start(t, providers, env = {}) {
  const srv = await startServer({ env: {
    CODEX_BIN: NATIVE || path.join(__dirname, 'fixtures', 'fake-codex.js'),
    BOT_DOT_CUSTOM_RESPONSES_PRIVATE_URLS: providers.map(({ baseUrl }) => baseUrl).join(','),
    CLAUDE_CODE_OAUTH_TOKEN: 'claude-test-token',
    ...env,
  } });
  t.after(() => srv.stop());
  return srv;
}

function save(srv, provider, key, protocol, id) {
  return srv.api(id ? `${SETUP}/${id}` : SETUP, { method: id ? 'PUT' : 'POST',
    body: { name: protocol || 'Custom model', baseUrl: provider.baseUrl, model: MODEL, key, protocol } });
}

async function send(srv, bot, prompt) {
  const sent = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  return sent.data;
}

test('Setup verifies the selected protocol, streamed text and a function argument and result round trip', async (t) => {
  const chat = await chatServer(t, { model: MODEL, key: CHAT_KEY, toolFinish: 'stop' });
  const srv = await start(t, [chat]);
  assert.equal((await save(srv, chat, CHAT_KEY, 'responses')).status, 502);
  assert.deepEqual(chat.calls.map(({ url }) => url), ['/gateway/v1/responses']);
  assert.equal((await save(srv, chat, 'wrong-key', 'chat-completions')).status, 400);
  for (const mode of ['ignore-tools', 'ignore-result', 'invalid-tool', 'truncated']) {
    chat.mode(mode);
    const failed = await save(srv, chat, CHAT_KEY, 'chat-completions');
    assert.equal(failed.status, 502);
    assert.match(failed.data.error, /Chat Completions/);
  }
  assert.deepEqual((await srv.api(SETUP)).data.connections, []);
  chat.mode('');
  const saved = await save(srv, chat, CHAT_KEY, 'chat-completions');
  assert.equal(saved.status, 201, JSON.stringify(saved.data));
  const [entry] = saved.data.connections;
  assert.equal(entry.protocol, 'chat-completions');
  assert.deepEqual(entry.capabilities, { streamingText: true, functionTools: true });
  assert.ok(!JSON.stringify(entry).includes(CHAT_KEY));
  assert.equal((await save(srv, chat, undefined, undefined, entry.id)).data.connections[0].protocol, 'chat-completions');
  assert.equal((await save(srv, chat, CHAT_KEY, 'responses', entry.id)).status, 502);
  assert.equal((await srv.api(SETUP)).data.connections[0].protocol, 'chat-completions');
});

test('the private Responses boundary refuses unsupported Chat Completions inputs before inference', async (t) => {
  const provider = await chatServer(t, { model: MODEL, key: CHAT_KEY });
  const run = privateResponses.open({
    route: { model: MODEL, customResponses: { baseUrl: provider.baseUrl, key: CHAT_KEY, protocol: 'chat-completions' } },
    principal: 'amber', tools: new Map(), lang: 'en',
  });
  const server = http.createServer((req, res) => privateResponses.forward(req, res, { who: { bot: 'amber' }, enabled: true }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { run.close(); return new Promise((resolve) => server.close(resolve)); });
  const url = `http://127.0.0.1:${server.address().port}${privateResponses.PATH}`;
  const image = { type: 'input_image', image_url: 'data:image/png;base64,fixture' };
  for (const fields of [
    { input: [{ role: 'user', content: [image] }] },
    { input: [{ type: 'function_call', name: 'read_file', call_id: 'call_1', arguments: '{}' },
      { type: 'function_call_output', call_id: 'call_1', output: [image] }] },
    { input: 'Continue on the provider.', previous_response_id: 'resp_fixture' },
    { input: 'Return structured output.', text: { format: { type: 'json_schema' } } },
  ]) {
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${run.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, stream: true, ...fields }) });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.message, 'Chat Completions supports text and permitted function tools for this connection.');
  }
  assert.deepEqual(provider.calls, []);
});

test('Chat Completions, Responses and Claude run together with isolated models, credentials and chat history', async (t) => {
  const chat = await chatServer(t, { model: MODEL, key: CHAT_KEY });
  const responses = await modelServer(t, '/responses-only/v1', RESPONSES_KEY, MODEL, 'A Responses reply.');
  const srv = await start(t, [chat, responses]);
  assert.equal((await save(srv, chat, CHAT_KEY, 'chat-completions')).status, 201);
  const added = await save(srv, responses, RESPONSES_KEY, 'responses');
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const [a, b] = added.data.connections;
  const [amber, jade, pearl] = await Promise.all([
    makeBot(srv, { name: 'Amber', model: `codex:${a.id}:${MODEL}` }),
    makeBot(srv, { name: 'Jade', model: `codex:${b.id}:${MODEL}` }),
    makeBot(srv, { name: 'Pearl', model: 'sonnet' }),
  ]);
  assert.notEqual(amber.model, jade.model);
  const gate = Promise.withResolvers();
  t.after(gate.resolve);
  chat.block(gate.promise);
  responses.block(gate.promise);
  if (NATIVE) chat.mode('use-tool');
  srv.hold();
  srv.reply('A Claude reply.');
  const runs = await Promise.all([send(srv, amber, 'Amber marker 752.'), send(srv, jade, 'Jade marker 658.'), send(srv, pearl, 'Pearl marker 399.')]);
  const claude = await srv.nextRun(({ stdin }) => stdin.includes('Pearl marker 399.'));
  const chatRequest = await waitFor(() => chat.calls[2], { what: 'the Chat Completions bot reaching its endpoint' });
  await waitFor(() => responses.calls[2], { what: 'the Responses bot reaching its endpoint' });
  assert.equal(chatRequest.closed, false);
  assert.equal((await srv.api(`/runs/${runs[2].id}`)).data.status, 'running');
  assert.ok(chat.calls.every(({ url, authorization }) => url === '/gateway/v1/chat/completions' && authorization === `Bearer ${CHAT_KEY}`));
  assert.ok(responses.calls.every(({ authorization }) => authorization === `Bearer ${RESPONSES_KEY}`));
  assert.match(claude.envText, /claude-test-token/);
  const inputs = chatRequest.body.messages.map(({ content }) => content).join('\n');
  assert.match(inputs, /Amber marker 752/);
  assert.doesNotMatch(inputs, /Jade marker 658|Pearl marker 399/);
  for (const secret of [CHAT_KEY, RESPONSES_KEY, 'claude-test-token']) {
    assert.ok(!JSON.stringify(chatRequest.body).includes(secret));
    assert.ok(!JSON.stringify(responses.calls[2].body).includes(secret));
    if (secret !== 'claude-test-token') assert.ok(!claude.envText.includes(secret));
  }
  srv.release(claude);
  srv.unhold();
  gate.resolve();
  const finished = await Promise.all(runs.map(({ id }) => srv.finished(id)));
  assert.deepEqual(finished.map(({ status, result }) => [status, result]), [
    ['success', 'A Chat Completions reply.'], ['success', 'A Responses reply.'], ['success', 'A Claude reply.'],
  ], JSON.stringify(finished));
  if (NATIVE) {
    const choices = chatRequest.body.tools.map(({ function: fn }) => fn.name);
    assert.ok(choices.some((name) => name.startsWith('list_jobs_')));
    assert.ok(!choices.some((name) => name.includes('exec_command')));
    const afterTool = chat.calls.slice(3).find(({ body }) => body.messages.at(-1)?.role === 'tool');
    assert.ok(afterTool, 'the pinned Codex sent botdot’s actual tool result back through the same endpoint');
    const [assistant, tool] = afterTool.body.messages.slice(-2);
    assert.equal(tool.tool_call_id, assistant.tool_calls[0].id);
    assert.equal(assistant.tool_calls[0].function.arguments, '{}');
    assert.match(tool.content, /\[\]/);
  }
  chat.mode('');
  const again = chat.calls.length;
  assert.equal((await srv.finished((await send(srv, amber, 'Use the previous answer.')).id)).status, 'success');
  const context = JSON.stringify(chat.calls[again].body.messages);
  for (const line of ['Amber marker 752.', 'A Chat Completions reply.', 'Use the previous answer.']) assert.ok(context.includes(line), context);
});

test('Stop cancels the upstream stream and failures stay on the selected connection', async (t) => {
  const chat = await chatServer(t, { model: MODEL, key: CHAT_KEY, reply: 'Here is the draft.\nThe reply is still being streamed.' });
  const srv = await start(t, [chat]);
  const saved = await save(srv, chat, CHAT_KEY, 'chat-completions');
  assert.equal(saved.status, 201, JSON.stringify(saved.data));
  const [{ id }] = saved.data.connections;
  const bot = await makeBot(srv, { name: 'Amber', model: `codex:${id}:${MODEL}` });
  const gate = Promise.withResolvers();
  t.after(gate.resolve);
  chat.blockAfterText(gate.promise);
  const run = await send(srv, bot, 'Stop this run.');
  const request = await waitFor(() => chat.calls[2], { what: 'the stream that will be interrupted' });
  assert.equal(request.closed, false);
  if (NATIVE) {
    const stream = await fetch(`${srv.base}/api/runs/${run.id}/stream?simple`, { signal: AbortSignal.timeout(10_000) });
    const reader = stream.body.getReader();
    let frames = '';
    try {
      while (!frames.includes('"type":"reply_draft"')) {
        const { value, done } = await reader.read();
        assert.ok(!done, 'the draft arrives while the provider is still holding the rest of the text');
        frames += Buffer.from(value).toString();
      }
      assert.match(frames, /Here is the draft/);
    } finally { await reader.cancel(); }
  }
  assert.equal((await srv.api(`/runs/${run.id}/stop`, { method: 'POST' })).status, 200);
  assert.equal((await srv.finished(run.id)).endedBy, 'owner');
  await waitFor(() => request.closed, { what: 'botdot closing the provider stream' });
  gate.resolve();

  for (const [mode, message] of [
    ['invalid-tool', 'Chat Completions supports text and permitted function tools for this connection.'],
    ['truncated', 'This model did not complete a streamed Chat Completions reply.'],
  ]) {
    chat.mode(mode);
    const failed = await srv.finished((await send(srv, bot, 'Catch an unsupported or incomplete reply.')).id);
    assert.equal(failed.status, 'error');
    assert.equal(failed.error || failed.problem, message);
    assert.equal((await srv.api(SETUP)).data.connections[0].status, 'ready');
  }
  chat.mode('echo-key');
  const redacted = await srv.finished((await send(srv, bot, 'Check redaction across stream chunks.')).id);
  assert.equal(redacted.result, 'Reply: [key]');
  chat.mode('limited');
  assert.equal((await srv.finished((await send(srv, bot, 'Hit a rate limit.')).id)).status, 'error');
  const [held] = (await srv.api(SETUP)).data.connections;
  assert.equal(held.status, 'limited');
  assert.ok(Date.parse(held.backAt) > Date.now());
  const before = chat.calls.length;
  const queued = await send(srv, bot, 'Wait for this connection.');
  assert.equal(queued.status, 'queued');
  assert.equal(chat.calls.length, before);
  chat.mode('revoked');
  assert.equal((await save(srv, chat, CHAT_KEY, undefined, id)).status, 400);
  chat.mode('');
  assert.equal((await save(srv, chat, undefined, undefined, id)).status, 200);
  assert.equal((await srv.finished(queued.id)).status, 'success');
  chat.mode('revoked');
  const failed = await srv.finished((await send(srv, bot, 'Discover revoked access.')).id);
  assert.notEqual(failed.status, 'success');
  assert.equal((await srv.api(SETUP)).data.connections[0].status, 'invalid');
  assert.ok(chat.calls.every(({ url }) => url === '/gateway/v1/chat/completions'));
  assert.ok(!srv.log.join('').includes(CHAT_KEY));
  assert.equal(srv.runs().filter(({ stdin }) => stdin.includes('Amber')).length, 0);
});

test('a pinned Codex bot on Chat Completions waits for the owner’s approval before a connected write',
  { skip: !NATIVE && 'set BOT_DOT_NATIVE_CODEX to the pinned executable' }, async (t) => {
    const app = await fakeConnectedApp({ connected: ['gmail'] });
    t.after(() => app.close());
    const mail = { recipient_email: 'owner@example.test', subject: 'Friday', body: 'Friday is free.' };
    const chat = await chatServer(t, { model: MODEL, key: CHAT_KEY, tool: { name: 'connector_run',
      args: { app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: mail } }, reply: 'Sent once.', toolFinish: 'stop' });
    const srv = await start(t, [chat], { ...app.env, BOT_DOT_MCP_KEEPALIVE_MS: '25' });
    await app.connect(srv);
    const saved = await save(srv, chat, CHAT_KEY, 'chat-completions');
    assert.equal(saved.status, 201, JSON.stringify(saved.data));
    const [{ id }] = saved.data.connections;
    const bot = await makeBot(srv, { name: 'Mailer', model: `codex:${id}:${MODEL}`, connectors: ['gmail'] });
    chat.mode('use-tool');
    const sent = await send(srv, bot, 'Send Friday’s update.');
    const card = await waitFor(async () => (await srv.api('/asks')).data.find((item) => item.runId === sent.id), {
      what: 'the approval card for the connected write', timeout: 25_000,
    });
    assert.equal(card.kind, 'connector-action');
    assert.ok(card.rows.some(({ value }) => value === mail.body));
    assert.deepEqual(app.executed.filter(({ action }) => action === 'GMAIL_SEND_EMAIL'), []);
    assert.equal((await srv.api(`/runs/${sent.id}`)).data.waitingFor, 'ok');
    assert.equal((await srv.api(`/asks/${card.id}`, { method: 'POST', body: { yes: true } })).status, 200);
    assert.equal((await srv.finished(sent.id)).result, 'Sent once.');
    assert.deepEqual(app.executed.filter(({ action }) => action === 'GMAIL_SEND_EMAIL'), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
    assert.ok(chat.calls.slice(2).some(({ body }) => body.messages.at(-1)?.role === 'tool'));
  });
