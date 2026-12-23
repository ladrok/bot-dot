// What the owner is in the middle of stays when the page is drawn again, and one page shows at a time (#2593):
// the faults the browser checks found once they followed the current screens.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { read } = require('./web-page');

// A function of a file, from its first line to its closing brace at the same indent.
const fn = (file, start, indent = '  ') => {
  const js = read(file);
  const from = js.indexOf(start);
  assert.ok(from >= 0, `${file} has ${start}`);
  return js.slice(from, js.indexOf(`\n${indent}}`, from) + indent.length + 2);
};

test('web: the month drawn again keeps the half-typed event, its focus and its selection', () => {
  const document = {};
  let fields = [];
  const field = (name, value, selection) => ({ name, value, defaultValue: value, selectionStart: selection ? 0 : null, selectionEnd: selection ? 0 : null,
    focus() { document.activeElement = this; }, setSelectionRange(a, b) { assert.ok(selection, 'a day has no selection'); this.selectionStart = a; this.selectionEnd = b; } });
  const month = { draw() { fields = [field('title', '', true), field('day', '2026-12-23', false)]; } };
  vm.runInNewContext(fn('company-calendar-view.js', 'month.redraw = () => {'), { month, document, $$: () => fields });
  month.draw();
  Object.assign(fields[0], { value: 'Dentist', selectionStart: 2, selectionEnd: 4 });
  fields[1].value = '2026-12-30';
  document.activeElement = fields[0];
  month.redraw();
  assert.deepEqual(fields.map((f) => f.value), ['Dentist', '2026-12-30']);
  assert.equal(document.activeElement, fields[0], 'the new field has the focus');
  assert.deepEqual([fields[0].selectionStart, fields[0].selectionEnd], [2, 4]);
  document.activeElement = fields[1];
  month.redraw();
  assert.equal(document.activeElement, fields[1], 'a day keeps the focus too, without a selection');
  // A field left alone takes what the event says now, when a bot changed it meanwhile.
  fields[1].value = fields[1].defaultValue;
  const drawn = month.draw;
  month.draw = () => { drawn(); fields[1].value = fields[1].defaultValue = '2026-12-24'; };
  month.redraw();
  assert.deepEqual(fields.map((f) => f.value), ['Dentist', '2026-12-24']);
  month.draw = drawn;
  // The event being changed was deleted: its draw takes the change away, and the fields start empty.
  month.editing = 'e1';
  fields[0].value = 'Dentist';
  const { draw } = month;
  month.draw = () => { month.editing = null; draw(); };
  month.redraw();
  assert.deepEqual(fields.map((f) => f.value), ['', '2026-12-23']);
  assert.match(read('company-calendar-view.js'), /if \(!editing\) month\.editing = null;/);
  assert.match(read('company-calendar-view.js'), /month\.items = items; month\.redraw\(\);/, "the month's items arriving use it");
});

test('web: New bot opens the Chief\'s chat with the message begun, also where Home is a page of its own', () => {
  const calls = [];
  const box = { value: '', dispatchEvent() {}, focus() {}, setSelectionRange() {} };
  const ctx = vm.createContext({ enter: (p) => calls.push(p), openChiefChat: (id) => calls.push(['chief', id]), tr: (s) => s, state: {},
    $: (sel) => (sel === '#view-chief form.composer' ? { text: box } : null), Event: class {} });
  vm.runInContext(`${fn('company.js', 'function newBot() {')}; newBot();`, ctx);
  assert.deepEqual(calls, ['home', ['chief', null]]);
  assert.equal(box.value, 'A new bot that ');
});

test('web: a project page still loading is not drawn over the Home opened meanwhile', async () => {
  const line = read('company.js').match(/if \(!loaded\) \{ (load\(\)\.then\(.*\)); return; \}/)[1];
  const drawn = async (view, docked) => {
    let n = 0;
    await vm.runInNewContext(line, { load: async () => {}, loaded: true, state: { view }, Dock: { docked: () => docked }, render: () => n++ });
    return n;
  };
  assert.equal(await drawn('home', false), 0);
  assert.equal(await drawn('company', false), 1);
  assert.equal(await drawn('chief', true), 1, 'a chat docked on the project');
});

test('web: a chat at full size hides the project it stood beside; the project alone stays', () => {
  const run = (docked) => {
    const classes = () => { const s = new Set(); return { s, classList: { add: (c) => s.add(c), remove: (...c) => c.forEach((x) => s.delete(x)), toggle: (c, on) => (on ? s.add(c) : s.delete(c)) } }; };
    const app = classes(), project = classes();
    vm.runInNewContext(`${fn('dock.js', 'function drawFull(')}; drawFull(app);`, { app, docked: () => docked, showBtn: null, syncHead() {}, $: (sel) => ({ '#view-company': project, '#app': app })[sel] });
    return project.s.has('hidden');
  };
  assert.equal(run(true), true);
  assert.equal(run(false), false);
});

test('web: the open login menu of the Team step is wired at every draw, not only at the click that opened it', () => {
  const js = read('company-team.js');
  const click = js.indexOf("if (ui.reach) document.addEventListener('click'");
  const gap = js.indexOf(`const gap = $('[data-reach][aria-expanded="true"]', el);`);
  assert.ok(click > 0 && gap > click);
  assert.match(js.slice(click, gap), /\n      \}\)\);\n/, 'the click handlers end before the entries are wired');
  assert.match(js.slice(gap), /^[^\n]*\n\s*if \(gap\) \{[\s\S]*?\$\$\('\[data-reach-pick\]', el\)[\s\S]*?\$\('\[data-reach-new\]', el\)/);
});

test('web: a draft just put in its row is drawn by its blocks at once, so the next one replaces only what changed', () => {
  assert.match(read('app.js'), /insertAdjacentHTML\('afterbegin', draftHTML\(text, !box\)\);\n\s*const fresh = \$\('\.draft \.md', row\);\n\s*if \(fresh\) drawDraftMd\(fresh, text\);/);
});
