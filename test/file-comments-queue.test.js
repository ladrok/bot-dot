// A comment that was sent in a message that waited its turn and was stopped or taken back is a draft again (ADR 329).
// One run at a time, so the owner's message waits behind a run that goes.
process.env.BOT_DOT_RUNS_MAX = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, makeBot, heldRun, self, waitFor } = require('./helpers');

let srv; let bot;
before(async () => { srv = await startServer(); bot = await makeBot(srv, { name: 'QA Tester', emoji: '🧪' }); });
after(async () => { srv.unhold(); await srv.stop(); });

const url = (more = '') => `/bots/${bot.id}/file-comments${more}`;
const FILE = 'reports/qa.md';
const add = () => srv.api(url(), { method: 'POST', body: { path: FILE, quote: 'Karta zatwierdzenia.', before: '', after: '', text: 'Dopisz komputer.' } });
const states = async () => (await srv.api(url(`?path=${FILE}`))).data.comments.map((c) => c.state);
const sendDrafts = async () => {
  const sent = await srv.api(url('/send'), { method: 'POST', body: { path: FILE } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  return sent.data;
};

test('a message that waits its turn gives its comments back when it is stopped or taken back', async () => {
  srv.hold();
  await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Keep busy.' } });
  const busy = await srv.nextRun((x) => x.self?.env && x.stdin.includes('Keep busy.'), 'a run that keeps the bot busy');
  await add();
  const waiting = await sendDrafts();
  assert.equal(waiting.run.status, 'queued', JSON.stringify(waiting.run));
  assert.deepEqual(await states(), ['sent']);
  assert.equal((await srv.api(`/runs/${waiting.run.id}/stop`, { method: 'POST' })).status, 200, 'Stop takes the waiting message away');
  assert.deepEqual(await states(), ['draft']);
  const again = await sendDrafts();
  assert.deepEqual(await states(), ['sent']);
  assert.equal((await srv.api(`/bots/${bot.id}/queued/${again.run.id}`, { method: 'DELETE' })).status, 200, 'the owner takes it back');
  assert.deepEqual(await states(), ['draft']);
  srv.release(busy);
});

test('comments in a message steered into a run come back when that run ends without answering them', async () => {
  const mine = await makeBot(srv, { name: 'Steered Writer', emoji: '🪶' });
  const h = await heldRun(srv, mine, 'Keep busy.');
  const u = (more = '') => `/bots/${mine.id}/file-comments${more}`;
  await srv.api(u(), { method: 'POST', body: { path: FILE, quote: 'Karta zatwierdzenia.', before: '', after: '', text: 'Dopisz komputer.' } });
  const sent = await srv.api(u('/send'), { method: 'POST', body: { path: FILE } });
  assert.equal(sent.data.run.status, 'queued', JSON.stringify(sent.data));
  assert.equal((await srv.api(`/bots/${mine.id}/queued/${sent.data.run.id}/steer`, { method: 'POST' })).status, 200);
  const read = (await self(srv, h.token, 'steer')).data.hookSpecificOutput?.additionalContext;
  assert.match(read, /Comments on reports\/qa\.md/, 'the run read the message');
  const states = async () => (await srv.api(u(`?path=${FILE}`))).data.comments.map((c) => c.state);
  assert.deepEqual(await states(), ['sent'], 'while the run goes, the bot may still answer');
  srv.release(h.rec);
  await waitFor(async () => (await states()).every((x) => x === 'draft'), { what: 'the run that read them to give them back' });
});
