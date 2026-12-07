// A job that starts when a new file arrives in a folder of its bot's files (ADR 302). botdot reads the folder's list
// once a minute, with no model, and compares it with the list it kept. This file is that comparison and what is kept;
// lib/bots.js (fileTick) reads the folders and starts the runs.
//
// What is kept, in data/file-triggers.json, apart from the jobs (no bot writes there):
//   { jobs: { "<botId>/<jobId>": { sig, files: { <name>: { size, mtimeMs, ino, done? } } } }, starts: [<ms>, …] }
// `sig` is the folder and the names the list was read for: a job whose folder or names changed has a new list.
// `done`: the file was there when the list began, or its run was started or waits in the bot's queue. A file without it
// is waiting: seen once, or held back (the bot's runs are held, or its run failed before it did the work).
// `run`: the id of the run started for it. `tries`, `retryAt`: how often its run failed for a passing reason, and when
// it is tried again (`reopen`).
const path = require('node:path');
const { readJson, writeJson } = require('./jsonfile');

const MAX_PER_HOUR = 20; // runs started by a file in an hour, all jobs of the account together
const HOUR_MS = 3600_000;
const MAX_FILES = 1000; // files read from one folder; a larger folder is read up to that many names, in name order
const { matches } = require('./file-names');
const { scanFolder } = require('./principal-fs-worker');

// The files of a folder of the bot's workspace, as a list: [{ name, size, mtimeMs, ino }], or null when the folder
// could not be read (a missing folder is an empty list: nothing is there yet). Only plain files that are no link, no
// hidden file (a name with a dot first: what a writer keeps while it works) and no name with a control character; the
// folder itself, once links are followed, must be inside the workspace. Read in ONE call (`scanFolderSync`): on a
// machine with separate users each call on a bot's folder is a blocking round trip to the privilege broker, and one
// for each of up to 1000 files, every minute, would stand the server still (lib/principal-fs-worker.js `scanFolder`).
function listFolder(fs, workspace, folder, names) {
  try { return (fs.scanFolderSync || scanFolder)(workspace, String(folder), names ? String(names) : '', MAX_FILES); } catch { return null; }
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
    if (old?.done) files[f.name] = { size: f.size, mtimeMs: f.mtimeMs, ino: f.ino, done: true, ...(old.run ? { run: old.run } : {}), ...(old.tries ? { tries: old.tries } : {}) };
    else {
      files[f.name] = { size: f.size, mtimeMs: f.mtimeMs, ino: f.ino, ...(old?.tries ? { tries: old.tries } : {}), ...(old?.retryAt ? { retryAt: old.retryAt } : {}) };
      if (old && old.size === f.size && old.mtimeMs === f.mtimeMs) ready.push(f);
    }
  }
  ready.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
  return { kept: { sig, files }, ready: ready.map((f) => f.name) };
}
// `runId`: the run that was started for it (or queued), so that a run that failed for a passing reason finds its file.
const markDone = (kept, name, runId) => { const f = kept.files[name]; if (f) { f.done = true; delete f.retryAt; if (runId) f.run = runId; } };
// The run `runId` of this job's list `kept` failed before it did the work (Claude signed out, a start that failed, the
// API failing): its file is open again, to start once `waits[tries]` minutes have passed, and at most `waits.length`
// times. Returns when it is tried again (ISO), or null when `kept` has no file of that run or its tries are used up.
function reopen(kept, runId, now, waits) {
  const entry = Object.values(kept?.files || {}).find((f) => f.run === runId);
  if (!entry || !entry.done || (entry.tries || 0) >= waits.length) return null;
  const at = new Date(now + waits[entry.tries || 0] * 60_000).toISOString();
  delete entry.done;
  delete entry.run;
  entry.tries = (entry.tries || 0) + 1;
  entry.retryAt = at;
  return at;
}
// The files `ready` of a list whose time has come (a reopened file waits for its `retryAt`).
const due = (kept, ready, now) => ready.filter((n) => !(Date.parse(kept.files[n]?.retryAt) > now));
// The file of a queued run that could not start (the queue dropped it) is open again at once: it was never run.
function reopenByName(kept, name) {
  const f = kept?.files?.[name];
  if (!f || !f.done) return false;
  delete f.done;
  delete f.run;
  return true;
}
// The place is part of it for a folder of the computer (ADR 310); a folder of the bot's files here is kept as it was.
const sigOf = (job) => `${job.folder}\u0000${job.names || ''}${job.root === 'computer' ? '\u0000computer' : ''}`;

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

module.exports = { MAX_PER_HOUR, MAX_FILES, matches, listFolder, look, markDone, reopen, reopenByName, due, sigOf, room, store };
