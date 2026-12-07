// The kpis of a tile's row line up (their labels, numbers and lines on the same lines): a kpi in a row or a column starts
// at its top, as Android's Row draws it. Its margin-top: auto, which sets a lone kpi at a tile's foot, would push each kpi
// of a row down by its own height, so one with fewer lines under its number stood lower than its neighbours.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./web-page');
const { rulesOf } = require('./css-rules');

const rules = rulesOf(read('style.css'));
const marginTop = (sel) => rules.filter((r) => r.selector.split(/,\s*/).includes(sel)).map((r) => r.decls['margin-top']?.value).filter(Boolean).at(-1);

test('css: a kpi in a row or a column of a tile starts at its top, not pushed to the row\'s foot', () => {
  assert.equal(marginTop('.kit-kpi'), 'auto', 'a lone kpi still sits at its tile\'s foot');
  assert.equal(marginTop('.b-row > .kit-kpi'), '0');
  assert.equal(marginTop('.b-col > .kit-kpi'), '0');
});
