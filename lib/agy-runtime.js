// The pinned Antigravity CLI (`agy`) of the operator pilot (ADR 352) and of every account's Google sign-in (ADR 356, ADR 359):
// which release, where it is kept, and whether it can run here. Google's licence does not allow redistributing it, so the image never holds it: lib/agy-install.js
// downloads this release into the runtime volume and checks its SHA-256.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const VERSION = '1.5.29';
const RELEASE = `https://github.com/google-antigravity/antigravity-cli/releases/download/${VERSION}`;
// The archive of each platform holds one executable, `antigravity`. The server image is glibc, so Linux has the
// glibc archives; macOS is for a development server and the tests.
const ASSETS = {
  'linux-x64': { file: 'agy_cli_linux_x64.tar.gz', sha256: '617ab53be8c77ad6c496ca9d3d108f569612b82785d639c69c45b0075b263555' },
  'linux-arm64': { file: 'agy_cli_linux_arm64.tar.gz', sha256: 'b9669b72775e0fe604ae71389b2b4fd34bf4a0dc8ed4edae7806349a677a6a20' },
  'darwin-arm64': { file: 'agy_cli_mac_arm64.tar.gz', sha256: '66fd36a9d337ab7328d1c5fc617724c2bc1e4cd42918c4cb59dcaa8e4c26e664' },
  'darwin-x64': { file: 'agy_cli_mac_x64.tar.gz', sha256: '3a7daf4897fca675e52cba96a81a94feb8f62d78812b22c27d80621f3acecf5d' },
};
const asset = (platform = process.platform, arch = process.arch) => ASSETS[`${platform}-${arch}`] || null;

// The volume the install keeps its runtimes in (compose.yaml). Root writes it and every bot's user may run what is in it.
const runtimeDir = () => process.env.BOT_DOT_RUNTIME_DIR || '/opt/botdot-runtime';
const home = () => path.join(runtimeDir(), 'agy');
const bin = () => process.env.AGY_BIN || path.join(home(), VERSION, 'antigravity');

// The operator's switch of the pilot: one bot and one model of the Google account the operator signed in by hand (ADR 352).
const bot = () => process.env.BOT_DOT_AGY_PILOT_BOT || '';
const model = () => /^[\w.-]{1,100}$/.test(process.env.BOT_DOT_AGY_MODEL || '') ? process.env.BOT_DOT_AGY_MODEL : '';
const enabled = () => !!bot() && !!model() && process.env.BOT_DOT_MANAGED !== '1';

// A folder the operator signed `agy` in to by hand (`antigravity acp --login --gemini-dir=<folder>`): each run starts from a copy.
const signInDir = () => process.env.BOT_DOT_AGY_SIGNIN_DIR || '';

// `agy` serves its own parts on two ports of 127.0.0.1. With this in its environment it refuses a call without the key (ADR 380): a
// new one for each process, and botdot needs none of it.
const serviceKey = () => ({ ANTIGRAVITY_SERVER_CSRF_TOKEN: crypto.randomBytes(32).toString('hex') });

function installed() {
  if (process.getuid?.() === 0 || process.platform === 'win32' || !path.isAbsolute(bin())) return false;
  try {
    const executable = fs.realpathSync(bin());
    fs.accessSync(executable, fs.constants.X_OK);
    return fs.statSync(executable).isFile();
  } catch { return false; }
}
const available = () => enabled() && installed();
// The account connection is on for every account, self-hosted and managed alike (ADR 359): it works wherever the pinned executable is there.
const accountAvailable = () => installed();
// What the privilege broker leaves when its download of the pinned release failed (lib/agy-install.js keep): the server reads it.
const failedMarker = () => path.join(home(), `${VERSION}.failed`);
// Why the account connection can't be used here, or '' when it can (ADR 359): `root` (agy never runs as root), `unsupported` (no
// release for this system), `downloading` (the broker is fetching it, BOT_DOT_AGY_FETCHING), `failed` (its download failed and
// is retried) or `missing` (nothing fetches it: a server without the broker, or an AGY_BIN that is not there).
function problem() {
  if (installed()) return '';
  if (process.getuid?.() === 0) return 'root';
  if (!process.env.AGY_BIN && (process.platform === 'win32' || !asset())) return 'unsupported';
  if (process.env.AGY_BIN || process.env.BOT_DOT_AGY_FETCHING !== '1') return 'missing';
  return fs.existsSync(failedMarker()) ? 'failed' : 'downloading';
}

module.exports = { VERSION, RELEASE, ASSETS, asset, runtimeDir, home, bin, bot, model, enabled, signInDir, serviceKey, installed, available, accountAvailable, failedMarker, problem };
