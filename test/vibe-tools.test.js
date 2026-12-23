const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { fakeConnectedApp, fakeDocker, makeBot, startServer, waitFor } = require('./helpers');
const { mistralProvider, first, modelId } = require('./fixtures/mistral-api-key');

const NATIVE = process.env.BOT_DOT_NATIVE_VIBE_APP_SERVER;
const FAKE = path.join(__dirname, 'fixtures', 'fake-vibe-app-server.js');
const BROKER = process.env.BOT_DOT_TEST_VIBE_BROKER === '1';
const LONG = process.env.BOT_DOT_NATIVE_VIBE_LONG === '1';
const mail = { recipient_email: 'owner@example.test', subject: 'Friday update', body: 'The calendar is clear.' };
const sendMail = { name: 'connector_run', input: { app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: mail } };
const writes = app => app.executed.filter(({ action }) => action === 'GMAIL_SEND_EMAIL');

function reply(res, model, previousCalls, { tool, text }) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const chunk = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'tool-fixture', model, object: 'chat.completion.chunk', created: 1,
    choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
  chunk({ role: 'assistant' });
  if (tool) chunk({ tool_calls: [{ index: 0, id: `fixture-call-${previousCalls}`, type: 'function',
    function: { name: tool.name, arguments: JSON.stringify(tool.input) } }] });
  else chunk({ content: text });
  chunk({}, tool ? 'tool_calls' : 'stop');
  res.end(`data: ${JSON.stringify({ id: 'tool-fixture', model, object: 'chat.completion.chunk', created: 1,
    choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } })}\n\ndata: [DONE]\n\n`);
}

async function setup(t, bin, script, { env = {}, appOptions = {}, botOptions = {} } = {}) {
  const app = await fakeConnectedApp({ connected: ['gmail'], ...appOptions });
  t.after(() => app.close());
  const upstream = await mistralProvider({ onChat(res, body) {
    if (body.messages[0]?.content === 'Reply with OK.') return false;
    const step = script(body);
    if (!step.hold) reply(res, body.model, body.messages.filter(message => message.role === 'tool').length, step);
    return true;
  } });
  t.after(() => upstream.close());
  const runtime = {
    ...app.env, BOT_DOT_VIBE_ENABLED: '1', VIBE_APP_SERVER_BIN: bin, BOT_DOT_TEST_MISTRAL_URL: upstream.url, ...env,
  };
  const srv = await startServer({ broker: BROKER, env: runtime });
  t.after(() => srv.stop());
  await app.connect(srv);
  assert.equal((await srv.api('/setup/mistral-api-key', { method: 'PUT', body: { key: first } })).status, 200);
  const bot = await makeBot(srv, { name: 'Vibe mailer', model: modelId, connectors: ['gmail'], ...botOptions });
  return { srv, app, bot, upstream, runtime };
}

async function send(srv, bot, prompt, attachments = []) {
  const response = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt, attachments } });
  assert.equal(response.status, 201, JSON.stringify(response.data));
  return response.data;
}

const cardFor = (srv, id) => waitFor(async () => (await srv.api('/asks')).data.find(card => card.runId === id && card.kind === 'connector-action'),
  { what: 'the Vibe connected app approval', timeout: 15_000 });
const answer = (srv, card, yes) => srv.api(`/asks/${card.id}`, { method: 'POST', body: { yes } });
const mailScript = body => body.messages.some(message => message.role === 'tool') ? { text: 'I handled the tool result.' } : { tool: sendMail };
const toolResults = upstream => upstream.requests.flatMap(req => (req.body?.messages || []).filter(msg => msg.role === 'tool').map(msg => msg.content));

for (const [label, bin] of [['fixture', FAKE], ['pinned Vibe', NATIVE]]) {
  test(`${label} requests approval for the exact email and sends it once`, { skip: !bin, timeout: 120_000 }, async (t) => {
    const { srv, app, bot, upstream } = await setup(t, bin, mailScript);
    const run = await send(srv, bot, 'Send Friday’s calendar update.');
    const card = await cardFor(srv, run.id).catch(async (error) => {
      const current = (await srv.api(`/runs/${run.id}`)).data;
      const advertised = upstream.requests.flatMap(request => request.body?.tools?.map(tool => tool.function?.name) || []);
      throw Error(`${error.message}: ${JSON.stringify({ status: current.status, error: current.error, result: current.result, advertised })}`);
    });
    assert.ok(card.rows.some(row => row.value === mail.recipient_email));
    assert.ok(card.rows.some(row => row.value === mail.subject));
    assert.ok(card.rows.some(row => row.value === mail.body));
    assert.deepEqual(writes(app), []);
    assert.equal((await srv.api(`/runs/${run.id}`)).data.waitingFor, 'ok');
    const req = upstream.requests.find(req => req.body?.tools?.length);
    assert.ok(req.body.tools.some(tool => tool.function.name === 'connector_run'));
    assert.ok(req.body.tools.every(tool => !['bash', 'run_typescript', 'cron'].includes(tool.function.name)));
    assert.ok(!JSON.stringify(req.body).includes(first), 'only the upstream authorization header carries the model key');
    assert.ok(!JSON.stringify(req.body).includes('fixture-key'), 'the model never sees the connected app key');
    if (bin === NATIVE && LONG) await delay(63_000);
    assert.equal((await answer(srv, card, true)).status, 200);
    const done = await srv.finished(run.id);
    assert.equal(done.status, 'success', JSON.stringify(done));
    assert.equal(done.result, 'I handled the tool result.');
    assert.equal(toolResults(upstream).length, 1);
    assert.deepEqual(writes(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
  });
}

test('Vibe can read the uploaded file and reports a separate error for an out-of-scope file', { timeout: 45_000 }, async (t) => {
  let attachment;
  const { srv, app, bot, upstream } = await setup(t, NATIVE || FAKE, body => {
    const count = body.messages.filter(message => message.role === 'tool').length;
    if (count === 0) return { tool: { name: 'mcp__workspace__read_file', input: { path: attachment.file } } };
    if (count === 1) return { tool: { name: 'mcp__workspace__read_file', input: { path: 'a-private-workspace-file.txt' } } };
    return { text: 'I can read the attachment.' };
  }, { botOptions: { permissionMode: 'plan', computer: 'none', allowedTools: [] } });
  const put = await srv.api(`/uploads?to=bot:${bot.id}`, { method: 'POST', raw: Buffer.from('calendar-data-fixture'),
    headers: { 'X-File-Name': 'agenda.txt' } });
  assert.equal(put.status, 201);
  attachment = put.data;
  const run = await send(srv, bot, 'Read the attachment.', [attachment]);
  const done = await srv.finished(run.id);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.equal(done.result, 'I can read the attachment.');
  assert.match(toolResults(upstream).join('\n'), /calendar-data-fixture/);
  assert.match(toolResults(upstream).at(-1), /outside the scope of this turn/);
  const names = upstream.requests.find(req => req.body?.tools?.length).body.tools.map(tool => tool.function.name);
  assert.ok(names.includes('mcp__workspace__read_file'));
  for (const name of ['read_file', 'write_file', 'mcp__workspace__write_file', 'run_command', 'run_shell', 'api_request', 'connector_run']) {
    assert.ok(!names.includes(name), `${name} is unavailable in plan mode`);
  }
  assert.deepEqual(writes(app), []);
});

test('Vibe handles Decline as a tool result and Stop drops the waiting card', { timeout: 60_000 }, async (t) => {
  const { srv, app, bot, upstream } = await setup(t, NATIVE || FAKE, mailScript);
  const declined = await send(srv, bot, 'Send if approved, otherwise report back.');
  const firstCard = await cardFor(srv, declined.id);
  assert.equal((await answer(srv, firstCard, false)).status, 200);
  assert.equal((await srv.finished(declined.id)).result, 'I handled the tool result.');
  assert.match(toolResults(upstream).at(-1), /declined|said no/i);
  assert.equal((await srv.api('/asks')).data.some(card => card.id === firstCard.id), false);

  const stopped = await send(srv, bot, 'Send this if I approve.');
  const secondCard = await cardFor(srv, stopped.id);
  assert.equal((await srv.api(`/runs/${stopped.id}/stop`, { method: 'POST' })).status, 200);
  const done = await srv.finished(stopped.id);
  assert.equal(done.status, 'stopped');
  assert.equal(done.endedBy, 'owner');
  assert.equal((await srv.api('/asks')).data.some(card => card.id === secondCard.id), false);
  assert.equal((await answer(srv, secondCard, true)).status, 404);
  assert.deepEqual(writes(app), []);
});

test('a late approval after the Vibe wait expires carries the granted arguments into a new run', { timeout: 60_000 }, async (t) => {
  const { srv, app, bot, upstream } = await setup(t, NATIVE || FAKE, mailScript, { env: { BOT_DOT_CONNECTOR_WAIT_MS: '100' } });
  const original = await send(srv, bot, 'Send the update after approval.');
  const card = await cardFor(srv, original.id);
  assert.equal((await srv.finished(original.id)).status, 'success');
  assert.match(toolResults(upstream).at(-1), /has not answered|hasn't answered/i);
  assert.deepEqual(writes(app), []);
  const late = await answer(srv, card, true);
  assert.equal(late.status, 200, JSON.stringify(late.data));
  const carried = await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.find(run => run.continues === original.id), {
    what: 'the new Vibe run after late approval',
  });
  assert.notEqual(carried.id, original.id);
  assert.equal((await srv.finished(carried.id)).result, 'I handled the tool result.');
  assert.deepEqual(writes(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
});

test('a Vibe approval survives restart and resumes only when the owner answers', { timeout: 60_000 }, async (t) => {
  const { srv, app, bot, runtime } = await setup(t, NATIVE || FAKE, mailScript);
  const original = await send(srv, bot, 'Wait for my approval before sending.');
  const card = await cardFor(srv, original.id);
  await srv.stop();
  const restarted = await startServer({ dir: srv.dir, broker: BROKER, env: { ...runtime, BOT_DOT_RESTART_CARRY_ON: 'on' } });
  t.after(() => restarted.stop());
  assert.deepEqual((await restarted.api(`/runs?botId=${bot.id}`)).data.map(({ id, status }) => [id, status]), [[original.id, 'interrupted']]);
  assert.deepEqual(writes(app), []);
  assert.equal((await answer(restarted, card, true)).status, 200);
  const carried = await waitFor(async () => (await restarted.api(`/runs?botId=${bot.id}`)).data.find(run => run.continues === original.id), {
    what: 'the Vibe run carried on after restart',
  });
  assert.equal((await restarted.finished(carried.id)).result, 'I handled the tool result.');
  assert.deepEqual(writes(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
});

test('a late Vibe approval cannot send through a different connected Gmail account', { timeout: 60_000 }, async (t) => {
  const account = 'ca_vibe_first';
  const another = 'ca_vibe_second';
  let continued = false;
  const { srv, app, bot, upstream } = await setup(t, NATIVE || FAKE, body => {
    const calls = body.messages.filter(message => message.role === 'tool').length;
    if (calls >= (continued ? 2 : 1)) return { text: 'I handled the tool result.' };
    return { tool: { ...sendMail, input: { ...sendMail.input, account: continued && !calls ? another : account } } };
  }, {
    env: { BOT_DOT_CONNECTOR_WAIT_MS: '100' },
    appOptions: { authed: ['GMAIL_SEND_EMAIL'], accounts: [account, another].map(id => ({
      id, toolkit: { slug: 'gmail' }, status: 'ACTIVE', label: id,
    })) },
  });
  const original = await send(srv, bot, 'Send from the first account only after approval.');
  const card = await cardFor(srv, original.id);
  assert.ok(card.title.includes(account));
  assert.equal((await srv.finished(original.id)).status, 'success');
  continued = true;
  assert.equal((await answer(srv, card, true)).status, 200);
  const carried = await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.find(run => run.continues === original.id), {
    what: 'the Vibe run with the account-specific grant',
  });
  assert.equal((await srv.finished(carried.id)).result, 'I handled the tool result.');
  assert.ok(toolResults(upstream).some(result => /has not answered/i.test(result)));
  assert.deepEqual(writes(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail, account }]);
});

test('a restarted Vibe run does not dispatch an action with an unknown outcome a second time', { timeout: 60_000 }, async (t) => {
  const { srv, app, bot, runtime, upstream } = await setup(t, NATIVE || FAKE, body => {
    if (!body.messages.some(message => message.role === 'tool')) return { tool: sendMail };
    return body.messages.some(message => message.role === 'user' && String(message.content).includes('was cut off because botdot was restarted'))
      ? { text: 'The send may have happened already.' } : { hold: true };
  }, { appOptions: { breaks: { GMAIL_SEND_EMAIL: 'drop' } } });
  const original = await send(srv, bot, 'Send this update and tell me what happened.');
  const card = await cardFor(srv, original.id);
  assert.equal((await answer(srv, card, true)).status, 200);
  await waitFor(() => writes(app).length === 1, { what: 'the approved write to reach the connected app' });
  await srv.stop();
  const restarted = await startServer({ dir: srv.dir, broker: BROKER, env: { ...runtime, BOT_DOT_RESTART_CARRY_ON: 'on' } });
  t.after(() => restarted.stop());
  const carried = await waitFor(async () => (await restarted.api(`/runs?botId=${bot.id}`)).data.find(run => run.continues === original.id), {
    what: 'the Vibe run that resumes the uncertain write',
  });
  assert.equal((await restarted.finished(carried.id)).result, 'The send may have happened already.');
  assert.match(toolResults(upstream).at(-1), /outcome is unknown/);
  assert.equal((await restarted.api('/asks')).data.length, 0);
  assert.deepEqual(writes(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
});

test('Stop cancels the request to a connected app after dispatch', { timeout: 45_000 }, async (t) => {
  let disconnected = false;
  const { srv, app, bot, upstream } = await setup(t, NATIVE || FAKE, mailScript, {
    appOptions: { onExecute(action, res) {
      if (action !== 'GMAIL_SEND_EMAIL') return false;
      res.once('close', () => { disconnected = true; });
      return true;
    } },
  });
  const run = await send(srv, bot, 'Send if approved, then tell me what happened.');
  assert.equal((await answer(srv, await cardFor(srv, run.id), true)).status, 200);
  await waitFor(() => writes(app).length === 1, { what: 'the approved write to reach the connected app' });
  assert.equal((await srv.api(`/runs/${run.id}/stop`, { method: 'POST' })).status, 200);
  assert.equal((await srv.finished(run.id)).status, 'stopped');
  await waitFor(() => disconnected, { what: 'Stop to close the external request', timeout: 5_000 });
  assert.deepEqual(toolResults(upstream), []);
  assert.deepEqual(writes(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
});

test('an app outside the bot grant returns a tool error without a card or a dispatch', { timeout: 45_000 }, async (t) => {
  const { srv, app, bot, upstream } = await setup(t, NATIVE || FAKE, body => body.messages.some(message => message.role === 'tool')
    ? { text: 'I could not access the app.' }
    : { tool: { name: 'connector_run', input: { app: 'googlecalendar', action: 'GOOGLECALENDAR_EVENTS_LIST', arguments: {} } } });
  const run = await send(srv, bot, 'Read my calendar.');
  const done = await srv.finished(run.id);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.equal(done.result, 'I could not access the app.');
  assert.match(toolResults(upstream).at(-1), /don't have the googlecalendar connector|googlecalendar.*not one of.*gmail/i);
  const tool = upstream.requests.find(req => req.body?.tools?.length).body.tools.find(tool => tool.function.name === 'connector_run');
  assert.deepEqual(tool.function.parameters.properties.app.enum, ['gmail']);
  assert.deepEqual((await srv.api('/asks')).data, []);
  assert.ok(app.executed.every(({ action }) => action === 'GMAIL_GET_PROFILE'));
});

test('a Vibe workspace image reaches the model as image content', { timeout: 45_000 }, async (t) => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=';
  let attachment;
  const { srv, bot, upstream } = await setup(t, NATIVE || FAKE, body => body.messages.some(message => message.role === 'tool')
    ? { text: 'I can see the image.' }
    : { tool: { name: 'mcp__workspace__read_file', input: { path: attachment.file } } },
  { botOptions: { permissionMode: 'plan', computer: 'none', allowedTools: [] } });
  const put = await srv.api(`/uploads?to=bot:${bot.id}`, { method: 'POST', raw: Buffer.from(png, 'base64'),
    headers: { 'X-File-Name': 'pixel.png' } });
  assert.equal(put.status, 201);
  attachment = put.data;
  const run = await send(srv, bot, 'Look at the image I attached.', [attachment]);
  assert.equal((await srv.finished(run.id)).result, 'I can see the image.');
  assert.deepEqual(toolResults(upstream).at(-1), [{ type: 'image_url', image_url: { url: `data:image/png;base64,${png}` } }]);
});

test('Vibe sees only the bot’s granted skills and Vault entries and can discover its computer tools', { timeout: 60_000 }, async (t) => {
  const docker = fakeDocker();
  docker.answer('inspect.json', '"running"|"bot-dot/desktop:latest"|"sha256:example"');
  docker.answer('labels.txt', '2|2');
  docker.answer('exec.txt', 'The computer ran the check.');
  const steps = [
    { name: 'read_skill', input: { name: 'botdot:checklist' } },
    { name: 'read_skill', input: { name: 'botdot:private-check' } },
    { name: 'list_logins', input: {} },
    { name: 'api_request', input: { login: 'Private fixture login', url: 'https://example.test/api' } },
  ];
  if (!BROKER) steps.push({ name: 'run_shell', input: { command: 'printf computer-check' } });
  const { srv, bot, upstream } = await setup(t, NATIVE || FAKE, body => {
    const tool = steps[body.messages.filter(message => message.role === 'tool').length];
    return tool ? { tool } : { text: 'I checked the granted tools.' };
  }, { env: { PATH: `${docker.bin}${path.delimiter}${process.env.PATH}` }, botOptions: { computer: 'linux' } });
  t.after(() => docker.remove()); // after setup's own: botdot calls docker for as long as it runs
  for (const [name, bots] of [['checklist', [bot.id]], ['private-check', []]]) {
    assert.equal((await srv.api('/skills', { method: 'POST', body: { name, description: 'Check the notes.',
      instructions: 'Verify the notes.', bots } })).status, 201);
  }
  const password = 'fixture-vault-pass';
  for (const [name, allowedBots] of [['Shared fixture login', [bot.id]], ['Private fixture login', []]]) {
    assert.equal((await srv.api('/vault', { method: 'POST', body: { name, site: 'example.test', username: 'test-user',
      password, allowedBots } })).status, 201);
  }
  const run = await send(srv, bot, 'Check my skill, the Vault entries I can use, and my computer tools.');
  // The run's parts are waited for one by one: four tools, then the computer, which takes some sixteen docker calls one after
  // another as it starts. On a busy machine they took longer together than one wait allows. A run that ended is waited for no
  // more: what went wrong is said below.
  const part = (what, isThere) => waitFor(async () => isThere() || !['queued', 'running'].includes((await srv.api(`/runs/${run.id}?events=0`)).data.status), { what });
  const called = matches => () => docker.calls().some(({ args }) => matches(args));
  await part('the first four tools to have answered', () => upstream.requests.some(({ body }) => body?.messages?.filter(message => message.role === 'tool').length === 4));
  if (!BROKER) {
    await part('Docker to be asked', called(args => args[0] === 'info'));
    await part("the computer's settings to be looked at", called(args => args[0] === 'update'));
    await part('the first command to reach the computer', called(args => args[0] === 'exec'));
    await part("the bot's command to reach the computer", called(args => args[0] === 'exec' && args.includes('box')));
  }
  const done = await srv.finished(run.id);
  assert.equal(done.result, 'I checked the granted tools.', JSON.stringify(done));
  const names = upstream.requests.find(req => req.body?.tools?.length).body.tools.map(tool => tool.function.name);
  for (const name of ['read_skill', 'list_logins', 'run_shell', 'mcp__computer__read_file', 'mcp__workspace__read_file']) assert.ok(names.includes(name), name);
  const results = [...new Set(toolResults(upstream))].join('\n');
  assert.match(results, /Verify the notes/);
  assert.match(results, /skill is unavailable/);
  assert.match(results, /Shared fixture login/);
  assert.match(results, /Private fixture login[\s\S]*"shared": false/);
  assert.match(results, /isn't allowed to use the.*Private fixture login/);
  assert.ok(!JSON.stringify(upstream.requests.map(request => request.body)).includes(password), 'the Vault secret stays out of model requests');
  if (!BROKER) assert.match(results, /The computer ran the check/);
});
