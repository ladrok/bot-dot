// Preloaded into a botdot server (NODE_OPTIONS=--require) to give it a full disk: while the file $FULL_DISK exists, what is
// written in the server's data folder fails with ENOSPC, as on a real one. Removing .spare there gives as many bytes of room
// as the file says (none when it is empty); writing the file again takes back what is left of them.
const fs = require('fs');
const path = require('path');

const FLAG = process.env.FULL_DISK;
const DATA = path.resolve(process.env.BOT_DOT_DATA || '/nowhere');
if (FLAG && path.basename(process.argv[1] || '') === 'server.js') {
  const real = { ...fs };
  let room = 0;
  const inData = (file) => typeof file === 'string' && path.resolve(file).startsWith(DATA + path.sep);
  const take = (file, bytes) => {
    if (!inData(file) || !real.existsSync(FLAG)) return;
    if (bytes <= room) { room -= bytes; return; }
    room = 0;
    throw Object.assign(new Error(`ENOSPC: no space left on device, write '${file}'`), { code: 'ENOSPC', errno: -28, syscall: 'write', path: file });
  };
  const sizeOf = (data) => (typeof data === 'string' ? Buffer.byteLength(data) : data?.byteLength ?? 1);
  // As on a real disk, the file is made and stays empty.
  fs.writeFileSync = (file, data, options) => {
    try { take(file, sizeOf(data)); } catch (e) { real.writeFileSync(file, '', options); throw e; }
    return real.writeFileSync(file, data, options);
  };
  fs.appendFileSync = (file, data, options) => { take(file, sizeOf(data)); return real.appendFileSync(file, data, options); };
  fs.mkdirSync = (dir, options) => { if (!real.existsSync(dir)) take(dir, 1); return real.mkdirSync(dir, options); };
  fs.rmSync = (file, options) => {
    if (file === path.join(DATA, '.spare') && real.existsSync(file) && real.existsSync(FLAG)) room = Number(real.readFileSync(FLAG, 'utf8')) || 0;
    return real.rmSync(file, options);
  };
}
