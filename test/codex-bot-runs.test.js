const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { startServer, makeBot, waitFor, heldRun, self, streamOf } = require('./helpers');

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

async function withOpenAI(t, bin, url, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), require('./run').SCRATCH_PREFIX));
  const config = path.join(dir, 'config');
  fs.mkdirSync(config);
  fs.writeFileSync(path.join(config, 'codex-api-key'), 'openai-test-key', { mode: 0o600 });
  const srv = await startServer({ dir, broker: BROKER, env: { ...codexEnv(bin, url), ...env } });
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
  const { requests, url } = await responses(t, (res) => {
    const calls = [
      { server: 'botdot', tool: 'list_bots', expectError: false },
      { server: 'botdot', tool: 'run_failed_job_again', args: { bot: 'any' }, expectError: true },
    ];
    res.end(`data: ${JSON.stringify({ fixture: { text: 'NOTHING', calls } })}\n\n`);
  });
  const srv = await withOpenAI(t, CODEX, url, { CLAUDE_BIN: '/nonexistent/claude', BOT_DOT_LOOK_ON_DEMAND: '1' });
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'codex:gpt-5.4' } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  const result = await srv.api('/chief/look', { method: 'POST' });
  assert.deepEqual(result.data, { looked: true, posted: false });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].toolsListed.botdot.sort(), ['get_bot', 'get_run', 'list_bots', 'list_runs', 'recall']);
  assert.deepEqual((await srv.api('/chief')).data.chats, []);
});

test('a Chief job explains that it needs a Claude model when the Chief uses Codex', async (t) => {
  const { requests, url } = await responses(t, (res) => res.end('data: {}\n\n'));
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
  assert.match(note.text, /This Chief of Staff task needs a Claude model\./);
  assert.deepEqual(requests, []);
  assert.deepEqual(srv.runs(), []);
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
    assert.deepEqual(found.tools, ['list_jobs']);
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

test('a Codex reply cut off by a server restart stays interrupted', async (t) => {
  const { requests, url } = await responses(t, (res) => res.end('data: {}\n\n'));
  const srv = await withOpenAI(t, CODEX, url);
  const bot = await makeBot(srv, { name: 'Writer', model: 'codex:gpt-5.4' });
  const workspace = path.join(srv.data, 'workspaces', bot.id);
  const first = await run(srv, bot, 'Draft the report.');
  await waitFor(() => fs.existsSync(path.join(workspace, 'codex-test.json')), { what: 'the first Codex reply to start' });
  await srv.stop();

  const restarted = await startServer({
    dir: srv.dir, broker: BROKER, env: { ...codexEnv(CODEX, url), BOT_DOT_RESTART_CARRY_ON: 'on' },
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

test('a message with a file in a Codex bot chat explains why the reply failed', async (t) => {
  const { requests, url } = await responses(t, (res) => res.end('data: {}\n\n'));
  const srv = await withOpenAI(t, CODEX, url);
  const bot = await makeBot(srv, { name: 'Reader', model: 'codex:gpt-5.4' });
  const upload = await srv.api(`/uploads?to=bot:${bot.id}`, {
    method: 'POST', raw: Buffer.from('Friday is free.'), headers: { 'X-File-Name': 'notes.txt' },
  });
  assert.ok(upload.data.file, JSON.stringify(upload.data));
  const sent = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { attachments: [upload.data] } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const failed = await srv.finished(sent.data.id);
  assert.equal(failed.status, 'error');
  assert.equal(failed.error, 'Codex can’t read attached files yet.');
  assert.equal(failed.attachments[0].name, 'notes.txt');
  assert.deepEqual(requests, []);
  assert.deepEqual(srv.runs(), []);
});

test('teammate and Chief requests to a Codex bot fail without starting a backend or taking its notes', async (t) => {
  const { requests, url } = await responses(t, (res) => res.end('data: {}\n\n'));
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
  const wakeFinished = await srv.finished(wake.id);
  const asked = await self(srv, token, 'message', { to: target.id, message: 'What time works?', priority: true });
  assert.equal(asked.data.delivered, 'started');
  const teammate = await findRun((r) => r.fromBot?.id === sender.id);
  const teammateFinished = await srv.finished(teammate.id);
  const chief = await srv.asChief(`/bots/${target.id}/run`, { method: 'POST', body: { prompt: 'Check the schedule.' } });
  assert.equal(chief.status, 201, JSON.stringify(chief.data));
  assert.equal(chief.data.startedBy, 'chief');
  for (const failed of [wakeFinished, teammateFinished, await srv.finished(chief.data.id)]) {
    assert.equal(failed.status, 'error');
    assert.equal(failed.error, 'Codex is available for messages in a bot’s own chat.');
  }
  const inbox = await srv.api(`/bots/${target.id}/inbox`);
  assert.deepEqual(inbox.data.map((entry) => entry.text), [note]);
  const workspace = path.join(srv.data, 'workspaces', target.id);
  assert.ok(!fs.existsSync(path.join(workspace, 'codex-test.json')));
  assert.deepEqual(requests, []);
  assert.deepEqual(srv.runs().map((r) => r.n), [rec.n]);
  srv.release(rec);
  await srv.finished(pending.id);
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

const NATIVE = process.env.BOT_DOT_NATIVE_CODEX;
test('the pinned Codex binary uses MCP for a bot and the Chief, and offers no tools to a short call', { skip: !NATIVE && 'set BOT_DOT_NATIVE_CODEX to the pinned executable' }, async (t) => {
  const text = 'Codex delivered this reply through botdot.';
  const { requests, url } = await responses(t, (res, body, n) => {
    const tool = !body.input.some((item) => item.type === 'function_call_output') && ({
      'gpt-5.4-mini': { namespace: 'mcp__self', name: 'list_jobs' },
      'gpt-5.3-codex': { namespace: 'mcp__botdot', name: 'list_bots' },
    })[body.model];
    const item = tool
      ? { id: `fc_${n}`, type: 'function_call', ...tool, call_id: `call_${n}`, arguments: '{}', status: 'completed' }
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
    if (request.model === 'gpt-5.3-codex') assert.deepEqual(offered, [['mcp__botdot', ['list_bots', 'models_in_use', 'run_bot', 'wait_for_run']]]);
    else if (request !== helper) assert.deepEqual(offered, [['mcp__self', ['list_jobs']]]);
    assert.equal(request.auth, 'Bearer openai-test-key');
  }
});
