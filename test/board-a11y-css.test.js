// The board's own finger-target and reduced-motion rules (#1888): the card's Refresh and More icons, the pencil and the
// send arrow reach 44 px on a touch screen; the shimmer, the waiting dots and the held tile stand still when the person
// asked for less motion; the shimmer is a flat block, not a gradient; a fresh card is marked by its ring alone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./web-page');
const { rulesOf } = require('./css-rules');

const css = read('style.css');
const rules = rulesOf(css);
const decl = (sel, k) => rules.filter((r) => r.selector.split(/,\s*/).includes(sel)).map((r) => r.decls[k]?.value).filter(Boolean).at(-1);
// The body of the `@media (...)` block that holds `marker`.
function block(query, marker) {
  for (let at = css.indexOf(query); at >= 0; at = css.indexOf(query, at + 1)) {
    let depth = 0, end = css.indexOf('{', at);
    const start = end;
    for (; end < css.length; end++) { if (css[end] === '{') depth++; else if (css[end] === '}' && --depth === 0) break; }
    const body = css.slice(start + 1, end);
    if (body.includes(marker)) return body;
  }
  assert.fail(`no ${query} block holds ${marker}`);
}
const list = (text, tail) => (text.match(new RegExp(`^\\s*([^{}\\n]*${tail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\s*\\{`, 'm')) || [])[1] || '';

test('css: on a touch screen the card icons and the in-head pencil are 44 px targets, as the other small buttons are', () => {
  const coarse = block('@media (pointer: coarse)', '.tile-edit::after');
  const relative = coarse.match(/^\s*([^{}\n]*)\s*\{\s*position: relative;/m)?.[1] || '';
  assert.ok(relative.includes('.pc-icon'), 'the card icons stand where their hit area can be anchored');
  assert.ok(relative.includes('.be-pencil:not(.be-abs)'), 'only the pencil in a head: the absolute one anchors its own');
  assert.ok(!/(^|,)\s*\.be-pencil\s*(,|$)/.test(relative), 'a bare .be-pencil would turn the absolute one relative');
  const after = coarse.match(/^\s*([^{}\n]*::after)\s*\{ content: ''/m)?.[1] || '';
  assert.ok(after.includes('.pc-icon::after'));
  assert.ok(after.includes('.be-pencil::after'));
});

test('css: the send arrow of a card is 44 px on a touch screen, and a product row\'s arrow is not touched', () => {
  const coarse = block('@media (pointer: coarse)', '.tile-edit::after');
  const go = coarse.match(/^\s*(button\.pc-go)[^{]*\{([^}]*)\}/m);
  assert.ok(go, 'button.pc-go has a rule in the touch block');
  assert.match(go[2], /width: 44px/);
  assert.match(go[2], /height: 44px/);
  assert.ok(!/(^|[\s,])\.pc-go\s*\{/.test(coarse), 'a bare .pc-go would resize the product rows\' span');
});

test('css: with reduced motion the shimmer, the waiting dots and the held tile do not move', () => {
  const reduced = block('@media (prefers-reduced-motion: reduce)', '.pc-shimmer');
  assert.match(reduced, /\.pc-shimmer i \{ animation: none; \}/);
  assert.match(reduced, /\.pc-wait i \{ animation: none; opacity: \.6; \}/);
  assert.match(reduced, /\.bc-held \{ transition: none; transform: none; \}/);
  assert.doesNotMatch(reduced, /\.pc-icon\.spin/, 'a spinner is a busy sign: it keeps turning, as .btn.spin does');
});

test('css: the shimmer is a flat block with a slow fade, and a fresh card is marked by its ring alone', () => {
  assert.equal(decl('.pc-shimmer i', 'background'), 'var(--fill)');
  assert.doesNotMatch(css.match(/\.pc-shimmer i \{[^}]*\}/)[0], /gradient/);
  assert.match(css, /@keyframes pc-shimmer \{[^}]*opacity/);
  assert.doesNotMatch(decl('.pc-card.fresh', 'border-color') || '', /./, 'the card has no border for it to colour');
  assert.doesNotMatch(decl('.pc-card', 'transition'), /border-color/);
  assert.match(decl('.pc-card.fresh', 'box-shadow'), /var\(--ok-soft\)/);
});
