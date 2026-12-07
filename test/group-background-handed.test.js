// A member still working on a message gets no second turn of it when another member names it (#2015, ADR 080): its
// turn that went on in the background (BOT_DOT_GROUP_TURN_MS, short here) is its one at work, and a hand-on to it
// waits until that turn has ended. Against a real botdot server and the stand-in for Claude (test/fixtures/fake-claude.js).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, restartServer, makeBot, waitFor, sleep } = require('./helpers');
const { shortName } = require('../public/mentions.js');

const TURN_MS = 1200;
let srv;
before(async () => { srv = await startServer({ env: { BOT_DOT_GROUP_TURN_MS: String(TURN_MS) } }); });
after(() => { for (const f of fs.readdirSync(srv.out)) if (f.startsWith('hold')) fs.rmSync(path.join(srv.out, f), { force: true }); return srv.stop(); });

const fileOf = (on, kind, bot, ext = '') => path.join(on.out, `${kind}-${shortName(bot.name)}${ext}`);
const reply = (on, bot, text) => fs.writeFileSync(fileOf(on, 'result', bot, '.txt'), text);
const hold = (on, bot) => fs.writeFileSync(fileOf(on, 'hold', bot), '');
const letGo = (on, bot) => fs.rmSync(fileOf(on, 'hold', bot), { force: true });
const ranOf = (on, bot) => on.runs().filter((x) => x.who === shortName(bot.name));
const send = (on, group, body) => on.api(`/group-chats/${group.id}/messages`, { method: 'POST', body });
const chatOf = async (on, group) => (await on.api(`/group-chats/${group.id}/chat?limit=200`)).data;
const messageIn = (c, id) => c.items.find((x) => x.type === 'message' && x.id === id);
const repliesOf = (c, id) => c.items.filter((x) => x.type === 'reply' && x.run?.groupMessageId === id).map((x) => x.run);
const group2 = async (on, names, name) => {
  const bots = [];
  for (const n of names) bots.push(await makeBot(on, { name: n, emoji: '🤖', prompt: `Do the work of ${n}.` }));
  const group = (await on.api('/group-chats', { method: 'POST', body: { name, members: bots.map((b) => b.id) } })).data;
  return { bots, group };
};

test('a hand-on to a member whose turn works in the background waits for that turn, then starts with who handed it on', async () => {
  const { bots: [slow, quick], group } = await group2(srv, ['Late Builder', 'Quick Helper'], 'Handed');
  reply(srv, slow, 'The build is ready.');
  reply(srv, quick, `@${shortName(slow.name)} please look at it again.`);
  hold(srv, slow);
  const one = (await send(srv, group, { text: 'Build it.' })).data;

  // Quick answers while Slow works in the background, and names it: its second turn does not start beside the first.
  const c1 = await waitFor(async () => { const c = await chatOf(srv, group); return repliesOf(c, one.id).length === 1 ? c : null; }, { timeout: 20_000, what: "the quick member's reply" });
  await sleep(1500);
  const c2 = await chatOf(srv, group);
  assert.equal(ranOf(srv, slow).length, 1, 'no second run of the member while its first works');
  assert.deepEqual(c2.working.map((w) => [w.botId, w.messageId]), [[slow.id, one.id]], 'one working line of the member for the message');
  assert.deepEqual(messageIn(c2, one.id).next, [slow.id], 'the member that waits is among those who are next');
  assert.deepEqual(messageIn(c2, one.id).waitsFor, []);
  assert.deepEqual(repliesOf(c1, one.id).map((r) => r.botName), ['Quick Helper']);

  // Its first turn ends; the handed-on turn starts then, told who handed it on, and reads its own earlier reply.
  letGo(srv, slow);
  const c3 = await waitFor(async () => { const c = await chatOf(srv, group); const r = repliesOf(c, one.id); return r.filter((x) => x.botName === 'Late Builder').length === 2 && !c.working.length ? c : null; }, { timeout: 20_000, what: 'the handed-on turn' });
  const [first, second] = repliesOf(c3, one.id).filter((r) => r.botName === 'Late Builder');
  assert.equal(second.handedBy?.id, quick.id);
  assert.equal(first.handedBy, undefined);
  assert.ok(second.startedAt >= first.endedAt, 'the second turn started after the first ended');
  assert.equal(ranOf(srv, slow).length, 2);
  assert.deepEqual(messageIn(c3, one.id).next, []);
});

test('a later message of the owner does not wait for the turn that waits for the member in the background', async () => {
  const { bots: [slow, quick], group } = await group2(srv, ['Long Builder', 'Quick Asker'], 'Later');
  reply(srv, slow, 'Built.');
  reply(srv, quick, `@${shortName(slow.name)} once more.`);
  hold(srv, slow);
  const one = (await send(srv, group, { text: 'Build it.' })).data;
  await waitFor(async () => { const c = await chatOf(srv, group); return messageIn(c, one.id)?.next.includes(slow.id) ? c : null; }, { timeout: 20_000, what: 'the turn to wait' });
  const two = (await send(srv, group, { text: 'Status?' })).data;
  assert.deepEqual(two.waitsFor, [], 'the member in the background holds up no later message (ADR 080)');
  await waitFor(async () => { const c = await chatOf(srv, group); return repliesOf(c, two.id).some((r) => r.botName === 'Quick Asker') ? true : null; }, { timeout: 20_000, what: 'a turn of the later message' });
  letGo(srv, slow);
  await waitFor(async () => { const c = await chatOf(srv, group); return [one, two].every((m) => !messageIn(c, m.id).next.length && !messageIn(c, m.id).waitsFor.length) && !c.working.length ? true : null; }, { timeout: 30_000, what: 'every line to end' });
});

test('"Stop all" drops the turn that waits for the member in the background', async () => {
  const { bots: [slow, quick], group } = await group2(srv, ['Held Builder', 'Quick Namer'], 'Stopped');
  reply(srv, slow, 'Built.');
  reply(srv, quick, `@${shortName(slow.name)} once more.`);
  hold(srv, slow);
  const one = (await send(srv, group, { text: 'Build it.' })).data;
  await waitFor(async () => { const c = await chatOf(srv, group); return messageIn(c, one.id)?.next.includes(slow.id) ? c : null; }, { timeout: 20_000, what: 'the turn to wait' });
  const stopped = await srv.api(`/group-chats/${group.id}/stop`, { method: 'POST' });
  assert.equal(stopped.status, 200);
  letGo(srv, slow);
  const c = await waitFor(async () => { const x = await chatOf(srv, group); return messageIn(x, one.id)?.stopped && !x.working.length ? x : null; }, { timeout: 20_000, what: 'the line to end' });
  assert.deepEqual(messageIn(c, one.id).next, []);
  await sleep(500);
  assert.equal(ranOf(srv, slow).length, 1, 'the dropped turn never starts');
});

test('a restart while the turn waits keeps it, and gives it once', async () => {
  const { bots: [slow, quick], group } = await group2(srv, ['Cut Builder', 'Quick Restarter'], 'Restarted');
  reply(srv, slow, 'Built.');
  reply(srv, quick, `@${shortName(slow.name)} once more.`);
  hold(srv, slow);
  const one = (await send(srv, group, { text: 'Build it.' })).data;
  await waitFor(async () => { const c = await chatOf(srv, group); return messageIn(c, one.id)?.next.includes(slow.id) ? c : null; }, { timeout: 20_000, what: 'the turn to wait' });
  assert.equal(ranOf(srv, slow).length, 1, 'the turn waits, its member still working');
  srv = await restartServer(srv); // the run that was at work is cut off; the waiting turn stays in the line
  await waitFor(() => (ranOf(srv, slow).length >= 2 ? true : null), { timeout: 30_000, what: 'the waiting turn to start after the restart' });
  await sleep(1500);
  assert.equal(ranOf(srv, slow).length, 2, 'the waiting turn was given once');
  letGo(srv, slow);
  const c = await waitFor(async () => { const x = await chatOf(srv, group); return !x.working.length && !messageIn(x, one.id).next.length && messageIn(x, one.id).done !== false ? x : null; }, { timeout: 30_000, what: 'the line to end after the restart' });
  assert.equal(repliesOf(c, one.id).filter((r) => r.botName === 'Cut Builder' && r.handedBy).length, 1);
});

test('the waiting turn does not start beside a foreground turn of the same member in a later message, and starts when that one goes on in the background', async () => {
  const slowTurn = 5000;
  const on = await startServer({ env: { BOT_DOT_GROUP_TURN_MS: String(slowTurn) } });
  try {
    const { bots: [slow, quick], group } = await group2(on, ['Twice Builder', 'Quick Pointer'], 'Overlap');
    reply(on, slow, 'Built.');
    reply(on, quick, `@${shortName(slow.name)} once more.`);
    hold(on, slow);
    const one = (await send(on, group, { text: 'Build it.' })).data;
    await waitFor(async () => { const c = await chatOf(on, group); return messageIn(c, one.id)?.next.includes(slow.id) ? c : null; }, { timeout: 30_000, what: 'the turn to wait' });
    const two = (await send(on, group, { text: `@${shortName(slow.name)} status?` })).data;
    assert.deepEqual(two.waitsFor, [], 'the member in the background holds up no later message');
    await waitFor(() => (ranOf(on, slow).length >= 2 ? true : null), { timeout: 20_000, what: "the member's turn of the later message" });
    // The first turn ends while the later one is at work in the foreground: the waiting turn must not start beside it.
    const [first] = ranOf(on, slow);
    fs.writeFileSync(path.join(on.out, `done-${first.n}`), '');
    await sleep(1500);
    assert.equal(ranOf(on, slow).length, 2, "no turn of the first message starts beside the later message's turn at work");
    assert.ok(messageIn(await chatOf(on, group), one.id).next.includes(slow.id));
    await waitFor(() => (ranOf(on, slow).length >= 3 ? true : null), { timeout: 20_000, what: 'the waiting turn, once the later one went on in the background' });
    letGo(on, slow);
    await waitFor(async () => { const c = await chatOf(on, group); return !c.working.length && [one, two].every((m) => !messageIn(c, m.id).next.length) ? true : null; }, { timeout: 30_000, what: 'every line to end' });
  } finally {
    for (const f of fs.readdirSync(on.out)) if (f.startsWith('hold')) fs.rmSync(path.join(on.out, f), { force: true });
    await on.stop();
  }
});
