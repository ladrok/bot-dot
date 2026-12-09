const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { startServer, makeBot, waitFor, heldRun, self } = require('./helpers');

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

async function withOpenAI(t, bin, url) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), require('./run').SCRATCH_PREFIX));
  const config = path.join(dir, 'config');
  fs.mkdirSync(config);
  fs.writeFileSync(path.join(config, 'codex-api-key'), 'openai-test-key', { mode: 0o600 });
  const srv = await startServer({ dir, broker: BROKER, env: codexEnv(bin, url) });
  t.after(() => srv.stop());
  return srv;
}

test('two Codex bots and a Claude bot answer in their own chats when one Codex process is lost', async (t) => {
  const { requests, url } = await responses(t, (res) => res.end('data: {}\n\n'));
  const srv = await withOpenAI(t, CODEX, url);
  for (const setting of ['defaultModel', 'chiefModel']) {
    const change = await srv.api('/settings', { method: 'PUT', body: { [setting]: 'codex:gpt-5.4' } });
    assert.equal(change.status, 400, JSON.stringify(change.data));
  }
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
test('the pinned Codex binary reports an actual MCP call in the chat record', { skip: !NATIVE && 'set BOT_DOT_NATIVE_CODEX to the pinned executable' }, async (t) => {
  const text = 'Codex delivered this reply through botdot.';
  const { requests, url } = await responses(t, (res, body, n) => {
    const tool = body.model === 'gpt-5.4-mini' && !body.input.some((item) => item.type === 'function_call_output');
    const item = tool
      ? { id: `fc_${n}`, type: 'function_call', namespace: 'mcp__self', name: 'list_jobs', call_id: `call_${n}`, arguments: '{}', status: 'completed' }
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
  const outcome = requests.flatMap(({ input }) => input).find((item) => item.type === 'function_call_output');
  assert.match(JSON.stringify(outcome.output), /\[\]/); // the bot's real job list is empty
  for (const request of requests) {
    assert.ok(!request.tools.some(({ name }) => ['exec_command', 'view_image', 'apply_patch', 'create_goal'].includes(name)));
    assert.equal(request.auth, 'Bearer openai-test-key');
  }
});
