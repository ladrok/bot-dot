// A Feedback picture is cleaned by copying the parts it needs (lib/front-door/clean-picture.js). What goes and what stays in
// a real photo of each type is tested where it is read: front-door-feedback.test.js and front-door-feedback-relay.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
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

test('a photo cut short is not cleaned, unless a browser draws it as far as it goes: then it gets an end; nothing hidden is ever left', () => {
  for (const { ext, bytes } of photos) {
    const end = bytes.indexOf('HIDDEN-TAIL'), whole = cleanPicture(TYPES[ext], bytes.subarray(0, end));
    assert.ok(whole, ext);
    // From where a browser draws it: a JPEG's first pixels, a PNG's last chunk, and never a WebP, which says its length.
    const from = { jpg: bytes.lastIndexOf(hex('ffda')) + 15, png: end - 12, webp: end }[ext];
    for (let n = 0; n < end; n++) {
      const got = cleanPicture(TYPES[ext], bytes.subarray(0, n));
      assert.equal(!!got, n >= from, `${ext} cut at ${n} of ${end}`);
      assert.ok(!got?.includes('HIDDEN'));
    }
    if (ext === 'jpg') assert.ok(cleanPicture(TYPES[ext], bytes.subarray(0, end - 2)).equals(whole));
    if (ext === 'png') assert.ok(cleanPicture(TYPES[ext], bytes.subarray(0, end - 12)).equals(whole));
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

test('a JPEG keeps how its colours are stored (CMYK), its restarts and its number of lines, and not what else is in those segments', () => {
  const adobe = '41646f6265 0064 0000 0000 02', start = hex('ffd8'), rest = hex('ffdd 0004 0008' + 'ffc0 0014 08 0000 0001 04 011100 021100 031100 041100' + 'ffda 000e 04 0100 0200 0300 0400 003f00 11 ffffd0 22 ffdc 0004 0001 ffd9');
  const got = cleanPicture('image/jpeg', Buffer.concat([start, hex(`ffee 0014 ${adobe}`), HIDDEN, hex('ffeb 0008'), HIDDEN, hex('ffc8 0008'), HIDDEN, HIDDEN, hex('ffd0 ff01'), rest]));
  assert.equal(got.toString('hex'), Buffer.concat([start, hex(`ffee 000e ${adobe}`), rest]).toString('hex'), 'and bytes between two segments go');
});

test('a PNG keeps its palette, transparency, colours and frames; one of those with a wrong size or checksum goes, as in a browser', () => {
  const sizes = { PLTE: 6, tRNS: 2, cHRM: 32, gAMA: 4, sRGB: 1, cICP: 4, bKGD: 1, pHYs: 9, acTL: 8, fcTL: 26 };
  const whole = PNG(100), before = whole.subarray(0, 33), after = whole.subarray(33);
  const all = Object.entries(sizes).map(([name, size]) => chunk(name, Buffer.alloc(size, 1)));
  const moves = Buffer.concat([before, ...all, after.subarray(0, -12), chunk('fcTL', Buffer.alloc(26, 2)), chunk('fdAT', Buffer.alloc(9)), after.subarray(-12)]);
  assert.ok(cleanPicture('image/png', moves).equals(moves));
  const wrong = chunk('gAMA', Buffer.alloc(4));
  wrong[9] ^= 1;
  for (const odd of [wrong, chunk('gAMA', HIDDEN), chunk('cHRM', HIDDEN), chunk('caBX', HIDDEN)]) assert.ok(cleanPicture('image/png', Buffer.concat([before, odd, after])).equals(whole));
});

test('each rotation is kept, and no other number', () => {
  const exif = (turn) => hex(`49492a0008000000 0100 1201 0300 01000000 ${turn.toString(16).padStart(2, '0')}000000 00000000`);
  // As some write it: without the 4 bytes after the list.
  const short = (turn) => exif(turn).subarray(0, -4);
  const pixels = WEBP(100).subarray(12), header = (flags) => part('VP8X', Buffer.from([flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  for (let turn = 0; turn < 12; turn++) {
    const kept = turn >= 2 && turn <= 8;
    assert.equal(cleanPicture('image/webp', riff(header(0x08), pixels, part('EXIF', turn % 2 ? exif(turn) : short(turn)))).toString('hex'), riff(header(kept ? 0x08 : 0), pixels, ...(kept ? [part('EXIF', exif(turn))] : [])).toString('hex'), `${turn}`);
  }
});

test('a colour profile in several JPEG segments is kept whole; one that is no profile goes, and the picture stays', () => {
  const texts = Buffer.concat([Buffer.alloc(8), hex('04000000'), Buffer.from('mntrRGB XYZ '), Buffer.alloc(12), Buffer.from('acsp'), Buffer.alloc(88), hex('00000001'), Buffer.from('A2B0'), hex(`00000090 ${(70000).toString(16).padStart(8, '0')}`), Buffer.from('mft2'), Buffer.alloc(69996, 5)]);
  const segment = (n, of, bytes) => { const head = hex(`ffe2 ${(bytes.length + 16).toString(16).padStart(4, '0')}`); return Buffer.concat([head, Buffer.from('ICC_PROFILE\0'), Buffer.from([n, of]), bytes]); };
  const bare = JPEG(100), withAll = (...s) => cleanPicture('image/jpeg', Buffer.concat([bare.subarray(0, 2), ...s, bare.subarray(2)]));
  const [one, two] = [texts.subarray(0, 40000), texts.subarray(40000)];
  const got = withAll(segment(1, 2, one), segment(2, 2, two));
  assert.ok(got.length > 70000 && got.includes(Buffer.from([...Buffer.from('ICC_PROFILE\0'), 2, 2])));
  assert.ok(withAll(segment(2, 2, two), segment(1, 2, one)).equals(got), 'in any order');
  for (const s of [[segment(1, 2, one)], [segment(1, 1, HIDDEN)]]) assert.ok(withAll(...s).equals(bare));
});

test('a PNG: a wrong checksum, or a part it needs that is not known, is not cleaned', () => {
  const bad = PNG(100);
  bad[60] ^= 1;
  assert.equal(cleanPicture('image/png', bad), null);
  assert.ok(cleanPicture('image/png', Buffer.concat([PNG(100).subarray(0, 88), chunk('IEND', HIDDEN)])).equals(PNG(100)));
  const whole = PNG(100), before = whole.subarray(0, 33), after = whole.subarray(33);
  assert.equal(cleanPicture('image/png', Buffer.concat([before, chunk('NEED', HIDDEN), after])), null);
  assert.ok(cleanPicture('image/png', Buffer.concat([before, chunk('noTe', HIDDEN), after])).equals(whole));
});

test('a WebP that stands still keeps its transparency', () => {
  const still = riff(part('VP8X', Buffer.from([0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0])), part('ALPH', Buffer.from('ab')), part('VP8 ', Buffer.from('abcd')));
  assert.ok(cleanPicture('image/webp', still).equals(still));
});

// A profile: its first 128 bytes, but for its length, and its tags, each on a multiple of 4.
function profileOf(head, tags) {
  const list = Buffer.alloc(4 + tags.length * 12), bodies = [];
  let at = 128 + list.length;
  list.writeUInt32BE(tags.length);
  tags.forEach(([name, body], n) => {
    list.write(name, 4 + n * 12); list.writeUInt32BE(at, 8 + n * 12); list.writeUInt32BE(body.length, 12 + n * 12);
    bodies.push(body, Buffer.alloc(-body.length & 3));
    at += body.length + (-body.length & 3);
  });
  const out = Buffer.concat([head, list, ...bodies]);
  out.writeUInt32BE(out.length);
  return out;
}
const tag = (type, rest) => Buffer.concat([Buffer.from(type), Buffer.alloc(4), hex(rest)]);
// A first part with every field filled in, and what is left of it: the version, the kind, the colours' spaces, the intent
// (1) and the light; the date is the same for all.
const LIGHT = '0000f6d6 00010000 0000d32d';
const filled = (version, space) => Buffer.concat([hex('00000000'), Buffer.from('CMMx'), hex(version), Buffer.from(`mntr${space}XYZ `), hex('07ea 000c 0018 0012 0000 0000'), Buffer.from('acspAPPL'), hex('00000001'), Buffer.from('MAKRMODL'), hex('00000000 00000001 00000001' + LIGHT), Buffer.from('CREA'), Buffer.alloc(16, 0xaa), Buffer.alloc(28, 0xbb)]);
const emptied = (version, space) => Buffer.concat([Buffer.alloc(8), hex(version), Buffer.from(`mntr${space}XYZ `), hex('07d0 0001 0001 0000 0000 0000'), Buffer.from('acsp'), Buffer.alloc(24), hex('00000001' + LIGHT), Buffer.alloc(48)]);
const webpWith = (flags, icc) => riff(part('VP8X', Buffer.from([flags, 0, 0, 0, 0, 0, 0, 0, 0, 0])), ...(icc ? [part('ICCP', icc)] : []), WEBP(100).subarray(12));

test("a screen's colour profile loses its make, model, maker, date and names, and keeps its colours to the byte", () => {
  const xyz = tag('XYZ ', '00006fa2 000038f5 00000390'), curve = tag('curv', '00000001 0233'), table = tag('mft1', '03030200 0102030405');
  const turned = tag('sf32', '00010000'.repeat(9));
  const was = profileOf(filled('02400000', 'RGB '), [
    ['desc', Buffer.concat([tag('desc', '00000007'), HIDDEN, Buffer.alloc(80)])], ['mmod', Buffer.concat([tag('mmod', '00001e6d'), HIDDEN])], ['vcgt', tag('vcgt', '00000001')],
    ['rXYZ', Buffer.concat([xyz, HIDDEN])], ['rTRC', curve], ['chad', Buffer.concat([turned, HIDDEN])], ['A2B0', table], ['cprt', Buffer.concat([tag('text', ''), HIDDEN])]]);
  const now = profileOf(emptied('02400000', 'RGB '), [
    ['desc', Buffer.concat([tag('desc', '00000008'), Buffer.from('Colours\0'), Buffer.alloc(78)])], ['cprt', Buffer.concat([tag('text', ''), Buffer.from('None\0')])],
    ['rXYZ', xyz], ['rTRC', curve], ['chad', turned], ['A2B0', table]]);
  assert.equal(cleanPicture('image/webp', webpWith(0x20, was)).toString('hex'), webpWith(0x20, now).toString('hex'));
  // In a PNG the profile has a name of its own, and is packed.
  const whole = PNG(100), got = cleanPicture('image/png', Buffer.concat([whole.subarray(0, 33), chunk('iCCP', Buffer.concat([HIDDEN, hex('0000'), zlib.deflateSync(was)])), whole.subarray(33)]));
  const body = got.subarray(41, 41 + got.readUInt32BE(33));
  assert.equal(body.toString('latin1', 0, 9), 'Colours\0\0');
  assert.equal(zlib.inflateSync(body.subarray(9)).toString('hex'), now.toString('hex'));
  // One that is no profile goes, and one that is too long: the picture stays, and says it has none.
  assert.equal(cleanPicture('image/webp', webpWith(0x20, HIDDEN)).toString('hex'), webpWith(0, null).toString('hex'));
  const long = zlib.deflateSync(Buffer.concat([was, Buffer.alloc(2 * 1024 * 1024)]));
  assert.ok(cleanPicture('image/png', Buffer.concat([whole.subarray(0, 33), chunk('iCCP', Buffer.concat([hex('610000'), long])), whole.subarray(33)])).equals(whole));
});

test('a grey colour profile keeps its curve and its tables', () => {
  const curve = tag('para', '00030000 00026666 0000f2a7 00000d59 000013d0 00000a5b'), table = tag('mAB ', '01030000 00000020 00000000');
  const utf16 = (s) => Buffer.from(s, 'utf16le').swap16();
  const text = (s) => Buffer.concat([tag('mluc', `00000001 0000000c 656e5553 ${(s.length * 2).toString(16).padStart(8, '0')} 0000001c`), utf16(s)]);
  const was = profileOf(filled('04400000', 'GRAY'), [['desc', text('HIDDEN')], ['kTRC', Buffer.concat([curve, HIDDEN])], ['A2B0', table]]);
  const now = profileOf(emptied('04400000', 'GRAY'), [['desc', text('Colours')], ['cprt', text('None')], ['kTRC', curve], ['A2B0', table]]);
  assert.equal(cleanPicture('image/webp', webpWith(0x20, was)).toString('hex'), webpWith(0x20, now).toString('hex'));
});

test('a colour profile keeps no text put in a tag of numbers, and one whose tags lie over each other goes', () => {
  const made = (tags, data) => {
    const table = Buffer.concat(tags.map(([name, from, size]) => { const b = Buffer.alloc(12); b.write(name); b.writeUInt32BE(132 + tags.length * 12 + from, 4); b.writeUInt32BE(size, 8); return b; }));
    return Buffer.concat([Buffer.alloc(8), hex('04000000'), Buffer.from('mntrRGB XYZ '), Buffer.alloc(12), Buffer.from('acsp'), Buffer.alloc(88), hex(tags.length.toString(16).padStart(8, '0')), table, data]);
  };
  const file = (icc) => riff(part('VP8X', Buffer.from([0x20, 0, 0, 0, 0, 0, 0, 0, 0, 0])), part('ICCP', icc), WEBP(100).subarray(12));
  const curve = Buffer.concat([Buffer.from('curv'), hex('00000000 00000001 0233'), HIDDEN]);
  const got = cleanPicture('image/webp', file(made([['rTRC', 0, curve.length]], curve)));
  assert.ok(got.includes(curve.subarray(0, 14)) && !got.includes(HIDDEN));
  const tables = Buffer.concat([Buffer.from('mft2'), Buffer.alloc(5000)]);
  const over = cleanPicture('image/webp', file(made(['A2B0', 'A2B1', 'A2B2', 'B2A0'].map((name, n) => [name, 0, 5000 - n]), tables)));
  assert.ok(!over.includes('ICCP'));
});

test('a WebP that moves keeps its frames, without what is hidden between and inside them', () => {
  const header = (flags) => part('VP8X', Buffer.from([flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  const loop = part('ANIM', Buffer.alloc(6)), place = Buffer.alloc(16, 1), pixels = Buffer.concat([part('ALPH', Buffer.from('a')), part('VP8 ', Buffer.from('abc'))]);
  const got = cleanPicture('image/webp', riff(header(0x0e), loop, part('ANMF', Buffer.concat([place, pixels, part('noTe', HIDDEN)])), part('XMP ', HIDDEN), part('EXIF', HIDDEN)));
  assert.equal(got.toString('hex'), riff(header(0x02), loop, part('ANMF', Buffer.concat([place, pixels]))).toString('hex'));
});

test('a file made of more parts than a real picture has is not cleaned', () => {
  const many = (bytes) => Buffer.alloc(bytes.length * 10_001, bytes);
  const whole = { jpg: JPEG(100), png: PNG(100), webp: WEBP(100) };
  assert.equal(cleanPicture('image/jpeg', Buffer.concat([whole.jpg.subarray(0, 2), many(hex('ffdb0002')), whole.jpg.subarray(2)])), null);
  assert.equal(cleanPicture('image/png', Buffer.concat([whole.png.subarray(0, 33), many(chunk('IDAT', Buffer.alloc(0))), whole.png.subarray(33)])), null);
  assert.equal(cleanPicture('image/webp', riff(whole.webp.subarray(12), many(part('ALPH', Buffer.alloc(0))))), null);
});
