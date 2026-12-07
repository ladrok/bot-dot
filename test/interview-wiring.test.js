// The interview (ADR 304) on a real botdot server with the stand-in Claude: a new account's first chat opens with the first question once
// its setup is done, an account in use gets none, each answer is told where the interview stands, Skip is the last button of every
// question, two skips in a row end it, a typed answer saved with its quote is the owner's word, and a yes to the proposed team creates
// the bots in that turn. docs/api.md, "The Chief writes first".
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, waitFor, writeData } = require('./helpers');
const { rpcClient } = require('./memory-helpers');

let srv;
before(async () => { srv = await startServer({ env: { BOT_DOT_INTERVIEW: 'on', BOT_DOT_INTERVIEW_EVERY_MS: '150' } }); });
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); });

const isChief = (x) => !!x.botdot && x.args.includes('🧭 Chief of Staff');
const chatNow = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const chats = async () => (await srv.api('/chief')).data.chats;
const state = () => { try { return JSON.parse(fs.readFileSync(path.join(srv.data, 'interview.json'), 'utf8')).state; } catch { return null; } };
const looks = () => { try { return JSON.parse(fs.readFileSync(path.join(srv.data, 'looks.json'), 'utf8')); } catch { return {}; } };
const FIRST = "I'm Chief of Staff, your Chief of Staff. A few quick questions so I can start in the right place; skip any of them.\n\nWhat do you do?";

// The owner writes and the stand-in answers with `reply`; the turn's input and the chat after it come back.
async function answer(chatId, text, reply) {
  srv.reply(reply);
  await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text } });
  const rec = await srv.nextRun((r) => isChief(r) && r.stdin.includes(text), "the Chief's turn");
  const chat = await waitFor(async () => { const c = await chatNow(chatId); return !c.busy && !c.messages.at(-1).pending ? c : null; }, { what: 'the Chief to reply' });
  return { rec, chat, reply: chat.messages.at(-1) };
}

test('a new account\'s chat stays empty until its setup is done, then holds the first question: its own kind, a question of the Chief\'s, Skip as its button', async () => {
  await waitFor(() => state() === 'new', { what: 'botdot to take stock of the account' });
  assert.deepEqual(await chats(), [], 'nothing before the setup is done');
  await srv.api('/setup', { method: 'PUT', body: { done: true } });
  await waitFor(async () => (await chats()).length === 1, { what: 'the first message' });
  const [{ id }] = await chats();
  const chat = await chatNow(id);
  assert.equal(chat.messages.length, 1);
  const { at, lookId, answerKey, ...m } = chat.messages[0];
  assert.deepEqual(m, { role: 'chief', text: FIRST, unasked: true, startedBy: 'botdot', asks: true, interview: 'ask', choices: ['Skip'] });
  assert.equal(state(), 'asked');
  assert.equal(chat.title, 'What do you do?', 'the chat is named by its question');
  // Not a look: nothing counted in the day's limit, and no run of the Chief wrote it.
  assert.ok(!looks().posted, 'it is not counted in the day\'s unasked messages');
  assert.equal(srv.runs().filter(isChief).length, 0, 'it is written by botdot, with no session, no web and no apps');
  // Once: a later tick posts nothing more.
  await new Promise((r) => setTimeout(r, 600));
  assert.equal((await chats()).length, 1);
});

test('the answer is told where the interview stands, the question is quoted as the Chief\'s own and not a look\'s, and the next question has Skip last', async () => {
  const [{ id }] = await chats();
  const { rec, reply } = await answer(id, 'I run a small bakery with two employees', 'What eats most of your time each week?\n[[interview: ask]]');
  assert.match(rec.stdin, /<your-unasked-message>\nI'm Chief of Staff[^]*?What do you do\?\n\nPossible answers: Skip\n<\/your-unasked-message>/);
  assert.match(rec.stdin, /as the first question of the interview that gets to know me/);
  assert.doesNotMatch(rec.stdin, /a moment it gives you a few times a day/, 'the look\'s note about how often it writes is not told');
  assert.match(rec.stdin, /Interview: 1 of at most 5 questions asked\./);
  assert.match(rec.stdin, /Question 2 is next: ask what eats their time every week\./);
  assert.match(rec.stdin, /before any other tool, save what I just typed/);
  assert.equal(reply.text, 'What eats most of your time each week?', 'the mark is not text');
  assert.equal(reply.interview, 'ask');
  assert.deepEqual(reply.choices, ['Skip']);
  assert.ok(!looks().posted, 'still nothing in the day\'s count');
  assert.deepEqual(looks().raised ?? [], [], 'and no record of the owner\'s answer is kept with the looks\'');
  assert.equal(reply.yes, undefined);
});

test('a question with answer buttons of its own keeps three of them and gets Skip last, in the account\'s language', async () => {
  const [{ id }] = await chats();
  await srv.api('/settings', { method: 'PUT', body: { language: 'pl' } });
  const { reply } = await answer(id, 'Faktury i zamówienia, głównie', 'Z jakich aplikacji korzystasz?\n[[choices: Gmail | Slack | Notion | Jira]]\n[[interview: ask]]');
  assert.deepEqual(reply.choices, ['Gmail', 'Slack', 'Notion', 'Pomiń']);
  assert.equal(reply.interview, 'ask');
  await srv.api('/settings', { method: 'PUT', body: { language: 'en' } });
});

test('two skips in a row end the interview with one line, and the next message is told nothing of it', async () => {
  const [{ id }] = await chats();
  const one = await answer(id, 'Skip', 'One more: what is your biggest goal this year?\n[[interview: ask]]');
  assert.match(one.rec.stdin, /My last answer was a skip\./);
  assert.match(one.rec.stdin, /Question 4 is next, one you write from my answers so far/);
  assert.deepEqual(one.reply.choices, ['Skip']);
  const two = await answer(id, 'Skip', 'No problem. Ask me to "get to know me" any time.');
  assert.match(two.rec.stdin, /I skipped twice in a row, so the interview ends\./);
  assert.match(two.rec.stdin, /propose no team/);
  assert.doesNotMatch(two.rec.stdin, /save what I just typed/);
  assert.equal(two.reply.interview, undefined);
  assert.equal(two.reply.choices, undefined, 'no Skip under the end');
  const after = await answer(id, 'Thanks. What can you do?', 'I run your team of bots.');
  assert.doesNotMatch(after.rec.stdin, /Interview/, 'it is over');
  assert.equal(after.reply.interview, undefined);
});

test('"get to know me" from any account starts the same questions, and the owner\'s typed answer saved first with its quote is the owner\'s note', async (t) => {
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  // The Chief starts it in its own words, marked.
  const start = await answer(chat.id, 'Get to know me', 'Happy to. What do you do for a living?\n[[interview: ask]]');
  assert.doesNotMatch(start.rec.stdin, /Interview:/, 'the owner\'s first message is not an answer');
  assert.match(start.rec.system, /Getting to know the user \(the interview\)/);
  assert.equal(start.reply.interview, 'ask');
  assert.deepEqual(start.reply.choices, ['Skip']);
  // Their typed answer: the Chief saves it first, quoting it, and it is theirs.
  srv.hold();
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'I am a freelance translator and I work from home.' } });
  const rec = await srv.nextRun((r) => isChief(r) && r.stdin.includes('freelance translator'), "the Chief's turn");
  const tools = rpcClient(t, 'mcp-server.js', { ...rec.botdot.env });
  const saved = await tools.call('remember', { note: 'The owner is a freelance translator who works from home', place: 'everyone', quote: 'I am a freelance translator' });
  const r = JSON.parse(saved.content.map((c) => c.text || '').join('\n'));
  assert.equal(r.saved[0].saidBy, 'owner');
  srv.reply('And what eats most of your time each week?\n[[interview: ask]]');
  srv.release(rec);
  await waitFor(async () => { const c = await chatNow(chat.id); return !c.busy && !c.messages.at(-1).pending ? c : null; }, { what: 'the Chief to finish' });
  srv.unhold();
});

test('after the last answer the Chief proposes the team with no Skip, and a yes creates the bots in that turn with no card', async (t) => {
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  const file = path.join(srv.data, 'chief', `${chat.id}.json`);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  const at = new Date().toISOString();
  for (const n of [1, 2, 3, 4, 5]) {
    saved.messages.push({ role: 'chief', text: `Question ${n}?`, at, interview: 'ask', startedBy: 'owner' });
    if (n < 5) saved.messages.push({ role: 'user', text: `Answer number ${n}`, at });
  }
  writeData(file, saved);
  // The turn that proposes makes no bot: botdot refuses it, whatever the Chief tries.
  srv.hold();
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Answer number 5' } });
  const proposing = await srv.nextRun((r) => isChief(r) && r.stdin.includes('Answer number 5'), "the Chief's turn");
  assert.match(proposing.stdin, /The questions are done\. Propose my first team now/);
  assert.match(proposing.stdin, /Create nothing yet/);
  const early = await rpcClient(t, 'mcp-server.js', { ...proposing.botdot.env }).call('create_bot', { name: 'Too Early', prompt: 'You never act before the owner says yes.' });
  assert.ok(early.isError, 'the bot is refused');
  assert.match(early.content.map((c) => c.text).join(''), /create no bot yet/);
  srv.reply('I propose three bots:\n- Inbox Triage: sorts your mail; never sends\n- Order Watcher: reads orders; never pays\n\n[[choices: Create them | Change them | Leave it]]\n[[interview: team]]');
  srv.release(proposing);
  const propose = { reply: (await waitFor(async () => { const c = await chatNow(chat.id); return !c.busy && !c.messages.at(-1).pending ? c : null; }, { what: 'the Chief to reply' })).messages.at(-1) };
  srv.unhold();
  assert.equal(propose.reply.interview, 'team');
  assert.deepEqual(propose.reply.choices, ['Create them', 'Change them', 'Leave it'], 'the proposal has no Skip');
  assert.equal((await srv.api('/bots')).data.length, 0, 'nothing is created before the yes');
  // The yes: the Chief creates them in that turn.
  srv.hold();
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Create them' } });
  const rec = await srv.nextRun((r) => isChief(r) && r.stdin.includes('Create them') && !r.stdin.includes('Answer number 5'), "the Chief's turn");
  assert.match(rec.stdin, /create the bots now with create_bot/);
  assert.match(rec.stdin, /with no card to wait for, since I started this turn/);
  assert.doesNotMatch(rec.stdin, /save what I just typed/, 'a tap saves no note');
  const tools = rpcClient(t, 'mcp-server.js', { ...rec.botdot.env });
  const made = await tools.call('create_bot', { name: 'Inbox Triage', prompt: 'You sort the owner\'s mail into three piles. You never send, delete or reply to anything. Plain voice. You wake when asked.' });
  assert.ok(!made.isError, made.content?.map((c) => c.text).join(''));
  srv.reply('Made Inbox Triage.');
  srv.release(rec);
  await waitFor(async () => { const c = await chatNow(chat.id); return !c.busy && !c.messages.at(-1).pending ? c : null; }, { what: 'the Chief to finish' });
  srv.unhold();
  const bots = (await srv.api('/bots')).data;
  assert.deepEqual(bots.map((b) => b.name), ['Inbox Triage']);
  assert.deepEqual((await srv.api('/asks')).data.filter((a) => a.botId === bots[0].id), [], 'no card waits for the owner');
});

test('an account that finished its setup before the interview existed is met: no first message, not at a restart either', async () => {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'botdot-test-interview-'));
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'data', 'setup.json'), JSON.stringify({ done: true }));
  const env = { BOT_DOT_INTERVIEW: 'on', BOT_DOT_INTERVIEW_EVERY_MS: '150' };
  let old = await startServer({ dir, env });
  try {
    const met = () => { try { return JSON.parse(fs.readFileSync(path.join(old.data, 'interview.json'), 'utf8')).state; } catch { return null; } };
    await waitFor(() => met() === 'met', { what: 'botdot to take stock of the account' });
    await new Promise((r) => setTimeout(r, 500));
    assert.deepEqual((await old.api('/chief')).data.chats, []);
    await old.stop();
    old = await startServer({ dir, env });
    await new Promise((r) => setTimeout(r, 2600));
    assert.deepEqual((await old.api('/chief')).data.chats, [], 'a restart posts nothing either');
    assert.equal(met(), 'met');
  } finally {
    await old.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a tap on the button of a later question is the Chief\'s text, not the owner\'s: a note from it is the Chief\'s conclusion', async (t) => {
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  const file = path.join(srv.data, 'chief', `${chat.id}.json`);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  saved.messages.push({ role: 'chief', text: 'Do you work alone or with others?', at: new Date().toISOString(), interview: 'ask', startedBy: 'owner', choices: ['I work alone, mostly', 'With a small team', 'Skip'] });
  writeData(file, saved);
  srv.hold();
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'I work alone, mostly' } });
  const rec = await srv.nextRun((r) => isChief(r) && r.stdin.includes('I work alone, mostly'), "the Chief's turn");
  const tools = rpcClient(t, 'mcp-server.js', { ...rec.botdot.env });
  const r = JSON.parse((await tools.call('remember', { note: 'The owner works alone, mostly', place: 'everyone', quote: 'I work alone, mostly' })).content.map((c) => c.text || '').join('\n'));
  assert.equal(r.saved[0].saidBy, 'bot');
  assert.match(r.say, /tapping one of your answer buttons/);
  srv.reply('Noted.');
  srv.release(rec);
  await waitFor(async () => { const c = await chatNow(chat.id); return !c.busy && !c.messages.at(-1).pending ? c : null; }, { what: 'the Chief to finish' });
  srv.unhold();
});
