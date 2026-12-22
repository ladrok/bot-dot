// Several processes open one memory.db at the same moment (#2389): each waits its turn, and none fails with "database
// is locked" or "duplicate column name".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');
const { once } = require('events');
const { DatabaseSync } = require('node:sqlite');
const { scratchMemory } = require('./memory-helpers');

const HOLD_MS = 300; // how long another process keeps the lock: far less than the 3 s an open waits

// This file as a child process: `hold` runs SQL in a transaction and commits it after HOLD_MS; `open` opens the
// store when it is told to.
if (process.argv[2] === 'hold') {
  const db = new DatabaseSync(process.argv[3]);
  db.exec(`BEGIN IMMEDIATE; ${process.argv[4]}`);
  process.send('held');
  setTimeout(() => { db.exec('COMMIT'); db.close(); process.disconnect(); }, HOLD_MS);
} else if (process.argv[2] === 'open') {
  const memory = require('../lib/memory');
  process.once('message', () => {
    let said = 'ok';
    try { memory.create(process.argv[3]); } catch (e) { said = e.message; }
    process.send(said, () => process.exit());
  });
  process.send('ready');
} else {
  const scratch = (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-memory-open-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  };
  const child = (t, ...args) => {
    const c = fork(__filename, args);
    t.after(() => c.kill());
    return c;
  };
  // A store made by today's code, then taken back to before these columns existed.
  const storeWithout = (dir, dropped) => {
    require('../lib/memory').create(dir);
    const db = new DatabaseSync(path.join(dir, 'memory.db'));
    for (const [table, column] of dropped) db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    db.close();
  };
  const read = (dir, sql) => {
    const db = new DatabaseSync(path.join(dir, 'memory.db'), { readOnly: true });
    try { return db.prepare(sql).all(); } finally { db.close(); }
  };
  const columns = (dir, table) => read(dir, `PRAGMA table_info(${table})`).map((c) => c.name);
  // Another process has `sql` in a transaction it has not committed yet; returns when it holds the lock.
  const heldBy = async (t, dir, sql) => {
    const c = child(t, 'hold', path.join(dir, 'memory.db'), sql);
    assert.equal((await once(c, 'message'))[0], 'held');
  };

  test('a new file another process is writing to is waited for, before it is in WAL mode', async (t) => {
    const dir = scratch(t);
    await heldBy(t, dir, 'CREATE TABLE other (x)');
    scratchMemory(t, {}, dir);
    assert.equal(read(dir, 'PRAGMA journal_mode')[0].journal_mode, 'wal');
  });

  for (const [table, column] of [['notes', 'source'], ['outcomes', 'detail']]) {
    test(`a column another process is just adding is not added twice (${table}.${column})`, async (t) => {
      const dir = scratch(t);
      storeWithout(dir, [[table, column]]);
      await heldBy(t, dir, `ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
      scratchMemory(t, {}, dir);
      assert.equal(columns(dir, table).filter((c) => c === column).length, 1);
    });
  }

  test('completing an interrupted erase, as an open does, waits for the process that is writing', async (t) => {
    const { memory, dir } = scratchMemory(t);
    const { id } = memory.addNote('alpha', 'Forget this').note;
    const db = new DatabaseSync(path.join(dir, 'memory.db'));
    db.prepare("INSERT INTO erasing (notes, runs, at) VALUES (?, '[]', '')").run(JSON.stringify([id])); // begun, then stopped
    db.close();
    await heldBy(t, dir, "INSERT INTO meta (key, value) VALUES ('other', '1')");
    assert.equal(memory.completeErases(), 1);
    assert.deepEqual([read(dir, 'SELECT id FROM notes'), read(dir, 'SELECT id FROM erasing')], [[], []]);
  });

  for (const [what, prepare] of [
    ['a new file', () => {}],
    ['a file from before a column existed', (dir) => storeWithout(dir, [['notes', 'source'], ['pending', 'yearly'], ['outcomes', 'detail']])],
  ]) {
    test(`four processes open ${what} at the same moment`, async (t) => {
      const dir = scratch(t);
      prepare(dir);
      const kids = Array.from({ length: 4 }, () => child(t, 'open', dir));
      await Promise.all(kids.map((c) => once(c, 'message')));
      const answers = kids.map((c) => once(c, 'message'));
      for (const c of kids) c.send('go');
      assert.deepEqual((await Promise.all(answers)).map(([said]) => said), ['ok', 'ok', 'ok', 'ok']);
      assert.ok(columns(dir, 'notes').includes('source') && columns(dir, 'pending').includes('yearly') && columns(dir, 'outcomes').includes('detail'));
    });
  }
}
