// The web page's colour tokens for both themes (#1854), as test/text-contrast.test.js, test/depth-web.test.js and
// tests/theme-parity.test.js read them. The light values are the first `:root` block of public/style.css, the dark ones
// the `:root:not([data-theme="light"])` inside `@media (prefers-color-scheme: dark)`; a token the dark block leaves out
// keeps its light value. The owner's choice of Dark (#1867) is the same values in `:root[data-theme="dark"]`, which
// `explicitDark` reads so a test can say the two are equal.
const SYSTEM_DARK = ':root:not([data-theme="light"]) {';
const CHOSEN_DARK = ':root[data-theme="dark"] {';
const fs = require('fs');
const path = require('path');

const STYLE = path.join(__dirname, '..', 'public', 'style.css');

// The block of `text` that starts at `head` and ends at the bracket that closes it.
function block(text, head, open = '{', close = '}') {
  const a = text.indexOf(head);
  if (a < 0) throw new Error(`has ${head}`);
  let depth = 0;
  for (let i = text.indexOf(open, a); i < text.length; i++) {
    if (text[i] === open) depth++;
    else if (text[i] === close && --depth === 0) return text.slice(a, i + 1);
  }
  throw new Error(`${head} is closed`);
}

// `--name: value;` of a block, comments left out: { name: 'value' }.
const declarations = (text) => Object.fromEntries([...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map(([, k, v]) => [k, v.trim().toLowerCase()]));

function themes(css = fs.readFileSync(STYLE, 'utf8')) {
  const light = declarations(block(css, ':root {'));
  const dark = { ...light, ...declarations(block(block(css, '@media (prefers-color-scheme: dark)'), SYSTEM_DARK)) };
  return { light, dark };
}

// The tokens of the block that an explicit Dark sets (#1867), as themes() gives dark.
const chosenDark = (css = fs.readFileSync(STYLE, 'utf8')) => declarations(block(css, CHOSEN_DARK));

// 'rrggbb' and 'rgb' as '#rrggbb'; '#rrggbbaa' as it is.
const long = (hex) => (/^#[0-9a-f]{3}$/.test(hex) ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex);
const hexOf = (tokens) => Object.fromEntries(Object.entries(tokens).filter(([, v]) => /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(v)).map(([k, v]) => [k, long(v)]));

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// The first outer layer of a shadow token, { y, blur, alpha } in px and opacity; an inset light only is none (0, 0, 0).
function shadowOf(value) {
  const layer = value.split(/,(?![^(]*\))/).map((l) => l.trim()).find((l) => !l.startsWith('inset'));
  if (!layer) return { y: 0, blur: 0, alpha: 0 };
  const m = layer.match(/^0\s+(\d+)px\s+(\d+)px\s+rgba\(0,\s*0,\s*0,\s*([\d.]+)\)/);
  if (!m) throw new Error(`a shadow of ${value}`);
  return { y: Number(m[1]), blur: Number(m[2]), alpha: Number(m[3]) };
}

module.exports = { STYLE, SYSTEM_DARK, CHOSEN_DARK, chosenDark, block, declarations, themes, hexOf, luminance, ratio, shadowOf };
