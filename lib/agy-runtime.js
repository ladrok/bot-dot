// The pinned Antigravity CLI (`agy`) of the operator pilot (ADR 352): which release, where it is kept, and whether the
// operator switched it on. Google's licence does not allow redistributing it, so the image never holds it: lib/agy-install.js
// downloads this release into the runtime volume and checks its SHA-256.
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
// The operator's switch of the account connection (ADR 354): a self-hosted install where each account may sign in with Google.
const accountEnabled = () => process.env.BOT_DOT_AGY_ENABLED === '1' && process.env.BOT_DOT_MANAGED !== '1';
// Either switch: the executable is installed and the broker lets it run.
const switchedOn = () => enabled() || accountEnabled();

// A folder the operator signed `agy` in to by hand (`antigravity acp --login --gemini-dir=<folder>`): each run starts from a copy.
const signInDir = () => process.env.BOT_DOT_AGY_SIGNIN_DIR || '';

function installed() {
  if (process.getuid?.() === 0 || process.platform === 'win32' || !path.isAbsolute(bin())) return false;
  try {
    const executable = fs.realpathSync(bin());
    fs.accessSync(executable, fs.constants.X_OK);
    return fs.statSync(executable).isFile();
  } catch { return false; }
}
const available = () => enabled() && installed();
// The account connection is offered only where the operator switched it on and the pinned executable is there.
const accountAvailable = () => accountEnabled() && installed();

module.exports = { VERSION, RELEASE, ASSETS, asset, runtimeDir, home, bin, bot, model, enabled, accountEnabled, switchedOn, signInDir, installed, available, accountAvailable };
