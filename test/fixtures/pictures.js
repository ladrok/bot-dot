// Pictures for the Feedback tests. photos: one small picture as a JPEG, a PNG and a WebP that each carry a place, notes and
// a date (feedback-pictures/make.py), with what may not be left in it and what must be. PNG, JPEG, WEBP: a picture of
// each type with nothing hidden in it, of exactly `size` bytes, sound in its structure but not in its pixels.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function chunk(type, body) {
  const out = Buffer.alloc(body.length + 12);
  out.writeUInt32BE(body.length);
  out.write(type, 4, 'latin1');
  body.copy(out, 8);
  out.writeUInt32BE(zlib.crc32(out.subarray(4, body.length + 8)), body.length + 8);
  return out;
}
const HEADER = chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
const END = chunk('IEND', Buffer.alloc(0));
const PNG = (size = 64) => Buffer.concat([SIGNATURE, HEADER, chunk('IDAT', Buffer.alloc(size - 57, 1)), END]);
const FRAME = Buffer.from('ffd8ffc0000b080001000101011100ffda0008010100003f00', 'hex');
const JPEG = (size = 64) => Buffer.concat([FRAME, Buffer.alloc(size - FRAME.length - 2, 2), Buffer.from([0xff, 0xd9])]);
const WEBP = (size = 64) => {
  const out = Buffer.alloc(size, 3);
  out.write('RIFF', 0, 'latin1'); out.writeUInt32LE(size - 8, 4); out.write('WEBPVP8L', 8, 'latin1'); out.writeUInt32LE(size - 20, 16);
  return out;
};

const photo = (ext) => fs.readFileSync(path.join(__dirname, 'feedback-pictures', `photo.${ext}`));
const photos = ['jpg', 'png', 'webp'].map((ext) => ({ ext, bytes: photo(ext) }));
// The rotation alone, as EXIF: one entry, Orientation (0x0112), a short, 6.
const TURN = Buffer.from('49492a00080000000100120103000100000006000000' + '00000000', 'hex');
// The entry of EXIF data that leads to the place.
const GPS_ENTRY = Buffer.from('88250004', 'hex');
// The chunks of a PNG or a WebP, or a JPEG's segments up to its pixels, by name.
function parts(b) {
  const names = [];
  if (b[0] === 0xff) for (let at = 2; at < b.length; at += 2 + b.readUInt16BE(at + 2)) { names.push(b[at + 1].toString(16)); if (b[at + 1] === 0xda) break; }
  else if (b[0] === 0x89) for (let at = 8; at < b.length; at += 12 + b.readUInt32BE(at)) names.push(b.toString('latin1', at + 4, at + 8));
  else for (let at = 12; at < b.length; at += 8 + b.readUInt32LE(at + 4) + (b.readUInt32LE(at + 4) % 2)) names.push(b.toString('latin1', at, at + 4));
  return names;
}
// The colour profile in the picture `b`, and its tags by name.
function profile(b) {
  const at = b.indexOf(b[0] === 0xff ? 'ICC_PROFILE' : b[0] === 0x89 ? 'iCCP' : 'ICCP');
  if (b[0] === 0xff) return b.subarray(at + 14, at - 2 + b.readUInt16BE(at - 2));
  if (b[0] === 0x89) return zlib.inflateSync(b.subarray(b.indexOf(0, at + 4) + 2, at + 4 + b.readUInt32BE(at - 4)));
  return b.subarray(at + 8, at + 8 + b.readUInt32LE(at + 4));
}
const tags = (p) => Object.fromEntries(Array.from({ length: p.readUInt32BE(128) }, (_, n) => 132 + n * 12).map((at) => [p.toString('latin1', at, at + 4), p.subarray(p.readUInt32BE(at + 4), p.readUInt32BE(at + 4) + p.readUInt32BE(at + 8)).toString('hex')]));
const KEPT = {
  jpg: ['e0', 'e2', 'e1', 'db', 'db', 'c0', 'c4', 'c4', 'c4', 'c4', 'da'],
  png: ['IHDR', 'iCCP', 'eXIf', 'IDAT', 'IEND'],
  webp: ['VP8X', 'ICCP', 'VP8 ', 'EXIF'],
};
// Fails unless `b` is the photo `ext` without what was hidden in it, and with its pixels, colour profile and rotation.
function assertClean(ext, b) {
  const was = photo(ext);
  assert.ok(was.includes('HIDDEN') && was.includes(GPS_ENTRY), 'the sample carries a place');
  assert.ok(!b.includes('HIDDEN'), `${ext}: nothing hidden is left`);
  assert.ok(!b.includes(GPS_ENTRY), `${ext}: no GPS entry is left`);
  assert.deepEqual(parts(b), KEPT[ext]);
  assert.ok(b.includes(TURN), `${ext}: the rotation is kept`);
  const old = profile(was), now = profile(b), HIDDEN = Buffer.from('HIDDEN', 'utf16le').swap16();
  assert.ok(old.includes(HIDDEN), 'the sample names a screen');
  assert.ok(!now.includes(HIDDEN), `${ext}: the colour profile names no screen`);
  const { desc, cprt, ...colours } = tags(now), { desc: _desc, cprt: _cprt, ...before } = tags(old);
  assert.ok(desc && cprt, 'the two texts a profile must have');
  assert.equal(Object.keys(colours).length, 9);
  assert.deepEqual(colours, before, `${ext}: the colours of the profile are kept`);
  const same = (from, to) => assert.ok(from > 0 && to > from && b.includes(was.subarray(from, to)), `${ext}: the picture is kept as it was`);
  if (ext === 'jpg') same(was.indexOf(Buffer.from('ffdb', 'hex')), was.indexOf('HIDDEN-TAIL'));
  else if (ext === 'png') same(was.indexOf('IDAT'), was.indexOf('IDAT') + 8 + was.readUInt32BE(was.indexOf('IDAT') - 4));
  else same(was.indexOf('VP8 '), was.indexOf('EXIF'));
}

module.exports = { PNG, JPEG, WEBP, chunk, photos, assertClean };
