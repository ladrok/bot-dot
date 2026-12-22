// The order the web lists a board's tiles in (public/board-canvas-view.js tiles(), #1884) is the order of the phones'
// BoardCanvas.tiles (android/shared, its twin: BoardTilesOrderTest.kt), because complete() gives a tile with no place in
// the saved layout its free spot in the order of the ids it is given: the same never-arranged board must fill in the
// same way on every app. The DOM's order of the home must not matter.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Canvas = require('../public/board-canvas');

const view = fs.readFileSync(path.join(__dirname, '..', 'public', 'board-canvas-view.js'), 'utf8');

// The order of BoardTilesOrderTest.kt (the same literal there): Needs you, Current work, Blockers, the days line or an
// ongoing project's review, the goals, the cards and New card, the suggested team, New team, Calendar, To-do, Files, Latest replies.
// The web draws no New team tile (its New team is a chip), and keeps its team rooms and the Chief after the goals.
const ORDER = ['needs', 'work', 'blockers', 'days', 'goal:o1', 'goal:o2', 'room:t1', 'chief', 'card:k1', 'card:k2', 'new-card', 'suggest', 'calendar', 'todo', 'files', 'replies'];

// A home of the drawn page: its tile elements, each as the selector of company-home.js, board-canvas-view.js and
// project-overview.js find it by, in any order.
const el = (sel, dataset = {}) => ({ sel, dataset });
const home = (els) => ({ els });
function web(els) {
  const ctx = vm.createContext({
    window: { BoardCanvas: Canvas, addEventListener() {} }, state: { features: ['project-layout'] }, document: { body: { classList: { add() {}, remove() {} } } },
    $: () => null, $$: (sel, root) => root.els.filter((e) => sel.includes(e.sel)), CSS: { escape: (s) => s }, Element: class {}, ResizeObserver: class { observe() {} disconnect() {} }, navigator: {},
  });
  vm.runInContext(view, ctx);
  return [...ctx.window.BoardView.tiles(home(els)).keys()];
}
const flow = (goals, cards) => [
  el('[data-cf-ov]', { cfOv: 'replies' }), el('.cf-files'), el('.cf-panel'), el('.cf-cal'), el('.cf-suggest'), el('.pc-picks'), ...cards.map((k) => el('[data-pc-card]', { pcCard: k })),
  el('.cf-chief'), el('.cf-room[data-cf-team]', { cfTeam: 't1' }), ...goals.map((o) => el('[data-cf-goal].cf-goal', { cfGoal: o })),
  el('.cf-home > .cf-line'), el('[data-cf-ov]', { cfOv: 'blockers' }), el('[data-cf-ov]', { cfOv: 'work' }), el('[data-cf-ov]', { cfOv: 'needs' }),
];

test('web: the tiles are listed in the phones\' order, whatever order the page has them in', () => {
  assert.deepEqual(web(flow(['o1', 'o2'], ['k1', 'k2'])), ORDER);
});

test('web: the goals and the cards keep the order the page draws them in, and New card follows the cards', () => {
  const ids = web(flow(['o2', 'o1'], ['k2', 'k1']));
  assert.deepEqual(ids.filter((id) => id.startsWith('goal:')), ['goal:o2', 'goal:o1'], 'goals as the home draws them');
  assert.deepEqual(ids.filter((id) => id.startsWith('card:')), ['card:k2', 'card:k1'], 'cards as the home draws them');
  assert.equal(ids[ids.indexOf('card:k1') + 1], 'new-card');
});

test('web: a board never arranged fills its free spots in the same order as on the phones', () => {
  const ids = web(flow(['o1', 'o2'], ['k1', 'k2'])).filter((id) => id !== 'chief' && !id.startsWith('room:')); // what a phone draws too
  const laid = Canvas.complete(null, ids);
  assert.deepEqual(Canvas.order(laid).slice(0, 4), ['needs', 'work', 'blockers', 'days'], 'the first free spots are filled in that order');
  assert.equal(Canvas.order(laid).at(-1), 'replies', 'Latest replies, full width, is last');
});
