// @ts-check
// A colour profile (ICC) with its colours and nothing else, for clean-picture.js: it can also hold a screen's make, model and
// serial number, a date, names and notes. Written anew from the tags that say how the colours are drawn, each only as a
// type made for numbers and no longer than its numbers are; the two texts a profile must have are ours.

// The colours' tags: a screen's or a grey's (XYZ, curves, white, adaptation), a printer's tables, and HDR's.
const TAGS = new Set(['rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC', 'kTRC', 'wtpt', 'bkpt', 'chad', 'chrm', 'cicp', 'gamt',
  'A2B0', 'A2B1', 'A2B2', 'B2A0', 'B2A1', 'B2A2', 'D2B0', 'D2B1', 'D2B2', 'D2B3', 'B2D0', 'B2D1', 'B2D2', 'B2D3']);
const NUMBERS = new Set(['XYZ ', 'curv', 'para', 'sf32', 'chrm', 'cicp', 'mft1', 'mft2', 'mAB ', 'mBA ', 'mpet']);
const TAGS_MAX = 100;
// How long the tag at the start of `b` is by what it says it holds, for the types that say it simply; else all of `b`.
/** @param {Buffer} b */
function lengthOf(b) {
  const type = b.toString('latin1', 0, 4);
  if (type === 'XYZ ') return 20;
  if (type === 'sf32') return 44; // the 9 numbers of `chad`
  if (type === 'cicp') return 12;
  if (type === 'curv' && b.length >= 12) return 12 + b.readUInt32BE(8) * 2;
  if (type === 'para' && b.length >= 12) return 12 + ([1, 3, 4, 5, 7][b.readUInt16BE(8)] || 0) * 4;
  return b.length;
}

// A text as a profile of the version `v4` or an older one holds its name (`desc`) or its copyright.
/** @param {string} text @param {boolean} v4 @param {boolean} name */
function textTag(text, v4, name) {
  const ascii = Buffer.from(`${text}\0`, 'latin1');
  if (v4) {
    const head = Buffer.from('mluc\0\0\0\0\0\0\0\x01\0\0\0\x0cenUS\0\0\0\0\0\0\0\x1c', 'latin1');
    head.writeUInt32BE(text.length * 2, 20);
    return Buffer.concat([head, Buffer.from(text, 'utf16le').swap16()]);
  }
  if (!name) return Buffer.concat([Buffer.from('text\0\0\0\0', 'latin1'), ascii]);
  const head = Buffer.from('desc\0\0\0\0\0\0\0\0', 'latin1');
  head.writeUInt32BE(ascii.length, 8);
  return Buffer.concat([head, ascii, Buffer.alloc(78)]);
}

// The profile `b` cleaned, or null when it can't be read: a picture without one is drawn in the usual colours.
/** @param {Buffer} b @returns {Buffer | null} */
function cleanProfile(b) {
  if (b.length < 132 || b.toString('latin1', 36, 40) !== 'acsp') return null;
  const count = b.readUInt32BE(128);
  if (count > TAGS_MAX || 132 + count * 12 > b.length) return null;
  const v4 = b[8] >= 4;
  /** @type {{ name: string, body: Buffer, from: number }[]} */
  const tags = [ // from: where the tag was, or a number of its own for ours
    { name: 'desc', body: textTag('Colours', v4, true), from: -1 },
    { name: 'cprt', body: textTag('None', v4, false), from: -2 },
  ];
  for (let at = 132; at < 132 + count * 12; at += 12) {
    const name = b.toString('latin1', at, at + 4);
    const from = b.readUInt32BE(at + 4), end = from + b.readUInt32BE(at + 8);
    if (!TAGS.has(name) || tags.some((t) => t.name === name)) continue;
    if (end > b.length || end < from + 8) return null;
    if (NUMBERS.has(b.toString('latin1', from, from + 4))) tags.push({ name, body: b.subarray(from, Math.min(end, from + lengthOf(b.subarray(from, end)))), from });
  }
  // The header: the version, the kind and the colour spaces, a date of no meaning, the intent and the light. The rest is 0.
  const head = Buffer.alloc(132 + tags.length * 12);
  b.copy(head, 8, 8, 24);
  Buffer.from('07d000010001', 'hex').copy(head, 24);
  head.write('acsp', 36, 'latin1');
  b.copy(head, 64, 64, 80);
  head.writeUInt32BE(tags.length, 128);
  const out = [head];
  /** @type {Map<string, number>} */
  const placed = new Map();
  let end = head.length, kept = 0;
  for (const [n, { name, body, from }] of tags.entries()) {
    // Three curves are often one, named three times.
    const key = `${from}:${body.length}`;
    if (!placed.has(key)) {
      placed.set(key, end);
      if (from >= 0) kept += body.length;
      out.push(body, Buffer.alloc(-body.length & 3));
      end += body.length + (-body.length & 3);
    }
    head.write(name, 132 + n * 12, 'latin1');
    head.writeUInt32BE(placed.get(key) || 0, 136 + n * 12);
    head.writeUInt32BE(body.length, 140 + n * 12);
    // Tags that lie over each other, more in all than the profile is: no real one.
    if (kept > b.length) return null;
  }
  head.writeUInt32BE(end, 0);
  return Buffer.concat(out);
}

module.exports = { cleanProfile };
