// A tile with an alert shows a small bell and says the alert in words in its menus (ADR 303, #1935), on the web page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { cut, words: page, esc } = require('./web-page');

const mark = () => {
  const ctx = vm.createContext({ ...page, esc });
  vm.runInContext(`${cut('// A tile with an alert (ADR 303)', '// A page\'s tile (#451)')}\nthis.alertMark = alertMark;`, ctx);
  return ctx.alertMark;
};

test('web: a tile with an alert shows a bell labelled with the alert in words, stronger while its value is past the mark', () => {
  const alertMark = mark();
  const calm = alertMark({ alert: { op: 'above', value: 100, text: 'Alerts above 100', passed: false } });
  assert.match(calm, /class="tile-alert"/);
  assert.match(calm, /aria-label="Alerts above 100"/);
  assert.match(calm, /title="Alerts above 100"/);
  assert.match(alertMark({ alert: { text: 'Alerts above 100', passed: true } }), /class="tile-alert passed"/);
});

test('web: a tile without an alert, or from a server that sends none, draws no bell, and the words are escaped', () => {
  const alertMark = mark();
  assert.equal(alertMark({}), '');
  assert.equal(alertMark({ alert: null }), '');
  assert.equal(alertMark({ alert: { op: 'above', value: 1 } }), '');
  assert.doesNotMatch(alertMark({ alert: { text: 'Alerts when it is <b>"x"</b>' } }), /<b>/);
});

test('web: the pop-up and the change menu of a tile say its alert, and the pop-up redraws when it changes', () => {
  const panel = cut('function renderPanel() {', 'function findBlock(');
  assert.match(panel, /t\.alert\?\.text/);
  assert.match(panel, /JSON\.stringify\(\[list, t\.every, t\.alert\]\)/);
  const ask = cut('function openAsk(t, home = false) {', 'function closeAsk');
  assert.match(ask, /t\.alert\?\.text/);
  assert.match(ask, /class="faint ask-alert"/);
});
