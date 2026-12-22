const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { fakeConnectedApp, makeBot, startServer, waitFor, writeData } = require('./helpers');
const { mistralProvider, textReply, streamReply, modelId, model, first, second, answer } = require('./fixtures/mistral-api-key');

const bin = process.env.BOT_DOT_NATIVE_VIBE_APP_SERVER || path.join(__dirname, 'fixtures', 'fake-vibe-app-server.js');
const broker = process.env.BOT_DOT_TEST_VIBE_BROKER === '1';

async function setup(t, onChat, env = {}) {
  const provider = await mistralProvider({ onChat });
  t.after(() => provider.close());
  const runtime = {
    BOT_DOT_VIBE_ENABLED: '1', VIBE_APP_SERVER_BIN: bin, BOT_DOT_TEST_MISTRAL_URL: provider.url, ...env,
  };
  const srv = await startServer({ broker, env: runtime });
  t.after(() => srv.stop());
  assert.equal((await srv.api('/setup/mistral-api-key', { method: 'PUT', body: { key: first } })).status, 200);
  return { srv, provider, runtime };
}

test('a scheduled Vibe job uses its selected model and delivers its report', { timeout: 45_000 }, async (t) => {
  const { srv, provider } = await setup(t);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  const bot = await makeBot(srv, { name: 'Report bot', model: modelId });
  const added = await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: {
    name: 'Scheduled check', kind: 'ai', cron: '* * * * *', prompt: 'Check the fixture schedule.', notify: 'always',
  } });
  assert.equal(added.status, 201);
  await srv.tick();
  const done = await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.find(run => run.jobId === added.data.id
    && !['queued', 'running'].includes(run.status)), { what: 'the scheduled Vibe job' });
  assert.equal(done.status, 'success', done.error);
  assert.equal(done.result, answer);
  assert.equal(done.reporting, 'delivered');
  assert.equal(provider.requests.find(req => req.body?.messages?.some(message => String(message.content).includes('Check the fixture schedule.')))?.body.model, model);
  assert.deepEqual(srv.runs(), []);
});

test('a project suggestion uses the account Mistral model with no tools', { timeout: 45_000 }, async (t) => {
  const { srv, provider } = await setup(t, (res, body) => {
    if (body.messages[0]?.content === 'Reply with OK.') return false;
    textReply(res, body.model, '{"chips":["Set a launch date"]}');
    return true;
  });
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { defaultModel: modelId } })).status, 200);
  const created = await srv.api('/company', { method: 'POST', body: { start: 'Plan the fixture project.' } });
  assert.ok(created.data.id, JSON.stringify(created.data));
  const suggested = await srv.api(`/company/suggest?project=${created.data.id}`, { method: 'POST', body: { key: 'goal' } });
  assert.deepEqual(suggested.data.suggestions?.goal, ['Set a launch date'], JSON.stringify(suggested.data));
  const requests = provider.requests.filter(req => req.body?.messages?.some(message => String(message.content).includes('fixture project')));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.model, model);
  assert.deepEqual(requests[0].body.tools || [], []);
  assert.deepEqual(srv.runs(), []);
});

test('the Chief replies with its Mistral model and keeps its tools scoped to its own chat', { timeout: 45_000 }, async (t) => {
  const { srv, provider } = await setup(t);
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: modelId } })).status, 200);
  const chat = await srv.api('/chief/chats', { method: 'POST' });
  assert.equal(chat.status, 201);
  const route = `/chief/chats/${chat.data.id}`;
  const sent = await srv.api(`${route}/messages`, { method: 'POST', body: { text: 'Reply from the Chief’s Mistral fixture.' } });
  assert.equal(sent.status, 201);
  const done = await waitFor(async () => (await srv.api(route)).data.messages.find(message => message.role === 'chief' && !message.pending), {
    what: 'the Chief’s Vibe reply',
  });
  assert.equal(done.text, answer, done.error);
  const request = provider.requests.find(req => req.body?.messages?.some(message => String(message.content).includes('Chief’s Mistral fixture')));
  assert.equal(request?.body.model, model);
  assert.ok(request.body.tools.some(tool => tool.function.name === 'list_bots'));
  assert.ok(!request.body.tools.some(tool => tool.function.name === 'bash'));
  assert.deepEqual(srv.runs(), []);
});

test('a Vibe bot and a Claude bot answer in the same group', { timeout: 45_000 }, async (t) => {
  const { srv, provider } = await setup(t);
  const left = await makeBot(srv, { name: 'Vibe member', model: modelId });
  const right = await makeBot(srv, { name: 'Claude member', model: 'sonnet' });
  srv.reply('A Claude contribution.');
  const group = await srv.api('/group-chats', { method: 'POST', body: { name: 'Fixture team', members: [left.id, right.id] } });
  assert.equal(group.status, 201);
  const sent = await srv.api(`/group-chats/${group.data.id}/messages`, { method: 'POST', body: { text: 'What did the group find today?' } });
  assert.equal(sent.status, 201);
  const runs = await waitFor(async () => {
    const { data } = await srv.api(`/runs?group=${group.data.id}`);
    return data.length >= 2 && data.every(run => !['queued', 'running'].includes(run.status)) && data;
  }, { what: 'the two group replies' });
  assert.equal(runs.find(run => run.botId === left.id)?.result, answer);
  assert.equal(runs.find(run => run.botId === right.id)?.result, 'A Claude contribution.');
  assert.ok(provider.requests.some(req => req.body?.messages?.some(message => String(message.content).includes('What did the group find today?'))));
});

test('a shared-room Vibe turn waits for its tool card and its reply card', { timeout: 60_000 }, async (t) => {
  const { srv } = await setup(t, (res, body) => {
    if (body.messages[0]?.content === 'Reply with OK.') return false;
    if (body.messages.some(message => message.role === 'tool')) textReply(res, body.model, 'The garden note is ready.');
    else streamReply(res, body.model, { tool: { name: 'mcp__workspace__write_file', input: { path: 'garden.txt', text: 'Plant carrots.' } } });
    return true;
  });
  const bot = await makeBot(srv, { name: 'Scout', model: modelId, allowedTools: ['Read', 'Write'], computer: 'none' });
  const room = { id: 'r1', name: 'Garden club' };
  const headers = { 'X-Botdot-Room': '1' };
  assert.equal((await srv.api('/room-sync', { method: 'POST', headers, body: { rooms: [{ ...room, bots: [bot.id] }] } })).status, 200);
  const sent = await srv.api('/room-turn', { method: 'POST', headers, body: {
    bot: bot.id, room, messages: [{ account: 'tester', name: 'Owner', bot: false, text: '@Scout make a garden note' }],
  } });
  assert.equal(sent.status, 202, JSON.stringify(sent.data));
  const card = kind => waitFor(async () => (await srv.api('/asks?room-tool=1&room-post=1')).data.find(item => item.kind === kind && item.botId === bot.id), { what: kind });
  const names = async () => (await srv.api(`/bots/${bot.id}/workspace`)).data.entries.map(file => file.name);
  const tool = await card('room-tool');
  assert.ok(tool.rows.some(row => row.value === 'garden.txt'));
  assert.ok(!(await names()).includes('garden.txt'));
  assert.equal((await srv.api(`/asks/${tool.id}`, { method: 'POST', body: { yes: true } })).status, 200);
  const reply = await card('room-post');
  assert.ok((await names()).includes('garden.txt'));
  const collect = () => srv.api('/room-sync', { method: 'POST', headers, body: { rooms: [{ ...room, bots: [bot.id] }] } });
  assert.deepEqual((await collect()).data.posts, []);
  assert.equal((await srv.api(`/asks/${reply.id}`, { method: 'POST', body: { yes: true } })).status, 200);
  assert.equal((await collect()).data.posts[0].text, 'The garden note is ready.');
});

test('a Vibe replay uses the bot’s Mistral model and dry-run tools, and Claude never runs one', { timeout: 60_000 }, async (t) => {
  const isReplay = (body) => JSON.stringify(body.messages).includes('This run is a replay');
  const { srv, provider } = await setup(t, (res, body) => {
    if (!isReplay(body)) return false;
    if (body.messages.some(message => message.role === 'tool')) textReply(res, body.model, 'I would send the notice.');
    else streamReply(res, body.model, { tool: { name: 'mcp__workspace__read_file', input: { path: 'gone.txt' } } });
    return true;
  }, { BOT_DOT_REPLAYS_PER_HOUR: '60', BOT_DOT_REPLAY_GAP_MS: '0' });
  const bot = await makeBot(srv, { name: 'Mailer', model: modelId, computer: 'none', allowedTools: ['Read', 'Write'] });
  const sent = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Prepare the notice.' } });
  const own = await srv.finished(sent.data.id);
  assert.equal(own.status, 'success', own.error);
  const note = (await srv.api('/memory/notes', { method: 'POST', body: { owner: '_shared', text: 'Keep notices short.' } })).data.note.id;
  srv.reply(JSON.stringify({ proposals: [{ kind: 'skill', name: 'short-notices', description: 'Write notices', instructions: 'Keep them short.', bots: ['Mailer'], replaces: [note], reason: 'A how-to.' }] }));
  assert.equal((await srv.asChief('/memory/review/chief', { method: 'POST' })).status, 200);
  await waitFor(async () => (await srv.api('/asks')).data.find(ask => ask.kind === 'skill'), { what: 'the skill card', timeout: 40_000 });
  const replays = provider.requests.filter(req => req.body && isReplay(req.body));
  assert.ok(replays.length >= 2, 'the bot as it is, and with the skill');
  assert.ok(replays.every(req => req.body.model === model));
  const offered = replays[0].body.tools.map(tool => tool.function.name);
  assert.ok(offered.some(name => name.includes('api_request')), offered.join());
  assert.ok(!offered.some(name => /write_file|request_login|remember|bash/.test(name)), offered.join());
  assert.ok(JSON.stringify(replays[0].body.messages).includes('read_skill') && !JSON.stringify(replays[0].body.messages).includes('search and read the web'), 'it is told of the tools it has');
  assert.deepEqual(srv.runs().filter(rec => JSON.stringify(rec).includes('This run is a replay')), [], 'no replay went to Claude');
  assert.deepEqual((await srv.api(`/runs?botId=${bot.id}`)).data.map(run => run.id), [own.id], 'a replay is no run of the bot');
});

test('a Mistral bot answers in a shared room on a server without Claude Code', { timeout: 45_000 }, async (t) => {
  const { srv, provider } = await setup(t, undefined, { CLAUDE_BIN: '/nonexistent/claude' });
  const bot = await makeBot(srv, { name: 'Scout', model: modelId, computer: 'none' });
  assert.equal((await srv.api(`/bots/${bot.id}`, { method: 'PUT', body: { rooms: { whoMayMention: 'anyone' } } })).status, 200);
  const room = { id: 'r1', name: 'Garden club' };
  const headers = { 'X-Botdot-Room': '1' };
  await srv.api('/room-sync', { method: 'POST', headers, body: { rooms: [{ ...room, bots: [bot.id] }] } });
  const turn = () => srv.api('/room-turn', { method: 'POST', headers, body: {
    bot: bot.id, room, messages: [{ account: 'guest', name: 'Guest', bot: false, text: '@Scout what grows in May?' }],
  } });
  const sent = await turn();
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal(sent.data.reply, answer);
  assert.ok(provider.requests.some(req => JSON.stringify(req.body?.messages || '').includes('what grows in May?')));
  // Its key gone, it is Mistral that is missing, not Claude.
  assert.equal((await srv.api('/setup/mistral-api-key', { method: 'DELETE' })).status, 200);
  const refused = await turn();
  assert.equal(refused.status, 503);
  assert.match(refused.data.error, /Mistral/);
});

test('a Chief look reads its connected Gmail app through Vibe and cannot send mail', { timeout: 45_000 }, async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const { srv, provider } = await setup(t, (res, body) => {
    if (body.messages[0]?.content === 'Reply with OK.') return false;
    const calls = body.messages.filter(message => message.role === 'tool').length;
    if (calls > 1) textReply(res, body.model, 'NOTHING');
    else streamReply(res, body.model, { callId: `lookup-${calls}`, tool: { name: 'connector_run', input: {
      app: 'gmail', action: calls ? 'GMAIL_SEND_EMAIL' : 'GMAIL_FETCH_EMAILS', arguments: {},
    } } });
    return true;
  }, { ...app.env, BOT_DOT_LOOK_ON_DEMAND: '1' });
  await app.connect(srv);
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: modelId } })).status, 200);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  const result = await srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  assert.deepEqual(result.data, { looked: true, posted: false });
  const requests = provider.requests.filter(req => req.body?.tools?.length);
  assert.equal(requests.length, 3);
  const names = requests[0].body.tools.map(tool => tool.function.name).sort();
  assert.deepEqual(names, ['connector_actions', 'connector_run', 'get_bot', 'get_run', 'list_bots', 'list_runs', 'recall']);
  assert.match(requests.at(-1).body.messages.at(-1).content, /only reads/i);
  assert.ok(app.executed.some(({ action }) => action === 'GMAIL_FETCH_EMAILS'));
  assert.ok(!app.executed.some(({ action }) => action === 'GMAIL_SEND_EMAIL'));
  assert.deepEqual((await srv.api('/asks')).data, []);
});

test('one group Stop ends both a waiting Vibe turn and a Claude turn', { timeout: 45_000 }, async (t) => {
  let closed = false;
  const { srv, provider } = await setup(t, (res, body) => {
    if (body.messages[0]?.content === 'Reply with OK.') return false;
    res.once('close', () => { closed = true; });
    return true;
  });
  const left = await makeBot(srv, { name: 'Vibe member', model: modelId });
  const right = await makeBot(srv, { name: 'Claude member', model: 'sonnet' });
  const group = await srv.api('/group-chats', { method: 'POST', body: { name: 'Fixture team', members: [left.id, right.id] } });
  srv.hold();
  const sent = await srv.api(`/group-chats/${group.data.id}/messages`, { method: 'POST', body: { text: '@all Check the fixtures.' } });
  assert.equal(sent.status, 201);
  await waitFor(() => provider.requests.some(req => req.body?.messages?.some(message => String(message.content).includes('Check the fixtures.'))),
    { what: 'the Vibe member’s pending model request' });
  const runs = (await srv.api(`/runs?group=${group.data.id}`)).data;
  assert.equal(runs.length, 2);
  assert.ok(runs.every(run => run.status === 'running'));
  const stopped = await srv.api(`/group-chats/${group.data.id}/stop`, { method: 'POST' });
  assert.deepEqual(stopped.data, { ok: true, stopped: 2, dropped: 0 });
  const ended = await Promise.all(runs.map(run => srv.finished(run.id)));
  assert.ok(ended.every(run => run.status === 'stopped' && run.endedBy === 'owner'));
  await waitFor(() => closed, { what: 'the group Stop to release the Vibe request' });
});

test('a scheduled Vibe job carries on after restart without repeating its first approved write', { timeout: 60_000 }, async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const mail = subject => ({ recipient_email: 'owner@example.test', subject, body: 'The calendar is clear.' });
  const firstMail = mail('First update'), secondMail = mail('Second update');
  const { srv, provider, runtime } = await setup(t, (res, body) => {
    if (body.messages[0]?.content === 'Reply with OK.') return false;
    const calls = body.messages.filter(message => message.role === 'tool').length;
    if (calls > 1) textReply(res, body.model, 'The scheduled report is complete.');
    else streamReply(res, body.model, { callId: `write-${calls}`, tool: { name: 'connector_run', input: {
      app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: calls ? secondMail : firstMail,
    } } });
    return true;
  }, app.env);
  await app.connect(srv);
  const bot = await makeBot(srv, { name: 'Report bot', model: modelId, connectors: ['gmail'] });
  const added = await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: {
    name: 'Scheduled report', kind: 'ai', cron: '0 4 1 1 *', prompt: 'Send two fixture updates.', notify: 'always',
  } });
  assert.equal(added.status, 201);
  const { data: { run } } = await srv.api(`/bots/${bot.id}/jobs/${added.data.id}/run`, { method: 'POST' });
  const card = (subject) => waitFor(async () => (await srv.api('/asks')).data.find(item => item.runId === run.id
    && item.kind === 'connector-action' && item.rows.some(row => row.value === subject)), { what: subject });
  const allow = (server, id) => server.api(`/asks/${id}`, { method: 'POST', body: { yes: true } });
  const writes = () => app.executed.filter(({ action }) => action === 'GMAIL_SEND_EMAIL').map(({ args }) => args);
  assert.equal((await allow(srv, (await card(firstMail.subject)).id)).status, 200);
  const waiting = await card(secondMail.subject);
  assert.deepEqual(writes(), [firstMail]);
  await srv.stop();

  const restored = await startServer({ dir: srv.dir, broker, env: { ...runtime, BOT_DOT_RESTART_CARRY_ON: 'on' } });
  t.after(() => restored.stop());
  assert.equal((await restored.api(`/runs/${run.id}`)).data.status, 'interrupted');
  assert.deepEqual(writes(), [firstMail]);
  assert.equal((await allow(restored, waiting.id)).status, 200);
  const carried = await waitFor(async () => (await restored.api(`/runs?botId=${bot.id}`)).data.find(item => item.continues === run.id),
    { what: 'the interrupted job’s continuation' });
  assert.equal((await restored.finished(carried.id)).result, 'The scheduled report is complete.');
  assert.deepEqual(writes(), [firstMail, secondMail]);
  assert.ok(provider.requests.flatMap(req => req.body?.messages || []).some(message => message.role === 'tool' && /already (?:sent|completed|done)|recorded as completed/i.test(message.content)));
});

test('a Vibe Chief can delegate to a Vibe bot and wait only for the run it started', { timeout: 45_000 }, async (t) => {
  let bot;
  const { srv, provider } = await setup(t, (res, body) => {
    if (body.messages[0]?.content === 'Reply with OK.') return false;
    const calls = body.messages.filter(message => message.role === 'tool');
    const owner = body.messages.filter(message => message.role === 'user').at(-1)?.content || '';
    if (owner.includes('Check the forecast.')) textReply(res, body.model, 'Friday is sunny.');
    else if (calls.length > 2) textReply(res, body.model, 'Scout found that Friday is sunny.');
    else {
      const tool = [
        { name: 'wait_for_run', input: { runId: 'earlier-run' } },
        { name: 'run_bot', input: { id: bot.id, prompt: 'Check the forecast.' } },
        { name: 'wait_for_run', input: { runId: JSON.parse(calls.at(-1)?.content || '{}').id } },
      ][calls.length];
      streamReply(res, body.model, { callId: `delegate-${calls.length}`, tool });
    }
    return true;
  });
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: modelId, defaultModel: modelId } })).status, 200);
  bot = await makeBot(srv, { name: 'Scout' });
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const route = `/chief/chats/${chat}`;
  assert.equal((await srv.api(`${route}/messages`, { method: 'POST', body: { text: 'Ask Scout for Friday’s weather.' } })).status, 201);
  const done = await waitFor(async () => (await srv.api(route)).data.messages.find(message => message.role === 'chief' && !message.pending), {
    what: 'the Chief to report Scout’s answer', timeout: 30_000,
  });
  assert.equal(done.text, 'Scout found that Friday is sunny.', done.error);
  const results = provider.requests.filter(req => req.body?.messages?.some(message => message.role === 'tool')).at(-1).body.messages
    .filter(message => message.role === 'tool').map(message => message.content);
  assert.match(results[0], /This turn did not start that run/);
  assert.equal(JSON.parse(results[2]).result, 'Friday is sunny.');
  assert.equal(done.actions.find(action => action.runId)?.runId, JSON.parse(results[2]).id);
  assert.deepEqual(srv.runs(), []);
});

test('switching the Chief to Vibe preserves chat history and excludes forgotten messages and other chats’ files', { timeout: 60_000 }, async (t) => {
  let retained, forgotten, elsewhere;
  const { srv, provider } = await setup(t, (res, body) => {
    const user = body.messages.filter(message => message.role === 'user').at(-1)?.content || '';
    if (body.messages[0]?.content.includes("You sort the owner's messages")) {
      textReply(res, body.model, '{"decision":"new"}');
      return true;
    }
    if (user.endsWith('Forget an old exchange.') || user.endsWith('Keep the fixture running.')) return true;
    if (!user.endsWith('Review the fixture records.')) return false;
    const calls = body.messages.filter(message => message.role === 'tool').length;
    const file = [retained, forgotten, elsewhere][calls];
    if (file) streamReply(res, body.model, { callId: `file-${calls}`, tool: { name: 'mcp__workspace__read_file', input: { path: file.file } } });
    else textReply(res, body.model, 'I read the remaining document.');
    return true;
  }, { BOT_DOT_FOLLOW_UP_MS: '20000' });
  const makeChat = async () => (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const [main, parallel] = await Promise.all([makeChat(), makeChat()]);
  const tell = async (id, text, file) => {
    const sent = await srv.api(`/chief/chats/${id}/messages`, { method: 'POST', body: { text, ...(file ? { attachments: [file] } : {}) } });
    assert.equal(sent.status, 201);
  };
  const idle = id => waitFor(async () => {
    const { data } = await srv.api(`/chief/chats/${id}`);
    return !data.busy && data;
  }, { what: 'the Chief to finish' });
  const upload = async (name, value) => (await srv.api('/uploads?to=chief', { method: 'POST', raw: Buffer.from(value), headers: { 'X-File-Name': name } })).data;
  retained = await upload('calendar.txt', 'Friday is still free.');
  forgotten = await upload('cedar.txt', 'Cedar address fixture.');
  elsewhere = await upload('orchid.txt', 'Orchid fixture from the other chat.');
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'sonnet' } })).status, 200);
  await tell(main, 'Keep the Friday calendar.', retained);
  await idle(main);
  await tell(main, 'The old cedar address.', forgotten);
  const history = await idle(main);
  await tell(parallel, 'Orchid in the other chat.', elsewhere);
  await idle(parallel);
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: modelId, defaultModel: modelId } })).status, 200);
  await tell(parallel, 'Forget an old exchange.');
  const requests = () => provider.requests.filter(req => req.body?.messages);
  await waitFor(() => requests().some(({ body }) => body.messages.some(message => String(message.content).endsWith('Forget an old exchange.'))),
    { what: 'the forget turn to reach Vibe' });
  const erased = await srv.asChief('/chief/memory', { method: 'POST', headers: { 'X-Chief-Chat': parallel },
    body: { action: 'forget', runs: [`chief-${main}-${history.messages.length - 1}`] } });
  assert.equal(erased.data.result, 'forgotten', JSON.stringify(erased.data));
  await tell(main, 'Review the fixture records.');
  const after = await idle(main);
  assert.equal(after.messages.at(-1).text, 'I read the remaining document.', after.messages.at(-1).error);
  const relevant = requests().filter(({ body }) => body.messages.some(message => String(message.content).endsWith('Review the fixture records.')));
  const firstPrompt = relevant[0].body.messages.filter(message => message.role !== 'tool').map(message => message.content).join('\n');
  assert.match(firstPrompt, /Keep the Friday calendar/);
  assert.ok(firstPrompt.includes(retained.file));
  assert.doesNotMatch(firstPrompt, /cedar|orchid/i);
  const results = relevant.at(-1).body.messages.filter(message => message.role === 'tool').map(message => message.content);
  assert.match(results[0], /Friday is still free/);
  assert.match(results[1], /outside the scope/);
  assert.match(results[2], /outside the scope/);
  await tell(main, 'Keep the fixture running.');
  await waitFor(() => requests().some(({ body }) => body.messages.some(message => String(message.content).endsWith('Keep the fixture running.'))),
    { what: 'the active chat turn' });
  await tell(main, 'Start another request.');
  const sort = requests().find(({ body }) => body.messages[0]?.content.includes("You sort the owner's messages"));
  assert.ok(sort, 'the account default handles the busy-chat sorter');
  assert.doesNotMatch(JSON.stringify(sort.body.messages), /cedar|orchid/i);
});

test('a cut-off Vibe Chief reply recovers with its attachment and only the continuation tools', { timeout: 60_000 }, async (t) => {
  let attachment;
  const { srv, provider, runtime } = await setup(t, (res, body) => {
    if (body.messages[0]?.content === 'Reply with OK.') return false;
    const recover = body.messages.some(message => typeof message.content === 'string' && message.content.includes('was cut off because botdot was restarted'));
    if (!recover) return true;
    if (body.messages.some(message => message.role === 'tool')) textReply(res, body.model, 'The draft was recovered.');
    else streamReply(res, body.model, { tool: { name: 'mcp__workspace__read_file', input: { path: attachment.file } } });
    return true;
  });
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: modelId } });
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const route = `/chief/chats/${chat}`;
  attachment = (await srv.api('/uploads?to=chief', { method: 'POST', raw: Buffer.from('Draft fixture figures'), headers: { 'X-File-Name': 'draft.txt' } })).data;
  assert.equal((await srv.api(`${route}/messages`, { method: 'POST', body: { text: 'Prepare the fixture draft.', attachments: [attachment] } })).status, 201);
  const requests = () => provider.requests.filter(req => req.body?.tools?.length);
  await waitFor(() => requests().length === 1, { what: 'the first Chief turn to reach Vibe' });
  await srv.stop();
  const restarted = await startServer({ dir: srv.dir, broker, env: { ...runtime, BOT_DOT_RESTART_CARRY_ON: 'on' } });
  t.after(() => restarted.stop());
  const recovered = await waitFor(async () => {
    const { data } = await restarted.api(route);
    return !data.busy && data.messages.length === 3 && data;
  }, { what: 'the Vibe Chief to carry on' });
  assert.match(recovered.messages[1].error, /cut off/);
  assert.equal(recovered.messages[2].text, 'The draft was recovered.', recovered.messages[2].error);
  assert.deepEqual(requests()[1].body.tools.map(tool => tool.function.name).sort(), ['list_bots', 'mcp__workspace__read_file', 'models_in_use']);
  assert.match(requests().at(-1).body.messages.find(message => message.role === 'tool').content, /Draft fixture figures/);
});

test('removing a Board card stops its active Vibe build', { timeout: 45_000 }, async (t) => {
  let building = false, closed = false;
  const { srv } = await setup(t, (res, body) => {
    if (body.messages[0]?.content === 'Reply with OK.') return false;
    if (body.messages[0]?.content.includes('```card') && body.messages.some(message => String(message.content).includes('<ask>'))) {
      building = true;
      res.once('close', () => { closed = true; });
    } else textReply(res, body.model, '{"title":"Fixture count","questions":[],"reads":"own"}');
    return true;
  }, { BOT_DOT_CARDS_EVERY_MS: '100' });
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: modelId } });
  assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'Plan the fixture project.' } })).status, 201);
  const company = (await srv.api('/company')).data.company;
  writeData(path.join(srv.data, 'company.json'), { ...company, phase: 'running', startedAt: new Date().toISOString() });
  const added = await srv.api('/company/cards', { method: 'POST', body: { ask: 'Read the fixture count.' } });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const id = added.data.cards.at(-1).id;
  await waitFor(() => building, { what: 'the Vibe card build', timeout: 25_000 });
  assert.equal((await srv.api(`/company/cards/${id}`, { method: 'DELETE' })).status, 200);
  await waitFor(() => closed, { what: 'the Vibe build’s model request to close', timeout: 6000 });
});

test('changing the Mistral key ends the Chief’s active work on the old connection', { timeout: 90_000 }, async (t) => {
  const held = new Set(), closed = new Set();
  const { srv, provider } = await setup(t, (res, body) => {
    const system = body.messages[0]?.content;
    if (system === 'Reply with OK.') return false;
    const asking = body.messages.some(message => String(message.content).includes('<ask>'));
    const card = system?.includes('```card') && asking;
    const last = String(body.messages.at(-1)?.content || '');
    if (last.includes('Reply after reconnecting.')) { textReply(res, body.model, answer); return true; }
    const slot = card ? 'card' : last.includes('Hold this Chief reply.') ? 'chat' : body.tools?.some(tool => tool.function.name === 'get_run') && !asking ? 'look' : null;
    if (slot) {
      held.add(slot);
      res.once('close', () => closed.add(slot));
    } else textReply(res, body.model, '{"title":"Fixture count","questions":[],"reads":"own"}');
    return true;
  }, { BOT_DOT_LOOK_ON_DEMAND: '1', BOT_DOT_CARDS_EVERY_MS: '100' });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: modelId } });
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  await waitFor(() => held.has('look'), { what: 'the Chief look on the first key', timeout: 25_000 });
  assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'Plan the fixture project.' } })).status, 201);
  const company = (await srv.api('/company')).data.company;
  writeData(path.join(srv.data, 'company.json'), { ...company, phase: 'running', startedAt: new Date().toISOString() });
  const added = await srv.api('/company/cards', { method: 'POST', body: { ask: 'Read the fixture count.' } });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const cardId = added.data.cards.at(-1).id;
  await waitFor(() => held.has('card'), { what: 'the card build on the first key', timeout: 25_000 });
  const id = (await srv.api('/chief/chats', { method: 'POST' })).data.id;
  const route = `/chief/chats/${id}`;
  const send = text => srv.api(`${route}/messages`, { method: 'POST', body: { text } });
  assert.equal((await send('Hold this Chief reply.')).status, 201);
  await waitFor(() => held.has('chat'), { what: 'the Chief chat on the first key', timeout: 25_000 });

  assert.equal((await srv.api('/setup/mistral-api-key', { method: 'PUT', body: { key: second } })).status, 200);
  await waitFor(() => closed.size === 3, { what: 'all three old model requests to close' });
  assert.deepEqual((await looking).data, { looked: true, posted: false, failed: true });
  const response = () => srv.api(route).then(({ data }) => !data.busy && data.messages.at(-1));
  const ended = await waitFor(response, { what: 'the Chief’s interrupted chat reply' });
  assert.match(ended.error, /The model connection changed/);
  const card = await waitFor(async () => {
    const { data } = await srv.api('/company');
    return data.company.cards.find(card => card.id === cardId && card.error);
  }, { what: 'the Board card to report the interrupted build' });
  assert.equal(card.error, 'Stopped');

  assert.equal((await send('Reply after reconnecting.')).status, 201);
  assert.equal((await waitFor(response, { what: 'the Chief’s reply on the new key' })).text, answer);
  assert.equal(provider.requests.at(-1).key, second);
});
