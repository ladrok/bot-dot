// The notes of the old files (data/learning/<bot>.json) move into memory.db once (lib/memory-move.js), and none is lost
// on the way: not to another process that is writing, not to a stop partway, and none without a line in the log (#2543).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');
const { once } = require('events');
const { DatabaseSync } = require('node:sqlite');
const { scratchMemory, daysAgo } = require('./memory-helpers');

const HOLD_MS = 300; // how long another process keeps the lock: far less than the 3 s a write waits

// This file as a child process: `hold` keeps the write lock for so many ms, or until it is killed; `move` moves the old
// files when it is told to; `stop` moves them and is killed at the first call of the named function on a path that has `at` in it.
if (process.argv[2] === 'hold') {
  const db = new DatabaseSync(process.argv[3]);
  db.exec("BEGIN IMMEDIATE; INSERT INTO meta (key, value) VALUES ('other', '1')");
  process.send('held');
  setInterval(() => {}, 1000); // stays until it is killed
  if (process.argv[4]) setTimeout(() => { db.exec('COMMIT'); db.close(); process.exit(); }, Number(process.argv[4]));
} else if (process.argv[2] === 'move') {
  const memory = require('../lib/memory').create(process.argv[3]);
  process.once('message', () => {
    let said;
    try { said = memory.migrateFrom(path.join(process.argv[3], 'learning')); } catch (e) { said = e.message; }
    process.send(said, () => process.exit());
  });
  process.send('ready');
} else if (process.argv[2] === 'stop') {
  const [, , , dir, call, at] = process.argv;
  const memory = require('../lib/memory').create(dir);
  const real = fs[call];
  fs[call] = (...args) => { if (String(args[0]).includes(at)) process.kill(process.pid, 'SIGKILL'); return real(...args); };
  memory.migrateFrom(path.join(dir, 'learning'));
} else {
  const child = (t, ...args) => {
    const c = fork(__filename, args.map(String));
    t.after(() => c.kill('SIGKILL'));
    return c;
  };
  const heldBy = async (t, dir, ms = '') => {
    const c = child(t, 'hold', path.join(dir, 'memory.db'), ms);
    assert.equal((await once(c, 'message'))[0], 'held');
    return c;
  };
  const note = (id, text, more = {}) => ({ id, text, at: daysAgo(90), by: 'bot', runId: `run-${id}`, ...more });
  const HISTORY = [{ id: 'h1', field: 'prompt', before: 'a', after: 'b', at: daysAgo(90) }];
  const OLD = {
    alpha: { memory: [note('a1', 'The red folder holds invoices'), note('a2', 'Reports go out on Friday', { by: 'you', runId: null })], history: HISTORY },
    beta: { memory: [note('b1', 'The boat is called Juniper')], history: [] },
  };
  // A store, and beside it the old files as they were before memory.db.
  const before = (t, old = OLD) => {
    const { memory, dir } = scratchMemory(t);
    const learning = path.join(dir, 'learning');
    fs.mkdirSync(learning);
    for (const [bot, d] of Object.entries(old)) fs.writeFileSync(path.join(learning, `${bot}.json`), typeof d === 'string' ? d : JSON.stringify(d));
    return { memory, dir, learning };
  };
  const json = (...parts) => JSON.parse(fs.readFileSync(path.join(...parts), 'utf8'));
  const ids = (memory, ...owners) => owners.flatMap((o) => memory.notesOf(o).map((n) => n.id)).sort();
  // What the log was told while the test runs.
  const logged = (t) => {
    const lines = [];
    for (const k of ['log', 'warn', 'error']) t.mock.method(console, k, (...a) => { lines.push(a.join(' ')); });
    return lines;
  };
  const allMoved = (memory, learning) => {
    assert.deepEqual(ids(memory, 'alpha', 'beta'), ['a1', 'a2', 'b1']);
    assert.equal(memory.getNote('a2').source, 'owner');
    assert.equal(memory.getNote('a2').at, OLD.alpha.memory[1].at, 'a note keeps its day');
    assert.deepEqual([json(learning, 'alpha.json'), json(learning, 'beta.json')], [{ history: HISTORY }, { history: [] }]);
    assert.deepEqual(json(learning, 'before-memory-db', 'alpha.json'), OLD.alpha);
  };

  test('the move waits for a process that is writing, and every note comes in once', async (t) => {
    const { memory, dir, learning } = before(t);
    await heldBy(t, dir, HOLD_MS);
    assert.equal(memory.migrateFrom(learning), 3);
    allMoved(memory, learning);
    assert.equal(memory.migrateFrom(learning), 0);
    allMoved(memory, learning);
  });

  test('a database that stays busy undoes the whole move and is said in the log; the next try moves every note once', async (t) => {
    const { memory, dir, learning } = before(t);
    const files = () => ['alpha.json', 'beta.json'].map((f) => fs.readFileSync(path.join(learning, f), 'utf8'));
    const was = files();
    const other = await heldBy(t, dir);
    const log = logged(t);
    assert.throws(() => memory.migrateFrom(learning), /database is locked/);
    assert.ok(log.some((l) => /not moved into memory\.db yet \(database is locked\)/.test(l)), log.join('\n'));
    assert.deepEqual([files(), memory.getMeta('migrated_learning'), ids(memory, 'alpha', 'beta')], [was, null, []]);
    other.kill('SIGKILL');
    await once(other, 'exit');
    assert.equal(memory.migrateFrom(learning), 3);
    allMoved(memory, learning);
  });

  test('two processes that move the same files at the same moment bring every note in once', async (t) => {
    const { memory, dir, learning } = before(t);
    const kids = [child(t, 'move', dir), child(t, 'move', dir)];
    await Promise.all(kids.map((c) => once(c, 'message')));
    const answers = kids.map((c) => once(c, 'message'));
    for (const c of kids) c.send('go');
    assert.deepEqual((await Promise.all(answers)).map(([said]) => said).sort(), [0, 3]);
    allMoved(memory, learning);
  });

  // Each is a stop at another moment: while the second file is copied (the notes are not saved yet), and as the first
  // and the second file lose their list (they are).
  for (const [when, call, at, saved] of [
    ['before the notes are saved', 'writeFileSync', 'before-memory-db/beta', false],
    ['before the first file loses its list', 'renameSync', 'learning/alpha.json', true],
    ['before the second file loses its list', 'renameSync', 'learning/beta.json', true],
  ]) {
    test(`a move stopped ${when} is finished by the next one`, async (t) => {
      const { memory, dir, learning } = before(t);
      const [, signal] = await once(child(t, 'stop', dir, call, at), 'exit');
      assert.equal(signal, 'SIGKILL');
      assert.equal(ids(memory, 'alpha', 'beta').length, saved ? 3 : 0);
      assert.deepEqual(json(learning, 'beta.json'), OLD.beta);
      assert.equal(memory.migrateFrom(learning), saved ? 0 : 3);
      allMoved(memory, learning);
    });
  }

  test('a note removed after a move that left its list in the file does not come back', async (t) => {
    const { memory, dir, learning } = before(t);
    await once(child(t, 'stop', dir, 'renameSync', 'learning/alpha.json'), 'exit');
    memory.removeNote('alpha', 'a1', { by: 'you' });
    assert.equal(memory.migrateFrom(learning), 0);
    assert.deepEqual(ids(memory, 'alpha', 'beta'), ['a2', 'b1']);
    assert.deepEqual(json(learning, 'alpha.json'), { history: HISTORY });
  });

  test('a note memory cannot take is left out, said in the log without its text, and kept in the copy', (t) => {
    const long = `SECRET ${'x'.repeat(400)}`;
    const alpha = { memory: [note('a1', 'Good'), null, { id: 'a3' }, note('a4', long), note('a5', 'Good too', { at: 5, runId: {}, by: 7 })], history: [] };
    const { memory, learning } = before(t, { alpha });
    const log = logged(t);
    assert.equal(memory.migrateFrom(learning), 2);
    assert.deepEqual(ids(memory, 'alpha'), ['a1', 'a5']);
    const said = log.filter((l) => /was not moved/.test(l));
    assert.deepEqual(said.map((l) => /note (\d+) of learning\/alpha\.json/.exec(l)[1]), ['2', '3', '4']);
    assert.doesNotMatch(log.join('\n'), /SECRET/);
    assert.deepEqual(json(learning, 'before-memory-db', 'alpha.json'), alpha);
  });

  test('a full disk while a file is copied undoes the move and leaves no cut-off copy behind', (t) => {
    const { memory, learning } = before(t);
    const real = fs.writeFileSync;
    const full = t.mock.method(fs, 'writeFileSync', (f, bytes, ...rest) => {
      if (!String(f).includes('before-memory-db')) return real(f, bytes, ...rest);
      real(f, bytes.subarray(0, 5));
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    });
    logged(t);
    for (let i = 0; i < 2; i++) assert.throws(() => memory.migrateFrom(learning), /ENOSPC/);
    assert.deepEqual(ids(memory, 'alpha', 'beta'), []);
    full.mock.restore();
    assert.equal(memory.migrateFrom(learning), 3);
    allMoved(memory, learning);
    assert.deepEqual(fs.readdirSync(path.join(learning, 'before-memory-db')).sort(), ['alpha.json', 'beta.json']);
  });

  test('two notes with one id both come in', (t) => {
    const { memory, learning } = before(t, { alpha: { memory: [note('same', 'One')] }, beta: { memory: [note('same', 'Two')] } });
    assert.equal(memory.migrateFrom(learning), 2);
    assert.deepEqual([memory.notesOf('alpha')[0].text, memory.notesOf('beta')[0].text], ['One', 'Two']);
  });

  test('a copy an older botdot left of a move it did not finish is said in the log, and brings nothing back', (t) => {
    const { memory, learning } = before(t, { alpha: { history: HISTORY } });
    fs.mkdirSync(path.join(learning, 'before-memory-db'));
    fs.writeFileSync(path.join(learning, 'before-memory-db', 'alpha.json'), JSON.stringify(OLD.alpha));
    const log = logged(t);
    assert.equal(memory.migrateFrom(learning), 0);
    assert.ok(log.some((l) => /before-memory-db\/alpha\.json is from an earlier move/.test(l)), log.join('\n'));
    assert.deepEqual(json(learning, 'before-memory-db', 'alpha.json'), OLD.alpha);
  });

  // The store of a bot's history, made on these files: it moves the notes as it starts. Its database is the one of `before`.
  const learningOf = (dir) => require('../lib/learning').create(dir);
  const change = { field: 'prompt', before: 'b', after: 'c' };

  test('a damaged file is said in the log, does not stop the others, and is set aside before a change is written', (t) => {
    const { memory, dir, learning } = before(t, { ...OLD, alpha: '{"memory":[{"text": SECRET}]}' });
    const log = logged(t);
    const learn = learningOf(dir);
    assert.deepEqual(ids(memory, 'alpha', 'beta'), ['b1']);
    assert.ok(log.some((l) => /learning\/alpha\.json were not moved, as it is no JSON/.test(l)), log.join('\n'));
    assert.ok(learn.recordChange('alpha', change));
    assert.equal(learn.get('alpha').history.length, 1);
    const aside = () => fs.readdirSync(learning).filter((f) => f.startsWith('alpha.json.broken-'));
    assert.equal(fs.readFileSync(path.join(learning, aside()[0]), 'utf8'), '{"memory":[{"text": SECRET}]}');
    assert.doesNotMatch(log.join('\n'), /SECRET/);
    learn.removeAll('alpha');
    assert.deepEqual([aside(), fs.existsSync(path.join(learning, 'alpha.json'))], [[], false], 'a deleted bot leaves neither');
  });

  test('a file whose notes are no list keeps them, and its history, when a change is written', (t) => {
    const { dir, learning } = before(t, { alpha: { memory: { odd: 1 }, history: HISTORY } });
    const log = logged(t);
    const learn = learningOf(dir);
    assert.ok(log.some((l) => /its notes are no list/.test(l)), log.join('\n'));
    learn.recordChange('alpha', change);
    assert.equal(learn.get('alpha').history.length, 2);
    assert.deepEqual(json(learning, 'alpha.json').memory, { odd: 1 });
  });

  test('a file that could not be read and is gone at the next start is said in the log', (t) => {
    const { memory, learning } = before(t);
    memory.migrateFrom(learning);
    memory.setMeta('learning_unread', '["gone.json"]');
    const log = logged(t);
    assert.equal(memory.migrateFrom(learning), 0);
    assert.equal(memory.migrateFrom(learning), 0);
    assert.equal(log.filter((l) => /learning\/gone\.json.* is gone/.test(l)).length, 1, log.join('\n'));
  });

  test('a file that cannot be read now is not written over, and is moved by a later start', (t) => {
    const { memory, dir, learning } = before(t);
    const alpha = path.join(learning, 'alpha.json');
    const real = fs.readFileSync;
    const broken = t.mock.method(fs, 'readFileSync', (f, ...rest) => { if (f === alpha) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return real(f, ...rest); });
    const log = logged(t);
    const learn = learningOf(dir);
    assert.deepEqual(ids(memory, 'alpha', 'beta'), ['b1']);
    assert.ok(log.some((l) => /learning\/alpha\.json could not be read \(EIO\); the next start tries again/.test(l)), log.join('\n'));
    assert.equal(learn.recordChange('alpha', change), null);
    broken.mock.restore();
    assert.deepEqual(json(learning, 'alpha.json'), OLD.alpha);
    assert.ok(learn.recordChange('alpha', change), 'readable again: the change is written, and the notes stay in the file');
    assert.deepEqual(json(learning, 'alpha.json').memory, OLD.alpha.memory);
    learningOf(dir);
    assert.deepEqual(ids(memory, 'alpha', 'beta'), ['a1', 'a2', 'b1']);
    assert.deepEqual(json(learning, 'alpha.json').history.length, 2);
    assert.equal('memory' in json(learning, 'alpha.json'), false);
  });

  test('telling who said the notes from before waits for a process that is writing', async (t) => {
    const { memory, dir } = scratchMemory(t);
    memory.addNote('alpha', 'From before sources');
    const db = new DatabaseSync(path.join(dir, 'memory.db'));
    db.exec('UPDATE notes SET source = NULL');
    db.close();
    await heldBy(t, dir, HOLD_MS);
    assert.equal(memory.backfillSources(), 1);
  });
}
