// A bot's run and a Chief's turn are ended when they have been silent too long (#187, ADR 043): no line at all from
// Claude Code for 20 minutes. A run that keeps working goes on, up to the ceiling of 4 hours (run-limit.test.js).
// On this server the 20 minutes pass when a test says so, 15 at a time (fifteenMinutesPass): with a silence of under a second a
// run on a busy machine was ended before its stand-in had started (#2601).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, heldRun, feed, waitFor } = require('./helpers');
const { SILENCE_ON_SIGNAL, fifteenMinutesPass } = require('./run-limit-helpers');

const IDLE = 'I stopped because nothing happened for 20 minutes: I seemed stuck. Send it again, or break it into smaller pieces.';

let srv; let f;
before(async () => {
  srv = await startServer({ env: SILENCE_ON_SIGNAL });
  f = await feed(srv);
  await f.wait('hello');
});
after(async () => { f?.close(); await srv.stop(); });

// The stand-in Claude writes what is in events-<n>.json as it grows: one tool step more, which botdot has heard.
const step = async (run, rec, events, i) => {
  events.push({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command: 'true' } }] } });
  events.push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: '' }] } });
  fs.writeFileSync(path.join(srv.out, `events-${rec.n}.json`), JSON.stringify(events));
  await waitFor(async () => JSON.stringify((await srv.api(`/runs/${run.id}`)).data.events).includes(`"tool_use_id":"t${i}"`), { what: `step ${i} to be heard` });
};
const statusOf = async (run) => (await srv.api(`/runs/${run.id}?events=0`)).data.status;

test('a run that keeps working goes on past the silence, and is ended once it is silent that long', async () => {
  const bot = await makeBot(srv, { name: 'Busy One', emoji: '🐝' });
  const { run, rec } = await heldRun(srv, bot, 'Rebase it');
  const events = [];
  for (let i = 0; i < 4; i++) { await step(run, rec, events, i); await fifteenMinutesPass(srv); }
  await step(run, rec, events, 4); // the stand-in is there to say it
  assert.equal(await statusOf(run), 'running', 'working for three times the silence, and still going');
  await fifteenMinutesPass(srv);
  await fifteenMinutesPass(srv);
  const ended = await srv.finished(run.id);
  assert.deepEqual([ended.status, ended.endedBy, ended.problem, ended.error], ['error', 'idle', IDLE, IDLE]);
  const event = (await f.wait('run_finished', (d) => d.id === run.id)).data;
  assert.deepEqual([event.status, event.endedBy, event.problem], ['error', 'idle', IDLE]);
  srv.unhold();
});

test("a Chief's turn that is silent that long ends with the silence's sentence", async () => {
  srv.hold();
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Think quietly' } });
  await srv.nextRun((x) => !!x.botdot && x.stdin.includes('Think quietly'), 'the Chief turn');
  let reply = null;
  f.wait('chief_reply', (d) => d.chatId === chat.id).then((e) => { reply = e.data; }, () => {});
  await fifteenMinutesPass(srv);
  assert.equal(reply, null, 'not after 15 minutes');
  // Until it ends: botdot may have heard its first line only now, and the silence counts from there.
  await waitFor(async () => { await fifteenMinutesPass(srv); return reply; }, { what: "the Chief's turn to end" });
  assert.deepEqual([reply.status, reply.error], ['error', IDLE]);
  srv.unhold();
});
