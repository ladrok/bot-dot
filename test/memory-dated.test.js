// A note can carry a date (ADR 289): `on` (a day), `ahead` (how many days before it matters, 0 to 365) and `yearly` (it
// comes back every year). `until`, the day a passing state ends, keeps its one meaning.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { scratchMemory } = require('./memory-helpers');
const { SHARED, SCHEMA_VERSION } = require('../lib/memory');
const { noteLine } = require('../lib/prompt-text');

const at = (day) => ({ clock: () => new Date(`${day}T10:00:00`) }); // "today" for the store: this machine's calendar

test('a note keeps `on`, `ahead` and `yearly`, and says nothing of them when it has none', (t) => {
  const { memory: m } = scratchMemory(t, at('2026-12-06'));
  const n = m.addNote('alpha', 'The passport expires on 14 March 2027.', { on: '2027-03-14', ahead: 90 }).note;
  assert.equal(n.on, '2027-03-14');
  assert.equal(n.ahead, 90);
  assert.equal(n.yearly, undefined, 'not yearly: no word of it');
  const b = m.addNote('alpha', "Anna's birthday is 12 May.", { on: '2026-05-12', ahead: 2, yearly: true }).note;
  assert.deepEqual([b.on, b.ahead, b.yearly], ['2026-05-12', 2, true]);
  const plain = m.addNote('alpha', 'No date on this one.').note;
  assert.equal('on' in plain || 'ahead' in plain || 'yearly' in plain, false);
  assert.equal(m.addNote('alpha', 'A day without how far ahead.', { on: '2027-01-02' }).note.ahead, 0, 'no `ahead` is the day itself');
});

test('the day is a calendar day, `ahead` is 0 to 365, `yearly` needs a day, and a day that has gone needs `yearly`', (t) => {
  const { memory: m } = scratchMemory(t, at('2026-12-06'));
  assert.throws(() => m.addNote('alpha', 'x', { on: '14 March' }), /calendar day/);
  assert.throws(() => m.addNote('alpha', 'x', { on: '2027-02-30' }), /calendar day/);
  assert.throws(() => m.addNote('alpha', 'x', { on: '2026-12-05' }), /past/, 'a day that has gone is no day to be reminded of');
  assert.equal(m.addNote('alpha', 'Today counts.', { on: '2026-12-06' }).note.on, '2026-12-06');
  for (const ahead of [-1, 366, 1.5, 'soon', NaN]) assert.throws(() => m.addNote('alpha', `n${ahead}`, { on: '2027-01-01', ahead }), /0 to 365/, `ahead ${ahead}`);
  assert.equal(m.addNote('alpha', 'Edges: 0.', { on: '2027-01-01', ahead: 0 }).note.ahead, 0);
  assert.equal(m.addNote('alpha', 'Edges: 365.', { on: '2027-01-01', ahead: 365 }).note.ahead, 365);
  assert.equal(m.addNote('alpha', 'A number as text.', { on: '2027-01-01', ahead: '7' }).note.ahead, 7);
  assert.throws(() => m.addNote('alpha', 'No day.', { ahead: 7 }), /"on"/, '`ahead` without a day');
  assert.throws(() => m.addNote('alpha', 'No day, yearly.', { yearly: true }), /"on"/, '`yearly` without a day');
  const born = m.addNote('alpha', 'Anna was born on 12 May 1990.', { on: '1990-05-12', ahead: 2, yearly: true }).note;
  assert.equal(born.on, '1990-05-12', 'a yearly note may name the first year it was');
  assert.equal(m.notesOf('alpha').length, 5, 'a refused date saves nothing');
});

test('`until` keeps its one meaning: a note with `until` and no `on` is a passing state, removed the day after', (t) => {
  let day = '2026-12-06';
  const { memory: m } = scratchMemory(t, { clock: () => new Date(`${day}T10:00:00`) });
  const n = m.addNote('alpha', 'In Berlin this week.', { until: '2026-12-08' }).note;
  assert.equal(n.until, '2026-12-08');
  assert.equal(n.on, undefined);
  const dated = m.addNote('alpha', 'The passport expires on 8 December.', { on: '2026-12-08', ahead: 7 }).note;
  assert.equal(dated.until, undefined, 'a date is no end');
  day = '2026-12-09';
  assert.equal(m.endPast(), 1, 'the passing state is removed');
  assert.deepEqual(m.notesOf('alpha').map((x) => x.id), [dated.id], 'the dated note is not: `on` removes nothing');
});

test('a change takes a new day, how far ahead and yearly; left out they stay, "" takes the day (and what hangs on it) away', (t) => {
  const { memory: m } = scratchMemory(t, at('2026-12-06'));
  const id = m.addNote('alpha', 'The passport expires on 14 March 2027.', { on: '2027-03-14', ahead: 90 }).note.id;
  const keep = m.changeNote('alpha', id, 'Passport: expires 14 March 2027.').note;
  assert.deepEqual([keep.on, keep.ahead], ['2027-03-14', 90], 'left out, they stay');
  const moved = m.changeNote('alpha', id, 'Passport: expires 14 March 2027.', { on: '2027-03-15' }).note;
  assert.deepEqual([moved.on, moved.ahead], ['2027-03-15', 90], 'a new day keeps how far ahead');
  assert.equal(m.changeNote('alpha', id, 'Passport: expires 14 March 2027.', { ahead: 30 }).note.ahead, 30);
  assert.equal(m.changeNote('alpha', id, 'Passport: expires 14 March 2027.', { yearly: true }).note.yearly, true);
  assert.equal(m.changeNote('alpha', id, 'Passport: expires 14 March 2027.', { yearly: false }).note.yearly, undefined, 'false takes it away');
  assert.equal(m.changeNote('alpha', id, 'Passport: expires 14 March 2027.', { on: '2027-03-15', yearly: true }).unchanged, undefined);
  assert.deepEqual(m.changeNote('alpha', id, 'Passport: expires 14 March 2027.', { on: '2027-03-15', ahead: 30, yearly: true }).unchanged, true, 'nothing differs: nothing changed');
  const none = m.changeNote('alpha', id, 'Passport: expires 14 March 2027.', { on: '' }).note;
  assert.equal(none.on, undefined);
  assert.equal(none.ahead, undefined, 'no day, nothing to be ahead of');
  assert.equal(none.yearly, undefined);
  assert.throws(() => m.changeNote('alpha', id, 'x', { ahead: 3 }), /"on"/, 'a note with no day cannot be ahead');
  assert.throws(() => m.changeNote('alpha', id, 'x', { on: '2026-01-01' }), /past/);
  assert.equal(m.notesOf('alpha')[0].on, undefined);
});

test('the earlier version of a note keeps its date, and bringing it back brings the date back', (t) => {
  const { memory: m } = scratchMemory(t, at('2026-12-06'));
  const id = m.addNote('alpha', 'Anna: birthday 12 May.', { on: '2026-05-12', ahead: 2, yearly: true }).note.id;
  m.changeNote('alpha', id, 'Anna: birthday 12 May.', { on: '', reason: 'wrong' });
  const old = m.history(id)[0];
  assert.deepEqual([old.on, old.ahead, old.yearly], ['2026-05-12', 2, true]);
  const back = m.restore(old.vid, { by: 'you' });
  assert.deepEqual([back.on, back.ahead, back.yearly], ['2026-05-12', 2, true]);
  // A removed note comes back with its date.
  m.removeNote('alpha', id, { by: 'you' });
  const again = m.restoreNote(m.removedNote(id).vid, { by: 'you' }).note;
  assert.deepEqual([again.on, again.ahead, again.yearly], ['2026-05-12', 2, true]);
});

test('the same sentence said again with a date gives a note without one its date', (t) => {
  const { memory: m } = scratchMemory(t, at('2026-12-06'));
  const first = m.addNote('alpha', "Anna's birthday is 12 May.").note;
  const again = m.addNote('alpha', "Anna's birthday is 12 May.", { on: '2027-05-12', ahead: 2, yearly: true });
  assert.equal(again.duplicate, true);
  assert.equal(again.note.id, first.id);
  assert.deepEqual([again.note.on, again.note.ahead, again.note.yearly], ['2027-05-12', 2, true]);
});

test('a waiting change keeps the date it would save', (t) => {
  const { memory: m } = scratchMemory(t, at('2026-12-06'));
  const p = m.propose({ action: 'add', owner: SHARED, text: 'Shared, after outside content.', source: 'outside', on: '2027-03-14', ahead: 90, yearly: true });
  assert.deepEqual([p.on, p.ahead, p.yearly], ['2027-03-14', 90, true]);
  assert.deepEqual((({ on, ahead, yearly }) => [on, ahead, yearly])(m.settle(p.id, true).note), ['2027-03-14', 90, true]);
  const n = m.addNote(SHARED, 'A shared note to change.', { on: '2027-01-01', ahead: 5 }).note;
  const e = m.propose({ action: 'edit', owner: SHARED, noteId: n.id, text: 'A shared note, changed.', ahead: 10, guarded: true });
  assert.equal(e.on, undefined, 'only what it changes');
  const done = m.settle(e.id, true).note;
  assert.deepEqual([done.on, done.ahead], ['2027-01-01', 10]);
  assert.throws(() => m.propose({ action: 'add', owner: SHARED, text: 'x', on: 'tomorrow' }), /calendar day/);
});

test('a waiting change whose day went by while it waited is saved without the day', (t) => {
  let day = '2026-12-06';
  const { memory: m } = scratchMemory(t, { clock: () => new Date(`${day}T10:00:00`) });
  const p = m.propose({ action: 'add', owner: SHARED, text: 'Waited for the owner.', source: 'outside', on: '2026-12-07', ahead: 3 });
  day = '2026-12-10';
  const note = m.settle(p.id, true).note;
  assert.equal(note.on, undefined);
  assert.equal(note.ahead, undefined);
});

test('dated(): the notes that carry a day, of every owner, and no removed, forgotten or ended one', (t) => {
  const { memory: m } = scratchMemory(t, at('2026-12-06'));
  const mine = m.addNote('alpha', 'Mine.', { on: '2027-01-01', ahead: 1 }).note;
  const shared = m.addNote(SHARED, 'Shared.', { on: '2027-01-02' }).note;
  const chiefs = m.addNote('chief', "The Chief's own.", { on: '2027-01-03' }).note;
  m.addNote('alpha', 'No date.');
  const removed = m.addNote('alpha', 'To remove.', { on: '2027-01-04' }).note;
  const forgotten = m.addNote('alpha', 'To forget.', { on: '2027-01-05' }).note;
  assert.deepEqual(m.dated().map((n) => n.id).sort(), [mine.id, shared.id, chiefs.id, removed.id, forgotten.id].sort());
  m.removeNote('alpha', removed.id, { by: 'you' });
  m.erase({ notes: [forgotten.id] });
  assert.deepEqual(m.dated().map((n) => n.id).sort(), [mine.id, shared.id, chiefs.id].sort());
});

test("a note's line in a prompt shows its day, as it shows `until`", (t) => {
  const { memory: m } = scratchMemory(t, at('2026-12-06'));
  const n = m.addNote('alpha', 'The passport expires.', { on: '2027-03-14', ahead: 90 }).note;
  assert.match(noteLine(n), /, on 2027-03-14\) The passport expires\.$/);
  const y = m.addNote('alpha', 'Birthday.', { on: '2027-05-12', yearly: true }).note;
  assert.match(noteLine(y), /, on 2027-05-12, yearly\) Birthday\.$/);
  const u = m.addNote('alpha', 'Berlin.', { until: '2026-12-10' }).note;
  assert.match(noteLine(u), /, until 2026-12-10\) Berlin\.$/);
  assert.doesNotMatch(noteLine({ id: 'x', text: 't', on: 'not a day', source: 'bot' }), /on not a day/, 'only a day is printed');
  // The pinned block a run is handed carries it too.
  assert.match(m.forPrompt('alpha').text, /on 2027-03-14\) The passport expires\./);
});

test('a note whose line is as long as can be still fits the pinned block with its day', (t) => {
  const { memory: m } = scratchMemory(t, { ...at('2026-12-06'), pinChars: 30 * 400 });
  const topic = 'x'.repeat(40);
  for (let i = 0; i < 30; i++) m.addNote('alpha', `${String(i).padStart(2, '0')}${'y'.repeat(398)}`, { topic, on: '2027-03-14', ahead: 365, yearly: true, until: '2027-12-31', source: 'outside' });
  assert.equal(m.forPrompt('alpha').ids.length, 30, 'the day does not push a note out of the block');
});

test('the date is three columns of notes, note_versions and pending, added to a database from before without losing a note', (t) => {
  const { memory, dir } = scratchMemory(t, at('2026-12-06'));
  memory.addNote('alpha', 'A note from before.', { until: '2026-12-31' });
  memory.setSemanticSettings({ enabled: false });
  const db = new DatabaseSync(path.join(dir, 'memory.db'));
  for (const table of ['notes', 'note_versions', 'pending']) for (const c of ['on_day', 'ahead', 'yearly']) db.exec(`ALTER TABLE ${table} DROP COLUMN ${c}`);
  db.exec("DELETE FROM meta WHERE key = 'schema_version'");
  db.close();
  const m = require('../lib/memory').create(dir, at('2026-12-06'));
  assert.equal(m.getMeta('schema_version'), SCHEMA_VERSION);
  assert.ok(Number(SCHEMA_VERSION) >= 7, 'the version moved on for the new columns');
  const columns = (table) => new DatabaseSync(path.join(dir, 'memory.db'), { readOnly: true }).prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  for (const table of ['notes', 'note_versions', 'pending']) for (const c of ['on_day', 'ahead', 'yearly']) assert.equal(columns(table).filter((x) => x === c).length, 1, `${table}.${c}`);
  const kept = m.notesOf('alpha');
  assert.equal(kept.length, 1, 'the note stays');
  assert.equal(kept[0].until, '2026-12-31');
  assert.equal(m.addNote('alpha', 'After the upgrade.', { on: '2027-01-01', ahead: 3 }).note.on, '2027-01-01');
  m.setSemanticSettings({ enabled: false });
});

test('a note with a day that leaves or changes tells the agenda at once: removed, ended, forgotten, reworded, its bot deleted', (t) => {
  const { memory: m } = scratchMemory(t, at('2026-12-06'));
  let told = 0;
  m.setOnDated(() => { told++; });
  const dated = (text, o = {}) => m.addNote('alpha', text, { on: '2027-03-14', ahead: 7, ...o }).note;
  m.addNote('alpha', 'No day on this one.');
  assert.equal(told, 0, 'a new note is no change: the next look reads it');
  const plain = m.addNote('alpha', 'Another note, no day.').note;
  m.removeNote('alpha', plain.id);
  m.editNote('alpha', m.addNote('alpha', 'A third note, no day.').note.id, 'A third note, reworded.');
  assert.equal(told, 0, 'a note without a day tells nobody');

  const a = dated('Passport A.');
  m.removeNote('alpha', a.id);
  assert.equal(told, 1, 'removed');
  const b = dated('Passport B.');
  m.editNote('alpha', b.id, 'Passport B, reworded.');
  assert.equal(told, 2, 'reworded');
  m.editNote('alpha', b.id, 'Passport B, reworded.', { on: '' });
  assert.equal(told, 3, 'its day taken away');
  m.editNote('alpha', b.id, 'Passport B, reworded.', { on: '' });
  assert.equal(told, 3, 'a change that changes nothing tells nobody');

  const c = dated('Passport C.');
  m.erase({ notes: [c.id] });
  assert.equal(told, 4, 'forgotten for good');
  m.erase({ notes: ['nosuch'] });
  assert.equal(told, 4, 'a forget of nothing tells nobody');

  dated('Passport D.');
  m.removeOwner('alpha');
  assert.equal(told, 5, 'its bot deleted');
});

test('a dated note that ends with its passing state tells the agenda once, after all of them are gone, and the hook may read the notes', (t) => {
  const clock = { day: '2026-12-06' };
  const { memory: m } = scratchMemory(t, { clock: () => new Date(`${clock.day}T10:00:00`) });
  m.addNote('alpha', 'Passport E.', { on: '2027-03-14', ahead: 7, until: '2026-12-07' });
  m.addNote('alpha', 'Passport F.', { on: '2027-03-15', ahead: 7, until: '2026-12-07' });
  m.addNote('alpha', 'Passport G, stays.', { on: '2027-03-16', ahead: 7 });
  const seen = [];
  m.setOnDated(() => seen.push(m.dated().map((n) => n.text))); // the hook reads the table endPast is clearing
  clock.day = '2026-12-09';
  assert.deepEqual(m.dated().map((n) => n.text), ['Passport G, stays.']);
  assert.deepEqual(seen, [['Passport G, stays.']], 'told once, and what it read was already settled');
});

test('the same sentence said again with another day never changes a day the note has, nor its ahead and yearly', (t) => {
  const { memory: m } = scratchMemory(t, at('2026-12-06'));
  const first = m.addNote('alpha', "Anna's birthday is 12 May.", { on: '2026-05-12', ahead: 2, yearly: true }).note;
  const again = m.addNote('alpha', "Anna's birthday is 12 May.", { on: '2027-05-12' });
  assert.equal(again.duplicate, true);
  assert.deepEqual([again.note.on, again.note.ahead, again.note.yearly], ['2026-05-12', 2, true], 'a yearly birthday stays yearly, with its days ahead');
  const other = m.addNote('alpha', "Anna's birthday is 12 May.", { on: '2027-06-01', ahead: 30, yearly: false });
  assert.deepEqual([other.note.on, other.note.ahead, other.note.yearly], ['2026-05-12', 2, true]);
  assert.equal(m.history(first.id).length, 0, 'nothing was changed, so no version');
});
