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

const decl = (sel, prop) => rules.filter((r) => r.selector === sel).map((r) => r.decls[prop]?.value).filter(Boolean).at(-1);

// Five stats squeezed into one line of a phone's card broke their labels, numbers and changes inside the words
// ("Uży/tko/wni/cy", "3/6"): a row is a grid of as many 128px columns as fit, as BoardKit.rowColumns on Android.
test('css: a row of blocks flows into columns of at least 128px, a kpi in it keeps its number and change on one line', () => {
  assert.equal(decl('.b-row', 'display'), 'grid');
  assert.equal(decl('.b-row', 'grid-template-columns'), 'repeat(auto-fit, minmax(min(100%, 128px), 1fr))');
  assert.equal(decl('.b-row', 'align-items'), 'start', 'the lines of the grid are aligned at their tops');
  assert.equal(decl('.b-row > *', 'flex'), undefined, 'no cell is squeezed to an equal share of one line');
  assert.equal(decl('.b-row .kit-kpi.has-spark', 'flex-direction'), 'column', 'the sparkline is under the number');
  assert.equal(decl('.b-row .kit-kpi .kit-spark', 'width'), '100%', 'at the cell\'s width');
  assert.equal(decl('.b-row .kit-num:not(.words)', 'white-space'), 'nowrap', 'a value in words still wraps between its words');
  assert.equal(decl('.b-row .kit-delta', 'white-space'), 'nowrap');
});

test('css: the web page\'s narrowest column of a row is Android\'s BoardKit.ROW_MIN', () => {
  const kt = require('node:fs').readFileSync(require('node:path').join(__dirname, '../android/shared/src/commonMain/kotlin/dev/botdot/app/data/Board.kt'), 'utf8');
  assert.equal(kt.match(/const val ROW_MIN = (\d+)f/)[1], decl('.b-row', 'grid-template-columns').match(/(\d+)px/)[1]);
});
