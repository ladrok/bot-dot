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
const KEPT = {
  jpg: ['e0', 'e1', 'e2', 'db', 'db', 'c0', 'c4', 'c4', 'c4', 'c4', 'da'],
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
  const same = (from, to, what) => assert.ok(from > 0 && to > from && b.includes(was.subarray(from, to)), `${ext}: ${what} is kept as it was`);
  if (ext === 'jpg') {
    same(was.indexOf('ICC_PROFILE') - 4, was.indexOf('ICC_PROFILE') - 2 + was.readUInt16BE(was.indexOf('ICC_PROFILE') - 2), 'the colour profile');
    same(was.indexOf(Buffer.from('ffdb', 'hex')), was.indexOf('HIDDEN-TAIL'), 'the picture');
  } else if (ext === 'png') {
    same(was.indexOf('iCCP'), was.indexOf('iCCP') + 4 + was.readUInt32BE(was.indexOf('iCCP') - 4) + 4, 'the colour profile');
    same(was.indexOf('IDAT'), was.indexOf('IDAT') + 4 + was.readUInt32BE(was.indexOf('IDAT') - 4) + 4, 'the picture');
  } else same(was.indexOf('ICCP'), was.indexOf('EXIF'), 'the colour profile and the picture');
}

module.exports = { PNG, JPEG, WEBP, chunk, photos, assertClean };
