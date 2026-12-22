// Moving the notes of the old memory files (data/learning/<bot>.json) into memory.db, once (#2543). The rule is that no
// note is lost without a line in the log:
//
// - The notes and the mark that they are moved are one transaction, which waits for a process that is writing. If it
//   cannot be done (the database stays busy, the disk is full) none of it is, the files are as they were, and the
//   error goes to the caller: botdot does not start on half a memory, and the next start moves them.
// - A file loses its list only after that. A copy of the file as it was, without what was
//   forgotten since (memory-copies.js), stays in data/learning/before-memory-db.
// - A note memory cannot take (no text, too long, more than a bot can have) is left out and stays in that copy; a file that is no JSON stays
//   where it is; a file that cannot be read now is tried again at each start. The log says each, never a note's text.
const fs = require('fs');
const path = require('path');
const { writeJson } = require('./jsonfile');
const { readOld, writeWhole, withNotes, filesIn, COPIES, UNREAD, TO_STRIP } = require('./memory-copies'); // the copies after the move (#2568)

const MOVED = 'migrated_learning'; // when the notes came in

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

// A copy of a file, before its list is taken out: whole or not at all. A copy that is there and differs is
// kept too. The caller holds the database's write lock, so no other process makes one meanwhile.
function keepCopy(dir, name, bytes) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (let n = 1; ; n++) {
    const copy = path.join(dir, n === 1 ? name : `${name}.${n}`);
    if (fs.existsSync(copy)) {
      if (fs.readFileSync(copy).equals(bytes)) return;
      continue;
    }
    writeWhole(copy, bytes);
    return;
  }
}

const jsonFiles = (dir) => filesIn(dir).filter((f) => f.endsWith('.json'));

// What it is given are functions of memory.js, and the copies' own (memory-copies.js).
function create({ tx, addNote, getNote, forgottenNote, forgottenBy, getMeta, setMeta, now, copies }) {
  const listed = (key) => JSON.parse(getMeta(key) || '[]');

  // One note of an old file. Returns whether it came in; one that is in already does not again.
  function moveNote(owner, n) {
    if (typeof n?.text !== 'string') throw new Error('it has no text');
    const str = (x) => (typeof x === 'string' && x ? x : null);
    const text = n.text.replace(/\s+/g, ' ').trim();
    let id = str(n.id);
    const have = id && getNote(id);
    if (have && have.owner === owner && have.text === text) return false;
    if (have || (id && forgottenNote(id))) id = null; // another note has or had that id: this one gets its own
    return !addNote(owner, text, { by: str(n.by) || 'bot', runId: str(n.runId), id, createdAt: str(n.at), pinned: true, source: n.by === 'you' ? 'owner' : 'bot' }).duplicate;
  }

  // Everything that writes to the database, inside one transaction. Returns how many notes came in.
  function moveAll(dir) {
    const copiesDir = path.join(dir, COPIES);
    const first = !getMeta(MOVED);
    const files = first ? jsonFiles(dir) : listed(UNREAD);
    const unread = [];
    const toStrip = listed(TO_STRIP);
    let moved = 0;
    for (const name of files) {
      const old = readOld(path.join(dir, name));
      if (old.unread) {
        console.error(`[memory] the old notes in learning/${name} could not be read (${old.unread}); the next start tries again`);
        unread.push(name);
        continue;
      }
      const owner = name.slice(0, -5);
      const saidBefore = copies.forgottenUnread(owner);
      copies.nowRead(owner);
      if (old.missing) console.error(`[memory] learning/${name}, which could not be read before, is gone; its old notes were not moved`);
      if (old.damaged) console.error(`[memory] the old notes in learning/${name} were not moved, as ${old.damaged}; the file is left as it is`);
      if (!old.notes?.length) {
        // A copy with no list left to move: an older botdot was stopped in the middle of its move, or memory.db was
        // lost since. Which one cannot be told, and the owner may have had a note forgotten: said, not brought back.
        if (first && fs.existsSync(path.join(copiesDir, name))) console.error(`[memory] learning/${COPIES}/${name} is from an earlier move, and its notes may not be in memory.db; they are not brought back by themselves`);
        continue;
      }
      // What this bot was told to forget comes back neither into memory nor into a copy.
      const forgotten = (n) => (typeof n?.id === 'string' && forgottenBy(n.id) === owner) || saidBefore(n);
      const left = old.notes.filter(forgotten).length;
      if (left) console.log(`[memory] ${plural(left, 'note')} of learning/${name} ${left === 1 ? 'was' : 'were'} forgotten before, and not moved`);
      keepCopy(copiesDir, name, left ? Buffer.from(withNotes(old, old.notes.filter((n) => !forgotten(n)))) : old.bytes);
      toStrip.push(name);
      old.notes.forEach((n, i) => {
        if (forgotten(n)) return;
        // Only what memory says about the note itself is a bad note. An error with a code is the database's or the
        // disk's, and undoes the whole move.
        try { if (moveNote(owner, n)) moved++; } catch (e) {
          if (e.code) throw e;
          console.error(`[memory] note ${i + 1} of learning/${name} was not moved: ${e.message}. It is kept in learning/${COPIES}`);
        }
      });
    }
    setMeta(UNREAD, JSON.stringify(unread));
    setMeta(TO_STRIP, JSON.stringify(toStrip));
    if (first) setMeta(MOVED, now());
    return moved;
  }

  // The files whose notes are in lose their list; the history of task, rules and skill changes stays in them.
  function strip(dir) {
    for (const name of listed(TO_STRIP)) {
      const file = path.join(dir, name);
      const { data, unread } = readOld(file);
      if (unread) throw new Error(`${name}: ${unread}`);
      if (!data?.memory?.length) continue;
      delete data.memory;
      writeJson(file, data);
    }
    setMeta(TO_STRIP, '[]');
  }

  function migrateFrom(dir) {
    let moved = 0;
    // The copies of an earlier move first, so that none this start makes is taken for one from before.
    try { copies.clearAtStart(); } catch (e) { console.warn(`[memory] what was forgotten may still be in learning/${COPIES} (${e.message}); the next start tries again`); }
    if (!getMeta(MOVED) || listed(UNREAD).length) {
      try { moved = tx(() => moveAll(dir), { immediate: true }); } catch (e) {
        console.error(`[memory] the old notes are not moved into memory.db yet (${e.message}). Their files are unchanged, and the next start tries again`);
        throw e;
      }
      if (moved) console.log(`[memory] moved ${plural(moved, 'note')} from the old files into memory.db`);
    }
    if (listed(TO_STRIP).length) {
      // The notes are in: a file that keeps its list a while longer is no reason not to start.
      try { tx(() => strip(dir), { immediate: true }); } catch (e) { console.warn(`[memory] the moved notes are still in their old files too (${e.message}); the next start takes them out`); }
    }
    return moved;
  }

  return { migrateFrom };
}

module.exports = { create };
