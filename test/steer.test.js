// The owner steers a waiting message into the run that is going (#173, ADR 040; docs/api.md "Steer"): a press on
// "Steer" marks it, and the run reads it at its next tool call, through the hook botdot gives the run. Here the
// test calls what the hook calls, with the run's key, as each tool call of the run would; the hook itself is
// run once against the server. Against a real botdot server and the stand-in for Claude, whose runs are held
// and released: no test here waits for a time to pass.
// Tests here count on work for a busy bot waiting its turn: one run of a bot at a time (ADR 062 lets three go at
// once, and at that limit the same holds).
process.env.BOT_DOT_RUNS_MAX = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { rpcClient } = require('./memory-helpers');
const { startServer, restartServer, makeBot, heldRun, self, hookCall, waitFor, feed, readData, setQueue, sleep } = require('./helpers');

let srv;
before(async () => { srv = await startServer(); });
after(() => { srv.unhold(); return srv.stop(); });

const send = (on, bot, body) => on.api(`/bots/${bot.id}/run`, { method: 'POST', body });
const steer = (on, bot, id) => on.api(`/bots/${bot.id}/queued/${id}/steer`, { method: 'POST' });
const takeBack = (on, bot, id) => on.api(`/bots/${bot.id}/queued/${id}`, { method: 'DELETE' });
const runsOf = async (on, bot) => (await on.api(`/runs?botId=${bot.id}`)).data;
const botOf = async (on, bot) => (await on.api(`/bots/${bot.id}`)).data;
const waitingIn = (on, bot) => (readData(on.data, 'queue.json').queues[bot.id] || []);
const ranAll = (on, bot, n) => waitFor(async () => { const r = await runsOf(on, bot); return r.length === n && r.every((x) => x.status !== 'running') ? r : null; }, { timeout: 30_000, what: `${n} runs of ${bot.name}` });
const isRunOf = (bot) => (x) => x.args.includes(`${bot.emoji} ${bot.name}`);
// What the hook asks after a tool call of the run: the context Claude is handed, or null for nothing.
const toolCall = async (on, token) => (await self(on, token, 'steer')).data.hookSpecificOutput?.additionalContext ?? null;
const upload = async (on, bot, name = 'where.txt') => (await on.api(`/uploads?to=bot:${bot.id}`, { method: 'POST', raw: Buffer.from('host: staging-vm\n'), headers: { 'X-File-Name': name } })).data;

test('the features name it', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('steer'));
});

test('a steered message is read by the run that is going at its next tool call, in the same run, and stands in its record', async (t) => {
  const bot = await makeBot(srv, { name: 'Buildr Migrator', emoji: '🏗️' });
  const f = await feed(srv);
  t.after(() => f.close());
  await f.wait('hello');
  srv.reply('Moved, with access from Homelab Admin.');
  const h = await heldRun(srv, bot, 'Move the build to staging-vm');
  const file = await upload(srv, bot);
  const w = (await send(srv, bot, { prompt: 'staging-vm access mozesz dostac od Homelab Admin', attachments: [file], key: 'steer-key-1' })).data;
  assert.equal(w.status, 'queued');
  // Nothing was steered yet: a tool call reads nothing.
  assert.equal(await toolCall(srv, h.token), null);

  const s = await steer(srv, bot, w.id);
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.deepEqual(s.data.queued.map((q) => [q.id, q.steering]), [[w.id, true]]);
  // Still waiting, on disk, marked for the run that is going; the list and the feed say it is steered.
  assert.deepEqual(waitingIn(srv, bot).map((x) => [x.runId, x.steering]), [[w.id, h.run.id]]);
  assert.deepEqual((await botOf(srv, bot)).queued.map((q) => [q.id, q.text, q.steering]), [[w.id, 'staging-vm access mozesz dostac od Homelab Admin', true]]);
  await f.wait('queued', (d) => d.botId === bot.id && d.queued[0]?.steering === true);
  // Pressed again: steered once.
  assert.equal((await steer(srv, bot, w.id)).status, 200);

  // The run's next tool call: the hook is answered with the message, in botdot's words, and its file.
  const read = await toolCall(srv, h.token);
  assert.match(read, /The owner has sent you a message while you work/);
  assert.ok(read.includes('staging-vm access mozesz dostac od Homelab Admin'));
  assert.ok(read.includes(file.file), 'told of its file');
  // Read once: the next tool call reads nothing.
  assert.equal(await toolCall(srv, h.token), null);
  // It left the list, and is on the run's record, in order, with when it was sent and read.
  assert.deepEqual((await botOf(srv, bot)).queued, []);
  assert.deepEqual(waitingIn(srv, bot), []);
  const going = (await srv.api(`/runs/${h.run.id}?events=0`)).data;
  assert.deepEqual(going.steered.map((x) => [x.id, x.text, x.attachments.map((a) => a.file), x.at]), [[w.id, 'staging-vm access mozesz dostac od Homelab Admin', [file.file], w.queuedAt]]);
  assert.ok(Date.parse(going.steered[0].readAt) >= Date.parse(w.queuedAt));
  const said = (await f.wait('run_steered', (d) => d.runId === h.run.id)).data;
  assert.deepEqual([said.chat, said.botId, said.steered.map((x) => x.id)], [`bot:${bot.id}`, bot.id, [w.id]]);
  // After it was read, Steer and Take back find it started.
  assert.deepEqual([(await steer(srv, bot, w.id)).status, (await takeBack(srv, bot, w.id)).status], [409, 409]);
  // Sent again with its key: nothing more waits.
  const again = await send(srv, bot, { prompt: 'staging-vm access mozesz dostac od Homelab Admin', key: 'steer-key-1' });
  assert.deepEqual([again.status, again.data.again, again.data.id], [200, true, h.run.id]);
  assert.deepEqual(waitingIn(srv, bot), []);

  srv.unhold();
  srv.release(h.rec);
  const runs = await ranAll(srv, bot, 1);
  assert.deepEqual(runs.map((r) => [r.id, r.status, r.steered.length]), [[h.run.id, 'success', 1]], 'no second run for it');
  await sleep(300);
  assert.equal(srv.runs().filter(isRunOf(bot)).length, 1);
});

test('a message that is not steered waits and starts as its own run; one steered but not read before the end starts once, right after', async () => {
  const bot = await makeBot(srv, { name: 'Late Reader', emoji: '🐢' });
  const h = await heldRun(srv, bot, 'A long task');
  const one = (await send(srv, bot, { prompt: 'Steered but never read' })).data;
  const two = (await send(srv, bot, { prompt: 'Not steered' })).data;
  assert.equal((await steer(srv, bot, one.id)).status, 200);
  assert.deepEqual((await botOf(srv, bot)).queued.map((q) => [q.id, q.steering]), [[one.id, true], [two.id, undefined]]);
  srv.unhold();
  srv.release(h.rec);
  const runs = await ranAll(srv, bot, 3);
  const prompts = srv.runs().filter(isRunOf(bot)).map((x) => x.stdin.split('\n')[0]);
  assert.deepEqual(prompts, ['A long task', 'Steered but never read', 'Not steered'], 'each once, the owner\'s in the order sent');
  assert.deepEqual(runs.find((r) => r.id === h.run.id).steered, undefined);
  assert.equal(runs.find((r) => r.id === one.id).prompt, 'Steered but never read', 'under the id it waited with');
});

test('Take back after Steer, before the run read it: the text and files come back and the run never sees it', async () => {
  const bot = await makeBot(srv, { name: 'Taker', emoji: '🫳' });
  const h = await heldRun(srv, bot, 'Work');
  const file = await upload(srv, bot);
  const w = (await send(srv, bot, { prompt: 'Never mind this', attachments: [file] })).data;
  assert.equal((await steer(srv, bot, w.id)).status, 200);
  const back = await takeBack(srv, bot, w.id);
  assert.deepEqual([back.status, back.data.text, back.data.attachments.map((a) => a.file)], [200, 'Never mind this', [file.file]]);
  assert.equal(await toolCall(srv, h.token), null);
  assert.equal((await steer(srv, bot, w.id)).status, 404);
  srv.unhold();
  srv.release(h.rec);
  const [run] = await ranAll(srv, bot, 1);
  assert.equal(run.steered, undefined);
});

test('a run that cannot be steered, or a bot that is free, answers 409 and the message keeps waiting', async (t) => {
  const bot = await makeBot(srv, { name: 'Chief Worker', emoji: '🧑‍💼' });
  // A run the Chief asked for: its reply goes to the Chief.
  srv.hold();
  const byChief = await srv.asChief(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'The Chief asks' } });
  const rec = await srv.nextRun((x) => isRunOf(bot)(x) && x.stdin.startsWith('The Chief asks'));
  const w = (await send(srv, bot, { prompt: 'Mine' })).data;
  const s = await steer(srv, bot, w.id);
  assert.equal(s.status, 409);
  assert.match(s.data.error, /Chief Worker is working on a request of the Chief's/);
  assert.deepEqual((await botOf(srv, bot)).queued.map((q) => [q.id, q.steering]), [[w.id, undefined]]);
  // The Chief's tools may not steer the owner's message.
  assert.equal((await srv.asChief(`/bots/${bot.id}/queued/${w.id}/steer`, { method: 'POST' })).status, 403);
  // Its hook hands it no message: only the runs that start beside it (ADR 105).
  assert.equal(await toolCall(srv, rec.self.env.RUN_TOKEN), null);
  srv.unhold();
  srv.release(rec);
  await ranAll(srv, bot, 2);
  assert.equal(byChief.status, 201);
  // An id the bot does not know.
  assert.equal((await steer(srv, bot, 'nope')).status, 404);
  t.diagnostic('the run the Chief asked for ended, and the message ran as its own run');
});

test('the run is given an http hook, which hands Claude what was steered and says nothing when nothing was', async () => {
  const bot = await makeBot(srv, { name: 'Hooked', emoji: '🪝' });
  const h = await heldRun(srv, bot, 'Work with hooks');
  const at = h.rec.args.indexOf('--settings');
  assert.ok(at > 0, 'a settings file is given');
  const hooks = h.rec.settings?.hooks?.PostToolUse;
  assert.equal(hooks?.length, 1);
  assert.equal(hooks[0].matcher, '*');
  const hook = hooks[0].hooks[0];
  assert.deepEqual([hook.type, new URL(hook.url).hostname, new URL(hook.url).pathname], ['http', '127.0.0.1', '/api/self/session/steer']);
  assert.deepEqual(hook.headers, { 'X-Run-Token': h.token, 'X-Bot-Dot': '1' });
  assert.equal(h.rec.settingsMode, 0o600, 'its key only in a private file');
  assert.ok(!h.rec.args.some((a) => a.includes(h.token)), 'and on no command line');
  // Claude Code posts the call with the tool's output, which can be larger than any body botdot reads.
  const call = { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_response: 'x'.repeat(2e6) };
  assert.deepEqual(await hookCall(h.rec.settings, call), {}, 'nothing steered: nothing said');
  const w = (await send(srv, bot, { prompt: 'Use port 2222' })).data;
  await steer(srv, bot, w.id);
  const out = await hookCall(h.rec.settings, call);
  assert.deepEqual(Object.keys(out), ['hookSpecificOutput']);
  assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.ok(out.hookSpecificOutput.additionalContext.includes('Use port 2222'));
  assert.deepEqual(await hookCall(h.rec.settings, call), {}, 'read once');
  srv.unhold();
  srv.release(h.rec);
  await ranAll(srv, bot, 1);
});

// A call as Claude Code posts it: its own fields first (a subagent's call has agent_id and agent_type), then the tool's.
const posted = (event, extra = {}) => ({ session_id: 's1', transcript_path: '/tmp/s1.jsonl', cwd: '/tmp', prompt_id: 'p1', permission_mode: 'default', ...extra, effort: 'high', hook_event_name: event, tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: 'x'.repeat(2e6) });
const subagent = { agent_id: 'afa0df6c3a20b4795', agent_type: 'general-purpose' };
const contextOf = (out) => out.hookSpecificOutput ?? null;

test('the hook is for a failed tool call too: both events are given the same hook, and the Stop hook is beside them', async () => {
  const bot = await makeBot(srv, { name: 'Failer', emoji: '💥' });
  const h = await heldRun(srv, bot, 'Fail some tools');
  const { PostToolUse, PostToolUseFailure } = h.rec.settings.hooks;
  assert.deepEqual(Object.keys(h.rec.settings.hooks).sort(), ['PostToolUse', 'PostToolUseFailure', 'Stop']);
  assert.notDeepEqual(h.rec.settings.hooks.Stop, PostToolUse, 'its own route, not the tool hook');
  assert.deepEqual(PostToolUseFailure, PostToolUse);
  // A failed call picks up a steered message, and the answer is in the words of its own event.
  const w = (await send(srv, bot, { prompt: 'Try port 2222 instead' })).data;
  await steer(srv, bot, w.id);
  const out = contextOf(await hookCall(h.rec.settings, posted('PostToolUseFailure')));
  assert.equal(out.hookEventName, 'PostToolUseFailure');
  assert.ok(out.additionalContext.includes('Try port 2222 instead'));
  assert.deepEqual(await hookCall(h.rec.settings, posted('PostToolUseFailure')), {}, 'read once');
  srv.unhold();
  srv.release(h.rec);
  await ranAll(srv, bot, 1);
});

test('a tool call of a subagent takes nothing: the message waits for the run itself, at its next call', async () => {
  const bot = await makeBot(srv, { name: 'Delegator', emoji: '🧑‍🤝‍🧑' });
  const h = await heldRun(srv, bot, 'Delegate the search');
  const w = (await send(srv, bot, { prompt: 'Skip the archive folder' })).data;
  await steer(srv, bot, w.id);
  // A subagent's calls, after either event, are answered with nothing.
  for (const event of ['PostToolUse', 'PostToolUseFailure']) assert.deepEqual(await hookCall(h.rec.settings, posted(event, subagent)), {});
  // Still steered, on disk and in the list, and not on the run's record.
  assert.deepEqual(waitingIn(srv, bot).map((x) => [x.runId, x.steering]), [[w.id, h.run.id]]);
  assert.deepEqual((await botOf(srv, bot)).queued.map((q) => [q.id, q.steering]), [[w.id, true]]);
  assert.equal((await srv.api(`/runs/${h.run.id}?events=0`)).data.steered?.length ?? 0, 0);
  // The run's own call (no agent_id) reads it.
  const out = contextOf(await hookCall(h.rec.settings, posted('PostToolUse')));
  assert.ok(out.additionalContext.includes('Skip the archive folder'));
  assert.deepEqual((await botOf(srv, bot)).queued, []);
  assert.deepEqual((await srv.api(`/runs/${h.run.id}?events=0`)).data.steered.map((x) => x.id), [w.id]);
  srv.unhold();
  srv.release(h.rec);
  await ranAll(srv, bot, 1);
});

test("a subagent's login wait that ended for a steered message is the call that reads it", async (t) => {
  const bot = await makeBot(srv, { name: 'Handoff', emoji: '🤝' });
  const h = await heldRun(srv, bot, 'Have the helper log in');
  const vault = rpcClient(t, 'vault-mcp.js', { VAULT_URL: `${srv.base}/api/vault`, VAULT_TOKEN: h.token });
  const inVault = { ...subagent, tool_name: 'mcp__vault__request_login' };
  const waiting = vault.text('request_login', { site: 'shop.example.com', reason: 'To pay.' });
  const r = await waitFor(async () => (await srv.api('/vault/requests')).data.find((x) => x.site === 'shop.example.com'), { what: 'the login request' });
  const w = (await send(srv, bot, { prompt: 'Use the other shop instead' })).data;
  await steer(srv, bot, w.id);
  // The wait ends for the message, and tells the one waiting that it follows.
  assert.match(await waiting, /their message follows/);
  // That subagent's other calls take nothing; a call of the tool that waited, from the run's own agent or not, does as it is.
  assert.deepEqual(await hookCall(h.rec.settings, { ...posted('PostToolUse', subagent), tool_name: 'Bash' }), {});
  assert.deepEqual((await botOf(srv, bot)).queued.map((q) => [q.id, q.steering]), [[w.id, true]], 'still waiting');
  // The call that reports on request_login takes it: asking again would end at once, with nobody to read it.
  const out = contextOf(await hookCall(h.rec.settings, { ...posted('PostToolUse', subagent), tool_name: inVault.tool_name }));
  assert.ok(out.additionalContext.includes('Use the other shop instead'));
  assert.deepEqual((await botOf(srv, bot)).queued, []);
  assert.deepEqual((await srv.api(`/runs/${h.run.id}?events=0`)).data.steered.map((x) => x.id), [w.id]);
  // Read once; and with no wait ended for steered, that call takes nothing.
  assert.deepEqual(await hookCall(h.rec.settings, { ...posted('PostToolUse', subagent), tool_name: inVault.tool_name }), {});
  const w2 = (await send(srv, bot, { prompt: 'And the blue one' })).data;
  await steer(srv, bot, w2.id);
  assert.deepEqual(await hookCall(h.rec.settings, { ...posted('PostToolUse', subagent), tool_name: inVault.tool_name }), {});
  assert.deepEqual((await botOf(srv, bot)).queued.map((q) => q.id), [w2.id], 'still the run\'s own to read');
  await takeBack(srv, bot, w2.id);
  await srv.api(`/vault/requests/${r.id}`, { method: 'POST', body: { action: 'decline' } });
  srv.unhold();
  srv.release(h.rec);
  await ranAll(srv, bot, 1);
});

test("a login wait that ended for a message taken back leaves no promise for the next one", async (t) => {
  const bot = await makeBot(srv, { name: 'Takeback', emoji: '↩️' });
  const h = await heldRun(srv, bot, 'Have the helper log in');
  const vault = rpcClient(t, 'vault-mcp.js', { VAULT_URL: `${srv.base}/api/vault`, VAULT_TOKEN: h.token });
  const inVault = { ...posted('PostToolUse', subagent), tool_name: 'mcp__vault__request_login' };
  const waiting = vault.text('request_login', { site: 'shop.example.com', reason: 'To pay.' });
  await waitFor(async () => (await srv.api('/vault/requests')).data.find((x) => x.site === 'shop.example.com'), { what: 'the login request' });
  const a = (await send(srv, bot, { prompt: 'Message A' })).data;
  await steer(srv, bot, a.id);
  assert.match(await waiting, /their message follows/);
  // The owner takes A back; the helper asks again and the owner approves it as it is; then B is steered.
  await takeBack(srv, bot, a.id);
  // A message steered after the wait ended was never promised to that helper, whatever else is marked.
  const early = (await send(srv, bot, { prompt: 'Message C' })).data;
  await steer(srv, bot, early.id);
  assert.deepEqual(await hookCall(h.rec.settings, inVault), {});
  assert.deepEqual((await botOf(srv, bot)).queued.map((q) => q.id), [early.id], 'still the run\'s own to read');
  await takeBack(srv, bot, early.id);
  // The first request stays open after its wait ended for A, and a second ask for the same site joins it, so the
  // owner answers it first (saving the login, not declining it: a decline would refuse the helper's next ask for a
  // week). Only then does the helper ask again, and its ask is a request of its own that the owner can tell apart.
  const first = await waitFor(async () => (await srv.api('/vault/requests')).data.find((x) => x.site === 'shop.example.com'), { what: 'the first login request' });
  assert.equal((await srv.api(`/vault/requests/${first.id}`, { method: 'POST', body: { action: 'save', password: 'hunter2' } })).status, 200);
  const again = vault.text('request_login', { site: 'shop.example.com', reason: 'To pay.' });
  const r2 = await waitFor(async () => (await srv.api('/vault/requests')).data.find((x) => x.site === 'shop.example.com' && x.id !== first.id), { what: 'the second login request' });
  await srv.api(`/vault/requests/${r2.id}`, { method: 'POST', body: { action: 'decline' } });
  await again;
  const b = (await send(srv, bot, { prompt: 'Message B' })).data;
  await steer(srv, bot, b.id);
  // That helper was never told a message follows: its call takes nothing, and B stays for the run's own agent.
  assert.deepEqual(await hookCall(h.rec.settings, inVault), {});
  assert.deepEqual((await botOf(srv, bot)).queued.map((q) => [q.id, q.steering]), [[b.id, true]]);
  assert.equal((await srv.api(`/runs/${h.run.id}?events=0`)).data.steered?.length ?? 0, 0);
  const out = contextOf(await hookCall(h.rec.settings, posted('PostToolUse')));
  assert.ok(out.additionalContext.includes('Message B'));
  srv.unhold();
  srv.release(h.rec);
  await ranAll(srv, bot, 1);
});

test('a later run is told what the owner steered into an earlier one', async () => {
  const bot = await makeBot(srv, { name: 'Rememberer', emoji: '🧠' });
  srv.reply('First done.');
  const h = await heldRun(srv, bot, 'The first task');
  const w = (await send(srv, bot, { prompt: 'Also tidy the logs' })).data;
  await steer(srv, bot, w.id);
  await toolCall(srv, h.token);
  srv.unhold();
  srv.release(h.rec);
  await ranAll(srv, bot, 1);
  await send(srv, bot, { prompt: 'What did I ask?' });
  const rec = await srv.nextRun((x) => isRunOf(bot)(x) && x.stdin.startsWith('What did I ask?'));
  assert.match(rec.system, /The first task\nWhile you worked, the owner also wrote \(\d{4}-\d{2}-\d{2}[^)]*\):\nAlso tidy the logs\nYou replied:\nFirst done\./);
  await ranAll(srv, bot, 2);
});

test('after a restart a steered message that was not read is not lost and not delivered twice', async () => {
  let s2 = await startServer();
  try {
    const bot = await makeBot(s2, { name: 'Restarted', emoji: '🔁' });
    const h = await heldRun(s2, bot, 'Cut off');
    const w = (await send(s2, bot, { prompt: 'Steered before the restart' })).data;
    assert.equal((await steer(s2, bot, w.id)).status, 200);
    await s2.stop();
    s2.unhold();
    s2 = await restartServer(s2);
    const runs = await ranAll(s2, bot, 2);
    assert.deepEqual(runs.map((r) => [r.id, r.status]).sort(), [[h.run.id, 'interrupted'], [w.id, 'success']].sort());
    await sleep(300);
    assert.equal((await runsOf(s2, bot)).length, 2);
  } finally { s2.unhold(); await s2.stop(); }
});

test('after a restart a message the run read stays read: it starts nothing, and Steer, Take back and its key find that run', async () => {
  let s2 = await startServer();
  try {
    const bot = await makeBot(s2, { name: 'Read Before', emoji: '📖' });
    const h = await heldRun(s2, bot, 'Cut off after reading');
    const w = (await send(s2, bot, { prompt: 'Read before the restart', key: 'read-key-1' })).data;
    const waited = waitingIn(s2, bot);
    assert.equal((await steer(s2, bot, w.id)).status, 200);
    assert.match(await toolCall(s2, h.token), /Read before the restart/);
    await s2.stop();
    s2.unhold();
    // A crash after the run's record was written and before the queue was: the message is in both.
    s2 = await restartServer(s2, (data) => setQueue(data, (q) => { q.queues[bot.id] = waited.map((x) => ({ ...x, steering: h.run.id })); }));
    const runs = await ranAll(s2, bot, 1);
    assert.deepEqual(runs.map((r) => [r.id, r.status, r.steered.map((x) => x.id)]), [[h.run.id, 'interrupted', [w.id]]]);
    assert.deepEqual((await botOf(s2, bot)).queued, []);
    assert.deepEqual([(await steer(s2, bot, w.id)).status, (await takeBack(s2, bot, w.id)).status], [409, 409]);
    const again = await send(s2, bot, { prompt: 'Read before the restart', key: 'read-key-1' });
    assert.deepEqual([again.status, again.data.id], [200, h.run.id]);
    await sleep(300);
    assert.equal((await runsOf(s2, bot)).length, 1);
  } finally { s2.unhold(); await s2.stop(); }
});

test('ADR 278: what the owner steered into a run is among the words a note of it may quote', async () => {
  const bot = await makeBot(srv, { name: 'Steered Quote', emoji: '🗣️' });
  srv.reply('Done.');
  const h = await heldRun(srv, bot, 'Move the build to staging');
  const remember = (text, quote) => self(srv, h.token, 'memory', { action: 'add', text, quote }).then((r) => r.data);
  const w = (await send(srv, bot, { prompt: 'From now on I only use the Fish shell.', key: 'steer-quote-1' })).data;
  // Not read yet: the run was not handed it.
  assert.equal((await remember('Uses Fish', 'I only use the Fish shell')).note.source, 'bot');
  assert.equal((await steer(srv, bot, w.id)).status, 200);
  assert.match(await toolCall(srv, h.token), /Fish shell/);
  const kept = await remember('Only uses the Fish shell', 'From now on I only use the Fish shell');
  assert.equal(kept.note.source, 'owner');
  assert.equal((await remember('Moves the build', 'Move the build to staging')).note.source, 'owner', 'its task, as before');
});

// The Stop hook (ADR 040, amendment of 2026-12-03): the run's main agent is about to end with its final answer, and what
// was steered since its last tool call is read then, in the same run. Called as Claude Code would, with the answer it
// ends on in the body.
const stopCall = (h, text = 'All done.') => hookCall(h.rec.settings, { hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: text });

test('Stop: a message steered into the run is read when it is about to end, the run goes on, and it is read once', async () => {
  const bot = await makeBot(srv, { name: 'Stop Reader', emoji: '🛑' });
  const f = await feed(srv);
  srv.reply('Final answer for both.');
  const h = await heldRun(srv, bot, 'Write the report');
  const hooks = h.rec.settings.hooks.Stop;
  assert.equal(hooks?.length, 1, 'a run that takes steered messages is given the Stop hook');
  const hook = hooks[0].hooks[0];
  assert.deepEqual([hook.type, new URL(hook.url).hostname, new URL(hook.url).pathname], ['http', '127.0.0.1', '/api/self/session/steer-stop']);
  assert.deepEqual(hook.headers, { 'X-Run-Token': h.token, 'X-Bot-Dot': '1' });
  assert.equal(h.rec.settings.hooks.PostToolUse.length, 1, 'beside the tool hook');
  // Nothing steered: nothing said, and the run ends.
  assert.deepEqual(await stopCall(h), {});
  const w = (await send(srv, bot, { prompt: 'Also add a summary table', key: 'stop-key-1' })).data;
  assert.equal((await steer(srv, bot, w.id)).status, 200);
  const out = await stopCall(h, 'x'.repeat(2e6));
  assert.deepEqual(Object.keys(out).sort(), ['decision', 'reason'], 'the run is kept from ending, with the message as the reason');
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /The owner has sent you a message while you work/);
  assert.ok(out.reason.includes('Also add a summary table'));
  assert.match(out.reason, /had already written your final answer/);
  assert.match(out.reason, /replaces the earlier one/);
  // Read, and recorded as any steered message is: out of the queue, on the run, on the feed.
  assert.deepEqual(waitingIn(srv, bot), []);
  assert.deepEqual((await botOf(srv, bot)).queued, []);
  const going = (await srv.api(`/runs/${h.run.id}?events=0`)).data;
  assert.deepEqual(going.steered.map((x) => [x.id, x.text]), [[w.id, 'Also add a summary table']]);
  assert.deepEqual((await f.wait('run_steered', (d) => d.runId === h.run.id)).data.steered.map((x) => x.id), [w.id]);
  f.close();
  assert.deepEqual(await stopCall(h), {}, 'read once: the next Stop ends it');
  srv.unhold();
  srv.release(h.rec);
  const runs = await ranAll(srv, bot, 1);
  assert.deepEqual(runs.map((r) => [r.id, r.status, r.steered.length]), [[h.run.id, 'success', 1]], 'no run of its own for it');
});

test('Stop: a run is kept from ending at most three times, and what is steered after that starts as its own run', async () => {
  const bot = await makeBot(srv, { name: 'Stop Limit', emoji: '♾️' });
  const h = await heldRun(srv, bot, 'Never ending');
  for (let i = 1; i <= 3; i++) {
    const w = (await send(srv, bot, { prompt: `More ${i}` })).data;
    await steer(srv, bot, w.id);
    assert.equal((await stopCall(h)).decision, 'block', `kept from ending the ${i}. time`);
  }
  const last = (await send(srv, bot, { prompt: 'More 4' })).data;
  await steer(srv, bot, last.id);
  assert.deepEqual(await stopCall(h), {}, 'the fourth time it may end');
  assert.deepEqual(waitingIn(srv, bot).map((x) => [x.runId, x.steering]), [[last.id, h.run.id]], 'still waiting, steered');
  // The tool hook still reads it: the limit is on Stop alone.
  assert.match(await toolCall(srv, h.token), /More 4/);
  const again = (await send(srv, bot, { prompt: 'More 5' })).data;
  await steer(srv, bot, again.id);
  assert.deepEqual(await stopCall(h), {}, 'and Stop stays at its limit');
  srv.unhold();
  srv.release(h.rec);
  const runs = await ranAll(srv, bot, 2);
  assert.deepEqual(runs.find((r) => r.id === h.run.id).steered.map((x) => x.text), ['More 1', 'More 2', 'More 3', 'More 4']);
  assert.equal(runs.find((r) => r.id === again.id).prompt, 'More 5', 'the message that was not read starts as its own run');
});

test('Stop: its body is never looked into, so an answer that holds "agent_id" is the run\'s own end and reads the message', async () => {
  const bot = await makeBot(srv, { name: 'Stop Prefix', emoji: '🔖' });
  const h = await heldRun(srv, bot, 'Explain the hook fields');
  const w = (await send(srv, bot, { prompt: 'Also list the fields' })).data;
  assert.equal((await steer(srv, bot, w.id)).status, 200);
  const out = await hookCall(h.rec.settings, { hook_event_name: 'Stop', stop_hook_active: false, ...subagent, last_assistant_message: 'Claude Code sends "agent_id": "x" for a subagent.' });
  assert.equal(out.decision, 'block');
  assert.ok(out.reason.includes('Also list the fields'));
  srv.unhold();
  srv.release(h.rec);
  await ranAll(srv, bot, 1);
});

test('Stop: a run that takes no steered message has no Stop hook, and a call to the route for one reads nothing', async () => {
  const bot = await makeBot(srv, { name: 'Stop Chief Run', emoji: '🚫' });
  srv.hold();
  await srv.asChief(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'The Chief asks for a stop test' } });
  const rec = await srv.nextRun((x) => isRunOf(bot)(x) && x.stdin.startsWith('The Chief asks for a stop test'));
  assert.equal(rec.settings?.hooks?.Stop, undefined);
  const out = await self(srv, rec.self.env.RUN_TOKEN, 'steer-stop');
  assert.deepEqual([out.status, out.data], [200, {}]);
  assert.equal((await srv.api('/self/session/steer-stop', { method: 'POST', body: {}, headers: { 'X-Run-Token': 'nope' } })).status, 403);
  srv.unhold();
  srv.release(rec);
  await ranAll(srv, bot, 1);
});
