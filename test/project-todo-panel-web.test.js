// A project's To-do panel no longer repeats Needs you (#1833): a card or a bot's question that waits for the owner is
// drawn once, in Needs you, and the panel holds the to-do items and, for now, the week's plan with its Approve. Its
// number is the items. The standup card is gone from it: nothing has made a standup since ADR 240.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const home = read('public', 'company-home.js');
const panel = home.slice(home.indexOf('function todoPanelHTML'), home.indexOf('// The owner\'s decisions (#694)'));

test('web: the To-do panel draws the items, the week plan and the decisions, and no card, question or standup', () => {
  assert.ok(panel.length > 200, 'found the panel');
  assert.match(panel, /const items = CompanyTodo\.shown\(c\.todos, filter, new Set\(lingering\.keys\(\)\)\);/);
  assert.match(panel, /\$\{asks \? planHTML\(c\) : ''\}/, 'the plan keeps its Approve here for now');
  assert.match(home, /if \(!p\?\.items\.length \|\| \(p\.approved && p\.converted\)\) return '';/, 'an approved plan made to-dos is no card: its items are to-dos (ADR 326); an older server\'s still shows');
  assert.match(panel, /decisionsHTML\(c\)/);
  for (const gone of ['projectNeeds', 'projectAsking', 'standup', 'data-cf-need', 'data-cf-reply', 'needLine', 'actLabel', 'answersInline']) {
    assert.ok(!panel.includes(gone), `the panel does not draw ${gone}`);
  }
});

test('web: the number by To-do is the open items, and none under Done', () => {
  assert.match(panel, /const n = filter === 'done' \? 0 : CompanyTodo\.open\(items\.filter\(\(t\) => !deleting\.has\(t\.id\)\)\);/);
});

test('web: the standup card and its Reply are gone, with their styles', () => {
  for (const gone of ['standupHTML', 'standupAsks', 'data-cf-standup-reply', 'cf-standup', 'projectAsking']) assert.ok(!home.includes(gone), `company-home.js has no ${gone}`);
  assert.ok(!/\.cf-su\b|\.cf-su-|cf-standup/.test(read('public', 'style.css')), 'style.css has no standup card rules');
  assert.ok(!home.includes("tr('Standup"), 'no standup words are drawn');
});

test('web: Needs you still lists the cards and the questions', () => {
  assert.match(home, /function needsTileHTML\(c\)/);
  assert.match(home, /<h2>\$\{tr\('Needs you'\)\}<\/h2>\$\{ProjectOverview\.rows\(questions\)\}\$\{needsHTML\(c, items\)\}/);
});
