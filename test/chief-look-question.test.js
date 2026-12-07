// The Chief asks the owner what it does not know (ADR 305): a look on a real botdot server with the stand-in Claude. A plain look
// is told it may ask one question; the one it asks is marked as the Chief's own, ends with "Don't ask me these", and counts once.
// The limits and the shapes are in questions.test.js; this is the wiring: what the look is told, the chat, the file and the switch.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, waitFor } = require('./helpers');

const ENV = { BOT_DOT_LOOK_ON_DEMAND: '1' };
const BLOCK = /this look may ask the owner one question/;
const QUESTION = 'You mention Anna often: is she your co-founder or a client?';
const ASKED = `${QUESTION}\n[[choices: Co-founder | Client]]\n[[asks: Anna]]`;
let srv;
before(async () => {
  srv = await startServer({ env: ENV });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
});
after(async () => { await srv.stop(); });

const lookNow = async (kind) => (await srv.api('/chief/look', { method: 'POST', ...(kind ? { body: { kind } } : {}) })).data;
const lookRuns = () => srv.runs().filter((x) => x.args.includes('🧭 Chief of Staff · look'));
const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const status = async () => (await srv.api('/settings/writing-first')).data.writingFirst;
const asked = () => { try { return JSON.parse(fs.readFileSync(path.join(srv.data, 'questions.json'), 'utf8')).asked; } catch { return []; } };
let chatId;

test('a plain look is told it may ask one question, the switch starts on, and the question it asks is the Chief\'s own, with "Don\'t ask me these" last', async () => {
  assert.equal((await status()).questions, true);
  srv.reply(ASKED);
  const r = await lookNow();
  assert.deepEqual([r.looked, r.posted], [true, true]);
  chatId = r.chatId;
  assert.match(lookRuns().at(-1).stdin, BLOCK);
  assert.match(lookRuns().at(-1).stdin, /\[\[asks: who or what it is about/);
  const chat = await chatOf(chatId);
  const { at, lookId, answerKey, ...m } = chat.messages[0];
  assert.match(answerKey, /^ans-[0-9a-f]{24}$/);
  assert.deepEqual(m, { role: 'chief', text: QUESTION, unasked: true, startedBy: 'botdot', asks: true, choices: ['Co-founder', 'Client', "Don't ask me these"] });
  assert.deepEqual(asked().map((x) => x.topic), ['Anna'], 'counted once, with its topic');
  const raised = JSON.parse(fs.readFileSync(path.join(srv.data, 'looks.json'), 'utf8')).raised;
  assert.equal(raised[0].text, QUESTION, 'recorded without its marks');
});

test('a second question the same day is not offered, and one the look writes anyway is refused', async () => {
  srv.reply(ASKED.replace('Anna', 'Piotr'));
  const r = await lookNow();
  assert.deepEqual([r.looked, r.posted], [true, false]);
  assert.doesNotMatch(lookRuns().at(-1).stdin, BLOCK, 'not told it may');
  assert.equal((await chatOf(chatId)).messages.length, 1, 'nothing was posted');
  assert.equal(asked().length, 1, 'nothing was counted');
});

test('a brief, a close of the day and a hand-off are never offered one', async () => {
  for (const kind of ['brief', 'wrap', 'handoff']) {
    srv.reply('NOTHING');
    await lookNow(kind);
    assert.doesNotMatch(lookRuns().at(-1).stdin, BLOCK, kind);
  }
});

test('the turn after the question knows what it asked and how to switch the questions off', async () => {
  srv.reply('Noted.');
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text: 'Co-founder' } });
  await waitFor(async () => { const c = await chatOf(chatId); return !c.busy && !c.messages.at(-1).pending ? c : null; }, { what: 'the Chief to reply' });
  const turn = srv.runs().filter((x) => x.args.includes('🧭 Chief of Staff') && !x.args.includes('🧭 Chief of Staff · look')).at(-1);
  assert.match(turn.stdin, new RegExp(`<your-unasked-message>\\n${QUESTION.replace(/[.?]/g, '\\$&')}\\n\\nPossible answers: Co-founder \\| Client \\| Don't ask me these\\n</your-unasked-message>`), 'the turn knows what it asked');
  assert.match(turn.system, /set questions: false with writing_first/, 'and how to switch it off');
  assert.match(turn.stdin, /set questions to false with writing_first/, 'the note that comes with a look\'s message says it too');
});

test('"Don\'t ask me these": the Chief\'s tool switches questions off for good, and on again; it survives a restart', async () => {
  const fresh = await startServer({ env: ENV });
  try {
    await fresh.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
    assert.equal((await fresh.asChief('/settings/writing-first', { method: 'PUT', body: { questions: false } })).data.writingFirst.questions, false);
    assert.equal((await fresh.asChief('/settings/writing-first', { method: 'PUT', body: { questions: 'no' } })).status, 400, 'a wrong value is refused');
    await fresh.stop();
    const next = await startServer({ dir: fresh.dir, env: ENV });
    try {
      assert.equal((await next.api('/settings/writing-first')).data.writingFirst.questions, false, 'after a restart');
      await next.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
      next.reply(ASKED);
      const r = (await next.api('/chief/look', { method: 'POST' })).data;
      assert.deepEqual([r.looked, r.posted], [true, false], 'a question written anyway is refused');
      assert.doesNotMatch(next.runs().filter((x) => x.args.includes('🧭 Chief of Staff · look')).at(-1).stdin, BLOCK);
      assert.equal((await next.asChief('/settings/writing-first', { method: 'PUT', body: { questions: true } })).data.writingFirst.questions, true);
      next.reply(ASKED);
      assert.equal((await (await next.api('/chief/look', { method: 'POST' })).data).posted, true, 'asked again once the owner says so');
      assert.match(next.runs().filter((x) => x.args.includes('🧭 Chief of Staff · look')).at(-1).stdin, BLOCK);
    } finally { await next.stop(); }
  } finally { await fresh.stop().catch(() => {}); }
});

test('a restart keeps what was asked: the day\'s question is not asked twice', async () => {
  await srv.stop();
  srv = await startServer({ dir: srv.dir, env: ENV });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  srv.reply(ASKED.replace('Anna', 'Piotr'));
  const r = await lookNow();
  assert.deepEqual([r.looked, r.posted], [true, false]);
  assert.doesNotMatch(lookRuns().at(-1).stdin, BLOCK);
});
