// Who is at work on a group message, who waits, who is next and why (ADR 019, ADR 080, #2057): one scenario for each
// reason a member's turn does not start, against the group's chat (lib/group-chat.js) with a hand-made world in place of
// lib/bots.js: the run index, the runs at work and the queues. Each records what the apps are handed (`waitsFor`, `next`,
// `steering`, `canTakeBack`) and what starts. They were written green against the code before the line's state moved into
// lib/group-line.js, and say the same after.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create, LIMIT } = require('../lib/group-chat');

// A world: the bots, the runs (records), the runs at work, and the queues' waiting turns, as lib/bots.js holds them.
function scene(t, { names = ['a', 'b', 'c'], messages = [], out = [], busy = [], forgotten = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-line-reasons-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bots = names.map((n) => ({ id: `${n}1`, name: `Line ${n.toUpperCase()}`, emoji: '🤖' }));
  const group = { id: 'g1', name: 'Line', members: bots.map((b) => b.id) };
  const file = path.join(dir, 'messages.json');
  fs.writeFileSync(file, JSON.stringify(messages));
  const world = {
    records: new Map(), queue: [], busy: new Set(busy), steeredInto: new Map(), asked: [], out: new Set(out), paused: new Set(),
    seq: 0,
  };
  const at = () => new Date(Date.UTC(2026, 11, 7, 12, 0, world.seq++)).toISOString();
  const record = (id, botId, messageId, extra = {}) => { world.records.set(id, { id, botId, botName: bots.find((b) => b.id === botId).name, groupId: 'g1', groupMessageId: messageId, status: 'running', startedAt: at(), ...extra }); return world.records.get(id); };
  const chat = create({
    groups: { get: (id) => (id === group.id ? group : null), messagesFile: () => file, list: () => [group] },
    bot: (id) => bots.find((b) => b.id === id) || null,
    paused: (b) => world.paused.has(b.id),
    claudeOut: (b) => !!b && world.out.has(b.id),
    leftOut: (run) => forgotten.includes(run.id),
    readAt: () => null, emit: () => {},
    runs: {
      newId: () => `r${world.records.size + world.queue.length + 1 + 100}`,
      record: (id) => world.records.get(id) || null,
      waits: (id) => world.queue.some((x) => x.runId === id),
      steering: (id) => world.queue.find((x) => x.runId === id)?.steering || null,
      steered: (id) => world.steeredInto.get(id) || null,
      atWork: () => [...world.records.values()].filter((r) => r.status === 'running'),
      turns: () => [...world.records.values()],
      drop: (id) => { const n = world.queue.length; world.queue = world.queue.filter((x) => x.runId !== id); return world.queue.length < n; },
      drain: () => {}, openingLine: () => null,
      ask: (bot, turn) => {
        world.asked.push([bot.id, turn.id]);
        if (world.busy.has(bot.id)) { world.queue.push({ runId: turn.id, botId: bot.id, groupId: turn.groupId, groupMessageId: turn.groupMessageId }); return 'queued'; }
        record(turn.id, bot.id, turn.groupMessageId);
        return 'started';
      },
      steer: (bot, turn) => { world.queue.push({ runId: turn.id, botId: bot.id, groupId: turn.groupId, groupMessageId: turn.groupMessageId, steering: [...world.records.values()].find((r) => r.botId === bot.id && r.status === 'running')?.id }); },
      stop: () => ({}), full: () => null, failed: () => {},
    },
  });
  const finish = (id, status = 'success', extra = {}) => { const r = world.records.get(id); Object.assign(r, { status, endedAt: at(), result: 'Done.', ...extra }); chat.turnRead(r); chat.turnEnded(r); };
  const kept = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  // What the apps are handed of a message, in the four fields this ticket reads, and what is kept of its line.
  const shown = (id) => { const v = chat.get('g1', id); return { waitsFor: v.waitsFor, next: v.next, steering: v.steering ?? null, canTakeBack: v.canTakeBack, ...(v.atLimit ? { atLimit: true } : {}) }; };
  return { bots, chat, world, record, finish, kept, shown, ids: (...xs) => xs.map((x) => `${x}1`) };
}
const msg = (id, extra = {}) => ({ id, text: `Message ${id}.`, at: `2026-12-07T11:00:0${id.slice(1)}.000Z`, to: ['a1', 'b1', 'c1'], line: ['a1', 'b1', 'c1'], turns: [], ...extra });

test('busy: a member whose bot is at other work has its turn in the queue, and the members after it go ahead', (t) => {
  const s = scene(t, { busy: ['a1'] });
  const sent = s.chat.send('g1', { text: 'Start.' });
  assert.deepEqual(s.world.asked.map(([b]) => b), ['a1', 'b1'], 'a1 waits in its queue, b1 starts');
  assert.deepEqual(s.shown(sent.id), { waitsFor: ['a1'], next: ['c1'], steering: null, canTakeBack: false });
  // b1 ends: c1 starts. a1 still waits (its bot is busy).
  s.finish(s.world.asked[1][1]);
  assert.deepEqual(s.world.asked.map(([b]) => b), ['a1', 'b1', 'c1']);
  assert.deepEqual(s.shown(sent.id), { waitsFor: ['a1'], next: [], steering: null, canTakeBack: false });
  // It ends once the waiting turn has had its turn and ended.
  s.finish(s.world.asked[2][1]);
  assert.equal(s.kept()[0].done, undefined, 'the line is not over while a turn waits');
});

test("an earlier message's line: a later message waits for the members the line before it goes on with (#489, ADR 079)", (t) => {
  const s = scene(t, { names: ['a', 'b', 'c', 'd'] });
  const first = s.chat.send('g1', { text: '@Line A first.' });
  const second = s.chat.send('g1', { text: 'Then everyone.' });
  assert.deepEqual(s.world.asked.map(([b]) => b), ['a1'], 'only a1 started, for the first message');
  assert.deepEqual(s.shown(first.id), { waitsFor: [], next: [], steering: null, canTakeBack: false });
  assert.deepEqual(s.shown(second.id), { waitsFor: ['a1'], next: ['a1', 'b1', 'c1', 'd1'], steering: null, canTakeBack: true });
  // The first line ends: the second begins, a member after another.
  s.finish(s.world.asked[0][1]);
  assert.deepEqual(s.world.asked.map(([b]) => b), ['a1', 'a1'], 'a1 starts the second message');
  assert.deepEqual(s.shown(second.id), { waitsFor: [], next: ['b1', 'c1', 'd1'], steering: null, canTakeBack: false });
  // A message for members that line has not got to yet waits for it too; one for a member it has no turn left for goes side by side.
  const third = s.chat.send('g1', { text: '@Line C hello.' });
  assert.deepEqual(s.shown(third.id), { waitsFor: ['c1'], next: ['c1'], steering: null, canTakeBack: true });
  s.finish(s.world.asked[1][1]);
  s.finish(s.world.asked[2][1]);
  assert.deepEqual(s.world.asked.map(([b]) => b), ['a1', 'a1', 'b1', 'c1']);
});

test("lines with no member in common go side by side", (t) => {
  const s = scene(t);
  const first = s.chat.send('g1', { text: '@Line A first.' });
  const second = s.chat.send('g1', { text: '@Line B second.' });
  assert.deepEqual(s.world.asked.map(([b]) => b), ['a1', 'b1']);
  assert.deepEqual([s.shown(first.id), s.shown(second.id)].map((v) => v.waitsFor), [[], []]);
});

test("a member's earlier turn of the message still at work in the background: a hand-on to it waits, the members after it go first (#2015, ADR 080)", (t) => {
  const bg = { botId: 'a1', runId: 'r1', background: '2026-12-07T11:05:00.000Z' };
  const s = scene(t, { messages: [msg('m1', { to: ['a1'], line: ['a1', 'b1'], handed: { a1: { id: 'c1', name: 'Line C', emoji: '🤖' } }, turns: [bg] })] });
  s.record('r1', 'a1', 'm1');
  s.chat.resume();
  assert.deepEqual(s.world.asked.map(([b]) => b), ['b1'], "a1's second turn does not start beside its first");
  assert.deepEqual(s.shown('m1'), { waitsFor: [], next: ['a1'], steering: null, canTakeBack: false });
  // b1 is at work in the foreground: a1 does not start before it ends either, and then not before its own first turn has.
  s.finish(s.world.asked[0][1]);
  assert.deepEqual(s.world.asked.map(([b]) => b), ['b1']);
  s.finish('r1');
  assert.deepEqual(s.world.asked.map(([b]) => b), ['b1', 'a1']);
  assert.deepEqual(s.shown('m1'), { waitsFor: [], next: [], steering: null, canTakeBack: false });
  assert.equal(s.kept()[0].turns.at(-1).by.id, 'c1', 'told who handed it on');
});

test("a member's turn of a later message at work in the foreground holds up its background turn's hand-on of the earlier one (ADR 079)", (t) => {
  const s = scene(t, {
    messages: [
      msg('m1', { to: ['a1'], line: ['a1'], turns: [{ botId: 'a1', runId: 'r1', background: '2026-12-07T11:05:00.000Z' }] }),
      msg('m2', { to: ['a1'], line: [], turns: [{ botId: 'a1', runId: 'r2' }] }),
    ],
  });
  s.record('r1', 'a1', 'm1');
  s.record('r2', 'a1', 'm2');
  s.chat.resume();
  assert.deepEqual(s.world.asked, [], 'nothing starts: the line of m1 has a1 only, at work in both');
  assert.deepEqual([s.shown('m1'), s.shown('m2')], [
    { waitsFor: [], next: ['a1'], steering: null, canTakeBack: false },
    { waitsFor: [], next: [], steering: null, canTakeBack: false },
  ]);
});

test('the limit: after twelve replies the line stops, what waited is first on it again, and "Go on" starts it', (t) => {
  const s = scene(t, { messages: [msg('m1', { to: ['a1'], line: ['b1'], turns: Array.from({ length: LIMIT }, (_, i) => ({ botId: i % 2 ? 'a1' : 'b1', runId: `q${i + 1}`, read: true })) })] });
  for (let i = 1; i <= LIMIT; i++) s.record(`q${i}`, i % 2 ? 'a1' : 'b1', 'm1', { status: 'success', endedAt: `2026-12-07T11:10:${String(i).padStart(2, '0')}.000Z` });
  s.chat.turnEnded(s.world.records.get(`q${LIMIT}`));
  assert.deepEqual(s.world.asked, [], 'no turn starts');
  assert.deepEqual(s.shown('m1'), { waitsFor: [], next: ['b1'], steering: null, canTakeBack: false, atLimit: true });
  assert.deepEqual([s.chat.limitOf('g1').waits, s.kept()[0].limit !== undefined], [['b1'], true]);
  // A resume or another line going on does not start it.
  s.chat.resume();
  assert.deepEqual(s.world.asked, []);
  // "Go on" counts from there again, and the member's turn starts.
  const on = s.chat.send('g1', { text: 'Go on' });
  assert.equal(on.wentOn, true);
  assert.deepEqual(s.world.asked.map(([b]) => b), ['b1']);
  assert.deepEqual(s.shown('m1'), { waitsFor: [], next: [], steering: null, canTakeBack: false });
});

test('a turn that waits in a queue when the line reaches the limit leaves it and is first on the line again', (t) => {
  const done = Array.from({ length: LIMIT }, (_, i) => ({ botId: 'a1', runId: `q${i + 1}`, read: true }));
  const s = scene(t, { messages: [msg('m1', { to: ['a1'], line: [], turns: [...done.slice(0, LIMIT - 1), { botId: 'b1', runId: 'w1' }, done[LIMIT - 1]] })], busy: ['b1'] });
  s.world.queue.push({ runId: 'w1', botId: 'b1', groupId: 'g1', groupMessageId: 'm1' });
  for (let i = 1; i < LIMIT; i++) s.record(`q${i}`, 'a1', 'm1', { status: 'success', endedAt: `2026-12-07T11:10:${String(i).padStart(2, '0')}.000Z` });
  assert.deepEqual(s.shown('m1'), { waitsFor: ['b1'], next: [], steering: null, canTakeBack: false });
  s.record(`q${LIMIT}`, 'a1', 'm1', { status: 'success', endedAt: '2026-12-07T11:10:59.000Z' });
  s.chat.turnEnded(s.world.records.get(`q${LIMIT}`));
  assert.deepEqual(s.world.queue, [], 'it left its queue');
  assert.deepEqual(s.shown('m1'), { waitsFor: [], next: ['b1'], steering: null, canTakeBack: false, atLimit: true });
  assert.deepEqual(s.kept()[0].turns.filter((x) => x.dropped).map((x) => x.runId), ['w1']);
});

test('Claude signed out: no turn is given while the next member cannot run, and the line goes on when it is signed in (ADR 019)', (t) => {
  const s = scene(t, { out: ['a1'] });
  const sent = s.chat.send('g1', { text: 'Hello.' });
  assert.deepEqual(s.world.asked, []);
  assert.deepEqual(s.shown(sent.id), { waitsFor: [], next: ['a1', 'b1', 'c1'], steering: null, canTakeBack: true });
  s.world.out.clear();
  s.chat.resume();
  assert.deepEqual(s.world.asked.map(([b]) => b), ['a1']);
  assert.deepEqual(s.shown(sent.id), { waitsFor: [], next: ['b1', 'c1'], steering: null, canTakeBack: false });
});

test("a member that is paused is skipped, and a turn that was lost and whose member is signed out stays lost until it is signed in", (t) => {
  const s = scene(t, { messages: [msg('m1', { to: ['a1', 'b1'], line: ['b1'], turns: [{ botId: 'a1', runId: 'lost1' }] })], out: ['a1'] });
  // After a restart: its turn was given and is nowhere (no record, no queue item).
  assert.deepEqual(s.shown('m1'), { waitsFor: [], next: ['b1'], steering: null, canTakeBack: true });
  s.chat.resume();
  assert.deepEqual(s.world.asked, [], 'a1 is signed out: its turn is not given again yet');
  s.world.out.clear();
  s.chat.resume();
  assert.deepEqual(s.world.asked, [['a1', 'lost1']], 'given again, under the same id');
  assert.deepEqual(s.shown('m1'), { waitsFor: [], next: ['b1'], steering: null, canTakeBack: false });
  s.finish('lost1');
  assert.deepEqual(s.world.asked.map(([b]) => b), ['a1', 'b1']);
});

test('a lost turn of a member that is paused or gone is given up, and the line goes on', (t) => {
  const s = scene(t, { messages: [msg('m1', { to: ['a1', 'b1'], line: ['b1'], turns: [{ botId: 'a1', runId: 'lost1' }] })] });
  s.world.paused.add('a1');
  s.chat.resume();
  assert.deepEqual(s.world.asked.map(([b]) => b), ['b1']);
  assert.equal(s.kept()[0].turns[0].dropped, true);
});

test('steered: a waiting turn marked for the run that is going is shown as steering and not as waiting; the members after it go on (ADR 253)', (t) => {
  const s = scene(t);
  const first = s.chat.send('g1', { text: '@Line A first.' });
  const second = s.chat.send('g1', { text: '@Line A and @Line B then.' });
  assert.deepEqual(s.shown(second.id), { waitsFor: ['a1'], next: ['a1', 'b1'], steering: null, canTakeBack: true });
  const steered = s.chat.steer('g1', second.id);
  assert.deepEqual([steered.steering, steered.waitsFor], [['a1'], []]);
  assert.deepEqual(s.shown(second.id), { waitsFor: [], next: [], steering: ['a1'], canTakeBack: false });
  assert.deepEqual(s.world.asked.map(([b]) => b), ['a1', 'b1'], 'b1 starts; a1 is steered into the run that is going');
  // The run read it: its turn is read, not a turn to give; the message has started.
  s.world.steeredInto.set(s.kept()[1].turns[0].runId, s.world.asked[0][1]);
  s.world.queue = s.world.queue.filter((x) => !x.steering);
  s.chat.turnSteered({ groupId: 'g1', groupMessageId: second.id });
  assert.deepEqual(s.shown(second.id), { waitsFor: [], next: [], steering: null, canTakeBack: false });
  void first;
});

test('"@all": every member has its turn at once, and a busy one waits in its queue beside the others', (t) => {
  const s = scene(t, { busy: ['b1'] });
  const sent = s.chat.send('g1', { text: '@all what is your part?' });
  assert.deepEqual(s.world.asked.map(([b]) => b), ['a1', 'b1', 'c1']);
  assert.deepEqual(s.shown(sent.id), { waitsFor: ['b1'], next: [], steering: null, canTakeBack: false });
});

test('a message of one member while another turn of it is at work does not start a second turn beside it (ADR 019)', (t) => {
  const s = scene(t, { messages: [msg('m1', { to: ['a1', 'b1'], line: ['b1'], turns: [{ botId: 'a1', runId: 'r1' }] })] });
  s.record('r1', 'a1', 'm1');
  s.chat.resume();
  assert.deepEqual(s.world.asked, [], 'b1 waits for a1');
  assert.deepEqual(s.shown('m1'), { waitsFor: [], next: ['b1'], steering: null, canTakeBack: false });
  s.finish('r1');
  assert.deepEqual(s.world.asked.map(([b]) => b), ['b1']);
});

test("what the group's chat says is at work and what replied before a turn", (t) => {
  const s = scene(t, { messages: [msg('m1', { to: ['a1', 'b1'], line: ['c1'], turns: [{ botId: 'a1', runId: 'r1', read: true }, { botId: 'b1', runId: 'r2', background: '2026-12-07T11:05:00.000Z' }] })] });
  s.record('r1', 'a1', 'm1', { status: 'success', endedAt: '2026-12-07T11:06:00.000Z' });
  s.record('r2', 'b1', 'm1');
  s.record('r3', 'c1', 'm0', { status: 'success', endedAt: '2026-12-07T11:00:30.000Z' });
  const facts = s.chat.turnFacts('g1', 'm1', { runId: 'r5' });
  assert.deepEqual([facts.before, facts.working], [['a1'], ['b1']], 'a1 replied; b1 works in the background');
  assert.deepEqual(s.chat.working('g1').map((w) => [w.botId, w.messageId]), [['b1', 'm1']]);
});

// Which of a group's runs count as replies, and the filter each reader puts on them: today each reader has its own (#2057).
test("a group's runs and the readers that count them as replies, each with its own filter", (t) => {
  const s = scene(t, { forgotten: ['gone'], messages: [msg('m1', { to: ['a1'], line: [], done: true, turns: ['ok', 'pass', 'bad', 'work', 'gone', 'stop'].map((n, i) => ({ botId: ['a1', 'b1', 'c1', 'a1', 'b1', 'c1'][i], runId: n })) }), msg('m2', { to: ['a1'], line: [], done: true })] });
  const at = (n) => `2026-12-07T11:00:${String(n).padStart(2, '0')}.000Z`;
  s.record('ok', 'a1', 'm1', { status: 'success', startedAt: at(1), endedAt: at(5), result: 'Fine.' });
  s.record('pass', 'b1', 'm1', { status: 'success', passed: true, startedAt: at(2), endedAt: at(3), result: 'PASS' });
  s.record('bad', 'c1', 'm1', { status: 'error', startedAt: at(3), endedAt: at(4), result: '' });
  s.record('work', 'a1', 'm1', { startedAt: at(6) });
  s.record('gone', 'b1', 'm1', { status: 'success', startedAt: at(4), endedAt: at(7), result: 'Forgotten.' });
  s.record('stop', 'c1', 'm1', { status: 'stopped', startedAt: at(5), endedAt: at(8), result: 'Half.' });
  s.record('other', 'c1', 'm2', { status: 'success', startedAt: at(9), endedAt: at(10), result: 'Another message.' });
  const chat = s.chat;
  // The chat page: every run that ended and is no pass (a failed, a stopped and a left-out one too).
  assert.deepEqual(chat.chat('g1').items.filter((x) => x.type === 'reply').map((x) => x.id), ['bad', 'ok', 'gone', 'stop', 'other'], 'by the end of the run');
  // What a turn reads: not a pass, not a run at work, nothing a forget left out.
  assert.deepEqual([...chat.newestFirst('g1')].filter((x) => x.run).map((x) => x.run.id), ['other', 'stop', 'bad', 'ok'], 'by the start of the run, newest first');
  assert.deepEqual([...chat.newestFirst('g1')].filter((x) => x.message).map((x) => x.message.id), ['m2'], "and the message one of whose turns a forget left out is not in it");
  // One reply that stands in the chat (read_teammate_reply): the same filter.
  assert.deepEqual(['ok', 'pass', 'bad', 'work', 'gone', 'stop', 'other', 'nobody'].map((id) => chat.replyOf('g1', id)?.id ?? null), ['ok', null, 'bad', null, null, 'stop', 'other', null]);
  // The list's preview: the newest reply by start, whatever its status.
  assert.deepEqual([chat.last('g1').runId, chat.last('g1').status], ['other', 'success']);
  // Who replied before a turn of m1: a reply that ended well, each once, in the order they started; m2's reply is not one.
  assert.deepEqual(chat.turnFacts('g1', 'm1', { runId: 'next' }).before, ['a1', 'b1'], 'a forget does not leave one out of this, a failed and a stopped run are none');
  assert.deepEqual(chat.turnFacts('g1', 'm2', { runId: 'next' }).before, ['c1']);
  // The group at work.
  assert.deepEqual(chat.working('g1').map((w) => [w.botId, w.runId, w.messageId]), [['a1', 'work', 'm1']]);
});
