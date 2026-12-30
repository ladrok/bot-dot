// The To-do list scrolls inside its card on the canvas (#2044, test/todo-tile-scroll-web.test.js). The home is drawn again on
// every update, and a drawn-again list is a new element, which starts at its top: so the home reads the list's scrollTop
// before it rebuilds the page and puts it back once the canvas has placed the tiles, for the same project; and a filter
// (All, You, Bots, Done) is another list, which starts from its top. Run here: company-home.js's own home() and its filter
// handler, cut out of the source and run against a stand-in page whose list is made again on each draw.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'company-home.js'), 'utf8');
const between = (from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `company-home.js has "${from}" … "${to}"`);
  return src.slice(a, b);
};
const dispatchSrc = between('function dispatchHTML(c)', 'function teamHome(root, c)');
const homeSrc = between('const focusKey = (root) =>', 'function openTeam(id)'); // focusKey, refocus and home
const filterSrc = between("$$('[data-cf-filter]', root)", '\n'); // the filter tabs' click, one line of wire()

// A page: its To-do list is a new element each time the home is drawn (root.innerHTML = …), with its scrollTop at 0, as in
// a browser, and found by the project it is drawn for. BoardView.apply, which places the tiles of the canvas, moves the list in the DOM and so sends it to the top too.
function page() {
  const log = [];
  const root = {
    list: null, project: null, scrollTop: 0, filters: [],
    set innerHTML(_) {
      this.list = { dataset: { cfTodoList: this.project }, scrollTop: 0 };
      this.filters = ['all', 'you', 'bots', 'done'].map((f) => ({ dataset: { cfFilter: f } }));
    },
    contains: () => false, querySelectorAll: () => [],
  };
  const ctx = vm.createContext({
    state: { features: ['project-layout'], bots: [] }, document: { activeElement: null }, CSS: { escape: (s) => s }, tr: (s) => s, esc: (s) => s,
    window: { BoardView: { busy: () => false, apply: () => { log.push('apply'); root.list.scrollTop = 0; } } }, globalThis: {},
    $: (sel) => (sel.startsWith('[data-cf-todo-list') && (!sel.includes('="') || sel.includes(`="${root.list?.dataset.cfTodoList}"`)) ? root.list : null),
    $$: (sel) => (sel === '[data-cf-filter]' ? root.filters : []),
    Company: { onBoard: (_, k) => k === 'todo', pickHTML: () => '', gearHTML: () => '', tidyHTML: () => '', chiefHTML: () => '', steps: {}, railOn: () => false, redraw: () => { log.push('redraw'); ctx.home(root, { id: root.project, teams: [] }); } },
    CompanyFloor: { floor: () => ({}) }, info: () => ({}), projectNeeds: () => [], needsHTML: () => '', teamsHTML: () => '', goalsHTML: () => '', floorHTML: () => '',
    todoPanelHTML: () => '', teamHTML: () => '', fieldHTML: () => '', lineHTML: () => '', checkinHTML: () => '',
  });
  vm.runInContext(`let teamOpen = null, filter = 'all', pick, dropped, changing, editing, menu, menuFor, sourceFor; const fresh = () => ({}); ${dispatchSrc}\n${homeSrc}\nfunction wire(root, c) { ${filterSrc} }\nthis.home = home; this.filterNow = () => filter;`, ctx);
  const draw = (id) => { root.project = id; ctx.home(root, { id, name: id, teams: [], day: 0 }); };
  return { root, log, draw, ctx };
}

test('web: the To-do list stays where it was scrolled when the home is drawn again', () => {
  const p = page();
  p.draw('p1');
  p.root.list.scrollTop = 240;
  const before = p.root.list;
  p.draw('p1');
  assert.notEqual(p.root.list, before, 'the list is a new element after a draw');
  assert.equal(p.root.list.scrollTop, 240, 'but it is where the owner was reading');
  p.draw('p1');
  assert.equal(p.root.list.scrollTop, 240, 'and on every draw after');
});

test('web: the list is put back after the canvas has placed the tiles, which sends it to the top', () => {
  const p = page();
  p.draw('p1');
  p.root.list.scrollTop = 90;
  p.log.length = 0;
  p.draw('p1');
  assert.deepEqual(p.log, ['apply']);
  assert.equal(p.root.list.scrollTop, 90, 'BoardView.apply left it at 0: the restore comes after it');
  assert.ok(src.indexOf('window.BoardView?.apply(root, c);') < src.indexOf('if (list) list.scrollTop = listTop;'), 'in the source too');
});

test('web: a list not scrolled, and the list of another project, start at the top', () => {
  const p = page();
  p.draw('p1');
  p.draw('p1');
  assert.equal(p.root.list.scrollTop, 0);
  p.root.list.scrollTop = 300;
  p.draw('p2');
  assert.equal(p.root.list.scrollTop, 0, 'another project is another list');
});

test('web: a change of filter returns the list to its top, before the page is drawn again', () => {
  const p = page();
  p.draw('p1');
  p.root.list.scrollTop = 180;
  const you = p.root.filters.find((b) => b.dataset.cfFilter === 'you');
  const seen = [];
  p.ctx.Company.redraw = () => { seen.push(p.root.list.scrollTop); p.log.push('redraw'); p.draw('p1'); };
  you.onclick();
  assert.equal(p.ctx.filterNow(), 'you', 'the filter is the one clicked');
  assert.deepEqual(seen, [0], 'the list is at 0 when the page is drawn again, so that draw keeps 0');
  assert.equal(p.root.list.scrollTop, 0);
  // Scrolled again, another filter, the same.
  p.root.list.scrollTop = 75;
  p.root.filters.find((b) => b.dataset.cfFilter === 'done').onclick();
  assert.equal(p.root.list.scrollTop, 0);
  assert.equal(p.ctx.filterNow(), 'done');
});
