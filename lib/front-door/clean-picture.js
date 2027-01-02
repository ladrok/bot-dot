// @ts-check
// A Feedback picture without what it carries beside the picture: where and when it was taken, with what, by whom, notes,
// a small copy of it, bytes after its end. Only the parts named here are copied, so one nobody thought of goes too. The
// pixels are never decoded: they and what the format needs are copied as they are. The colour profile is written anew with
// its colours alone (clean-profile.js), and so is the rotation a phone writes instead of turning the pixels. A JPEG cut
// short in its pixels and a PNG without its last chunk are drawn by browsers as far as they go, so they get an end. With
// that, and the two texts of a profile, the result can be a little larger than what came in.
// Why by hand and not with a library: docs/decisions/2027-01-02-feedback-pictures-are-cleaned-by-copying-known-parts.md.
const zlib = require('zlib');
const { cleanProfile } = require('./clean-profile');

const damaged = () => new Error('The picture is damaged.');
/** @param {unknown} ok */
const need = (ok) => { if (!ok) throw damaged(); };
// More parts than a real picture of 5 MB has.
const PARTS_MAX = 10_000;
const PROFILE_MAX = 512 * 1024; // bytes of a PNG's colour profile, unpacked: the largest real one seen has 160 KB

// The rotation in EXIF data, 2 to 8, or 0 for none (or none that can be read: then the picture is not turned).
/** @param {Buffer} b */
function rotationOf(b) {
  if (b.toString('latin1', 0, 6) === 'Exif\0\0') b = b.subarray(6);
  const order = b.toString('latin1', 0, 4);
  if (order !== 'II*\0' && order !== 'MM\0*') return 0;
  const little = order === 'II*\0';
  /** @param {number} at */
  const u16 = (at) => (little ? b.readUInt16LE(at) : b.readUInt16BE(at));
  if (b.length < 8) return 0;
  const first = little ? b.readUInt32LE(4) : b.readUInt32BE(4);
  if (first + 2 > b.length) return 0;
  const count = u16(first);
  if (first + 2 + count * 12 > b.length) return 0;
  for (let at = first + 2, n = 0; n < count; n++, at += 12) {
    if (u16(at) !== 0x0112) continue;
    const turn = u16(at + 2) === 3 ? u16(at + 8) : 0;
    return turn >= 2 && turn <= 8 ? turn : 0;
  }
  return 0;
}
// EXIF data with the rotation of the EXIF data `exif` and nothing else, or null when it turns nothing.
/** @param {Buffer} exif */
function rotationOnly(exif) {
  const turn = rotationOf(exif);
  if (!turn) return null;
  const b = Buffer.from('49492a0008000000010012010300010000000000000000000000', 'hex');
  b[18] = turn;
  return b;
}

// JPEG: a list of segments (FF, a marker, a length, a body), the pixels after each DA, and D9 at the end.
const PROFILE_SEGMENT = 'ICC_PROFILE\0';
/** @param {Buffer[]} parts the profile's segments: after the name, the number of this one, how many there are, and the bytes */
function jpegProfile(parts) {
  const at = PROFILE_SEGMENT.length;
  parts.sort((x, y) => x[at] - y[at]);
  if (!parts.length || parts.some((p, n) => p[at] !== n + 1 || p[at + 1] !== parts.length)) return [];
  const clean = cleanProfile(Buffer.concat(parts.map((p) => p.subarray(at + 2))));
  if (!clean) return [];
  const room = 65533 - at - 2, count = Math.ceil(clean.length / room);
  return Array.from({ length: count }, (_, n) => Buffer.concat([Buffer.from(PROFILE_SEGMENT, 'latin1'), Buffer.from([n + 1, count]), clean.subarray(n * room, (n + 1) * room)]));
}
/** @param {Buffer} b */
function jpeg(b) {
  /** @param {number} marker @param {Buffer} body */
  const segment = (marker, body) => {
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(body.length + 2, 2);
    return Buffer.concat([head, body]);
  };
  /** @type {Buffer[]} */
  const first = [], out = [], profile = [];
  let at = 2, parts = 0, frame = false, pixels = false, turned = false;
  for (;;) {
    need(++parts <= PARTS_MAX);
    // The next marker: an FF, or more of them, and a byte that is not 0. What stands before it is no part of the picture.
    for (let ff = false; at < b.length && !(ff && b[at] !== 0 && b[at] !== 0xff); at++) ff = b[at] === 0xff;
    const marker = b[at++];
    if (marker === 0xd9) break;
    // A restart or a 01 among the segments says nothing, and has no length. Every other marker that can stand here has one.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const end = at + 2 <= b.length ? at + b.readUInt16BE(at) : Infinity;
    // The file ends here, with pixels read: browsers draw it as far as it goes, and so it gets its end.
    if (pixels && end > b.length) break;
    need(marker >= 0xc0 && marker !== 0xd8 && end >= at + 2 && end <= b.length);
    const body = b.subarray(at + 2, end);
    at = end;
    /** @param {string} s */
    const is = (s) => body.toString('latin1', 0, s.length) === s;
    if (marker === 0xda) {
      need(frame && at < b.length);
      pixels = true;
      // The pixels run to the next marker: 0 after FF makes it a byte of theirs, D0 to D7 a restart among them.
      for (let ff = false; at < b.length; at++) {
        const c = b[at];
        if (c === 0xff) ff = true;
        else if (!ff) continue;
        else if (c === 0 || (c >= 0xd0 && c <= 0xd7)) ff = false;
        else break;
      }
      // The FF, or more of them, before the next marker are not theirs: they are read again with it.
      while (at > end && b[at - 1] === 0xff) at--;
      out.push(segment(marker, body), b.subarray(end, at));
    } else if (marker === 0xdd || marker === 0xdc) {
      // The restarts, the lines: a number each.
      need(body.length === 2);
      out.push(segment(marker, body));
    } else if ((marker <= 0xcf && marker !== 0xc8) || marker === 0xdb) {
      // How the pixels are packed: the tables (C4, CC, DB), the frame (the others).
      if (marker !== 0xc4 && marker !== 0xcc && marker !== 0xdb) frame = true;
      out.push(segment(marker, body));
    } else if (marker === 0xe0 && is('JFIF\0') && body.length >= 14) {
      // Its size and density, without the small copy of the picture it may hold.
      if (!first.length) first.push(segment(marker, Buffer.concat([body.subarray(0, 12), Buffer.alloc(2)])));
    } else if (marker === 0xe1 && is('Exif\0\0') && !turned) {
      const turn = rotationOnly(body);
      if (turn) { turned = true; out.push(segment(marker, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), turn]))); }
    } else if (marker === 0xe2 && is(PROFILE_SEGMENT) && !pixels) profile.push(body);
    // Adobe's: how the colours are stored.
    else if (marker === 0xee && is('Adobe') && body.length >= 12) out.push(segment(marker, body.subarray(0, 12)));
  }
  need(pixels);
  return Buffer.concat([b.subarray(0, 2), ...first, ...jpegProfile(profile).map((body) => segment(0xe2, body)), ...out, Buffer.from([0xff, 0xd9])]);
}

// PNG: a list of chunks (a length, a name, a body, a checksum), IHDR first and IEND last. Kept: the picture, its colours, its
// transparency, its pixels' shape, and the frames of one that moves, each with the least
// and the most bytes its body can have.
const PNG_ONE = { IHDR: 13, cHRM: 32, gAMA: 4, sRGB: 1, cICP: 4, mDCV: 24, cLLI: 8, pHYs: 9, acTL: 8, fcTL: 26 };
/** @type {Record<string, number[]>} */
const PNG_KEPT = { PLTE: [3, 768], IDAT: [0, Infinity], tRNS: [1, 256], sBIT: [1, 4], bKGD: [1, 6], fdAT: [4, Infinity], ...Object.fromEntries(Object.entries(PNG_ONE).map(([name, n]) => [name, [n, n]])) };
const PNG_MANY = ['IDAT', 'fcTL', 'fdAT'];
/** @param {string} name @param {Buffer} body */
function pngChunk(name, body) {
  const named = Buffer.concat([Buffer.from(name, 'latin1'), body]), ends = Buffer.alloc(8);
  ends.writeUInt32BE(body.length, 0);
  ends.writeUInt32BE(zlib.crc32(named), 4);
  return Buffer.concat([ends.subarray(0, 4), named, ends.subarray(4)]);
}
// The body of an iCCP chunk (a name, 0, 0, the profile packed) with the profile cleaned, or null.
/** @param {Buffer} body */
function pngProfile(body) {
  let clean = null;
  try { clean = cleanProfile(zlib.inflateSync(body.subarray(body.indexOf(0) + 2), { maxOutputLength: PROFILE_MAX })); } catch { /* no profile */ }
  return clean && Buffer.concat([Buffer.from('Colours\0\0', 'latin1'), zlib.deflateSync(clean, { level: 1 })]);
}
/** @param {Buffer} b */
function png(b) {
  const out = [b.subarray(0, 8)];
  const seen = new Set();
  let at = 8, parts = 0;
  for (;;) {
    need(++parts <= PARTS_MAX);
    // Its pixels are there and only the end is not: browsers draw it, and so it gets one.
    if (at + 12 > b.length && seen.has('IDAT')) break;
    need(at + 12 <= b.length);
    const end = at + 12 + b.readUInt32BE(at);
    need(end <= b.length);
    const name = b.toString('latin1', at + 4, at + 8), body = b.subarray(at + 8, end - 4);
    need((at === 8) === (name === 'IHDR'));
    if (name === 'IEND') break;
    // A name that starts with a capital says that the picture can't be drawn without it.
    const needed = /^[A-Z]/.test(name);
    const sound = (!seen.has(name) || PNG_MANY.includes(name)) && zlib.crc32(b.subarray(at + 4, end - 4)) === b.readUInt32BE(end - 4);
    const [least, most] = Object.hasOwn(PNG_KEPT, name) ? PNG_KEPT[name] : [1, 0];
    if (sound && body.length >= least && body.length <= most) out.push(b.subarray(at, end));
    else need(!needed);
    const extra = !sound ? null : name === 'iCCP' ? pngProfile(body) : name === 'eXIf' ? rotationOnly(body) : null;
    if (extra) out.push(pngChunk(name, extra));
    seen.add(name);
    at = end;
  }
  need(seen.has('IDAT'));
  return Buffer.concat([...out, pngChunk('IEND', Buffer.alloc(0))]);
}

// WebP: RIFF, the length of the rest, WEBP, and chunks (a name, a length, a body, a 0 after an odd one).
/** @param {string} name @param {Buffer} body */
function webpChunk(name, body) {
  const head = Buffer.alloc(8);
  head.write(name, 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]);
}
/** @param {Buffer} b @param {{ parts: number }} seen how many were read of the whole file @param {(name: string, body: Buffer) => void} each */
function webpChunks(b, seen, each) {
  for (let at = 0; at < b.length;) {
    need(++seen.parts <= PARTS_MAX && at + 8 <= b.length);
    const end = at + 8 + b.readUInt32LE(at + 4);
    need(end <= b.length);
    each(b.toString('latin1', at, at + 4), b.subarray(at + 8, end));
    at = end + (end - at) % 2;
  }
}
const WEBP_PIXELS = ['VP8 ', 'VP8L', 'ALPH'];
/** @param {Buffer} b */
function webp(b) {
  const end = 8 + b.readUInt32LE(4);
  need(end >= 12 && end <= b.length);
  /** @type {Buffer[]} */
  const out = [];
  /** @type {Buffer | null} */
  let header = null;
  const seen = { parts: 0 };
  let pixels = false, turned = false, coloured = false;
  webpChunks(b.subarray(12, end), seen, (name, body) => {
    if (name === 'VP8X') {
      need(!out.length && !header && body.length === 10);
      header = Buffer.from(body);
      // What the file says it holds: no XMP (04), and EXIF (08) and a colour profile (20) once they are written.
      header[0] &= ~0x2c;
    } else if (WEBP_PIXELS.includes(name)) {
      pixels ||= name !== 'ALPH';
      out.push(webpChunk(name, body));
    } else if (name === 'ANMF') {
      // A frame of one that moves: 16 bytes of its place and time, then chunks of its own.
      need(body.length >= 16);
      const frame = [body.subarray(0, 16)];
      webpChunks(body.subarray(16), seen, (n, part) => { if (WEBP_PIXELS.includes(n)) { pixels ||= n !== 'ALPH'; frame.push(webpChunk(n, part)); } });
      out.push(webpChunk(name, Buffer.concat(frame)));
    } else if (name === 'ANIM') {
      need(body.length === 6);
      out.push(webpChunk(name, body));
    } else if (name === 'ICCP' && header && !coloured) {
      coloured = true;
      const profile = cleanProfile(body);
      if (profile) { header[0] |= 0x20; out.push(webpChunk(name, profile)); }
    } else if (name === 'EXIF' && header && !turned) {
      const turn = rotationOnly(body);
      if (turn) { turned = true; header[0] |= 0x08; out.push(webpChunk(name, turn)); }
    }
  });
  need(pixels);
  const rest = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...(header ? [webpChunk('VP8X', header)] : []), ...out]);
  const head = Buffer.from('RIFF\0\0\0\0', 'latin1');
  head.writeUInt32LE(rest.length, 4);
  return Buffer.concat([head, rest]);
}

/** @type {Record<string, (b: Buffer) => Buffer>} */
const CLEANERS = { 'image/jpeg': jpeg, 'image/png': png, 'image/webp': webp };
// The picture `bytes` of the type `type` (told from its first bytes) without what it carries beside the picture, or null when
// it is too damaged to be read: such a one is not to be kept or passed on.
/** @param {string} type @param {Buffer} bytes @returns {Buffer | null} */
function cleanPicture(type, bytes) {
  try { return CLEANERS[type](bytes); } catch { return null; }
}

module.exports = { cleanPicture };
