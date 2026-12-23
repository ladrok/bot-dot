// A bot's run and a Chief's turn that go on for 4 hours are ended (BUSY-003, ADR 012, ADR 043): the run is a failed run
// with `endedBy: "limit"`, the reply has the same sentence, and what waits behind either starts. The limit is one
// constant on the server; on these servers the 4 hours pass when a test says so (fourHoursPass). It counts from the
// run's start, the time the run waits for the owner included: a run that is ended while it waits for an OK keeps
// its card, and the yes starts the bot again.
// Tests here count on work for a busy bot waiting its turn: one run of a bot at a time (ADR 062 lets three go at
// once, and at that limit the same holds).
process.env.BOT_DOT_RUNS_MAX = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { startServer, makeBot, heldRun, feed, waitFor, fakeConnectedApp, connectorEnv } = require('./helpers');
const { rpcClient } = require('./memory-helpers');

const LIMIT = 'I stopped after 4 hours: this took too long. Send it again, or break it into smaller pieces.';
// The limit as it is, 4 hours, over for every run and turn that goes on now on that server, and for none that starts later.
const ON_SIGNAL = { NODE_OPTIONS: `--require=${JSON.stringify(path.join(__dirname, 'fixtures', 'run-limit-on-signal.js'))}` };
const fourHoursPass = (server) => process.kill(server.pid, 'SIGUSR2');

let app; let srv; let withApp; let f;
before(async () => {
  app = await fakeConnectedApp();
  [srv, withApp] = await Promise.all([
    startServer({ env: ON_SIGNAL }),
    startServer({ env: { ...app.env, ...ON_SIGNAL } }),
  ]);
  await app.connect(withApp);
  f = await feed(srv);
  await f.wait('hello');
});
after(async () => { f?.close(); await Promise.all([srv.stop(), withApp.stop()]); app.close(); });

const isRunOf = (bot) => (x) => x.args.includes(`${bot.emoji} ${bot.name}`);
const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;

test("a bot's run that goes on past the limit is ended with endedBy limit, and the owner's message that waited starts", async () => {
  const bot = await makeBot(srv, { name: 'Goes On', emoji: '🐢' });
  const first = await heldRun(srv, bot, 'The endless one');
  const waiting = (await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'And this' } })).data;
  assert.equal(waiting.status, 'queued');
  assert.equal((await srv.api(`/runs/${first.run.id}?events=0`)).data.status, 'running', 'not before the limit');
  fourHoursPass(srv);
  const ended = await srv.finished(first.run.id);
  assert.deepEqual([ended.status, ended.endedBy, ended.problem, ended.error], ['error', 'limit', LIMIT, LIMIT]);
  const listed = (await srv.api(`/runs?botId=${bot.id}`)).data.find((r) => r.id === first.run.id);
  const event = (await f.wait('run_finished', (d) => d.id === first.run.id)).data;
  assert.deepEqual([listed.endedBy, listed.problem, event.status, event.endedBy, event.problem], ['limit', LIMIT, 'error', 'limit', LIMIT]);
  // What waited behind it starts, with 4 hours of its own.
  srv.unhold();
  await srv.nextRun((x) => isRunOf(bot)(x) && x.stdin.startsWith('And this'), 'the waiting message to start');
  const next = await srv.finished(waiting.id);
  assert.deepEqual([next.prompt, next.status], ['And this', 'success']);
});

test("a Chief's turn that goes on past the limit ends with the limit's sentence, and the owner's message that waited starts", async () => {
  srv.hold();
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Think about everything' } });
  await srv.nextRun((x) => !!x.botdot && x.stdin.includes('Think about everything'), 'the Chief turn');
  const kept = (await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'And then this' } })).data;
  assert.equal(kept.queued.length, 1);
  fourHoursPass(srv);
  const reply = (await f.wait('chief_reply', (d) => d.chatId === chat.id)).data;
  assert.deepEqual([reply.status, reply.error], ['error', LIMIT]);
  srv.unhold();
  await srv.nextRun((x) => !!x.botdot && x.stdin.includes('And then this'), "the waiting message's turn");
  const now = await waitFor(async () => { const c = await chatOf(chat.id); return !c.busy && !c.messages.some((m) => m.pending) ? c : null; }, { what: 'the chat to be quiet' });
  assert.deepEqual(now.messages.slice(0, 3).map((m) => [m.role, m.error || m.text]), [['user', 'Think about everything'], ['chief', LIMIT], ['user', 'And then this']]);
  assert.deepEqual([now.messages.length, now.messages[3].role], [4, 'chief'], "the waiting message's own reply");
  assert.equal(now.messages[3].error, undefined, 'which has 4 hours of its own');
  assert.equal('stopped' in now.messages[1], false, 'the limit ends the turn alone');
});

test('a run the Chief started that the limit ended is passed on to the chat that started it: the Chief is told it failed, with the sentence', async () => {
  const bot = await makeBot(srv, { name: 'Too Long', emoji: '🦥' });
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  srv.hold();
  const run = (await srv.asChief(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Take your time' }, headers: { 'X-Chief-Chat': chat.id } })).data;
  await srv.nextRun(isRunOf(bot), 'the run to start');
  fourHoursPass(srv);
  const ended = (await f.wait('run_finished', (d) => d.id === run.id)).data;
  assert.deepEqual([ended.status, ended.endedBy, ended.passedOn], ['error', 'limit', true]);
  const turn = await srv.nextRun((x) => !!x.botdot && /^botdot writes this, not the user/m.test(x.stdin), "the Chief's turn");
  assert.equal(turn.botdot.env.CHIEF_CHAT_ID, chat.id);
  assert.match(turn.stdin, new RegExp(`has ended its run ${run.id}\\.\\nHow it ended: it failed\\.`));
  assert.ok(turn.stdin.includes(`<problem>\n${LIMIT}\n</problem>`));
  srv.unhold();
  await waitFor(async () => !(await chatOf(chat.id)).busy, { what: 'the turn to end' });
});

test('the limit counts the time a run waits for the owner: ended while it waits for an OK, its card stays and the yes starts the bot again', async (t) => {
  const bot = await makeBot(withApp, { name: 'Waits For OK', emoji: '✉️', connectors: ['gmail'] });
  const r = await heldRun(withApp, bot, 'Send Anna the mail');
  const tools = rpcClient(t, 'connectors-mcp.js', connectorEnv(withApp, r.token));
  const call = tools.call('connector_run', { app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: { recipient_email: 'anna@example.com', subject: 'Late', body: 'I will be late.' } }).catch(() => null);
  const cards = async () => (await withApp.api('/asks')).data.filter((a) => a.botId === bot.id);
  const held = await waitFor(async () => (await cards())[0], { what: 'the card of the action' });
  assert.equal(held.held, true);
  assert.equal((await withApp.api(`/runs/${r.run.id}?events=0`)).data.waitingFor, 'ok');
  // Nobody answers: the limit ends the run, long before the ten minutes of the wait are over.
  fourHoursPass(withApp);
  const ended = await withApp.finished(r.run.id);
  assert.deepEqual([ended.status, ended.endedBy, ended.problem], ['error', 'limit', LIMIT]);
  await call;
  const [card] = await cards();
  assert.deepEqual([card.id, card.held, typeof card.stoppedAt], [held.id, false, 'string']);
  // The late yes starts the bot again on that work, as after any run that failed (ADR 009, ADR 010).
  withApp.unhold();
  assert.deepEqual((await withApp.api(`/asks/${card.id}`, { method: 'POST', body: { yes: true } })).data.ok, true);
  const next = await waitFor(async () => (await withApp.api(`/runs?botId=${bot.id}`)).data.find((x) => x.continues === r.run.id), { what: 'the run that carries on' });
  await withApp.finished(next.id);
});
