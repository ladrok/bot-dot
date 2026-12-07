// Natural-language quick add (#1890): the Add a task field reads one trailing day or rhythm out of what is typed
// ("Call the bank tomorrow", "@Bookkeeper invoices every Monday"). The cases are test/fixtures/quick-add-cases.json, which
// the phones' CompanyFloor.task (android/shared) is checked against too; the words are those of every offered language
// (lib/i18n/<code>/phrases.json, as GET /api/i18n/<code> hands them to the apps), English's being in the parser.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Floor = require('../public/company-floor.js');
const phrases = require('../lib/i18n/phrases');
const i18n = require('../lib/i18n');

const table = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'quick-add-cases.json'), 'utf8'));
const words = phrases.forApps();

test('every case of the shared table: the task, the words understood, the day and the rhythm', () => {
  for (const c of table.cases) {
    const got = Floor.task(c.input, table.bots, { today: table.today, words, ...(c.picked || {}), skip: c.skip || '' });
    const label = c.name || `${c.lang}: ${c.input}`;
    assert.equal(got.text, c.text, `${label}: text`);
    assert.equal(got.bot, c.bot, `${label}: bot`);
    assert.equal(got.due, c.due, `${label}: due`);
    assert.deepEqual(got.repeat, c.repeat, `${label}: repeat`);
    if (c.matched === null) assert.equal(got.match, null, `${label}: no match`);
    else {
      assert.ok(Array.isArray(got.match) && got.match.length === 2, `${label}: a match`);
      assert.equal(c.input.slice(got.match[0], got.match[1]), c.matched, `${label}: the words understood`);
    }
  }
});

test('without a day to read from (no `today`) a task is only its text and bot', () => {
  assert.deepEqual(Floor.task('Call the bank tomorrow', []), { text: 'Call the bank tomorrow', bot: null, due: '', repeat: null, match: null });
  assert.deepEqual(Floor.task('@Bookkeeper invoices every Monday', table.bots), { text: 'invoices every Monday', bot: 'bk', due: '', repeat: null, match: null });
});

test('the words of every language but English come with the dictionary, so a language is read beside the interface\'s', () => {
  // An owner may write in a language other than the interface's (ADR 280): Polish words, English interface words.
  const got = Floor.task('Faktury jutro', [], { today: table.today, words });
  assert.equal(got.due, '2026-12-07');
  // Without them (an older server) English still works.
  const en = Floor.task('Invoices tomorrow', [], { today: table.today, words: {} });
  assert.equal(en.due, '2026-12-07');
  assert.equal(Floor.task('Faktury jutro', [], { today: table.today, words: {} }).due, '');
});

test('every offered language but English says today, tomorrow, daily, monthly, every, its weekdays and its months', () => {
  const kinds = ['today', 'tomorrow', 'daily', 'monthly', 'every', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
    'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  for (const lang of i18n.offered().filter((l) => l !== i18n.DEFAULT)) {
    const own = phrases.of(lang);
    for (const k of kinds) assert.ok(own[k]?.length, `${lang}/phrases.json: ${k}`);
  }
  assert.deepEqual(phrases.APP_KINDS.filter((k) => !(k in phrases.KINDS)), [], 'the apps read only kinds there are');
  for (const k of kinds) assert.ok(phrases.APP_KINDS.includes(k), `${k} comes to the apps with the dictionary`);
});

test('each language is read: its table row for tomorrow, a weekday, a rhythm, a date and a day-by-day rhythm', () => {
  const langs = new Set(table.cases.map((c) => c.lang).filter(Boolean));
  for (const lang of i18n.offered()) assert.ok(langs.has(lang), `the shared table has cases in ${lang}`);
});

test('adding: what the owner picked by hand wins, else the words read; `read` is the words as typed', () => {
  const ctx = { today: table.today, words };
  const plain = Floor.adding('Call the bank tomorrow', table.bots, {}, ctx);
  assert.deepEqual([plain.text, plain.due, plain.repeat, plain.read], ['Call the bank', '2026-12-07', null, 'tomorrow']);
  const day = Floor.adding('Call the bank tomorrow', table.bots, { due: '2026-12-20' }, ctx);
  assert.deepEqual([day.text, day.due, day.repeat, day.read], ['Call the bank tomorrow', '2026-12-20', null, ''], 'a picked day wins and the words stay in the text');
  const both = Floor.adding('@Bookkeeper invoices every Monday', table.bots, { due: '2026-12-20' }, ctx);
  assert.deepEqual([both.bot, both.text, both.due, both.repeat, both.read], ['bk', 'invoices', '2026-12-20', { every: 'week', days: [1] }, 'every Monday'], 'a picked day and a read rhythm go together');
  const rhythm = Floor.adding('Invoices every Monday', table.bots, { repeat: { every: 'day' } }, ctx);
  assert.deepEqual([rhythm.text, rhythm.repeat, rhythm.read], ['Invoices every Monday', { every: 'day' }, '']);
  const dropped = Floor.adding('Call the bank tomorrow', table.bots, {}, { ...ctx, skip: 'tomorrow' });
  assert.deepEqual([dropped.text, dropped.due, dropped.read], ['Call the bank tomorrow', '', ''], 'dropped words stay plain text');
  const none = Floor.adding('Call the bank', table.bots, { due: '2026-12-20' }, ctx);
  assert.deepEqual([none.due, none.repeat], ['2026-12-20', null]);
});

// Opening When over typed words takes them over (the review of #1972): the day and rhythm that were read become the picks and leave
// the text, so flipping a weekday, "Weekly" and "None" act on them instead of on nothing, and None means no rhythm.
const Todo = require('../public/company-todo.js');

test('When over a typed weekly phrase: a weekday can be flipped, Weekly keeps the day read, and None is no rhythm', () => {
  const ctx = { today: table.today, words };
  const typed = '@Bookkeeper invoices every Monday';
  const t = Floor.takeOver(typed, table.bots, {}, ctx);
  assert.equal(t.input, '@Bookkeeper invoices', 'the words that were read leave the text, the bot stays');
  assert.deepEqual(t.repeat, { every: 'week', days: [1] });
  let pick = { bot: null, due: t.due, repeat: t.repeat };
  pick = { ...pick, repeat: Todo.flipDay(pick.repeat, 2) }; // Tue: flipDay used to be handed null
  assert.deepEqual(Floor.adding(t.input, table.bots, pick, ctx).repeat, { every: 'week', days: [1, 2] });
  assert.deepEqual(Todo.pickRhythm('week', pick.repeat, pick.due), { every: 'week', days: [1, 2] }, 'Weekly while weekly keeps its days');
  pick = { ...pick, repeat: Todo.pickRhythm('', pick.repeat, pick.due) };
  const after = Floor.adding(t.input, table.bots, pick, ctx);
  assert.equal(after.repeat, null, 'None is no rhythm: the words are not there to bring it back');
  assert.equal(after.text, 'invoices');
  assert.deepEqual(Todo.pickRhythm('day', null, ''), { every: 'day' });
  assert.deepEqual(Todo.pickRhythm('week', { every: 'day' }, '2026-12-11'), { every: 'week', days: [5] }, 'another rhythm to Weekly: the due day\'s weekday');
});

test('takeOver: a day read is the due, what was picked stays, and nothing read changes nothing', () => {
  const ctx = { today: table.today, words };
  const day = Floor.takeOver('Call the bank tomorrow', table.bots, { repeat: { every: 'day' } }, ctx);
  assert.deepEqual([day.input, day.due, day.repeat], ['Call the bank', '2026-12-07', { every: 'day' }]);
  const none = Floor.takeOver('Call the bank', table.bots, { due: '2026-12-20' }, ctx);
  assert.deepEqual([none.input, none.due, none.repeat], ['Call the bank', '2026-12-20', null]);
  const hand = Floor.takeOver('Call the bank tomorrow', table.bots, { due: '2026-12-20' }, ctx);
  assert.deepEqual([hand.input, hand.due], ['Call the bank tomorrow', '2026-12-20'], 'a day picked by hand: the words were never read, they stay');
});

// Typing while When is open (the review of #1972): the menu was drawn from the words but its picks were not set, so the first control
// tapped after typing acted on nothing (a weekday threw on a null rhythm, None did nothing). A When control now acts on a pick that took
// the words over first (CompanyFloor.whenChange), whenever they were typed.
test('When is open with an empty field, "Send invoices every Monday" is typed, then the date, a weekday and None are changed', () => {
  const ctx = { today: table.today, words };
  let field = '';
  let pick = { due: '', repeat: null };
  const act = (change) => { const r = Floor.whenChange(field, table.bots, pick, ctx, change); field = r.input; pick = { due: r.due, repeat: r.repeat }; };
  field = 'Send invoices every Monday'; // typed with the menu open: nothing took it over
  assert.equal(pick.repeat, null, 'nothing is picked yet');
  act((d, r) => ({ due: '2026-12-20', repeat: r })); // the date
  assert.equal(field, 'Send invoices', 'the words that were read left the text');
  assert.deepEqual(pick, { due: '2026-12-20', repeat: { every: 'week', days: [1] } }, 'the date is changed and the rhythm the words gave is kept');
  act((d, r) => ({ due: d, repeat: Todo.flipDay(r, 2) })); // a weekday
  assert.deepEqual(pick.repeat, { every: 'week', days: [1, 2] });
  act((d, r) => ({ due: d, repeat: Todo.pickRhythm('', r, d) })); // None
  assert.deepEqual(pick, { due: '2026-12-20', repeat: null }, 'None is no rhythm');
  assert.equal(Floor.adding(field, table.bots, pick, ctx).repeat, null);
});

test('every control of When acts on the taken-over pick, whichever it is: Weekly, a weekday, Every N days', () => {
  const ctx = { today: table.today, words };
  const act = (field, pick, change) => Floor.whenChange(field, table.bots, pick, ctx, change);
  const weekly = act('Send invoices every Monday', { due: '', repeat: null }, (d, r) => ({ due: d, repeat: Todo.pickRhythm('week', r, d) }));
  assert.deepEqual(weekly.repeat, { every: 'week', days: [1] }, 'Weekly keeps the day the words gave');
  const daily = act('Water the plants every day', { due: '', repeat: null }, (d, r) => ({ due: d, repeat: Todo.pickRhythm('day', r, d) }));
  assert.deepEqual([daily.input, daily.repeat], ['Water the plants', { every: 'day' }]);
  const none = act('Send invoices', { due: '', repeat: null }, (d, r) => ({ due: d, repeat: Todo.pickRhythm('', r, d) }));
  assert.deepEqual([none.input, none.repeat], ['Send invoices', null], 'nothing read, nothing picked: None stays none');
  assert.deepEqual(act('Call the bank tomorrow', { due: '', repeat: null }, (d, r) => ({ due: d, repeat: r })).due, '2026-12-07', 'a day read is the due');
  assert.equal(Todo.flipDay(null, 2), null, 'a weekday flipped on no rhythm is no rhythm, not a crash');
  assert.equal(Todo.flipDay({ every: 'day' }, 2).every, 'day', 'and on a rhythm with no weekdays changes nothing');
  assert.equal(Todo.everyN(null, 3), null);
});
