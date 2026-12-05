// Text reads on every background in both themes (#445, #1854): each text token in public/style.css is at least 4.5:1
// (WCAG AA) on bg, panel and sunk, and muted stays stronger than faint. The page follows the system: the light values
// are the soft grey of design/soft-shell-mockup.html (its faint, warn and dot texts a little darker, to pass), the dark
// ones today's.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./web-page');
const { webSource } = require('./web-source');
const { themes, hexOf, luminance, ratio } = require('./theme-tokens');

const css = read('style.css');
const t = Object.fromEntries(Object.entries(themes(css)).map(([name, tokens]) => [name, hexOf(tokens)]));

const TEXT = ['text', 'muted', 'faint', 'err', 'ok-text', 'warn-text', 'dot-text', 'mention-text', 'text-2'];
const BACKGROUNDS = ['bg', 'panel', 'sunk'];

for (const theme of ['light', 'dark']) {
  test(`${theme}: every text token is at least 4.5:1 on bg, panel and sunk`, () => {
    for (const fg of TEXT) {
      for (const bg of BACKGROUNDS) {
        assert.ok(t[theme][fg] && t[theme][bg], `--${fg} and --${bg} are set`);
        const r = ratio(t[theme][fg], t[theme][bg]);
        assert.ok(r >= 4.5, `${theme}: --${fg} ${t[theme][fg]} on --${bg} ${t[theme][bg]} is ${r.toFixed(2)}:1`);
      }
    }
  });

  test(`${theme}: text on a raised surface, a chip, a button and a tinted state reads too`, () => {
    const pairs = [['text', 'raise-2'], ['muted', 'raise-2'], ['faint', 'raise-2'], ['text', 'chip'], ['muted', 'chip'], ['text', 'fill'], ['muted', 'fill'],
      ['ink-text', 'ink'], ['ink-text', 'dot-text'], ['rail-text', 'rail'], ['rail-text', 'rail-2'], ['ink-text', 'err'], ['ok-text', 'ok-soft'], ['warn-text', 'warn-soft'], ['err', 'err-soft']];
    for (const [fg, bg] of pairs) {
      const r = ratio(t[theme][fg], t[theme][bg]);
      assert.ok(r >= 4.5, `${theme}: --${fg} ${t[theme][fg]} on --${bg} ${t[theme][bg]} is ${r.toFixed(2)}:1`);
    }
  });
}

test('muted is stronger than faint: lighter on the dark page, darker on the light one', () => {
  assert.ok(luminance(t.dark.muted) > luminance(t.dark.faint), `${t.dark.muted} is lighter than ${t.dark.faint}`);
  assert.ok(luminance(t.light.muted) < luminance(t.light.faint), `${t.light.muted} is darker than ${t.light.faint}`);
});

test('the surfaces step up in lightness the nearer they are to you, in both themes', () => {
  for (const theme of ['light', 'dark']) {
    const l = (k) => luminance(t[theme][k]);
    assert.ok(l('canvas') !== l('panel'), `${theme}: the canvas is not the window`);
    assert.ok(l('raise-2') > l('raise'), `${theme}: a raised card is lighter than its pane`);
  }
});

test('ok and warn words take the text shades, while dots, fills and borders keep the old colours', () => {
  assert.doesNotMatch(css, /[^-]color: var\(--(ok|warn)\)/, 'no text in --ok or --warn');
  assert.match(css, /\.pill\.ok \{ background: var\(--ok-soft\); color: var\(--ok-text\); \}/);
  assert.match(css, /\.pill\.warn \{ background: var\(--warn-soft\); color: var\(--warn-text\); \}/);
  assert.match(css, /\.switch input:checked \+ span \{ background: var\(--ok\); \}/);
  assert.match(css, /\.pip\.in-control \{ border-color: var\(--warn\); \}/);
  const app = webSource();
  assert.match(app, /style="color:\$\{tintOf\(b\.color, t, true\)\}"/, "a tile's value in ok or warn is words");
});
