// One look on every app (#447): the colour tokens of the web page (public/style.css) and Android (Paper in Theme.kt)
// are the same set, with the same value, in both themes (#1854: each follows the system, light or dark), and so is the
// shadow scale. A token one app has alone is named below with its reason; any other token missing in an app, or with
// another value there, fails.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { themes: webThemes, hexOf, shadowOf, luminance } = require('../test/theme-tokens');
const FILES = {
  web: 'public/style.css',
  android: 'android/app/src/main/java/dev/botdot/app/ui/Theme.kt',
};
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// Tokens only some apps have. fig-ink: the web page's figures mix their deep shade towards it; the apps compute
// that shade in their figure code (FigureDef.deep).
// calDot, filesDot, checkin: the Calendar and Files tiles' accents on the web page (#1889); Android draws them from the project's colours.
const ONLY = { web: ['figInk', 'calDot', 'filesDot', 'checkin'], android: [] };

// `line-2` → `line2`, `warn-line` → `warnLine`: the apps' names for the web page's.
const camel = (name) => name.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());

// The block of `text` that starts at `head` and ends at the bracket that closes it.
function block(text, head, open = '{', close = '}') {
  const a = text.indexOf(head);
  assert.ok(a >= 0, `has ${head}`);
  let depth = 0;
  for (let i = text.indexOf(open, a); i < text.length; i++) {
    if (text[i] === open) depth++;
    else if (text[i] === close && --depth === 0) return text.slice(a, i + 1);
  }
  assert.fail(`${head} is closed`);
}

// { light: { name: '#rrggbb' }, dark: { … } } of the web page: `--line-2` is `line2`, as Android names it.
function web(css) {
  const t = webThemes(css);
  return Object.fromEntries(['light', 'dark'].map((theme) => [theme, Object.fromEntries(Object.entries(hexOf(t[theme])).map(([k, v]) => [camel(k), v]))]));
}

// The same of Android's two papers: 0xAARRGGBB → '#rrggbb', or '#rrggbbaa' when it is not opaque.
function android(kt) {
  const paper = (head) => Object.fromEntries([...block(kt, head, '(', ')').matchAll(/(\w+)\s*=\s*Color\(0x([0-9a-f]{2})([0-9a-f]{6})\)/gi)]
    .map(([, k, a, v]) => [k, `#${v}${a.toLowerCase() === 'ff' ? '' : a}`.toLowerCase()]));
  return { light: paper('val LightPaper = Paper('), dark: paper('val DarkPaper = Paper(') };
}

// The shadow scale: { sm: { y, blur, alpha }, md, lg } of each theme, the web page's first outer layer of --sh-* and Android's Shadow(…).
function webShadows(css) {
  const t = webThemes(css);
  return Object.fromEntries(['light', 'dark'].map((theme) => [theme, Object.fromEntries(['sm', 'md', 'lg'].map((k) => [k, shadowOf(t[theme][`sh-${k}`])]))]));
}
function androidShadows(kt) {
  const one = (head) => {
    const scale = block(kt.slice(kt.indexOf(head)), 'sh = ShadowScale(', '(', ')');
    const levels = [...scale.matchAll(/Shadow\((\d+)\.dp, (\d+)\.dp, ([\d.]+)f\)/g)].map(([, y, blur, alpha]) => ({ y: Number(y), blur: Number(blur), alpha: Number(alpha) }));
    assert.equal(levels.length, 3, `${head}: three shadows`);
    return { sm: levels[0], md: levels[1], lg: levels[2] };
  };
  return { light: one('val LightPaper = Paper('), dark: one('val DarkPaper = Paper(') };
}

function long(hex) {
  const h = hex.toLowerCase();
  return h.length === 4 ? `#${[...h.slice(1)].map((c) => c + c).join('')}` : h;
}

const themes = (theme) => { const w = web(read(FILES.web)), a = android(read(FILES.android)); return { web: w[theme], android: a[theme] }; };

// What differs between the apps' themes: one line per token that is missing in an app or has another value.
function differences(t) {
  const out = [];
  const names = new Set(Object.values(t).flatMap((x) => Object.keys(x)));
  for (const name of [...names].sort()) {
    const has = Object.keys(t).filter((app) => t[app][name]);
    const owners = Object.keys(t).filter((app) => ONLY[app].includes(name));
    if (owners.length) {
      for (const app of owners.filter((a) => !has.includes(a))) out.push(`${name}: missing in ${app} (${FILES[app]})`);
      if (has.some((app) => !owners.includes(app))) out.push(`${name}: only ${owners.join(', ')} should have it, but ${has.join(', ')} do`);
      continue;
    }
    for (const app of Object.keys(t).filter((a) => !has.includes(a))) out.push(`${name}: missing in ${app} (${FILES[app]})`);
    const values = new Set(has.map((app) => t[app][name]));
    if (values.size > 1) out.push(`${name}: ${has.map((app) => `${app} ${t[app][name]}`).join(', ')}`);
  }
  return out;
}

for (const theme of ['light', 'dark']) {
  test(`${theme}: the web page and Android have the same colour tokens with the same values`, () => {
    assert.deepEqual(differences(themes(theme)), []);
  });
}

test('the shadow scale is the same on the web page and on Android, in both themes', () => {
  assert.deepEqual(androidShadows(read(FILES.android)), webShadows(read(FILES.web)));
});

// The sunk edge: the web page's `--sink` is an inset shadow of black at some opacity; Android's `Paper.sink` is that opacity.
test("the sunken edge's darkness is the same on the web page and on Android, in both themes", () => {
  const kt = read(FILES.android);
  const web = webThemes(read(FILES.web));
  for (const theme of ['light', 'dark']) {
    const head = theme === 'light' ? 'val LightPaper = Paper(' : 'val DarkPaper = Paper(';
    const android = Number(block(kt, head, '(', ')').match(/\bsink = ([\d.]+)f/)[1]);
    const alpha = Number(web[theme].sink.match(/inset 0 1px 2px rgba\(0,\s*0,\s*0,\s*([\d.]+)\)/)[1]);
    assert.equal(android, alpha, `${theme}: sink`);
  }
});

test('the rail is a dark block in both themes, with light words on it', () => {
  for (const theme of ['light', 'dark']) {
    const t = themes(theme);
    for (const app of Object.keys(t)) {
      for (const k of ['rail', 'rail2', 'railText']) assert.ok(t[app][k], `${theme} ${app}: ${k}`);
      assert.ok(luminance(t[app].rail) < 0.05, `${theme} ${app}: the rail is dark`);
      assert.ok(luminance(t[app].railText) > 0.5, `${theme} ${app}: its words are light`);
    }
  }
});

test('the accents are tokens of every app and the same in both themes: the dot, the mention blue and the warning line', () => {
  for (const theme of ['light', 'dark']) {
    const t = themes(theme);
    for (const app of Object.keys(t)) {
      assert.equal(t[app].dot, '#d85a30', `${theme} ${app}: dot`);
      assert.equal(t[app].mention, '#378add', `${theme} ${app}: mention`);
      assert.equal(t[app].warnLine, '#ef9f27', `${theme} ${app}: warnLine`);
    }
  }
});

test("both themes have the soft shell's surfaces: canvas, window (panel), main (bg, raise), raised (raise2), sunk and chip", () => {
  for (const theme of ['light', 'dark']) {
    const t = themes(theme);
    for (const app of Object.keys(t)) for (const k of ['canvas', 'bg', 'panel', 'raise', 'raise2', 'sunk', 'chip', 'line', 'dotText', 'warnText']) assert.ok(t[app][k], `${theme} ${app}: ${k}`);
  }
  assert.equal(themes('light').web.canvas, '#b4b4b6');
  assert.equal(themes('light').web.panel, '#d5d5d7');
  assert.equal(themes('light').web.raise2, '#e2e2e4');
  assert.equal(themes('dark').web.chip, '#29292b');
});

test('a token changed in one app alone, or missing there, is found', () => {
  const t = themes('light');
  const changed = structuredClone(t);
  changed.android.mention = '#000000';
  assert.deepEqual(differences(changed), ['mention: web #378add, android #000000']);
  const missing = structuredClone(t);
  delete missing.android.warnLine;
  assert.deepEqual(differences(missing), [`warnLine: missing in android (${FILES.android})`]);
  const shared = structuredClone(t);
  shared.android.figInk = shared.web.figInk;
  assert.deepEqual(differences(shared), ['figInk: only web should have it, but web, android do']);
});
