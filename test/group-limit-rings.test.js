// A group that stops at the limit rings once (#2026, ADR 019, decided by the owner on 7 December 2026): the stop's
// event, `group_limit`, says `notify: true` when a line has just stopped and no app shows the group, as a question in
// a group does (`group_run_finished`). Go on and a later stop ring again; a line that ends at 12 replies with nobody to
// have a turn did not stop and says nothing. First against lib/group-chat.js alone, then against a real botdot server
// and the stand-in for Claude (an app that shows the group).
process.env.BOT_DOT_RUNS_MAX = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, makeBot, waitFor, feed } = require('./helpers');
const { shortName } = require('../public/mentions.js');
const { LIMIT, create } = require('../lib/group-chat');

// A group of two members whose line of one message has had twelve replies, `line` still to have a turn.
function stand(t, { line = ['b1'], onScreen = () => false, more = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-rings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bots = [{ id: 'a1', name: 'Ring Alfa', emoji: '🤖' }, { id: 'b1', name: 'Ring Bravo', emoji: '🤖' }];
  const group = { id: 'g1', name: 'Rings', members: ['a1', 'b1'] };
  const file = path.join(dir, 'messages.json');
  const at = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify([{ id: 'm1', text: 'Keep correcting.', at, to: ['a1'], line, turns: [] }, ...more]));
  const records = new Map();
  for (let i = 1; i <= LIMIT; i++) records.set(`r${i}`, { id: `r${i}`, botId: i % 2 ? 'a1' : 'b1', groupId: 'g1', groupMessageId: 'm1', status: 'success', startedAt: at });
  const heard = [];
  const chat = create({
    groups: { get: (id) => (id === group.id ? group : null), list: () => [group], messagesFile: () => file },
    bot: (id) => bots.find((b) => b.id === id) || null, paused: () => false, claudeOut: () => false, readAt: () => null,
    emit: (type, data) => heard.push([type, data]), onScreen,
    runs: {
      newId: () => `r${records.size + 1}`, record: (id) => records.get(id) || null, waits: () => false, drain: () => {}, openingLine: () => null,
      atWork: () => [], turns: () => [...records.values()], steering: () => null, steered: () => null, drop: () => true,
      ask: (bot, turn) => { records.set(turn.id, { id: turn.id, botId: bot.id, groupId: turn.groupId, groupMessageId: turn.groupMessageId, status: 'running', startedAt: new Date().toISOString() }); return 'started'; },
    },
  });
  return { chat, heard, records, limits: () => heard.filter(([type]) => type === 'group_limit').map(([, d]) => d) };
}

test('a line that stops at the limit says so once, with notify, the group\'s name and what waits', (t) => {
  const s = stand(t);
  s.chat.turnEnded({ id: `r${LIMIT}`, groupId: 'g1', groupMessageId: 'm1' });
  const [stop, ...more] = s.limits();
  assert.deepEqual(more, [], 'said once');
  assert.deepEqual([stop.chat, stop.groupId, stop.groupName, stop.notify, stop.limit.waits, stop.limit.replies], ['group:g1', 'g1', 'Rings', true, ['b1'], LIMIT]);
  // Asked again with nothing new: nothing more is said, so nothing rings again.
  s.chat.turnEnded({ id: `r${LIMIT}`, groupId: 'g1', groupMessageId: 'm1' });
  assert.equal(s.limits().length, 1);
});

test('"Go on" says that nothing is stopped and rings nothing', (t) => {
  const s = stand(t);
  s.chat.turnEnded({ id: `r${LIMIT}`, groupId: 'g1', groupMessageId: 'm1' });
  s.chat.goOn('g1');
  const [stop, wentOn, ...more] = s.limits();
  assert.deepEqual([stop.notify, wentOn.limit, wentOn.notify, more], [true, null, false, []]);
});

test('it rings for no group that an app shows as it stops, and the stop is said all the same', (t) => {
  const shown = [];
  const s = stand(t, { onScreen: (chat) => { shown.push(chat); return true; } });
  s.chat.turnEnded({ id: `r${LIMIT}`, groupId: 'g1', groupMessageId: 'm1' });
  const [stop] = s.limits();
  assert.deepEqual([shown, !!stop.limit, stop.notify], [['group:g1'], true, false]);
});

test('a line that ends at the twelfth reply with nobody left to have a turn did not stop: nothing is said', (t) => {
  for (const line of [[], ['gone']]) {
    const s = stand(t, { line });
    s.chat.turnEnded({ id: `r${LIMIT}`, groupId: 'g1', groupMessageId: 'm1' });
    assert.deepEqual(s.limits(), [], JSON.stringify(line));
    assert.equal(s.chat.limitOf('g1'), null);
  }
});

test('a second line that stops while one is stopped does not ring again: the group stopped once', (t) => {
  const at = new Date().toISOString();
  const s = stand(t, { more: [{ id: 'm2', text: 'And the footer?', at, to: ['a1'], line: ['b1'], turns: [] }] });
  // Both lines have had their twelve: one stops first, and the group is told it stopped; the other stops a moment later.
  for (let i = 1; i <= LIMIT; i++) s.records.set(`s${i}`, { id: `s${i}`, botId: i % 2 ? 'a1' : 'b1', groupId: 'g1', groupMessageId: 'm2', status: 'success', startedAt: at });
  s.chat.turnEnded({ id: `r${LIMIT}`, groupId: 'g1', groupMessageId: 'm1' });
  assert.equal(s.chat.limitOf('g1').messages.length, 2, 'both lines are stopped');
  assert.deepEqual(s.limits().map((d) => [d.limit.messages.length, d.notify]), [[1, true], [2, false]]);
});

// ---------- against a real botdot server ----------

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.stop());

const fileOf = (kind, bot, ext = '') => path.join(srv.out, `${kind}-${shortName(bot.name)}${ext}`);
const reply = (bot, text) => fs.writeFileSync(fileOf('result', bot, '.txt'), text);
async function pingPong(name) {
  const bots = [];
  for (const n of [`${name} Ping`, `${name} Pong`]) bots.push(await makeBot(srv, { name: n, emoji: '🤖', prompt: `Do the work of ${n}.` }));
  const made = await srv.api('/group-chats', { method: 'POST', body: { name, members: bots.map((b) => b.id) } });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  reply(bots[0], `Corrected. @${shortName(bots[1].name)} check it again.`);
  reply(bots[1], `Still wrong. @${shortName(bots[0].name)} fix it.`);
  return { group: made.data };
}
const send = (group, body) => srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body });
const stopped = (group) => waitFor(async () => { const c = (await srv.api(`/group-chats/${group.id}/chat?limit=200`)).data; return c.limit && !c.working.length ? c : null; }, { timeout: 30_000, what: 'the line to stop at the limit' });

test('on the feed of a real server: the stop notifies; go on and the next stop notify again; one an app shows does not', async (t) => {
  const f = await feed(srv);
  t.after(() => f.close());
  await f.wait('hello');
  const a = await pingPong('Rings A');
  await send(a.group, { text: 'Keep correcting.' });
  await stopped(a.group);
  const first = (await f.wait('group_limit', (d) => d.groupId === a.group.id && d.limit)).data;
  assert.deepEqual([first.notify, first.groupName], [true, 'Rings A']);
  assert.ok(f.events.filter((e) => e.type === 'group_run_finished' && e.data.groupId === a.group.id).every((e) => e.data.notify === false), 'no reply rings');
  await srv.api(`/group-chats/${a.group.id}/go-on`, { method: 'POST', body: {} });
  assert.equal((await f.wait('group_limit', (d) => d.groupId === a.group.id && !d.limit)).data.notify, false);
  await waitFor(() => f.events.filter((e) => e.type === 'group_limit' && e.data.groupId === a.group.id && e.data.limit).length === 2, { timeout: 30_000, what: 'the line to stop again' });
  assert.deepEqual(f.events.filter((e) => e.type === 'group_limit' && e.data.groupId === a.group.id).map((e) => [!!e.data.limit, e.data.notify]), [[true, true], [false, false], [true, true]]);

  // An app shows the group: the owner is looking at it.
  const b = await pingPong('Rings B');
  // It says so again and again while it does, as an app does: one report counts for 15 s, and twelve replies may take longer (#2604).
  const shows = () => srv.api('/read', { method: 'POST', body: { chat: `group:${b.group.id}`, app: 'rings-test' } });
  assert.equal((await shows()).status, 200);
  const showing = setInterval(() => shows().catch(() => {}), 1000);
  t.after(() => clearInterval(showing));
  await send(b.group, { text: 'Keep correcting.' });
  await stopped(b.group);
  const shown = (await f.wait('group_limit', (d) => d.groupId === b.group.id && d.limit)).data;
  assert.deepEqual([!!shown.limit, shown.notify], [true, false]);
});
