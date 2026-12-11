// The pinned Antigravity CLI the tests run: BOT_DOT_NATIVE_AGY names one, or in CI (and with BOT_DOT_AGY_FETCH=1) the release is
// downloaded once into a folder of the machine's temporary files, checked against its SHA-256 as an install does (lib/agy-install.js).
// Where there is none, `skip` says why and the tests that need it do not run.
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const install = require('../../lib/agy-install');
const runtime = require('../../lib/agy-runtime');

let found = null;
async function agyBinary() {
  if (found) return found;
  if (process.env.BOT_DOT_NATIVE_AGY) {
    return (found = fs.existsSync(process.env.BOT_DOT_NATIVE_AGY) ? { bin: process.env.BOT_DOT_NATIVE_AGY } : { skip: `BOT_DOT_NATIVE_AGY (${process.env.BOT_DOT_NATIVE_AGY}) does not exist` });
  }
  if (!process.env.CI && process.env.BOT_DOT_AGY_FETCH !== '1') return (found = { skip: 'set BOT_DOT_NATIVE_AGY to an Antigravity CLI, or BOT_DOT_AGY_FETCH=1 to download the pinned release' });
  if (!runtime.asset()) return (found = { skip: `Antigravity CLI has no release for ${process.platform} ${process.arch}` });
  try {
    return (found = { bin: await install.ensure({ dir: path.join(os.tmpdir(), `botdot-agy-${process.getuid?.() ?? 0}`) }) });
  } catch (e) { return (found = { skip: `the pinned Antigravity CLI could not be downloaded: ${e.message}` }); }
}
module.exports = { agyBinary };
