// A bot on `agy` has the tools and the permissions its run would have on Claude, Codex or Vibe (ADR 353): the model is a fake Gemini
// server, the connected app a stand-in, the rest is the real server and the real pinned `agy` (BOT_DOT_NATIVE_AGY, or BOT_DOT_AGY_FETCH=1).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { fakeConnectedApp, waitFor, sleep } = require('./helpers');
const { BROKER, ANSWER, pilot, useTool, resultOf, tokenOf } = require('./fixtures/agy-pilot');

const mail = { recipient_email: 'owner@example.test', subject: 'Friday update', body: 'The calendar is clear.' };
const sendMail = { app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: mail };
const DONE = 'I handled the tool result.';
const writes = (app) => app.executed.filter(({ action }) => action === 'GMAIL_SEND_EMAIL');
// How many results of tools the model has been given in this request's history.
const resultsIn = (call) => call.body.contents.filter((c) => c.parts?.some((part) => part.functionResponse)).length;
// The model sends the mail through connector_run, and then answers.
const sendThenAnswer = (extra = {}) => async (call) => {
  if (!resultsIn(call)) call.send([useTool(call, 'connectors', 'connector_run', { ...sendMail, ...extra })]);
  else call.send([{ text: DONE }]);
  call.end();
};
const cardFor = (srv, id) => waitFor(async () => (await srv.api('/asks')).data.find((card) => card.runId === id && card.kind === 'connector-action'),
  { what: 'the approval of the connected app action', timeout: 20_000 });
const answer = (srv, card, yes) => srv.api(`/asks/${card.id}`, { method: 'POST', body: { yes } });
const results = (gw) => gw.turns().flatMap((turn) => turn.body.contents.flatMap((c) => (c.parts || []).filter((part) => part.functionResponse).map((part) => JSON.stringify(part.functionResponse.response))));

async function mailer(t, options = {}) {
  const app = await fakeConnectedApp({ connected: ['gmail'], ...(options.appOptions || {}) });
  t.after(() => app.close());
  const p = await pilot(t, { app, ...options, botOptions: { connectors: ['gmail'], ...(options.botOptions || {}) } });
  return p && { ...p, app };
}

test('an action that needs the owner\'s yes waits in Needs you with its arguments, and runs once after the yes', { timeout: 120_000 }, async (t) => {
  const p = await mailer(t, { respond: sendThenAnswer() });
  if (!p) return;
  const { srv, app, run, finished, gw } = p;
  const sent = await run('Send Friday\'s calendar update.');
  const card = await cardFor(srv, sent.id);
  for (const value of Object.values(mail)) assert.ok(card.rows.some((row) => row.value === value), value);
  assert.deepEqual(writes(app), [], 'nothing was sent before the yes');
  assert.equal((await srv.api(`/runs/${sent.id}`)).data.waitingFor, 'ok');
  // The model has botdot's tool, whichever way agy offers it, and none of agy's own.
  const offered = gw.turns()[0].names;
  assert.ok(offered.includes('mcp_connectors_connector_actions') || offered.includes('call_mcp_tool'), offered.join());
  assert.ok(offered.every((name) => /^mcp_[a-z]+_/.test(name) || ['call_mcp_tool', 'manage_task', 'list_resources', 'read_resource'].includes(name)), offered.join());
  assert.doesNotMatch(JSON.stringify(gw.turns().map((turn) => turn.body)), /fixture-key/, 'the model never sees the connected app key');
  await sleep(4000); // the owner takes their time: the call waits in the turn
  assert.equal((await srv.api(`/runs/${sent.id}`)).data.status, 'running');
  assert.equal((await answer(srv, card, true)).status, 200);
  const done = await finished(sent.id);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.equal(done.result, DONE);
  assert.equal(done.model.startsWith('agy:'), true);
  assert.deepEqual(writes(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
  assert.equal(results(gw).filter((r) => /GMAIL_SEND_EMAIL|done/i.test(r)).length > 0, true);
});

// The real wait: an approval answered after more than the 3 minutes agy gives a tool call by itself.
test('an approval answered after minutes is still the answer of the same call', { timeout: 20 * 60_000, skip: !process.env.BOT_DOT_AGY_LONG_MS && 'set BOT_DOT_AGY_LONG_MS' }, async (t) => {
  const p = await mailer(t, { respond: sendThenAnswer() });
  if (!p) return;
  const sent = await p.run('Send it after I have thought.');
  const card = await cardFor(p.srv, sent.id);
  await sleep(Number(process.env.BOT_DOT_AGY_LONG_MS));
  assert.equal((await answer(p.srv, card, true)).status, 200);
  const done = await p.finished(sent.id, 60_000);
  assert.equal(done.result, DONE, JSON.stringify(done));
  assert.equal(writes(p.app).length, 1);
});

test('a no is a result the model reads, and Stop drops the card and sends nothing', { timeout: 120_000 }, async (t) => {
  const p = await mailer(t, { respond: sendThenAnswer() });
  if (!p) return;
  const { srv, app, run, finished, gw } = p;
  const declined = await run('Send if I approve, otherwise report back.');
  const first = await cardFor(srv, declined.id);
  assert.equal((await answer(srv, first, false)).status, 200);
  assert.equal((await finished(declined.id)).result, DONE);
  assert.match(results(gw).at(-1), /declined|said no/i);
  assert.equal((await srv.api('/asks')).data.some((card) => card.id === first.id), false);
  const stopped = await run('Send this if I approve.');
  const second = await cardFor(srv, stopped.id);
  assert.equal((await srv.api(`/runs/${stopped.id}/stop`, { method: 'POST' })).status, 200);
  const done = await finished(stopped.id);
  assert.equal(done.status, 'stopped');
  assert.equal(done.endedBy, 'owner');
  assert.equal((await srv.api('/asks')).data.some((card) => card.id === second.id), false);
  assert.equal((await answer(srv, second, true)).status, 404);
  assert.deepEqual(writes(app), []);
});

test('a card nobody answered in time ends as not answered, and a late yes starts a new turn with that run\'s grant', { timeout: 120_000 }, async (t) => {
  const p = await mailer(t, { respond: sendThenAnswer(), env: { BOT_DOT_CONNECTOR_WAIT_MS: '100' } });
  if (!p) return;
  const { srv, app, bot, run, finished, gw } = p;
  const original = await run('Send the update after approval.');
  const card = await cardFor(srv, original.id);
  assert.equal((await finished(original.id)).status, 'success');
  assert.match(results(gw).at(-1), /has not answered|hasn't answered/i);
  assert.deepEqual(writes(app), []);
  const late = await answer(srv, card, true);
  assert.equal(late.status, 200, JSON.stringify(late.data));
  const carried = await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.find((r) => r.continues === original.id), { what: 'the new turn after the late yes' });
  assert.notEqual(carried.id, original.id);
  const done = await finished(carried.id);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.equal(done.model.startsWith('agy:'), true, 'it carries on in agy, in a new session');
  assert.deepEqual(writes(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
});

test('a pending card survives a restart, and only the owner\'s answer carries on', { timeout: 120_000 }, async (t) => {
  const p = await mailer(t, { respond: sendThenAnswer() });
  if (!p) return;
  const { srv, app, bot, run, start } = p;
  const original = await run('Wait for my approval before sending.');
  const card = await cardFor(srv, original.id);
  await srv.stop();
  const restarted = await start({ BOT_DOT_RESTART_CARRY_ON: 'on' });
  t.after(() => restarted.stop());
  assert.deepEqual((await restarted.api(`/runs?botId=${bot.id}`)).data.map(({ id, status }) => [id, status]), [[original.id, 'interrupted']]);
  assert.deepEqual(writes(app), []);
  assert.equal((await answer(restarted, card, true)).status, 200);
  const carried = await waitFor(async () => (await restarted.api(`/runs?botId=${bot.id}`)).data.find((r) => r.continues === original.id), { what: 'the run carried on after the restart' });
  assert.equal((await restarted.finished(carried.id)).result, DONE);
  assert.deepEqual(writes(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
});

test('a yes after the pilot was switched off does not send the work to another provider', { timeout: 120_000 }, async (t) => {
  const p = await mailer(t, { respond: sendThenAnswer() });
  if (!p) return;
  const { srv, app, bot, run, start, gw } = p;
  const original = await run('Wait for my approval before sending.');
  const card = await cardFor(srv, original.id);
  await srv.stop();
  const turns = gw.turns().length;
  const restarted = await start({ BOT_DOT_RESTART_CARRY_ON: 'on', BOT_DOT_AGY_PILOT_BOT: '', BOT_DOT_AGY_MODEL: '' });
  t.after(() => restarted.stop());
  assert.equal((await answer(restarted, card, true)).status, 200);
  const carried = await waitFor(async () => (await restarted.api(`/runs?botId=${bot.id}`)).data.find((r) => r.continues === original.id), { what: 'the run that carries on' });
  const done = await waitFor(async () => { const { data } = await restarted.api(`/runs/${carried.id}`); return data.status !== 'running' && data.status !== 'queued' ? data : null; }, { what: 'it to end' });
  assert.equal(done.status, 'error');
  assert.equal(gw.turns().length, turns, 'agy was not asked');
  assert.deepEqual(writes(app), []);
});

test('a yes after the pilot moved to another bot does not run the old bot on agy', { timeout: 120_000 }, async (t) => {
  const p = await mailer(t, { respond: sendThenAnswer() });
  if (!p) return;
  const { srv, app, bot, run, start, gw } = p;
  const original = await run('Wait for my approval before sending.');
  const card = await cardFor(srv, original.id);
  await srv.stop();
  const turns = gw.turns().length;
  const restarted = await start({ BOT_DOT_RESTART_CARRY_ON: 'on', BOT_DOT_AGY_PILOT_BOT: 'another-bot' });
  t.after(() => restarted.stop());
  assert.equal((await answer(restarted, card, true)).status, 200);
  const carried = await waitFor(async () => (await restarted.api(`/runs?botId=${bot.id}`)).data.find((r) => r.continues === original.id), { what: 'the run that carries on' });
  const done = await waitFor(async () => { const { data } = await restarted.api(`/runs/${carried.id}`); return data.status !== 'running' && data.status !== 'queued' ? data : null; }, { what: 'it to end' });
  assert.equal(done.status, 'error');
  assert.equal(gw.turns().length, turns, 'agy was not asked');
  assert.deepEqual(writes(app), []);
});

test('a write whose outcome is unknown after a restart is not sent again', { timeout: 120_000 }, async (t) => {
  const p = await mailer(t, {
    appOptions: { breaks: { GMAIL_SEND_EMAIL: 'drop' } },
    respond: async (call) => {
      if (!resultsIn(call)) call.send([useTool(call, 'connectors', 'connector_run', sendMail)]);
      else if (JSON.stringify(call.body.contents).includes('was cut off because botdot was restarted')) call.send([{ text: 'The send may have happened already.' }]);
      else { await new Promise((resolve) => call.res.once('close', resolve)); return; }
      call.end();
    },
  });
  if (!p) return;
  const { srv, app, bot, run, start } = p;
  const original = await run('Send this update and tell me what happened.');
  assert.equal((await answer(srv, await cardFor(srv, original.id), true)).status, 200);
  await waitFor(() => writes(app).length === 1, { what: 'the approved write to reach the connected app' });
  await srv.stop();
  const restarted = await start({ BOT_DOT_RESTART_CARRY_ON: 'on' });
  t.after(() => restarted.stop());
  const carried = await waitFor(async () => (await restarted.api(`/runs?botId=${bot.id}`)).data.find((r) => r.continues === original.id), { what: 'the run that resumes the uncertain write' });
  assert.equal((await restarted.finished(carried.id)).result, 'The send may have happened already.');
  assert.match(results(p.gw).at(-1), /outcome is unknown/);
  assert.equal((await restarted.api('/asks')).data.length, 0);
  assert.deepEqual(writes(app), [{ action: 'GMAIL_SEND_EMAIL', args: mail }]);
});

test('a lost agy process while a card waits ends the run, and the owner\'s answer does not send twice', { timeout: 120_000 }, async (t) => {
  const p = await mailer(t, { respond: sendThenAnswer() });
  if (!p) return;
  const { srv, app, run, finished } = p;
  const sent = await run('Send it once I approve.');
  const card = await cardFor(srv, sent.id);
  const { spawnSync } = require('node:child_process');
  const pids = spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout.split('\n').filter((line) => line.includes('--gemini-dir=') && line.includes(srv.dir)).map((line) => Number(line.trim().split(/\s+/)[0]));
  assert.ok(pids.length > 0);
  for (const pid of pids) process.kill(pid, 'SIGKILL');
  const lost = await finished(sent.id, 30_000);
  assert.equal(lost.status, 'error');
  assert.equal(lost.error, "Something went wrong and I couldn't finish.");
  assert.deepEqual(writes(app), []);
  await answer(srv, card, true);
  await waitFor(async () => writes(app).length === 1, { what: 'the one send after the yes' });
  await sleep(1500);
  assert.equal(writes(app).length, 1, 'the yes after a lost process sends once');
});

test('Stop cancels the request to a connected app after it was dispatched', { timeout: 120_000 }, async (t) => {
  let disconnected = false;
  const p = await mailer(t, { respond: sendThenAnswer(), appOptions: { onExecute(action, res) {
    if (action !== 'GMAIL_SEND_EMAIL') return false;
    res.once('close', () => { disconnected = true; });
    return true;
  } } });
  if (!p) return;
  const sent = await p.run('Send if approved, then tell me what happened.');
  assert.equal((await answer(p.srv, await cardFor(p.srv, sent.id), true)).status, 200);
  await waitFor(() => writes(p.app).length === 1, { what: 'the approved write to reach the connected app' });
  assert.equal((await p.srv.api(`/runs/${sent.id}/stop`, { method: 'POST' })).status, 200);
  assert.equal((await p.finished(sent.id)).status, 'stopped');
  await waitFor(() => disconnected, { what: 'Stop to close the external request', timeout: 10_000 });
});

test('an app outside the bot\'s grant is a tool error: no card, no dispatch', { timeout: 120_000 }, async (t) => {
  const p = await mailer(t, { respond: async (call) => {
    if (!resultsIn(call)) call.send([useTool(call, 'connectors', 'connector_run', { app: 'googlecalendar', action: 'GOOGLECALENDAR_EVENTS_LIST', arguments: {} })]);
    else call.send([{ text: 'I could not access the app.' }]);
    call.end();
  } });
  if (!p) return;
  const done = await p.finished((await p.run('Read my calendar.')).id);
  assert.equal(done.result, 'I could not access the app.', JSON.stringify(done));
  assert.match(results(p.gw).at(-1), /don't have the googlecalendar connector|googlecalendar.*not one of.*gmail/i);
  assert.deepEqual((await p.srv.api('/asks')).data, []);
  assert.ok(p.app.executed.every(({ action }) => action === 'GMAIL_GET_PROFILE'));
});

test('access revoked while a card waits: the yes is refused and nothing is sent', { timeout: 120_000 }, async (t) => {
  const p = await mailer(t, { respond: sendThenAnswer() });
  if (!p) return;
  const sent = await p.run('Send once I approve.');
  const card = await cardFor(p.srv, sent.id);
  const patched = await p.srv.api(`/bots/${p.bot.id}`, { method: 'PUT', body: { connectors: [] } });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  // The yes is refused: the bot no longer has the app. Nothing is sent; the owner's no ends the wait.
  const yes = await answer(p.srv, card, true);
  assert.equal(yes.status, 400, JSON.stringify(yes.data));
  assert.match(yes.data.error, /no longer has this connector/);
  assert.equal((await answer(p.srv, card, false)).status, 200);
  const done = await p.finished(sent.id);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.deepEqual(writes(p.app), []);
});

test('a late yes cannot send through another connected account of the same app', { timeout: 120_000 }, async (t) => {
  const first = 'ca_agy_first';
  const second = 'ca_agy_second';
  let continued = false;
  const p = await mailer(t, {
    env: { BOT_DOT_CONNECTOR_WAIT_MS: '100' },
    appOptions: { authed: ['GMAIL_SEND_EMAIL'], accounts: [first, second].map((id) => ({ id, toolkit: { slug: 'gmail' }, status: 'ACTIVE', label: id })) },
    respond: async (call) => {
      const calls = resultsIn(call);
      if (calls >= (continued ? 2 : 1)) call.send([{ text: DONE }]);
      else call.send([useTool(call, 'connectors', 'connector_run', { ...sendMail, account: continued && !calls ? second : first })]);
      call.end();
    },
  });
  if (!p) return;
  const original = await p.run('Send from the first account only after approval.');
  const card = await cardFor(p.srv, original.id);
  assert.ok(card.title.includes(first));
  assert.equal((await p.finished(original.id)).status, 'success');
  continued = true;
  assert.equal((await answer(p.srv, card, true)).status, 200);
  const carried = await waitFor(async () => (await p.srv.api(`/runs?botId=${p.bot.id}`)).data.find((r) => r.continues === original.id), { what: 'the run with the account-specific grant' });
  assert.equal((await p.finished(carried.id)).result, DONE);
  assert.deepEqual(writes(p.app), [{ action: 'GMAIL_SEND_EMAIL', args: mail, account: first }]);
});

// A call to one of the run's tool servers with a token: as another account's, another bot's or another server's token would be.
const callServer = async (srv, server, token, bot, method = 'tools/list') => {
  const url = `http://127.0.0.1:${srv.botdotPort}/api/mcp/${server}`;
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'X-Bot-Dot': '1', Authorization: `Bearer ${token}` };
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method });
  if (!BROKER || !bot) return (await fetch(url, { method: 'POST', headers, body })).status;
  const uid = JSON.parse(fs.readFileSync(path.join(srv.data, 'identities.json'), 'utf8')).bots[bot.id];
  const script = 'fetch(process.argv[1],{method:"POST",headers:JSON.parse(process.argv[2]),body:process.argv[3]}).then((r)=>process.stdout.write(String(r.status)),()=>process.stdout.write("0"))';
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', script, url, JSON.stringify(headers), body], { uid, gid: uid, cwd: '/' });
  return Number(stdout);
};

test('a run\'s token opens only its own server, and under the broker only for its own bot', { timeout: 120_000 }, async (t) => {
  let tokens;
  let statuses;
  const p = await mailer(t, { respond: async (call) => {
    if (!resultsIn(call)) {
      const folder = path.join(p.area(), p.folders()[0]);
      tokens = { self: tokenOf(folder, 'self'), connectors: tokenOf(folder, 'connectors') };
      statuses = {
        own: await callServer(p.srv, 'connectors', tokens.connectors, p.bot),
        otherServer: await callServer(p.srv, 'connectors', tokens.self, p.bot),
        ...(BROKER ? { otherBot: await callServer(p.srv, 'connectors', tokens.connectors, p.other) } : {}),
      };
    }
    call.send([{ text: DONE }]);
    call.end();
  } });
  if (!p) return;
  assert.equal((await p.finished((await p.run('Hello')).id)).status, 'success');
  assert.equal(statuses.own, 200);
  assert.equal(statuses.otherServer, 401, 'the token of another of its servers');
  if (BROKER) assert.equal(statuses.otherBot, 401, 'the token of another account\'s bot');
  assert.equal(await callServer(p.srv, 'connectors', tokens.connectors, p.bot), 401, 'a run that ended has no token');
});

test('a message steered into the run is read with the result of its next tool call, once', { timeout: 120_000 }, async (t) => {
  const p = await pilot(t, { env: { BOT_DOT_AGY_TEST_TOOL_MS: '4000' }, respond: async (call) => {
    if (!resultsIn(call)) call.send([useTool(call, 'self', 'list_jobs')]);
    else call.send([{ text: ANSWER }]);
    call.end();
  } });
  if (!p) return;
  const { srv, bot, run, finished, gw } = p;
  const first = await run('PILOT_REQUEST: list the jobs');
  await waitFor(() => gw.turns().length >= 1, { what: 'the model to ask for the tool' });
  const sent = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'STEERED_WORDS: use the other folder' } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const queued = await waitFor(async () => (await srv.api(`/bots/${bot.id}`)).data.queued?.[0], { what: 'the message to wait' });
  const pressed = await srv.api(`/bots/${bot.id}/queued/${queued.id}/steer`, { method: 'POST' });
  assert.equal(pressed.status, 200, JSON.stringify(pressed.data));
  const done = await finished(first.id);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.match(results(gw).join('\n'), /STEERED_WORDS: use the other folder/, 'the tool result carries the owner\'s message');
  assert.equal(done.steered?.length, 1);
  assert.equal(JSON.stringify(gw.turns().map((turn) => turn.body)).split('STEERED_WORDS').length - 1 >= 1, true);
  const runs = (await srv.api(`/runs?botId=${bot.id}`)).data;
  assert.equal(runs.length, 1, 'the message was read by this run and did not start another');
});

test('a message that waits and is not steered runs on its own after the run, in order', { timeout: 120_000 }, async (t) => {
  const p = await pilot(t, { env: { BOT_DOT_AGY_TEST_TOOL_MS: '3000' }, respond: async (call) => {
    if (!resultsIn(call) && !JSON.stringify(call.body.contents).includes('WAITING_WORDS')) call.send([useTool(call, 'self', 'list_jobs')]);
    else call.send([{ text: ANSWER }]);
    call.end();
  } });
  if (!p) return;
  const { srv, bot, run, finished } = p;
  const first = await run('PILOT_REQUEST: list the jobs');
  const sent = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'WAITING_WORDS: and then this' } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  assert.equal((await finished(first.id)).status, 'success');
  const second = await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.find((r) => r.id !== first.id), { what: 'the waiting message to start' });
  const done = await finished(second.id);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.equal(done.model.startsWith('agy:'), true);
});

// A call whose client goes away mid-call: agy cancels it after its own timeout, or its process dies. The result has nowhere to go, so
// what the owner steered must not be taken with it: it stays queued, unread, and runs on its own after the run (ADR 353).
for (const [how, accept] of [['an event stream', 'application/json, text/event-stream'], ['a plain answer', 'application/json']]) {
  test(`a steer is not read by a tool call whose client is gone, ${how}`, { timeout: 120_000, skip: BROKER && 'a call of the run\'s own user is made from a process of its own' }, async (t) => {
    let dropped = false;
    let atEnd;
    const p = await pilot(t, { env: { BOT_DOT_AGY_TEST_TOOL_MS: '2500' }, respond: async (call) => {
      if (!dropped && !resultsIn(call)) try {
        dropped = true;
        const { srv, bot } = p;
        const client = new AbortController();
        const token = tokenOf(path.join(p.area(), p.folders()[0]), 'self');
        const going = fetch(`http://127.0.0.1:${srv.botdotPort}/api/mcp/self`, { method: 'POST', signal: client.signal,
          headers: { 'Content-Type': 'application/json', Accept: accept, 'X-Bot-Dot': '1', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_jobs', arguments: {} } }) }).then((r) => r.text()).catch(() => 'dropped');
        const sent = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'STEERED_WORDS: use the other folder' } });
        assert.equal(sent.status, 201, JSON.stringify(sent.data));
        const queued = await waitFor(async () => (await srv.api(`/bots/${bot.id}`)).data.queued?.[0], { what: 'the message to wait' });
        assert.equal((await srv.api(`/bots/${bot.id}/queued/${queued.id}/steer`, { method: 'POST' })).status, 200);
        client.abort();
        assert.equal(await going, 'dropped');
        await sleep(4000); // the tool ends, into a connection that is gone
        const now = (await srv.api(`/bots/${bot.id}`)).data;
        atEnd = { queued: (now.queued || []).map((x) => x.id), steered: (await srv.api(`/runs?botId=${bot.id}`)).data[0]?.steered };
        assert.deepEqual(atEnd.queued, [queued.id], 'the steered message is still queued');
        atEnd.id = queued.id;
        call.send([{ text: ANSWER }]);
      } catch (e) { call.send([{ text: ANSWER }]); throw e; } else call.send([{ text: ANSWER }]);
      call.end();
    } });
    if (!p) return;
    const { srv, bot, run, finished, gw } = p;
    const first = await run('PILOT_REQUEST: list the jobs');
    const done = await finished(first.id);
    assert.equal(done.status, 'success', JSON.stringify(done));
    assert.ok(!done.steered?.length, 'the run did not read it');
    assert.ok(!atEnd.steered?.length, 'and was never told it was read');
    const second = await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.find((r) => r.id !== first.id), { what: 'the steered message to run on its own' });
    assert.equal((await finished(second.id)).status, 'success');
    assert.equal(JSON.stringify(gw.turns().map((turn) => turn.body)).includes('STEERED_WORDS'), true, 'the model got it in the run of its own');
    assert.equal(JSON.stringify(gw.turns().slice(0, 1).map((turn) => turn.body)).includes('STEERED_WORDS'), false, 'and not before');
    assert.deepEqual((await srv.api(`/bots/${bot.id}`)).data.queued || [], []);
  });
}

// A one-pixel image the workspace tool reads. Gemini models take images in a tool result; the fixture model's name must be one the CLI
// knows as one that does, or it leaves the picture out of the request.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=';
test('an image a tool returns reaches the model as an image', { timeout: 120_000 }, async (t) => {
  const p = await pilot(t, { models: ['gemini-2.5-pro'], botOptions: { allowedTools: ['Read'] }, respond: async (call) => {
    if (!resultsIn(call)) call.send([useTool(call, 'workspace', 'read_file', { path: 'pixel.png' })]);
    else call.send([{ text: 'I can see the image.' }]);
    call.end();
  } });
  if (!p) return;
  const workspace = path.join(p.srv.data, 'workspaces', p.bot.id);
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'pixel.png'), Buffer.from(PNG, 'base64'));
  assert.equal((await p.finished((await p.run('Look at pixel.png in your workspace.')).id)).result, 'I can see the image.');
  const part = p.gw.turns().flatMap((turn) => turn.body.contents).flatMap((c) => c.parts || []).find((x) => x.functionResponse?.parts?.some((y) => y.inlineData));
  assert.ok(part, 'the model got the picture as image data: ' + results(p.gw).join('|'));
  assert.deepEqual(part.functionResponse.parts[0].inlineData, { mimeType: 'image/png', data: PNG });
});
