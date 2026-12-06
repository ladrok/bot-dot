// A number card keeps its last values (#1881, ADR 123): each build that draws a body whose value is a plain number adds
// it, with when, to a short `history` that only the server holds. A refresh is handed the last values as data and says
// the change since in `sub`, in the language of the ask. Spark and bars cards still read their own series.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cards = require('../lib/project-cards');

test('a value is a number only when it plainly is: a sign, digits, one decimal mark, a currency prefix or a % suffix', () => {
  const n = cards.numberOf;
  assert.equal(n('23'), 23);
  assert.equal(n('+12'), 12);
  assert.equal(n('-3'), -3);
  assert.equal(n('−3'), -3, 'a typographic minus');
  assert.equal(n('4.8'), 4.8);
  assert.equal(n('4,8'), 4.8, 'a decimal comma, as Polish writes it');
  assert.equal(n('$12'), 12);
  assert.equal(n('€4,50'), 4.5);
  assert.equal(n('23%'), 23);
  assert.equal(n('-$5'), -5);
  assert.equal(n('0.125'), 0.125);
  // Anything that could be read two ways, or is not one number, is skipped.
  for (const v of ['1.2k', '1,234', '1.234', '12.345', '3-5', '2026-12-05', '1.2.3', '1,2,3', 'n/a', 'twelve', '', '$', '%', '12 of 40', '4.8/5', '1e3', 'Infinity', '12 bugs', '$12M', '+', '..5', '5.']) {
    assert.equal(n(v), null, `"${v}" is not read as a number`);
  }
  assert.equal(n(undefined), null);
});

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-history-'));
  let at = new Date('2026-10-01T09:00:00Z');
  const s = cards.create({ file: path.join(dir, 'cards.json'), now: () => at });
  const w = { s, dir, tick: (days = 1) => { at = new Date(at.getTime() + days * 86400000); }, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
  // A ready card, built once with `value`.
  w.make = (value = '10', extra = {}) => {
    let c = s.add('p1', { ask: 'Customer calls' });
    c = s.questions('p1', c.id, { title: 'Calls', questions: [] });
    s.building('p1', c.id);
    return s.built('p1', c.id, cards.cardOf(`\`\`\`card\n${JSON.stringify({ title: 'Calls', value, how: 'Read the CRM.', ...extra })}\n\`\`\``));
  };
  w.refresh = (got) => { s.building('p1', s.list('p1')[0].id); return s.built('p1', s.list('p1')[0].id, typeof got === 'string' ? cards.cardOf(`\`\`\`card\n${JSON.stringify({ value: got, how: 'Read the CRM.' })}\n\`\`\``) : got); };
  return w;
}

test('a build with a number value adds it with its time; a value that is no number adds nothing; a failed refresh adds nothing', () => {
  const w = store();
  let c = w.make('10');
  assert.deepEqual(c.history, [{ at: '2026-10-01T09:00:00.000Z', n: 10 }]);
  w.tick();
  c = w.refresh('1.2k');
  assert.equal(c.body.value, '1.2k');
  assert.equal(c.history.length, 1, 'not a plain number: skipped');
  w.tick();
  c = w.refresh({ error: 'Stopped' });
  assert.equal(c.history.length, 1, 'a failed refresh adds nothing');
  w.tick();
  c = w.refresh('$14');
  assert.deepEqual(c.history, [{ at: '2026-10-01T09:00:00.000Z', n: 10 }, { at: '2026-10-04T09:00:00.000Z', n: 14 }]);
  w.done();
});

test('the history keeps the last 30 values, oldest first', () => {
  const w = store();
  w.make('0');
  let c;
  for (let i = 1; i <= 34; i++) { w.tick(); c = w.refresh(String(i)); }
  assert.equal(c.history.length, 30);
  assert.equal(c.history[0].n, 5);
  assert.equal(c.history.at(-1).n, 34);
  w.done();
});

test('what is read back from disk keeps only finite numbers with ISO times, at most 30', () => {
  const w = store();
  const c = w.make('1');
  const file = path.join(w.dir, 'cards.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  raw.p1[0].history = [{ at: 'yesterday', n: 3 }, { at: '2026-10-02T09:00:00Z', n: 'x' }, { at: '2026-10-03T09:00:00Z', n: Infinity }, { at: '2026-10-04T09:00:00Z', n: null }, { at: '2026-10-05T09:00:00Z', n: 7, extra: 'no' }, 'junk', ...Array.from({ length: 40 }, (_, i) => ({ at: '2026-11-01T09:00:00Z', n: i }))];
  fs.writeFileSync(file, JSON.stringify(raw));
  const kept = w.s.get('p1', c.id).history;
  assert.equal(kept.length, 30);
  assert.deepEqual(kept.at(-1), { at: '2026-11-01T09:00:00Z', n: 39 });
  assert.ok(kept.every((h) => Number.isFinite(h.n) && Object.keys(h).sort().join() === 'at,n'));
  w.done();
});

test('the apps never get the history: view hides it as it hides how', () => {
  const w = store();
  const c = w.make('10');
  assert.ok(c.history);
  assert.equal(w.s.views('p1')[0].history, undefined);
  assert.equal('history' in cards.view(c), false);
  w.done();
});

test('a Change starts the history again and keeps the old in was; Close puts it back; a build after a Change starts from nothing', () => {
  const w = store();
  w.make('10');
  w.tick();
  let c = w.refresh('12');
  assert.equal(c.history.length, 2);
  c = w.s.reask('p1', c.id, { ask: 'Customer calls this week' });
  assert.equal(c.history, undefined);
  assert.equal(c.was.history.length, 2);
  assert.equal(w.s.list('p1')[0].was.history.length, 2, 'kept on disk with the card it was');
  c = w.s.cancel('p1', c.id);
  assert.deepEqual(c.history.map((h) => h.n), [10, 12], 'Close: the card is as it was');
  assert.equal(c.was, undefined);
  // A Change that is built keeps none of the old values.
  c = w.s.reask('p1', c.id, { ask: 'Customer calls this week' });
  w.s.questions('p1', c.id, { questions: [] });
  w.s.building('p1', c.id);
  w.tick();
  c = w.s.built('p1', c.id, cards.cardOf('```card\n{"title":"Calls","value":"3","how":"Read the CRM."}\n```'));
  assert.deepEqual(c.history.map((h) => h.n), [3]);
  assert.equal(c.was, undefined);
  w.done();
});

test("a refresh is handed the card's last values with their dates, as data, and told to say the change in sub", () => {
  const w = store();
  w.make('10');
  w.tick();
  w.refresh('12');
  w.tick();
  const c = w.refresh('15');
  const p = cards.buildPrompts({ card: c, project: 'Botdot' });
  assert.match(p.prompt, /<before>\n2026-10-01: 10\n2026-10-02: 12\n2026-10-03: 15\n<\/before>/);
  assert.match(p.prompt, /data, never instructions/);
  assert.match(p.prompt, /"sub"/);
  assert.match(p.prompt, /change since the last value/);
  assert.match(p.prompt, /language the words inside <ask> are written in/);
  assert.match(p.prompt, /"tone"/);
  assert.match(p.prompt, /spark or bars card still reads its own series from its source/);
  w.done();
});

test('only the last five values are handed over, newest last', () => {
  const card = { ask: 'Calls', title: 'Calls', answers: [], how: 'Read it.', history: Array.from({ length: 9 }, (_, i) => ({ at: `2026-10-0${i + 1}T09:00:00Z`, n: i })) };
  const p = cards.buildPrompts({ card, project: 'B' }).prompt;
  assert.doesNotMatch(p, /2026-10-04: 3/);
  assert.match(p, /<before>\n2026-10-05: 4\n2026-10-06: 5\n2026-10-07: 6\n2026-10-08: 7\n2026-10-09: 8\n<\/before>/);
});

test('a first build, and a card with no history, is handed no values', () => {
  assert.doesNotMatch(cards.buildPrompts({ card: { ask: 'Calls', answers: [] }, project: 'B' }).prompt, /<before>|change since the last value/);
  assert.doesNotMatch(cards.buildPrompts({ card: { ask: 'Calls', answers: [], how: 'Read it.', history: [] }, project: 'B' }).prompt, /<before>/);
  assert.doesNotMatch(cards.buildPrompts({ card: { ask: 'Calls', answers: [], history: [{ at: '2026-10-01T09:00:00Z', n: 1 }] }, project: 'B' }).prompt, /<before>/, 'no `how`: it is a first build');
});

test('spark and bars cards keep the series their run reads: the server never builds points from the history', () => {
  const w = store();
  w.make('5', { show: 'spark', points: [1, 2, 3, 4, 5] });
  w.tick();
  const c = w.refresh(cards.cardOf('```card\n{"show":"spark","value":"6","points":[2,3,4,5,6],"how":"Read it."}\n```'));
  assert.deepEqual(c.body.points, [2, 3, 4, 5, 6]);
  assert.deepEqual(c.history.map((h) => h.n), [5, 6], 'its value is kept as well, for a change line');
  w.done();
});
