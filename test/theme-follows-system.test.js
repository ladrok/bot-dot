// Light or dark follows the system (#1854, replacing the dark-only decision of 2026-10-18): the web page, the front
// door's sign-in and admin pages, the drop page, the desktop app's own screen and Android each have both themes and
// choose by the system, until the owner chooses Light or Dark in Settings (#1867, test/theme-choice.test.js; the web
// page, the admin page in the same browser and Android). The colour values are in text-contrast.test.js and tests/theme-parity.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { block, themes, SYSTEM_DARK, CHOSEN_DARK } = require('./theme-tokens');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const ANDROID = 'android/app/src/main';
const DARK = '@media (prefers-color-scheme: dark)';

test('the web page has a light and a dark theme, and the system chooses unless the owner chose', () => {
  const css = read('public/style.css');
  assert.match(css, /:root \{[^}]*color-scheme: light dark;/, 'the browser draws its own controls and dates in the shown theme');
  assert.ok(css.includes(DARK), 'a dark block');
  const { light, dark } = themes(css);
  assert.equal(light.text, '#1c1c1e');
  assert.equal(dark.text, '#ffffff');
  assert.equal(light.bg, '#cdcdcf');
  assert.equal(dark.bg, '#000000');
  assert.ok(block(css, DARK).includes(SYSTEM_DARK), "the system's dark values stand unless the owner chose Light");
});

test('dates and times take the shown theme: no input is forced dark', () => {
  const forced = read('public/style.css').split('\n').filter((l) => /(?<![-\w])color-scheme: dark/.test(l));
  // `color-scheme: dark` is also what a chosen Dark sets on <html> (#1867, test/theme-choice.test.js).
  assert.deepEqual(forced.map((l) => l.split(' ')[0]), [':root[data-theme="dark"]', '.dv-site'], 'two rules');
  assert.match(forced[1], /^\.dv-site /, "only a bot's page, which wears the kit's own dark look");
});

test('every colour outside the token blocks is a constant of its own, not one a theme changes', () => {
  // On a bot's or a project's colour (white), a screen of a computer (black), a QR code, a photo's backing, the colour
  // wheel, a crown's gold and the colours that are the data's own: the same in both themes. Anything else is a token.
  const CONSTANT = new Set(['#fff', '#000', '#f5c542', '#ffb020', '#34c759', '#4285f4', '#e8b83a', '#e8b44a', '#8e7cff', '#3aa0ff', '#9b7be0', '#8a8a8a', '#4a4a4a',
    '#f00', '#ff0', '#0f0', '#0ff', '#00f', '#f0f', '#e6e6e6', '#f4f4f4', '#a3a3a3', '#0b0b0a', '#9a9994', '#050506']);
  const OVERLAYS = /^rgba\(\s*(0,\s*0,\s*0|255,\s*255,\s*255|10,\s*10,\s*9|58,\s*160,\s*255),/;
  let css = read('public/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const head of [':root {', DARK, CHOSEN_DARK]) css = css.replace(block(css, head), '');
  const hex = [...css.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0].toLowerCase()).filter((h) => !/^#\d{3,4}$/.test(h));
  assert.deepEqual([...new Set(hex)].filter((h) => !CONSTANT.has(h)), [], 'hex colours that are not constants');
  const rgba = [...css.matchAll(/rgba?\([^)]*\)/g)].map((m) => m[0]).filter((c) => !OVERLAYS.test(c));
  assert.deepEqual(rgba, [], 'other rgba colours');
});

test('the web page tells the browser its bar colour per scheme, and the manifest has the one it can', () => {
  const html = read('public/index.html');
  assert.match(html, /<meta name="theme-color" content="#cdcdcf" media="\(prefers-color-scheme: light\)" \/>/);
  assert.match(html, /<meta name="theme-color" content="#000000" media="\(prefers-color-scheme: dark\)" \/>/);
  assert.match(html, /<meta name="color-scheme" content="light dark" \/>/);
  assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="default" \/>/);
  const offline = read('public/offline.html');
  assert.match(offline, /:root \{ color-scheme: light dark;/);
  assert.ok(offline.includes(DARK));
  assert.match(offline, /media="\(prefers-color-scheme: light\)"/);
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.theme_color, '#000000', 'a manifest holds one colour, the dark one');
  assert.equal(manifest.background_color, '#000000');
});

test("the front door's pages, the admin page and the drop page follow the system too", () => {
  const pages = require('../lib/front-door/pages');
  const drop = read('lib/drop-page.js');
  const src = read('lib/front-door/pages.js');
  assert.match(src, /const STYLE = `\n:root \{ color-scheme: light dark; --bg: #cdcdcf;/);
  assert.match(src, /const ADMIN_STYLE = `[\s\S]*?:root \{ color-scheme: light dark; --bg: #cdcdcf;/);
  assert.equal([...src.matchAll(/@media \(prefers-color-scheme: dark\)/g)].length, 2, 'a dark block each');
  assert.doesNotMatch(pages.signIn(), /data-theme|(?<![-\w])color-scheme: dark/);
  const admin = pages.admin();
  assert.ok(block(admin, DARK).includes(SYSTEM_DARK));
  assert.match(block(admin, CHOSEN_DARK), /color-scheme: dark; --bg: #000000/);
  assert.ok(admin.includes(':root[data-theme="light"] { color-scheme: light; }'));
  for (const html of [pages.signIn(), pages.admin()]) {
    assert.match(html, /<meta name="theme-color" content="#cdcdcf" media="\(prefers-color-scheme: light\)">/);
    assert.match(html, /<meta name="theme-color" content="#(?:000000|141413)" media="\(prefers-color-scheme: dark\)">/);
  }
  assert.match(drop, /:root \{ color-scheme: light dark;/);
  assert.ok(drop.includes(DARK));
  assert.doesNotMatch(drop, /(?<![-\w])color-scheme: dark|background: #fff; color: #000/);
  const desktop = read('desktop/ui/style.css');
  assert.match(desktop, /:root \{ color-scheme: light dark;/);
  assert.ok(desktop.includes(DARK));
});

test('Android picks its paper by the system, has a night window theme and bars that follow', () => {
  const theme = read(`${ANDROID}/java/dev/botdot/app/ui/Theme.kt`);
  assert.match(theme, /val p = if \(.*isSystemInDarkTheme\(\).*\) DarkPaper else LightPaper/);
  assert.match(theme, /lightColorScheme\(\)/);
  assert.doesNotMatch(theme, /val p = DarkPaper/);
  const day = read(`${ANDROID}/res/values/themes.xml`);
  const night = read(`${ANDROID}/res/values-night/themes.xml`);
  assert.match(day, /parent="android:Theme\.Material\.Light\.NoActionBar"/);
  assert.match(day, /<color name="paper_bg">#CDCDCF<\/color>/);
  assert.match(day, /android:windowLightStatusBar">true</);
  assert.match(night, /parent="android:Theme\.Material\.NoActionBar"/);
  assert.match(night, /<color name="paper_bg">#000000<\/color>/);
  assert.match(night, /android:windowLightStatusBar">false</);
  assert.match(read(`${ANDROID}/java/dev/botdot/app/MainActivity.kt`), /SystemBarStyle\.auto\(Color\.TRANSPARENT, Color\.TRANSPARENT\)/, 'the bars follow the system until a look is chosen');
  assert.match(read(`${ANDROID}/java/dev/botdot/app/ui/BotFigure.kt`), /LocalPaper\.current\.dark/);
});
