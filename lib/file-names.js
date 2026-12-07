// Which file names a job that starts on a file counts (ADR 302). Apart from lib/file-trigger.js because the privilege
// broker's worker (lib/principal-fs-worker.js) reads a folder with it too, and neither may require the other.
const CONTROL = /[\u0000-\u001f\u007f]/;

// Whether `name` fits one glob `pattern`: `*` any letters (also none), `?` one letter, any other character itself. No
// regular expression: the owner's, the Chief's or a bot's text must never be able to run for long. The classic walk
// along both with a way back to the last `*` only: at most (name length x pattern length) steps, whatever the stars.
function globMatch(name, pattern) {
  let n = 0; let p = 0; let star = -1; let resume = 0;
  while (n < name.length) {
    if (p < pattern.length && pattern[p] === '*') { star = p++; resume = n; } // try the star as nothing first
    else if (p < pattern.length && (pattern[p] === '?' || pattern[p] === name[n])) { p++; n++; }
    else if (star >= 0) { p = star + 1; n = ++resume; } // let the last star take one more letter
    else return false;
  }
  while (p < pattern.length && pattern[p] === '*') p++;
  return p === pattern.length;
}

// Whether a file name is one the job's `names` count: "*.pdf", or several apart by commas ("*.pdf, *.png"), `*` any
// letters and `?` one; the case of a letter does not matter. No names: every name.
function matches(name, names) {
  if (!names) return true;
  const patterns = String(names).split(',').map((p) => p.trim().toLowerCase()).filter(Boolean);
  if (!patterns.length) return true;
  const lower = String(name).toLowerCase();
  return patterns.some((p) => globMatch(lower, p));
}

module.exports = { CONTROL, matches };
