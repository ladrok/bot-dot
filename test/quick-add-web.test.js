// The web page's Add a task row reads a day or a rhythm out of what is typed (#1890, public/company-home.js): the words are shown in
// When as they are typed, × keeps them as plain text, a day picked by hand wins, and what is sent is what the row showed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const home = read('public', 'company-home.js');
const css = read('public', 'style.css');
const form = home.slice(home.indexOf("const add = $('#cf-add', root);"), home.indexOf('// A change to the company'));

test('web: one reading serves the preview, the Add button, the When menu and the send', () => {
  assert.match(home, /const adding = \(typed\) => CompanyFloor\.adding\(typed, state\.bots, pick, \{ today: CompanyTodo\.today\(\), skip: dropped \}\);/);
  const label = home.slice(home.indexOf('function addLabel'), home.indexOf('function menuHTML'));
  assert.match(label, /const a = adding\(typed\);/);
  assert.match(label, /CompanyTodo\.startsBot\(bot\?\.id, a\.due, CompanyTodo\.today\(\), a\.repeat\)/, 'a bot starts on the day the words gave (ADR 190): the button says so');
  assert.match(home, /const a = adding\(typedNow\(\)\);[^\n]*\n\s*return whenMenu\(a\.due, a\.repeat\);/, 'the When menu shows the day the words gave');
  assert.match(form, /const t = adding\(add\.task\.value\);/);
  assert.match(form, /\.\.\.\(t\.due \? \{ due: t\.due \} : \{\}\), \.\.\.\(t\.repeat \? \{ repeat: t\.repeat \} : \{\}\)/, 'it sends the day and the rhythm that adding gives, the picks winning');
});

test('web: each keystroke shows what was read in When, with × to keep the words as text', () => {
  assert.match(form, /add\.task\.addEventListener\('input', label\);/);
  assert.match(form, /const words = whenLabel\(a\);/);
  assert.match(form, /clear\.hidden = !a\.read;/);
  assert.match(form, /tr\('Keep “\{words\}” as text', \{ words: a\.read \}\)/);
  assert.match(form, /dropped = adding\(add\.task\.value\)\.read;/, '× drops the words that were read');
  assert.match(home, /data-cf-when-clear hidden>×<\/button>/, 'the control is there, hidden until something was read');
  assert.match(css, /\.cf-when-clear\[hidden\] \{ display: none; \}/);
});

test('web: dropped words are forgotten once the task is added, and come back if the add fails', () => {
  assert.match(form, /const kept = dropped;/);
  assert.match(form, /pick = fresh\(\);\s*dropped = '';/);
  assert.match(form, /pick = was; dropped = kept;/);
});

test('web: opening When over typed words takes them over, and its Weekly keeps the days it has', () => {
  assert.match(home, /if \(menu !== 'when'\) \{ const field = \$\('#cf-add input', root\); const t = CompanyFloor\.takeOver\(field\?\.value \|\| '', state\.bots, pick, \{ today: CompanyTodo\.today\(\), skip: dropped \}\); if \(field\) field\.value = t\.input; pick = \{ \.\.\.pick, due: t\.due, repeat: t\.repeat \}; \}/);
  assert.match(home, /pick\.repeat = CompanyTodo\.pickRhythm\(b\.dataset\.cfRhythm, pick\.repeat, pick\.due\);/);
});
