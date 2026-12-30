// Reading and writing botdot's JSON files safely.
//   writeJson: a temp file, then a rename, so a crash mid-write leaves the old file whole.
//   readJson: a missing file is `fallback`. A damaged one is kept aside as <file>.broken-<time> and logged (without the
//   parser's message, which quotes the file), then `fallback` too, so the next save can't overwrite what was in it.
//   Other errors (permissions, disk) throw.
//   keepJson: writeJson for what this process holds in memory anyway. On a full disk (#2630) it does not throw: the file
//   waits, is written once there is room, and `waiting` gives what it will hold.
const fs = require('fs');
const path = require('path');
const { isFull } = require('./disk-space');

function writeJson(file, value, { mode } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), mode ? { mode } : undefined);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* what was thrown says it */ } // half a file, on a disk that may be full
    throw e;
  }
}

const AGAIN_MS = Number(process.env.BOT_DOT_SAVE_AGAIN_MS) || 15_000; // the variable is for the tests
/** @type {Map<string, () => any>} */
const unsaved = new Map(); // file -> what it is to hold, the longest waiting first
let timer = null;
function saveUnsaved() {
  for (const [file, value] of unsaved) {
    try { writeJson(file, value()); unsaved.delete(file); } catch (e) {
      if (isFull(e)) return; // nor is there room for the next one
      unsaved.delete(file);
      console.error(`[data] ${path.basename(file)} couldn't be saved: ${e.message}`);
    }
  }
  clearInterval(timer);
  timer = null;
}
process.on('exit', saveUnsaved);

// value(): what the file is to hold, asked at each try. makeRoom(): called once when the disk is full, before one more
// try: only for what must not be lost. Returns whether the disk had room for it without that.
function keepJson(file, value, { makeRoom = null } = {}) {
  for (let had = true; ; had = false) {
    try { writeJson(file, value()); unsaved.delete(file); return had; } catch (e) {
      if (!isFull(e)) throw e;
      if (makeRoom && had) { makeRoom(); continue; }
      if (!unsaved.has(file)) console.error(`[data] no room to save ${path.basename(file)}; it is saved once there is`);
      unsaved.set(file, value);
      timer ||= setInterval(saveUnsaved, AGAIN_MS).unref();
      return false;
    }
  }
}
// What a file that waits for room is to hold, or undefined.
const waiting = (file) => unsaved.get(file)?.();

function readJson(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
  try { return JSON.parse(text); } catch {
    const kept = `${file}.broken-${Date.now()}`;
    try { fs.renameSync(file, kept); } catch { /* it stays where it is */ }
    console.error(`[data] ${path.basename(file)} couldn't be read (it is no valid JSON); kept as ${path.basename(kept)}`);
    return fallback;
  }
}

module.exports = { writeJson, readJson, keepJson, waiting };
