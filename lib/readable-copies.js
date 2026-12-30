// The readable copy of a document in uploads/ (lib/uploads.js): its text in <file>.txt beside it, read in a thread
// (lib/text-reader.js). A copy is made once: which contents gave no text, and where the copy of the others is, is kept by
// their hash in botdot's own data folder (file-texts.json), which no bot writes. So a file that gave none is read again
// neither after a restart nor under another name or in another bot's folder, and a changed one is read anew.
const crypto = require('node:crypto');
const path = require('node:path');
const { addAbortSignal } = require('node:stream');
const fs = require('./principal-fs');
const reader = require('./text-reader');
const { readJson, keepJson } = require('./jsonfile');
const { EXTENSIONS } = require('./office-text');

const MAX_BYTES = 25 * 1024 * 1024; // a larger document is there for the bot as a file, without a copy
const KEPT = 2000; // contents remembered, the newest
const TRIES = 2; // reads a restart may cut short before the content is left alone
const READABLE = new Set(['pdf', ...EXTENSIONS]);

const extOf = (name) => (String(name).match(/\.([a-z0-9]{1,8})$/i)?.[1] || '').toLowerCase();
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const stampOf = (st) => `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;

// ---------- what is known of a content ----------
// "<hash>.<ext>" -> { none: true, error?, code? } (it gave no text), { copy, text } (its copy's path and that text's
// hash) or { tries } (being read).
let file = null; // file-texts.json, once keepIn named the data folder; until then this process alone remembers
let known = new Map();
function keepIn(dataDir) {
  file = path.join(dataDir, 'file-texts.json');
  let kept = {};
  try { kept = readJson(file, {}) || {}; } catch (e) { console.error(`[files] ${e.message}`); }
  known = new Map(Object.entries(kept));
}
function note(key, value) {
  known.delete(key);
  if (value) known.set(key, value);
  for (const oldest of known.keys()) { if (known.size <= KEPT) break; known.delete(oldest); }
  if (file) try { keepJson(file, () => Object.fromEntries(known)); } catch (e) { console.error(`[files] what was read couldn't be kept: ${e.message}`); }
}

// ---------- reading ----------

// The bytes of a plain file of at most MAX_BYTES.
async function bytesOf(abs, signal) {
  const chunks = [];
  let size = 0;
  for await (const c of addAbortSignal(signal, fs.createReadStream(abs, { plain: MAX_BYTES }))) {
    size += c.length;
    if (size > MAX_BYTES) throw new Error('It grew past the largest file that is read.');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

const going = new Map(); // "<hash>.<ext>" -> its read, so that one content handed to several bots is read once
// The text of a content, or null when it gives none. Throws where the content itself is refused (OFFICE_EXPANSION).
async function textOf(key, bytes, ext, signal) {
  const there = known.get(key);
  if (there?.none) { if (there.code) throw Object.assign(new Error(there.error), { code: there.code }); return null; }
  if (there?.copy) {
    const text = await bytesOf(there.copy, signal).catch(() => null);
    signal.throwIfAborted();
    if (text && sha(text) === there.text) return text.toString('utf8');
  }
  while (going.has(key)) {
    // It ends with the turn that began it: this one, which has time left, then reads by itself.
    try { return await going.get(key); } catch (e) { if (e.ofFile) throw e; signal.throwIfAborted(); }
  }
  going.set(key, read(key, bytes, ext, signal).finally(() => going.delete(key)));
  return going.get(key);
}
async function read(key, bytes, ext, signal) {
  const tries = known.get(key)?.tries || 0;
  if (tries >= TRIES) { note(key, { none: true }); return null; }
  note(key, { tries: tries + 1 }); // before it starts: a server that ends meanwhile knows it was at this one
  try {
    const text = await reader.file(bytes, ext, { signal });
    note(key, text ? null : { none: true }); // where its copy is, is noted once that is written (keep)
    return text || null;
  } catch (e) {
    note(key, e.ofFile ? { none: true, ...(e.code === 'OFFICE_EXPANSION' ? { code: e.code, error: e.message } : {}) } : null);
    // Not the file's fault: thrown, so that it is not taken for a file without text.
    if (!e.ofFile || e.code === 'OFFICE_EXPANSION') throw e;
    return null;
  }
}
const inTurn = reader.takeTurns(); // a file waits its turn before its bytes are taken into memory
// The text a copy of the file at `abs` holds, for one that `ext` names: null when there is none to make.
// Resolves { text, keep(copy) }: keep is called once the copy stands at that path, and the same content handed on is
// copied from it.
const readFor = async (abs, ext) => (READABLE.has(ext) ? inTurn((signal) => readNow(abs, ext, signal)) : null);
async function readNow(abs, ext, signal) {
  const st = fs.lstatSync(abs);
  if (!st.isFile() || st.size > MAX_BYTES) return null;
  const bytes = await bytesOf(abs, signal);
  const key = `${sha(bytes)}.${ext}`;
  const text = await textOf(key, bytes, ext, signal);
  return text ? { text, keep: (copy) => note(key, { copy, text: sha(text) }) } : null;
}

// ---------- the copy beside a file ----------

const making = new Map(); // path -> its copy being made
const without = new Map(); // path -> the stamp of a file that is known to give no copy: a run asks for each file it is told of

// Makes the copy of a file that has none. Resolves when it is there, or when there is none to have; never rejects.
function make(abs) {
  if (!READABLE.has(extOf(abs))) return Promise.resolve();
  if (!making.has(abs)) making.set(abs, makeNow(abs).catch(() => { /* the original is still there, and a run is told so */ }).finally(() => making.delete(abs)));
  return making.get(abs);
}
async function makeNow(abs) {
  const copy = `${abs}.txt`;
  if (fs.existsSync(copy)) return;
  const st = fs.lstatSync(abs);
  if (!st.isFile()) return; // a link leads to what may not be this workspace's
  const stamp = stampOf(st);
  if (without.get(abs) === stamp) return;
  const got = await readFor(abs, extOf(abs)).catch((e) => { if (e.code === 'OFFICE_EXPANSION') return null; throw e; });
  // Deleted, moved or changed while it was read: this text is not that file's.
  if (stampOf(fs.lstatSync(abs)) !== stamp || fs.existsSync(copy)) return;
  if (!got) { if (without.size >= KEPT) without.clear(); without.set(abs, stamp); return; }
  const partial = path.join(path.dirname(abs), `.upload-${crypto.randomUUID()}.part`);
  try {
    fs.writeFileSync(partial, got.text, { flag: 'wx', mode: 0o644 });
    fs.renameSync(partial, copy);
  } finally { fs.rmSync(partial, { force: true }); }
  got.keep(copy);
}

module.exports = { keepIn, readFor, make, extOf, MAX_BYTES };
