const fs = require('node:fs');
const path = require('node:path');

const VERSION = '3.2.2';
const bin = () => process.env.VIBE_APP_SERVER_BIN || '/opt/vibe/bin/vibe-app-server';
const enabled = () => ['', '1'].includes(process.env.BOT_DOT_VIBE_ENABLED || '') && process.env.BOT_DOT_MANAGED !== '1';
const available = () => process.env.BOT_DOT_VIBE_ENABLED === '1' && planAvailable();

function planAvailable() {
  if (!enabled() || process.getuid?.() === 0 || process.platform === 'win32' || !path.isAbsolute(bin())) return false;
  try {
    const executable = fs.realpathSync(bin());
    fs.accessSync(executable, fs.constants.X_OK);
    if (!fs.statSync(executable).isFile()) return false;
    if (process.env.BOT_DOT_TEST_TICK === '1') return true;
    const metadata = path.resolve(executable, '..', '..', 'lib', 'python3.12', 'site-packages', `mistral_vibe-${VERSION}.dist-info`, 'METADATA');
    return /^Name: mistral-vibe$/m.test(fs.readFileSync(metadata, 'utf8'));
  } catch { return false; }
}

module.exports = { VERSION, bin, enabled, available, planAvailable };
