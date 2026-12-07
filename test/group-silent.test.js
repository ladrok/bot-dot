// A group message nobody answered says so (ADR 019, amended; docs/api.md, "silent"): the owner's message whose line
// ended with every turn a pass is handed out with who passed, and a member the owner named alone may not pass.
// Against a real botdot server and the stand-in for Claude, which answers, passes and fails by the bot's name.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, waitFor, feed } = require('./helpers');
const { shortName } = require('../public/mentions.js');
const { turnNote, RULES, PASS } = require('../lib/group-chat');

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.stop());

const reply = (bot, text) => fs.writeFileSync(path.join(srv.out, `result-${shortName(bot.name)}.txt`), text);
const fails = (bot, why) => fs.writeFileSync(path.join(srv.out, `fail-${shortName(bot.name)}.txt`), why);
const ranOf = (bot) => srv.runs().filter((x) => x.who === shortName(bot.name));
const send = (group, text) => srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body: { text } });
const chatOf = async (group) => (await srv.api(`/group-chats/${group.id}/chat`)).data;
const settled = (group, id) => waitFor(async () => {
  const c = await chatOf(group);
  const m = c.items.find((x) => x.type === 'message' && x.id === id);
  return m && !c.working.length && !m.next.length && !m.waitsFor.length ? m : null;
}, { timeout: 20_000, what: `the line of message ${id} to end` });
let n = 0;
async function team(names) {
  n++;
  const bots = [];
  for (const name of names) bots.push(await makeBot(srv, { name: `${name}${n}`, emoji: '🤖', prompt: `Do the work of ${name}.` }));
  const group = (await srv.api('/group-chats', { method: 'POST', body: { name: `Silent ${n}`, members: bots.map((b) => b.id) } })).data;
  return { group, bots };
}

test('a message every member passed on says who passed, in the chat, the feed and the message itself', async (t) => {
  const { group, bots: [a, b, c] } = await team(['Anna', 'Ben', 'Cal']);
  for (const bot of [a, b, c]) reply(bot, PASS);
  const f = await feed(srv);
  t.after(() => f.close());
  await f.wait('hello');
  const sent = await send(group, 'Is the sky blue?');
  assert.equal(sent.data.silent, undefined, 'not while its line goes on');
  const m = await settled(group, sent.data.id);
  assert.deepEqual(m.silent, [a.id, b.id, c.id]);
  await waitFor(() => (f.events.filter((e) => e.type === 'group_message' && e.data.message.id === sent.data.id).at(-1)?.data.message.silent ? true : null), { what: 'the feed to say who passed' });
  const told = f.events.filter((e) => e.type === 'group_message' && e.data.message.id === sent.data.id).at(-1).data.message;
  assert.deepEqual(told.silent, [a.id, b.id, c.id]);
  assert.deepEqual((await chatOf(group)).items.filter((x) => x.type === 'reply'), [], 'a pass is still no reply');
});

test('a message with one reply, or with a failed turn, says nothing of who passed', async () => {
  const { group, bots: [a, b, c] } = await team(['Dora', 'Eli', 'Fay']);
  reply(a, 'Yes, it is.');
  reply(b, PASS);
  reply(c, PASS);
  const one = await settled(group, (await send(group, 'Is the sky blue?')).data.id);
  assert.equal(one.silent, undefined);
  reply(a, PASS);
  fails(b, 'It fell over.');
  reply(c, PASS);
  const broke = await settled(group, (await send(group, 'And the sea?')).data.id);
  assert.equal(broke.silent, undefined, 'a failed turn is a reply');
  fs.rmSync(path.join(srv.out, `fail-${shortName(b.name)}.txt`), { force: true });
});

test('a paused member is never among those that had nothing to add: it read nothing (#2018)', async () => {
  const { group, bots: [a, b, c] } = await team(['Gus', 'Hal', 'Ivy']);
  const job = (await srv.api(`/bots/${c.id}/jobs`, { method: 'POST', body: { name: 'Nightly', kind: 'ai', cron: '0 3 * * *', prompt: 'Do it.' } })).data;
  await srv.api(`/bots/${c.id}/jobs/${job.id}`, { method: 'PUT', body: { enabled: false } });
  assert.equal((await srv.api(`/bots/${c.id}`)).data.state, 'paused');
  reply(a, PASS);
  reply(b, PASS);
  const m = await settled(group, (await send(group, 'Anything to add?')).data.id);
  assert.deepEqual(m.silent, [a.id, b.id], 'only those that read it and passed');
  assert.equal(m.noTurn, undefined, 'a message that named nobody has no line for it');
  assert.equal(ranOf(c).length, 0);
});

test('who had nothing to add is kept when the line ends: pausing or resuming a member later changes nothing under it', async () => {
  const { group, bots: [a, b, c] } = await team(['Max', 'Nell', 'Ola']);
  const job = (await srv.api(`/bots/${c.id}/jobs`, { method: 'POST', body: { name: 'Nightly', kind: 'ai', cron: '0 3 * * *', prompt: 'Do it.' } })).data;
  const setPaused = (paused) => srv.api(`/bots/${c.id}/jobs/${job.id}`, { method: 'PUT', body: { enabled: !paused } });
  await setPaused(true);
  reply(a, PASS);
  reply(b, PASS);
  const m = await settled(group, (await send(group, 'Anything to add?')).data.id);
  assert.deepEqual(m.silent, [a.id, b.id]);
  const silentNow = async () => (await chatOf(group)).items.find((x) => x.id === m.id).silent;
  await setPaused(false);
  assert.deepEqual(await silentNow(), [a.id, b.id], 'resumed later: it was paused when the line ended');
  await setPaused(true);
  assert.deepEqual(await silentNow(), [a.id, b.id], 'paused again: the same');
  await setPaused(false);
});

test('a member the owner named alone is told never to pass; two named, or a hand-on, keep the pass', () => {
  const members = [{ id: 'a', name: 'Issue Writer', emoji: '📝' }, { id: 'b', name: 'Coder', emoji: '🧑‍💻' }, { id: 'c', name: 'Reviewer', emoji: '🔍' }];
  const group = { name: 'Dev' };
  const alone = turnNote(members[1], { group, members, mentioned: true, mentionedAlone: true });
  assert.ok(!alone.includes(RULES.answer) && !alone.includes(`reply with the single word ${PASS}`), 'no pass');
  assert.match(alone, /Never pass on it: answer it, say in one line why it is not yours and whom it belongs to, or hand it on\./);
  assert.match(alone, /named you in it: this turn is yours/);
  const two = turnNote(members[1], { group, members, mentioned: true });
  assert.ok(two.includes(RULES.answer), 'two named: the rule is as it was');
  assert.doesNotMatch(two, /Never pass on it/);
  const handed = turnNote(members[1], { group, members, mentioned: true, mentionedAlone: true, handedBy: members[0] });
  assert.ok(handed.includes(RULES.answer), 'a turn handed on may pass');
});

test('the turn of a member the owner named alone is told so, and the turn of one of two is not', async () => {
  const { group, bots: [a, b, c] } = await team(['Jo', 'Kit', 'Lu']);
  for (const bot of [a, b, c]) reply(bot, 'Done.');
  const one = await settled(group, (await send(group, `@${shortName(a.name)} please check this`)).data.id);
  assert.deepEqual(one.to, [a.id]);
  assert.match(ranOf(a)[0].system, /Never pass on it: answer it, say in one line why it is not yours/);
  assert.doesNotMatch(ranOf(a)[0].system, /reply with the single word PASS/);
  const two = await settled(group, (await send(group, `@${shortName(b.name)} and @${shortName(c.name)} please check this`)).data.id);
  assert.deepEqual(two.to, [b.id, c.id]);
  for (const bot of [b, c]) {
    assert.match(ranOf(bot)[0].system, /reply with the single word PASS and nothing else/);
    assert.doesNotMatch(ranOf(bot)[0].system, /Never pass on it/);
  }
});
