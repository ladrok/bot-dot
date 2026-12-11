// An operator's model credential beside the Vault key, outside the harness configuration.
const fs = require('node:fs');
const path = require('node:path');
const { keyDir } = require('./vault');

function readModelKey(name) {
  const file = path.join(keyDir(), name);
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.mode & 0o077 || info.size > 4096) return null;
    const key = fs.readFileSync(fd, 'utf8').trim();
    return /^[\x21-\x7e]+$/.test(key) ? key : null;
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

module.exports = { readModelKey };
