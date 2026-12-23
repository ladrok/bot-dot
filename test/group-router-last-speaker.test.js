// A message the router cannot place goes to the member that spoke last (#2023, ADR 081): "for everyone" and "cannot tell"
// are two answers, "everyone" gives every member a turn as before, and a late, failed or unsure router gives the turn to
// the member whose reply is the last in the group's chat, after the member whose question is open. Against a real
// botdot server and the stand-in for Claude (test/fixtures/fake-claude.js answers the router with $FAKE_OUT/route.txt).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const router = require('../lib/group-router');
const { startServer, restartServer, makeBot, waitFor, readData, writeData, heldRun, self } = require('./helpers');
const { ROUTER_ON_SIGNAL, routerTimePasses } = require('./run-limit-helpers');
const { shortName } = require('../public/mentions.js');

const MEMBERS = [{ id: 'a', name: 'Infra Admin' }, { id: 'b', name: 'QA Tester' }, { id: 'c', name: 'Manager' }];

test('the router tells "for everyone" from "cannot tell": two answers, and the question says which is which', async () => {
  assert.equal(router.isEveryone('{"everyone":true}'), true);
  assert.equal(router.isEveryone('Sure: {"everyone": true}'), true);
  for (const no of ['', '{"members":[]}', '{"everyone":false}', '{"everyone":"true"}', '{"everyone":1}', 'everyone', '{oops}']) assert.equal(router.isEveryone(no), false, no);
  assert.deepEqual(router.parse('{"everyone":true}', 3), [], 'it picks nobody');
  const q = router.question({ text: 'Morning all', members: MEMBERS });
  assert.ok(q.includes('{"everyone":true}') && q.includes('{"members":[]}'), 'both answers are asked for');
  assert.ok(q.indexOf('{"everyone":true}') < q.indexOf('{"members":[]}'));
  const route = (answer) => router.create({ ask: async () => answer, ms: 200 }).route({ text: 'Morning all', members: MEMBERS });
  assert.equal((await route('{"everyone":true}')).fell, 'everyone');
  assert.equal((await route('{"members":[]}')).fell, 'unsure', 'cannot tell');
  assert.equal((await route('no idea')).fell, 'unsure');
  assert.deepEqual((await route('{"members":[2]}')).picked, ['b'], 'a pick wins');
  assert.equal((await route('{"members":[2],"everyone":true}')).picked?.[0], 'b', 'a pick wins over "everyone"');
});

test('Jev: "for everyone" is its own answer, and none sure or a missing answer is "cannot tell"', async () => {
  const a = (everyone, ...m) => ({ everyone: { noul: everyone }, ...Object.fromEntries(m.map((v, i) => [`m${i + 1}`, { noul: v }])) });
  assert.equal(router.jevEveryone(a(0.8, 0.9, 0.9, 0.9)), true);
  assert.equal(router.jevEveryone(a(0.1, 0.9, 0.2, 0.2)), false);
  assert.equal(router.jevEveryone({}), false);
  assert.equal(router.jevEveryone({ everyone: { noul: 'x' } }), false);
  const jev = { router: 'jev', key: 'sk-or-v1-testtesttest' };
  const via = (answers) => router.create({ ask: async () => { throw new Error('Haiku is not asked'); }, config: () => jev, fetch: async () => ({ ok: true, json: async () => ({ answers }) }) }).route({ text: 'x', members: MEMBERS });
  assert.equal((await via(a(0.9, 0.9, 0.9, 0.9))).fell, 'everyone');
  assert.equal((await via(a(0.1, 0.3, 0.2, 0.4))).fell, 'unsure');
  assert.equal((await via(a(0.1, 0.3, 0.2))).fell, 'unsure');
});

let srv;
before(async () => { srv = await startServer({ env: { ...ROUTER_ON_SIGNAL, BOT_DOT_GROUP_ROUTER: 'on' } }); });
after(() => srv.stop());

const send = (group, body) => srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body });
const chatOf = async (group) => (await srv.api(`/group-chats/${group.id}/chat`)).data;
const ranOf = (bot) => srv.runs().filter((x) => x.who === shortName(bot.name));
const kept = (group) => readData(srv.data, path.join('group-messages', `${group.id}.json`));
const settled = (group, id) => waitFor(async () => {
  const c = await chatOf(group);
  const m = c.items.find((x) => x.type === 'message' && x.id === id);
  return m && !c.working.length && !m.next.length && !m.waitsFor.length && kept(group).find((x) => x.id === id)?.done ? c : null;
}, { timeout: 20_000, what: `the line of message ${id} to end` });
const setRoute = (files) => {
  for (const f of ['route.txt', 'route-ms.txt', 'route-fails']) fs.rmSync(path.join(srv.out, f), { force: true });
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(srv.out, f), text);
};
const says = (bot, text) => fs.writeFileSync(path.join(srv.out, `result-${shortName(bot.name)}.txt`), text);
const counts = (bots) => bots.map((b) => ranOf(b).length);
let n = 0;
async function team() {
  n++;
  const bots = [];
  for (const name of [`Infra${n}`, `Tester${n}`, `Boss${n}`]) bots.push(await makeBot(srv, { name, emoji: '🤖', description: `The ${name} of the team.`, prompt: `Do the work of ${name}.` }));
  const group = (await srv.api('/group-chats', { method: 'POST', body: { name: `Last ${n}`, members: bots.map((b) => b.id) } })).data;
  return { bots, group };
}
// A first exchange: `who` answers a message that names it. Returns when it has answered.
async function spoke(group, who, text = 'Hello there.') {
  says(who, text);
  const one = (await send(group, { text: `@${shortName(who.name)} ${shortName(who.name)} status?` })).data;
  await settled(group, one.id);
  return one;
}

test('a follow-up the router cannot place starts one turn: that of the member that spoke last, told why', async () => {
  const { bots, group } = await team();
  const [infra, tester, boss] = bots;
  await spoke(group, tester, 'Tester says: the build is green.');
  const before = counts(bots);
  setRoute({ 'route.txt': '{"members":[]}' });
  const two = (await send(group, { text: 'Make it shorter.' })).data;
  await settled(group, two.id);
  assert.deepEqual(counts(bots).map((c, i) => c - before[i]), [0, 1, 0]);
  const m = kept(group).find((x) => x.id === two.id);
  assert.deepEqual([m.to, m.routed.fell, m.routed.last, m.routing], [[tester.id], 'unsure', tester.id, undefined]);
  const note = ranOf(tester).at(-1).system;
  assert.match(note, /spoke last in the group/);
  assert.match(note, /Never pass on it/);
  assert.match(note, /hand it on to the member whose part it is/);
  assert.doesNotMatch(note, /reply with the single word PASS/, 'a pass is not offered');
  assert.deepEqual((await chatOf(group)).items.find((x) => x.id === two.id).to, [tester.id]);
  setRoute({});
  void infra; void boss;
});

test('a message the router reads as for everyone still gives every member a turn', async () => {
  const { bots, group } = await team();
  await spoke(group, bots[1]);
  const before = counts(bots);
  setRoute({ 'route.txt': '{"everyone":true}' });
  const two = (await send(group, { text: 'Good morning, everyone: what is each of you doing?' })).data;
  await settled(group, two.id);
  assert.deepEqual(counts(bots).map((c, i) => c - before[i]), [1, 1, 1]);
  const m = kept(group).find((x) => x.id === two.id);
  assert.deepEqual([m.to, m.routed.fell, m.routed.last], [bots.map((b) => b.id), 'everyone', undefined]);
  setRoute({});
});

test('a failed and a late router fall to the member that spoke last, as an unsure one does', async () => {
  for (const [files, fell] of [[{ 'route-fails': '' }, 'failed'], [{ 'route-ms.txt': '600000' }, 'late']]) {
    const { bots, group } = await team();
    await spoke(group, bots[2]);
    const before = counts(bots);
    setRoute(files);
    const asks = () => fs.readdirSync(srv.out).filter((f) => /^route-\d/.test(f)).length;
    const asked = asks();
    const two = (await send(group, { text: 'And the second part?' })).data;
    if (fell === 'late') { await waitFor(() => asks() > asked, { what: 'the router to be asked' }); routerTimePasses(srv); }
    await settled(group, two.id);
    assert.deepEqual(counts(bots).map((c, i) => c - before[i]), [0, 0, 1], fell);
    const m = kept(group).find((x) => x.id === two.id);
    assert.deepEqual([m.routed.fell, m.routed.last, m.to], [fell, bots[2].id, [bots[2].id]], fell);
  }
  setRoute({});
});

test('a pass is not "spoke last": the last reply counts', async () => {
  const { bots, group } = await team();
  const [infra, tester, boss] = bots;
  says(infra, 'Infra says: deployed.');
  says(tester, 'Tester says: verified.');
  says(boss, 'PASS');
  setRoute({ 'route.txt': '{"everyone":true}' });
  const one = (await send(group, { text: 'Status of the release?' })).data; // every member: Boss passes last
  await settled(group, one.id);
  assert.deepEqual(counts(bots), [1, 1, 1]);
  const before = counts(bots);
  setRoute({ 'route.txt': '{"members":[]}' });
  const two = (await send(group, { text: 'Say it again, shorter.' })).data;
  await settled(group, two.id);
  assert.deepEqual(counts(bots).map((c, i) => c - before[i]), [0, 1, 0], 'the member that replied last, not the one that passed');
  assert.equal(kept(group).find((x) => x.id === two.id).routed.last, tester.id);
  setRoute({});
});

test('a member whose question is open keeps the first turn, and the member that spoke last has the next', async () => {
  const { bots, group } = await team();
  const [infra, tester, boss] = bots;
  says(infra, 'Two old backups are left.\nShould I delete them?\n\n[[choices: Yes | No]]');
  says(tester, 'Tester says: the disk was not the cause.');
  says(boss, 'PASS');
  setRoute({ 'route.txt': '{"everyone":true}' });
  const one = (await send(group, { text: 'Check the backups.' })).data; // Infra asks, Tester replies after it, Boss passes
  await settled(group, one.id);
  await waitFor(async () => ((await chatOf(group)).asks?.botId === infra.id ? true : null), { what: 'the question to be open' });
  says(infra, 'Deleted.');
  const before = counts(bots);
  setRoute({ 'route.txt': '{"members":[]}' });
  const three = (await send(group, { text: 'Yes, and what does it save?' })).data;
  const c = await settled(group, three.id);
  const order = c.items.filter((x) => x.type === 'reply' && x.run?.groupMessageId === three.id).map((x) => x.run.botId);
  assert.deepEqual(order, [infra.id, tester.id]);
  assert.deepEqual(counts(bots).map((x, i) => x - before[i]), [1, 1, 0]);
  const m = kept(group).find((x) => x.id === three.id);
  assert.deepEqual([m.to, m.routed.last], [[infra.id, tester.id], tester.id]);
  setRoute({});
  void boss;
});

test('in a new group, every member has a turn', async () => {
  const { bots, group } = await team();
  setRoute({ 'route.txt': '{"members":[]}' });
  const one = (await send(group, { text: 'Where do we start?' })).data;
  await settled(group, one.id);
  assert.deepEqual(counts(bots), [1, 1, 1]);
  const m = kept(group).find((x) => x.id === one.id);
  assert.deepEqual([m.routed.fell, m.routed.last, m.to], ['unsure', undefined, bots.map((b) => b.id)]);
  setRoute({});
});

test('when the member that spoke last is paused or has left, every member has a turn', async () => {
  { // paused
    const { bots, group } = await team();
    const [infra, tester] = bots;
    await spoke(group, tester);
    const job = (await srv.api(`/bots/${tester.id}/jobs`, { method: 'POST', body: { name: 'Nightly', kind: 'ai', cron: '0 3 * * *', prompt: 'Do it.' } })).data;
    await srv.api(`/bots/${tester.id}/jobs/${job.id}`, { method: 'PUT', body: { enabled: false } });
    assert.equal((await srv.api(`/bots/${tester.id}`)).data.state, 'paused');
    const before = counts(bots);
    setRoute({ 'route.txt': '{"members":[]}' });
    const two = (await send(group, { text: 'Make it shorter.' })).data;
    await settled(group, two.id);
    assert.deepEqual(counts(bots).map((c, i) => c - before[i]), [1, 0, 1], 'the paused member has no turn, the others do');
    const m = kept(group).find((x) => x.id === two.id);
    assert.deepEqual([m.routed.fell, m.routed.last], ['unsure', undefined]);
    void infra;
  }
  { // left
    const { bots, group } = await team();
    await spoke(group, bots[0]);
    const left = await srv.api(`/group-chats/${group.id}`, { method: 'PUT', body: { members: [bots[1].id, bots[2].id] } });
    assert.equal(left.status, 200, JSON.stringify(left.data));
    const before = counts(bots);
    setRoute({ 'route.txt': '{"members":[]}' });
    const two = (await send(group, { text: 'Make it shorter.' })).data;
    await settled(group, two.id);
    assert.deepEqual(counts(bots).map((c, i) => c - before[i]), [0, 1, 1]);
    assert.equal(kept(group).find((x) => x.id === two.id).routed.last, undefined);
  }
  setRoute({});
});

test('a member\'s post counts as a reply: its member spoke last', async () => {
  const { bots, group } = await team();
  const [infra, tester] = bots;
  await spoke(group, infra);
  const { rec, token } = await heldRun(srv, tester, 'Tell the group the build is green.');
  const posted = (await self(srv, token, 'group-post', { group: group.name.toLowerCase(), text: 'The build is green.' })).data;
  assert.equal(posted.ok, true, JSON.stringify(posted));
  srv.unhold();
  srv.release(rec);
  const before = counts(bots);
  setRoute({ 'route.txt': '{"members":[]}' });
  const two = (await send(group, { text: 'Make it shorter.' })).data;
  await settled(group, two.id);
  assert.deepEqual(counts(bots).map((c, i) => c - before[i]), [0, 1, 0]);
  assert.equal(kept(group).find((x) => x.id === two.id).routed.last, tester.id);
  setRoute({});
});

test('the last to speak is the last in the chat: a reply that ended last, though it started first', async () => {
  const { bots, group } = await team();
  const [infra, tester] = bots;
  const hold = path.join(srv.out, `hold-${shortName(infra.name)}`);
  fs.writeFileSync(hold, '');
  says(infra, 'Infra says: the migration is done.');
  says(tester, 'Tester says: the build is green.');
  const one = (await send(group, { text: `@${shortName(infra.name)} run the migration` })).data; // started first, held
  await waitFor(async () => ((await chatOf(group)).working.some((w) => w.botId === infra.id) ? true : null), { what: 'the first turn to be at work' });
  const two = (await send(group, { text: `@${shortName(tester.name)} is the build green?` })).data; // starts after it, ends first
  await waitFor(async () => ((await chatOf(group)).items.some((x) => x.type === 'reply' && x.run?.botId === tester.id) ? true : null), { what: 'the second reply' });
  fs.rmSync(hold, { force: true }); // the first ends last
  await settled(group, one.id);
  await settled(group, two.id);
  const before = counts(bots);
  setRoute({ 'route.txt': '{"members":[]}' });
  const three = (await send(group, { text: 'Make it shorter.' })).data;
  await settled(group, three.id);
  assert.deepEqual(counts(bots).map((c, i) => c - before[i]), [1, 0, 0], 'Infra\'s reply is the last line of the chat');
  assert.equal(kept(group).find((x) => x.id === three.id).routed.last, infra.id);
  setRoute({});
});

// Last: it restarts the server, which then runs without this file's environment.
test('a restart while the router is asked falls to the member that spoke last', async () => {
  const { bots, group } = await team();
  await spoke(group, bots[0]);
  const before = counts(bots);
  const file = path.join(srv.data, 'group-messages', `${group.id}.json`);
  srv = await restartServer(srv, () => {
    const ids = bots.map((b) => b.id);
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    writeData(file, [...list, { id: '20261207190000-abcdef', text: 'Who is on call?', at: new Date().toISOString(), to: ids, routing: true, line: ids, turns: [] }]);
  });
  await settled(group, '20261207190000-abcdef');
  assert.deepEqual(counts(bots).map((c, i) => c - before[i]), [1, 0, 0]);
  const m = kept(group).find((x) => x.id === '20261207190000-abcdef');
  assert.deepEqual([m.routed.fell, m.routed.last, m.to], ['restart', bots[0].id, [bots[0].id]]);
});
