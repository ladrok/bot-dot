// After a meeting ends (ADR 294, #1925), on a real botdot server with the stand-in Claude: a look that follows a meeting up
// ends with answer buttons whose last answer is a no, the no is recorded with the message (ADR 292), and the line that
// marks the message is shown nowhere. What a look is told of a meeting that ended, from a connected calendar, needs a real
// Composio account and is checked in app-signals by the unit tests of test/after-meeting.test.js.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, feed, waitFor } = require('./helpers');

let srv, f;
before(async () => {
  srv = await startServer({ env: { BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
  f = await feed(srv);
  await f.wait('hello');
});
after(async () => { f.close(); await srv.stop(); });

const read = (name, key) => { try { return JSON.parse(fs.readFileSync(path.join(srv.data, name), 'utf8'))[key]; } catch { return []; } };
const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const say = async (id, text) => {
  await srv.api(`/chief/chats/${id}/messages`, { method: 'POST', body: { text } });
  return waitFor(async () => { const c = await chatOf(id); return !c.busy && !c.messages.at(-1).pending ? c : null; }, { what: 'the Chief to reply' });
};

const OFFER = 'Planning ended a few minutes ago, with Anna Kowalska. Shall I add the to-dos?';

test('a look that follows a meeting up: buttons with the yes first and a no last, no [[ended]] shown, and the record says it was about a meeting', async () => {
  srv.reply(`${OFFER}\n[[choices: Yes, add the to-dos | No]]\n[[ended]]`);
  const r = (await srv.api('/chief/look', { method: 'POST' })).data;
  assert.deepEqual([r.looked, r.posted], [true, true]);
  const chat = await chatOf(r.chatId);
  assert.equal(chat.messages[0].text, OFFER);
  assert.deepEqual(chat.messages[0].choices, ['Yes, add the to-dos', 'No']);
  const [kept] = read('looks.json', 'raised');
  assert.deepEqual([kept.text, kept.noticed], [OFFER, 'ended']);
  const run = srv.runs().filter((x) => x.args.includes('🧭 Chief of Staff · look')).at(-1);
  assert.match(run.system, /Meeting ended:/, 'the look is told how to follow a meeting up');
  srv.reply('Fine, I will leave it.');
  await say(r.chatId, 'No');
  const offers = read('offers.json', 'offers');
  assert.deepEqual(offers.map((o) => [o.answer, o.text, o.by.id, o.source]), [['no', 'Shall I add the to-dos?', 'chief', 'look']], 'a no is recorded with the message');
});

test('and a yes to it is recorded as a yes: the owner\'s answer is what starts the work', async () => {
  srv.reply(`${OFFER}\n[[choices: Yes, draft the follow-up | No]]\n[[ended]]`);
  const r = (await srv.api('/chief/look', { method: 'POST' })).data;
  srv.reply('On it.');
  await say(r.chatId, 'Yes, draft the follow-up');
  assert.deepEqual(read('offers.json', 'offers').slice(-1).map((o) => o.answer), ['yes']);
});
