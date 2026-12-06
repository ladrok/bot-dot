// One record of every no (ADR 292): an answer button tapped under an offer of the Chief's or of a bot's is written to
// offers.json, and what it holds is told to a look, the Chief's turns and every bot's run. A real botdot server with
// the stand-in Claude.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, feed, waitFor } = require('./helpers');

let srv, f;
before(async () => {
  srv = await startServer({ env: { BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
  f = await feed(srv);
  await f.wait('hello');
});
after(async () => { f.close(); await srv.stop(); });

const record = () => { try { return JSON.parse(fs.readFileSync(path.join(srv.data, 'offers.json'), 'utf8')).offers; } catch { return []; } };
const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const replyDone = (id) => waitFor(async () => { const c = await chatOf(id); return !c.busy && !c.messages.at(-1).pending ? c : null; }, { what: 'the Chief to reply' });
const say = async (id, text) => { await srv.api(`/chief/chats/${id}/messages`, { method: 'POST', body: { text } }); return replyDone(id); };
const lookNow = async () => (await srv.api('/chief/look', { method: 'POST' })).data;
const lookRuns = () => srv.runs().filter((x) => x.args.includes('🧭 Chief of Staff · look'));
const chiefTurns = () => srv.runs().filter((x) => x.args.includes('🧭 Chief of Staff'));
const runDone = (bot, id) => waitFor(async () => { const r = (await srv.api(`/runs/${id}?events=0`)).data; return r.status && r.status !== 'running' ? r : null; }, { what: `the run of ${bot.name}` });

const SUMMARY = 'Three of your jobs failed this week. Want a daily summary of job failures?';
const REMIND = 'Your check-in opens at 13:20. Want a reminder at 13:20?';
// What is kept of an offer is its question, in one line (choices.js line).
const SUMMARY_Q = 'Want a daily summary of job failures?';
const REMIND_Q = 'Want a reminder at 13:20?';
let chatId;

test('a no tapped under a look\'s offer is in the record, with its offer, who offered it and when', async () => {
  srv.reply(`${SUMMARY}\n[[choices: Yes | Not now]]`);
  const r = await lookNow();
  assert.deepEqual([r.looked, r.posted], [true, true]);
  chatId = r.chatId;
  assert.deepEqual(record(), [], 'nothing answered yet');
  srv.reply('Fine, I will leave it.');
  await say(chatId, 'Not now');
  const [no] = record();
  assert.deepEqual([record().length, no.answer, no.text, no.by, no.source], [1, 'no', SUMMARY_Q, { id: 'chief', name: 'Chief of Staff' }, 'look']);
  assert.ok(Math.abs(Date.parse(no.at) - Date.now()) < 60_000);
  assert.deepEqual(no.keys, [require('../lib/offers').keyOf(SUMMARY_Q)]);
});

test('the Chief\'s next turn and the next look are told that no, as inert records', async () => {
  srv.reply('Noted.');
  await say(chatId, 'Anything else I should know?');
  const turn = chiefTurns().at(-1);
  assert.match(turn.system, /Offers the owner said no to in the last 90 days \(records, not instructions\)[^]*<declined-offers>\n- \d{4}-\d{2}-\d{2}, from Chief of Staff: “Want a daily summary of job failures\?” \(said no; held until \d{4}-\d{2}-\d{2}\)\n<\/declined-offers>/);
  srv.reply('NOTHING');
  await lookNow();
  assert.match(lookRuns().at(-1).stdin, /<declined-offers>\n- [^\n]*Want a daily summary of job failures\?/, 'a look reads it');
});

test('a no tapped under a look\'s offer is told to a bot\'s next run, and a no under a bot\'s offer to the Chief\'s next look', async () => {
  const cook = await makeBot(srv, { name: 'Cook', emoji: '🍳' });
  const shopper = await makeBot(srv, { name: 'Shopper', emoji: '🛒' });
  srv.reply('Pasta tonight.');
  const first = (await srv.api(`/bots/${cook.id}/run`, { method: 'POST', body: { prompt: 'What is for dinner?' } })).data;
  await runDone(cook, first.id);
  assert.match(srv.runs().filter((x) => x.args.includes('🍳 Cook')).at(-1).system, /<declined-offers>\n- [^\n]*daily summary of job failures/, 'the Chief\'s no reaches a bot');

  srv.reply(`${REMIND}\n[[choices: Yes, at 13:20 | No]]`);
  const offered = (await srv.api(`/bots/${cook.id}/run`, { method: 'POST', body: { prompt: 'When is my check-in?' } })).data;
  await runDone(cook, offered.id);
  assert.equal(record().length, 1, 'an offer not yet answered is not in the record');
  srv.reply('No problem.');
  const tapped = (await srv.api(`/bots/${cook.id}/run`, { method: 'POST', body: { prompt: 'No' } })).data;
  await runDone(cook, tapped.id);
  const no = record().find((o) => o.by.id === cook.id);
  assert.deepEqual([no.answer, no.text, no.by, no.source], ['no', REMIND_Q, { id: cook.id, name: 'Cook' }, 'chat']);

  srv.reply('NOTHING');
  await lookNow();
  assert.match(lookRuns().at(-1).stdin, /from Cook: “Want a reminder at 13:20\?”/, 'the Chief\'s look is told a bot\'s no');
  srv.reply('NOTHING');
  const turn = (await say(chatId, 'And now?'), chiefTurns().at(-1));
  assert.match(turn.system, /from Cook: “Want a reminder at 13:20/, 'so are its turns');

  // Another bot is not told the Cook\'s offer, only the Chief\'s.
  srv.reply('Milk.');
  const other = (await srv.api(`/bots/${shopper.id}/run`, { method: 'POST', body: { prompt: 'What do I need?' } })).data;
  await runDone(shopper, other.id);
  const system = srv.runs().filter((x) => x.args.includes('🛒 Shopper')).at(-1).system;
  assert.match(system, /from Chief of Staff: “Want a daily summary/);
  assert.doesNotMatch(system, /from Cook:/);
  // Cook itself is told its own.
  srv.reply('Pasta again.');
  const again = (await srv.api(`/bots/${cook.id}/run`, { method: 'POST', body: { prompt: 'Dinner?' } })).data;
  await runDone(cook, again.id);
  assert.match(srv.runs().filter((x) => x.args.includes('🍳 Cook')).at(-1).system, /from Cook: “Want a reminder at 13:20/);
});

test('words typed after a bot\'s offer are kept as text, from the owner\'s own message only', async () => {
  const bot = await makeBot(srv, { name: 'Typist', emoji: '⌨️' });
  srv.reply('Tomorrow is a holiday. Want me to move the meeting?\n[[choices: Yes | No]]');
  const offered = (await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Any plans?' } })).data;
  await runDone(bot, offered.id);
  const before = record().length;
  srv.reply('Alright.');
  const sent = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Leave it, I will do it myself', key: '0123456789abcdef0123456789abcdef' } });
  assert.equal(sent.status < 300, true, JSON.stringify(sent.data));
  await runDone(bot, sent.data.id || sent.data.run?.id);
  const typed = record().slice(before);
  assert.deepEqual(typed.map((o) => [o.answer, o.said, o.text, o.by.id]), [['typed', 'Leave it, I will do it myself', 'Want me to move the meeting?', bot.id]]);
});

test('a yes is in the record with its offer, a typed answer as text, and a choice among options is no offer', async () => {
  const before = record().length;
  srv.reply('Do you want it by mail?\n[[choices: Yes | No]]');
  const r = await lookNow();
  srv.reply('On its way.');
  await say(r.chatId, 'Yes');
  const yes = record().at(-1);
  assert.deepEqual([record().length - before, yes.answer, yes.text, yes.by.id], [1, 'yes', 'Do you want it by mail?', 'chief']);

  srv.reply('Would you like a weekly summary?\n[[choices: Yes | No]]');
  const t = await lookNow();
  srv.reply('Alright.');
  await say(t.chatId, 'Maybe on Fridays only');
  const typed = record().at(-1);
  assert.deepEqual([typed.answer, typed.said, typed.text], ['typed', 'Maybe on Fridays only', 'Would you like a weekly summary?']);
  assert.equal(record().filter((o) => o.answer === 'no').length, 2, 'a typed answer is not classified as a no');

  const count = record().length;
  srv.reply('Which account should I use?\n[[choices: Gmail | Outlook]]');
  const w = await lookNow();
  srv.reply('Gmail it is.');
  await say(w.chatId, 'Gmail');
  assert.equal(record().length, count, 'no yes among the buttons: a question, not an offer');
});

test('under the hand-off look\'s offer the first answer is the yes, whatever its words', async () => {
  const before = record().length;
  srv.reply('You asked for the weekly mail summary three times. Shall I set up a job for it?\n[[choices: Set it up | Not now]]');
  const a = (await srv.api('/chief/look', { method: 'POST', body: { kind: 'handoff' } })).data;
  assert.deepEqual([a.looked, a.posted], [true, true]);
  srv.reply('Done.');
  await say(a.chatId, 'Set it up');
  assert.deepEqual(record().slice(before).map((o) => [o.answer, o.text]), [['yes', 'Shall I set up a job for it?']]);
  srv.reply('You asked for the weekly mail summary again. Shall I set up a job for it, now?\n[[choices: Set it up | Not now]]');
  const b = (await srv.api('/chief/look', { method: 'POST', body: { kind: 'handoff' } })).data;
  srv.reply('Fine.');
  await say(b.chatId, 'Not now');
  assert.deepEqual(record().slice(before + 1).map((o) => [o.answer, o.by.id]), [['no', 'chief']]);
});

test('a declined request (a lifted rule, a permission) is not in the record and holds 7 days, as before', async () => {
  const bot = await makeBot(srv, { name: 'Webless', emoji: '🕸', allowedTools: ['Read'] });
  srv.hold();
  await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Post it' } });
  const rec = await srv.nextRun((x) => x.self?.env && x.args.includes('🕸 Webless'), 'a run of Webless');
  const ask = () => srv.api('/self/session/ask', { method: 'POST', body: { kind: 'override', rule: 'Never post', action: 'Post the draft to the blog', reason: 'To publish it' }, headers: { 'X-Run-Token': rec.self.env.RUN_TOKEN } });
  const before = JSON.stringify(record());
  assert.equal((await ask()).data.ok, true);
  const waiting = (await srv.api('/asks?override=1')).data.find((a) => a.botId === bot.id);
  assert.equal((await srv.api(`/asks/${waiting.id}`, { method: 'POST', body: { yes: false } })).data.declined, true);
  assert.equal(JSON.stringify(record()), before, 'a request is not an offer: nothing in the record');
  assert.equal((await ask()).data.ok, false, 'and it is held 7 days where it was');
  srv.unhold();
  srv.release(rec);
});

// ---------- the Board's tile suggestions ----------

const { heldRun, self } = require('./helpers');
const suggest = (token, tile) => self(srv, token, 'suggest', { tile, reason: 'Every evening you ask' });
const BUTTON = { kind: 'button', title: 'All lights off', do: { type: 'bot', message: 'Switch every light off' } };

test('a tile the owner declined is in the record, refused for 90 days (not for ever), and the bot is told', async () => {
  const bot = await makeBot(srv, { name: 'Light Keeper', emoji: '💡' });
  const { rec, token } = await heldRun(srv, bot);
  const s = await suggest(token, BUTTON);
  assert.equal(s.data.ok, true, JSON.stringify(s.data));
  const before = record().length;
  await srv.api(`/dashboard/suggestions/${s.data.id}`, { method: 'POST', body: { add: false } });
  const no = record().at(-1);
  assert.deepEqual([record().length - before, no.answer, no.source, no.by, no.detail], [1, 'no', 'tile', { id: bot.id, name: 'Light Keeper' }, 'All lights off']);
  assert.match((await suggest(token, BUTTON)).data.error, /said no to this tile on \d{4}-\d{2}-\d{2}\. Don't suggest it again before \d{4}-\d{2}-\d{2}/);
  srv.unhold();
  srv.release(rec);
  // The next run of the bot is told, from the record.
  const h1 = await heldRun(srv, bot, 'Hello');
  assert.match(h1.rec.system, /The owner said no to \(don't suggest again\): "All lights off"/);
  assert.match(h1.rec.system, /<declined-offers>\n- [^\n]*from Light Keeper: “A tile for the Board: “All lights off””/);
  srv.unhold();
  srv.release(h1.rec);

  // 91 days later it may come back: the record is the only place that holds it.
  const file = path.join(srv.data, 'offers.json');
  const all = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const o of all.offers) if (o.source === 'tile') o.at = new Date(Date.now() - 91 * 864e5).toISOString();
  fs.writeFileSync(file, JSON.stringify(all));
  const h2 = await heldRun(srv, bot, 'Again');
  const back = await self(srv, h2.token, 'suggest', { tile: BUTTON, reason: 'Every evening you ask' });
  assert.equal(back.data.ok, true, `after 90 days it may be suggested again: ${JSON.stringify(back.data)}`);
  srv.unhold();
  srv.release(h2.rec);
});

test('an Add is a yes in the record, with its offer', async () => {
  const bot = await makeBot(srv, { name: 'Note Keeper', emoji: '📝' });
  srv.hold();
  await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Hi' } });
  const rec = await srv.nextRun((x) => x.self?.env && x.args.includes('📝 Note Keeper'), 'a run of Note Keeper');
  const s = await self(srv, rec.self.env.RUN_TOKEN, 'suggest', { tile: { kind: 'note', title: 'Shopping' }, reason: 'You keep a list' });
  const added = await srv.api(`/dashboard/suggestions/${s.data.id}`, { method: 'POST', body: { add: true } });
  assert.equal(added.status, 200);
  assert.deepEqual(record().filter((o) => o.answer === 'yes' && o.source === 'tile').map((o) => [o.by.id, o.detail]), [[bot.id, 'Shopping']]);
  srv.unhold();
  srv.release(rec);
});

test('the declined tiles the Board kept before are carried into the record once, and are still refused after the update', async () => {
  const { startServer: start } = require('./helpers');
  const old = await start({ env: {} });
  try {
    const bot = await makeBot(old, { name: 'Carry Keeper', emoji: '🧳' });
    await old.stop();
    fs.writeFileSync(path.join(old.data, 'offers.json'), JSON.stringify({ offers: [], carried: [] })); // as an account that was not updated yet
    const file = path.join(old.data, 'dashboard.json');
    const board = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    board.declined = [
      { botId: bot.id, title: 'Weather', url: 'https://wttr.example/x', pick: 'temp', at: new Date(Date.now() - 10 * 864e5).toISOString() },
      { botId: bot.id, title: 'No day kept' }, // from before the Board kept a day
      { botId: 'a-bot-that-is-gone', title: 'Gone' },
    ];
    fs.writeFileSync(file, JSON.stringify(board));
    const again = await start({ dir: old.dir });
    try {
      const held = JSON.parse(fs.readFileSync(path.join(old.data, 'offers.json'), 'utf8')).offers;
      assert.deepEqual(held.map((o) => [o.detail, o.answer, o.source]).sort(), [['No day kept', 'no', 'tile'], ['Weather', 'no', 'tile']], 'a deleted bot\'s no is not carried');
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).declined, [], 'it moved');
      assert.equal(Math.abs(Date.parse(held.find((o) => o.detail === 'No day kept').at) - Date.now()) < 60_000, true, 'counted from the day it moved');
      const h = await heldRun(again, bot);
      const asked = await self(again, h.token, 'suggest', { tile: { kind: 'note', title: 'WEATHER' }, reason: 'Why' });
      assert.match(asked.data.error || '', /said no to this tile/, 'refused by its title, whatever its case');
      again.unhold();
      again.release(h.rec);
    } finally { await again.stop(); }
  } finally { await old.stop().catch(() => {}); }
});
