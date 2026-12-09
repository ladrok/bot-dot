const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { startServer, makeBot, waitFor } = require('./helpers');
const { turnOn, call } = require('./call-helpers');

const planInstalled = fs.existsSync(path.join(__dirname, '../lib/chatgpt-plan.js'));
const model = 'fixture-plan-model';

test('a local plan needs express consent for background jobs and looks, including after withdrawal', { skip: !planInstalled && 'requires the ChatGPT plan connection from #2172' }, async (t) => {
  const requests = [];
  let limited = false;
  const upstream = http.createServer(async (req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ models: [{ slug: model, visibility: 'list', display_name: 'Test model' }] }));
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    if (body.observed) requests.push({ ...body, auth: req.headers.authorization });
    const fixture = { text: 'The report is ready.', hold: body.observed?.prompt === 'Keep working until released.' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const event = limited ? { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }
      : { type: 'response.completed', response: { status: 'completed' }, fixture };
    res.end(`data: ${JSON.stringify(event)}\n\n`);
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => { upstream.closeAllConnections(); return new Promise((resolve) => upstream.close(resolve)); });

  // Start with an already connected test registration. Sign-in itself is exercised by chatgpt-sign-in.test.js.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), require('./run').SCRATCH_PREFIX));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const id = '94c87eb6-274d-4c7f-a75b-3090fec599ae';
  const config = path.join(dir, 'config');
  fs.mkdirSync(config);
  fs.writeFileSync(path.join(config, 'chatgpt-plan.json'), JSON.stringify({ hostId: 'urn:uuid:' + id, connections: {
    [id]: { id, status: 'ready', access: 'test-plan-access', models: [{ id: model, name: 'Test model' }], background: false },
  } }), { mode: 0o600 });
  const srv = await startServer({ dir, env: {
    BOT_DOT_REACH: 'local', BOT_DOT_TEST_CHATGPT_URL: `http://127.0.0.1:${upstream.address().port}`, BOT_DOT_LOOK_ON_DEMAND: '1',
    BOT_DOT_WAKE_GATE: 'on', BOT_DOT_RUNS_MAX: '1', BOT_DOT_CHIEF_JOBS_EVERY_MS: '100', CODEX_BIN: path.join(__dirname, 'fixtures', 'fake-codex.js'),
  } });
  t.after(() => srv.stop());
  const selection = `chatgpt:${id}:${model}`;
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: selection, defaultModel: selection } })).status, 200);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  const bot = await makeBot(srv, { name: 'Report bot', model: selection });
  const jobs = `/bots/${bot.id}/jobs`;
  const added = await srv.api(jobs, { method: 'POST', body: { name: 'Report', kind: 'ai', cron: '* * * * *', prompt: 'Check the report.', notify: 'always' } });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const job = added.data;
  const key = await turnOn(srv, bot, job);
  const consent = (body) => srv.api('/setup/chatgpt/' + id, { method: 'PUT', body });
  const look = () => srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const scheduled = (n) => waitFor(async () => {
    const { data } = await srv.api(`/runs?botId=${bot.id}`);
    const runs = data.filter((r) => r.jobId === job.id && r.trigger === 'schedule' && r.status !== 'running');
    return runs.length === n && runs[0];
  }, { what: `scheduled job ${n} to finish` });
  const runNow = async () => {
    const r = await srv.api(`${jobs}/${job.id}/run`, { method: 'POST' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const finished = await srv.finished(r.data.run.id);
    assert.equal(finished.result, 'The report is ready.', finished.error);
    return finished;
  };

  assert.equal((await consent({})).status, 400);
  await srv.tick();
  assert.match((await scheduled(1)).error, /Allow background work/);
  assert.equal((await look()).data.looked, false);
  assert.equal(requests.length, 0);
  assert.equal((await runNow()).status, 'success');

  assert.equal((await consent({ background: true })).data.background, true);
  await srv.tick();
  assert.equal((await scheduled(2)).status, 'success');
  assert.equal((await look()).data.posted, true);
  assert.equal(requests.length, 3);
  const outside = await call(srv, bot, job, key, { body: 'Outside inputs should never reach the plan.' });
  assert.equal(outside.status, 409, JSON.stringify(outside.data));
  assert.match(outside.data.error, /outside calls cannot use ChatGPT plans/);

  const ownerTurn = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Keep working until released.' } });
  assert.equal(ownerTurn.status, 201, JSON.stringify(ownerTurn.data));
  await waitFor(() => requests.length === 4, { what: 'the owner’s Codex turn to be in progress' });
  await srv.tick(); // the next scheduled job waits behind the owner's turn
  assert.equal((await consent({ background: false })).data.background, false);
  fs.writeFileSync(path.join(srv.data, 'workspaces', bot.id, 'codex-finish'), '');
  assert.equal((await srv.finished(ownerTurn.data.id)).status, 'success');
  assert.match((await scheduled(3)).error, /Allow background work/);
  assert.equal((await look()).data.looked, false);
  assert.equal(requests.length, 4);
  assert.equal((await runNow()).status, 'success');
  assert.deepEqual(requests.map((r) => [r.auth, r.model]), Array(5).fill(['Bearer test-plan-access', model]));

  limited = true;
  const limitedRun = (await srv.api(`${jobs}/${job.id}/run`, { method: 'POST' })).data.run;
  assert.equal((await srv.finished(limitedRun.id)).status, 'error');
  assert.equal((await srv.api('/setup/chatgpt')).data.connections[0].status, 'held');
  assert.equal((await srv.api(`${jobs}/${job.id}/run`, { method: 'POST' })).data.queued, true);
  await srv.tick();
  assert.equal((await srv.api(jobs)).data.find((j) => j.id === job.id).last.status, 'missed');
  assert.equal(requests.length, 6);
  const other = await makeBot(srv, { name: 'Other bot', model: 'sonnet' });
  const independent = (await srv.api(`/bots/${other.id}/run`, { method: 'POST', body: { prompt: 'Work while the plan waits.' } })).data;
  assert.equal((await srv.finished(independent.id)).status, 'success');
  assert.equal(requests.length, 6);

  limited = false;
  assert.equal((await srv.api(`/setup/chatgpt/${id}/check`, { method: 'POST' })).data.status, 'ready');
  await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.some((r) => r.jobId === job.id && r.trigger === 'manual' && r.status === 'success' && r.startedAt > limitedRun.startedAt), { what: 'the owner’s held job to finish' });
  assert.equal(requests.length, 7);

  await t.test('a one-time Chief job waits for consent and runs once when it is allowed', async () => {
    const at = Date.now() + 2000;
    const created = await srv.api('/chief/jobs', {
      method: 'POST', body: { name: 'One report', task: 'Prepare the one-time report.', at: new Date(at).toISOString() },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const { id: chiefJobId } = created.data;
    const report = async () => {
      const { data: { chats } } = await srv.api('/chief');
      for (const chat of chats) {
        const { data: { messages } } = await srv.api(`/chief/chats/${chat.id}`);
        const found = messages.find((message) => message.job?.id === chiefJobId);
        if (found) return found;
      }
      return null;
    };
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, at - Date.now()) + 500));
    assert.equal((await srv.api('/chief/jobs')).data.jobs[0]?.id, chiefJobId);
    assert.equal(await report(), null);
    assert.equal(requests.length, 7);
    assert.equal((await consent({ background: true })).data.background, true);
    assert.equal((await waitFor(report, { what: 'the one-time Chief job to report' })).text, 'The report is ready.');
    assert.deepEqual((await srv.api('/chief/jobs')).data.jobs, []);
    assert.equal(requests.filter(({ observed }) => observed.prompt.includes('Prepare the one-time report.')).length, 1);
  });
});
