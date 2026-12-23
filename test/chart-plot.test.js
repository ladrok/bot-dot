// A chart's plot (#2572): the web page's scale, stacking and marks (kitPlot in public/blocks.js) by the table the phones'
// BoardChart.plot is checked against (android/shared's ChartCasesTest.kt), and the bars the page draws from it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { cut, esc, words } = require('./web-page');
const { themes, hexOf, ratio } = require('./theme-tokens');
const { answerColors, cases, colors, dot } = require('./fixtures/chart-cases.json');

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

test('web: every series has the colour the phones give it (#2581)', () => {
  for (const { name, block, tile, series, colors: want } of colors) {
    const b = { type: 'chart', points: [1, 2], ...(block && { color: block }), series: series.map((color) => ({ points: [1, 2], ...(color && { color }) })) };
    assert.deepEqual(plain(ctx.kitColors(b, tile)), want, name);
  }
});

test('web: a page\'s chart of series without colours has a colour for each, in its bars and its legend (#2581)', () => {
  const html = ctx.pageBlockHTML({ type: 'chart', style: 'stacked', labels: ['Mon'], points: [7], series: [{ label: 'Solved', points: [7] }, { label: 'Open', points: [1] }, { label: 'Late', points: [2] }, { label: 'Lost', points: [3] }] });
  const want = ['var(--mention)', 'var(--ok)', 'var(--warn)', '#8b7cf6'];
  assert.deepEqual([...html.matchAll(/style="fill:([^"]+)"/g)].map((m) => m[1]), want);
  assert.deepEqual([...html.matchAll(/<i style="background:([^"]+)"/g)].map((m) => m[1]), want);
});

test('web: a tile\'s chart does not take the tile\'s colour twice (#2581)', () => {
  const board = vm.createContext({ ...words, esc, TINT: {}, TEXT_TINT: {}, tileColor: (t) => t.color });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'blocks.js'), 'utf8') + cut('const tintOf = ', '\n') + '\n' + cut('function blockHTML(b, t, where) {', 'const fmtNum = '), board);
  const html = board.blockHTML({ type: 'chart', style: 'stacked', points: [2], series: [{ points: [2] }, { points: [2] }, { points: [4] }] }, { id: 't', color: '#1d9e75' }, 'panel');
  assert.deepEqual([...html.matchAll(/style="fill:([^"]+)"/g)].map((m) => m[1]), ['#1d9e75', 'var(--mention)', 'var(--warn)'], 'a bot\'s green is close to ok');
});

// How far apart two colours look: 100 times their distance in OKLab, which steps evenly for the eye (2 is just seen).
function apart(a, b) {
  const lab = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl].map(Math.cbrt);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const [x, y] = [lab(a), lab(b)];
  return 100 * Math.hypot(...x.map((v, i) => v - y[i]));
}

test('web: the six colours of an answer\'s series are the shared names, no two look alike, and each stands out from its card (#2592)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  assert.deepEqual([...css.matchAll(/--av-s(\d): ([^;]+);/g)].map((m) => [Number(m[1]), m[2]]), answerColors.map((name, i) => [i, `var(--${name})`]));
  const t = themes(css);
  for (const theme of ['light', 'dark']) {
    const tokens = hexOf(t[theme]);
    const six = answerColors.map((name) => tokens[name]);
    six.forEach((c, i) => {
      for (let j = 0; j < i; j++) assert.ok(apart(c, six[j]) >= 11, `${theme}: ${answerColors[j]} and ${answerColors[i]} are ${apart(c, six[j]).toFixed(1)} apart`);
      // The light ok, mention and warn are the product's fills, under 3:1 on its grey card as on the Board; the legend and the Data table say what each is.
      const least = theme === 'light' && ['mention', 'ok', 'warn'].includes(answerColors[i]) ? 2.2 : 3;
      assert.ok(ratio(c, tokens['raise-2']) >= least, `${theme}: ${answerColors[i]} is ${ratio(c, tokens['raise-2']).toFixed(2)}:1 on the card`);
    });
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
