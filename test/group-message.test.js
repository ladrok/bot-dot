// A group's message record (lib/group-message.js, #2056): what its fields mean together, read and written over the plain
// object a group's file keeps (the file itself is held byte for byte by test/group-message-file.test.js). Plain objects
// as an older botdot wrote them: a field that is not there is no stage, no author, no audience.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const G = require('../lib/group-message');

const msg = (extra = {}) => ({ id: 'm', text: 'Hello', at: '2026-12-07T09:00:00.000Z', to: ['a', 'b'], line: ['a', 'b'], turns: [], ...extra });
const by = { id: 'a', name: 'Ann', emoji: '🙂', color: '#111', run: 'r1' };

test('a message is at one stage or another, and a line that ended keeps what it ended with', () => {
  const going = msg();
  assert.deepEqual([G.isGoing(going), G.isDone(going), G.isSorting(going), G.atLimit(going), G.heldAtLimit(going), G.isStopped(going)], [true, false, false, false, false, false]);
  assert.deepEqual([G.isSorting(msg({ routing: true })), G.isGoing(msg({ routing: true }))], [true, true]);
  const limited = msg({ limit: '2026-12-07T09:05:00.000Z' });
  assert.deepEqual([G.atLimit(limited), G.heldAtLimit(limited), G.isGoing(limited), G.limitAt(limited)], [true, true, false, '2026-12-07T09:05:00.000Z']);
  const over = msg({ limit: '2026-12-07T09:05:00.000Z', done: true });
  assert.deepEqual([G.atLimit(over), G.heldAtLimit(over), G.isDone(over)], [true, false, true]);
  assert.deepEqual([G.isStopped(msg({ stopped: 'x', done: true })), G.isGoing(msg({ stopped: 'x' }))], [true, true]); // not over until its runs end
});

test('who wrote a message: the owner, a member or the Project Manager', () => {
  const [owner, post, chief] = [msg(), msg({ from: 'b' }), msg({ pm: 'chief:1', as: 'a' })];
  assert.deepEqual([owner, post, chief].map((m) => [G.isOwners(m), G.isPost(m), G.fromChief(m)]), [[true, false, false], [false, true, false], [false, false, true]]);
  assert.deepEqual([G.isPostOf(post, 'b'), G.isPostOf(post, 'a'), G.isPostOf(owner, 'b')], [true, false, false]);
  assert.deepEqual([G.chiefChat(chief), G.chiefChat(owner), G.speaksAs(chief), G.speaksAs(msg({ pm: 'chief:1' })), G.speaksAs(msg({ as: 'a' }))], ['chief:1', null, 'a', null, null]);
});

test('"@all" is read at the start of a Project Manager\'s message and anywhere in the owner\'s', () => {
  assert.equal(G.togetherText('@all hello'), 'hello');
  assert.equal(G.togetherText('hello @all'), 'hello @all');
  assert.equal(G.togetherText('@all'), '');
  assert.equal(G.togetherText('hello'), null);
  assert.equal(G.togetherText('hello @all', { pm: true }), null);
  assert.equal(G.togetherText('@all hello', { pm: true }), 'hello');
  assert.equal(G.said(msg({ together: true, text: '@all hello' })), 'hello');
  assert.equal(G.said(msg({ together: true, text: 'Hi @all', pm: 'c' })), 'Hi @all');
  assert.equal(G.said(msg({ text: '@all hello' })), '@all hello');
  assert.equal(G.afterWeb(msg({ web: true })), true);
});

test('who a message was for, as a turn is told it', () => {
  assert.deepEqual(G.briefOf(msg()), { mentioned: false, mentionedAlone: false, routed: false, lastSpoke: null, toLead: false, together: false, posted: false, question: null, pm: false });
  assert.deepEqual(G.briefOf(undefined), G.briefOf(msg()));
  assert.deepEqual(G.briefOf(msg({ mentioned: true, to: ['b'] })), { ...G.briefOf(msg()), mentioned: true, mentionedAlone: true });
  assert.equal(G.briefOf(msg({ mentioned: true })).mentionedAlone, false);
  assert.equal(G.briefOf(msg({ routed: { picked: ['a'], ms: 3 } })).routed, true);
  assert.deepEqual([G.briefOf(msg({ routed: { fell: 'unsure', last: 'b' } })).routed, G.briefOf(msg({ routed: { fell: 'unsure', last: 'b' } })).lastSpoke], [true, 'b']);
  assert.equal(G.briefOf(msg({ routed: { fell: 'everyone' } })).routed, false);
  assert.deepEqual([G.briefOf(msg({ lead: 'a' })).toLead, G.briefOf(msg({ together: true })).together, G.briefOf(msg({ from: 'a' })).posted, G.briefOf(msg({ pm: 'c' })).pm], [true, true, true, true]);
  assert.deepEqual(G.briefOf(msg({ question: { runId: 'r', botId: 'a', botName: 'Ann', text: 'Q?' } })).question, { runId: 'r', botId: 'a' });
  assert.equal(G.readAsEveryone(msg({ routed: { fell: 'everyone' } })), true);
  assert.equal(G.readAsEveryone(msg({ routed: { fell: 'late' } })), false);
});

test('what may happen to a line: a hand-on, the lead\'s last word, the team\'s answer', () => {
  assert.deepEqual([msg(), msg({ stopped: 'x' }), msg({ together: true })].map(G.canHandOn), [true, false, false]);
  assert.deepEqual([msg(), msg({ together: true }), msg({ from: 'a' }), msg({ stopped: 'x' }), msg({ limit: 'x' })].map(G.leadMayClose), [true, false, false, false, false]);
  assert.deepEqual([msg(), msg({ together: true }), msg({ from: 'a' }), msg({ stopped: 'x' }), msg({ limit: 'x' })].map(G.leadMayAnswer), [true, false, false, true, true]);
});

test('what the apps are handed beside the line, in its order, and nothing of what is absent', () => {
  assert.deepEqual(G.shownFlags(msg()), {});
  const all = msg({ limit: 'x', stopped: 'y', ownNoTurn: { paused: [{ id: 'c', name: 'Cy' }] }, together: true, answer: 'r4', question: { runId: 'r' }, pm: 'c', as: 'a' });
  assert.deepEqual(Object.keys(G.shownFlags(all, ['b'])), ['atLimit', 'stopped', 'silent', 'noTurn', 'together', 'answer', 'question', 'by', 'as']);
  assert.deepEqual(G.shownFlags(msg({ limit: 'x', done: true })), {}, 'a line at the limit that ended is not at it');
  assert.deepEqual(G.shownFlags(msg({ from: 'a', ownNoTurn: { paused: [] } })), {}, 'no owner\'s message, no owner\'s no-turn');
  assert.deepEqual(G.shownFlags(msg({ pm: 'c' })), { by: 'chief' });
  assert.deepEqual(G.keptSilent(msg({ done: true, silent: ['a'] })), ['a']);
  for (const x of [{ stopped: 'x' }, { from: 'a' }, { limit: 'x' }, { done: false }]) assert.equal(G.keptSilent(msg({ done: true, silent: ['a'], ...x })), null, JSON.stringify(x));
  assert.deepEqual(G.noTurnOfReplies(msg({ noTurn: { r1: { paused: [] }, r2: { outside: [] } } })).map(([id]) => id), ['r1', 'r2']);
  assert.deepEqual(G.noTurnOfReplies(msg()), []);
  assert.deepEqual(G.repliesSinceOwner(msg(), 5), 5);
  assert.deepEqual(G.repliesSinceOwner(msg({ wentOn: { at: 'x', replies: 12 } }), 14), 2);
});

test('what the Chief is told of the Project Manager\'s message, once', () => {
  const m = msg({ pm: 'chief:1', stopped: 'x', limit: 'y', answer: 'r9' });
  assert.equal(G.owesChief(m), true);
  assert.deepEqual(G.forChief(m), { message: { id: 'm', text: 'Hello', at: '2026-12-07T09:00:00.000Z', chatId: 'chief:1', stopped: true, atLimit: true }, answer: 'r9' });
  G.toldChief(m, '2026-12-07T10:00:00.000Z');
  assert.deepEqual([G.owesChief(m), m.pmTold], [false, '2026-12-07T10:00:00.000Z']);
  assert.equal(G.owesChief(msg()), false);
  assert.equal(G.forChief(msg({ pm: 'c' })).answer, null);
});

test('a message of the owner and a post are made as the file keeps them', () => {
  assert.deepEqual(G.ownersMessage({ id: 'm', text: 't', at: 'x', to: ['a'], line: ['a'] }), { id: 'm', text: 't', at: 'x', to: ['a'], line: ['a'], turns: [] });
  assert.deepEqual(Object.keys(G.ownersMessage({ id: 'm', text: 't', at: 'x', key: 'k', attachments: [{ name: 'f' }], to: ['a'], mentioned: true, together: true, lead: 'a', routing: true, question: { runId: 'r' }, pm: 'c', as: 'a', web: true, ownNoTurn: { paused: [] }, line: ['a'] })),
    ['id', 'text', 'at', 'key', 'attachments', 'to', 'mentioned', 'together', 'lead', 'routing', 'question', 'pm', 'as', 'web', 'ownNoTurn', 'line', 'turns']);
  assert.deepEqual(Object.keys(G.ownersMessage({ id: 'm', text: 't', at: 'x', to: [], as: 'a', web: true, ownNoTurn: {}, line: [] })), ['id', 'text', 'at', 'to', 'line', 'turns'], 'as and web are the Project Manager\'s');
  assert.deepEqual(G.membersPost({ id: 'm', text: 't', at: 'x', from: 'b', named: ['c'], by: { id: 'b' } }), { id: 'm', text: 't', at: 'x', from: 'b', to: [], line: ['c'], handed: { c: { id: 'b' } }, turns: [] });
  assert.deepEqual(G.membersPost({ id: 'm', text: 't', at: 'x', from: 'b', named: [], by: { id: 'b' } }), { id: 'm', text: 't', at: 'x', from: 'b', to: [], line: [], done: true, turns: [] });
});

test('the line ends: those that had nothing to add are kept only when nothing was said, and not by a stop or the limit', () => {
  const ends = (extra, silent = ['a'], replied = false) => { const m = msg({ ...extra }); G.end(m, silent, replied); return m; };
  assert.deepEqual([ends({}).done, ends({}).silent], [true, ['a']]);
  for (const [extra, silent, replied] of [[{}, [], false], [{}, ['a'], true], [{ stopped: 'x' }, ['a'], false], [{ from: 'b' }, ['a'], false], [{ limit: 'x' }, ['a'], false]]) {
    const m = ends({ ...extra, silent: ['old'] }, silent, replied);
    assert.deepEqual([m.done, 'silent' in m], [true, false], JSON.stringify([extra, silent, replied]));
  }
});

test('a hand-on gives the member its turn at the end of the line, and opens a line that had ended', () => {
  const m = msg({ line: ['b'], handed: { b: by }, done: true, silent: ['a'] });
  G.handTo(m, 'c', by);
  assert.deepEqual([m.line, Object.keys(m.handed)], [['b', 'c'], ['b', 'c']]);
  G.reopen(m);
  assert.deepEqual(['done' in m, 'silent' in m], [false, false]);
  const noTurn = msg();
  G.keepNoTurn(noTurn, 'r1', { paused: [{ id: 'c', name: 'Cy' }] });
  G.keepNoTurn(noTurn, 'r2', { outside: [] });
  assert.deepEqual(Object.keys(noTurn.noTurn), ['r1', 'r2']);
});

test('at the limit the turns that waited are first in the line again, in the order they were given', () => {
  const m = msg({ line: ['c'] });
  G.putBack(m, [{ botId: 'a', by }, { botId: 'b' }, { botId: 'c' }]);
  assert.deepEqual([m.line, Object.keys(m.handed)], [['a', 'b', 'c'], ['a']]);
  G.stopAtLimit(m, 'T');
  assert.deepEqual([m.limit, G.heldAtLimit(m)], ['T', true]);
  G.goOn(m, 'U', 12);
  assert.deepEqual([m.limit, m.wentOn], [undefined, { at: 'U', replies: 12 }]);
  assert.equal(G.repliesSinceOwner(m, 13), 1);
  const gone = msg({ limit: 'T' });
  G.liftLimit(gone);
  assert.equal('limit' in gone, false);
});

test('a line "Stop all" ended has no member waiting, no limit and nobody handed the work on to', () => {
  const m = msg({ line: ['b', 'c'], handed: { b: by }, limit: 'T' });
  G.endByOwner(m, 'S');
  assert.deepEqual([m.line, 'handed' in m, 'limit' in m, m.stopped], [[], false, false, 'S']);
  assert.deepEqual([G.isStopped(m), G.canHandOn(m), G.leadMayClose(m)], [true, false, false]);
});

test('the next turn of the line is taken with who handed the work on to it, and the lead\'s last word is taken once', () => {
  const m = msg({ line: ['a', 'b', 'c'], handed: { b: by, c: by } });
  assert.deepEqual(G.takeFromLine(m, 1), { botId: 'b', by });
  assert.deepEqual([m.line, Object.keys(m.handed)], [['a', 'c'], ['c']]);
  assert.deepEqual(G.takeFromLine(m, 1), { botId: 'c', by });
  assert.equal('handed' in m, false);
  assert.deepEqual(G.takeFromLine(m, 0), { botId: 'a', by: undefined });
  G.closeWith(m, 'a');
  assert.deepEqual([m.line, m.closeBy], [['a'], 'a']);
  assert.deepEqual([G.takeClosing(m, 'b'), m.closeBy, G.takeClosing(m, 'a'), 'closeBy' in m], [false, 'a', true, false]);
  G.keepAnswer(m, 'r4');
  assert.equal(m.answer, 'r4');
});

test('the router answers: the members it picked after the asker, or nobody, and then the lead or the member that spoke last', () => {
  const picked = msg({ routing: true, to: ['a', 'b', 'c'], line: ['a', 'b', 'c'] });
  G.routedTo(picked, ['c', 'b'], 'a', { ms: 12, by: { by: 'haiku' } });
  assert.deepEqual([picked.routing, picked.line, picked.to, picked.routed], [undefined, ['a', 'c', 'b'], ['a', 'b', 'c'], { picked: ['c', 'b'], ms: 12, by: 'haiku' }]);
  const alone = msg({ routing: true, to: ['a', 'b', 'c'], line: ['a', 'b', 'c'] });
  G.routedTo(alone, ['c'], null, { ms: null });
  assert.deepEqual([alone.line, alone.to, alone.routed], [['c'], ['c'], { picked: ['c'], ms: null }]);
  const fell = msg({ routing: true, to: ['a', 'b', 'c'] });
  G.routedNobody(fell, 'unsure', { ms: 4 });
  assert.deepEqual([G.isSorting(fell), fell.routed], [false, { fell: 'unsure', ms: 4 }]);
  G.toLastSpeaker(fell, 'b', 'c');
  assert.deepEqual([fell.line, fell.to, fell.routed.last], [['c', 'b'], ['b', 'c'], 'b']);
  const lead = msg({ to: ['a', 'b', 'c'] });
  G.toLead(lead, 'a', 'a');
  assert.deepEqual([lead.line, lead.to, lead.lead], [['a'], ['a'], 'a']);
  const lost = msg({ routing: true });
  G.routedNobody(lost, 'restart', { ms: null });
  assert.deepEqual(lost.routed, { fell: 'restart', ms: null });
});
