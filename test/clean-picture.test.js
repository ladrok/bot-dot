// A Feedback picture is cleaned by copying the parts it needs (lib/front-door/clean-picture.js). What goes and what stays in
// a real photo of each type is tested where it is read: front-door-feedback.test.js and front-door-feedback-relay.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cleanPicture } = require('../lib/front-door/clean-picture');
const { PNG, JPEG, WEBP, chunk, photos } = require('./fixtures/pictures');

const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const hex = (s) => Buffer.from(s.replace(/\s/g, ''), 'hex');
const HIDDEN = Buffer.from('HIDDEN');
const riff = (...chunks) => {
  const rest = Buffer.concat([Buffer.from('WEBP'), ...chunks]);
  const head = Buffer.from('RIFF\0\0\0\0');
  head.writeUInt32LE(rest.length, 4);
  return Buffer.concat([head, rest]);
};
const part = (name, body) => { const head = Buffer.from(`${name}\0\0\0\0`); head.writeUInt32LE(body.length, 4); return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]); };

test('a photo cut short anywhere is not cleaned, so it is never passed on', () => {
  for (const { ext, bytes } of photos) {
    const end = bytes.indexOf('HIDDEN-TAIL');
    assert.ok(cleanPicture(TYPES[ext], bytes.subarray(0, end)), `${ext}: whole without the bytes after its end`);
    for (let n = 0; n < end; n++) assert.equal(cleanPicture(TYPES[ext], bytes.subarray(0, n)), null, `${ext} cut at ${n} of ${end}`);
  }
});

test('a picture with nothing hidden in it comes out as it went in, and cleaning twice changes nothing more', () => {
  for (const [type, make] of [['image/png', PNG], ['image/jpeg', JPEG], ['image/webp', WEBP]]) assert.ok(cleanPicture(type, make(500)).equals(make(500)), type);
  for (const { ext, bytes } of photos) { const once = cleanPicture(TYPES[ext], bytes); assert.ok(cleanPicture(TYPES[ext], once).equals(once), ext); assert.ok(once.length < bytes.length); }
});

test('a JPEG: a note between two scans and a small copy in its first segment go; restarts and FF bytes in the pixels stay', () => {
  const jfif = (w, h, rest = '') => hex(`ffe0 ${(16 + rest.length / 2).toString(16).padStart(4, '0')} 4a46494600 0102 01 0048 0048 ${w}${h} ${rest}`);
  const frame = hex('ffc2 000b 08 0001 0001 01 011100'), scan = hex('ffda 0008 01 0100 003f00 11ff0022ffd033'), end = hex('ffd9');
  const note = Buffer.concat([hex('fffe 0008'), HIDDEN]);
  const got = cleanPicture('image/jpeg', Buffer.concat([hex('ffd8'), jfif('01', '01', '484944'), frame, scan, note, scan, end]));
  assert.equal(got.toString('hex'), Buffer.concat([hex('ffd8'), jfif('00', '00'), frame, scan, scan, end]).toString('hex'));
});

test('a PNG: a wrong checksum, or a part it needs that is not known, is not cleaned', () => {
  const bad = PNG(100);
  bad[60] ^= 1;
  assert.equal(cleanPicture('image/png', bad), null);
  assert.equal(cleanPicture('image/png', Buffer.concat([PNG(100).subarray(0, 88), chunk('IEND', HIDDEN)])), null);
  const whole = PNG(100), before = whole.subarray(0, 33), after = whole.subarray(33);
  assert.equal(cleanPicture('image/png', Buffer.concat([before, chunk('NEED', HIDDEN), after])), null);
  assert.ok(cleanPicture('image/png', Buffer.concat([before, chunk('noTe', HIDDEN), after])).equals(whole));
});

test('a WebP that moves keeps its frames, without what is hidden between and inside them', () => {
  const header = (flags) => part('VP8X', Buffer.from([flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  const loop = part('ANIM', Buffer.alloc(6)), place = Buffer.alloc(16, 1), pixels = part('VP8L', Buffer.from('abc'));
  const got = cleanPicture('image/webp', riff(header(0x0e), loop, part('ANMF', Buffer.concat([place, pixels, part('noTe', HIDDEN)])), part('XMP ', HIDDEN), part('EXIF', HIDDEN)));
  assert.equal(got.toString('hex'), riff(header(0x02), loop, part('ANMF', Buffer.concat([place, pixels]))).toString('hex'));
});

test('a file made of more parts than a real picture has is not cleaned', () => {
  const many = (bytes) => Buffer.alloc(bytes.length * 100_001, bytes);
  const whole = { jpg: JPEG(100), png: PNG(100), webp: WEBP(100) };
  assert.equal(cleanPicture('image/jpeg', Buffer.concat([whole.jpg.subarray(0, 2), many(hex('ffdb0002')), whole.jpg.subarray(2)])), null);
  assert.equal(cleanPicture('image/png', Buffer.concat([whole.png.subarray(0, 33), many(chunk('IDAT', Buffer.alloc(0))), whole.png.subarray(33)])), null);
  assert.equal(cleanPicture('image/webp', riff(whole.webp.subarray(12), many(part('ALPH', Buffer.alloc(0))))), null);
});
