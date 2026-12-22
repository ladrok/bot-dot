// The Chief of Staff, groups, shared rooms and scheduled jobs on the account's Google connection (ADR 358), next to Claude, Codex and Vibe.
// The real pinned `agy` runs against a fake Gemini server; Codex, Vibe and Claude are the stand-ins of their own tests. Nothing here
// reaches Google or needs a Google account (only `agy --login` is a stand-in). Run with BOT_DOT_NATIVE_AGY=<antigravity>, or
// BOT_DOT_AGY_FETCH=1 to download the pinned release.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { startServer, makeBot, waitFor } = require('./helpers');
const { gateway } = require('./fixtures/fake-gemini-gateway');
const { agyBinary } = require('./fixtures/agy-binary');
const { useTool, resultOf } = require('./fixtures/agy-pilot');
const { wrapper } = require('./fixtures/agy-account');

const BROKER = process.env.BOT_DOT_TEST_AGY_BROKER === '1'; // as in CI: botdot under the Linux privilege broker, each bot's run as its own user
const { mistralProvider, modelId: vibeModel, first: mistralKey, answer: vibeAnswer } = require('./fixtures/mistral-api-key');

const GOOD = 'GOOD-CODE-1234';
const MODEL = 'agy:google:agy-fixture';
const GOOGLE = 'Google member answered.';
const CODEX = path.join(__dirname, 'fixtures', 'fake-codex.js');
const VIBE = path.join(__dirname, 'fixtures', 'fake-vibe-app-server.js');
const room = { id: 'r1', name: 'Garden club' };
const headers = { 'X-Botdot-Room': '1' };

// A Codex stand-in's model server: every answer is `text`.
async function responses(t, text) {
  const requests = [];
  const openai = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests.push(JSON.parse(raw));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ fixture: { text } })}\n\n`);
  });
  openai.listen(0, '127.0.0.1');
  await once(openai, 'listening');
  t.after(() => { openai.closeAllConnections(); return new Promise((resolve) => openai.close(resolve)); });
  return { requests, url: `http://127.0.0.1:${openai.address().port}/v1/responses` };
}

// One account with all four connections: Claude (the stand-in), Codex (a project key), Vibe (a Mistral key) and Google (the sign-in, with a
// fake model server behind `agy`). `mode.respond(call)` is what the Google model does for a turn; `claude: false` leaves Claude signed out.
async function account(t, { env = {}, claude = true, others = true } = {}) {
  const found = await agyBinary();
  if (found.skip) return t.skip(found.skip) ?? null;
  const mode = { respond: null };
  const gw = await gateway({
    models: ['agy-fixture', 'agy-other'],
    respond: async (call) => {
      if (call.text.includes('Reply with OK.')) { call.send([{ text: 'OK' }]); return call.end(); }
      // agy's own title request offers only its inert tools: no turn of ours.
      if (call.names.every((name) => ['manage_task', 'list_resources', 'read_resource'].includes(name))) { call.send([{ text: 'Chat' }]); return call.end(); }
      if (mode.respond) return mode.respond(call);
      call.send([{ text: GOOGLE }]);
      call.end();
    },
  });
  t.after(() => gw.close());
  const codexProvider = others ? await responses(t, 'Codex member answered.') : null;
  const mistral = others ? await mistralProvider() : null;
  if (mistral) t.after(() => mistral.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), require('./run').SCRATCH_PREFIX));
  fs.mkdirSync(path.join(dir, 'config'));
  if (others) fs.writeFileSync(path.join(dir, 'config', 'codex-api-key'), 'openai-test-key', { mode: 0o600 });
  const wrap = wrapper(t, found.bin);
  const runtime = {
    AGY_BIN: wrap.bin, BOT_DOT_AGY_TEST_GATEWAY: gw.url,
    ...(others ? { CODEX_BIN: CODEX, BOT_DOT_TEST_OPENAI_URL: codexProvider.url, BOT_DOT_VIBE_ENABLED: '1', VIBE_APP_SERVER_BIN: VIBE, BOT_DOT_TEST_MISTRAL_URL: mistral.url } : {}),
    ...(claude ? { CLAUDE_CODE_OAUTH_TOKEN: 'claude-test-token' } : { CLAUDE_BIN: '/nonexistent/claude', CLAUDE_CODE_OAUTH_TOKEN: '' }),
    ...env,
  };
  const srv = await startServer({ dir, broker: BROKER, env: runtime });
  t.after(() => srv.stop());
  const started = await srv.api('/setup/agy-google/login', { method: 'POST' });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  const signed = await srv.api('/setup/agy-google/login/paste', { method: 'POST', body: { code: GOOD } });
  assert.equal(signed.status, 200, JSON.stringify(signed.data));
  if (others) assert.equal((await srv.api('/setup/mistral-api-key', { method: 'PUT', body: { key: mistralKey } })).status, 200);
  const bots = {};
  const make = async (name, model) => { bots[name] = await makeBot(srv, { name: `${name} member`, model }); return bots[name]; };
  return { srv, gw, mode, mistral, codexProvider, bots, make, runtime, dir };
}

const finished = (srv, botId, pick = () => true) => waitFor(async () => (await srv.api(`/runs?botId=${botId}`)).data.find((run) => pick(run) && !['queued', 'running'].includes(run.status)), { what: 'a run to finish' });
const chiefReply = async (srv, text) => {
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const route = `/chief/chats/${chat}`;
  const sent = await srv.api(`${route}/messages`, { method: 'POST', body: { text } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  return waitFor(async () => (await srv.api(route)).data.messages.find((message) => message.role === 'chief' && !message.pending), { what: 'the Chief\'s reply', timeout: 60_000 });
};

test('the Chief replies on a Google model with its own tools, and Claude is never started', { timeout: 120_000 }, async (t) => {
  const a = await account(t, { others: false });
  if (!a) return;
  const { srv, gw, mode } = a;
  const bot = await a.make('Scout', MODEL);
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: MODEL } })).status, 200);
  let seen = null;
  mode.respond = async (call) => {
    if (!call.response) call.send([useTool(call, 'botdot', 'list_bots')]);
    else { seen = resultOf(call); call.send([{ text: 'The Chief on Google sees Scout.' }]); }
    call.end();
  };
  const reply = await chiefReply(srv, 'CHIEF_ON_GOOGLE: which bots do I have?');
  assert.equal(reply.text, 'The Chief on Google sees Scout.', reply.error);
  assert.ok(seen && seen.includes(bot.id), `the tool's result reached the model: ${seen}`);
  const turn = gw.turns().find((r) => r.text.includes('CHIEF_ON_GOOGLE'));
  assert.ok(turn, 'the owner\'s message reached the model');
  assert.ok(turn.text.includes('the Chief of Staff in botdot'), 'the Chief\'s own instructions');
  // The Chief's tool set, not a bot's: botdot's server only, and nothing of a bot's own (no workspace of a bot, no Vault, no computer).
  assert.ok(turn.names.some((name) => name.startsWith('mcp_botdot_')) || /botdot.*list_bots/s.test(turn.text), 'its tools are botdot\'s');
  assert.ok(!turn.names.some((name) => /^mcp_(self|vault|computer)_/.test(name)));
  assert.deepEqual(srv.runs(), [], 'Claude was not started');
});

test('the Chief delegates to a bot on another connection and waits only for the run it started', { timeout: 120_000 }, async (t) => {
  const a = await account(t, { others: false });
  if (!a) return;
  const { srv, mode } = a;
  const scout = await a.make('Scout', 'sonnet');
  srv.reply('Friday is sunny.');
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: MODEL } })).status, 200);
  let step = 0;
  let runId = null;
  mode.respond = async (call) => {
    if (call.text.includes('Check the forecast.') && !call.text.includes('CHIEF_DELEGATES')) { call.send([{ text: 'unexpected' }]); return call.end(); }
    if (!call.response) call.send([useTool(call, 'botdot', 'run_bot', { id: scout.id, prompt: 'Check the forecast.' })]);
    else if (step++ === 0) {
      runId = /\\"id\\":\\"([^\\"]+)\\"/.exec(resultOf(call))?.[1];
      call.send([useTool(call, 'botdot', 'wait_for_run', { runId })]);
    } else call.send([{ text: 'Scout found that Friday is sunny.' }]);
    call.end();
  };
  const reply = await chiefReply(srv, 'CHIEF_DELEGATES: ask Scout for the forecast.');
  assert.equal(reply.text, 'Scout found that Friday is sunny.', reply.error);
  // The run it started is the one it waited for, on Claude, and the Chief's reply links it (a run the Chief read is not listed in the bot's chat).
  assert.ok(runId, 'run_bot answered with the run');
  const started = (await srv.api(`/runs/${runId}`)).data;
  assert.equal(started.botId, scout.id);
  assert.equal(started.result, 'Friday is sunny.');
  assert.equal(srv.runs().length, 1, 'Claude ran the bot once, and never the Chief');
  assert.equal(reply.actions.find((action) => action.runId)?.runId, runId);
});

test('a Chief look on a Google model has botdot\'s reading tools only', { timeout: 120_000 }, async (t) => {
  const a = await account(t, { others: false, env: { BOT_DOT_LOOK_ON_DEMAND: '1' } });
  if (!a) return;
  const { srv, gw, mode } = a;
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: MODEL } })).status, 200);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  mode.respond = async (call) => { call.send([{ text: 'NOTHING' }]); call.end(); };
  const result = await srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  assert.deepEqual(result.data, { looked: true, posted: false }, JSON.stringify(result.data));
  const turn = gw.turns().find((r) => r.names.some((name) => name.startsWith('mcp_botdot_')));
  assert.ok(turn, 'the look had botdot\'s tools');
  const tools = turn.names.filter((name) => name.startsWith('mcp_botdot_'));
  assert.ok(tools.length > 0 && !tools.some((name) => /run_bot|create_bot|update_bot|delete_bot|add_job|remember/.test(name)), `reading tools only: ${tools}`);
  assert.deepEqual(srv.runs(), []);
});

test('a scheduled job on a Google model delivers its report, and its failure is said once and not at night', { timeout: 120_000 }, async (t) => {
  const a = await account(t, { others: false });
  if (!a) return;
  const { srv, mode } = a;
  const bot = await a.make('Reporter', MODEL);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  mode.respond = async (call) => { call.send([{ text: 'The scheduled report is complete.' }]); call.end(); };
  const jobs = `/bots/${bot.id}/jobs`;
  const ok = (await srv.api(jobs, { method: 'POST', body: { name: 'Scheduled check', kind: 'ai', cron: '* * * * *', prompt: 'GOOGLE_JOB: check the schedule.', notify: 'always' } })).data;
  await srv.tick();
  const done = await finished(srv, bot.id, (run) => run.jobId === ok.id);
  assert.equal(done.status, 'success', done.error);
  assert.equal(done.result, 'The scheduled report is complete.');
  assert.equal(done.reporting, 'delivered');
  assert.equal(done.model, MODEL);
  await srv.api(`${jobs}/${ok.id}`, { method: 'PUT', body: { enabled: false } });

  // A failing job: the first failure waits through quiet hours, the next is quiet; once the night is over the first is delivered, once.
  const hour = new Date().getUTCHours();
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: hour, end: (hour + 2) % 24, timeZone: 'UTC' } });
  mode.respond = async (call) => call.fail(400, 'The request was refused.');
  const failing = (await srv.api(jobs, { method: 'POST', body: { name: 'Failing check', kind: 'ai', cron: '* * * * *', prompt: 'GOOGLE_FAILING: check.' } })).data;
  const errors = (n) => waitFor(async () => {
    const list = (await srv.api(`/runs?botId=${bot.id}`)).data.filter((run) => run.jobId === failing.id && run.status === 'error');
    return list.length === n && list;
  }, { what: `failure ${n}`, timeout: 90_000 });
  await srv.tick();
  const [first] = await errors(1);
  assert.equal(first.reporting, 'held');
  assert.equal(first.error, "Something went wrong and I couldn't finish.");
  await srv.tick();
  const [second] = await errors(2);
  assert.notEqual(first.id, second.id);
  assert.equal(second.reporting, 'quiet');
  await srv.api(`${jobs}/${failing.id}`, { method: 'PUT', body: { enabled: false } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  await srv.tick();
  assert.equal((await srv.api(`/runs/${first.id}`)).data.reporting, 'delivered');
  assert.equal((await srv.api(`/runs/${second.id}`)).data.reporting, 'quiet');
});

test('Claude, Codex, Vibe and Google members answer in one group', { timeout: 180_000 }, async (t) => {
  const a = await account(t);
  if (!a) return;
  const { srv, codexProvider, mistral, gw } = a;
  const members = [await a.make('Claude', 'sonnet'), await a.make('Codex', 'codex:gpt-5.4-mini'), await a.make('Vibe', vibeModel), await a.make('Google', MODEL)];
  srv.reply('Claude member answered.');
  const group = await srv.api('/group-chats', { method: 'POST', body: { name: 'Mixed team', members: members.map((m) => m.id) } });
  assert.equal(group.status, 201, JSON.stringify(group.data));
  const sent = await srv.api(`/group-chats/${group.data.id}/messages`, { method: 'POST', body: { text: '@all MIXED_GROUP: what did you find?' } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const runs = await waitFor(async () => {
    const { data } = await srv.api(`/runs?group=${group.data.id}`);
    return data.length >= 4 && data.every((run) => !['queued', 'running'].includes(run.status)) && data;
  }, { what: 'the four group replies', timeout: 150_000 });
  const result = (member) => runs.find((run) => run.botId === member.id);
  assert.equal(result(members[0]).result, 'Claude member answered.');
  assert.equal(result(members[1]).result, 'Codex member answered.');
  assert.equal(result(members[2]).result, vibeAnswer);
  assert.equal(result(members[3]).result, GOOGLE);
  assert.ok(runs.every((run) => run.status === 'success'), JSON.stringify(runs.map((run) => [run.botId, run.status, run.error])));
  assert.equal(result(members[3]).model, MODEL);
  // Each member's model was asked for the owner's message, and only its own.
  assert.equal(gw.turns().filter((r) => r.text.includes('MIXED_GROUP')).length, 1);
  assert.equal(codexProvider.requests.filter((r) => String(r.observed?.prompt).includes('MIXED_GROUP')).length, 1);
  assert.equal(mistral.requests.filter((r) => r.body?.messages?.some((m) => String(m.content).includes('MIXED_GROUP'))).length, 1);
  assert.equal(srv.runs().filter((r) => JSON.stringify(r).includes('MIXED_GROUP')).length, 1);
});

test('members that name each other hand the work on across connections until twelve replies, and one Stop ends a Google turn with the rest', { timeout: 240_000 }, async (t) => {
  const a = await account(t, { others: false });
  if (!a) return;
  const { srv, gw, mode } = a;
  const google = await a.make('Google', MODEL);
  const claude = await a.make('Claude', 'sonnet');
  srv.reply('@Google member please continue the work.');
  mode.respond = async (call) => { call.send([{ text: '@Claude member your turn.' }]); call.end(); };
  const group = await srv.api('/group-chats', { method: 'POST', body: { name: 'Hand-off team', members: [google.id, claude.id] } });
  assert.equal(group.status, 201);
  const sent = await srv.api(`/group-chats/${group.data.id}/messages`, { method: 'POST', body: { text: '@Google member HAND_ON: start the work.' } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const all = await waitFor(async () => {
    const { data } = await srv.api(`/runs?group=${group.data.id}`);
    return data.length >= 12 && data.every((run) => !['queued', 'running'].includes(run.status)) && data;
  }, { what: 'twelve replies', timeout: 220_000 });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal((await srv.api(`/runs?group=${group.data.id}`)).data.length, 12, 'the line stops after twelve replies without the owner');
  assert.ok(all.some((run) => run.botId === google.id) && all.some((run) => run.botId === claude.id));
  assert.ok(gw.turns().filter((r) => r.text.includes('HAND_ON') || r.text.includes('Hand-off team')).length >= 6);

  // One Stop for all: a Google turn that waits and a Claude turn that waits end together, and say who ended them.
  const solo = await srv.api('/group-chats', { method: 'POST', body: { name: 'Waiting team', members: [google.id, claude.id] } });
  let closed = false;
  mode.respond = async (call) => { call.res.once('close', () => { closed = true; }); while (!call.closed) await new Promise((resolve) => setTimeout(resolve, 50)); };
  srv.hold();
  const said = await srv.api(`/group-chats/${solo.data.id}/messages`, { method: 'POST', body: { text: '@all STOP_ALL: check the fixtures.' } });
  assert.equal(said.status, 201);
  await waitFor(() => gw.turns().some((r) => r.text.includes('STOP_ALL')), { what: 'the Google turn to wait for its model' });
  const running = (await srv.api(`/runs?group=${solo.data.id}`)).data;
  assert.equal(running.length, 2);
  assert.ok(running.every((run) => run.status === 'running'));
  const stopped = await srv.api(`/group-chats/${solo.data.id}/stop`, { method: 'POST' });
  assert.deepEqual(stopped.data, { ok: true, stopped: 2, dropped: 0 });
  const ended = await Promise.all(running.map((run) => srv.finished(run.id)));
  assert.ok(ended.every((run) => run.status === 'stopped' && run.endedBy === 'owner'), JSON.stringify(ended.map((run) => [run.status, run.endedBy])));
  await waitFor(() => closed, { what: 'the Stop to release the model request' });
});

test('in a shared room the owner\'s mention is a Google run with its tools on cards, and nobody else\'s turn is a call to Google', { timeout: 180_000 }, async (t) => {
  const a = await account(t, { others: false });
  if (!a) return;
  const { srv, gw, mode } = a;
  const bot = await makeBot(srv, { name: 'Scout', model: MODEL, allowedTools: ['Read', 'Write'], computer: 'none', rooms: { whoMayMention: 'anyone' } });
  mode.respond = async (call) => {
    if (!call.response) call.send([useTool(call, 'workspace', 'write_file', { path: 'garden.txt', text: 'Plant carrots.' })]);
    else call.send([{ text: 'The garden note is ready.' }]);
    call.end();
  };
  assert.equal((await srv.api('/room-sync', { method: 'POST', headers, body: { rooms: [{ ...room, bots: [bot.id] }] } })).status, 200);
  const sent = await srv.api('/room-turn', { method: 'POST', headers, body: { bot: bot.id, room, messages: [{ account: 'tester', name: 'Owner', bot: false, text: '@Scout make a garden note' }] } });
  assert.equal(sent.status, 202, JSON.stringify(sent.data));
  const card = (kind) => waitFor(async () => (await srv.api('/asks?room-tool=1&room-post=1')).data.find((item) => item.kind === kind && item.botId === bot.id), { what: kind, timeout: 60_000 });
  const names = async () => (await srv.api(`/bots/${bot.id}/workspace`)).data.entries.map((file) => file.name);
  const tool = await card('room-tool');
  assert.ok(tool.rows.some((row) => row.value === 'garden.txt'));
  assert.ok(!(await names()).includes('garden.txt'), 'nothing is written before the owner says yes');
  assert.equal((await srv.api(`/asks/${tool.id}`, { method: 'POST', body: { yes: true } })).status, 200);
  const reply = await card('room-post');
  assert.ok((await names()).includes('garden.txt'));
  const collect = () => srv.api('/room-sync', { method: 'POST', headers, body: { rooms: [{ ...room, bots: [bot.id] }] } });
  assert.deepEqual((await collect()).data.posts, []);
  assert.equal((await srv.api(`/asks/${reply.id}`, { method: 'POST', body: { yes: true } })).status, 200);
  assert.equal((await collect()).data.posts[0].text, 'The garden note is ready.');

  // Someone else's mention is not the owner's work: it is one short call, and it is not made to Google.
  const before = gw.turns().length;
  const asked = await srv.api('/room-turn', { method: 'POST', headers, body: { bot: bot.id, room, messages: [{ account: 'visitor', name: 'Visitor', bot: false, text: '@Scout what grows in shade? OTHERS_ROOM' }] } });
  assert.equal(asked.status, 503, JSON.stringify(asked.data));
  assert.equal(asked.data.error, "A bot's answer in a shared room can't run on your Google sign-in. It needs another connection in Models.");
  assert.equal(gw.turns().length, before);
  assert.ok(!gw.requests.some((r) => r.text.includes('OTHERS_ROOM')));
});

test('botdot\'s short background calls never go to Google: another connection takes them, and without one each says what it needs', { timeout: 240_000 }, async (t) => {
  const a = await account(t, { env: { BOT_DOT_GROUP_ROUTER: 'on' } });
  if (!a) return;
  const { srv, gw } = a;
  const left = await a.make('Left', MODEL);
  const right = await a.make('Right', MODEL);
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { defaultModel: MODEL } })).status, 200);
  const group = await srv.api('/group-chats', { method: 'POST', body: { name: 'Two on Google', members: [left.id, right.id] } });
  assert.equal(group.status, 201);
  // Claude works: the router's question (who a group message is for) goes to it, never to Google, and only the member it picked answers.
  fs.writeFileSync(path.join(srv.out, 'route.txt'), '{"members":[2]}');
  const sent = await srv.api(`/group-chats/${group.data.id}/messages`, { method: 'POST', body: { text: 'BACKGROUND_ROUTER: which of you has the numbers?' } });
  assert.equal(sent.status, 201);
  const asked = await waitFor(() => fs.readdirSync(srv.out).filter((f) => /^route-.*\.txt$/.test(f)).map((f) => fs.readFileSync(path.join(srv.out, f), 'utf8')).find((q) => q.includes('BACKGROUND_ROUTER')), { what: 'the router\'s question to Claude' });
  assert.ok(asked.includes('Right member'));
  const runs = await waitFor(async () => { const { data } = await srv.api(`/runs?group=${group.data.id}`); return data.some((run) => run.status === 'success') && data; }, { what: 'the picked member\'s reply', timeout: 120_000 });
  assert.deepEqual(runs.map((run) => run.botId), [right.id]);
  assert.equal(runs[0].model, MODEL);
  assert.ok(!gw.requests.some((r) => r.text.includes('You route messages')), 'the router never reached Google');
  assert.equal(gw.turns().filter((r) => r.text.includes('BACKGROUND_ROUTER')).length, 1, 'Google had the picked member\'s turn only');

  // Google is the only connection that works: the features that need a short call say which connection they need, and call nothing.
  const only = await account(t, { claude: false, others: false, env: { BOT_DOT_GROUP_ROUTER: 'on', BOT_DOT_GROUP_NOTES: 'on', BOT_DOT_WAKE_GATE: 'on' } });
  if (!only) return;
  assert.equal((await only.srv.api('/settings', { method: 'PUT', body: { defaultModel: MODEL } })).status, 200);
  // Once botdot has checked Claude's sign-in and found none.
  const list = await waitFor(async () => { const { data } = await only.srv.api('/settings/models-in-use'); return data.background?.some((item) => item.needs) && data; }, { what: 'the background calls to say what they need' });
  const sentence = (what) => list.background.find((item) => item.for === what)?.needs;
  assert.equal(sentence('Who a group message is for'), "Choosing who answers a group message can't run on your Google sign-in. It needs another connection in Models.");
  assert.equal(sentence("A group's notes"), "A group's notes can't run on your Google sign-in. It needs another connection in Models.");
  assert.equal(sentence('Whether a note needs a run (the wake gate)'), "Checking whether a note or a call needs a run can't run on your Google sign-in. It needs another connection in Models.");
  assert.equal(sentence('What a message to a busy bot is'), "Sorting a message to a busy bot can't run on your Google sign-in. It needs another connection in Models.");
  // The group goes on without the router (every member gets the turn), and no short call reached the model.
  const one = await only.make('One', MODEL);
  const two = await only.make('Two', MODEL);
  const team = await only.srv.api('/group-chats', { method: 'POST', body: { name: 'Only Google', members: [one.id, two.id] } });
  const said = await only.srv.api(`/group-chats/${team.data.id}/messages`, { method: 'POST', body: { text: 'NO_ROUTER: both of you answer.' } });
  assert.equal(said.status, 201);
  await waitFor(async () => (await only.srv.api(`/runs?group=${team.data.id}`)).data.filter((run) => run.status === 'success').length === 2, { what: 'both members', timeout: 120_000 });
  for (const request of only.gw.turns()) assert.ok(!/group message is for/i.test(request.text));
  assert.deepEqual(only.srv.runs(), []);
});

test('a bot\'s side question and a memory run are single calls: they are not run on Google', { timeout: 120_000 }, async (t) => {
  const a = await account(t, { others: false });
  if (!a) return;
  const { srv, gw, mode } = a;
  const bot = await a.make('Busy', MODEL);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  mode.respond = async (call) => {
    if (call.text.includes('SIDE_BASE')) { await held; call.send([{ text: 'Done.' }]); return call.end(); }
    call.send([{ text: GOOGLE }]);
    call.end();
  };
  const base = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'SIDE_BASE: work for a while.' } });
  assert.equal(base.status, 201);
  await waitFor(() => gw.turns().some((r) => r.text.includes('SIDE_BASE')), { what: 'the busy run' });
  const aside = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: '/btw SIDE_QUESTION: what time is it?' } });
  assert.equal(aside.status, 201, JSON.stringify(aside.data));
  const ended = await srv.finished(aside.data.id);
  assert.equal(ended.status, 'error');
  assert.equal(ended.error, 'This work needs another model.');
  assert.ok(!gw.requests.some((r) => r.text.includes('SIDE_QUESTION')));
  release();
  assert.equal((await srv.finished(base.data.id)).status, 'success');
});

test('a bot on Google is not replayed: its card comes with no score, and no other engine is tried in its place', { timeout: 120_000 }, async (t) => {
  const a = await account(t, { others: false, env: { BOT_DOT_REPLAYS_PER_HOUR: '60', BOT_DOT_REPLAY_GAP_MS: '0' } });
  if (!a) return;
  const { srv, gw } = a;
  const bot = await a.make('Mailer', MODEL);
  const sent = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Prepare the notice.' } });
  assert.equal((await srv.finished(sent.data.id)).status, 'success');
  const note = (await srv.api('/memory/notes', { method: 'POST', body: { owner: '_shared', text: 'Keep notices short.' } })).data.note.id;
  srv.reply(JSON.stringify({ proposals: [{ kind: 'skill', name: 'short-notices', description: 'Write notices', instructions: 'Keep them short.', bots: [bot.name], replaces: [note], reason: 'A how-to.' }] }));
  assert.equal((await srv.asChief('/memory/review/chief', { method: 'POST' })).status, 200);
  const card = await waitFor(async () => (await srv.api('/asks')).data.find((ask) => ask.kind === 'skill'), { what: 'the skill card' });
  assert.ok(!card.score, JSON.stringify(card.score));
  assert.ok(!gw.turns().some((turn) => turn.text.includes('This run is a replay')));
  assert.ok(!srv.runs().some((rec) => JSON.stringify(rec).includes('This run is a replay')), 'Claude was not asked in its place');
});
