// Which file names a job that starts on a file counts (ADR 302). Apart from lib/file-trigger.js because the privilege
// broker's worker (lib/principal-fs-worker.js) reads a folder with it too, and neither may require the other.
const CONTROL = /[\u0000-\u001f\u007f]/;

// Whether a file name is one the job's `names` count: "*.pdf", or several apart by commas ("*.pdf, *.png"), `*` any
// letters and `?` one; the case of a letter does not matter. No names: every name.
function matches(name, names) {
  if (!names) return true;
  const patterns = String(names).split(',').map((p) => p.trim()).filter(Boolean);
  if (!patterns.length) return true;
  return patterns.some((p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i').test(name));
}

module.exports = { CONTROL, matches };
