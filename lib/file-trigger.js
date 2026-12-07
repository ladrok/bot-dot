// A job that starts when a new file arrives in a folder of its bot's files (ADR 302). botdot reads the folder's list
// once a minute, with no model, and compares it with the list it kept. This file is that comparison and what is kept;
// lib/bots.js (fileTick) reads the folders and starts the runs.
//
// What is kept, in data/file-triggers.json, apart from the jobs (no bot writes there):
//   { jobs: { "<botId>/<jobId>": { sig, files: { <name>: { size, mtimeMs, ino, done? } } } }, starts: [<ms>, …] }
// `sig` is the folder and the names the list was read for: a job whose folder or names changed has a new list.
// `done`: the file was there when the list began, or its run was started. A file without it is waiting: seen once.
const path = require('node:path');
const { readJson, writeJson } = require('./jsonfile');

const MAX_PER_HOUR = 20; // runs started by a file in an hour, all jobs of the account together
const HOUR_MS = 3600_000;
const MAX_FILES = 1000; // files read from one folder; a larger folder is read up to that many names, in name order
const CONTROL = /[\u0000-\u001f\u007f]/;

// Whether a file name is one the job's `names` count: "*.pdf", or several apart by commas ("*.pdf, *.png"), `*` any
// letters and `?` one; the case of a letter does not matter. No names: every name.
function matches(name, names) {
  if (!names) return true;
  const patterns = String(names).split(',').map((p) => p.trim()).filter(Boolean);
  if (!patterns.length) return true;
  return patterns.some((p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i').test(name));
}

// The files of a folder of the bot's workspace, as a list: [{ name, size, mtimeMs, ino }], or null when the folder
// could not be read (a missing folder is an empty list: nothing is there yet). Only plain files that are no link, no
// hidden file (a name with a dot first: what a writer keeps while it works) and no name with a control character; the
// folder itself, once links are followed, must be inside the workspace.
function listFolder(fs, workspace, folder, names) {
  let root;
  let dir;
  try { root = fs.realpathSync(workspace); } catch { return null; } // no workspace: nothing is known of the folder
  try { dir = fs.realpathSync(path.join(workspace, folder)); } catch (e) { return e.code === 'ENOENT' || e.code === 'ENOTDIR' ? [] : null; }
  if (dir !== root && !dir.startsWith(`${root}${path.sep}`)) return null;
  let entries;
  try { entries = fs.readdirSync(dir); } catch (e) { return e.code === 'ENOENT' ? [] : null; }
  const out = [];
  for (const name of entries.filter((n) => !n.startsWith('.') && !CONTROL.test(n) && matches(n, names)).sort().slice(0, MAX_FILES)) {
    try {
      const st = fs.lstatSync(path.join(dir, name));
      if (st.isFile()) out.push({ name, size: st.size, mtimeMs: st.mtimeMs, ino: st.ino || 0 });
    } catch { /* gone since the list was read */ }
  }
  return out;
}

// One look at a folder: what is kept for it after this list, and which files are new. `prev` is what was kept, or
// null; `sig` the folder and names this list is for. A file is new when it was not there at the last look and its
// size and time stood still across two looks, so a file still being written starts nothing; the files that were there
// when the list began never are. A file that only has another name (the same file, size and time, whose old name is
// gone) is the same file. Returns { kept, ready }: `ready` are the new files, the oldest first; the caller marks each
// one `done` (`markDone`) when it started its run.
function look(prev, sig, listing) {
  const files = {};
  if (!prev || prev.sig !== sig) {
    for (const f of listing) files[f.name] = { size: f.size, mtimeMs: f.mtimeMs, ino: f.ino, done: true };
    return { kept: { sig, files }, ready: [] };
  }
  const there = new Set(listing.map((f) => f.name));
  const renamed = Object.entries(prev.files).filter(([n]) => !there.has(n));
  const ready = [];
  for (const f of listing) {
    let old = prev.files[f.name];
    if (!old && f.ino) {
      const i = renamed.findIndex(([, o]) => o.ino === f.ino && o.size === f.size && o.mtimeMs === f.mtimeMs);
      if (i >= 0) old = renamed.splice(i, 1)[0][1];
    }
    if (old?.done) files[f.name] = { size: f.size, mtimeMs: f.mtimeMs, ino: f.ino, done: true };
    else {
      files[f.name] = { size: f.size, mtimeMs: f.mtimeMs, ino: f.ino };
      if (old && old.size === f.size && old.mtimeMs === f.mtimeMs) ready.push(f);
    }
  }
  ready.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
  return { kept: { sig, files }, ready: ready.map((f) => f.name) };
}
const markDone = (kept, name) => { if (kept.files[name]) kept.files[name].done = true; };
const sigOf = (job) => `${job.folder}\u0000${job.names || ''}`;

// How many runs a file may still start now, of the hour's MAX_PER_HOUR.
const room = (starts, now) => Math.max(0, MAX_PER_HOUR - starts.filter((t) => now - t < HOUR_MS && t <= now).length);

// What is kept, on disk. `all` is read at each minute and written when it changed.
function store(dataDir) {
  const FILE = path.join(dataDir, 'file-triggers.json');
  return {
    read() {
      const all = readJson(FILE, {});
      return { jobs: all && typeof all.jobs === 'object' && all.jobs ? all.jobs : {}, starts: Array.isArray(all?.starts) ? all.starts.filter(Number.isFinite) : [] };
    },
    // A bot is deleted: nothing is kept of its jobs' folders.
    forget(botId) {
      const all = this.read();
      const before = JSON.stringify(all);
      for (const key of Object.keys(all.jobs)) if (key.startsWith(`${botId}/`)) delete all.jobs[key];
      this.write(all, before);
    },
    write(all, before) {
      if (JSON.stringify(all) !== before) writeJson(FILE, all);
    },
  };
}

module.exports = { MAX_PER_HOUR, MAX_FILES, matches, listFolder, look, markDone, sigOf, room, store };
