// The copies of the old memory files (data/learning/before-memory-db, made by memory-move.js) after the move (#2568): what
// is erased in memory.db is taken out of them too, and a deleted bot's go whole. The rest of a copy stays, for a repair.
//
// - An entry goes only when it is certainly the note that was erased: by that note's id (unless two different entries
//   have it), or by its sentence when the bot's memory holds that sentence nowhere else. A file or an entry that cannot be told stays, and the log says so, by the
//   file's name and a number, never with a note's text.
// - A copy is written beside itself and renamed, so a stop partway leaves the old one or the new one.
// - `takeOut` runs inside the erase's own transaction, before it is committed: after a stop in between, the erase is still
//   to be done, and is done again whole.
// - What a disk error kept in a file is written down for the next start (TO_CLEAR, UNMOVED): the note's id and a mark of its sentence, a
//   salted scrypt of it, never the sentence. It goes once that bot's files could be read and written.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COPIES = 'before-memory-db';
const UNREAD = 'learning_unread'; // old files that could not be read when the notes came in: their notes are not in memory
const TO_STRIP = 'learning_to_strip'; // old files whose notes are in and whose list is not taken out yet
const CLEARED = 'learning_copies_cleared'; // when what was forgotten before this code was taken out of the copies
const TO_CLEAR = 'learning_copies_to_clear'; // [{ owner, id, mark }]: notes that are erased and may still be in a copy
const UNMOVED = 'learning_unmoved_forgotten'; // [{ owner, mark }]: forgotten sentences that may be in a file of UNREAD
const SALT = 'learning_mark_salt';
const STALE_MS = 60_000; // an unfinished write in data/learning older than this is nobody's any more

// An old file: { bytes, data, notes } (notes: [] when it has none), or what is wrong with it: { missing: true },
// { unread: why } (it may be readable later) or { damaged: why, bytes } (its content will never be).
function readOld(file) {
  let bytes;
  try { bytes = fs.readFileSync(file); } catch (e) { return e.code === 'ENOENT' ? { missing: true } : { unread: e.code || e.message }; }
  let data;
  try { data = JSON.parse(bytes.toString('utf8')); } catch { return { damaged: 'it is no JSON', bytes }; } // not the parser's message, which quotes the file
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { damaged: 'it holds no record', bytes };
  if (data.memory != null && !Array.isArray(data.memory)) return { damaged: 'its notes are no list', bytes };
  return { bytes, data, notes: data.memory || [] };
}

// A file whole or not at all: beside it, then renamed.
function writeWhole(file, bytes) {
  const tmp = `${file}.tmp`;
  try {
    fs.writeFileSync(tmp, bytes, { mode: 0o600, flush: true });
    fs.renameSync(tmp, file);
  } catch (e) { try { fs.rmSync(tmp, { force: true }); } catch { /* the next start takes it away */ } throw e; }
}
const withNotes = (old, notes) => JSON.stringify({ ...old.data, memory: notes }, null, 2);

const filesIn = (dir) => {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter((f) => !f.isDirectory()).map((f) => f.name); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
};
// Whose copy a file is: "<owner>.json", or "<owner>.json.2" for a second one that differs. A bot's id has no dot.
const COPY = /^([\w-]+)\.json(?:\.\d+)?$/;
const idOf = (n) => (typeof n?.id === 'string' && n.id ? n.id : null);

// dir: data/learning. key: what makes two sentences the same note (memory.js sameKey, without a topic). reserved: owners that
// are no bot (the shared notes, the Chief's). The rest are functions of memory.js.
function create({ dir, q, tx, key, getMeta, setMeta, now, reserved }) {
  const copies = path.join(dir, COPIES);
  const listed = (k) => JSON.parse(getMeta(k) || '[]');
  const keyOf = (n) => (typeof n?.text === 'string' ? key(n.text) : null);
  const copiesOf = (owner) => filesIn(copies).filter((f) => COPY.exec(f)?.[1] === owner);

  // What an owner's memory holds now, earlier versions and removed notes too: every sentence, and those of each id.
  function holds(owner) {
    const all = new Set();
    const byId = new Map();
    for (const r of q('SELECT id, text FROM notes WHERE owner = ? UNION ALL SELECT note_id, text FROM note_versions WHERE owner = ?').all(owner, owner)) {
      all.add(key(r.text));
      if (!byId.has(r.id)) byId.set(r.id, new Set());
      byId.get(r.id).add(key(r.text));
    }
    return { all, byId };
  }

  // A sentence that must be known again later without being kept.
  const marks = new Map();
  function markOf(k) {
    if (!getMeta(SALT)) setMeta(SALT, crypto.randomBytes(16).toString('hex'));
    const salted = `${getMeta(SALT)} ${k}`; // with the salt, as a transaction that is undone takes a new salt with it
    if (!marks.has(salted)) marks.set(salted, crypto.scryptSync(k, getMeta(SALT), 32).toString('hex'));
    return marks.get(salted);
  }
  // Whether a sentence is one of these items'.
  function markedBy(items) {
    const known = new Set(items.map((x) => x.mark).filter(Boolean));
    return (k) => known.size > 0 && k !== null && known.has(markOf(k));
  }

  // Of these files: whether an id has one sentence in all of them.
  function soleIn(olds) {
    const said = new Map();
    for (const { notes } of olds) for (const n of notes || []) if (idOf(n)) said.set(n.id, (said.get(n.id) || new Set()).add(keyOf(n)));
    return (id) => said.get(id)?.size === 1;
  }

  // The entries of one old file split: `keep`, `gone`, and how many of the kept ones cannot be told (`unsure`).
  // held: holds(owner). erased(id): whether the note of that id is erased. said(k): whether that sentence was erased with it.
  // sole(id): whether that id has one sentence in all of the owner's copies (soleIn). Two were two notes, of which one kept
  // the id: there the id alone says nothing.
  function split(notes, held, { erased, said, sole }) {
    const out = { keep: [], gone: [], unsure: 0 };
    for (const n of notes) {
      const id = idOf(n);
      const k = keyOf(n);
      const byId = !!id && erased(id, k);
      let goes = false;
      if (!(id && held.byId.get(id)?.has(k))) { // else that very note is still in memory
        if (byId && (sole(id) || said(k))) goes = true;
        else if (k !== null && !held.all.has(k) && said(k)) goes = true;
        else if (byId && !held.all.has(k)) out.unsure++;
      }
      (goes ? out.gone : out.keep).push(n);
    }
    return out;
  }

  const sayLeft = (name, why) => console.error(`[memory] learning/${name} is left as it is, and may still hold a note that was erased: ${why}`);

  // Takes what `which` (split) names out of one file, `name` in data/learning. Returns { gone: how many, keep }, or
  // { failed: true } when a later try may do it. Never throws for a file.
  function cut(name, held, which, old = readOld(path.join(dir, name))) {
    if (old.missing) return { gone: 0, keep: [] };
    if (!old.notes) { sayLeft(name, old.damaged || old.unread); return old.unread ? { failed: true } : { gone: 0, keep: [] }; }
    const { keep, gone, unsure } = split(old.notes, held, which);
    if (unsure) sayLeft(name, `${unsure} of its notes cannot be told apart`);
    if (gone.length) try { writeWhole(path.join(dir, name), withNotes(old, keep)); } catch (e) { sayLeft(name, e.code || e.message); return { failed: true }; }
    return { gone: gone.length, keep };
  }

  // Notes, or earlier versions, that this transaction has just erased: rows of { owner, id, text }.
  // forget: the owner had them forgotten, which reaches the same sentence in an old file that is not moved yet too
  // (the next start would bring it back). A purge does not: a note that never came in is not lost to it.
  function takeOut(rows, { forget = false } = {}) {
    const later = [];
    const unread = [];
    for (const owner of new Set(rows.map((r) => r.owner))) {
      const mine = rows.filter((r) => r.owner === owner);
      const ids = new Set(mine.map((r) => r.id));
      const texts = new Set(mine.map((r) => key(r.text)));
      const own = `${owner}.json`;
      let names = [];
      let failed = false;
      try { names = copiesOf(owner).map((f) => `${COPIES}/${f}`); } catch (e) { sayLeft(COPIES, e.code || e.message); failed = true; }
      const unstripped = listed(TO_STRIP).includes(own); // the next start empties it whole, so a failure there needs no second try
      const unmoved = forget && listed(UNREAD).includes(own);
      const held = names.length || unstripped || unmoved ? holds(owner) : null;
      const files = [...names, ...(unstripped ? [own] : [])].map((name) => ({ name, old: readOld(path.join(dir, name)) }));
      const which = { erased: (id) => ids.has(id), said: (k) => texts.has(k), sole: soleIn(files.map((f) => f.old)) };
      for (const { name, old } of files) if (cut(name, held, which, old).failed && name !== own) failed = true;
      if (failed) for (const r of mine) later.push({ owner, id: r.id, mark: markOf(key(r.text)) });
      // None of its ids is a note's yet: only the sentence tells.
      if (unmoved && cut(own, held, { ...which, erased: () => false }).failed) for (const k of texts) unread.push({ owner, mark: markOf(k) });
    }
    if (later.length) setMeta(TO_CLEAR, JSON.stringify([...listed(TO_CLEAR), ...later]));
    if (unread.length) setMeta(UNMOVED, JSON.stringify([...listed(UNMOVED), ...unread]));
  }

  // For the move: whether a sentence was forgotten while this owner's old file could not be read; and that it has been now.
  const forgottenUnread = (owner) => { const said = markedBy(listed(UNMOVED).filter((x) => x.owner === owner)); return (n) => said(keyOf(n)); };
  const nowRead = (owner) => { if (listed(UNMOVED).length) setMeta(UNMOVED, JSON.stringify(listed(UNMOVED).filter((x) => x.owner !== owner))); };

  // Unfinished writes: what each was made of is still there whole, as the rename is the last step. In data/learning itself
  // another process may be writing one, so only an old one goes.
  function unfinished() {
    const stale = (f) => { try { return Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > STALE_MS; } catch { return false; } };
    return [...filesIn(copies).filter((f) => f.endsWith('.tmp')).map((f) => `${COPIES}/${f}`), ...filesIn(dir).filter((f) => /^[\w-]+\.json(\.\d+)?\.tmp$/.test(f) && stale(f))];
  }

  // At start, before old files are moved: what was erased before this code, or could not be taken out then, leaves the
  // copies. Known for certain are the ids of forgotten notes, and the first text of a note that is still in memory and no
  // longer has it, as an earlier version is purged after its 30 days. A note that is in no table and was not forgotten may
  // have been purged or may never have come in: it stays, and the log says how many.
  function clearAtStart() {
    const first = !getMeta(CLEARED);
    if (!first && !listed(TO_CLEAR).length && !unfinished().length) return;
    tx(() => {
      for (const f of unfinished()) try { fs.rmSync(path.join(dir, f), { force: true }); } catch (e) { sayLeft(f, e.code || e.message); }
      const due = listed(TO_CLEAR);
      const forgotten = new Map(q('SELECT note_id, owner FROM forgotten_notes').all().map((r) => [r.note_id, r.owner]));
      const files = filesIn(copies).filter((f) => COPY.test(f)).map((f) => ({ name: `${COPIES}/${f}`, owner: COPY.exec(f)[1], old: readOld(path.join(copies, f)) }));
      // A forget from before this code did not write down whose note it was: certain when no other bot's copy has the id.
      const has = ({ old }, id) => (old.notes ? old.notes.some((n) => idOf(n) === id) : !old.bytes || old.bytes.includes(id));
      const onlyIn = (owner, id) => !files.some((f) => f.owner !== owner && has(f, id));
      const again = new Set(); // whose copies the next start tries again
      let taken = 0;
      for (const { name, owner, old } of files) {
        const held = holds(owner);
        const mine = due.filter((x) => x.owner === owner);
        const olds = files.filter((f) => f.owner === owner).map((f) => f.old);
        const sole = soleIn(olds);
        const forgot = (id, k) => mine.some((x) => x.id === id)
          || (forgotten.has(id) && (forgotten.get(id) ? forgotten.get(id) === owner : !held.all.has(k) && onlyIn(owner, id)));
        // The sentence of a forgotten note is read from its own entry, for one that says the same under another id.
        const texts = new Set(olds.flatMap((o) => o.notes || []).filter((n) => idOf(n) && keyOf(n) !== null && sole(n.id) && forgot(n.id, keyOf(n))).map(keyOf));
        const marked = markedBy(mine);
        const { gone, keep, failed } = cut(name, held, { erased: (id, k) => forgot(id, k) || held.byId.has(id), said: (k) => texts.has(k) || marked(k), sole }, old);
        if (failed) { again.add(owner); continue; }
        taken += gone;
        const unknown = keep.filter((n) => !held.all.has(keyOf(n))).length;
        if (first && unknown) console.warn(`[memory] learning/${name} keeps ${unknown} of its notes that ${unknown === 1 ? 'is' : 'are'} not in memory: erased before in a way that cannot be told, or never moved`);
      }
      if (taken) console.log(`[memory] took ${taken} erased note${taken === 1 ? '' : 's'} out of the copies of the old files`);
      setMeta(TO_CLEAR, JSON.stringify(due.filter((x) => again.has(x.owner))));
      if (!again.size) setMeta(CLEARED, now());
    }, { immediate: true });
  }

  // A deleted bot leaves no file here: its copies, what an unfinished write left, its history and what was set aside of it.
  function removeBot(id) {
    const own = `${id}.json`;
    for (const at of [copies, dir]) {
      try {
        for (const f of filesIn(at)) if (f === own || f.startsWith(`${own}.`)) fs.rmSync(path.join(at, f), { force: true });
      } catch (e) { console.error(`[memory] a file of the deleted bot ${id} is still in learning${at === copies ? `/${COPIES}` : ''} (${e.code || e.message}); the next start tries again`); }
    }
  }
  // The bots with a copy or an unfinished file here that are certainly deleted. alive: the ids of the bots there are. gone:
  // those the list of deleted bots names. A bot neither names is deleted when nothing else of it is left: no note in memory
  // and no history file, which every bot with a copy has and only deleting it takes away.
  function deletedBots({ alive, gone }) {
    const here = filesIn(dir);
    const found = new Set();
    for (const f of [...filesIn(copies), ...here.filter((x) => x.endsWith('.tmp'))]) { const m = /^([\w-]+)\.json(\.|$)/.exec(f); if (m) found.add(m[1]); }
    for (const id of gone) if (here.some((f) => f.startsWith(`${id}.json`))) found.add(id);
    return [...found].filter((id) => {
      if (alive.has(id) || reserved.includes(id)) return false;
      if (gone.has(id)) return true;
      if (!holds(id).all.size && !here.some((f) => f.startsWith(`${id}.json`) && !f.endsWith('.tmp'))) return true;
      console.warn(`[memory] ${id} is no bot, but not all of it was deleted: its files in learning stay`);
      return false;
    });
  }

  return { takeOut, clearAtStart, forgottenUnread, nowRead, removeBot, deletedBots };
}

module.exports = { create, readOld, writeWhole, withNotes, filesIn, COPIES, UNREAD, TO_STRIP };
