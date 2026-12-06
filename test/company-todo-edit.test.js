// Editing a to-do after it was added (#1882): the rules the web page's inline edit follows, in public/company-todo.js.
// What a change sends (only what differs, never `by`), which quick picks the date chip offers, when the page says that
// a bot starts on the item (ADR 190), and which items stay on screen a moment after a tick ("Done · Undo"). Android's
// ProjectTodo has the same rules (ProjectTodoEditTest). A Monday is 2026-12-07; the days below count from it.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../public/company-todo.js');

const NOW = '2026-12-09'; // a Wednesday
const item = (more = {}) => ({ id: 't1', text: 'Send the numbers', done: false, by: 'you', ...more });

// ---------- what a change sends ----------

test('a change names only the fields that differ', () => {
  const t = item({ bot: 'b1', due: '2026-12-10' });
  assert.deepEqual(T.changes(t, { text: 'Send the numbers', bot: 'b1', due: '2026-12-10' }), {}, 'nothing differs');
  assert.deepEqual(T.changes(t, { text: 'Send the new numbers' }), { text: 'Send the new numbers' });
  assert.deepEqual(T.changes(t, { bot: 'b2' }), { bot: 'b2' });
  assert.deepEqual(T.changes(t, { due: '2026-12-11' }), { due: '2026-12-11' });
});

test('a change never carries `by`, and the text is the trimmed one', () => {
  const sent = T.changes(item(), { text: '  Fix the typo  ', by: 'chief' });
  assert.deepEqual(sent, { text: 'Fix the typo' });
  assert.ok(!('by' in sent));
});

test('an empty text is no change (the server would refuse "Write the task.")', () => {
  assert.deepEqual(T.changes(item(), { text: '   ' }), {});
});

test('the owner is the bot "", and no date is the due ""', () => {
  const t = item({ bot: 'b1', due: '2026-12-10' });
  assert.deepEqual(T.changes(t, { bot: '' }), { bot: '' });
  assert.deepEqual(T.changes(t, { bot: null }), { bot: '' }, 'null is the owner too');
  assert.deepEqual(T.changes(t, { due: '' }), { due: '' });
  assert.deepEqual(T.changes(item(), { bot: '', due: '' }), {}, 'the owner and no date, already');
});

test('a repeat sent is the repeat; stopping it is null; the same repeat is no change', () => {
  const week = { every: 'week', days: [1] };
  assert.deepEqual(T.changes(item(), { repeat: week }), { repeat: week });
  assert.deepEqual(T.changes(item({ repeat: week }), { repeat: null }), { repeat: null });
  assert.deepEqual(T.changes(item({ repeat: week }), { repeat: { every: 'week', days: [1] } }), {});
  assert.deepEqual(T.changes(item(), { repeat: null }), {}, 'it does not repeat');
  assert.deepEqual(T.changes(item({ repeat: week }), { repeat: { every: 'week', days: [1, 4] } }), { repeat: { every: 'week', days: [1, 4] } });
});

test('only an open item can be edited', () => {
  assert.equal(T.editable(item()), true);
  assert.equal(T.editable(item({ done: true })), false);
});

// ---------- the quick picks of the date chip ----------

test('the quick picks are Tomorrow, Next week and No date, with Stop repeating when it repeats', () => {
  const dated = T.quickPicks(item({ due: '2026-12-09' }), NOW);
  assert.deepEqual(dated.map((p) => p.key), ['tomorrow', 'next-week', 'none']);
  const undated = T.quickPicks(item(), NOW);
  assert.deepEqual(undated.map((p) => p.key), ['tomorrow', 'next-week'], 'no date to take away');
  const repeating = T.quickPicks(item({ due: '2026-12-09', repeat: { every: 'day' } }), NOW);
  assert.deepEqual(repeating.map((p) => p.key), ['tomorrow', 'next-week', 'stop']);
});

test('each pick sends one field: Tomorrow the next day, Next week the Monday after today, No date "", Stop null', () => {
  const picks = Object.fromEntries(T.quickPicks(item({ due: '2026-12-09', repeat: { every: 'day' } }), NOW).map((p) => [p.key, p.patch]));
  assert.deepEqual(picks.tomorrow, { due: '2026-12-10' });
  assert.deepEqual(picks['next-week'], { due: '2026-12-14' }, 'the Monday after a Wednesday');
  assert.deepEqual(picks.stop, { repeat: null });
  assert.deepEqual(T.quickPicks(item({ due: '2026-12-09' }), NOW).find((p) => p.key === 'none').patch, { due: '' });
});

test('Next week is a Monday after today, also from a Monday and a Sunday', () => {
  const next = (now) => T.quickPicks(item(), now).find((p) => p.key === 'next-week').patch.due;
  assert.equal(next('2026-12-07'), '2026-12-14', 'from a Monday: a week on');
  assert.equal(next('2026-12-13'), '2026-12-14', 'from a Sunday: the next day');
  assert.equal(next('2026-12-31'), '2027-01-04', 'over the new year');
});

test('a pick that would change nothing is not offered', () => {
  const keys = (t) => T.quickPicks(t, NOW).map((p) => p.key);
  assert.ok(!keys(item({ due: '2026-12-10' })).includes('tomorrow'), 'already tomorrow');
  assert.ok(!keys(item({ due: '2026-12-14' })).includes('next-week'), 'already next Monday');
  assert.ok(!keys(item({ due: '2026-12-10', repeat: { every: 'day' } })).includes('none'), "a repeat's day is its rhythm's: no date means nothing");
});

test('a done item has no picks', () => {
  assert.deepEqual(T.quickPicks(item({ done: true, due: '2026-12-09' }), NOW), []);
});

// ---------- the start line (ADR 190) ----------
// Worked out from the item as it was and as botdot answered it. `answered` stands for botdot's answer to a PUT of `patch`:
// the patch applied, an empty bot or day removed, and whatever settle() moved given as `moved`.
const answered = (t, patch, moved = {}) => {
  const o = { ...t, ...patch, ...moved };
  for (const k of ['bot', 'due']) if (o[k] === '') delete o[k];
  return o;
};
const line = (t, patch, moved) => T.startLine(t, answered(t, patch, moved), NOW);

test('the owner moving an item for a bot to today or earlier says the bot starts on it today', () => {
  const t = item({ bot: 'b1', due: '2026-12-20' });
  assert.equal(line(t, { due: '2026-12-09' }), 'today');
  assert.equal(line(t, { due: '2026-12-08' }), 'today', 'yesterday starts too');
});

test('a later day says the bot starts on that day', () => {
  assert.equal(line(item({ bot: 'b1', due: '2026-12-09' }), { due: '2026-12-11' }), 'later');
});

test('a day before yesterday is not started: no line (the sweep leaves an old list)', () => {
  assert.equal(line(item({ bot: 'b1', due: '2026-12-20' }), { due: '2026-12-07' }), null);
});

test("an item for the owner, an undated one and one the Chief or a bot added start nothing", () => {
  assert.equal(line(item({ due: '2026-12-20' }), { due: '2026-12-09' }), null, 'for the owner');
  assert.equal(line(item({ bot: 'b1', due: '2026-12-09' }), { due: '' }), null, 'No date');
  assert.equal(line(item({ bot: 'b1' }), { text: 'New words' }), null, 'a text change of an undated item');
  assert.equal(line(item({ bot: 'b1', due: '2026-12-20', by: 'chief' }), { due: '2026-12-09' }), null, "the Chief's item");
  assert.equal(line(item({ bot: 'b1', due: '2026-12-20', by: 'bo' }), { due: '2026-12-09' }), null, "a bot's item");
  assert.equal(T.startLine(item({ bot: 'b1', due: '2026-12-20' }), null, NOW), null, 'no item in the answer');
});

test("the owner's own move starts it again, so a reassign of a dated item says so too (#1870: it clears `started`)", () => {
  const t = item({ bot: 'b1', due: '2026-12-09', started: '2026-12-09' });
  assert.equal(line(t, { bot: 'b2' }), 'today');
  assert.equal(line(t, { bot: '' }), null, 'to the owner');
  assert.equal(line(item({ due: '2026-12-09' }), { bot: 'b2' }), 'today', 'from the owner to a bot');
  assert.equal(line(item({ bot: 'b1' }), { bot: 'b2' }), null, 'undated');
});

test('an edit that moves neither the day nor the bot starts nothing', () => {
  const t = item({ bot: 'b1', due: '2026-12-09', started: '2026-12-09' });
  assert.equal(line(t, { text: 'Fix the typo' }), null);
  assert.equal(line(t, { repeat: null }), null);
  assert.equal(line(t, { due: '2026-12-09' }), null, 'the same day');
});

test("a repeat given to an undated item for a bot makes it due today (settle), and the bot starts on it today", () => {
  const t = item({ bot: 'b1' });
  assert.equal(line(t, { repeat: { every: 'day' } }, { due: NOW }), 'today');
  assert.equal(line(item({}), { repeat: { every: 'day' } }, { due: NOW }), null, 'for the owner');
});

test('a weekly or monthly rhythm that moves a dated item onto its own day says the bot starts on that day', () => {
  const t = item({ bot: 'b1', due: '2026-12-09' }); // a Wednesday
  assert.equal(line(t, { repeat: { every: 'week', days: [1] } }, { due: '2026-12-14' }), 'later', 'to the next Monday');
  assert.equal(line(t, { repeat: { every: 'week', days: [3] } }), null, 'the same weekday: the day stays');
  assert.equal(line(t, { repeat: { every: 'month', day: 15 } }, { due: '2026-12-15' }), 'later', 'to the 15th');
});

// ---------- the rhythm the When menu makes ----------

test('a rhythm picked gives its repeat: weekly on the day of the due day (today without one), every 2 days to start', () => {
  assert.equal(T.rhythm('', '2026-12-09'), null);
  assert.deepEqual(T.rhythm('day', ''), { every: 'day' });
  assert.deepEqual(T.rhythm('month', ''), { every: 'month' });
  assert.deepEqual(T.rhythm('days', ''), { every: 'days', n: 2 });
  assert.deepEqual(T.rhythm('week', '2026-12-09'), { every: 'week', days: [3] }, 'a Wednesday');
  assert.deepEqual(T.rhythm('week', '', new Date(2026, 11, 7, 10)), { every: 'week', days: [1] }, "today's weekday without a due day");
});

test('a weekday flips in a weekly repeat and the last one stays; every N days is 2 to 365', () => {
  const r = { every: 'week', days: [1, 4] };
  assert.deepEqual(T.flipDay(r, 4), { every: 'week', days: [1] });
  assert.deepEqual(T.flipDay(r, 2), { every: 'week', days: [1, 4, 2] });
  assert.deepEqual(T.flipDay({ every: 'week', days: [1] }, 1), { every: 'week', days: [1] }, 'the last one stays');
  assert.deepEqual(T.everyN({ every: 'days', n: 2 }, 400), { every: 'days', n: 365 });
  assert.deepEqual(T.everyN({ every: 'days', n: 5 }, 1), { every: 'days', n: 2 });
  assert.deepEqual(T.everyN({ every: 'days', n: 5 }, 'x'), { every: 'days', n: 2 });
});

// ---------- an item ticked stays a moment (Done · Undo) ----------

test('a ticked item in a lingering set stays in All, You or Bots, in the place its day gives it', () => {
  const todos = [
    item({ id: 'a', due: '2026-12-12' }),
    item({ id: 'b', text: 'Just ticked', done: true, doneAt: '2026-12-09T09:00:00Z', due: '2026-12-10', bot: 'b1' }),
    item({ id: 'c', done: true, doneAt: '2026-12-01T10:00:00Z' }),
    item({ id: 'd', text: 'Open for a bot', bot: 'b1' }),
  ];
  const ids = (filter, keep) => T.shown(todos, filter, keep).map((t) => t.id);
  assert.deepEqual(ids('all'), ['a', 'd'], 'without a set the open ones only');
  assert.deepEqual(ids('all', new Set(['b'])), ['b', 'a', 'd']);
  assert.deepEqual(ids('bots', new Set(['b'])), ['b', 'd'], 'it is a bot item');
  assert.deepEqual(ids('you', new Set(['b'])), ['a'], 'not a bot item: not in You');
  assert.deepEqual(ids('done', new Set(['b'])), ['b', 'c'], 'Done lists it as it always does');
});

test('the count by To-do is the open items, a lingering one not among them', () => {
  const shown = T.shown([item({ id: 'a' }), item({ id: 'b', done: true })], 'all', new Set(['b']));
  assert.equal(T.open(shown), 1);
});

test('an item that is not in the set and not open stays gone (a ticked item is not brought back by the filter)', () => {
  assert.deepEqual(T.shown([item({ id: 'x', done: true })], 'all', new Set(['y'])).map((t) => t.id), []);
});
