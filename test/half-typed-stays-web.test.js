// What is half-typed on a project's page is that project's, and each field's is of its own to-do or card (#2638). The page
// is drawn again on every update, and one project's page takes the place of another's: run here, company-home.js's own
// home() and the keeping of its fields, cut out of the source, against a stand-in page whose fields are made again on each
// draw from what is open (`editing`, `changing`, a card's ask), as the real one's are. In a browser:
// test/browser/company-half-typed.cjs.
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
const homeSrc = between('const focusKey = (root) =>', 'function openTeam(id)');

function page() {
  const doc = { activeElement: null };
  const field = (sel, form = {}, own = {}, value = '') => ({ sel, value, dataset: own, closest: () => ({ dataset: form }), focus() { doc.activeElement = this; }, said: [], dispatchEvent(e) { this.said.push(e.type); } });
  const root = {
    fields: [], home: null, scrollTop: 0,
    set innerHTML(html) {
      const id = html.match(/data-cf-project="([^"]*)"/)?.[1];
      this.home = { dataset: { cfProject: id } };
      const { editing, changing, asking, sourceFor } = ctx.open();
      this.fields = [field('#cf-add input'), field('#cf-decide input')];
      if (editing?.part === 'text') this.fields.push(field('#cf-edit input', { cfEditFor: editing.id }, {}, `text of ${editing.id}`));
      if (editing?.part === 'when') this.fields.push(field('[data-cf-edit-due]', {}, { cfOf: editing.id }, `day of ${editing.id}`));
      if (changing) this.fields.push(field('#cf-change input'));
      if (sourceFor) this.fields.push(field('#cf-source-app', { cfSourceForm: sourceFor }));
      if (asking) this.fields.push(field('#pc-ask input', { pcFor: asking === 'new' ? '' : asking }, {}, asking === 'new' ? '' : `name of ${asking}`));
      doc.activeElement = null; // a rebuilt field is a new element: the focus fell to the page
    },
    contains: () => false, querySelectorAll: () => [],
  };
  const ctx = vm.createContext({
    Event: class { constructor(type) { this.type = type; } },
    state: { features: [], bots: [], company: null }, document: doc, CSS: { escape: (s) => s }, tr: (s) => s, esc: (s) => s, globalThis: {},
    window: { ProjectCards: { asking: null, html: () => '', addHTML: () => '' } },
    $: (sel) => (sel === '.cf-home' ? root.home : root.fields.find((f) => f.sel === sel) || null),
    $$: (sel) => root.fields.filter((f) => f.sel === sel),
    Company: { onBoard: () => true, pickHTML: () => '', gearHTML: () => '', tidyHTML: () => '', chiefHTML: () => '', steps: {}, railOn: () => false, redraw: () => draw(ctx.state.company.id) },
    CompanyFloor: { floor: () => ({}) }, info: () => ({}), projectNeeds: () => [], needsHTML: () => '', teamsHTML: () => '', goalsHTML: () => '', floorHTML: () => '',
    todoPanelHTML: () => '', teamHTML: () => '', fieldHTML: () => '', lineHTML: () => '', checkinHTML: () => '', wire: () => {},
  });
  vm.runInContext(`let teamOpen = null, filter = 'all', dropped = '', changing = false, editing = null, menu = null, menuFor = null, sourceFor = null;
    const fresh = () => ({ bot: null, due: '', repeat: null }); let pick = fresh();
    ${dispatchSrc}\n${homeSrc}
    this.home = home;
    this.open = () => ({ editing, changing, asking: window.ProjectCards.asking, sourceFor, pick, dropped, menu });
    this.set = (x) => { if ('editing' in x) editing = x.editing; if ('changing' in x) changing = x.changing; if ('sourceFor' in x) sourceFor = x.sourceFor; if ('pick' in x) pick = x.pick; if ('dropped' in x) dropped = x.dropped; if ('menu' in x) menu = x.menu; };`, ctx);
  function draw(id) { ctx.state.company = { id, name: id, teams: [], day: 0 }; ctx.home(root, ctx.state.company); }
  const at = (sel) => root.fields.find((f) => f.sel === sel);
  return { root, ctx, doc, draw, at };
}

test('web: a second to-do opens with its own words and its own day, not the first one\'s', () => {
  const p = page();
  p.draw('garden');
  p.ctx.set({ editing: { id: 't1', part: 'text' } });
  p.draw('garden');
  p.at('#cf-edit input').value = 'half-typed for t1';
  p.ctx.set({ editing: { id: 't2', part: 'text' } });
  p.draw('garden');
  assert.equal(p.at('#cf-edit input').value, 'text of t2');
  p.ctx.set({ editing: { id: 't1', part: 'when' } });
  p.draw('garden');
  p.at('[data-cf-edit-due]').value = '2026-12-31';
  p.ctx.set({ editing: { id: 't2', part: 'when' } });
  p.draw('garden');
  assert.equal(p.at('[data-cf-edit-due]').value, 'day of t2');
});

test('web: Change on a second card opens with that card\'s words', () => {
  const p = page();
  p.draw('garden');
  p.ctx.window.ProjectCards.asking = 'k1';
  p.draw('garden');
  p.at('#pc-ask input').value = 'Rain this week';
  p.ctx.window.ProjectCards.asking = 'k2';
  p.draw('garden');
  assert.equal(p.at('#pc-ask input').value, 'name of k2');
});

test('web: another project shows nothing typed or picked in the first, which has it all again on the way back', () => {
  const p = page();
  p.draw('garden');
  p.ctx.set({ pick: { bot: 'ada', due: '2026-12-31', repeat: null }, dropped: 'today', changing: true, editing: { id: 't1', part: 'text' }, menu: 'who', sourceFor: 'g1' });
  p.ctx.window.ProjectCards.asking = 'new';
  p.draw('garden');
  const typed = { '#cf-add input': 'Water the roses', '#cf-decide input': 'No plastic pots', '#cf-change input': 'Less weeding', '#cf-edit input': 'Buy seeds', '#pc-ask input': 'Rain', '#cf-source-app': 'Stripe' };
  for (const [sel, words] of Object.entries(typed)) p.at(sel).value = words;
  p.draw('taxes');
  assert.deepEqual(p.root.fields.map((f) => [f.sel, f.value]), [['#cf-add input', ''], ['#cf-decide input', '']], 'no words, and no field open for them');
  const now = p.ctx.open();
  assert.deepEqual([now.pick.bot, now.pick.due, now.dropped, now.menu], [null, '', '', null], 'no bot, no day');
  p.at('#cf-add input').value = 'File the return';
  p.draw('garden');
  for (const [sel, words] of Object.entries(typed)) assert.equal(p.at(sel).value, words, sel);
  assert.deepEqual([p.ctx.open().pick.bot, p.ctx.open().pick.due, p.ctx.open().dropped], ['ada', '2026-12-31', 'today']);
  p.draw('taxes');
  assert.equal(p.at('#cf-add input').value, 'File the return');
});

test('web: a redraw while typing keeps the words and the focus; coming back to a project takes no focus', () => {
  const p = page();
  p.draw('garden');
  p.at('#cf-add input').value = 'Water';
  p.at('#cf-add input').focus();
  p.draw('garden');
  assert.equal(p.at('#cf-add input').value, 'Water');
  assert.equal(p.doc.activeElement, p.at('#cf-add input'));
  p.draw('taxes');
  assert.equal(p.doc.activeElement, null);
  p.draw('garden');
  assert.equal(p.doc.activeElement, null);
});

test('web: words closed on purpose do not come back, and another screen in between loses none', () => {
  const p = page();
  p.draw('garden');
  p.ctx.set({ changing: true });
  p.draw('garden');
  p.at('#cf-change input').value = 'Less weeding';
  p.ctx.set({ changing: false });
  p.draw('garden');
  p.ctx.set({ changing: true });
  p.draw('garden');
  assert.equal(p.at('#cf-change input').value, '');
  p.at('#cf-add input').value = 'Water';
  p.ctx.Company.steps.homeLeft(p.root); // the project's settings are drawn over the page
  p.root.home = null; p.root.fields = [];
  p.draw('garden');
  assert.equal(p.at('#cf-add input').value, 'Water');
});

test('web: words botdot refused go back to the project they were typed in, also when another is on screen', () => {
  const p = page();
  p.draw('garden');
  p.draw('taxes');
  p.ctx.Company.steps.putBack('garden', '#cf-add input', 'Water the roses', { pick: { bot: 'ada', due: '', repeat: null }, dropped: '' });
  p.ctx.Company.steps.putBack('garden', '#pc-ask input', 'Rain', { ask: 'k1' }, 'k1');
  p.ctx.Company.steps.putBack('garden', '#cf-edit input', 'Buy seeds', { editing: { id: 't1', part: 'text' } }, 't1');
  assert.equal(p.at('#cf-add input').value, '');
  assert.equal(p.ctx.open().pick.bot, null);
  p.draw('garden');
  assert.equal(p.at('#cf-add input').value, 'Water the roses');
  assert.equal(p.ctx.open().pick.bot, 'ada');
  assert.equal(p.at('#pc-ask input').value, 'Rain');
  assert.equal(p.at('#cf-edit input').value, 'Buy seeds');
  p.ctx.Company.steps.putBack('garden', '#cf-decide input', 'No pots', {});
  assert.equal(p.at('#cf-decide input').value, 'No pots', 'on screen: at once');
  assert.deepEqual(p.at('#cf-decide input').said, ['input'], 'and what follows the words is told');
});
