// @ts-check
// A Feedback picture without what it carries beside the picture: where and when it was taken, with what, by whom, notes,
// a small copy of it, bytes after its end. Only the parts named here are copied, so one nobody thought of goes too. The
// pixels are never decoded: they, the colour profile and what the format needs are copied as they are, and the rotation a
// phone writes instead of turning the pixels is written anew, alone. The result is never larger than what came in, but for the 0 that
// makes a WebP of an odd length even.
// Why by hand and not with a library: docs/decisions/2027-01-02-feedback-pictures-are-cleaned-by-copying-known-parts.md.
const zlib = require('zlib');

const damaged = () => new Error('The picture is damaged.');
/** @param {unknown} ok */
const need = (ok) => { if (!ok) throw damaged(); };
// More parts than any real picture of 5 MB has: one made of a million empty ones would hold the front door up.
const PARTS_MAX = 100_000;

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
  // The whole list must be there, with the 4 bytes after it: so what rotationOnly gives is never longer than what was read.
  if (first + 2 + count * 12 + 4 > b.length) return 0;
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
/** @param {Buffer} b */
function jpeg(b) {
  const out = [b.subarray(0, 2)];
  /** @param {number} marker @param {Buffer} body */
  const put = (marker, body) => {
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(body.length + 2, 2);
    out.push(head, body);
  };
  let at = 2, parts = 0, frame = false, pixels = false, turned = false;
  for (;;) {
    need(++parts <= PARTS_MAX);
    need(b[at] === 0xff);
    while (b[at] === 0xff) at++;
    const marker = b[at++];
    if (marker === 0xd9) break;
    // Every marker that can stand here has a length.
    need(marker >= 0xc0 && !(marker >= 0xd0 && marker <= 0xd8) && at + 2 <= b.length);
    const end = at + b.readUInt16BE(at);
    need(end >= at + 2 && end <= b.length);
    const body = b.subarray(at + 2, end);
    at = end;
    /** @param {string} s */
    const is = (s) => body.toString('latin1', 0, s.length) === s;
    if (marker === 0xda) {
      need(frame);
      pixels = true;
      // The pixels run to the next marker: FF 00 is a byte of theirs, FF D0 to FF D7 a restart among them.
      for (;; at += 2) {
        at = b.indexOf(0xff, at);
        need(at >= 0 && at + 1 < b.length);
        if (b[at + 1] !== 0 && !(b[at + 1] >= 0xd0 && b[at + 1] <= 0xd7)) break;
      }
      put(marker, body);
      out.push(b.subarray(end, at));
    } else if (marker <= 0xcf || marker === 0xdb || marker === 0xdc || marker === 0xdd) {
      // How the pixels are packed: the frame (C0 to CF, but for C4, C8 and CC), the tables, the lines, the restarts.
      if (![0xc4, 0xc8, 0xcc].includes(marker)) frame ||= marker <= 0xcf;
      put(marker, body);
    } else if (marker === 0xe0 && is('JFIF\0') && body.length >= 14) {
      // Its size and density, without the small copy of the picture it may hold.
      put(marker, Buffer.concat([body.subarray(0, 12), Buffer.alloc(2)]));
    } else if (marker === 0xe1 && is('Exif\0\0') && !turned) {
      const turn = rotationOnly(body);
      if (turn) { turned = true; put(marker, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), turn])); }
    } else if (marker === 0xe2 && is('ICC_PROFILE\0')) put(marker, body);
    // Adobe's: how the colours are stored.
    else if (marker === 0xee && is('Adobe') && body.length >= 12) put(marker, body.subarray(0, 12));
  }
  need(pixels);
  out.push(Buffer.from([0xff, 0xd9]));
  return Buffer.concat(out);
}

// PNG: a list of chunks (a length, a name, a body, a checksum), IHDR first and IEND last. Kept: the picture, its colours, its
// transparency, its pixels' shape, and the frames of one that moves.
const PNG_KEPT = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'mDCV', 'cLLI', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT']);
/** @param {Buffer} b */
function png(b) {
  const out = [b.subarray(0, 8)];
  let at = 8, parts = 0, pixels = false, turned = false;
  for (;;) {
    need(++parts <= PARTS_MAX && at + 12 <= b.length);
    const end = at + 12 + b.readUInt32BE(at);
    need(end <= b.length);
    const name = b.toString('latin1', at + 4, at + 8);
    need((at === 8) === (name === 'IHDR'));
    if (PNG_KEPT.has(name)) {
      need(zlib.crc32(b.subarray(at + 4, end - 4)) === b.readUInt32BE(end - 4));
      if (name === 'IDAT') pixels = true;
      need(name !== 'IEND' || end === at + 12);
      out.push(b.subarray(at, end));
    } else if (name === 'eXIf') {
      const turn = turned ? null : rotationOnly(b.subarray(at + 8, end - 4));
      if (turn) {
        turned = true;
        const body = Buffer.concat([Buffer.from('eXIf', 'latin1'), turn]);
        const ends = Buffer.alloc(8);
        ends.writeUInt32BE(body.length - 4, 0);
        ends.writeUInt32BE(zlib.crc32(body), 4);
        out.push(ends.subarray(0, 4), body, ends.subarray(4));
      }
    // A name that starts with a capital says that the picture can't be drawn without it.
    } else need(/^[a-z]/.test(name));
    at = end;
    if (name === 'IEND') break;
  }
  need(pixels);
  return Buffer.concat(out);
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
  let pixels = false, turned = false;
  webpChunks(b.subarray(12, end), seen, (name, body) => {
    if (name === 'VP8X') {
      need(!out.length && !header && body.length === 10);
      header = Buffer.from(body);
      // What the file says it holds: no EXIF (08, set again with the rotation) and no XMP (04).
      header[0] &= ~0x0c;
    } else if (WEBP_PIXELS.includes(name)) {
      pixels ||= name !== 'ALPH';
      out.push(webpChunk(name, body));
    } else if (name === 'ANMF') {
      // A frame of one that moves: 16 bytes of its place and time, then chunks of its own.
      need(body.length >= 16);
      const frame = [body.subarray(0, 16)];
      webpChunks(body.subarray(16), seen, (n, part) => { if (WEBP_PIXELS.includes(n)) { pixels ||= n !== 'ALPH'; frame.push(webpChunk(n, part)); } });
      out.push(webpChunk(name, Buffer.concat(frame)));
    } else if (name === 'ICCP' || name === 'ANIM') out.push(webpChunk(name, body));
    else if (name === 'EXIF' && header && !turned) {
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
// it can't be read to its end: such a one is not to be kept or passed on.
/** @param {string} type @param {Buffer} bytes @returns {Buffer | null} */
function cleanPicture(type, bytes) {
  try { return CLEANERS[type](bytes); } catch { return null; }
}

module.exports = { cleanPicture };
