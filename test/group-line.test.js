// A group message's line (lib/group-line.js, ADR 324): who is at work, who waits, who is next and why, at the module's
// interface: a message and a world made by hand, and the answer. No group, no bot, no queue and no Claude.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Line = require('../lib/group-line');
const { LIMIT, WHY } = Line;

// A world: the runs by id (index entries and records are the same here), the ids that wait in a queue (and for which run
// a waiting turn is marked), the ids a steered turn was read in, and the members: `gone` are no members, `paused` and `out`.
function world({ runs = [], waiting = {}, steered = {}, messages = [], gone = [], paused = [], out = [], forgotten = [] } = {}) {
  const byId = new Map(runs.map((r) => [r.id, { groupId: 'g1', status: 'running', startedAt: '2026-12-07T10:00:00.000Z', ...r }]));
  const w = {
    runs: {
      record: (id) => byId.get(id) || null,
      turns: () => [...byId.values()],
      atWork: () => [...byId.values()].filter((r) => r.status === 'running'),
      waits: (id) => id in waiting,
      steering: (id) => waiting[id] || null,
      steered: (id) => steered[id] || null,
    },
    messages: () => messages,
    members: { bot: (g, id) => (gone.includes(id) ? null : { id }), paused: (b) => paused.includes(b.id), claudeOut: (b) => out.includes(b.id) },
    leftOut: (run) => forgotten.includes(run.id),
  };
  return Line.create(w);
}
const message = (id, extra = {}) => ({ id, text: id, at: '2026-12-07T09:00:00.000Z', to: ['a', 'b', 'c'], line: ['a', 'b', 'c'], turns: [], ...extra });
const BG = '2026-12-07T10:05:00.000Z';

test('a member of a line that nothing holds starts: the first, and in a message to every member at once all of them', () => {
  const m = message('m1');
  const lines = world({ messages: [m] });
  assert.deepEqual(lines.of('g1', m).why(), [{ botId: 'b', why: WHY.IN_ORDER }, { botId: 'c', why: WHY.IN_ORDER }], 'a goes first, the others after its turn');
  assert.deepEqual(lines.of('g1', m).next(), { botId: 'a', at: 0 });
  const all = message('m2', { together: true });
  assert.deepEqual(world({ messages: [all] }).of('g1', all).why(), [], 'nobody waits for another');
});

test('busy: a turn given and waiting in its member\'s queue; steered: marked for the run that is going', () => {
  const m = message('m1', { line: ['c'], turns: [{ botId: 'a', runId: 'r1' }, { botId: 'b', runId: 'r2' }] });
  const lines = world({ messages: [m], waiting: { r1: null, r2: 'run9' } });
  const line = lines.of('g1', m);
  assert.deepEqual(line.why(), [{ botId: 'a', why: WHY.BUSY }, { botId: 'b', why: WHY.STEERED }], 'c, after them, goes ahead');
  assert.deepEqual(line.shown(), { waitsFor: ['a'], steering: ['b'], next: ['c'], canTakeBack: true });
  assert.deepEqual([line.started(), line.begun(), line.pending().map((t) => t.runId)], [false, false, ['r1', 'r2']]);
});

test('earlier: a message after another waits for the members the line before it goes on with, and for nothing else', () => {
  const first = message('m1', { to: ['a'], line: [], turns: [{ botId: 'a', runId: 'r1' }] });
  const later = message('m2');
  const lines = world({ messages: [first, later], runs: [{ id: 'r1', botId: 'a', groupMessageId: 'm1' }] });
  const line = lines.of('g1', later);
  assert.deepEqual(line.ahead(), ['a']);
  assert.deepEqual(line.waits(), WHY.EARLIER);
  assert.deepEqual(line.why(), [{ botId: 'a', why: WHY.EARLIER }, { botId: 'b', why: WHY.EARLIER }, { botId: 'c', why: WHY.EARLIER }], 'the whole line waits');
  assert.deepEqual(line.shown().waitsFor, ['a']);
  // Not for a line that has begun, one at the limit, one that is done, or a turn that went on in the background.
  assert.deepEqual(lines.of('g1', message('m3', { turns: [{ botId: 'a', runId: 'x' }] })).ahead(), []);
  for (const gone of [{ limit: '2026-12-07T10:00:00.000Z' }, { done: true }]) {
    const lines2 = world({ messages: [{ ...first, ...gone }, later], runs: [{ id: 'r1', botId: 'a', groupMessageId: 'm1' }] });
    assert.deepEqual(lines2.of('g1', later).ahead(), [], JSON.stringify(gone));
  }
  const bg = { ...first, turns: [{ botId: 'a', runId: 'r1', background: BG }] };
  assert.deepEqual(world({ messages: [bg, later], runs: [{ id: 'r1', botId: 'a', groupMessageId: 'm1' }] }).of('g1', later).ahead(), []);
  // A member of the line before it to come, one given and nowhere, and one that waits in a queue (which holds up nothing).
  const toCome = { ...first, line: ['b'], turns: [] };
  assert.deepEqual(world({ messages: [toCome, later] }).of('g1', later).ahead(), ['b']);
  const lost = { ...first, turns: [{ botId: 'c', runId: 'lost' }] };
  assert.deepEqual(world({ messages: [lost, later] }).of('g1', later).ahead(), ['c']);
  assert.deepEqual(world({ messages: [lost, later], waiting: { lost: null } }).of('g1', later).ahead(), []);
  // A member that is paused or gone is not one the line goes on with.
  assert.deepEqual(world({ messages: [toCome, later], paused: ['b'] }).of('g1', later).ahead(), []);
  assert.deepEqual(world({ messages: [toCome, later], gone: ['b'] }).of('g1', later).ahead(), []);
});

test("ownTurn: a member's earlier turn at work in the background keeps it on the line, and the members after it go first (#2015)", () => {
  const m = message('m1', { to: ['a'], line: ['a', 'b'], turns: [{ botId: 'a', runId: 'r1', background: BG }] });
  const lines = world({ messages: [m], runs: [{ id: 'r1', botId: 'a', groupMessageId: 'm1' }] });
  const line = lines.of('g1', m);
  assert.deepEqual([line.foreground().length, line.background().map((r) => r.id), line.backgrounded()], [0, ['r1'], ['a']]);
  assert.deepEqual([line.waits(), line.ownTurn('a'), line.ownTurn('b')], [null, true, false]);
  assert.deepEqual(line.next(), { botId: 'b', at: 1 });
  assert.deepEqual(line.why(), [{ botId: 'a', why: WHY.OWN_TURN }]);
  // Every member of the line is at work: nothing starts, and the end of a run goes on with it.
  const only = message('m2', { to: ['a'], line: ['a'], turns: [{ botId: 'a', runId: 'r1', background: BG }] });
  assert.deepEqual(world({ messages: [only], runs: [{ id: 'r1', botId: 'a', groupMessageId: 'm2' }] }).of('g1', only).next(), { why: WHY.OWN_TURN });
});

test("ownTurn: also while a turn of a later message that member took meanwhile is at work in the foreground (ADR 079)", () => {
  const m1 = message('m1', { to: ['a'], line: ['a'], turns: [{ botId: 'a', runId: 'r1', background: BG }] });
  const m2 = message('m2', { to: ['a'], line: [], turns: [{ botId: 'a', runId: 'r2' }] });
  const lines = world({ messages: [m1, m2], runs: [{ id: 'r1', botId: 'a', groupMessageId: 'm1' }, { id: 'r2', botId: 'a', groupMessageId: 'm2' }] });
  assert.equal(lines.of('g1', m1).ownTurn('a'), true);
  // The later message's turn went on in the background too: it holds up nobody.
  const m2b = { ...m2, turns: [{ botId: 'a', runId: 'r2', background: BG }] };
  const lines2 = world({ messages: [m1, m2b], runs: [{ id: 'r1', botId: 'a', groupMessageId: 'm1' }, { id: 'r2', botId: 'a', groupMessageId: 'm2' }] });
  assert.equal(lines2.of('g1', m1).ownTurn('a'), true, 'its own turn is at work all the same');
  const lines3 = world({ messages: [m1, m2b], runs: [{ id: 'r1', botId: 'a', status: 'success', groupMessageId: 'm1' }, { id: 'r2', botId: 'a', groupMessageId: 'm2' }] });
  assert.equal(lines3.of('g1', m1).ownTurn('a'), false, 'its first turn ended, and the other is in the background');
});

test('inOrder: the turn before it at work holds the line, except one that went on in the background and except after "@all"', () => {
  const m = message('m1', { line: ['b', 'c'], turns: [{ botId: 'a', runId: 'r1' }] });
  const run = [{ id: 'r1', botId: 'a', groupMessageId: 'm1' }];
  assert.equal(world({ messages: [m], runs: run }).of('g1', m).waits(), WHY.IN_ORDER);
  assert.deepEqual(world({ messages: [m], runs: run }).of('g1', m).why(), [{ botId: 'b', why: WHY.IN_ORDER }, { botId: 'c', why: WHY.IN_ORDER }]);
  const bg = { ...m, turns: [{ botId: 'a', runId: 'r1', background: BG }] };
  assert.equal(world({ messages: [bg], runs: run }).of('g1', bg).waits(), null);
  const all = { ...m, together: true };
  assert.equal(world({ messages: [all], runs: run }).of('g1', all).waits(), null);
});

test('limit: stopped at the limit it holds the line, and so does a line that has reached it with a turn to come (ADR 019)', () => {
  const at = { limit: '2026-12-07T10:00:00.000Z' };
  const m = message('m1', { ...at, line: ['b'] });
  const lines = world({ messages: [m] });
  assert.deepEqual([lines.of('g1', m).limited(), lines.of('g1', m).why()], [true, [{ botId: 'b', why: WHY.LIMIT }]]);
  // Twelve replies since the owner wrote it: a pass is none, a failed run is one, and "Go on" counts from there.
  const turns = Array.from({ length: LIMIT }, (_, i) => ({ botId: 'a', runId: `q${i}` }));
  const replies = turns.map((t, i) => ({ id: t.runId, botId: 'a', groupMessageId: 'm2', status: i === 0 ? 'error' : 'success', ...(i === 1 ? { passed: true } : {}), endedAt: '2026-12-07T10:01:00.000Z' }));
  const m2 = message('m2', { to: ['a'], line: ['b'], turns });
  assert.deepEqual([world({ messages: [m2], runs: replies }).of('g1', m2).replies(), world({ messages: [m2], runs: replies }).of('g1', m2).reachedLimit()], [LIMIT - 1, false]);
  const all12 = [...replies, { id: 'q12', botId: 'a', groupMessageId: 'm2', status: 'success', endedAt: '2026-12-07T10:02:00.000Z' }];
  const lines12 = world({ messages: [m2], runs: all12 });
  assert.deepEqual([lines12.of('g1', m2).reachedLimit(), lines12.of('g1', m2).why()], [true, [{ botId: 'b', why: WHY.LIMIT }]]);
  const goneOn = { ...m2, wentOn: { at: '2026-12-07T10:03:00.000Z', replies: LIMIT } };
  assert.equal(world({ messages: [goneOn], runs: all12 }).of('g1', goneOn).reachedLimit(), false);
  // Nobody left to have a turn: it does not stop, the line ends as any does.
  assert.deepEqual(world({ messages: [m2], runs: all12, paused: ['b'] }).of('g1', m2).why(), []);
});

test('signedOut: the next member cannot run, and nothing of the line is given meanwhile; a paused one is skipped, not waited for', () => {
  const m = message('m1');
  const lines = world({ messages: [m], out: ['a'] });
  assert.deepEqual(lines.of('g1', m).next(), { why: WHY.SIGNED_OUT, botId: 'a', at: 0 });
  assert.deepEqual(lines.of('g1', m).why(), [{ botId: 'a', why: WHY.SIGNED_OUT }, { botId: 'b', why: WHY.IN_ORDER }, { botId: 'c', why: WHY.IN_ORDER }]);
  const skip = world({ messages: [m], out: ['a'], paused: ['a'] });
  assert.deepEqual(skip.of('g1', m).next(), { botId: 'a', at: 0 }, 'it is taken from the line and skipped');
  assert.deepEqual(skip.of('g1', m).why(), [{ botId: 'c', why: WHY.IN_ORDER }], 'b starts, c is behind it');
  // A turn that was lost, whose member is signed out, waits for it.
  const lost = message('m2', { line: ['b'], turns: [{ botId: 'a', runId: 'x' }] });
  const l = world({ messages: [lost], out: ['a'] }).of('g1', lost);
  assert.deepEqual([l.lost().runId, l.why()], ['x', [{ botId: 'a', why: WHY.SIGNED_OUT }, { botId: 'b', why: WHY.IN_ORDER }]]);
});

test('a line being sorted by the router, and one that is done, have no member that waits for a reason of the line', () => {
  const sorting = message('m1', { routing: true });
  assert.deepEqual(world({ messages: [sorting] }).of('g1', sorting).shown(), { waitsFor: [], steering: [], next: [], canTakeBack: true });
  const done = message('m2', { done: true, line: [], turns: [{ botId: 'a', runId: 'r1' }] });
  const d = world({ messages: [done], waiting: { r1: null } }).of('g1', done);
  assert.deepEqual([d.why(), d.shown()], [[], { waitsFor: [], steering: [], next: [], canTakeBack: false }]);
});

test('held: a waiting turn is held while another turn of its message is at work, and at the limit; skips: its member is gone or paused', () => {
  const m = message('m1', { turns: [{ botId: 'a', runId: 'r1' }, { botId: 'b', runId: 'r2' }] });
  const item = { kind: 'turn', runId: 'r2', groupId: 'g1', groupMessageId: 'm1' };
  const working = [{ id: 'r1', botId: 'a', groupMessageId: 'm1' }];
  assert.equal(world({ messages: [m], runs: working, waiting: { r2: null } }).held(item), WHY.IN_ORDER);
  assert.equal(world({ messages: [m], runs: [], waiting: { r2: null } }).held(item), null, 'nothing of the message is at work');
  assert.equal(world({ messages: [{ ...m, turns: [{ botId: 'a', runId: 'r1', background: BG }, m.turns[1]] }], runs: working }).held(item), null, 'in the background it holds up no turn');
  assert.equal(world({ messages: [{ ...m, together: true }], runs: working }).held(item), null, 'after "@all" they are side by side');
  assert.equal(world({ messages: [{ ...m, limit: BG }], runs: [] }).held(item), WHY.LIMIT);
  // A message that is not found: any turn of the group's message at work holds it; the limit holds nothing.
  assert.equal(world({ messages: [], runs: working }).held(item), WHY.IN_ORDER);
  assert.equal(world({ messages: [], runs: [] }).held(item), null);
  // The limit is reached by the replies, before the line stops.
  const replies = Array.from({ length: LIMIT }, (_, i) => ({ id: `q${i}`, botId: 'a', groupMessageId: 'm1', status: 'success' }));
  assert.equal(world({ messages: [m], runs: replies }).held(item), WHY.LIMIT);
  assert.deepEqual([world({}).skips(item, 'a'), world({ paused: ['a'] }).skips(item, 'a'), world({ gone: ['a'] }).skips(item, 'a')], [false, true, true]);
});

test("the group's runs that are replies, each with the filter its reader puts on them", () => {
  const runs = [
    { id: 'ok', botId: 'a', groupMessageId: 'm1', status: 'success', startedAt: '2026-12-07T10:01:00.000Z', endedAt: '2026-12-07T10:05:00.000Z' },
    { id: 'pass', botId: 'b', groupMessageId: 'm1', status: 'success', passed: true, startedAt: '2026-12-07T10:02:00.000Z', endedAt: '2026-12-07T10:03:00.000Z' },
    { id: 'bad', botId: 'c', groupMessageId: 'm1', status: 'error', startedAt: '2026-12-07T10:03:00.000Z', endedAt: '2026-12-07T10:04:00.000Z' },
    { id: 'work', botId: 'a', groupMessageId: 'm1', status: 'running', startedAt: '2026-12-07T10:06:00.000Z' },
    { id: 'gone', botId: 'b', groupMessageId: 'm1', status: 'success', startedAt: '2026-12-07T10:04:00.000Z', endedAt: '2026-12-07T10:07:00.000Z' },
    { id: 'other', botId: 'c', groupMessageId: 'm2', status: 'success', startedAt: '2026-12-07T10:08:00.000Z', endedAt: '2026-12-07T10:09:00.000Z' },
  ];
  const m = message('m1');
  const lines = world({ runs, messages: [m], forgotten: ['gone'] });
  assert.deepEqual(lines.replies('g1').map((r) => r.id), ['ok', 'bad', 'gone', 'other'], 'ended, and no pass');
  assert.equal(lines.repliesTo('g1', m), 3);
  assert.deepEqual(['ok', 'pass', 'bad', 'work', 'gone'].map((id) => lines.stands(runs.find((r) => r.id === id))), [true, false, true, false, false], 'standing in the chat: not at work, no pass, no forget');
  assert.equal(lines.stands(null), false);
  assert.deepEqual(lines.of('g1', m).repliedTo(), ['a', 'b'], 'ended well, each once, in the order they started: a forget leaves none out of it');
  assert.equal(lines.lastSpeaker('g1', 'm2'), 'a', 'by the end of the run: ok ended last, gone is left out');
  assert.equal(lines.lastSpeaker('g1', 'm1'), 'c', 'not a reply to the message itself');
  assert.equal(lines.lastSpeaker('g1', 'm0'), 'c');
  assert.deepEqual(lines.working('g1').map((r) => r.id), ['work']);
});
