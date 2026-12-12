// Loaded into the test server only. Record each synchronous read of this account's settings.
const fs = require('node:fs');
const path = require('node:path');
const settings = path.join(process.env.BOT_DOT_DATA, 'settings.json');
const read = fs.readFileSync;
fs.readFileSync = function (file, ...args) {
  if (file === settings) fs.appendFileSync(process.env.READ_LOG, '.');
  return read.call(this, file, ...args);
};
