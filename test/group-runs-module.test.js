// lib/group-runs.js is the production adapter of the world of lib/group-line.js (ADR 324, #2058): given what it uses of
// the bots' machinery as arguments, it requires none of lib/bots.js. Here it is made with stand-ins for the runs, the
// queues and the chat, which is the second adapter that keeps the seam a real one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { create, isTurn, groupOf, ASK_MAX } = require('../lib/group-runs');
const waitingLine = require('../lib/waiting-line');

test('it requires none of lib/bots.js, in its file or in what it loads', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'group-runs.js'), 'utf8');
  assert.doesNotMatch(source, /require\(['"]\.\/bots['"]\)/);
  const loaded = spawnSync(process.execPath, ['-e', "require('./lib/group-runs'); console.log(Object.keys(require.cache).some((f) => f.endsWith('/lib/bots.js')))"], { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
  assert.equal(loaded.stdout.trim(), 'false', loaded.stderr);
});

const bot = { id: 'b1', name: 'Bravo', emoji: '🤖' };
function made(over = {}) {
  const queues = new Map();
  const active = new Map();
  const told = [];
  const chat = {
    lines: { held: (item) => item.holds === true, skips: (item, botId) => item.skip === botId },
    turnStarted: (m) => { told.push(['started', m.id]); }, turnRead: (m) => { told.push(['read', m.id]); }, turnEnded: (m) => { told.push(['ended', m.id]); },
    turnDropped: (item, id) => { told.push(['dropped', id]); }, turnSteered: (item) => { told.push(['steered', item.runId]); }, refresh: (item) => { told.push(['refresh', item.runId]); },
  };
  const index = new Map();
  const saved = [];
  const queued = [];
  const g = create({
    chat: () => chat, notes: () => ({ promptBlock: () => '' }), groups: { list: () => [], get: () => null }, bots: { get: (id) => (id === bot.id ? bot : null) },
    queues, active, steeredInto: new Map(), runsIndexed: () => index, readMeta: (id) => index.get(id) || null, writeMeta: () => {}, announceFinished: () => {}, workspaces: '/w', indexRun: () => {},
    enqueue: (botId, item) => { queued.push([botId, item]); return 'queued'; }, pull: () => null, markWaiting: waitingLine.create({ lines: queues, save: () => { saved.push(1); }, idOf: (x) => x.runId, label: 'test' }).mark, drainQueue: () => {}, hasOwnersPlace: (x) => x.kind === 'owner' || isTurn(x), ownerMax: () => 3,
    tooMany: (b) => Object.assign(new Error(`${b.name} has too much waiting`), { status: 429 }), askBot: () => ({}), didNotStart: () => {}, stopTurn: () => {}, newRunId: () => 'r-new', askedElsewhere: () => false,
    openingLine: () => null, workingLine: () => null, heldWords: () => '', mayMessage: () => [], reach: () => [],
    ...over,
  });
  return { g, queues, active, told, saved, queued, index };
}

test('a turn that waits is an item of kind turn, and its group and message are what its run carries', () => {
  assert.deepEqual([isTurn({ kind: 'turn' }), isTurn({ kind: 'owner' })], [true, false]);
  assert.deepEqual(groupOf({ groupId: 'g', groupMessageId: 'm', handedBy: { id: 'a' }, kind: 'turn' }), { groupId: 'g', groupMessageId: 'm', handedBy: { id: 'a' } });
  assert.deepEqual(groupOf({ kind: 'owner' }), {});
  assert.equal(ASK_MAX, 3);
});

test('the world reads the queues, the runs at work and the run index it was given', () => {
  const { g, queues, active, index } = made();
  queues.set('b1', [{ kind: 'turn', runId: 'r1', groupId: 'g', steering: 'rx' }, { kind: 'owner', runId: 'r2' }]);
  active.set('r9', { meta: { id: 'r9', botId: 'b1', groupId: 'g', status: 'running' }, groupSteerable: true });
  index.set('r5', { id: 'r5', groupId: 'g' });
  index.set('r6', { id: 'r6', groupId: 'other' });
  const { runs } = g;
  assert.deepEqual([runs.waits('r1'), runs.waits('r2'), runs.waits('nope')], [true, false, false]);
  assert.deepEqual([runs.steering('r1'), runs.steering('r2')], ['rx', null]);
  assert.deepEqual(runs.atWork('g').map((m) => m.id), ['r9']);
  assert.deepEqual(runs.turns('g').map((r) => r.id), ['r5']);
  assert.equal(runs.full(bot), null);
  queues.get('b1').push({ kind: 'turn', runId: 'r3' });
  assert.match(runs.full(bot).message, /too much waiting/);
  assert.equal(runs.drop('r1'), false);
});

test('only a turn is held or skipped, and a group that cannot be told is logged, never thrown at the bots', () => {
  const { g, told } = made();
  assert.deepEqual([g.held({ kind: 'turn', holds: true }), g.held({ kind: 'owner', holds: true }), g.skips({ kind: 'turn', skip: 'b1' }, 'b1'), g.skips({ kind: 'owner', skip: 'b1' }, 'b1')], [true, false, true, false]);
  g.started({ id: 'r1', groupId: 'g' }); g.started({ id: 'r2' }); g.read({ id: 'r1', groupId: 'g' }); g.ended({ id: 'r1', groupId: 'g' }); g.ended({ id: 'r2' });
  g.dropped({ runId: 'r3', groupId: 'g' }, 'r3'); g.steered({ runId: 'r4', groupId: 'g' }); g.refresh({ runId: 'r5', groupId: 'g' });
  assert.deepEqual(told, [['started', 'r1'], ['read', 'r1'], ['ended', 'r1'], ['dropped', 'r3'], ['steered', 'r4'], ['refresh', 'r5']], 'a run of no group tells none');
  const failing = made({ chat: () => ({ turnEnded() { throw new Error('boom'); } }) });
  const logged = [];
  const was = console.error;
  console.error = (m) => logged.push(m);
  try { failing.g.ended({ id: 'r1', groupId: 'g' }); } finally { console.error = was; }
  assert.deepEqual(logged, ['[groups] g: boom']);
});

test("steering a turn into a run that is going marks it, queues it when it is not given yet, and refuses with 409 when no run takes it", () => {
  const { g, queues, active, saved, queued } = made();
  assert.throws(() => g.runs.steer(bot, { id: 'r1', groupId: 'g', prompt: 'p' }), (e) => e.status === 409 && /is not working now/.test(e.message));
  active.set('r9', { meta: { id: 'r9', botId: 'b1', groupId: 'g', status: 'running' }, groupSteerable: true });
  queues.set('b1', [{ kind: 'turn', runId: 'r1', groupId: 'g' }]);
  g.runs.steer(bot, { id: 'r1', groupId: 'g', prompt: 'p' });
  assert.deepEqual([queues.get('b1')[0].steering, saved.length], ['r9', 1]);
  g.runs.steer(bot, { id: 'r1', groupId: 'g', prompt: 'p' });
  assert.equal(saved.length, 1, 'marked already: nothing is written again');
  g.runs.steer(bot, { id: 'r2', groupId: 'g', groupMessageId: 'm', prompt: 'q', sentAt: 's' });
  assert.deepEqual(queued, [['b1', { key: 'turn:r2', kind: 'turn', runId: 'r2', prompt: 'q', groupId: 'g', groupMessageId: 'm', sentAt: 's', steering: 'r9' }]]);
  active.set('r8', { meta: { id: 'r8', botId: 'b1', groupId: 'other', status: 'running' }, groupSteerable: true });
  active.delete('r9');
  assert.throws(() => g.runs.steer(bot, { id: 'r3', groupId: 'g', prompt: 'p' }), (e) => e.status === 409 && /working in another chat/.test(e.message));
});

test('a member that is outside no group may ask nobody, and a turn is told of the bots outside the group it may ask', () => {
  const { g } = made();
  assert.equal(g.askNote(bot, 'g'), '');
  const asking = made({ mayMessage: () => ['o1', 'b1'], reach: () => ['Gmail'], bots: { get: (id) => ({ o1: { id: 'o1', name: 'Outsider', emoji: '🚪', description: 'Helps' }, b1: bot })[id] || null }, groups: { list: () => [], get: () => ({ members: ['b1'] }) } });
  assert.deepEqual(asking.g.outsiders(bot, 'g').map((b) => b.id), ['o1']);
  assert.match(asking.g.askNote(bot, 'g'), /^Bots of the owner's team outside this group, which you may ask with ask_bot:\n- 🚪 Outsider \(id o1\): Helps\. Reaches: Gmail\.\n\n/);
});

test('a turn is told what its group puts together, and nothing when the group is gone', () => {
  const asked = [];
  const chat = { turnFacts: (groupId, messageId, facts) => { asked.push([groupId, messageId, facts.runId, facts.carriesOn]); return groupId === 'gone' ? null : { group: { name: 'Dev' }, members: [bot] }; }, asksOf: () => null, newestFirst: () => [] };
  const { g } = made({ chat: () => chat, notes: () => ({ promptBlock: (groupId) => `notes of ${groupId}` }) });
  const told = g.told(bot, { groupId: 'g1', groupMessageId: 'm1', runId: 'r1', carriesOn: false });
  assert.deepEqual([told.turn.group.name, told.notes, told.chat, told.said], ['Dev', 'notes of g1', '', []]);
  assert.match(told.note, /Dev/);
  assert.equal(g.told(bot, { groupId: 'gone', groupMessageId: 'm1', runId: 'r2', carriesOn: true }), null, 'a run that carries on in a group that was deleted is told nothing, and goes on');
  assert.deepEqual(asked, [['g1', 'm1', 'r1', false], ['gone', 'm1', 'r2', true]]);
});
