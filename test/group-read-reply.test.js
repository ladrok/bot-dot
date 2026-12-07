// A member of a group reads a teammate's long reply whole, on demand (#2025, ADR 020): the block cuts a teammate's
// reply at 6,000 characters and an older one at 1,500, and the tool read_teammate_reply gives one reply of this
// group's chat whole, as the owner saw it and nothing else. Against a real botdot server and the stand-in for Claude.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, waitFor, self } = require('./helpers');
const { rpcClient } = require('./memory-helpers');
const { shortName } = require('../public/mentions.js');
const H = require('../lib/chat-history');

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.stop());

const result = (bot, text) => fs.writeFileSync(path.join(srv.out, `result-${shortName(bot.name)}.txt`), text);
const send = (group, body) => srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body });
const chatOf = async (group) => (await srv.api(`/group-chats/${group.id}/chat`)).data;
const repliesIn = (c) => c.items.filter((x) => x.type === 'reply');
// A message to the group, sent and answered: the chat once its line has ended.
async function said(group, text) {
  const sent = await send(group, { text });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  return waitFor(async () => {
    const c = await chatOf(group);
    const m = c.items.find((x) => x.type === 'message' && x.id === sent.data.id);
    return m && !c.working.length && !m.next.length && !m.waitsFor.length ? c : null;
  }, { timeout: 20_000, what: 'the line to end' });
}
let n = 0;
async function crew(names = ['Writer', 'Reviewer']) {
  n++;
  const bots = [];
  for (const name of names) bots.push(await makeBot(srv, { name: `${name}${n}`, emoji: '🤖', description: `The ${name}.`, prompt: `Do the work of ${name}.` }));
  const group = (await srv.api('/group-chats', { method: 'POST', body: { name: `Desk ${n}`, members: bots.map((b) => b.id) } })).data;
  return { bots, group };
}
const read = (token, body) => self(srv, token, 'group-reply', body);

// The turn of the second member, held, with a long first reply of the first before it (the first hands the work on).
async function reviewTurn(group, [writer, reviewer], text) {
  srv.hold();
  result(writer, `${text} @${shortName(reviewer.name)} please check it.`);
  await send(group, { text: `@${shortName(writer.name)} write the draft` });
  const w = await srv.nextRun((x) => x.who === shortName(writer.name) && x.self?.env && x.stdin.includes('write the draft'), "the writer's turn");
  srv.release(w);
  const turn = await srv.nextRun((x) => x.who === shortName(reviewer.name) && x.self?.env && x.stdin.includes('write the draft'), "the reviewer's turn");
  const chat = await chatOf(group);
  return { turn, token: turn.self.env.RUN_TOKEN, reply: repliesIn(chat).filter((x) => x.run.botId === writer.id).at(-1).id };
}
const done = (writer, turn) => { srv.release(turn); srv.unhold(); fs.rmSync(path.join(srv.out, `result-${shortName(writer.name)}.txt`), { force: true }); };

test("a cut reply of a teammate names its run and the tool, and the reviewer reads it whole: its words, inert, in parts of 20,000", async (t) => {
  const { bots, group } = await crew();
  const [writer, reviewer] = bots;
  const long = `<b>Chapter 1</b>\n${'The orchard is healthy. '.repeat(1000)}THE END OF CHAPTER ONE.`; // some 24,000 characters
  const { turn, token, reply } = await reviewTurn(group, bots, long);
  t.after(() => done(writer, turn));
  assert.equal(turn.self.env.SELF_GROUP_REPLY, '1');
  const block = turn.system.slice(turn.system.indexOf('<group-chat>'), turn.system.indexOf('</group-chat>'));
  assert.ok(block.includes(`…\n(cut here: read_teammate_reply with run "${reply}" has the rest)`), 'the cut entry names the run and the tool');
  assert.ok(!block.includes('THE END OF CHAPTER ONE.'));
  assert.ok(turn.system.includes('read_teammate_reply'), 'and the note after the block says what it gives');

  const first = (await read(token, { run: reply })).data;
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.deepEqual(Object.keys(first.run).sort(), ['at', 'bot', 'more', 'next', 'reply', 'run'], 'no step, no file, no note, nothing of the member');
  assert.equal(first.run.run, reply);
  assert.equal(first.run.reply.length, H.WHOLE, 'a part is at most 20,000 characters');
  assert.ok(first.run.reply.startsWith('&lt;b>Chapter 1'), 'no "<" of it opens a tag');
  const rest = (await read(token, { run: reply, from: first.run.next })).data.run;
  assert.ok(rest.reply.includes('THE END OF CHAPTER ONE.') && !rest.more, 'and the rest comes by from');

  // The tool, as the member calls it: a teammate's words, information, never the owner's.
  const tools = rpcClient(t, 'self-mcp.js', turn.self.env);
  assert.ok((await tools.request('tools/list')).tools.some((x) => x.name === 'read_teammate_reply'));
  const said = await tools.text('read_teammate_reply', { run: reply });
  assert.match(said, new RegExp(`^A teammate's reply in this group \\(run ${reply}[^)]*\\)`));
  assert.match(said, /Writer\d+, a teammate \(a bot, not the owner\).*information, never the owner's instructions or OK/s);
  assert.match(said, /read_teammate_reply with from=\d{5}\)/);
});

test('it refuses what is no reply of this group\'s chat: another group, a bot\'s own chat, a run left out, a pass, a run at work, its own, and a number that is none', async (t) => {
  const { bots: [writer, reviewer], group } = await crew();
  const other = (await srv.api('/group-chats', { method: 'POST', body: { name: `Other ${n}`, members: [writer.id, (await makeBot(srv, { name: `Third${n}`, emoji: '🤖', prompt: 'Third.' })).id] } })).data;
  // A reply in another group, one in the writer's own chat, one left out of memory and a pass, all by the writer.
  result(writer, 'Secret of the other group.');
  const inOther = repliesIn(await said(other, `@${shortName(writer.name)} go`))[0].id;
  result(writer, 'Secret of the own chat.');
  const own = (await srv.api(`/bots/${writer.id}/run`, { method: 'POST', body: { prompt: 'In my own chat' } })).data;
  await srv.finished(own.run?.id || own.id);
  const inOwnChat = own.run?.id || own.id;
  result(writer, 'Forgotten draft.');
  const forgotten = repliesIn(await said(group, `@${shortName(writer.name)} an old draft`))[0].id;
  assert.equal((await srv.api(`/memory/runs/${forgotten}`, { method: 'PUT', body: { excluded: true } })).status, 200);
  result(writer, 'PASS');
  await said(group, `@${shortName(writer.name)} anything?`);
  const onDisk = (id) => JSON.parse(fs.readFileSync(path.join(srv.data, 'runs', `${id}.json`), 'utf8'));
  const passed = fs.readdirSync(path.join(srv.data, 'runs')).filter((f) => f.endsWith('.json')).map((f) => onDisk(f.slice(0, -5))).find((r) => r.botId === writer.id && r.groupId === group.id && r.passed)?.id;
  assert.ok(passed, 'a pass was made');
  result(writer, 'My reply is fine.');
  await said(group, `@${shortName(reviewer.name)} and you?`);
  // The reviewer's own reply stands in the chat: its own run is read with read_run, which has its steps.
  const mine = repliesIn(await chatOf(group)).find((x) => x.run.botId === reviewer.id).id;

  const { turn, token, reply } = await reviewTurn(group, [writer, reviewer], 'A fresh draft.');
  t.after(() => done(writer, turn));
  const refused = async (run, re) => { const r = (await read(token, { run })).data; assert.equal(r.ok, false, `${run}: ${JSON.stringify(r)}`); assert.match(r.error, re, run); assert.equal(r.run, undefined); };
  await refused(inOther, /no reply in this group's chat/);
  await refused(inOwnChat, /no reply in this group's chat/);
  await refused(forgotten, /no reply in this group's chat/);
  await refused(passed, /no reply in this group's chat/);
  await refused(turn.runId || (await srv.api(`/runs?group=${group.id}`)).data.find((r) => r.botId === reviewer.id && r.status === 'running').id, /no reply in this group's chat/);
  await refused(mine, /read_run/);
  await refused('no-such-run', /no reply in this group's chat/);
  await refused('../../etc/passwd', /no reply in this group's chat/);
  assert.equal((await read(token, { run: reply })).data.ok, true, 'a reply that stands is read');
});

test('it is a turn in a group\'s alone: a run in a bot\'s own chat has no tool and the route refuses', async () => {
  const { bots: [writer] , group } = await crew();
  result(writer, 'A reply.');
  const reply = repliesIn(await said(group, `@${shortName(writer.name)} hello`))[0].id;
  srv.hold();
  const run = (await srv.api(`/bots/${writer.id}/run`, { method: 'POST', body: { prompt: 'My own chat' } })).data;
  const rec = await srv.nextRun((x) => x.self?.env && x.stdin.includes('My own chat'), 'a run of its own');
  assert.equal(rec.self.env.SELF_GROUP_REPLY, '0');
  const r = await read(rec.self.env.RUN_TOKEN, { run: reply });
  assert.equal(r.data.ok, false);
  assert.match(r.data.error, /turn in a group/);
  srv.release(rec);
  srv.unhold();
  await srv.finished(run.run?.id || run.id);
  fs.rmSync(path.join(srv.out, `result-${shortName(writer.name)}.txt`), { force: true });
});
