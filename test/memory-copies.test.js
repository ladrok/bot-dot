// What is erased in memory.db leaves the copies of the old memory files too (data/learning/before-memory-db,
// lib/memory-copies.js), and a deleted bot's files go whole; the rest of each copy stays (#2568, ADR 016).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fork } = require('child_process');
const { once } = require('events');
const { DatabaseSync } = require('node:sqlite');
const { scratchMemory, daysAgo } = require('./memory-helpers');

// This file as a child process: forgets a note and is killed at the first call of `call` on a path that has `at` in it.
if (process.argv[2] === 'stop') {
  const [, , , dir, id, call, at] = process.argv;
  const memory = require('../lib/memory').create(dir);
  const real = fs[call];
  fs[call] = (...args) => { if (String(args[0]).includes(at)) process.kill(process.pid, 'SIGKILL'); return real(...args); };
  memory.erase({ notes: [id] });
} else {
  const note = (id, text, more = {}) => ({ id, text, at: daysAgo(90), by: 'bot', runId: `run-${id}`, ...more });
  const HISTORY = [{ id: 'h1', field: 'prompt', before: 'a', after: 'b', at: daysAgo(90) }];
  const OLD = {
    alpha: { memory: [note('a1', 'The SECRET is under the mat'), note('a2', 'Reports go out on Friday')], history: HISTORY },
    beta: { memory: [note('b1', 'The boat is called Juniper')], history: [] },
  };
  const logged = (t) => {
    const lines = [];
    for (const k of ['log', 'warn', 'error']) t.mock.method(console, k, (...a) => { lines.push(a.join(' ')); });
    t.after(() => assert.doesNotMatch(lines.join('\n'), /SECRET/, 'no text of a note in the log'));
    return lines;
  };
  // A store with the old files beside it, moved in unless `move` is false.
  function store(t, old = OLD, { move = true, ...options } = {}) {
    const log = logged(t);
    const { memory, dir } = scratchMemory(t, options);
    const learning = path.join(dir, 'learning');
    const copies = path.join(learning, 'before-memory-db');
    fs.mkdirSync(learning);
    for (const [bot, d] of Object.entries(old)) fs.writeFileSync(path.join(learning, `${bot}.json`), JSON.stringify(d));
    if (move) memory.migrateFrom(learning);
    const copy = (f) => JSON.parse(fs.readFileSync(path.join(copies, f), 'utf8'));
    return {
      memory, dir, learning, copies, log, copy,
      ids: (f) => copy(f).memory.map((n) => n.id),
      sql: (text) => { const db = new DatabaseSync(path.join(dir, 'memory.db')); try { db.exec(text); } finally { db.close(); } },
      again: (more = {}) => { const m = scratchMemory(t, { ...options, ...more }, dir).memory; m.migrateFrom(learning); return m; }, // a second start
    };
  }
  // Everything under data/learning that holds `word`.
  const holding = (dir, word) => fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(dir, f)).isFile() && fs.readFileSync(path.join(dir, f), 'utf8').includes(word)).sort();
  const NOT_CLEARED = "DELETE FROM meta WHERE key = 'learning_copies_cleared'"; // as a store from before this code

  test('a forgotten note leaves its copy, and the rest of the copy stays', (t) => {
    const s = store(t);
    assert.deepEqual(holding(s.learning, 'SECRET'), ['before-memory-db/alpha.json']);
    s.memory.erase({ notes: ['a1'] });
    assert.deepEqual(holding(s.learning, 'SECRET'), []);
    assert.deepEqual(s.copy('alpha.json'), { memory: [OLD.alpha.memory[1]], history: HISTORY });
    assert.deepEqual(s.copy('beta.json'), OLD.beta);
    assert.equal(fs.statSync(path.join(s.copies, 'alpha.json')).mode & 0o777, 0o600);
    assert.deepEqual(s.again().notesOf('alpha').map((n) => n.id), ['a2'], 'and it does not come back at the next start');
  });

  test("the owner's yes to a forget that waited, and a forget of a removed note, reach the copy too", (t) => {
    const s = store(t);
    s.memory.removeNote('alpha', 'a2', { by: 'you' });
    assert.deepEqual(s.ids('alpha.json'), ['a1', 'a2'], 'a removed note can be brought back: its copy stays');
    const p = s.memory.propose({ action: 'erase', owner: 'alpha', notes: ['a1', 'a2'], botId: 'alpha' });
    s.memory.settle(p.id, true);
    assert.deepEqual(s.ids('alpha.json'), []);
  });

  test('a removed note leaves its copy when it is purged after 30 days, and so does the text a note had before a change', (t) => {
    const s = store(t);
    s.memory.removeNote('alpha', 'a1', { by: 'you' });
    s.memory.editNote('beta', 'b1', 'The boat is called Rowan');
    s.memory.prune({ at: new Date(Date.now() + 29 * 864e5) });
    assert.deepEqual([s.ids('alpha.json'), s.ids('beta.json')], [['a1', 'a2'], ['b1']]);
    s.memory.prune({ at: new Date(Date.now() + 31 * 864e5) });
    assert.deepEqual([s.ids('alpha.json'), s.ids('beta.json')], [['a2'], []]);
    assert.equal(s.memory.getNote('b1').text, 'The boat is called Rowan');
  });

  test('a purge leaves the copy of a note whose text was changed and put back', (t) => {
    const s = store(t);
    s.memory.editNote('beta', 'b1', 'The boat is called Rowan');
    s.memory.editNote('beta', 'b1', 'The boat is called Juniper');
    s.memory.prune({ at: new Date(Date.now() + 31 * 864e5) });
    assert.deepEqual(s.ids('beta.json'), ['b1']);
  });

  test('two notes that had one id: only the forgotten one goes, whichever id it got', (t) => {
    const s = store(t, { alpha: { memory: [note('same', 'One'), note('same', 'SECRET two')] }, beta: { memory: [note('same', 'Three')] } });
    s.memory.erase({ notes: [s.memory.notesOf('alpha').find((n) => n.text === 'SECRET two').id] });
    assert.deepEqual(s.copy('alpha.json').memory.map((n) => n.text), ['One']);
    s.memory.erase({ notes: ['same'] });
    assert.deepEqual([s.copy('alpha.json').memory, s.copy('beta.json').memory.map((n) => n.text)], [[], ['Three']]);
  });

  // Stopped as the new copy is written, and as it takes the old one's place.
  for (const [when, call] of [['is written', 'writeFileSync'], ['takes its place', 'renameSync']]) {
    test(`a forget stopped as the new copy ${when} leaves the old copy whole, and the next start completes it`, async (t) => {
      const s = store(t);
      const c = fork(__filename, ['stop', s.dir, 'a1', call, 'before-memory-db/alpha']);
      t.after(() => c.kill('SIGKILL'));
      assert.equal((await once(c, 'exit'))[1], 'SIGKILL');
      assert.deepEqual(s.copy('alpha.json'), OLD.alpha);
      const m = s.again();
      assert.deepEqual([holding(s.learning, 'SECRET'), s.ids('alpha.json'), m.getNote('a1')], [[], ['a2'], undefined]);
      assert.deepEqual(fs.readdirSync(s.copies).sort(), ['alpha.json', 'beta.json'], 'and no unfinished file');
    });
  }

  for (const [what, call, code] of [['cannot be written', 'writeFileSync', 'ENOSPC'], ['cannot be read', 'readFileSync', 'EIO']]) {
    test(`a copy that ${what} does not stop a forget or a purge; it is said in the log and done by the next start`, (t) => {
      const s = store(t);
      s.memory.removeNote('beta', 'b1', { by: 'you' });
      const real = fs[call];
      const broken = t.mock.method(fs, call, (f, ...rest) => { if (String(f).includes('before-memory-db')) throw Object.assign(new Error(code), { code }); return real(f, ...rest); });
      assert.deepEqual(s.memory.erase({ notes: ['a1'] }).erased, ['a1']);
      s.memory.prune({ at: new Date(Date.now() + 31 * 864e5) });
      for (const f of ['alpha', 'beta']) assert.ok(s.log.some((l) => l.includes(`before-memory-db/${f}.json is left as it is`) && l.includes(code)), s.log.join('\n'));
      s.again();
      broken.mock.restore();
      assert.deepEqual([s.copy('alpha.json'), s.copy('beta.json')], [OLD.alpha, OLD.beta]);
      s.again();
      assert.deepEqual([s.ids('alpha.json'), s.ids('beta.json')], [['a2'], []]);
      assert.equal(s.memory.getMeta('learning_copies_to_clear'), '[]');
    });
  }

  test('what a copy could not lose then is known again without its id, and nothing written down holds the sentence', (t) => {
    const alpha = { memory: [{ text: 'The SECRET is under the mat', at: daysAgo(90), by: 'bot' }, note('a2', 'Reports go out on Friday')], history: [] };
    const s = store(t, { alpha });
    const real = fs.readFileSync;
    const broken = t.mock.method(fs, 'readFileSync', (f, ...rest) => { if (String(f).includes('before-memory-db')) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return real(f, ...rest); });
    s.memory.erase({ notes: [s.memory.notesOf('alpha').find((n) => /SECRET/.test(n.text)).id] });
    broken.mock.restore();
    assert.match(s.memory.getMeta('learning_copies_to_clear'), /"mark":"[0-9a-f]{64}"/);
    assert.doesNotMatch(s.memory.getMeta('learning_copies_to_clear'), /secret/i);
    s.again();
    assert.deepEqual([s.ids('alpha.json'), s.memory.getMeta('learning_copies_to_clear')], [['a2'], '[]']);
  });

  test('an unfinished write goes at the next start, in data/learning once it is a minute old, and one that cannot go stops nothing', (t) => {
    const s = store(t);
    s.memory.removeNote('alpha', 'a1');
    for (const f of ['before-memory-db/beta.json.tmp', 'alpha.json.77.tmp', 'beta.json.78.tmp']) fs.writeFileSync(path.join(s.learning, f), 'SECRET');
    fs.utimesSync(path.join(s.learning, 'alpha.json.77.tmp'), new Date(daysAgo(1)), new Date(daysAgo(1)));
    s.sql(`${NOT_CLEARED}; INSERT INTO forgotten_notes (note_id) VALUES ('b1'); DELETE FROM notes WHERE id = 'b1'`);
    const real = fs.rmSync;
    const broken = t.mock.method(fs, 'rmSync', (f, ...rest) => { if (String(f).endsWith('beta.json.tmp') && !s.done) { s.done = true; throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } return real(f, ...rest); });
    s.again();
    broken.mock.restore();
    assert.deepEqual(s.ids('beta.json'), []);
    assert.ok(s.log.some((l) => /beta\.json\.tmp is left as it is.*EACCES/.test(l)), s.log.join('\n'));
    s.again();
    assert.deepEqual(fs.readdirSync(s.learning, { recursive: true }).map(String).filter((f) => f.endsWith('.tmp')), ['beta.json.78.tmp']);
  });

  // ---------- what was erased before this code ----------

  test('what was forgotten before leaves the copies once at the next start, by the ids alone; what cannot be told stays and is said', (t) => {
    const alpha = { memory: [note('a1', 'The SECRET is under the mat'), note('a2', 'Reports go out on Friday'), note('a3', 'Purged long ago'), note('a4', 'A first text')], history: HISTORY };
    const s = store(t, { alpha, beta: OLD.beta });
    const before = fs.readFileSync(path.join(s.copies, 'alpha.json'));
    s.memory.editNote('alpha', 'a4', 'A second text');
    s.memory.erase({ notes: ['a1'] });
    s.memory.removeNote('alpha', 'a3');
    // As the code before this left it: the copy whole, no owner beside the forgotten id, two versions purged.
    s.sql(`${NOT_CLEARED}; UPDATE forgotten_notes SET owner = NULL; DELETE FROM note_versions`);
    fs.writeFileSync(path.join(s.copies, 'alpha.json'), before);
    fs.writeFileSync(path.join(s.copies, 'alpha.json.2'), before);
    fs.writeFileSync(path.join(s.copies, 'gamma.json'), '{"memory":[{"text": SECRET}]}');
    fs.writeFileSync(path.join(s.copies, 'beta.json.tmp'), '{"memory":[{"text": "SECRET');
    s.again();
    for (const f of ['alpha.json', 'alpha.json.2']) assert.deepEqual(s.copy(f), { memory: [alpha.memory[1], alpha.memory[2]], history: HISTORY });
    assert.deepEqual(s.copy('beta.json'), OLD.beta);
    assert.deepEqual(holding(s.learning, 'SECRET'), ['before-memory-db/gamma.json'], 'a damaged copy is left');
    assert.ok(s.log.some((l) => /gamma\.json is left as it is.*no JSON/.test(l)), s.log.join('\n'));
    assert.ok(s.log.some((l) => /alpha\.json keeps 1 of its notes that is not in memory/.test(l)), s.log.join('\n'));
    const lines = s.log.length;
    s.again();
    assert.equal(s.log.length, lines, 'once: a second start says and changes nothing');
  });

  test('an id that was forgotten before and stands in the copies of two bots is left in both, and said', (t) => {
    const s = store(t, { alpha: { memory: [note('same', 'One')] }, beta: { memory: [note('same', 'Two')] } });
    const before = ['alpha.json', 'beta.json'].map((f) => [f, fs.readFileSync(path.join(s.copies, f))]);
    s.memory.erase({ notes: ['same'] });
    s.sql(`${NOT_CLEARED}; UPDATE forgotten_notes SET owner = NULL`);
    for (const [f, bytes] of before) fs.writeFileSync(path.join(s.copies, f), bytes);
    s.again();
    assert.deepEqual([s.ids('alpha.json'), s.ids('beta.json')], [['same'], ['same']]);
    assert.ok(s.log.some((l) => /alpha\.json keeps 1 of its notes/.test(l)), s.log.join('\n'));
  });

  test('the first clearing takes the same sentence under another id, and leaves an id that says two things in two copies', (t) => {
    const s = store(t, { alpha: { memory: [note('a1', 'One SECRET'), note('a2', 'one secret.'), note('a3', 'Kept')] } });
    s.sql(`${NOT_CLEARED}; INSERT INTO forgotten_notes (note_id) VALUES ('a1'); DELETE FROM notes WHERE id = 'a1'`);
    fs.writeFileSync(path.join(s.copies, 'alpha.json.2'), JSON.stringify({ memory: [note('a3', 'Never came in')] }));
    s.again();
    assert.deepEqual([s.ids('alpha.json'), s.ids('alpha.json.2')], [['a3'], ['a3']]);
    assert.ok(s.log.some((l) => /alpha\.json\.2 is left as it is.*1 of its notes cannot be told apart/.test(l)), s.log.join('\n'));
  });

  test('an id forgotten before that a damaged copy of another bot has too is left', (t) => {
    const s = store(t, { beta: { memory: [note('same', 'Two')] } });
    s.sql(`${NOT_CLEARED}; INSERT INTO forgotten_notes (note_id) VALUES ('same'); DELETE FROM notes`);
    fs.writeFileSync(path.join(s.copies, 'alpha.json'), '{"memory":[{"id":"same","text":"SEC');
    s.again();
    assert.deepEqual(s.ids('beta.json'), ['same']);
    fs.writeFileSync(path.join(s.copies, 'alpha.json'), '{"memory":[{"id":"other","text":"SEC');
    s.sql(NOT_CLEARED);
    s.again();
    assert.deepEqual(s.ids('beta.json'), []);
  });

  // ---------- old files whose notes are not moved, or whose list is still in them ----------

  test('a file that is not moved yet keeps its notes through a forget and a purge, but not the forgotten sentence', (t) => {
    const s = store(t, OLD, { move: false });
    const real = fs.readFileSync;
    const broken = t.mock.method(fs, 'readFileSync', (f, ...rest) => { if (String(f).endsWith('learning/alpha.json')) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return real(f, ...rest); });
    s.memory.migrateFrom(s.learning);
    broken.mock.restore();
    const said = s.memory.addNote('alpha', 'The SECRET is under the mat').note;
    const removed = s.memory.addNote('alpha', 'Reports go out on Friday').note;
    s.memory.removeNote('alpha', removed.id);
    s.memory.prune({ at: new Date(Date.now() + 31 * 864e5) });
    s.memory.erase({ notes: [said.id] });
    assert.deepEqual(holding(s.learning, 'SECRET'), []);
    const m = s.again();
    assert.deepEqual(m.notesOf('alpha').map((n) => n.id), ['a2']);
    assert.deepEqual(s.copy('alpha.json'), { memory: [OLD.alpha.memory[1]], history: HISTORY });
  });

  test('a sentence forgotten while the old file that holds it cannot be read does not come in when it can', (t) => {
    const s = store(t, OLD, { move: false });
    const real = fs.readFileSync;
    const broken = t.mock.method(fs, 'readFileSync', (f, ...rest) => { if (String(f).endsWith('learning/alpha.json')) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return real(f, ...rest); });
    s.memory.migrateFrom(s.learning);
    s.memory.erase({ notes: [s.memory.addNote('alpha', 'the SECRET is under the mat.').note.id] });
    s.again();
    broken.mock.restore();
    assert.deepEqual(holding(s.learning, 'SECRET'), ['alpha.json']);
    const m = s.again();
    assert.deepEqual([m.notesOf('alpha').map((n) => n.id), holding(s.learning, 'SECRET'), s.ids('alpha.json')], [['a2'], [], ['a2']]);
    assert.equal(m.getMeta('learning_unmoved_forgotten'), '[]');
  });

  test('a mark made in an erase that was undone still tells the sentence after the next one', (t) => {
    const s = store(t, OLD, { move: false });
    const real = fs.readFileSync;
    const broken = t.mock.method(fs, 'readFileSync', (f, ...rest) => { if (String(f).endsWith('learning/alpha.json')) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return real(f, ...rest); });
    s.memory.migrateFrom(s.learning);
    const { id } = s.memory.addNote('alpha', 'The SECRET is under the mat', { runId: 'r1' }).note;
    s.sql("CREATE TRIGGER stop BEFORE INSERT ON left_out BEGIN SELECT RAISE(ABORT, 'stopped'); END"); // after the files, before the commit
    assert.throws(() => s.memory.erase({ notes: [id] }), /stopped/);
    s.sql('DROP TRIGGER stop');
    s.memory.erase({ notes: [id] });
    broken.mock.restore();
    assert.deepEqual(s.again().notesOf('alpha').map((n) => n.id), ['a2']);
  });

  test('a note that is moved and whose old file still has its list is forgotten there too', (t) => {
    const s = store(t);
    fs.writeFileSync(path.join(s.learning, 'alpha.json'), JSON.stringify(OLD.alpha));
    s.memory.setMeta('learning_to_strip', '["alpha.json"]');
    s.memory.erase({ notes: ['a1'] });
    assert.deepEqual(holding(s.learning, 'SECRET'), []);
    assert.deepEqual(s.again().notesOf('alpha').map((n) => n.id), ['a2']);
  });

  test('a forgotten note in a file that is moved later does not come back; another bot\'s with its id does', (t) => {
    const s = store(t, { gamma: { memory: [note('c1', 'Other')] } });
    for (const id of ['a1', 'b1', 'x']) s.memory.addNote('alpha', `Text of ${id}`, { id });
    s.memory.erase({ notes: ['a1', 'b1', 'x'] });
    s.sql("UPDATE forgotten_notes SET owner = NULL WHERE note_id = 'x'");
    const alpha = { ...OLD.alpha, memory: [...OLD.alpha.memory, note('x', 'Nobody knows whose')] };
    fs.writeFileSync(path.join(s.learning, 'alpha.json'), JSON.stringify(alpha));
    fs.writeFileSync(path.join(s.learning, 'beta.json'), JSON.stringify(OLD.beta));
    s.memory.setMeta('learning_unread', '["alpha.json","beta.json"]');
    const m = s.again();
    assert.deepEqual(m.notesOf('alpha').map((n) => n.text).sort(), ['Nobody knows whose', 'Reports go out on Friday']);
    const [b] = m.notesOf('beta');
    assert.ok(b.text === OLD.beta.memory[0].text && b.id !== 'b1', 'it is saved, under an id of its own');
    assert.deepEqual([holding(s.learning, 'SECRET'), s.ids('alpha.json')], [[], ['a2', 'x']]);
  });

  // ---------- deleted bots ----------

  const learningOf = (dir) => require('../lib/learning').create(dir);

  test('deleting a bot deletes its copies, its unfinished files and what was set aside of it, and nothing of another bot', (t) => {
    const s = store(t, { ...OLD, alpha2: { memory: [note('c1', 'Another bot')] } });
    for (const f of ['before-memory-db/alpha.json.2', 'before-memory-db/alpha.json.2.tmp', 'before-memory-db/alpha.json.tmp', 'alpha.json.77.tmp', 'alpha.json.tmp', 'alpha.json.broken-1']) fs.writeFileSync(path.join(s.learning, f), 'SECRET');
    s.memory.erase({ notes: ['b1'] });
    learningOf(s.dir).removeAll('alpha');
    assert.deepEqual(fs.readdirSync(s.learning, { recursive: true }).map(String).sort(), ['alpha2.json', 'before-memory-db', 'before-memory-db/alpha2.json', 'before-memory-db/beta.json', 'beta.json']);
  });

  test('bots deleted before leave the copies at the next start; one that may still be a bot, the shared notes and the Chief\'s stay', (t) => {
    const names = ['alpha', 'live', 'gone', 'cutoff', 'odd', '_shared', 'chief'];
    const s = store(t, Object.fromEntries(names.map((n) => [n, { memory: [note(`${n}-1`, `A note of ${n}`)] }])));
    // As deleting a bot left them before: no note, no history file, the copy still there. `cutoff` was stopped before any of it went.
    for (const id of ['alpha', 'gone', '_shared', 'chief']) { s.memory.removeOwner(id); fs.rmSync(path.join(s.learning, `${id}.json`)); }
    fs.writeFileSync(path.join(s.learning, 'gone.json.77.tmp'), 'SECRET');
    const learn = learningOf(s.dir);
    assert.equal(learn.removeDeleted(['live'], ['cutoff', 'live']), 3);
    assert.deepEqual(fs.readdirSync(s.copies).sort(), ['_shared.json', 'chief.json', 'live.json', 'odd.json']);
    assert.deepEqual(fs.readdirSync(s.learning).sort(), ['before-memory-db', 'live.json', 'odd.json']);
    assert.deepEqual([s.memory.countNotes('cutoff'), s.memory.countNotes('odd'), s.memory.countNotes('live')], [0, 1, 1]);
    assert.ok(s.log.some((l) => /odd is no bot, but not all of it was deleted/.test(l)), s.log.join('\n'));
    assert.equal(learn.removeDeleted(['live'], ['cutoff', 'live']), 0);
  });

  test('a copy of a deleted bot that cannot be deleted now is said, and goes at the next start', (t) => {
    const s = store(t);
    const learn = learningOf(s.dir);
    const real = fs.rmSync;
    const broken = t.mock.method(fs, 'rmSync', (f, ...rest) => { if (String(f).includes('before-memory-db')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return real(f, ...rest); });
    learn.removeAll('alpha');
    broken.mock.restore();
    assert.ok(s.log.some((l) => /deleted bot alpha is still in learning\/before-memory-db \(EACCES\)/.test(l)), s.log.join('\n'));
    assert.equal(learn.removeDeleted(['beta'], []), 1);
    assert.deepEqual(fs.readdirSync(s.copies), ['beta.json']);
  });
}
