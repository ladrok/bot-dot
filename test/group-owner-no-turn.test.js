// The owner's message that names a paused member or a bot outside the group says so (ADR 019, amended; docs/api.md,
// "noTurn" of a message): one kept at the moment it was sent, in the shape of a reply's (#2017), never counted among
// those that had nothing to add. Against a real botdot server and the stand-in for Claude, which answers, passes and
// fails by the bot's name.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, waitFor, feed } = require('./helpers');
const { shortName } = require('../public/mentions.js');
const { PASS } = require('../lib/group-chat');

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.stop());

const reply = (bot, text) => fs.writeFileSync(path.join(srv.out, `result-${shortName(bot.name)}.txt`), text);
const ranOf = (bot) => srv.runs().filter((x) => x.who === shortName(bot.name));
const send = (group, text) => srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body: { text } });
const chatOf = async (group) => (await srv.api(`/group-chats/${group.id}/chat?limit=200`)).data;
const messageOf = (chat, id) => chat.items.find((x) => x.type === 'message' && x.id === id);
const settled = (group, id) => waitFor(async () => {
  const c = await chatOf(group);
  const m = messageOf(c, id);
  return m && !c.working.length && !m.next.length && !m.waitsFor.length ? m : null;
}, { timeout: 20_000, what: `the line of message ${id} to end` });
let n = 0;
async function team(names) {
  n++;
  const bots = [];
  for (const name of names) bots.push(await makeBot(srv, { name: `${name}${n}`, emoji: '🤖', prompt: `Do the work of ${name}.` }));
  const group = (await srv.api('/group-chats', { method: 'POST', body: { name: `Owner no turn ${n}`, members: bots.map((b) => b.id) } })).data;
  return { group, bots };
}
// A bot is paused by switching its only job off (lib/asks.js paused).
async function pauser(bot) {
  const job = (await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Nightly', kind: 'ai', cron: '0 3 * * *', prompt: 'Do it.' } })).data;
  return async (paused) => { await srv.api(`/bots/${bot.id}/jobs/${job.id}`, { method: 'PUT', body: { enabled: !paused } }); };
}
const who = (bot) => ({ id: bot.id, name: bot.name });
const mention = (bot) => `@${shortName(bot.name)}`;

test('the owner names a paused member alone: the message says it is paused, never that it had nothing to add, and resuming it later changes nothing', async (t) => {
  const { group, bots: [a, b] } = await team(['Anna', 'Ben']);
  const setPaused = await pauser(b);
  await setPaused(true);
  assert.equal((await srv.api(`/bots/${b.id}`)).data.state, 'paused');
  const f = await feed(srv);
  t.after(() => f.close());
  await f.wait('hello');
  const sent = await send(group, `${mention(b)} please check this`);
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  assert.deepEqual(sent.data.noTurn, { paused: [who(b)] }, 'it is said from the moment it is sent');
  const m = await settled(group, sent.data.id);
  assert.deepEqual(m.noTurn, { paused: [who(b)] });
  assert.equal(m.silent, undefined, 'a paused member read nothing: it did not "have nothing to add"');
  assert.equal(ranOf(b).length, 0, 'no turn');
  assert.equal(ranOf(a).length, 0, 'nobody else was named');
  await waitFor(() => (f.events.some((e) => e.type === 'group_message' && e.data.message.id === sent.data.id && e.data.message.noTurn) ? true : null), { what: 'the feed to say it' });
  // Resumed later: no turn starts, and the line is as it was.
  await setPaused(false);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(ranOf(b).length, 0, 'no turn when it is resumed later');
  assert.deepEqual(messageOf(await chatOf(group), sent.data.id).noTurn, { paused: [who(b)] });
});

test('the owner names a paused member and a working one: the working one replies, and the message still says the other is paused', async () => {
  const { group, bots: [a, b, c] } = await team(['Cleo', 'Dan', 'Eve']);
  await (await pauser(b))(true);
  reply(a, 'Done.');
  const sent = await send(group, `${mention(b)} and ${mention(a)} please check this`);
  const m = await settled(group, sent.data.id);
  const chat = await chatOf(group);
  assert.deepEqual(chat.items.filter((x) => x.type === 'reply' && x.run.groupMessageId === sent.data.id).map((x) => x.run.botId), [a.id]);
  assert.deepEqual(m.noTurn, { paused: [who(b)] }, 'whether or not another member replied');
  assert.equal(m.silent, undefined);
  assert.equal(ranOf(b).length, 0);
  assert.equal(ranOf(c).length, 0, 'the member that was not named is not asked');
});

test('a message without a mention, in a group with a paused member: skipped without a line, and not among those that had nothing to add', async () => {
  const { group, bots: [a, b, c] } = await team(['Fay', 'Gus', 'Hal']);
  await (await pauser(c))(true);
  reply(a, PASS);
  reply(b, PASS);
  const m = await settled(group, (await send(group, 'Anything to add?')).data.id);
  assert.equal(m.noTurn, undefined, 'no line for it');
  assert.deepEqual(m.silent, [a.id, b.id], 'those that read it and passed');
  assert.equal(ranOf(c).length, 0);
});

test('a paused member named by the owner is kept as it was when sent: not changed by a pause that ends, nor by one that begins', async () => {
  const { group, bots: [a, b] } = await team(['Ivy', 'Jon']);
  const set = await pauser(b);
  reply(a, 'Done.');
  // Working when named: nothing is said, and pausing it later says nothing under that message.
  const first = await settled(group, (await send(group, `${mention(b)} first`)).data.id);
  assert.equal(first.noTurn, undefined);
  await set(true);
  assert.equal(messageOf(await chatOf(group), first.id).noTurn, undefined);
  await set(false);
});

test('the owner names a bot of the account that is no member: the message says so, who gets a turn is as without it, and joining later changes nothing', async () => {
  const { group, bots: [a, b] } = await team(['Kit', 'Lu']);
  const out = await makeBot(srv, { name: `Outsider${n}`, emoji: '🚪', prompt: 'Not in the group.' });
  reply(a, PASS);
  reply(b, PASS);
  const sent = await send(group, `${mention(out)} what is the weather?`);
  assert.deepEqual(sent.data.noTurn, { outside: [who(out)] });
  assert.deepEqual(sent.data.to, [a.id, b.id], 'the mention names nobody, so the message is for every member');
  const m = await settled(group, sent.data.id);
  assert.deepEqual(m.noTurn, { outside: [who(out)] });
  assert.equal(ranOf(a).length + ranOf(b).length, 2, 'every member had its turn, as before');
  assert.equal(ranOf(out).length, 0);
  assert.deepEqual(m.silent, [a.id, b.id], 'they passed: that is said too');
  const joined = await srv.api(`/group-chats/${group.id}`, { method: 'PUT', body: { members: [...group.members, out.id] } });
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  assert.deepEqual(messageOf(await chatOf(group), sent.data.id).noTurn, { outside: [who(out)] }, 'it was no member when the owner wrote');
});

test('a member and an outside bot named together: the member replies and the outside bot is said once', async () => {
  const { group, bots: [a, b] } = await team(['Mo', 'Ned']);
  const out = await makeBot(srv, { name: `Guest${n}`, emoji: '🚪', prompt: 'Not in the group.' });
  reply(a, 'Done.');
  const sent = await send(group, `${mention(a)} and ${mention(out)} and again ${mention(out)} please look`);
  const m = await settled(group, sent.data.id);
  assert.deepEqual(m.to, [a.id]);
  assert.deepEqual(m.noTurn, { outside: [who(out)] });
  assert.equal(ranOf(b).length, 0);
});

test('only a mention of a bot shows the line: a job or a name that is no bot\'s does not', async () => {
  const { group, bots: [a, b] } = await team(['Oz', 'Pia']);
  const out = await makeBot(srv, { name: `Away${n}`, emoji: '🚪', prompt: 'Not in the group.' });
  await srv.api(`/bots/${out.id}/jobs`, { method: 'POST', body: { name: 'Nightly', kind: 'ai', cron: '0 3 * * *', prompt: 'Do it.' } });
  reply(a, PASS);
  reply(b, PASS);
  for (const text of [`${mention(out)}/Nightly please`, '@Nobodyatall please', 'write to nobody@example.com', '@weekly-report please']) {
    const m = await settled(group, (await send(group, text)).data.id);
    assert.equal(m.noTurn, undefined, text);
  }
});

test('a message to "@all" says nothing of who is paused or outside', async () => {
  const { group, bots: [a, b, c] } = await team(['Quin', 'Rae', 'Sol']);
  await (await pauser(c))(true);
  const out = await makeBot(srv, { name: `Other${n}`, emoji: '🚪', prompt: 'Not in the group.' });
  reply(a, PASS);
  reply(b, PASS);
  const m = await settled(group, (await send(group, `@all ${mention(c)} and ${mention(out)} anything?`)).data.id);
  assert.equal(m.noTurn, undefined);
  assert.deepEqual(m.silent, [a.id, b.id]);
});
