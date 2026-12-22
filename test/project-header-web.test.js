// The project page's header and its page (part of the 22.12 UI review): one "..." menu beside the name (below 1000px all
// of the project's tools in it, wide only settings and Tidy up), Add card in the header and no floating New card, Needs
// you as tall as what it holds, no second banner for the same asks, the days in the text font, the To-do's pencil off
// its count. Web and Android draw the same; the browser checks are test/browser/project-board.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const css = read('public/style.css');
const rule = (sel) => {
  const m = css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `style.css has ${sel}`);
  return m[1];
};

test('the header is the name and one "..." menu; wide, Add card and Team stand beside it', () => {
  const home = read('public/company-home.js');
  const acts = home.slice(home.indexOf('function headActsHTML'), home.indexOf('function headItems'));
  assert.match(acts, /\$\{window\.ProjectCards\?\.addHTML\(c, 'cf-wide'\) \|\| ''\}/);
  assert.match(acts, /class="btn sm cf-wide" data-po-team/);
  assert.match(acts, /class="icon-btn cf-more" data-cf-head-more aria-haspopup="menu"/);
  assert.match(home, /<h1>\$\{Company\.pickHTML\(c\.name \|\| c\.start\)\}<\/h1>.*\$\{one \? headActsHTML\(c\) :/, 'the name first, then the actions, in the page of one board');
  assert.doesNotMatch(home, /insertAdjacentHTML\('beforeend', `<button type="button" class="btn sm" data-po-team>/, 'Team is not added after the header any more');
  // Below a wide window the buttons of the header are in "...", with the project's own tools.
  assert.match(css, /@media \(max-width: 1000px\) \{[^@]*\.cf-top \.cf-acts \.cf-wide \{ display: none; \}/);
});

function items(wide, features, c = { id: 'p', phase: 'running', lead: 'b1' }, extra = {}) {
  const src = read('public/company-home.js');
  const body = src.slice(src.indexOf('  function headItems'), src.indexOf('  function overviewHome'));
  const ctx = vm.createContext({
    WIDE: '(min-width: 1001px)', state: { features }, matchMedia: () => ({ matches: wide }), tr: (s) => s, $: () => null, Dock: { kinds: { bot: { open() {} } } },
    botById: (id) => (id === 'b1' ? { id, name: 'Ada' } : null), chiefTitle: () => 'Chief of Staff', openTeamView() {},
    Company: { chiefWaiting: () => extra.waiting || 0, openSettings() {}, tidyBoard() {}, openProjectChief() {} },
    window: { ProjectCards: { canAdd: () => extra.canAdd !== false, add() {} } },
  });
  vm.runInContext(`${body}; this.headItems = headItems;`, ctx);
  return Array.from(ctx.headItems({}, c), (i) => i.attr);
}
const ALL = ['project-settings', 'board-tidy', 'project-chief', 'project-manager-bot'];

test('wide, "..." holds the settings and Tidy up; on a phone also Add card, the Chief, the Manager, Team, Search and the app settings', () => {
  assert.deepEqual(items(true, ALL), ['data-head-settings', 'data-head-tidy']);
  assert.deepEqual(items(false, ALL), ['data-head-add-card', 'data-head-settings', 'data-head-tidy', 'data-head-chief', 'data-head-manager', 'data-head-team', 'data-head-search', 'data-head-app-settings']);
});

test('an item stands only for what the server has and what the project allows', () => {
  assert.deepEqual(items(false, []), ['data-head-add-card', 'data-head-team', 'data-head-search', 'data-head-app-settings']);
  assert.ok(!items(false, ALL, undefined, { canAdd: false }).includes('data-head-add-card'), 'twelve cards: no Add card');
  assert.ok(!items(true, ALL, { id: 'p', phase: 'setup' }).includes('data-head-tidy'), 'a project not running has no Tidy up');
});

test('the "..." menu moves with the arrow keys and gives the focus back to its button', () => {
  const co = read('public/company.js');
  const menu = co.slice(co.indexOf('function menuAt'), co.indexOf('function menuAt') + 1800);
  assert.match(menu, /BoardMenu\?\.keys\(e, m,/);
  assert.match(menu, /if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); close\(\); at\.focus\?\.\(\); \}/);
});

test('Add card opens the ask where the cards are, in view with its field focused; no New card button is left', () => {
  const src = read('public/project-cards.js');
  const add = src.slice(src.indexOf('function add()'), src.indexOf('// A change to a card'));
  assert.match(add, /open = 'new'/);
  assert.match(add, /field\?\.focus\(\)/);
  assert.match(add, /scrollIntoView/);
  assert.doesNotMatch(src, /class="pc-new"/);
  assert.match(src, /return items\.length \|\| tail \? `<div class="pc-row">/, 'no cards, no row');
  const kt = read('android/app/src/main/java/dev/botdot/app/ui/ProjectCardsRow.kt');
  assert.doesNotMatch(kt, /fun NewCardTile/);
  assert.match(kt, /is ProjectCards\.Slot\.New -> Unit/);
});

test('the banner "Waiting for your OK" stays away on a page that shows the same asks in its Needs you', () => {
  const needs = read('public/needs.js');
  assert.match(needs, /Company\.pageHolds\?\.\(items\)/);
  assert.match(needs, /banner\.classList\.toggle\('hidden', bannerHidden\(items\)\)/);
  // The Team view and another project change what is on screen with no change of what waits: redraw puts the banner right.
  assert.match(needs, /function syncNeedsBanner\(\)/);
  assert.match(read('public/company.js'), /function redraw\(\) \{[^}]*render\(\); if \(typeof syncNeedsBanner === 'function'\) syncNeedsBanner\(\); \}/);
  assert.match(read('public/company.js'), /const onHome = .*Dock\.docked\(\) && !matchMedia\(PHONE\)\.matches/, 'beside a docked chat too');
  const home = read('public/company-home.js');
  const holds = home.slice(home.indexOf('Company.pageHolds ='), home.indexOf('Company.spaceKeys'));
  assert.match(holds, /overview-board/);
  assert.match(holds, /teamFor === c\.id/, 'not on the Team view, which has no Needs you');
  assert.match(holds, /projectNeeds\(c\)\.slice\(0, 3\)/, 'the three it draws, not the "+N more"');
  assert.match(holds, /items\.every\(\(x\) => shown\.has\(x\.key\)\)/, 'only when every ask is on the page');
});

test('Needs you is as tall as what it holds, not a 320px basis in a column', () => {
  assert.match(rule('.cf-ov .sp-needs'), /flex:\s*none/);
  assert.match(rule('.sp-needs .kp-need-text'), /white-space:\s*normal/);
});

test('the days and dates are in the text font, not mono', () => {
  for (const sel of ['.cf-cal-day span', '.cf-cal-when', '.cf-month-wd']) assert.doesNotMatch(rule(sel), /var\(--mono\)/, sel);
  const kt = read('android/app/src/main/java/dev/botdot/app/ui/CompanyCalendar.kt');
  assert.doesNotMatch(kt, /GeistMono/);
});

test('the To-do\'s pencil leaves room for its count', () => {
  assert.match(rule('.cf-panel.be-has .cf-panel-head'), /padding-right:\s*var\(--sp-32\)/);
});

test('the Chief column\'s message box is left to its rows while its view is hidden, not fitted to 1px', () => {
  const { cut } = require('./web-page');
  const ctx = vm.createContext({});
  vm.runInContext(`${cut('// A message box grows with its text', 'function esc(s)')}; this.fitHeight = fitHeight;`, ctx);
  const copy = { style: {}, scrollHeight: 0, offsetHeight: 0, clientHeight: 0, removeAttribute() {}, setAttribute() {}, remove() {} };
  const ta = { style: { height: '1px' }, value: '', cloneNode: () => copy, after() {}, getBoundingClientRect: () => ({ width: 0 }) };
  ctx.fitHeight(ta);
  assert.equal(ta.style.height, '', 'the 1px of an earlier fit is gone');
  assert.equal(ta.style.overflowY, 'hidden');
});
