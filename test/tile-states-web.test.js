// The Calendar tile says when its read failed, marks today and the days with items for a screen reader, and takes its
// colours from tokens (#1889). The Files tile's states are in test/board-focus-redraw-web.test.js, beside the overview
// they read. company-calendar-view.js runs against a stand-in page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { themes, chosenDark } = require('./theme-tokens');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

function calendar(answer) {
  const calls = { api: [], redraw: 0, warned: 0, intervals: 0 };
  const timers = []; // setTimeout is the page's: nothing here waits for real
  const c = { id: 'p1', startedAt: 'x', events: [], teams: [] };
  let now = 5_000_000;
  const ctx = vm.createContext({
    state: { company: c }, console: { warn: () => { calls.warned++; } },
    Company: { at: (p) => `${p}?project=p1`, redraw: () => { calls.redraw++; }, changed() {}, onBoard: () => false },
    api: (p) => { calls.api.push(p); const a = typeof answer === 'function' ? answer() : answer; return a instanceof Error ? Promise.reject(a) : Promise.resolve(a); },
    tr: (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => v?.[k]), trn: (n, one, other) => (n === 1 ? one : other).replace('{n}', n),
    esc: (s) => String(s), botById: () => null, colorOf: () => '#000', outfitOf: () => null, botFigure: () => '', chiefFigure: () => '',
    I18n: { locale: 'en' }, openModal: () => ({ classList: { add() {}, remove() {} }, addEventListener() {} }), $: () => null, $$: () => [], toast() {},
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } },
    setInterval: () => { calls.intervals++; },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
  });
  ctx.window = ctx;
  vm.runInContext(read('company-calendar.js'), ctx);
  vm.runInContext(read('company-calendar-view.js'), ctx);
  return { ctx, calls, timers, CAL: ctx.CompanyCalendar, settle: () => new Promise((done) => setImmediate(done)), at: (t) => { now = t; }, c };
}

test('web: today is marked for a screen reader, and a day with items says how many in its name', async () => {
  const probe = calendar({ items: [] });
  const today = probe.CAL.today();
  const tomorrow = probe.CAL.addDays(today, 1);
  const items = [{ kind: 'event', id: 'a', day: today, title: 'Call', by: 'you', time: '10:00' }, { kind: 'event', id: 'b', day: today, title: 'Lunch', by: 'you' }, { kind: 'checkin', day: tomorrow, n: 7 }];
  const b = calendar({ items });
  b.ctx.Company.calendar.tile(b.c);
  await b.settle();
  const html = b.ctx.Company.calendar.tile(b.c);
  const buttons = [...html.matchAll(/<button type="button" class="cf-cal-day[^>]*>/g)].map((m) => m[0]);
  assert.equal(buttons.length, 7);
  assert.equal(buttons.filter((x) => x.includes('aria-current="date"')).length, 1, 'only today');
  assert.match(buttons.find((x) => x.includes(`data-cf-cal-day="${today}"`)), /aria-current="date"/);
  const label = (d) => buttons.find((x) => x.includes(`data-cf-cal-day="${d}"`)).match(/aria-label="([^"]*)"/)?.[1];
  const full = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  assert.equal(label(today), `${full(today)}, 2 items`);
  if (b.CAL.week(today).includes(tomorrow)) assert.equal(label(tomorrow), `${full(tomorrow)}, 1 item`);
  const none = b.CAL.week(today).find((d) => d !== today && d !== tomorrow);
  assert.equal(label(none), full(none), 'a day with nothing on it is its date alone');
});

test('web: a failed read of the calendar says "Couldn\'t refresh" in the tile instead of logging only, and is not asked on every draw', async () => {
  let answer = new Error('Offline');
  const b = calendar(() => answer);
  const first = b.ctx.Company.calendar.tile(b.c);
  assert.doesNotMatch(first, /cf-cal-error/, 'nothing wrong before it fails');
  await b.settle();
  const sigFailed = JSON.stringify(b.ctx.Company.calendar.sig());
  const failed = b.ctx.Company.calendar.tile(b.c);
  assert.match(failed, /<p class="cf-cal-error" role="alert">Couldn't refresh<\/p>/);
  assert.equal(b.calls.warned, 0, 'no longer only a console line');
  assert.ok(b.calls.redraw > 0, 'drawn again to say so');
  assert.doesNotMatch(b.ctx.Company.calendar.tile(b.c), /role="alert"/, 'announced once');
  assert.match(b.ctx.Company.calendar.tile(b.c), /Couldn't refresh/, 'and stays');
  const asked = b.calls.api.length;
  b.ctx.Company.calendar.tile(b.c);
  await b.settle();
  assert.equal(b.calls.api.length, asked, 'a draw straight after a failure does not ask again');
  b.at(5_000_000 + 31_000);
  b.ctx.Company.calendar.tile(b.c);
  await b.settle();
  assert.equal(b.calls.api.length, asked + 1, 'asked again after a while, and failed again');
  assert.doesNotMatch(b.ctx.Company.calendar.tile(b.c), /role="alert"/, 'the same failure is not announced again');
  answer = new Error('Still offline');
  b.at(5_000_000 + 62_000);
  b.ctx.Company.calendar.tile(b.c);
  await b.settle();
  assert.match(b.ctx.Company.calendar.tile(b.c), /role="alert"/, 'a different failure is');
  assert.doesNotMatch(b.ctx.Company.calendar.tile(b.c), /role="alert"/);
  const retried = b.calls.api.length;
  b.at(5_000_000 + 100_000);
  answer = { items: [] };
  b.ctx.Company.calendar.tile(b.c);
  await b.settle();
  assert.equal(b.calls.api.length, retried + 1, 'asked again after a while');
  assert.doesNotMatch(b.ctx.Company.calendar.tile(b.c), /cf-cal-error/, 'read: the line goes');
  assert.notEqual(JSON.stringify(b.ctx.Company.calendar.sig()), sigFailed, 'the page draws it through its signature');
});

test('web: after a failed read the tile asks again by itself after a while, once, and a read that works ends it', async () => {
  let answer = new Error('Offline');
  const b = calendar(() => answer);
  b.ctx.Company.calendar.tile(b.c);
  await b.settle();
  assert.deepEqual(b.timers.map((t) => t.ms), [30_000], 'one retry is waiting');
  b.ctx.Company.calendar.tile(b.c);
  b.ctx.Company.calendar.tile(b.c);
  assert.equal(b.timers.length, 1, 'drawing again does not add another');
  const asked = b.calls.api.length;
  b.at(5_000_000 + 31_000);
  b.timers[0].fn(); // the board is idle: nothing draws it
  await b.settle();
  assert.equal(b.calls.api.length, asked + 1, 'asked again without a draw');
  assert.equal(b.timers.length, 2, 'it failed again: one more retry is waiting');
  answer = { items: [] };
  b.at(5_000_000 + 62_000);
  b.timers[1].fn();
  await b.settle();
  assert.equal(b.calls.api.length, asked + 2);
  assert.doesNotMatch(b.ctx.Company.calendar.tile(b.c), /cf-cal-error/, 'read: the line goes');
  assert.equal(b.timers.length, 2, 'and nothing more is waiting');
});

test('web: the dots of the Calendar and Files tiles and the check-in colour are tokens with a dark value, not hex in the code', () => {
  const css = read('style.css');
  const { light, dark } = themes(css);
  const dot = chosenDark(css);
  for (const k of ['cal-dot', 'files-dot', 'checkin']) {
    assert.match(light[k], /^#[0-9a-f]{6}$/, `${k} in light`);
    assert.match(dark[k], /^#[0-9a-f]{6}$/, `${k} in dark`);
    assert.notEqual(light[k], dark[k], `${k}: a value for each theme`);
    assert.equal(dot[k], dark[k], `${k}: an explicit Dark is the same`);
  }
  assert.match(css, /\.cf-cal \.cf-room-head \.cf-dot \{ --c: var\(--cal-dot\); \}/);
  assert.match(css, /\.cf-files \.cf-room-head \.cf-dot \{ --c: var\(--files-dot\); \}/);
  assert.doesNotMatch(read('company-calendar-view.js'), /#[0-9a-fA-F]{6}/, 'no raw colour in the view');
  assert.match(read('company-calendar-view.js'), /var\(--checkin\)/);
});
