// A hand-on in a group that gave no turn says so under the reply (ADR 019, amended; docs/api.md, "noTurn"): a reply
// that names a paused member, a bot of the account that is no member, or that a member wrote after it left the group,
// is handed out with who got no turn. Against a real botdot server and the stand-in for Claude, whose reply for one
// bot can name a member (test/fixtures/fake-claude.js).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, waitFor, feed } = require('./helpers');
const { shortName } = require('../public/mentions.js');
const { PASS } = require('../lib/group-chat');

let srv;
before(async () => { srv = await startServer(); });
after(() => { for (const f of fs.readdirSync(srv.out)) if (f.startsWith('hold-')) fs.rmSync(path.join(srv.out, f), { force: true }); return srv.stop(); });

const fileOf = (kind, bot, ext = '') => path.join(srv.out, `${kind}-${shortName(bot.name)}${ext}`);
const reply = (bot, text) => fs.writeFileSync(fileOf('result', bot, '.txt'), text);
const hold = (bot) => fs.writeFileSync(fileOf('hold', bot), '');
const letGo = (bot) => fs.rmSync(fileOf('hold', bot), { force: true });
const fails = (bot, why) => fs.writeFileSync(fileOf('fail', bot, '.txt'), why);
const ranOf = (bot) => srv.runs().filter((x) => x.who === shortName(bot.name));
const send = (group, text) => srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body: { text } });
const chatOf = async (group) => (await srv.api(`/group-chats/${group.id}/chat?limit=200`)).data;
const settled = (group, id) => waitFor(async () => {
  const c = await chatOf(group);
  const m = c.items.find((x) => x.type === 'message' && x.id === id);
  return m && !c.working.length && !m.next.length && !m.waitsFor.length ? c : null;
}, { timeout: 20_000, what: `the line of message ${id} to end` });
const repliesOf = (c, id) => c.items.filter((x) => x.type === 'reply' && x.run.groupMessageId === id);
let n = 0;
async function team(names) {
  n++;
  const bots = [];
  for (const name of names) bots.push(await makeBot(srv, { name: `${name}${n}`, emoji: '🤖', prompt: `Do the work of ${name}.` }));
  const group = (await srv.api('/group-chats', { method: 'POST', body: { name: `No turn ${n}`, members: bots.map((b) => b.id) } })).data;
  return { group, bots };
}
// A bot is paused by switching its only job off (lib/asks.js paused).
async function pauser(bot) {
  const job = (await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Nightly', kind: 'ai', cron: '0 3 * * *', prompt: 'Do it.' } })).data;
  const set = async (paused) => { await srv.api(`/bots/${bot.id}/jobs/${job.id}`, { method: 'PUT', body: { enabled: !paused } }); };
  return set;
}
const who = (bot) => ({ id: bot.id, name: bot.name });

test('a reply that names a paused member says so: it carries that member, no turn starts, and resuming it later changes nothing', async (t) => {
  const { group, bots: [a, b, c] } = await team(['Anna', 'Ben', 'Cal']);
  const setPaused = await pauser(b);
  await setPaused(true);
  assert.equal((await srv.api(`/bots/${b.id}`)).data.state, 'paused');
  const f = await feed(srv);
  t.after(() => f.close());
  await f.wait('hello');
  reply(a, `Done. @${shortName(b.name)} please check it, and @${shortName(c.name)} too.`);
  reply(c, PASS);
  const sent = await send(group, `@${shortName(a.name)} write it.`);
  const chat = await settled(group, sent.data.id);
  const [first, ...more] = repliesOf(chat, sent.data.id);
  assert.equal(more.length, 0, 'Cal passed, so only Anna replied');
  assert.equal(first.run.botId, a.id);
  assert.deepEqual(first.noTurn, { paused: [who(b)] });
  assert.equal(ranOf(b).length, 0, 'the paused member got no turn');
  assert.equal(ranOf(c).length, 1, 'the member that is not paused did');
  // The feed's group_message is not where it lives: the reply carries it.
  assert.equal(f.events.some((e) => e.type === 'group_message' && e.data.message.noTurn), false);
  // Resumed later: nothing starts, and what is kept under the reply is the same.
  await setPaused(false);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(ranOf(b).length, 0, 'no turn when it is resumed later');
  const again = repliesOf(await chatOf(group), sent.data.id).find((x) => x.id === first.id);
  assert.deepEqual(again.noTurn, { paused: [who(b)] });
});

test('a reply that names a bot of the account that is no member of the group says so; a name that is no bot\'s shows nothing; later membership changes nothing', async () => {
  const { group, bots: [a, b, c] } = await team(['Dora', 'Eli', 'Fay']);
  const out = await makeBot(srv, { name: `Outsider${n}`, emoji: '🚪', prompt: 'Not in the group.' });
  reply(a, `Done. @${shortName(out.name)} should see this, and @Nobodyatall too.`);
  const one = await send(group, `@${shortName(a.name)} write it.`);
  const c1 = await settled(group, one.data.id);
  const [r1] = repliesOf(c1, one.data.id);
  assert.deepEqual(r1.noTurn, { outside: [who(out)] });
  assert.equal(ranOf(out).length, 0);
  // Only an unknown name: no line.
  reply(a, 'Done. @Nobodyatall should see this, and nobody@example.com.');
  const two = await send(group, `@${shortName(a.name)} again.`);
  const [r2] = repliesOf(await settled(group, two.data.id), two.data.id);
  assert.equal(r2.noTurn, undefined);
  // The bot joins the group later: what was read stays as it was.
  const joined = await srv.api(`/group-chats/${group.id}`, { method: 'PUT', body: { members: [...group.members, out.id] } });
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  const kept = repliesOf(await chatOf(group), one.data.id).find((x) => x.id === r1.id);
  assert.deepEqual(kept.noTurn, { outside: [who(out)] });
});

test('a paused member and a bot outside the group named in one reply give two kinds of line, each member once', async () => {
  const { group, bots: [a, b] } = await team(['Gil', 'Hal', 'Ida']);
  const out = await makeBot(srv, { name: `Visitor${n}`, emoji: '🚪', prompt: 'Not in the group.' });
  await (await pauser(b))(true);
  reply(a, `@${shortName(b.name)} and @${shortName(out.name)} and again @${shortName(b.name)}, @${shortName(out.name)}.`);
  const sent = await send(group, `@${shortName(a.name)} go.`);
  const [r] = repliesOf(await settled(group, sent.data.id), sent.data.id);
  assert.deepEqual(r.noTurn, { paused: [who(b)], outside: [who(out)] });
});

test('the reply of a member that left the group while it worked, naming members, carries them and the writer', async () => {
  const { group, bots: [a, b, c] } = await team(['Jo', 'Kit', 'Lu']);
  reply(a, `Done. @${shortName(b.name)} please check it.`);
  hold(a);
  const sent = await send(group, `@${shortName(a.name)} write it.`);
  await waitFor(async () => ((await chatOf(group)).working.some((w) => w.botId === a.id) ? true : null), { what: 'Jo to be at work' });
  const left = await srv.api(`/group-chats/${group.id}`, { method: 'PUT', body: { members: [b.id, c.id] } });
  assert.equal(left.status, 200, JSON.stringify(left.data));
  letGo(a);
  const chat = await settled(group, sent.data.id);
  const [r] = repliesOf(chat, sent.data.id);
  assert.equal(r.run.botId, a.id);
  assert.deepEqual(r.noTurn, { left: { writer: who(a), named: [who(b)] } });
  assert.equal(ranOf(b).length, 0, 'no turn for the member it named');
  // Jo's own name in its reply, or a reply that names nobody: nothing.
  reply(b, 'Nothing to hand on.');
  const two = await send(group, `@${shortName(b.name)} anything?`);
  const [r2] = repliesOf(await settled(group, two.data.id), two.data.id);
  assert.equal(r2.noTurn, undefined);
});

test('no line for a name in code or in a quote, a pass, a failed or a stopped run, or a message sent with @all', async () => {
  const { group, bots: [a, b, c] } = await team(['Mia', 'Ned', 'Oda']);
  const out = await makeBot(srv, { name: `Guest${n}`, emoji: '🚪', prompt: 'Not in the group.' });
  await (await pauser(b))(true);
  const names = `@${shortName(b.name)} @${shortName(out.name)}`;
  // In code or in a quoted line: the apps draw no mention there.
  reply(a, `Run \`${names}\` or\n\`\`\`\n${names}\n\`\`\`\n> as ${names} said\nnothing else.`);
  const code = await send(group, `@${shortName(a.name)} code.`);
  assert.equal(repliesOf(await settled(group, code.data.id), code.data.id)[0].noTurn, undefined);
  // A pass names nobody.
  reply(a, PASS);
  const pass = await send(group, `@${shortName(a.name)} pass.`);
  assert.deepEqual(repliesOf(await settled(group, pass.data.id), pass.data.id), []);
  // A failed run.
  fails(a, `It fell over. ${names}`);
  const failed = await send(group, `@${shortName(a.name)} fail.`);
  const [broke] = repliesOf(await settled(group, failed.data.id), failed.data.id);
  assert.equal(broke.run.status, 'error');
  assert.equal(broke.noTurn, undefined);
  fs.rmSync(fileOf('fail', a, '.txt'), { force: true });
  // "@all": naming gives no turn there by its rule, so there is nothing to say.
  reply(a, `Done. ${names}`);
  reply(c, 'Done too.');
  const all = await send(group, '@all status?');
  const c5 = await settled(group, all.data.id);
  assert.ok(repliesOf(c5, all.data.id).length >= 1);
  for (const r of repliesOf(c5, all.data.id)) assert.equal(r.noTurn, undefined, 'a reply to @all names no one out of a turn');
});

test('a stopped line says nothing of what the reply named', async () => {
  const { group, bots: [a, b] } = await team(['Pat', 'Quin', 'Rae']);
  await (await pauser(b))(true);
  reply(a, `Done. @${shortName(b.name)} please check.`);
  hold(a);
  const sent = await send(group, `@${shortName(a.name)} write it.`);
  await waitFor(async () => ((await chatOf(group)).working.some((w) => w.botId === a.id) ? true : null), { what: 'Pat to be at work' });
  await srv.api(`/group-chats/${group.id}/stop`, { method: 'POST', body: {} });
  letGo(a);
  await settled(group, sent.data.id);
  for (const r of repliesOf(await chatOf(group), sent.data.id)) assert.equal(r.noTurn, undefined);
});

test('the reply of a member that left names a member whose turn still waits in the line: it gets that turn, and no line says otherwise', async () => {
  const { group, bots: [a, b, c] } = await team(['Sol', 'Tim', 'Uma']);
  reply(a, `Done. @${shortName(b.name)} please check it.`);
  reply(b, 'Checked.');
  hold(a);
  const sent = await send(group, `@${shortName(a.name)} and @${shortName(b.name)}: write it.`);
  await waitFor(async () => ((await chatOf(group)).working.some((w) => w.botId === a.id) ? true : null), { what: 'Sol to be at work' });
  await srv.api(`/group-chats/${group.id}`, { method: 'PUT', body: { members: [b.id, c.id] } });
  letGo(a);
  const chat = await settled(group, sent.data.id);
  assert.equal(ranOf(b).length, 1, 'Tim has the turn the owner gave it');
  for (const r of repliesOf(chat, sent.data.id)) assert.equal(r.noTurn, undefined);
});
