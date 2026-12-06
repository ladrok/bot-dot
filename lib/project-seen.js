// When the owner last looked at each project (#1886, ADR 285): the schedule reads a project's cards only while it was
// seen in the last 7 days (lib/project-cards.js due). Set by the owner's own requests alone (lib/routes/company.js), never
// by the Chief's or a bot's, so nobody keeps a project's cards fresh by reading them.
//
// Kept in memory, and written to data/project-seen.json at most once an hour: an open board polls often, and a look needs
// no more than a day's accuracy against a 7 day window; a restart loses at most the last hour of looks.
const path = require('path');
const { readJson, writeJson } = require('./jsonfile');

const DATA_DIR = process.env.BOT_DOT_DATA || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'project-seen.json');
const WRITE_EVERY_MS = 60 * 60 * 1000;

function create({ file = FILE, now = () => new Date() } = {}) {
  const raw = readJson(file, {});
  const seen = new Map(Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {})
    .filter(([, at]) => typeof at === 'string' && !Number.isNaN(Date.parse(at))));
  let wrote = null; // when the file was written last: ms
  function write() {
    wrote = now().getTime();
    try { writeJson(file, Object.fromEntries(seen)); } catch (e) { console.error(`[seen] ${e.message}`); }
  }
  const stamp = () => now().toISOString();
  return {
    at: (pid) => seen.get(pid),
    // The owner looked at the project now. Memory at once; the file when it was not written in the last hour.
    mark(pid) {
      seen.set(pid, stamp());
      if (wrote === null || now().getTime() - wrote >= WRITE_EVERY_MS) write();
    },
    // A project with no record is seen now, once: botdot that had none (an update, a new project) gives the schedule
    // a week to find the owner looking, and an old record is never moved.
    seed(pids) {
      let any = false;
      for (const pid of pids) if (!seen.has(pid)) { seen.set(pid, stamp()); any = true; }
      if (any) write();
    },
    // A deleted project is forgotten.
    drop(pid) { if (seen.delete(pid)) write(); },
  };
}

module.exports = { create, WRITE_EVERY_MS };
