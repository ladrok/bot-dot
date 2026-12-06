// The web's save of a dragged or moved tile (public/board-canvas-view.js, #1884): the layout shown is kept on the project
// the page holds NOW (not the one drawn before the drag, which the feed may have changed since), and a save botdot refuses
// goes back to the project as it was, then to what botdot has, so the refused arrangement does not stay on screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Canvas = require('../public/board-canvas');

const view = fs.readFileSync(path.join(__dirname, '..', 'public', 'board-canvas-view.js'), 'utf8');

// board-canvas-view.js against a stand-in page: `held` is the project the page holds, `answer` what botdot says to the PUT.
function page({ held, answer }) {
  const calls = { api: [], toast: [], loads: 0, redraws: 0, changed: [] };
  const state = { features: ['project-layout'], company: held };
  const Company = {
    put: (c) => { state.company = c; return c; },
    load: async () => { calls.loads++; return state.company; },
    redraw: () => { calls.redraws++; },
    changed: (d) => { calls.changed.push(d); state.company = d.company; },
    at: (p) => `${p}?project=${held.id}`,
  };
  const window = { BoardCanvas: Canvas, addEventListener() {}, getSelection: () => null };
  const ctx = vm.createContext({
    window, state, Company, document: { body: { classList: { add() {}, remove() {} } } }, setTimeout, clearTimeout,
    $: () => null, $$: () => [], CSS: { escape: (s) => s }, Element: class {}, ResizeObserver: class { observe() {} disconnect() {} }, navigator: {},
    api: async (p, o) => { calls.api.push({ path: p, body: JSON.parse(JSON.stringify(o.body)), during: JSON.parse(JSON.stringify(state.company)) }); return typeof answer === 'function' ? answer() : answer; },
    toast: (m, bad) => calls.toast.push([m, !!bad]),
  });
  vm.runInContext(view, ctx);
  return { BoardView: window.BoardView, state, calls };
}

const arranged = { calendar: [0, 0, 600, 300], todo: [700, 0, 400, 400] };
const dropped = { calendar: [0, 0, 600, 300], todo: [700, 100, 400, 400] };

test('web: the layout is kept on the project the page holds now, not the one drawn before the drag', async () => {
  const drawn = { id: 'p1', name: 'Botdot', layout: arranged };
  const now = { id: 'p1', name: 'Botdot', layout: arranged, todos: [{ id: 'd1', text: 'Arrived during the drag' }] }; // the feed brought a to-do
  const p = page({ held: drawn, answer: { id: 'p1', layout: dropped } });
  p.state.company = now;
  await p.BoardView.save(drawn, dropped);
  assert.deepEqual(p.calls.api[0].during.todos, now.todos, 'the to-do that came during the drag is not replaced by the old snapshot');
  assert.deepEqual(p.calls.api[0].during.layout, dropped, 'the drop is drawn at once');
  assert.deepEqual(p.calls.api[0].body, { layout: dropped });
  assert.deepEqual(p.calls.changed.length, 1, 'botdot\'s answer is drawn');
});

test('web: a save botdot refuses puts the project back as it was and reads it again', async () => {
  const before = { id: 'p1', name: 'Botdot', layout: arranged };
  const p = page({ held: before, answer: () => { throw new Error('Too many tiles'); } });
  await p.BoardView.save(before, dropped);
  assert.deepEqual(p.calls.toast, [['Too many tiles', true]]);
  assert.deepEqual(JSON.parse(JSON.stringify(p.state.company.layout)), arranged, 'the refused arrangement is not left in the page\'s state');
  assert.equal(p.calls.loads, 1, 'botdot\'s own board is read again');
  assert.ok(p.calls.redraws >= 1, 'and drawn');
});

test('web: a refused save of a board never arranged goes back to the flow', async () => {
  const before = { id: 'p1', name: 'Botdot' };
  const p = page({ held: before, answer: () => { throw new Error('No'); } });
  await p.BoardView.save(before, dropped);
  assert.equal('layout' in p.state.company, false);
});
