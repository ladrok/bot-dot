// The owner's choice of System, Light or Dark (#1867): public/theme.js applies it before the first paint and keeps it in
// the browser, style.css has the dark values for an explicit Dark as well as for a dark device, Settings has the row, and
// Android's side (the appearance store, the paper it picks, the bars) is in AppearanceTest and tests/theme-parity.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webSource } = require('./web-source');
const { block, declarations, chosenDark, SYSTEM_DARK, CHOSEN_DARK } = require('./theme-tokens');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const DARK = '@media (prefers-color-scheme: dark)';

test('an explicit Dark has the same tokens as a dark device, and an explicit Light beats a dark device', () => {
  const css = read('public/style.css');
  const system = declarations(block(block(css, DARK), SYSTEM_DARK));
  assert.ok(Object.keys(system).length > 30, 'the dark block is read');
  assert.deepEqual(chosenDark(css), system, 'one set of dark values, in two selectors');
  assert.ok(block(css, DARK).includes(':root:not([data-theme="light"])'), 'a chosen Light wins on a dark device');
  assert.ok(css.indexOf(CHOSEN_DARK) > css.indexOf(DARK), 'after the media block, so the two never differ in order');
  assert.match(css, /:root\[data-theme="light"\] \{ color-scheme: light; \}/, "the browser's controls and dates follow a chosen Light");
  assert.match(css, /:root\[data-theme="dark"\] \{ color-scheme: dark; \}/, 'and a chosen Dark');
  assert.equal([...css.matchAll(/data-theme/g)].length, 5, 'the five places that name it');
});

test('index.html applies the choice in the head, before the stylesheet, so nothing flashes', () => {
  const html = read('public/index.html');
  const head = html.slice(0, html.indexOf('</head>'));
  const theme = head.indexOf('<script src="/theme.js"></script>');
  assert.ok(theme > 0, 'a plain script in the head');
  assert.ok(theme > head.lastIndexOf('<meta name="theme-color"'), 'after the bar colours it turns');
  assert.ok(theme < head.indexOf('<link rel="stylesheet" href="/style.css" />'), 'before the stylesheet paints');
  assert.doesNotMatch(read('public/theme.js'), /\b(?:import|export)\b|defer|async/);
});

// theme.js in a page of its own: a document with <html> and the two theme-color tags, a storage (or none that works), a device.
function page({ stored, device = 'light', storage = 'works' } = {}) {
  const dataset = {};
  const html = { dataset };
  const bars = [{ media: '(prefers-color-scheme: light)', content: '#cdcdcf' }, { media: '(prefers-color-scheme: dark)', content: '#000000' }]
    .map((b) => ({ ...b, getAttribute(n) { return this[n]; }, setAttribute(n, v) { this[n] = v; } }));
  const kept = new Map(stored ? [['botdot.theme', stored]] : []);
  const localStorage = storage === 'works'
    ? { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) }
    : { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  const heard = [], devices = [];
  const mq = { matches: device === 'dark', addEventListener: (t, fn) => { if (t === 'change') devices.push(fn); } };
  const listeners = {};
  const ctx = vm.createContext({
    document: { documentElement: html, querySelectorAll: (q) => (q === 'meta[name="theme-color"][media]' ? bars : []) },
    localStorage, matchMedia: () => mq, Event: class { constructor(type) { this.type = type; } },
    addEventListener: (t, fn) => { (listeners[t] ??= []).push(fn); },
    dispatchEvent: (e) => { heard.push(e.type); for (const fn of listeners[e.type] ?? []) fn(e); },
  });
  vm.runInContext(read('public/theme.js'), ctx);
  return {
    Theme: vm.runInContext('Theme', ctx), dataset, bars, kept, heard,
    device: (to) => { mq.matches = to === 'dark'; for (const fn of devices) fn({ matches: mq.matches }); },
    otherTab: (key, value) => { if (value === null) kept.delete(key); else kept.set(key, value); for (const fn of listeners.storage ?? []) fn({ key }); },
  };
}
const colours = (p) => p.bars.map((b) => b.content);

test('with nothing saved the page is System: it sets no data-theme, follows the device and leaves the bar colours as they are', () => {
  const p = page();
  assert.equal(p.Theme.choice, 'system');
  assert.equal(p.dataset.theme, undefined);
  assert.equal(p.Theme.scheme(), 'light');
  assert.deepEqual(colours(p), ['#cdcdcf', '#000000']);
  const dark = page({ device: 'dark' });
  assert.equal(dark.Theme.scheme(), 'dark');
});

test('a saved Dark or Light is applied as the script runs, before the first paint, and turns the bar colour to it', () => {
  const dark = page({ stored: 'dark', device: 'light' });
  assert.equal(dark.dataset.theme, 'dark');
  assert.equal(dark.Theme.scheme(), 'dark');
  assert.deepEqual(colours(dark), ['#000000', '#000000'], 'both tags say the chosen one, whatever the device says');
  const light = page({ stored: 'light', device: 'dark' });
  assert.equal(light.dataset.theme, 'light');
  assert.equal(light.Theme.scheme(), 'light');
  assert.deepEqual(colours(light), ['#cdcdcf', '#cdcdcf']);
});

test('a value saved that is not a choice is System', () => {
  for (const stored of ['auto', 'DARK', '', 'null']) assert.equal(page({ stored }).Theme.choice, 'system', stored);
});

test('choosing saves per device, applies at once, and says themechange only when the page turns', () => {
  const p = page({ device: 'light' });
  assert.equal(p.Theme.set('dark'), 'dark');
  assert.equal(p.kept.get('botdot.theme'), 'dark');
  assert.equal(p.dataset.theme, 'dark');
  assert.deepEqual(p.heard, ['themechange']);
  p.Theme.set('light'); // dark → light
  assert.equal(p.dataset.theme, 'light');
  assert.deepEqual(p.heard, ['themechange', 'themechange']);
  p.Theme.set('system'); // light → the light device: the page looks the same
  assert.equal(p.kept.has('botdot.theme'), false, 'System is no saved value');
  assert.equal(p.dataset.theme, undefined);
  assert.deepEqual(colours(p), ['#cdcdcf', '#000000'], 'the bar colours are the device-following pair again');
  assert.deepEqual(p.heard, ['themechange', 'themechange'], 'light to light says nothing');
  assert.equal(p.Theme.set('sepia'), 'system', 'not a choice: nothing changes');
  assert.equal(p.Theme.set('system'), 'system');
});

test('the device turning light or dark matters while the choice is System, and only then', () => {
  const p = page({ device: 'light' });
  p.device('dark');
  assert.equal(p.Theme.scheme(), 'dark');
  assert.deepEqual(p.heard, ['themechange']);
  p.Theme.set('dark'); // the page is dark already
  p.device('light'); // a fixed choice does not follow
  assert.equal(p.Theme.scheme(), 'dark');
  assert.deepEqual(p.heard, ['themechange'], 'no word of the device while Dark is chosen');
});

test('another tab choosing is followed', () => {
  const p = page({ device: 'light' });
  p.otherTab('botdot.theme', 'dark');
  assert.equal(p.Theme.choice, 'dark');
  assert.equal(p.dataset.theme, 'dark');
  p.otherTab('botdot.theme', null);
  assert.equal(p.Theme.choice, 'system');
  assert.deepEqual(p.heard, ['themechange', 'themechange']);
  p.otherTab('something-else', 'x');
  assert.deepEqual(p.heard, ['themechange', 'themechange'], 'another key is not the choice');
});

test('a browser that will not keep the choice still shows it until the page closes', () => {
  const p = page({ storage: 'blocked', device: 'light' });
  assert.equal(p.Theme.choice, 'system');
  assert.equal(p.Theme.set('dark'), 'dark');
  assert.equal(p.dataset.theme, 'dark');
  assert.equal(p.Theme.scheme(), 'dark');
});

test('Settings has the Appearance row with System, Light and Dark, always: it is the device\'s, not the account\'s', () => {
  const src = read('public/settings.js');
  assert.match(src, /<select id="settings-theme" aria-label="\$\{esc\(tr\('Appearance'\)\)\}">/);
  assert.match(src, /\[\['system', tr\('System'\)\], \['light', tr\('Light'\)\], \['dark', tr\('Dark'\)\]\]/);
  assert.match(src, /id === Theme\.choice \? ' selected'/, 'the choice shown is the saved one');
  assert.match(src, /pick\.onchange = \(\) => \{\n    Theme\.set\(pick\.value\);/, 'applied at once, with no reload');
  assert.doesNotMatch(src.slice(src.indexOf('function wireTheme'), src.indexOf('function languageChoices')), /features|api\(/, 'no server feature and no request');
  assert.ok(webSource().indexOf("tr('Appearance')") > 0);
});

test('Android picks its paper by the choice, keeps it on the device, and the bars and the window behind Compose follow it', () => {
  const A = 'android/app/src/main/java/dev/botdot/app';
  assert.match(read(`${A}/ui/Theme.kt`), /val p = if \(\(app\?\.appearance\?\.current \?: Appearance\.System\)\.dark\(isSystemInDarkTheme\(\)\)\) DarkPaper else LightPaper/);
  const app = read(`${A}/BotDotApp.kt`);
  assert.match(app, /val appearance by lazy \{\n\s+val prefs = getSharedPreferences\("appearance", MODE_PRIVATE\)/);
  assert.match(app, /if \(value == null\) remove\("appearance"\) else putString\("appearance", value\)/, 'System is no saved value');
  const main = read(`${A}/MainActivity.kt`);
  assert.match(main, /Appearance\.System -> SystemBarStyle\.auto\(Color\.TRANSPARENT, Color\.TRANSPARENT\)/);
  assert.match(main, /Appearance\.Light -> SystemBarStyle\.light\(Color\.TRANSPARENT, Color\.TRANSPARENT\)/);
  assert.match(main, /Appearance\.Dark -> SystemBarStyle\.dark\(Color\.TRANSPARENT\)/);
  assert.match(main, /showBars\(app\.appearance\.current\)\n\s+super\.onCreate/, 'before the first frame');
  assert.match(main, /LaunchedEffect\(appearance\) \{ showBars\(appearance\) \}/, 'and again when it is chosen');
  assert.match(main, /window\.setBackgroundDrawable\(ColorDrawable\(paperOf\(appearance\.dark\(device\)\)\.bg\.toArgb\(\)\)\)/);
  const settings = read(`${A}/ui/SettingsScreen.kt`);
  assert.match(settings, /Choice\(tr\("Appearance"\), app\.appearance\.current\.id, dev\.botdot\.app\.data\.Appearance\.choices\.map \{ it\.id to it\.label \}\)/);
  // The choices and their words are the shared layer's, which the iPhone draws too (#2333).
  assert.match(read('android/shared/src/commonMain/kotlin/dev/botdot/app/data/Appearance.kt'), /System -> tr\("System"\)\n\s+Light -> tr\("Light"\)\n\s+Dark -> tr\("Dark"\)/);
  const row = settings.slice(settings.indexOf('tr("Appearance")') - 200, settings.indexOf('The interface\'s language (#645)'));
  assert.doesNotMatch(row, /server\?\.features|api!!/, 'no server feature and no request: it is the device\'s');
});
