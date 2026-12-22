// A chart's plot (#2572): the web page's scale, stacking and marks (kitPlot in public/blocks.js) by the table the phones'
// BoardChart.plot is checked against (android/shared's ChartCasesTest.kt), and the bars the page draws from it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { esc, words } = require('./web-page');
const { cases, dot } = require('./fixtures/chart-cases.json');

const ctx = vm.createContext({ ...words, esc });
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'blocks.js'), 'utf8'), ctx);
const draw = (block) => ctx.kitChart(block, '#111');
const plain = (x) => JSON.parse(JSON.stringify(x));

test('web: every chart has the plot the phones have', () => {
  for (const { name, block, plot: want, none } of cases) {
    const plot = ctx.kitPlot(block.style, ctx.kitSeries(block, '#111', (c) => c));
    const html = draw(block);
    if (!want) { assert.equal(plot, null, name); assert.ok(html.includes(`class="faint">${none}<`), name); continue; }
    assert.deepEqual([plot.lo, plot.hi, plot.zero], [want.lo, want.hi, want.zero], name);
    assert.deepEqual(plain(plot.marks.map((m) => [m.line, m.run, m.at, m.from, m.to])), want.marks, name);
    assert.deepEqual(['bottom', 'top'].map((at) => html.match(new RegExp(`class="kit-y ${at}">([^<]*)<`))[1]), want.axis, `${name}: the axis`);
    assert.equal(html.includes('class="zero"'), want.zero, `${name}: the line at zero`);
    const dots = plot.bars ? [] : plot.marks.filter((m) => plot.marks.filter((o) => o.line === m.line && o.run === m.run).length === 1);
    assert.deepEqual(plain(dots.map((m) => [m.line, m.at])), want.dots || [], `${name}: the dots`);
    assert.equal(html.split(`;stroke-width:${dot}"`).length - 1, dots.length, `${name}: each dot ${dot} wide`);
  }
});

test('web: every bar is drawn inside the plot, from its foot to its end', () => {
  for (const { name, block, plot } of cases.filter((c) => c.plot && ['bar', 'stacked'].includes(c.block.style))) {
    const rects = [...draw(block).matchAll(/<rect x="[^"]+" y="([^"]+)" width="[^"]+" height="([^"]+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
    const y = (v) => 60 - ((v - plot.lo) / (plot.hi - plot.lo)) * 60;
    assert.equal(rects.length, plot.marks.length, name);
    rects.forEach(([top, height], i) => {
      const [, , , from, to] = plot.marks[i];
      assert.ok(top >= 0 && height >= 0 && top + height <= 60.01, `${name}: ${top} ${height}`);
      assert.ok(Math.abs(top - y(Math.max(from, to))) < 0.01 && Math.abs(top + height - y(Math.min(from, to))) < 0.02, `${name}: bar ${i}`);
    });
  }
});

// #2574: as on the phones, the title and the legend over one faint sentence, with no empty grid.
test('web: a chart with only missing values is its title, its legend and "Nothing to show"', () => {
  const html = draw({ text: 'Visits', labels: ['Mon', 'Tue'], series: [{ label: 'EU', points: [null, null] }, { label: 'US', points: [null, null] }] });
  assert.match(html, /<span class="kit-chart-title">Visits<\/span><span class="kit-legend">.*EU.*US.*<div class="faint">Nothing to show<\/div>/);
  assert.doesNotMatch(html, /<svg|kit-y|kit-x|data-chart/);
});
