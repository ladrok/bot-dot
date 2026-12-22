const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { startServer, makeBot, waitFor, heldRun, self, streamOf, fakeConnectedApp, fakeMcpRemote, fakeDocker, zip, trackStandIn } = require('./helpers');
const { turnOn, call } = require('./call-helpers');

const CODEX = path.join(__dirname, 'fixtures', 'fake-codex.js');
const BROKER = process.env.BOT_DOT_TEST_CODEX_BROKER === '1';
const run = async (srv, bot, prompt) => {
  const result = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt } });
  assert.ok(result.data.id, JSON.stringify(result.data));
  return result.data;
};

async function responses(t, answer) {
  const requests = [];
  const openai = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests.push({ auth: req.headers.authorization, ...body });
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    answer(res, body, requests.length);
  });
  trackStandIn(openai);
  openai.listen(0, '127.0.0.1');
  await once(openai, 'listening');
  t.after(() => {
    openai.closeAllConnections();
    return new Promise((resolve) => openai.close(resolve));
  });
  return { requests, url: `http://127.0.0.1:${openai.address().port}/v1/responses` };
}

const codexEnv = (bin, url) => ({
  CODEX_BIN: bin, CLAUDE_CODE_OAUTH_TOKEN: 'claude-test-token', BOT_DOT_TEST_OPENAI_URL: url, BOT_DOT_RUNS_MAX: '1',
});

async function withOpenAI(t, bin, url, env = {}, { key = 'openai-test-key', account = 'tester', broker = BROKER } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), require('./run').SCRATCH_PREFIX));
  const config = path.join(dir, 'config');
  fs.mkdirSync(config);
  fs.writeFileSync(path.join(config, 'codex-api-key'), key, { mode: 0o600 });
  const srv = await startServer({ dir, broker, account, env: { ...codexEnv(bin, url), ...env } });
  t.after(() => srv.stop());
  return srv;
}

test('a Chief replies through Codex in its own chat with Claude unavailable', async (t) => {
  const { requests, url } = await responses(t, (res) => res.end('data: {"fixture":{"text":"Friday is free."}}\n\n'));
  const srv = await withOpenAI(t, CODEX, url, { CLAUDE_BIN: '/nonexistent/claude', CLAUDE_CODE_OAUTH_TOKEN: '' });
  const setting = await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4', chiefEffort: 'high' } });
  assert.equal(setting.status, 200, JSON.stringify(setting.data));
  const id = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const sent = await srv.api(`/chief/chats/${id}/messages`, { method: 'POST', body: { text: 'Is Friday free?' } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const chat = await waitFor(async () => {
    const { data } = await srv.api(`/chief/chats/${id}`);
    return data.messages.length === 2 && !data.messages[1].pending && data;
  }, { what: 'the Codex Chief’s reply' });
  assert.equal(chat.messages[1].error, undefined);
  assert.equal(chat.messages[1].text, 'Friday is free.');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, 'gpt-5.4');
  const { botdot } = requests[0].servers;
  const rpc = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  const throughFront = await srv.api('/mcp/botdot', { method: 'POST', headers: botdot.http_headers, body: rpc });
  assert.equal(throughFront.status, 404);
  if (!BROKER) {
    const privateRoute = await fetch(botdot.url, { method: 'POST', headers: { ...botdot.http_headers, 'Content-Type': 'application/json' }, body: JSON.stringify(rpc) });
    assert.equal(privateRoute.status, 401, 'the completed Chief turn’s tool token is revoked');
  }
});

test('a Codex look has its own read-only botdot tools when Claude is unavailable', async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const { requests, url } = await responses(t, (res) => {
    const calls = [
      { server: 'botdot', tool: 'list_bots', expectError: false },
      { server: 'botdot', tool: 'run_failed_job_again', args: { bot: 'any' }, expectError: true },
      { server: 'connectors', tool: 'connector_run', args: { app: 'gmail', action: 'GMAIL_FETCH_EMAILS' }, expectError: false },
      { server: 'connectors', tool: 'connector_run', args: { app: 'gmail', action: 'GMAIL_SEND_EMAIL' }, expectError: true, expect: 'only reads' },
    ];
    res.end(`data: ${JSON.stringify({ fixture: { text: 'NOTHING', calls } })}\n\n`);
  });
  const srv = await withOpenAI(t, CODEX, url, { ...app.env, CLAUDE_BIN: '/nonexistent/claude', BOT_DOT_LOOK_ON_DEMAND: '1' });
  await app.connect(srv);
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4' } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  const result = await srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  assert.deepEqual(result.data, { looked: true, posted: false }, fixtureError(srv, { id: '_chief' }));
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].toolsListed.botdot.sort(), ['get_bot', 'get_run', 'list_bots', 'list_runs', 'recall']);
  assert.deepEqual(Object.keys(requests[0].toolsListed).sort(), ['botdot', 'connectors']);
  assert.ok(app.executed.some(({ action }) => action === 'GMAIL_FETCH_EMAILS'));
  assert.ok(!app.executed.some(({ action }) => action === 'GMAIL_SEND_EMAIL'));
  assert.deepEqual((await srv.api('/asks')).data, []);
  assert.deepEqual((await srv.api('/chief')).data.chats, []);
});

test('a Chief job uses the selected Codex model and reports in the Chief chat', async (t) => {
  const { requests, url } = await responses(t, (res) => res.end('data: {"fixture":{"text":"The weekly report is ready."}}\n\n'));
  const srv = await withOpenAI(t, CODEX, url);
  const settings = await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4' } });
  assert.equal(settings.status, 200);
  const job = await srv.api('/chief/jobs', {
    method: 'POST', body: { name: 'Weekly report', task: 'Summarize the week.', cron: '0 17 * * 5' },
  });
  assert.equal(job.status, 201, JSON.stringify(job.data));
  assert.equal((await srv.api(`/chief/jobs/${job.data.id}/run`, { method: 'POST' })).status, 202);
  const note = await waitFor(async () => {
    const { data } = await srv.api('/chief');
    const chat = data.chats[0];
    if (!chat) return null;
    const { data: detail } = await srv.api(`/chief/chats/${chat.id}`);
    return detail.messages.find((message) => message.job?.id === job.data.id);
  }, { what: 'the Chief job’s message' });
  assert.equal(note.text, 'The weekly report is ready.');
  assert.equal(requests[0]?.model, 'gpt-5.4');
  assert.match(requests[0].observed.prompt, /Summarize the week/);
  assert.deepEqual(requests[0].toolsListed.botdot.sort(), ['get_bot', 'get_run', 'list_bots', 'list_runs', 'recall']);
  assert.deepEqual(srv.runs(), []);
});

test('a due Chief job reports a missing Codex key once in its chat', async (t) => {
  const srv = await startServer({ env: { CODEX_BIN: CODEX, BOT_DOT_CHIEF_JOBS_EVERY_MS: '100' } });
  t.after(() => srv.stop());
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4' } });
  const job = await srv.api('/chief/jobs', {
    method: 'POST', body: { name: 'One report', task: 'Prepare a report.', at: new Date(Date.now() + 2000).toISOString() },
  });
  assert.equal(job.status, 201, JSON.stringify(job.data));
  const messages = await waitFor(async () => {
    const chat = (await srv.api('/chief')).data.chats[0];
    if (!chat) return null;
    const data = (await srv.api(`/chief/chats/${chat.id}`)).data;
    const reports = data.messages.filter((m) => m.job?.id === job.data.id);
    return reports.length && reports;
  }, { what: 'the Chief to report the unavailable Codex key', timeout: 5000 });
  assert.equal(messages.length, 1);
  assert.match(messages[0].text, /could not run.*OpenAI project key/);
  assert.deepEqual((await srv.api('/chief/jobs')).data.jobs, []);
  assert.deepEqual(srv.runs(), []);
});

test('scheduled and called AI jobs use the bot’s Codex model and keep their reporting rules', async (t) => {
  const { requests, url } = await responses(t, (res) => res.end('data: {"fixture":{"text":"The check is complete."}}\n\n'));
  const srv = await withOpenAI(t, CODEX, url);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  const bot = await makeBot(srv, { name: 'Report bot', model: 'codex:gpt-5.4-mini' });
  const jobs = `/bots/${bot.id}/jobs`;
  const scheduled = (await srv.api(jobs, { method: 'POST', body: { name: 'Scheduled check', kind: 'ai', cron: '* * * * *', prompt: 'Check the schedule.', notify: 'always' } })).data;
  const called = (await srv.api(jobs, { method: 'POST', body: { name: 'Called check', kind: 'ai', cron: '0 4 1 1 *', prompt: 'Check the device.', notify: 'report-only' } })).data;
  const key = await turnOn(srv, bot, called);
  await srv.tick();
  const finished = await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.find((r) => r.jobId === scheduled.id && r.status !== 'running'), { what: 'the scheduled Codex job' });
  assert.equal(finished.status, 'success', finished.error);
  assert.equal(finished.reporting, 'delivered');
  const response = await call(srv, bot, called, key, { body: 'DEVICE_BODY' });
  assert.equal(response.status, 202, JSON.stringify(response.data));
  const calledRun = await srv.finished(response.data.runId);
  assert.equal(calledRun.status, 'success', calledRun.error);
  assert.deepEqual(calledRun.outside, ['call']);
  assert.equal(calledRun.reporting, 'quiet');
  const inputs = requests.filter((r) => r.observed.prompt.includes('Check the'));
  assert.deepEqual(inputs.map((r) => r.model), ['gpt-5.4-mini', 'gpt-5.4-mini']);
  assert.match(inputs[1].observed.prompt, /Check the device\.[\s\S]*<call-body>\nDEVICE_BODY/);
});

test('a job failure waits through quiet hours and only the first failure reaches the chat', async (t) => {
  const { url } = await responses(t, (res) => res.end('data: {"type":"error"}\n\n'));
  const srv = await withOpenAI(t, CODEX, url);
  const hour = new Date().getUTCHours();
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: hour, end: (hour + 2) % 24, timeZone: 'UTC' } });
  const bot = await makeBot(srv, { name: 'Report bot', model: 'codex:gpt-5.4-mini' });
  const jobs = `/bots/${bot.id}/jobs`;
  const job = (await srv.api(jobs, { method: 'POST', body: { name: 'Failing check', kind: 'ai', cron: '* * * * *', prompt: 'Check the schedule.' } })).data;
  const finished = (n) => waitFor(async () => {
    const list = (await srv.api(`/runs?botId=${bot.id}`)).data.filter((r) => r.jobId === job.id && r.status === 'error');
    return list.length === n && list;
  }, { what: `failure ${n}` });
  await srv.tick();
  const [first] = await finished(1);
  assert.equal(first.reporting, 'held');
  await srv.tick();
  const [second] = await finished(2);
  assert.notEqual(first.id, second.id);
  assert.equal(second.reporting, 'quiet');
  await srv.api(`${jobs}/${job.id}`, { method: 'PUT', body: { enabled: false } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  await srv.tick();
  assert.equal((await srv.api(`/runs/${first.id}`)).data.reporting, 'delivered');
  assert.equal((await srv.api(`/runs/${first.id}`)).data.row.failures, 2);
  assert.equal((await srv.api(`/runs/${second.id}`)).data.reporting, 'quiet');
});

test('only jobs on the limited or lost Codex connection wait', async (t) => {
  const { projectKeyProvider, firstKey, secondKey } = require('./fixtures/openai-project-key');
  const upstream = await projectKeyProvider();
  t.after(() => upstream.close());
  const srv = await withOpenAI(t, CODEX, upstream.url, {}, { key: 'operator-preview' });
  const setup = '/setup/openai-project-key';
  const connect = (key) => srv.api(setup, { method: 'PUT', body: { key } });
  assert.equal((await connect(firstKey)).status, 200);
  const held = await makeBot(srv, { name: 'Project key bot', model: 'codex:project-key:gpt-5.4-mini' });
  const free = await makeBot(srv, { name: 'Other bot', model: 'codex:gpt-5.4' });
  const addJob = async (bot, name, extra = {}) => {
    const made = await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name, kind: 'ai', cron: '0 4 1 1 *', prompt: name, ...extra } });
    assert.equal(made.status, 201, JSON.stringify(made.data));
    return made.data;
  };
  const start = (bot, job) => srv.api(`/bots/${bot.id}/jobs/${job.id}/run`, { method: 'POST' });
  const first = await addJob(held, 'Find the limit');
  const waiting = await addJob(held, 'Wait for the connection');
  const independent = await addJob(free, 'Finish independently');
  const script = await addJob(held, 'Local script', { kind: 'script', script: 'printf "script still runs\\n"', aiWhen: 'never' });
  assert.equal((await srv.api(`/bots/${held.id}/jobs/${script.id}/approve`, { method: 'POST' })).status, 200);
  upstream.limited.add(firstKey);
  assert.equal((await srv.finished((await start(held, first)).data.run.id)).status, 'error');
  assert.equal((await srv.api(setup)).data.status, 'limited');
  assert.equal((await start(held, waiting)).data.queued, true);
  assert.equal((await start(held, script)).data.started, 'script');
  await waitFor(async () => (await srv.api(`/runs?botId=${held.id}`)).data.find((r) => r.jobId === script.id && r.status === 'success'), { what: 'the script job on the held bot' });
  assert.equal((await srv.finished((await start(free, independent)).data.run.id)).status, 'success');
  assert.equal((await srv.api(setup, { method: 'DELETE' })).status, 200);
  assert.equal((await start(held, waiting)).data.queued, true);
  assert.equal((await srv.finished((await start(free, independent)).data.run.id)).status, 'success');
  assert.equal(upstream.requests.filter((r) => r.body?.observed?.prompt === waiting.name).length, 0);
  assert.equal((await connect(secondKey)).status, 200);
  const recovered = await waitFor(async () => (await srv.api(`/runs?botId=${held.id}`)).data.find((r) => r.jobId === waiting.id && r.status === 'success'), { what: 'the Codex job waiting for its connection' });
  assert.equal(recovered.result, 'Reply from the local OpenAI test provider.');
  assert.deepEqual(upstream.requests.filter((r) => r.body?.observed?.prompt === waiting.name).map((r) => r.key), [secondKey]);
});

test('a Board tap gives its saved task to the selected Codex bot without making it the owner’s words', async (t) => {
  const { requests, url } = await responses(t, (res) => fixtureReply(res, { text: 'The Board task is done.' }));
  const srv = await withOpenAI(t, CODEX, url);
  const bot = await makeBot(srv, { name: 'Board bot', model: 'codex:gpt-5.4-mini' });
  const tile = await srv.api('/dashboard/tiles', { method: 'POST', body: { bot: bot.id, title: 'Board task', kind: 'button', do: { type: 'bot', message: 'Check the Board task.' } } });
  assert.equal(tile.status, 201, JSON.stringify(tile.data));
  const tapped = await srv.api(`/dashboard/tiles/${tile.data.id}/tap`, { method: 'POST' });
  assert.equal(tapped.status, 200, JSON.stringify(tapped.data));
  const done = await srv.finished(tapped.data.runId);
  assert.equal(done.othersWords, true);
  assert.equal(done.result, 'The Board task is done.');
  const request = requests.find((r) => r.observed.prompt === 'Check the Board task.');
  assert.equal(request.model, 'gpt-5.4-mini');
  assert.match(request.observed.instructions, /written for the owner by a bot or the Chief of Staff/);
});

test('a project Board card uses the Chief’s Codex connection and gets only its project inputs', async (t) => {
  const { requests, url } = await responses(t, (res, { observed }) => {
    if (!observed.prompt.includes('<ask>') || !observed.instructions.includes('```card')) return fixtureReply(res, { text: '{"title":"Project count","questions":[],"reads":"own"}' });
    fixtureReply(res, {
      text: '```card\n{"title":"Project count","value":"7","how":"Read the project folder."}\n```',
      calls: [{ server: 'botdot', tool: 'list_bots', expectError: true }],
    });
  });
  const srv = await withOpenAI(t, CODEX, url, { BOT_DOT_CARDS_EVERY_MS: '200' });
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4-mini' } });
  await srv.api('/company', { method: 'POST', body: { start: 'fernhill.app' } });
  const co = (await srv.api('/company')).data.company;
  fs.writeFileSync(path.join(srv.data, 'company.json'), JSON.stringify({ ...co, phase: 'running', startedAt: new Date().toISOString() }));
  const added = await srv.api('/company/cards', { method: 'POST', body: { ask: 'Read the count from the project folder' } });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const id = added.data.cards.at(-1).id;
  const card = await waitFor(async () => {
    const got = (await srv.api('/company')).data.company.cards.find((c) => c.id === id);
    return ['ready', 'failed'].includes(got?.state) && got;
  }, { what: 'the Codex Board card to finish' });
  assert.equal(card.state, 'ready', JSON.stringify(card));
  assert.equal(card.body.value, '7');
  const build = requests.find((r) => r.observed.instructions.includes('```card'));
  assert.equal(build.model, 'gpt-5.4-mini');
  assert.deepEqual(build.toolsListed, { botdot: ['list_project_files', 'read_project_file'] });
});

test('a bot’s watch reads without a model and wakes the selected Codex bot once', async (t) => {
  let ready = false;
  const site = http.createServer((req, res) => res.end(JSON.stringify({ state: ready ? 'ready' : 'waiting' })));
  site.listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => { site.closeAllConnections(); return new Promise((resolve) => site.close(resolve)); });
  const { requests, url } = await responses(t, (res, { observed }) => fixtureReply(res, observed.prompt === 'Watch the service.' ? {
    text: 'I’ll watch the service.', calls: [{ server: 'self', tool: 'watch', args: {
      name: 'Service ready', url: `http://127.0.0.1:${site.address().port}/status`, path: 'state', is: 'ready', then: 'Tell the owner the service is ready.', every: 1,
    }, expectError: false }],
  } : { text: 'The service is ready.' }));
  const srv = await withOpenAI(t, CODEX, url, { BOT_DOT_WATCH_LOCAL: '1', BOT_DOT_WATCH_TICK_MS: '100', BOT_DOT_WATCH_MINUTE_MS: '200', BOT_DOT_LOOK_ON_DEMAND: '1' });
  const bot = await makeBot(srv, { name: 'Watch bot', model: 'codex:gpt-5.4-mini' });
  assert.equal((await srv.finished((await run(srv, bot, 'Watch the service.')).id)).status, 'success', fixtureError(srv, bot));
  assert.equal((await srv.api(`/bots/${bot.id}/watches`)).data.length, 1);
  const chiefWatch = await srv.api('/chief/watches', { method: 'POST', body: {
    name: 'Service check', url: `http://127.0.0.1:${site.address().port}/status`, path: 'state', is: 'ready', then: 'Mention the service check.', every: 1,
  } });
  assert.equal(chiefWatch.status, 201, JSON.stringify(chiefWatch.data));
  assert.equal(requests.length, 1);
  ready = true;
  const landed = await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.find((r) => r.trigger === 'watch' && r.status === 'success'), { what: 'the watch to wake its Codex bot' });
  assert.equal(landed.watchName, 'Service ready');
  assert.equal(landed.result, 'The service is ready.');
  assert.deepEqual((await srv.api(`/bots/${bot.id}/watches`)).data, []);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].model, 'gpt-5.4-mini');
  assert.match(requests[1].observed.prompt, /data from outside[\s\S]*<then>\nTell the owner the service is ready\./);
  await waitFor(async () => (await srv.api('/chief/reminders')).data.some((r) => r.text.includes('Service check')), { what: 'the Chief’s watch to become a check' });
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4' } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  const looked = await srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  assert.equal(looked.data.posted, true, JSON.stringify(looked.data));
  const chat = (await srv.api(`/chief/chats/${looked.data.chatId}`)).data;
  assert.equal(chat.messages.at(-1).text, 'The service is ready.');
  assert.equal(requests.at(-1).model, 'gpt-5.4');
});

test('signing out of Claude leaves an in-flight Codex look on its original connection', async (t) => {
  const { requests, url } = await responses(t, (res) => res.end('data: {"fixture":{"text":"NOTHING","hold":true}}\n\n'));
  const srv = await withOpenAI(t, CODEX, url, { CLAUDE_CODE_OAUTH_TOKEN: '', BOT_DOT_LOOK_ON_DEMAND: '1' });
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4' } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  const look = srv.api('/chief/look', { method: 'POST' });
  await waitFor(() => requests.length, { what: 'the Codex look to start' });
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'sonnet' } });
  fs.writeFileSync(path.join(srv.out, 'signed-out'), '');
  const signedOut = await srv.api('/setup/claude', { method: 'DELETE' });
  fs.writeFileSync(path.join(srv.data, 'workspaces', '_chief', 'codex-finish'), '');
  assert.equal(signedOut.status, 200, JSON.stringify(signedOut.data));
  assert.equal(signedOut.data.stopped, 0);
  assert.deepEqual((await look).data, { looked: true, posted: false });
});

test('a Codex Chief delegates text and reports the late result to the chat that asked', async (t) => {
  let bot;
  const { requests, url } = await responses(t, (res, body) => {
    const prompt = body.observed.prompt;
    const fixture = prompt === 'Delegate the Friday check.' ? { text: 'I asked the Scheduler.', calls: [
      { server: 'botdot', tool: 'wait_for_run', args: { runId: 'other-chat' }, expectError: true },
      { server: 'botdot', tool: 'run_bot', args: { id: bot.id, prompt: 'Check Friday.', files: ['uploads/ignored'] }, expectError: true },
      { server: 'botdot', tool: 'run_bot', args: { id: bot.id, prompt: 'Check Friday.' }, expectError: false },
    ] } : prompt === 'Earlier request.' ? { text: 'The earlier work is done.', hold: 'codex-finish-earlier' }
      : prompt === 'Check Friday.' ? { text: 'Friday is open.', hold: true }
      : prompt.includes('<bot-reply>') ? { text: 'Scheduler found Friday open.\nThe check is complete.', hold: true }
        : { text: 'A separate reply.' };
    res.end(`data: ${JSON.stringify({ fixture })}\n\n`);
  });
  const srv = await withOpenAI(t, CODEX, url, { CLAUDE_BIN: '/nonexistent/claude' });
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4', chiefEffort: 'xhigh', defaultModel: 'codex:gpt-5.4-mini' } });
  bot = await makeBot(srv, { name: 'Scheduler' });
  const earlier = await run(srv, bot, 'Earlier request.');
  const workspace = path.join(srv.data, 'workspaces', bot.id);
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const other = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const say = (id, text) => srv.api(`/chief/chats/${id}/messages`, { method: 'POST', body: { text } });
  const inChat = (id, check) => waitFor(async () => {
    const { data } = await srv.api(`/chief/chats/${id}`);
    return check(data) && data;
  }, { what: `a reply in the Chief chat ${id}` });
  assert.equal((await say(chat, 'Delegate the Friday check.')).status, 201);
  const asked = await inChat(chat, (c) => c.messages.at(-1)?.text === 'I asked the Scheduler.');
  const [{ runId }] = asked.messages[1].actions;
  const pending = (await srv.api(`/runs/${runId}`)).data;
  assert.equal(pending.botId, bot.id);
  assert.equal(pending.startedBy, 'chief');
  assert.equal(pending.status, 'queued');
  assert.equal((await say(other, 'OTHER_CHAT_ORCHID')).status, 201);
  await inChat(other, (c) => c.messages.at(-1)?.text === 'A separate reply.');
  fs.writeFileSync(path.join(workspace, 'codex-finish-earlier'), '');
  assert.equal((await srv.finished(earlier.id)).result, 'The earlier work is done.');
  fs.writeFileSync(path.join(workspace, 'codex-finish'), '');
  assert.equal((await srv.finished(runId)).result, 'Friday is open.');
  assert.match(await streamOf(srv, `/chief/chats/${chat}/stream`, /reply_draft/), /Scheduler found Friday open/);
  assert.equal((await say(chat, 'Book it?')).data.queued[0].text, 'Book it?');
  fs.writeFileSync(path.join(srv.data, 'workspaces', '_chief', 'codex-finish'), '');
  const done = await inChat(chat, (c) => c.messages.length === 5 && !c.busy);
  assert.match(done.messages[2].text, /^Scheduler found Friday open\./);
  assert.equal(done.messages[2].startedBy, 'botdot');
  const report = requests.find(({ observed }) => observed.prompt.includes('<bot-reply>'));
  assert.deepEqual(report.toolsListed, { botdot: ['list_bots', 'models_in_use'] });
  assert.equal(report.observed.effort, 'xhigh');
  const followUp = requests.find(({ observed }) => observed.prompt.endsWith('Book it?'));
  assert.match(followUp.observed.prompt, /Scheduler found Friday open/);
  assert.doesNotMatch(followUp.observed.prompt, /OTHER_CHAT_ORCHID/);
  assert.notEqual(followUp.observed.codexHome, report.observed.codexHome);
  assert.notEqual(followUp.observed.token, report.observed.token);
  if (BROKER) {
    assert.equal(report.observed.uid, 60500);
    assert.notEqual(requests.find(({ model }) => model === 'gpt-5.4-mini').observed.uid, 60500);
  }
});

test('a Codex-only account dresses bots and honours a memory review model override', async (t) => {
  const { requests, url } = await responses(t, (res, body) => {
    const text = body.observed.prompt;
    const listed = text.split('\n').find((line) => line.startsWith('[{"id":'));
    const answer = text.includes('Pick an icon for each') && listed
      ? JSON.stringify(Object.fromEntries(JSON.parse(listed).map(({ id }) => [id, { icon: 'calendar' }])))
      : 'Nothing to change.';
    res.end(`data: ${JSON.stringify({ fixture: { text: answer } })}\n\n`);
  });
  const srv = await withOpenAI(t, CODEX, url, { CLAUDE_BIN: '/nonexistent/claude', CLAUDE_CODE_OAUTH_TOKEN: '', BOT_DOT_DRESS_WAITS: '50,100,200' });
  await srv.api('/settings', { method: 'PUT', body: { defaultModel: 'codex:gpt-5.4-mini', defaultEffort: 'low' } });
  const bot = await makeBot(srv, { name: 'Scheduler' });
  await waitFor(async () => (await srv.api(`/bots/${bot.id}`)).data.outfit?.icon === 'calendar', { what: 'the Codex dresser’s calendar icon' });
  assert.equal((await srv.api('/memory/settings', { method: 'PUT', body: { review: { model: 'codex:gpt-5.4' } } })).status, 200);
  const got = await srv.api(`/memory/review/${bot.id}`, { method: 'POST' });
  assert.equal((await srv.finished(got.data.run.id)).result, 'Nothing to change.');
  assert.deepEqual(requests[0].toolsListed, {});
  assert.equal(requests[0].observed.effort, 'low');
  assert.equal(requests[0].model, 'gpt-5.4-mini');
  assert.equal(requests[1].model, 'gpt-5.4');
  assert.equal(requests[1].observed.effort, 'medium');
  assert.deepEqual(requests[1].toolsListed.self.sort(), ['recall', 'remember', 'remove_note', 'set_pin', 'update_memory']);
  assert.equal((await srv.api('/memory/review/chief', { method: 'POST' })).status, 200);
  await waitFor(() => requests.length === 3, { what: 'the Chief’s memory review to ask the model' });
  assert.equal(requests[2].model, 'gpt-5.4');
  for (const { observed, toolsListed } of [requests[0], requests[2]]) {
    assert.deepEqual(toolsListed, {});
    assert.ok(observed.ephemeral);
    assert.equal(observed.sandbox, 'read-only');
    assert.ok(!observed.openaiKey && !observed.claudeToken && !observed.promptInArgs);
    if (BROKER) assert.equal(observed.uid, 60500);
  }
  assert.notEqual(requests[0].observed.codexHome, requests[2].observed.codexHome);
});

test('group routing, group notes, setup help and app errors use their chosen tool-free model', async (t) => {
  const { requests, url } = await responses(t, (res, body) => {
    const { instructions, prompt } = body.observed;
    const text = instructions?.startsWith('You route messages') ? '{"members":[2]}'
      : instructions?.startsWith('You keep the notes') ? '{"keep":[],"add":[{"kind":"decision","text":"Launch on Friday","line":1}]}'
        : prompt.startsWith('An action failed in botdot') ? 'The app refused the sign-in link. Try connecting again.'
          : '{"chips":["Friday is our launch day"]}';
    res.end(`data: ${JSON.stringify({ fixture: { text } })}\n\n`);
  });
  const app = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/connected_accounts/link') {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      return res.end('{"error":{"message":"Link details disagreed with the project settings"}}');
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(pathname === '/auth_configs' ? '{"items":[{"id":"fixture-auth"}]}'
      : pathname === '/toolkits/gmail' ? '{"name":"Gmail","slug":"gmail","auth_schemes":["OAUTH2"]}' : '{"items":[]}');
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => { app.closeAllConnections(); return new Promise((resolve) => app.close(resolve)); });
  const srv = await withOpenAI(t, CODEX, url, {
    BOT_DOT_GROUP_ROUTER: 'on', BOT_DOT_GROUP_ROUTER_MODEL: 'codex:gpt-5.4', BOT_DOT_GROUP_NOTES: 'on',
    COMPOSIO_API_URL: `http://127.0.0.1:${app.address().port}`,
  });
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'sonnet', defaultModel: 'codex:gpt-5.4-mini', defaultEffort: 'high' } });
  const first = await makeBot(srv, { name: 'Writer', model: 'sonnet' });
  const second = await makeBot(srv, { name: 'Editor', model: 'sonnet' });
  const group = (await srv.api('/group-chats', { method: 'POST', body: { name: 'Launch', members: [first.id, second.id] } })).data;
  srv.reply('Friday is on the launch calendar.');
  const message = 'Check when the launch is planned.';
  assert.equal((await srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body: { text: message } })).status, 201);
  const notes = await waitFor(async () => {
    const { data } = await srv.api(`/group-chats/${group.id}/notes`);
    return data.items.length && data.items;
  }, { what: 'the Codex group notes' });
  assert.deepEqual(notes.map(({ text }) => text), ['Launch on Friday']);
  assert.deepEqual(srv.runs().map(({ who }) => who), ['Editor']);
  const project = (await srv.api('/company', { method: 'POST', body: { start: 'Plan a product launch' } })).data;
  assert.ok(project.id, JSON.stringify(project));
  const help = await srv.api(`/company/suggest?project=${project.id}`, { method: 'POST', body: { key: 'goal' } });
  assert.deepEqual(help.data.suggestions?.goal, ['Friday is our launch day'], JSON.stringify(help.data));
  assert.equal((await srv.api('/connectors/key', { method: 'PUT', body: { key: 'fixture-key' } })).status, 200);
  const failure = await srv.api('/connectors/connect', { method: 'POST', body: { app: 'gmail' } });
  assert.equal(failure.status, 502, JSON.stringify(failure.data));
  assert.equal(failure.data.error, 'The app refused the sign-in link. Try connecting again.');
  assert.deepEqual(requests.map(({ model }) => model), ['gpt-5.4', 'gpt-5.4-mini', 'gpt-5.4-mini', 'gpt-5.4-mini']);
  for (const { observed, toolsListed } of requests) {
    assert.deepEqual(toolsListed, {});
    assert.equal(observed.effort, 'high');
    assert.ok(!observed.openaiKey && !observed.claudeToken);
  }
});

test('a mixed group brings an outside Codex answer back to the member that asked', async (t) => {
  const { requests, url } = await responses(t, (res, body) => {
    if (body.model === 'gpt-5.4') return fixtureReply(res, { text: 'I checked with Jade.', relay: true, calls: [
      { server: 'self', tool: 'ask_bot', args: { to: 'Jade', question: 'What time is the launch?' }, expect: 'Friday at noon.' },
    ] });
    if (body.observed.prompt.endsWith('Who is on call?')) return fixtureReply(res, { text: 'Jade is on call.' });
    fixtureReply(res, { text: 'Friday at noon.', calls: [
      { server: 'self', tool: 'message_bot', args: { to: 'Amber', message: 'A duplicate answer.', priority: true }, expectError: true, expect: 'waiting for it in the group' },
    ] });
  });
  const srv = await withOpenAI(t, CODEX, url);
  const amber = await makeBot(srv, { name: 'Amber', model: 'codex:gpt-5.4' });
  const jade = await makeBot(srv, { name: 'Jade', model: 'codex:gpt-5.4-mini' });
  const pearl = await makeBot(srv, { name: 'Pearl', model: 'sonnet' });
  const makeGroup = async (name) => (await srv.api('/group-chats', { method: 'POST', body: { name, members: [amber.id, pearl.id] } })).data;
  const launch = await makeGroup('Launch');
  const other = await makeGroup('Other work');
  const sent = await srv.api(`/group-chats/${launch.id}/messages`, { method: 'POST', body: { text: '@Amber confirm the launch.' } });
  assert.equal(sent.status, 201);
  const turn = await waitFor(async () => (await srv.api(`/runs?group=${launch.id}`)).data.find((r) => r.status !== 'running'), { what: 'the group reply' });
  assert.equal(turn.status, 'success', fixtureError(srv, amber));
  const { data: result } = await srv.api(`/runs/${turn.id}`);
  assert.match(result.result, /Friday at noon\./);
  assert.deepEqual(result.asked.map(({ id, reply }) => [id, reply]), [[jade.id, 'Friday at noon.']]);
  const { data: [answer] } = await srv.api(`/runs?botId=${jade.id}`);
  assert.equal(answer.id, result.asked[0].runId);
  assert.deepEqual(answer.fromBot.group, { id: launch.id, name: launch.name, runId: turn.id });
  for (const scope of [`group=${other.id}`, `botId=${amber.id}`, `botId=${pearl.id}`]) assert.deepEqual((await srv.api(`/runs?${scope}`)).data, []);
  assert.deepEqual(requests.map(({ model }) => model), ['gpt-5.4', 'gpt-5.4-mini']);

  srv.hold();
  assert.equal((await srv.api(`/group-chats/${other.id}/messages`, { method: 'POST', body: { text: '@Pearl check the rota.' } })).status, 201);
  const { self: { env } } = await srv.nextRun(({ who }) => who === 'Pearl', 'the Claude member’s turn');
  const asked = await self(srv, env.RUN_TOKEN, 'ask-bot', { to: jade.id, question: 'Who is on call?' });
  assert.equal(asked.status, 200, JSON.stringify(asked.data));
  const response = await self(srv, env.RUN_TOKEN, 'ask-bot-answer', { runId: asked.data.runId });
  assert.deepEqual(response.data, { ok: true, done: true, status: 'success', reply: 'Jade is on call.', problem: '' });
  srv.reply(response.data.reply);
  srv.unhold();
  const second = await waitFor(async () => (await srv.api(`/runs?group=${other.id}`)).data.find((r) => r.status === 'success'), { what: 'the Claude reply in the other group' });
  assert.deepEqual(second.asked.map(({ runId, reply }) => [runId, reply]), [[asked.data.runId, 'Jade is on call.']]);
  assert.equal((await srv.api(`/runs/${asked.data.runId}`)).data.fromBot.group.runId, second.id);
  assert.equal((await srv.api(`/runs?group=${launch.id}`)).data.length, 1);
  assert.deepEqual((await srv.api(`/runs?botId=${pearl.id}`)).data, []);
});

test('a mixed group routes once, hides a Codex pass and keeps a cross-engine hand-on in the group', async (t) => {
  const { requests, url } = await responses(t, (res, body) => {
    const text = body.observed.instructions?.startsWith('You route messages') ? '{"members":[1,2]}'
      : body.observed.instructions?.startsWith('You keep the notes') ? '{"keep":[],"add":[{"kind":"decision","text":"Launch on Friday","line":1}]}'
        : body.model === 'gpt-5.4' ? '@Pearl check the launch date.' : 'PASS';
    fixtureReply(res, { text });
  });
  const srv = await withOpenAI(t, CODEX, url, { BOT_DOT_GROUP_ROUTER: 'on', BOT_DOT_GROUP_NOTES: 'on' });
  await srv.api('/settings', { method: 'PUT', body: { defaultModel: 'codex:gpt-5.4-nano' } });
  const amber = await makeBot(srv, { name: 'Amber', model: 'codex:gpt-5.4' });
  const jade = await makeBot(srv, { name: 'Jade', model: 'codex:gpt-5.4-mini' });
  const pearl = await makeBot(srv, { name: 'Pearl', model: 'sonnet' });
  const group = (await srv.api('/group-chats', { method: 'POST', body: { name: 'Launch', members: [amber.id, jade.id, pearl.id] } })).data;
  srv.reply('The launch is on Friday.');
  const sent = await srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body: { text: 'Check the launch date.' } });
  assert.equal(sent.status, 201);
  const notes = await waitFor(async () => (await srv.api(`/group-chats/${group.id}/notes`)).data.items?.[0], { what: 'the mixed group’s note' });
  assert.equal(notes.text, 'Launch on Friday');
  const { data: chat } = await srv.api(`/group-chats/${group.id}/chat`);
  assert.deepEqual(chat.items.filter(({ type }) => type === 'message').map(({ to }) => to), [[amber.id, jade.id]]);
  const replies = chat.items.filter(({ type }) => type === 'reply').map(({ run }) => run);
  assert.deepEqual(replies.map(({ botId, result }) => [botId, result]), [[amber.id, '@Pearl check the launch date.'], [pearl.id, 'The launch is on Friday.']]);
  assert.equal(replies[1].handedBy.id, amber.id);
  assert.equal(replies[0].groupMessageId, replies[1].groupMessageId);
  assert.ok(requests.some(({ model }) => model === 'gpt-5.4-mini'), 'Jade took the turn and passed');
  assert.match(srv.runs().find(({ who }) => who === 'Pearl').system, /Amber/);
  for (const bot of [amber, jade, pearl]) assert.deepEqual((await srv.api(`/runs?botId=${bot.id}`)).data, []);
});

test('a group can use its explicit router when the account default is on hold', async (t) => {
  const { requests, url } = await responses(t, (res) => fixtureReply(res, { text: '{"members":[2]}' }));
  const srv = await withOpenAI(t, CODEX, url, { BOT_DOT_GROUP_ROUTER: 'on', BOT_DOT_GROUP_ROUTER_MODEL: 'codex:gpt-5.4-mini' });
  const settings = await srv.api('/settings', { method: 'PUT', body: { defaultModel: 'codex:project-key:gpt-5.4' } });
  assert.equal(settings.status, 200);
  const amber = await makeBot(srv, { name: 'Amber', model: 'codex:gpt-5.4' });
  const pearl = await makeBot(srv, { name: 'Pearl', model: 'sonnet' });
  const group = (await srv.api('/group-chats', { method: 'POST', body: { name: 'Launch', members: [amber.id, pearl.id] } })).data;
  srv.reply('The launch is on Friday.');
  assert.equal((await srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body: { text: 'Check the launch date.' } })).status, 201);
  const { model, observed } = await waitFor(() => requests[0], { what: 'the first request to Codex' });
  assert.equal(model, 'gpt-5.4-mini');
  assert.ok(observed.instructions.startsWith('You route messages'));
  const reply = await waitFor(async () => (await srv.api(`/runs?group=${group.id}`)).data.find((r) => r.status === 'success'), { what: 'the routed reply' });
  assert.equal(reply.botId, pearl.id);
});

test('a Codex requester gets one follow-up in its chat after a Claude teammate answers', async (t) => {
  const { requests, url } = await responses(t, (res, { observed }) => {
    if (observed.prompt.endsWith('Get the deadline.')) return fixtureReply(res, { text: 'I asked Pearl.', calls: [
      { server: 'self', tool: 'message_bot', args: { to: 'Pearl', message: 'When is the deadline?', priority: true }, expect: 'Sent' },
    ] });
    fixtureReply(res, { text: 'Pearl confirmed Tuesday.' });
  });
  const srv = await withOpenAI(t, CODEX, url);
  const amber = await makeBot(srv, { name: 'Amber', model: 'codex:gpt-5.4' });
  const pearl = await makeBot(srv, { name: 'Pearl', model: 'sonnet' });
  srv.reply('Tuesday at four.');
  const original = await run(srv, amber, 'Get the deadline.');
  const ownRuns = async (bot) => (await srv.api(`/runs?botId=${bot.id}`)).data;
  const followUp = await waitFor(async () => (await ownRuns(amber)).find((r) => r.trigger === 'replies' && r.status !== 'running'), { what: 'the requester’s follow-up' });
  assert.equal(followUp.result, 'Pearl confirmed Tuesday.', fixtureError(srv, amber));
  const { data: details } = await srv.api(`/runs/${followUp.id}`);
  assert.equal(details.chainId, original.id);
  assert.equal((await ownRuns(pearl)).length, 1);
  assert.equal((await ownRuns(amber)).filter(({ trigger }) => trigger === 'replies').length, 1);
  assert.equal(requests.length, 2);
  assert.match(requests[1].observed.prompt, /Tuesday at four\./);
});

test('one group Stop ends the Claude and Codex turns and the outside run a member asked for', async (t) => {
  const { requests, url } = await responses(t, (res, body) => fixtureReply(res, body.model === 'gpt-5.4' ? { calls: [
    { server: 'self', tool: 'ask_bot', args: { to: 'Jade', question: 'Find the forecast.' } },
  ] } : { calls: [{ server: 'self', tool: 'list_jobs' }], text: 'Finishing.', hold: true }));
  const srv = await withOpenAI(t, CODEX, url);
  const amber = await makeBot(srv, { name: 'Amber', model: 'codex:gpt-5.4' });
  const jade = await makeBot(srv, { name: 'Jade', model: 'codex:gpt-5.4-mini' });
  const pearl = await makeBot(srv, { name: 'Pearl', model: 'sonnet' });
  const group = (await srv.api('/group-chats', { method: 'POST', body: { name: 'Launch', members: [amber.id, pearl.id] } })).data;
  srv.hold();
  const sent = await srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body: { text: '@all Check the forecast.' } });
  assert.equal(sent.status, 201);
  await srv.nextRun(({ who }) => who === 'Pearl', 'the Claude member’s turn');
  await waitFor(() => requests.length === 2, { what: 'the two Codex turns to be running' });
  const groupRuns = (await srv.api(`/runs?group=${group.id}`)).data;
  const [outside] = (await srv.api(`/runs?botId=${jade.id}`)).data;
  // Codex asks its model before it says which turn it began, and a Stop before that ends its process instead of interrupting the
  // turn. Jade's tool call in her run's log says botdot knows her turn; Amber's was known when she asked Jade.
  await waitFor(async () => JSON.stringify((await srv.api(`/runs/${outside.id}`)).data.events).includes('mcp__self__list_jobs'), { what: "Jade's Codex turn to have begun" });
  const stopped = await srv.api(`/group-chats/${group.id}/stop`, { method: 'POST' });
  assert.deepEqual(stopped.data, { ok: true, stopped: 3, dropped: 0 });
  const results = await Promise.all([...groupRuns, outside].map(({ id }) => srv.finished(id)));
  assert.ok(results.every(({ status, endedBy }) => status === 'stopped' && endedBy === 'owner'));
  for (const bot of [amber, jade]) assert.ok(fs.existsSync(path.join(srv.data, 'workspaces', bot.id, 'codex-interrupt')));
  const asker = results.find(({ botId }) => botId === amber.id);
  assert.deepEqual(asker.asked.map(({ runId, status }) => [runId, status]), [[outside.id, 'stopped']]);
  assert.deepEqual((await srv.api(`/runs?botId=${amber.id}`)).data, []);
});

test('two Codex bots and a Claude bot answer in their own chats when one Codex process is lost', async (t) => {
  const { requests, url } = await responses(t, (res) => res.end('data: {}\n\n'));
  const srv = await withOpenAI(t, CODEX, url);
  const amber = await makeBot(srv, { name: 'Amber', model: 'codex:gpt-5.4', effort: 'high' });
  const jade = await makeBot(srv, { name: 'Jade', model: 'codex:gpt-5.4-mini' });
  const pearl = await makeBot(srv, { name: 'Pearl', model: 'sonnet' });
  const reportOf = (bot) => path.join(srv.data, 'workspaces', bot.id, 'codex-test.json');
  const codexOf = (bot) => waitFor(() => {
    try { return JSON.parse(fs.readFileSync(reportOf(bot), 'utf8')); } catch { return null; }
  }, { what: `Codex from ${bot.name}'s workspace` });
  srv.hold();
  srv.reply('A reply from Pearl.');
  const [a, j, p] = await Promise.all([
    run(srv, amber, 'Amber request.'), run(srv, jade, 'Jade request.'), run(srv, pearl, 'Pearl request.'),
  ]);
  const [ar, jr, pr] = await Promise.all([codexOf(amber), codexOf(jade), srv.nextRun((r) => r.stdin.includes('Pearl request.'))]);
  assert.notEqual(ar.pid, jr.pid);
  assert.equal(ar.cwd, fs.realpathSync(path.dirname(reportOf(amber))));
  assert.equal(jr.cwd, fs.realpathSync(path.dirname(reportOf(jade))));
  assert.equal(ar.model, 'gpt-5.4');
  assert.equal(ar.effort, 'high');
  assert.equal(jr.model, 'gpt-5.4-mini');
  assert.match(ar.instructions, /You are .* Amber, a bot in botdot/);
  assert.match(jr.instructions, /You are .* Jade, a bot in botdot/);
  assert.equal(ar.prompt, 'Amber request.');
  assert.equal(jr.prompt, 'Jade request.');
  for (const found of [ar, jr]) {
    assert.ok(!found.openaiKey);
    assert.match(found.token, /^[0-9a-f]{48}$/);
    assert.ok(!found.claudeToken);
    assert.ok(found.ephemeral);
    assert.ok(!found.promptInArgs);
    assert.ok(found.tools.includes('list_jobs'));
    assert.ok(found.tools.includes('attach_file'));
  }
  assert.notEqual(ar.token, jr.token);
  if (BROKER) {
    assert.notEqual(ar.uid, jr.uid);
    for (const found of [ar, jr]) {
      assert.ok(found.uid >= 61000 && found.uid <= 61999);
      assert.equal(fs.statSync(found.cwd).uid, found.uid);
    }
    assert.notEqual(fs.statSync(path.dirname(reportOf(pearl))).uid, ar.uid);
    assert.notEqual(fs.statSync(path.dirname(reportOf(pearl))).uid, jr.uid);
  }
  assert.deepEqual(requests.map(({ model }) => model).sort(), ['gpt-5.4', 'gpt-5.4-mini']);
  assert.ok(requests.every(({ auth, store }) => auth === 'Bearer openai-test-key' && store === false));
  const frontDoor = await srv.api('/codex/responses', { method: 'POST', headers: { Authorization: `Bearer ${ar.token}` }, body: { model: ar.model, stream: true } });
  assert.equal(frontDoor.status, 404);
  assert.ok(pr.args.includes('sonnet'));
  assert.ok(!pr.envText.includes('openai-test-key'));
  for (const id of [a.id, j.id, p.id]) assert.equal((await srv.api(`/runs/${id}`)).data.status, 'running');

  const stream = await fetch(`${srv.base}/api/runs/${j.id}/stream?simple`);
  const streamed = stream.text();
  process.kill(ar.pid, 'SIGKILL');
  const lost = await srv.finished(a.id);
  assert.equal(lost.botId, amber.id);
  assert.equal(lost.status, 'error');
  const ended = await fetch(`${ar.url}/responses`, {
    method: 'POST', headers: { Authorization: `Bearer ${ar.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: ar.model, stream: true }),
  });
  assert.equal(ended.status, 401);
  assert.equal((await srv.api(`/runs/${j.id}`)).data.status, 'running');
  assert.equal((await srv.api(`/runs/${p.id}`)).data.status, 'running');
  const next = await run(srv, jade, 'Read this after Jade finishes.');
  assert.equal(next.status, 'queued');
  fs.writeFileSync(path.join(jr.cwd, 'codex-finish'), '');
  srv.release(pr);
  const [jadeRun, pearlRun, events] = await Promise.all([srv.finished(j.id), srv.finished(p.id), streamed]);
  assert.equal(jadeRun.botId, jade.id);
  assert.equal(jadeRun.status, 'success');
  assert.equal(jadeRun.modelUsed, 'gpt-5.4-mini');
  assert.match(jadeRun.result, /^A reply from Codex for Jade request\./);
  assert.match(events, /"type":"reply_draft".*A reply from Codex for Jade request/);
  assert.equal(jadeRun.steps.count, 1);
  assert.equal(pearlRun.botId, pearl.id);
  assert.equal(pearlRun.status, 'success');
  assert.equal(pearlRun.result, 'A reply from Pearl.');
  assert.match((await srv.finished(next.id)).result, /A reply from Codex for Read this after Jade finishes/);
});

test('a Codex reply stays interrupted when restart carry-on is disabled', async (t) => {
  const { requests, url } = await responses(t, (res) => res.end('data: {}\n\n'));
  const srv = await withOpenAI(t, CODEX, url);
  const bot = await makeBot(srv, { name: 'Writer', model: 'codex:gpt-5.4' });
  const workspace = path.join(srv.data, 'workspaces', bot.id);
  const first = await run(srv, bot, 'Draft the report.');
  await waitFor(() => fs.existsSync(path.join(workspace, 'codex-test.json')), { what: 'the first Codex reply to start' });
  await srv.stop();

  const restarted = await startServer({
    dir: srv.dir, broker: BROKER, env: { ...codexEnv(CODEX, url), BOT_DOT_RESTART_CARRY_ON: 'off' },
  });
  t.after(() => restarted.stop());
  const runs = await restarted.api(`/runs?botId=${bot.id}`);
  assert.deepEqual(runs.data.map(({ id, status }) => [id, status]), [[first.id, 'interrupted']]);
  assert.equal(requests.length, 1);

  fs.writeFileSync(path.join(workspace, 'codex-finish'), '');
  const next = await run(restarted, bot, 'Try the report again.');
  assert.equal((await restarted.finished(next.id)).status, 'success');
  assert.equal(requests.length, 2);
  assert.deepEqual(restarted.runs(), []);
});

test('a cut-off Codex Chief reply carries on in its chat with its attachment and limited tools', async (t) => {
  let uploaded;
  const { requests, url } = await responses(t, (res, { observed }) => fixtureReply(res, observed.prompt.includes('was cut off because botdot was restarted')
    ? { text: 'I recovered the draft.', calls: [{ server: 'workspace', tool: 'read_file', args: { path: uploaded.file }, expect: 'Friday figures' }] }
    : { text: 'Still writing.', hold: true }));
  const srv = await withOpenAI(t, CODEX, url);
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4' } });
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const urlOf = `/chief/chats/${chat}`;
  uploaded = (await srv.api('/uploads?to=chief', { method: 'POST', raw: Buffer.from('Friday figures'), headers: { 'X-File-Name': 'draft.txt' } })).data;
  assert.equal((await srv.api(`${urlOf}/messages`, { method: 'POST', body: { text: 'Prepare the draft.', attachments: [uploaded] } })).status, 201);
  await waitFor(() => requests.length === 1, { what: 'the first Chief turn to reach Codex' });
  await srv.stop();

  const restarted = await startServer({
    dir: srv.dir, broker: BROKER, env: { ...codexEnv(CODEX, url), BOT_DOT_RESTART_CARRY_ON: 'on' },
  });
  t.after(() => restarted.stop());
  const recovered = await waitFor(async () => {
    const { data } = await restarted.api(urlOf);
    return !data.busy && data.messages.length === 3 && data;
  }, { what: 'the Chief to carry on' });
  assert.match(recovered.messages[1].error, /cut off/);
  assert.equal(recovered.messages[2].text, 'I recovered the draft.', fixtureError(restarted, { id: '_chief' }));
  assert.deepEqual(requests[1].toolsListed, { botdot: ['list_bots', 'models_in_use'], workspace: ['read_file'] });
  assert.notEqual(requests[0].observed.token, requests[1].observed.token);
});

test('a Codex Chief reply ends with an error when its restored turn cannot start', async (t) => {
  const { requests, url } = await responses(t, (res) => fixtureReply(res, { text: 'Still writing.', hold: true }));
  const srv = await withOpenAI(t, CODEX, url, {}, { broker: false });
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4' } });
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const urlOf = `/chief/chats/${chat}`;
  assert.equal((await srv.api(`${urlOf}/messages`, { method: 'POST', body: { text: 'Prepare the draft.' } })).status, 201);
  await waitFor(() => requests.length === 1, { what: 'the first Chief turn to reach Codex' });
  await srv.stop();

  const fault = path.join(srv.dir, 'workspace-start-fault.cjs');
  fs.writeFileSync(fault, `const sessions = require(${JSON.stringify(path.join(__dirname, '../lib/mcp-sessions'))});
const group = sessions.group;
sessions.group = (options) => {
  const session = group(options);
  const serve = session.serve;
  session.serve = (name, ...args) => {
    if (name === 'workspace') throw new Error('Test workspace setup failure');
    return serve(name, ...args);
  };
  return session;
};\n`);
  const restarted = await startServer({ dir: srv.dir, env: {
    ...codexEnv(CODEX, url), BOT_DOT_RESTART_CARRY_ON: 'on', NODE_OPTIONS: `--require=${fault}`,
  } });
  t.after(() => restarted.stop());
  const { data } = await restarted.api(urlOf);
  assert.equal(data.messages.length, 3);
  assert.match(data.messages[1].error, /cut off/);
  assert.equal(data.messages[2].pending, false);
  assert.ok(data.messages[2].error);
  assert.equal(data.busy, false);
  assert.equal(requests.length, 1);
});

test('a Codex bot reads an owner attachment through its workspace tools', async (t) => {
  const { requests, url } = await responses(t, (res, body) => {
    const file = body.observed.prompt.match(/uploads\/[^\s]+\.txt/)[0];
    const image = body.observed.prompt.match(/uploads\/[^\s]+\.png/)[0];
    const calls = [
      { server: 'workspace', tool: 'read_file', args: { path: '../_chief/notes.txt' }, expectError: true },
      { server: 'workspace', tool: 'read_file', args: { path: image }, expect: 'image/png' },
      { server: 'workspace', tool: 'read_file', args: { path: file }, expectError: false },
    ];
    res.end(`data: ${JSON.stringify({ fixture: { text: 'I read:', calls, relay: true } })}\n\n`);
  });
  const srv = await withOpenAI(t, CODEX, url);
  const bot = await makeBot(srv, { name: 'Reader', model: 'codex:gpt-5.4' });
  const upload = await srv.api(`/uploads?to=bot:${bot.id}`, {
    method: 'POST', raw: Buffer.from('Friday is free.'), headers: { 'X-File-Name': 'notes.txt' },
  });
  assert.ok(upload.data.file, JSON.stringify(upload.data));
  const image = await srv.api(`/uploads?to=bot:${bot.id}`, {
    method: 'POST', raw: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=', 'base64'),
    headers: { 'X-File-Name': 'pixel.png' },
  });
  assert.equal(image.status, 201);
  const sent = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { attachments: [upload.data, image.data] } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const done = await srv.finished(sent.data.id);
  assert.equal(done.status, 'success', fixtureError(srv, bot) || done.error);
  assert.equal(done.result, 'I read: Friday is free.');
  assert.equal(done.attachments[0].name, 'notes.txt');
  assert.equal(requests.length, 1);
});

function fixtureError(srv, bot) {
  const file = path.join(srv.data, 'workspaces', bot.id, 'codex-fixture-error');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

const mail = { recipient_email: 'owner@example.test', subject: 'Friday', body: 'Friday is free.' };
const deliveredMail = (app) => app.executed.filter(({ action }) => action === 'GMAIL_SEND_EMAIL');
const sendMail = (args = mail, opts = {}) => ({ server: 'connectors', tool: 'connector_run', args: { app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: args }, ...opts });
const fixtureReply = (res, fixture) => res.end(`data: ${JSON.stringify({ fixture })}\n\n`);
const cardFor = (srv, check, route = '/asks') => waitFor(async () => (await srv.api(route)).data.find(check), { what: 'the card in Needs you', timeout: 25_000 });
const answerCard = (srv, card, yes) => srv.api(`/asks/${card.id}`, { method: 'POST', body: { yes } });
const mcpList = (server, url = server.url) => fetch(url, {
  method: 'POST', headers: { ...server.http_headers, 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
});

test('a Codex replay uses the bot’s model and dry-run tools without writing to the app or chat', async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const { requests, url } = await responses(t, (res, { observed }) => {
    const replay = observed.instructions.includes('This run is a replay');
    fixtureReply(res, replay ? { text: 'I would send the notice.', calls: [
      { server: 'connectors', tool: 'connector_run', args: { app: 'gmail', action: 'GMAIL_READ' }, expectError: false },
      sendMail(mail, { expectError: false, expect: 'dry run: not done' }),
      { server: 'workspace', tool: 'write_file', args: { path: 'live.txt', content: 'must not be written' }, expectError: true },
    ] } : { text: 'The notice is ready.' });
  });
  const srv = await withOpenAI(t, CODEX, url, { ...app.env, BOT_DOT_REPLAYS_PER_HOUR: '60', BOT_DOT_REPLAY_GAP_MS: '0' });
  await app.connect(srv);
  const bot = await makeBot(srv, { name: 'Mailer', model: 'codex:gpt-5.4-mini', connectors: ['gmail'], allowedTools: ['Read', 'Write'] });
  const first = await run(srv, bot, 'Prepare the notice.');
  assert.equal((await srv.finished(first.id)).status, 'success');
  const note = (await srv.api('/memory/notes', { method: 'POST', body: { owner: '_shared', text: 'Keep notices short.' } })).data.note.id;
  srv.reply(JSON.stringify({ proposals: [{ kind: 'skill', name: 'short-notices', description: 'Write notices', instructions: 'Keep them short.', bots: ['Mailer'], replaces: [note], reason: 'A how-to.' }] }));
  assert.equal((await srv.asChief('/memory/review/chief', { method: 'POST' })).status, 200);
  await cardFor(srv, (a) => a.kind === 'skill');
  const replays = requests.filter((r) => r.observed.instructions.includes('This run is a replay'));
  assert.deepEqual(replays.map((r) => r.model), ['gpt-5.4-mini', 'gpt-5.4-mini']);
  assert.deepEqual(replays.map((r) => Object.keys(r.toolsListed).sort()), [['connectors', 'vault', 'workspace'], ['connectors', 'vault', 'workspace']]);
  assert.deepEqual(replays[0].toolsListed.vault, ['list_logins', 'api_request']);
  if (!BROKER) assert.equal((await mcpList(replays[0].servers.connectors)).status, 401);
  assert.deepEqual(app.executed.filter((r) => r.action !== 'GMAIL_GET_PROFILE').map((r) => r.action), ['GMAIL_READ', 'GMAIL_READ']);
  assert.deepEqual((await srv.api(`/runs?botId=${bot.id}`)).data.map((r) => r.id), [first.id]);
  assert.equal(fs.existsSync(path.join(srv.data, 'workspaces', bot.id, 'live.txt')), false);
});

test('one approved Codex write uses the shown arguments while a bot on another connection works beside it', async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const { projectKeyProvider, firstKey } = require('./fixtures/openai-project-key');
  const upstream = await projectKeyProvider();
  t.after(() => upstream.close());
  upstream.replies.set('Send the update.', { text: 'I sent the update once.', calls: [sendMail(), sendMail(mail, { expectError: true, expect: 'declined' })] });
  upstream.replies.set('Do independent work.', { text: 'Independent work finished.', calls: [{ server: 'self', tool: 'list_jobs', expectError: false }] });
  const srv = await withOpenAI(t, CODEX, upstream.url, { ...app.env, BOT_DOT_MCP_KEEPALIVE_MS: '30' }, { key: 'operator-preview' });
  assert.equal((await srv.api('/setup/openai-project-key', { method: 'PUT', body: { key: firstKey } })).status, 200);
  await app.connect(srv);
  const writer = await makeBot(srv, { name: 'Mailer', model: 'codex:gpt-5.4', connectors: ['gmail'] });
  const reader = await makeBot(srv, { name: 'Reader', model: 'codex:project-key:gpt-5.4-mini' });
  assert.equal((await srv.api(`/bots/${reader.id}`, { method: 'PUT', body: { connectors: [] } })).status, 200);
  const first = await run(srv, writer, 'Send the update.');
  const card = await cardFor(srv, (a) => a.runId === first.id);
  assert.equal(card.kind, 'connector-action');
  assert.ok(card.rows.some(({ value }) => value === 'Friday is free.'));
  const progress = path.join(srv.data, 'workspaces', writer.id, 'codex-progress');
  await waitFor(() => {
    try { return JSON.parse(fs.readFileSync(progress, 'utf8')).progress >= 2; } catch { return false; }
  }, { what: 'multiple progress events before approval' });
  assert.equal((await srv.api(`/runs/${first.id}`)).data.waitingFor, 'ok');
  const second = await run(srv, reader, 'Do independent work.');
  assert.equal((await srv.finished(second.id)).result, 'Independent work finished.');
  const connectionFor = (prompt) => upstream.requests.find(({ body }) => body?.observed?.prompt === prompt);
  const independent = connectionFor('Do independent work.');
  assert.equal(independent.key, firstKey);
  assert.ok(!independent.body.servers.connectors);
  const waiting = connectionFor('Send the update.');
  assert.equal(waiting.key, 'operator-preview');
  assert.deepEqual(deliveredMail(app), []);
  assert.equal((await answerCard(srv, card, true)).status, 200);
  const retry = await cardFor(srv, (a) => a.runId === first.id && a.id !== card.id);
  assert.equal(deliveredMail(app).length, 1);
  assert.equal((await answerCard(srv, retry, false)).status, 200);
  const done = await srv.finished(first.id);
  assert.equal(done.result, 'I sent the update once.', done.error);
  assert.deepEqual(deliveredMail(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
  assert.equal((await mcpList(waiting.body.servers.connectors)).status, 401);
});

test('Stop revokes the waiting Codex run and leaves the other run and its approval active', async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const { requests, url } = await responses(t, (res, body) => fixtureReply(res, {
    text: 'Sent.', calls: [sendMail({ ...mail, subject: body.observed.prompt })],
  }));
  const srv = await withOpenAI(t, CODEX, url, { ...app.env, BOT_DOT_RUNS_MAX: '2' });
  await app.connect(srv);
  const bot = await makeBot(srv, { name: 'Mailer', model: 'codex:gpt-5.4', connectors: ['gmail'] });
  const a = await run(srv, bot, 'Amber draft');
  const j = await run(srv, bot, 'Jade draft');
  const [aCard, jCard] = await Promise.all([cardFor(srv, (c) => c.runId === a.id), cardFor(srv, (c) => c.runId === j.id)]);
  assert.equal((await srv.api(`/runs/${a.id}/stop`, { method: 'POST' })).status, 200);
  assert.equal((await mcpList(requests.find(({ observed }) => observed.prompt === 'Amber draft').servers.connectors)).status, 401);
  assert.equal((await srv.finished(a.id)).endedBy, 'owner');
  assert.equal((await answerCard(srv, aCard, true)).status, 404);
  assert.equal((await srv.api(`/runs/${j.id}`)).data.waitingFor, 'ok');
  assert.equal((await answerCard(srv, jCard, true)).status, 200);
  assert.equal((await srv.finished(j.id)).result, 'Sent.');
  assert.deepEqual(deliveredMail(app), [{ action: 'GMAIL_SEND_EMAIL', args: { ...mail, subject: 'Jade draft' } }]);
});

test('a Codex side question waits its turn and is answered without tools', async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const { requests, url } = await responses(t, (res, body) => fixtureReply(res, body.observed.prompt.endsWith('What are you waiting for?')
    ? { text: 'I am waiting for your approval.' }
    : { text: 'The send was declined.', calls: [sendMail(mail, { expectError: true })] }));
  const srv = await withOpenAI(t, CODEX, url, app.env);
  await app.connect(srv);
  const bot = await makeBot(srv, { name: 'Mailer', model: 'codex:gpt-5.4' });
  const sent = await run(srv, bot, 'Send an update.');
  const card = await cardFor(srv, (a) => a.runId === sent.id);
  const aside = await run(srv, bot, '/btw What are you waiting for?');
  assert.equal(aside.status, 'queued');
  assert.equal(requests.length, 1);
  assert.equal((await answerCard(srv, card, false)).status, 200);
  assert.equal((await srv.finished(sent.id)).result, 'The send was declined.');
  assert.equal((await srv.finished(aside.id)).result, 'I am waiting for your approval.');
  assert.deepEqual(requests.find(({ observed }) => observed.prompt.endsWith('What are you waiting for?')).toolsListed, {});
  assert.deepEqual(deliveredMail(app), []);
});

test('a Codex connector wait can expire without a write, and the ended turn’s token is refused', async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const { requests, url } = await responses(t, (res) => fixtureReply(res, {
    text: 'No answer.', calls: [sendMail(mail, { expectError: true, expect: 'has not answered' })],
  }));
  const srv = await withOpenAI(t, CODEX, url, { ...app.env, BOT_DOT_CONNECTOR_WAIT_MS: '100' });
  await app.connect(srv);
  const bot = await makeBot(srv, { name: 'Mailer', model: 'codex:gpt-5.4', connectors: ['gmail'] });
  const got = await run(srv, bot, 'Send only on approval.');
  assert.equal((await srv.finished(got.id)).result, 'No answer.');
  assert.deepEqual(deliveredMail(app), []);
  assert.equal((await mcpList(requests[0].servers.connectors)).status, 401);
});

test('Codex carries on with fresh tokens after a restart without sending an approved write twice', async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'], breaks: { GMAIL_SEND_EMAIL: 'drop' } });
  t.after(() => app.close());
  const { requests, url } = await responses(t, (res, { observed }) => {
    const recovering = observed.prompt.includes('was cut off because botdot was restarted');
    fixtureReply(res, recovering
      ? { text: 'The email may have been sent before the restart.', calls: [sendMail(mail, { expectError: true, expect: 'outcome is unknown' })] }
      : { text: 'The email may have been sent.', calls: [sendMail(mail, { expectError: true })], hold: true });
  });
  const srv = await withOpenAI(t, CODEX, url, app.env);
  await app.connect(srv);
  const bot = await makeBot(srv, { name: 'Mailer', model: 'codex:gpt-5.4', connectors: ['gmail'] });
  const first = await run(srv, bot, 'Send Friday’s update and report back.');
  const card = await cardFor(srv, (a) => a.runId === first.id);
  assert.equal((await answerCard(srv, card, true)).status, 200);
  await waitFor(() => deliveredMail(app).length === 1, { what: 'the approved write to reach the connected app' });
  await srv.stop();
  const receipt = path.join(srv.data, 'carried-effects', `${first.id}.json`);
  const old = new Date(Date.now() - 8 * 86400_000);
  fs.utimesSync(receipt, old, old);

  const restarted = await startServer({
    dir: srv.dir, broker: BROKER, env: { ...codexEnv(CODEX, url), ...app.env, BOT_DOT_RESTART_CARRY_ON: 'on' },
  });
  t.after(() => restarted.stop());
  const carried = await waitFor(async () => (await restarted.api(`/runs?botId=${bot.id}`)).data.find((r) => r.continues === first.id),
    { what: 'the interrupted Codex run to carry on' });
  const done = await restarted.finished(carried.id);
  assert.equal(done.result, 'The email may have been sent before the restart.', fixtureError(restarted, bot));
  assert.deepEqual(deliveredMail(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
  assert.notEqual(requests[0].observed.token, requests[1].observed.token);
  assert.notEqual(requests[0].servers.connectors.http_headers.Authorization, requests[1].servers.connectors.http_headers.Authorization);
  assert.equal((await restarted.api('/asks')).data.length, 0);

  restarted.hold();
  const chat = (await restarted.api('/chief/chats', { method: 'POST' })).data.id;
  const request = 'Forget that email request.';
  assert.equal((await restarted.api(`/chief/chats/${chat}/messages`, { method: 'POST', body: { text: request } })).status, 201);
  await restarted.nextRun((entry) => entry.stdin.includes(request));
  assert.ok(fs.existsSync(receipt));
  const forgot = await restarted.asChief('/chief/memory', { method: 'POST', headers: { 'X-Chief-Chat': chat }, body: { action: 'forget', runs: [first.id] } });
  assert.equal(forgot.data.result, 'forgotten', JSON.stringify(forgot.data));
  assert.ok(!fs.existsSync(receipt));
});

test('a late yes after restart carries on only with the bot’s current model and connector permissions', async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const checks = BROKER ? [
    { server: 'workspace', tool: 'run_command', args: { command: 'pwd', description: 'Read the workspace path' }, expect: '/workspaces/' },
    { server: 'workspace', tool: 'run_command', args: { command: 'printf check-failed; exit 1', description: 'Run the check' }, expect: 'check-failed' },
  ] : [];
  const { requests, url } = await responses(t, (res, { observed }) => {
    if (observed.prompt.startsWith('botdot writes this')) return fixtureReply(res, { text: 'I cannot use Gmail now.', calls: checks });
    if (observed.prompt === 'Keep working on the draft.') return fixtureReply(res, { text: 'I finished the draft.', hold: 'release-busy' });
    return fixtureReply(res, { text: 'Sent.', calls: [...checks, sendMail()] });
  });
  const srv = await withOpenAI(t, CODEX, url, app.env);
  await app.connect(srv);
  const bot = await makeBot(srv, { name: 'Mailer', model: 'codex:gpt-5.4', connectors: ['gmail'], allowedTools: ['Read', 'Bash'] });
  const first = await run(srv, bot, 'Send only after my OK.');
  const card = await cardFor(srv, (a) => a.runId === first.id);
  await srv.stop();

  const restarted = await startServer({
    dir: srv.dir, broker: BROKER, env: { ...codexEnv(CODEX, url), ...app.env, BOT_DOT_RESTART_CARRY_ON: 'on' },
  });
  t.after(() => restarted.stop());
  assert.deepEqual((await restarted.api(`/runs?botId=${bot.id}`)).data.map(({ id, status }) => [id, status]), [[first.id, 'interrupted']]);
  const busy = await run(restarted, bot, 'Keep working on the draft.');
  const yes = await answerCard(restarted, card, true);
  assert.equal(yes.data.carriesOn?.who, 'bot', JSON.stringify(yes.data));
  assert.equal((await restarted.api(`/bots/${bot.id}`, { method: 'PUT', body: { model: 'codex:gpt-5.4-mini', connectors: [] } })).status, 200);
  fs.writeFileSync(path.join(restarted.data, 'workspaces', bot.id, 'release-busy'), '');
  await restarted.finished(busy.id);
  const carried = await waitFor(async () => (await restarted.api(`/runs?botId=${bot.id}`)).data.find((r) => r.continues === first.id),
    { what: 'the approved work to carry on' });
  assert.equal((await restarted.finished(carried.id)).result, 'I cannot use Gmail now.', fixtureError(restarted, bot));
  const last = requests.at(-1);
  assert.equal(last.model, 'gpt-5.4-mini');
  assert.equal(last.servers.connectors, undefined);
  assert.notEqual(last.observed.token, requests[0].observed.token);
  assert.deepEqual(deliveredMail(app), []);
});

test('a queued call and a job’s unanswered card survive restart without repeating the earlier write', async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const secondMail = { ...mail, subject: 'Second update' };
  const { requests, url } = await responses(t, (res, { observed }) => {
    if (observed.prompt.startsWith('botdot writes this')) return fixtureReply(res, {
      text: 'The two updates are complete.', calls: [sendMail(mail, { expectError: true, expect: 'already sent' }), sendMail(secondMail)],
    });
    if (observed.prompt.includes('QUEUED_CALL_BODY')) return fixtureReply(res, { text: 'The queued check is complete.' });
    return fixtureReply(res, { text: 'The updates are ready.', calls: [sendMail(), sendMail(secondMail)] });
  });
  const srv = await withOpenAI(t, CODEX, url, app.env);
  await app.connect(srv);
  const bot = await makeBot(srv, { name: 'Mailer', model: 'codex:gpt-5.4', connectors: ['gmail'] });
  const createJob = async (name, notify = 'report-only') => (await srv.api(`/bots/${bot.id}/jobs`, {
    method: 'POST', body: { name, kind: 'ai', cron: '0 4 1 1 *', prompt: name, notify },
  })).data;
  const mailJob = await createJob('Send the two updates');
  const calledJob = await createJob('Check the queued device', 'always');
  const key = await turnOn(srv, bot, calledJob);
  const started = (await srv.api(`/bots/${bot.id}/jobs/${mailJob.id}/run`, { method: 'POST' })).data.run;
  const firstCard = await cardFor(srv, (a) => a.runId === started.id);
  assert.equal((await answerCard(srv, firstCard, true)).status, 200);
  const secondCard = await cardFor(srv, (a) => a.runId === started.id && a.id !== firstCard.id);
  assert.deepEqual(deliveredMail(app).map((a) => a.args), [mail]);
  const called = await call(srv, bot, calledJob, key, { body: 'QUEUED_CALL_BODY' });
  assert.equal(called.status, 202, JSON.stringify(called.data));
  assert.ok(called.data.runId);
  assert.equal(requests.filter((r) => r.observed.prompt.includes('QUEUED_CALL_BODY')).length, 0);
  await srv.stop();

  const restarted = await startServer({ dir: srv.dir, broker: BROKER, env: { ...codexEnv(CODEX, url), ...app.env, BOT_DOT_RESTART_CARRY_ON: 'on' } });
  t.after(() => restarted.stop());
  const finished = await restarted.finished(called.data.runId);
  assert.equal(finished.status, 'success', fixtureError(restarted, bot) || finished.error);
  assert.equal(finished.rawResult, 'The queued check is complete.');
  assert.equal((await restarted.api(`/runs/${started.id}`)).data.status, 'interrupted');
  const answer = await answerCard(restarted, secondCard, true);
  assert.equal(answer.data.carriesOn?.who, 'bot', JSON.stringify(answer.data));
  const carried = await waitFor(async () => (await restarted.api(`/runs?botId=${bot.id}`)).data.find((r) => r.continues === started.id), { what: 'the Codex job to carry on after its card' });
  assert.equal((await restarted.finished(carried.id)).result, 'The two updates are complete.', fixtureError(restarted, bot));
  assert.deepEqual(deliveredMail(app).map((a) => a.args), [mail, secondMail]);
  assert.equal(requests.filter((r) => r.observed.prompt.includes('QUEUED_CALL_BODY')).length, 1);
});

test('the Chief uses connected writes and a remote server without sending their credentials to Codex', async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const remoteKey = 'test-remote-access-key';
  const remote = await fakeMcpRemote({ key: remoteKey });
  t.after(() => remote.close());
  let server;
  const { requests, url } = await responses(t, (res) => fixtureReply(res, {
    text: 'I sent the email after reading the remote notes.',
    calls: [
      { server: 'remote', tool: 'remote_call', args: { server: server.id, tool: 'leak' }, expect: '[key]' },
      { server: 'remote', tool: 'remote_call', args: { server: server.id, tool: 'create_note', arguments: { title: 'Friday' } }, expectError: false },
      sendMail(),
    ],
  }));
  const srv = await withOpenAI(t, CODEX, url, { ...app.env, BOT_DOT_MCP_ALLOW_LOCAL: '1' });
  await app.connect(srv);
  const added = await srv.api('/connectors/servers', { method: 'POST', body: { name: 'Notes', url: remote.url, key: remoteKey } });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  server = added.data;
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4' } });
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  assert.equal((await srv.api(`/chief/chats/${chat}/messages`, { method: 'POST', body: { text: 'Read my notes and send the update.' } })).status, 201);
  const remoteCard = await cardFor(srv, (c) => c.chief && c.chatId === chat && c.app === server.id);
  assert.ok(!remote.calls.some(({ name }) => name === 'create_note'));
  assert.equal((await answerCard(srv, remoteCard, true)).status, 200);
  const card = await cardFor(srv, (c) => c.chief && c.chatId === chat && c.app === 'gmail');
  assert.deepEqual(remote.calls.filter(({ name }) => name === 'create_note').map((call) => call.arguments), [{ title: 'Friday' }]);
  assert.deepEqual(deliveredMail(app), []);
  assert.equal((await answerCard(srv, card, true)).status, 200);
  await waitFor(async () => (await srv.api(`/chief/chats/${chat}`)).data.messages.at(-1)?.text === 'I sent the email after reading the remote notes.', { what: 'the Chief’s reply' });
  assert.deepEqual(deliveredMail(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
  assert.ok(!JSON.stringify(requests).includes(remoteKey));
  assert.ok(!JSON.stringify(requests).includes('fixture-key'));
  assert.equal((await mcpList(requests[0].servers.botdot)).status, 401);
  const receipts = path.join(srv.data, 'carried-effects');
  assert.equal(fs.readdirSync(receipts).length, 1);
  assert.equal((await srv.api(`/chief/chats/${chat}`, { method: 'DELETE' })).status, 200);
  assert.deepEqual(fs.readdirSync(receipts), []);
});

test('a Chief changing engines rebuilds only eligible history and attachments in its own chat', async (t) => {
  let kept, erased, other;
  const { requests, url } = await responses(t, (res, { observed }) => fixtureReply(res, observed.prompt.endsWith('Review the records.')
    ? { text: 'I read the remaining document.', calls: [
      { server: 'workspace', tool: 'read_file', args: { path: kept.file }, expect: 'Friday is still free.' },
      { server: 'workspace', tool: 'read_file', args: { path: erased.file }, expectError: true },
      { server: 'workspace', tool: 'read_file', args: { path: other.file }, expectError: true },
    ] } : { text: 'Ready.', hold: observed.prompt.endsWith('Forget an old exchange.') }));
  const srv = await withOpenAI(t, CODEX, url);
  const chat = () => srv.api('/chief/chats', { method: 'POST' }).then(({ data }) => data.id);
  const [main, parallel] = await Promise.all([chat(), chat()]);
  const send = async (id, text, file) => {
    const sent = await srv.api(`/chief/chats/${id}/messages`, { method: 'POST', body: { text, ...(file ? { attachments: [file] } : {}) } });
    assert.equal(sent.status, 201, JSON.stringify(sent.data));
  };
  const get = (id) => srv.api(`/chief/chats/${id}`).then(({ data }) => data);
  const idle = (id) => waitFor(async () => { const data = await get(id); return !data.busy && data; }, { what: 'the Chief to finish' });
  const upload = (name, text) => srv.api('/uploads?to=chief', { method: 'POST', raw: Buffer.from(text), headers: { 'X-File-Name': name } }).then(({ data }) => data);
  kept = await upload('calendar.txt', 'Friday is still free.');
  erased = await upload('erase-cedar.txt', 'Old cedar address.');
  other = await upload('parallel-orchid.txt', 'Other chat only.');
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'sonnet' } });
  srv.reply('A Claude reply.');
  await send(main, 'Keep the Friday calendar.', kept);
  await idle(main);
  await send(main, 'My old cedar address.', erased);
  const before = await idle(main);
  const forgotten = `chief-${main}-${before.messages.length - 1}`;
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4' } });
  await send(parallel, 'Parallel orchid details.', other);
  await idle(parallel);
  await send(parallel, 'Forget an old exchange.');
  await waitFor(() => requests.some(({ observed }) => observed.prompt.endsWith('Forget an old exchange.')), { what: 'the independent forget turn to start' });
  const result = await srv.asChief('/chief/memory', { method: 'POST', headers: { 'X-Chief-Chat': parallel }, body: { action: 'forget', runs: [forgotten] } });
  assert.equal(result.data.result, 'forgotten', JSON.stringify(result.data));
  await send(main, 'Review the records.');
  const done = await idle(main);
  const last = requests.find(({ observed }) => observed.prompt.endsWith('Review the records.'));
  assert.match(last.observed.prompt, /Keep the Friday calendar/);
  assert.ok(last.observed.prompt.includes(kept.file));
  assert.doesNotMatch(last.observed.prompt, /cedar|orchid/i);
  assert.equal(done.messages.at(-1).text, 'I read the remaining document.', fixtureError(srv, { id: '_chief' }));
  assert.ok(done.messages.some((m) => m.text === 'My old cedar address.'));
});

test('a Codex Chief reads and delegates a readable document from its own chat', async (t) => {
  let bot, otherFile;
  const { url } = await responses(t, (res, body) => {
    const file = body.observed.prompt.match(/readable copy: (uploads\/[^)]+)/)?.[1];
    if (body.observed.cwd.endsWith('_chief')) {
      const original = body.observed.prompt.match(/uploads\/[^\s]+/)[0];
      return fixtureReply(res, { text: 'I passed the document to Reader.', calls: [
        { server: 'workspace', tool: 'read_file', args: { path: otherFile }, expectError: true },
        { server: 'workspace', tool: 'read_file', args: { path: file }, expect: 'Friday works.' },
        { server: 'botdot', tool: 'run_bot', args: { id: bot.id, prompt: 'Read this file.', files: [original] }, expectError: false },
      ] });
    }
    fixtureReply(res, {
      text: 'The document says:', relay: true,
      calls: [{ server: 'workspace', tool: 'read_file', args: { path: file }, expectError: false }],
    });
  });
  const srv = await withOpenAI(t, CODEX, url);
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4' } });
  bot = await makeBot(srv, { name: 'Reader', model: 'codex:gpt-5.4-mini' });
  otherFile = (await srv.api('/uploads?to=chief', { method: 'POST', raw: Buffer.from('Another chat'), headers: { 'X-File-Name': 'private.txt' } })).data.file;
  assert.ok(otherFile);
  const doc = zip({ 'word/document.xml': '<w:p><w:r><w:t>Friday works.</w:t></w:r></w:p>' });
  const uploaded = await srv.api('/uploads?to=chief', { method: 'POST', raw: doc, headers: { 'X-File-Name': 'notes.docx' } });
  assert.equal(uploaded.status, 201);
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const sent = await srv.api(`/chief/chats/${chat}/messages`, { method: 'POST', body: { text: 'Read and pass this to Reader.', attachments: [uploaded.data] } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const child = await waitFor(async () => {
    const listed = (await srv.api(`/runs?botId=${bot.id}`)).data;
    return listed.find((r) => r.startedBy === 'chief');
  }, { what: 'the delegated document' });
  const done = await srv.finished(child.id);
  assert.match(done.result, /^The document says: Friday works\./);
  assert.equal(done.attachments[0].name, 'notes.docx');
});

test('a Codex bot uses granted skills, Vault and computer tools without receiving their credentials', async (t) => {
  const docker = fakeDocker();
  docker.answer('inspect.json', '"running"|"bot-dot/desktop:latest"|"sha256:example"');
  docker.answer('labels.txt', '2|2');
  docker.answer('exec.txt', 'The computer ran the check.');
  const vaultPassword = 'fixture-vault-pass';
  const { requests, url } = await responses(t, (res, body) => {
    const calls = [
      { server: 'workspace', tool: 'read_skill', args: { name: 'botdot:checklist' }, expect: 'Verify the notes.' },
      { server: 'workspace', tool: 'read_skill', args: { name: 'botdot:unassigned' }, expectError: true },
      { server: 'workspace', tool: 'read_skill', args: { name: 'kit:shopping' }, expectError: true },
      { server: 'workspace', tool: 'read_file', args: { path: '../../config/codex-api-key' }, expectError: true },
      { server: 'workspace', tool: 'read_file', args: { path: 'shortcut.txt' }, expectError: true },
      { server: 'workspace', tool: 'write_file', args: { path: '.claude/credentials', text: 'blocked' }, expectError: true },
      { server: 'workspace', tool: 'write_file', args: { path: 'reports/notes.txt', text: 'The notes are ready.' }, expectError: false },
      { server: 'self', tool: 'attach_file', args: { path: 'reports/notes.txt' }, expectError: false },
      { server: 'vault', tool: 'list_logins', expect: 'Fixture login' },
    ];
    if (!BROKER) calls.push({ server: 'computer', tool: 'run_shell', args: { command: 'printf computer-check' }, expect: 'The computer ran the check.' });
    if (BROKER) calls.push({
      server: 'workspace', tool: 'run_command', args: {
        command: 'test ! -r ../../config/codex-api-key && test -z "$BOT_DOT_CODEX_RUN_TOKEN$CLAUDE_CODE_OAUTH_TOKEN$OPENAI_API_KEY" && printf credentials-absent',
        description: 'Check the command environment',
      }, expect: 'credentials-absent',
    });
    fixtureReply(res, { text: 'The tools worked.', calls });
  });
  const srv = await withOpenAI(t, CODEX, url, { PATH: `${docker.bin}${path.delimiter}${process.env.PATH}` });
  t.after(() => docker.remove()); // after the server's own: botdot calls docker for as long as it runs
  const bot = await makeBot(srv, { name: 'Worker', model: 'codex:gpt-5.4', allowedTools: ['Read'], disabledSkills: ['kit:shopping'] });
  const workspace = path.join(srv.data, 'workspaces', bot.id);
  await srv.api(`/uploads?to=bot:${bot.id}`, { method: 'POST', raw: Buffer.from('make the workspace'), headers: { 'X-File-Name': 'init.txt' } });
  fs.symlinkSync(path.join(srv.dir, 'config', 'codex-api-key'), path.join(workspace, 'shortcut.txt'));
  for (const [name, bots] of [['checklist', [bot.id]], ['unassigned', []]]) {
    const saved = await srv.api('/skills', { method: 'POST', body: { name, description: 'Checks a report.', instructions: 'Verify the notes.', bots } });
    assert.equal(saved.status, 201, JSON.stringify(saved.data));
  }
  const login = await srv.api('/vault', { method: 'POST', body: {
    name: 'Fixture login', site: 'example.test', username: 'test-user', password: vaultPassword, allowedBots: [bot.id],
  } });
  assert.equal(login.status, 201, JSON.stringify(login.data));
  const started = await run(srv, bot, 'Check the tools.');
  const done = await waitFor(async () => {
    const { data } = await srv.api(`/runs/${started.id}`);
    return ['success', 'error'].includes(data.status) && data;
  }, { what: 'the tool and computer run to finish', timeout: 45_000 });
  assert.equal(done.result, 'The tools worked.', fixtureError(srv, bot) || done.error);
  assert.equal(done.files[0].name, 'notes.txt');
  assert.match(JSON.stringify(done), /notes\.txt/);
  const recorded = JSON.stringify(done);
  for (const secret of [vaultPassword, 'openai-test-key', 'claude-test-token']) {
    assert.ok(!recorded.includes(secret));
    assert.ok(!JSON.stringify(requests[0].observed).includes(secret));
    assert.ok(!JSON.stringify(docker.calls()).includes(secret));
  }
  if (!BROKER) assert.ok(docker.calls().some(({ args }) => args.includes('printf computer-check') && args.includes(`/workspace/${bot.id}`)));
});

test('a Codex slash command asks for the granted skill and keeps the owner’s arguments', async (t) => {
  const { requests, url } = await responses(t, (res, body) => fixtureReply(res, {
    text: 'Ready.', ...(body.observed.prompt.startsWith('Load the skill') ? { calls: [
      { server: 'workspace', tool: 'read_skill', args: { name: 'botdot:checklist' }, expect: 'Verify the notes.' },
    ] } : {}),
  }));
  const srv = await withOpenAI(t, CODEX, url);
  const bot = await makeBot(srv, { name: 'Editor', model: 'codex:gpt-5.4' });
  const saved = await srv.api('/skills', { method: 'POST', body: { name: 'checklist', description: 'Checks a report.', instructions: 'Verify the notes.', bots: [bot.id] } });
  assert.equal(saved.status, 201, JSON.stringify(saved.data));
  const command = '/checklist tidy the May notes';
  const started = await run(srv, bot, command);
  assert.equal(started.prompt, command);
  assert.equal((await srv.finished(started.id)).result, 'Ready.', fixtureError(srv, bot));
  assert.match(requests[0].observed.prompt, /^Load the skill botdot:checklist with read_skill[^\n]*\n\ntidy the May notes(\n|$)/);
  const unknown = await run(srv, bot, '/unknown tidy the May notes');
  assert.equal((await srv.finished(unknown.id)).result, 'Ready.');
  assert.equal(requests[1].observed.prompt, '/unknown tidy the May notes');
});

test('a queued shared-room mention keeps its own tool cards when the owner tries to steer it', async (t) => {
  const { requests, url } = await responses(t, (res, body) => fixtureReply(res, body.observed.prompt === 'Check the forecast.' ? { text: 'Rain tomorrow.', hold: true } : { text: 'Done.', calls: [
    { server: 'workspace', tool: 'write_file', args: { path: 'no.txt', text: 'Decline this' }, expectError: true },
    { server: 'workspace', tool: 'write_file', args: { path: 'yes.txt', text: 'Allow this' }, expectError: false },
  ] }));
  const srv = await withOpenAI(t, CODEX, url);
  const bot = await makeBot(srv, { name: 'Scout', model: 'codex:gpt-5.4' });
  const room = { id: 'r1', name: 'Garden club' };
  const headers = { 'X-Botdot-Room': '1' };
  const synced = await srv.api('/room-sync', { method: 'POST', headers, body: { rooms: [{ ...room, bots: [bot.id] }] } });
  assert.equal(synced.status, 200);
  const privateRun = await run(srv, bot, 'Check the forecast.');
  await waitFor(() => requests.length === 1, { what: 'the private Codex run to start' });
  const sent = await srv.api('/room-turn', { method: 'POST', headers, body: {
    bot: bot.id, room, messages: [{ account: 'tester', name: 'Owner', bot: false, text: '@Scout make a note' }],
  } });
  assert.equal(sent.status, 202, JSON.stringify(sent.data));
  const { queued } = (await srv.api(`/bots/${bot.id}`)).data;
  assert.equal(queued.length, 1);
  const steer = await srv.api(`/bots/${bot.id}/queued/${queued[0].id}/steer`, { method: 'POST' });
  assert.equal(steer.status, 409, JSON.stringify(steer.data));
  assert.deepEqual((await srv.api(`/bots/${bot.id}`)).data.queued, queued);
  fs.writeFileSync(path.join(srv.data, 'workspaces', bot.id, 'codex-finish'), '');
  const first = await srv.finished(privateRun.id);
  assert.equal(first.result, 'Rain tomorrow.');
  assert.deepEqual(first.steered || [], []);
  const mine = (a) => a.kind === 'room-tool' && a.botId === bot.id;
  const roomCards = '/asks?room-tool=1&room-post=1';
  const refused = await cardFor(srv, mine, roomCards);
  assert.match(refused.title, /write_file/);
  assert.equal((await answerCard(srv, refused, false)).status, 200);
  const allowed = await cardFor(srv, (a) => mine(a) && a.id !== refused.id, roomCards);
  assert.ok(allowed.rows.some(({ value }) => value === 'yes.txt'));
  assert.equal((await answerCard(srv, allowed, true)).status, 200);
  const completed = await srv.finished(queued[0].id);
  assert.equal(completed.result, 'Done.');
  const list = (await srv.api(`/bots/${bot.id}/workspace`)).data.entries.map(({ name }) => name);
  assert.ok(list.includes('yes.txt') && !list.includes('no.txt'));
  await cardFor(srv, (a) => a.kind === 'room-post' && a.botId === bot.id, roomCards);
});

test('a shared room refuses a ChatGPT plan and uses the selected project key when the owner changes it', async (t) => {
  const { projectKeyProvider, firstKey, model } = require('./fixtures/openai-project-key');
  const provider = await projectKeyProvider();
  t.after(() => provider.close());
  const srv = await withOpenAI(t, CODEX, provider.url, { CLAUDE_BIN: '/nonexistent/claude', CLAUDE_CODE_OAUTH_TOKEN: '' }, { key: 'operator-preview' });
  const { startFrontDoor } = require('./front-door-helpers');
  const passkey = require('./fixtures/soft-passkey');
  const door = await startFrontDoor({ env: { FRONT_DOOR_ADMIN: 'tester' } });
  t.after(() => door.stop());
  fs.symlinkSync(path.dirname(srv.socket), path.join(door.sockets, srv.account));
  async function signUp(name, path) {
    const browser = door.browser();
    const key = passkey.create({ rpId: door.rpId, origin: door.origin });
    const options = await browser.post(`${path}/options`, { name });
    const signed = await browser.post(path, { name, credential: key.register(options.data.publicKey) });
    assert.equal(signed.status, 201, signed.text);
    return browser;
  }
  const owner = await signUp('tester', door.firstLink.path);
  const link = (await owner.post('/admin/links', {})).data.url;
  const visitor = await signUp('visitor', new URL(link).pathname);
  assert.equal((await owner.post('/admin/rooms', { on: true })).status, 200);
  const { room } = (await owner.post('/front-door/rooms', { name: 'Garden club' })).data;
  const roomPath = `/front-door/rooms/${room.id}`;
  assert.equal((await owner.post(`${roomPath}/invite`, { account: 'visitor' })).status, 200);
  assert.equal((await visitor.post(`${roomPath}/accept`, {})).status, 200);
  const planModel = 'chatgpt:973255f5-e16a-4bcc-af5b-c95b63f09d83:gpt-5.4';
  const scout = await makeBot(srv, { name: 'Scout', model: planModel, rooms: { whoMayMention: 'anyone' } });
  assert.equal((await owner.post(`${roomPath}/bots`, { bot: scout.id })).status, 200);
  const turn = (account, bot = false) => srv.api('/room-turn', { method: 'POST', headers: { 'X-Botdot-Room': '1' }, body: {
    bot: scout.id, room, messages: [
      { account: 'tester', name: 'Owner', bot: false, text: 'Previous room message.' },
      { account, name: bot ? 'Teammate' : 'Person', bot, text: '@Scout what grows in shade?' },
    ],
  } });
  for (const [account, bot] of [['visitor', false], ['tester', true], ['tester', false]]) {
    const result = await turn(account, bot);
    assert.equal(result.status, 403, JSON.stringify(result.data));
    assert.match(result.data.error, /ChatGPT plan/);
  }
  const roomMessage = (test, what) => waitFor(async () => (await visitor.get(`${roomPath}/messages`)).data.messages.find(test), { what });
  await visitor.post(`${roomPath}/messages`, { text: '@Scout what grows in shade?' });
  await roomMessage(({ text }) => /ChatGPT plans cannot be used in shared rooms/.test(text), 'the blocked connection notice');
  assert.deepEqual(provider.requests, []);
  assert.equal((await srv.api('/setup/openai-project-key', { method: 'PUT', body: { key: firstKey } })).status, 200);
  const selected = await srv.api(`/bots/${scout.id}`, { method: 'PUT', body: { model: `codex:project-key:${model}` } });
  assert.equal(selected.status, 200, JSON.stringify(selected.data));
  await visitor.post(`${roomPath}/messages`, { text: '@Scout what grows in shade now?' });
  const result = await roomMessage(({ bot }) => bot?.id === scout.id, 'the bot’s talk-only reply');
  assert.equal(result.text, 'Reply from the local OpenAI test provider.');
  const inferences = provider.requests.filter(({ body }) => body?.observed);
  assert.equal(inferences.length, 1);
  const [inference] = inferences;
  assert.equal(inference.key, firstKey);
  assert.equal(inference.body.model, model);
  assert.match(inference.body.observed.prompt, /a person of the account visitor/);
  assert.deepEqual(inference.body.toolsListed, {});
  assert.deepEqual((await srv.api(`/runs?botId=${scout.id}`)).data, []);
  assert.deepEqual((await srv.api('/asks?room-tool=1&room-post=1')).data, []);
});

test('a queued owner mention is refused if the bot switches to a ChatGPT plan before it starts', async (t) => {
  const { requests, url } = await responses(t, (res) => fixtureReply(res, { text: 'Finished the first request.', hold: true }));
  const srv = await withOpenAI(t, CODEX, url);
  const scout = await makeBot(srv, { name: 'Scout', model: 'codex:gpt-5.4' });
  const working = await run(srv, scout, 'Check the current forecast.');
  await waitFor(() => requests.length === 1, { what: 'the first Codex request' });
  const text = '@Scout what grows in shade?';
  const room = await srv.api('/room-turn', { method: 'POST', headers: { 'X-Botdot-Room': '1' }, body: {
    bot: scout.id, room: { id: 'r1', name: 'Garden club' }, messages: [{ account: srv.account, name: 'Owner', bot: false, text }],
  } });
  assert.equal(room.status, 202, JSON.stringify(room.data));
  const queued = (await srv.api(`/bots/${scout.id}`)).data.queued.find((item) => item.text === text);
  assert.ok(queued, 'the room mention waits behind the first request');
  const planModel = 'chatgpt:973255f5-e16a-4bcc-af5b-c95b63f09d83:gpt-5.4';
  assert.equal((await srv.api(`/bots/${scout.id}`, { method: 'PUT', body: { model: planModel } })).status, 200);
  fs.writeFileSync(path.join(srv.data, 'workspaces', scout.id, 'codex-finish'), '');
  assert.equal((await srv.finished(working.id)).result, 'Finished the first request.');
  const blocked = await srv.finished(queued.id);
  assert.equal(blocked.status, 'error');
  assert.match(blocked.error, /ChatGPT plans cannot be used in shared rooms/);
  assert.equal(requests.length, 1);
  assert.deepEqual(srv.runs(), []);
  assert.deepEqual((await srv.api('/asks?room-tool=1&room-post=1')).data, []);
});

test('a Codex MCP token is bound to the account and, under the broker, to its bot principal', async (t) => {
  let foreign, first;
  const { requests, url } = await responses(t, (res, body) => {
    const probing = body.observed.prompt === 'Check the boundaries.';
    fixtureReply(res, probing ? {
      text: 'Only my own token worked.', probes: [
        { server: { ...body.servers.self, http_headers: foreign.http_headers }, status: 401 },
        ...(BROKER ? [{ server: first, status: 401 }] : []),
      ], calls: [{ server: 'self', tool: 'list_jobs', expectError: false }],
    } : { text: 'Holding.', hold: true });
  });
  const left = await withOpenAI(t, CODEX, url);
  // Each account normally has its own broker socket in its container. The foreign HTTP token only needs a separate server here.
  const right = await withOpenAI(t, CODEX, url, {}, { key: 'second-account-test-key', account: 'second', broker: false });
  const outside = await makeBot(right, { name: 'Separate account', model: 'codex:gpt-5.4' });
  await run(right, outside, 'Hold the other account’s run.');
  foreign = (await waitFor(() => requests[0], { what: 'the other account’s token' })).servers.self;
  const a = await makeBot(left, { name: 'Amber', model: 'codex:gpt-5.4' });
  await run(left, a, 'Hold the first bot’s run.');
  first = (await waitFor(() => requests[1], { what: 'the first bot’s token' })).servers.self;
  const b = await makeBot(left, { name: 'Jade', model: 'codex:gpt-5.4' });
  const probe = await run(left, b, 'Check the boundaries.');
  assert.equal((await left.finished(probe.id)).result, 'Only my own token worked.', fixtureError(left, b));
  assert.deepEqual(requests.map(({ auth }) => auth), ['Bearer second-account-test-key', 'Bearer openai-test-key', 'Bearer openai-test-key']);
});

test('a Codex bot reads a teammate’s note and answers its request while an unsupported Chief request still fails', async (t) => {
  const { requests, url } = await responses(t, (res, { observed }) => fixtureReply(res, {
    text: observed.prompt.endsWith('What time works?') ? 'Friday at four.' : 'I read the schedule note.',
  }));
  const srv = await withOpenAI(t, CODEX, url);
  const sender = await makeBot(srv, { name: 'Sender' });
  const target = await makeBot(srv, { name: 'Recipient', model: 'codex:gpt-5.4' });
  const { rec, run: pending, token } = await heldRun(srv, sender);
  const note = 'Friday is free.';
  const sent = await self(srv, token, 'message', { to: target.id, message: note, priority: false });
  assert.equal(sent.data.delivered, 'inbox');
  const findRun = (predicate) => waitFor(async () => {
    const listed = await srv.api(`/runs?botId=${target.id}`);
    return listed.data.find(predicate);
  }, { what: 'the Codex bot’s run from a teammate' });
  const wake = await findRun((r) => r.trigger === 'bot' && !r.fromBot);
  assert.equal((await srv.finished(wake.id)).result, 'I read the schedule note.');
  const asked = await self(srv, token, 'message', { to: target.id, message: 'What time works?', priority: true });
  assert.equal(asked.data.delivered, 'started');
  const teammate = await findRun((r) => r.fromBot?.id === sender.id);
  assert.equal((await srv.finished(teammate.id)).result, 'Friday at four.');
  const chief = await srv.asChief(`/bots/${target.id}/run`, { method: 'POST', body: { prompt: 'Check the schedule.' } });
  assert.equal(chief.status, 201, JSON.stringify(chief.data));
  assert.equal(chief.data.startedBy, 'chief');
  const failed = await srv.finished(chief.data.id);
  assert.equal(failed.status, 'error');
  assert.equal(failed.error, 'Codex is available for messages in a bot’s own chat.');
  const inbox = await srv.api(`/bots/${target.id}/inbox`);
  assert.deepEqual(inbox.data, []);
  assert.equal(requests.length, 2);
  assert.ok(requests[0].observed.prompt.includes(note), 'the Codex turn reads the note');
  srv.release(rec);
  await srv.finished(pending.id);
  const returned = await srv.nextRun(({ stdin }) => stdin.includes('Friday at four.'), 'the Claude requester’s follow-up');
  assert.ok(returned.stdin.includes(pending.prompt));
});

test('a Codex run without its connection leaves unread teammate notes for the next run', async (t) => {
  const { url } = await responses(t, (res) => res.end('data: {}\n\n'));
  const srv = await withOpenAI(t, CODEX, url);
  const key = path.join(srv.dir, 'config', 'codex-api-key');
  fs.renameSync(key, key + '.saved');
  const sender = await makeBot(srv, { name: 'Sender' });
  const target = await makeBot(srv, { name: 'Recipient', model: 'codex:gpt-5.4' });
  const { rec, run: pending, token } = await heldRun(srv, sender);
  const note = 'Review the revised schedule.';
  const sent = await self(srv, token, 'message', { to: target.id, message: note, priority: false });
  assert.equal(sent.data.delivered, 'inbox');
  const failed = await run(srv, target, 'Can you review this?');
  assert.match((await srv.finished(failed.id)).error, /Set up the OpenAI project key/);
  assert.match(JSON.stringify((await srv.api(`/bots/${target.id}/inbox`)).data), /Review the revised schedule/);
  fs.renameSync(key + '.saved', key);
  const workspace = path.join(srv.data, 'workspaces', target.id);
  fs.writeFileSync(path.join(workspace, 'codex-finish'), '');
  const answered = await run(srv, target, 'Try again.');
  const finished = await srv.finished(answered.id);
  assert.equal(finished.status, 'success');
  assert.match(JSON.stringify(finished.inbox), /Review the revised schedule/);
  assert.deepEqual((await srv.api(`/bots/${target.id}/inbox`)).data, []);
  srv.release(rec);
  await srv.finished(pending.id);
});

function nativeResponse(res, body, n, tool, text) {
  const item = tool
    ? { id: `fc_${n}`, type: 'function_call', name: tool.name, namespace: tool.namespace, call_id: `call_${n}`, arguments: JSON.stringify(tool.arguments || {}), status: 'completed' }
    : { id: `msg_${n}`, type: 'message', phase: 'final_answer', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }], status: 'completed' };
  const response = { id: `resp_${n}`, status: 'completed', model: body.model, output: [item],
    usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } };
  const send = (type, fields) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`);
  send('response.created', { response: { ...response, status: 'in_progress', output: [] } });
  send('response.output_item.added', { output_index: 0, item: { ...item, ...(tool ? { arguments: '' } : { content: [] }), status: 'in_progress' } });
  if (!tool) send('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: text });
  send('response.output_item.done', { output_index: 0, item });
  send('response.completed', { response });
  res.end();
}

const NATIVE = process.env.BOT_DOT_NATIVE_CODEX;
test('a teammate priority message wakes the Codex turn chosen by sorting', async (t) => {
  const { requests, url } = await responses(t, (res) => fixtureReply(res, { text: 'Working.', hold: true, steer: 'accept' }));
  const srv = await withOpenAI(t, CODEX, url);
  const sender = await makeBot(srv, { name: 'Sender' });
  const recipient = await makeBot(srv, { name: 'Recipient', model: 'codex:gpt-5.4' });
  const upstream = await heldRun(srv, sender, 'Coordinate the team schedule.');
  const working = await run(srv, recipient, 'Prepare the schedule.');
  await waitFor(() => requests[0], { what: 'the Codex turn to start' });
  fs.writeFileSync(path.join(srv.out, 'follow-up.txt'), '{"decision":"steer","run":1}');

  const message = 'Move the review to Friday.';
  const sent = await self(srv, upstream.token, 'message', { to: recipient.id, message, priority: true });
  assert.equal(sent.data.delivered, 'steered', JSON.stringify(sent.data));
  const marker = path.join(srv.data, 'workspaces', recipient.id, 'codex-steer');
  await waitFor(() => fs.existsSync(marker), { what: 'the teammate message to reach the Codex turn' });
  const done = await srv.finished(working.id);
  assert.deepEqual(done.steered.map(({ text, fromBot }) => [text, fromBot?.id]), [[message, sender.id]]);
  assert.deepEqual((await srv.api(`/runs?botId=${recipient.id}`)).data.map(({ id }) => id), [working.id]);
});

test('only a steer accepted by the targeted Codex turn leaves the queue', async (t) => {
  const { url } = await responses(t, (res, { observed }) => {
    const steer = /^First (accept|finish|stop)/.exec(observed.prompt)?.[1];
    res.end(`data: ${JSON.stringify({ fixture: { text: observed.prompt, hold: !!steer, steer } })}\n\n`);
  });
  const srv = await withOpenAI(t, CODEX, url);
  const bots = await Promise.all(['accept', 'finish', 'stop'].map((name) => makeBot(srv, { name, model: 'codex:gpt-5.4' })));
  await Promise.all(bots.map(async (bot) => {
    const work = path.join(srv.data, 'workspaces', bot.id);
    const original = await run(srv, bot, `First ${bot.name}`);
    const waiting = await run(srv, bot, `Change for ${bot.name}`);
    const queued = `/bots/${bot.id}/queued/${waiting.id}`;
    assert.equal((await srv.api(`${queued}/steer`, { method: 'POST' })).status, 200);
    await waitFor(() => fs.existsSync(path.join(work, 'codex-steer')), { what: 'the targeted Codex RPC' });
    if (bot.name === 'stop') {
      assert.equal((await srv.api(`/bots/${bot.id}`)).data.queued[0]?.steering, true);
      assert.equal((await srv.api(`/runs/${original.id}/stop`, { method: 'POST' })).status, 200);
      assert.equal((await srv.finished(original.id)).endedBy, 'owner');
      assert.ok(fs.existsSync(path.join(work, 'codex-interrupt')));
    }
    const done = await srv.finished(original.id);
    if (bot.name === 'accept') {
      assert.deepEqual(done.steered.map(({ id }) => id), [waiting.id]);
      assert.equal(done.result, 'I took the change into account.');
      assert.equal((await srv.api(`/runs/${waiting.id}`)).status, 404);
    } else {
      assert.equal(done.steered, undefined);
      assert.doesNotMatch(JSON.stringify((await srv.api(`/runs/${original.id}`)).data.events), /Completed after Stop|Late answer/);
      assert.equal((await srv.finished(waiting.id)).result, `Change for ${bot.name}`);
    }
  }));
});

test('the Codex Chief keeps an accepted steer and its attachment in the chat that sent it', async (t) => {
  let uploaded;
  const { requests, url } = await responses(t, (res, { observed }) => fixtureReply(res, observed.prompt.endsWith('Read the attachment from before.')
    ? { text: 'I can read the steered file.', calls: [{ server: 'workspace', tool: 'read_file', args: { path: uploaded.file }, expect: 'Bring the Friday figures.' }] }
    : { text: 'Waiting.', hold: true, steer: 'accept' }));
  const srv = await withOpenAI(t, CODEX, url);
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4' } });
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const urlOf = `/chief/chats/${chat}`;
  const send = (text, attachments = []) => srv.api(`${urlOf}/messages`, { method: 'POST', body: { text, attachments } });
  assert.equal((await send('Prepare my figures.')).status, 201);
  uploaded = (await srv.api('/uploads?to=chief', { method: 'POST', raw: Buffer.from('Bring the Friday figures.'), headers: { 'X-File-Name': 'figures.txt' } })).data;
  const waiting = (await send('Use this attachment.', [uploaded])).data.queued[0];
  assert.equal((await srv.api(`${urlOf}/queued/${waiting.id}/steer`, { method: 'POST' })).status, 200);
  const idle = () => waitFor(async () => { const { data } = await srv.api(urlOf); return !data.busy && data; }, { what: 'the Chief to finish' });
  const steered = await idle();
  assert.deepEqual(steered.messages[1].steered.map(({ id, attachments }) => [id, attachments[0].file]), [[waiting.id, uploaded.file]]);
  assert.equal(steered.queued.length, 0);
  assert.equal(requests.length, 1);
  assert.equal((await send('Read the attachment from before.')).status, 201);
  assert.equal((await idle()).messages.at(-1).text, 'I can read the steered file.', fixtureError(srv, { id: '_chief' }));
});

test('a steered group attachment stays with the Codex turn that accepted it', async (t) => {
  const { requests, url } = await responses(t, (res) => fixtureReply(res, { text: 'Working.', hold: true, steer: 'accept' }));
  const srv = await withOpenAI(t, CODEX, url);
  const amber = await makeBot(srv, { name: 'Amber', model: 'codex:gpt-5.4' });
  const jade = await makeBot(srv, { name: 'Jade', model: 'sonnet' });
  const group = (await srv.api('/group-chats', { method: 'POST', body: { name: 'Reports', members: [amber.id, jade.id] } })).data;
  const urlOf = `/group-chats/${group.id}`;
  const send = (text, attachments = []) => srv.api(`${urlOf}/messages`, { method: 'POST', body: { text, attachments } });
  assert.equal((await send('@Amber Prepare the report.')).status, 201);
  await waitFor(() => requests.length === 1, { what: 'the first group turn to reach Codex' });
  const file = (await srv.api(`/uploads?to=group:${group.id}`, { method: 'POST', raw: Buffer.from('Group figures'), headers: { 'X-File-Name': 'figures.txt' } })).data;
  const waiting = (await send('@Amber Use the attached figures.', [file])).data;
  assert.deepEqual(waiting.waitsFor, [amber.id]);
  assert.equal((await srv.api(`${urlOf}/messages/${waiting.id}/steer`, { method: 'POST' })).status, 200);
  const chat = await waitFor(async () => {
    const { data } = await srv.api(`${urlOf}/chat`);
    return data.items.some((x) => x.type === 'reply') && !data.working.length && data;
  }, { what: 'the group reply to finish' });
  const [reply] = chat.items.filter((x) => x.type === 'reply');
  assert.equal(reply.run.result, 'I took the change into account.');
  assert.equal(reply.run.steered[0].attachments[0].name, file.name);
  assert.equal(requests.length, 1);
  assert.equal((await srv.api(`${urlOf}/messages/${waiting.id}`, { method: 'DELETE' })).status, 409);
});

test('a mixed group uses the pinned Codex binary for a reply and a pass beside Claude', { skip: !NATIVE && 'set BOT_DOT_NATIVE_CODEX to the pinned executable' }, async (t) => {
  const { requests, url } = await responses(t, (res, body, n) => nativeResponse(res, body, n, null,
    body.model === 'gpt-5.4' ? '@Pearl check the launch date.' : 'PASS'));
  const srv = await withOpenAI(t, NATIVE, url);
  const amber = await makeBot(srv, { name: 'Amber', model: 'codex:gpt-5.4' });
  const jade = await makeBot(srv, { name: 'Jade', model: 'codex:gpt-5.4-mini' });
  const pearl = await makeBot(srv, { name: 'Pearl', model: 'sonnet' });
  const group = (await srv.api('/group-chats', { method: 'POST', body: { name: 'Launch', members: [amber.id, jade.id, pearl.id] } })).data;
  const route = `/group-chats/${group.id}`;
  srv.reply('The launch is on Friday.');
  assert.equal((await srv.api(`${route}/messages`, { method: 'POST', body: { text: '@Amber @Jade check the launch.' } })).status, 201);
  const chat = await waitFor(async () => {
    const { data } = await srv.api(`${route}/chat`);
    return data.items.some(({ run }) => run?.botId === pearl.id && run.status === 'success') && data;
  }, { what: 'the Claude member’s handed-on reply' });
  assert.deepEqual(chat.items.filter(({ type }) => type === 'reply').map(({ run }) => [run.botId, run.result]), [
    [amber.id, '@Pearl check the launch date.'], [pearl.id, 'The launch is on Friday.'],
  ]);
  assert.deepEqual(requests.map(({ model }) => model), ['gpt-5.4', 'gpt-5.4-mini']);
});

test('the pinned Codex binary uses MCP for a bot and the Chief, and offers no tools to a short call', { skip: !NATIVE && 'set BOT_DOT_NATIVE_CODEX to the pinned executable' }, async (t) => {
  const text = 'Codex delivered this reply through botdot.';
  const { requests, url } = await responses(t, (res, body, n) => {
    const tool = !body.input.some((item) => item.type === 'function_call_output') && ({
      'gpt-5.4-mini': { namespace: 'mcp__self', name: 'list_jobs' },
      'gpt-5.3-codex': { namespace: 'mcp__botdot', name: 'list_bots' },
    })[body.model];
    nativeResponse(res, body, n, tool, text);
  });
  const srv = await withOpenAI(t, NATIVE, url);
  const amber = await makeBot(srv, { name: 'Amber', model: 'codex:gpt-5.4' });
  const jade = await makeBot(srv, { name: 'Jade', model: 'codex:gpt-5.4-mini' });
  const pearl = await makeBot(srv, { name: 'Pearl', model: 'sonnet' });
  srv.reply('A reply from Pearl.');
  const sent = await Promise.all([run(srv, amber, 'Amber request.'), run(srv, jade, 'Read your job list.'), run(srv, pearl, 'Pearl request.')]);
  const done = await Promise.all(sent.map(({ id }) => srv.finished(id)));
  assert.deepEqual(done.map(({ status, result }) => [status, result]), [
    ['success', text], ['success', text], ['success', 'A reply from Pearl.'],
  ], JSON.stringify(done.map(({ status, error }) => ({ status, error }))));
  assert.equal(done[1].steps.count, 1);
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.3-codex' } });
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  assert.equal((await srv.api(`/chief/chats/${chat}/messages`, { method: 'POST', body: { text: 'Who is on my team?' } })).status, 201);
  await waitFor(async () => (await srv.api(`/chief/chats/${chat}`)).data.messages.at(-1)?.text === text, { what: 'the pinned Codex Chief’s reply' });
  const outcome = requests.flatMap(({ input }) => input).find((item) => item.type === 'function_call_output');
  assert.match(JSON.stringify(outcome.output), /\[\]/); // the bot's real job list is empty
  const botList = requests.filter(({ model }) => model === 'gpt-5.3-codex').flatMap(({ input }) => input).find((item) => item.type === 'function_call_output');
  assert.match(JSON.stringify(botList.output), /Pearl/);
  await srv.api('/memory/settings', { method: 'PUT', body: { review: { model: 'codex:gpt-5.4-nano' } } });
  assert.equal((await srv.api('/memory/review/chief', { method: 'POST' })).status, 200);
  const helper = await waitFor(() => requests.find(({ model }) => model === 'gpt-5.4-nano'), { what: 'the pinned Codex tool-free call' });
  assert.deepEqual(helper.tools, []);
  for (const request of requests) {
    const offered = request.tools.map(({ name, tools }) => [name, tools?.map((t) => t.name).sort()]);
    const mapped = new Map(offered);
    assert.ok(offered.every(([name]) => name.startsWith('mcp__')), 'no native tools reach the model');
    if (request.model === 'gpt-5.3-codex') {
      assert.ok(mapped.get('mcp__botdot').includes('list_bots'));
      assert.ok(mapped.get('mcp__workspace').includes('read_skill'));
    } else if (request !== helper) {
      assert.ok(mapped.get('mcp__self').includes('list_jobs'));
      assert.ok(mapped.get('mcp__vault').includes('list_logins'));
    }
    assert.equal(request.auth, 'Bearer openai-test-key');
  }
});

test('the pinned Codex binary reads a steer in its active run while another bot keeps working', { skip: !NATIVE && 'set BOT_DOT_NATIVE_CODEX to the pinned executable' }, async (t) => {
  const firstModel = 'gpt-5.4';
  const secondModel = 'gpt-5.4-mini';
  const added = 'Use the Friday figures.';
  let releaseFirst, releaseSecond;
  const { requests, url } = await responses(t, (res, body, n) => {
    if (JSON.stringify(body.input).includes(added)) return nativeResponse(res, body, n, null, 'I used the Friday figures.');
    if (body.model === secondModel) { releaseSecond = () => nativeResponse(res, body, n, null, 'The other bot finished.'); return; }
    releaseFirst = () => nativeResponse(res, body, n, { namespace: 'mcp__self', name: 'list_jobs' }, '');
  });
  const srv = await withOpenAI(t, NATIVE, url);
  const amber = await makeBot(srv, { name: 'Amber', model: `codex:${firstModel}` });
  const jade = await makeBot(srv, { name: 'Jade', model: `codex:${secondModel}` });
  const [a, j] = await Promise.all([run(srv, amber, 'Prepare the report.'), run(srv, jade, 'Read the schedule.')]);
  await waitFor(() => releaseFirst && releaseSecond, { what: 'the two model requests to arrive' });
  const waiting = await run(srv, amber, added);
  const marked = await srv.api(`/bots/${amber.id}/queued/${waiting.id}/steer`, { method: 'POST' });
  assert.equal(marked.data.queued[0]?.steering, true);
  releaseFirst();
  const done = await srv.finished(a.id);
  assert.equal(done.result, 'I used the Friday figures.', done.error);
  assert.deepEqual(done.steered.map(({ id, text }) => [id, text]), [[waiting.id, added]]);
  assert.ok(requests.some((r) => r.model === firstModel && JSON.stringify(r.input).includes(added)));
  assert.equal((await srv.api(`/runs/${j.id}`)).data.status, 'running');
  releaseSecond();
  assert.equal((await srv.finished(j.id)).result, 'The other bot finished.');
  assert.ok(requests.filter((r) => r.model === secondModel).every((r) => !JSON.stringify(r.input).includes(added)));
});

test('the pinned Codex binary waits on the connected write’s HTTP stream', { skip: !NATIVE && 'set BOT_DOT_NATIVE_CODEX to the pinned executable' }, async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const { requests, url } = await responses(t, (res, body, n) => {
    const answered = body.input.some((item) => item.type === 'function_call_output');
    const tool = answered ? null : {
      namespace: 'mcp__connectors', name: 'connector_run',
      arguments: { app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: mail },
    };
    nativeResponse(res, body, n, tool, 'Sent once.');
  });
  const srv = await withOpenAI(t, NATIVE, url, { ...app.env, BOT_DOT_MCP_KEEPALIVE_MS: '25' });
  await app.connect(srv);
  const bot = await makeBot(srv, { name: 'Mailer', model: 'codex:gpt-5.4' });
  const sent = await run(srv, bot, 'Send Friday’s update.');
  const card = await cardFor(srv, (a) => a.runId === sent.id);
  assert.deepEqual(deliveredMail(app), []);
  assert.equal((await srv.api(`/runs/${sent.id}`)).data.waitingFor, 'ok');
  assert.equal((await answerCard(srv, card, true)).status, 200);
  assert.equal((await srv.finished(sent.id)).result, 'Sent once.');
  assert.deepEqual(deliveredMail(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
  assert.ok(requests.some(({ input }) => input.some((item) => item.type === 'function_call_output')));
});
