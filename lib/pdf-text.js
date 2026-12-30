// The text of a PDF, for a model that can't open PDFs itself (#2319): a run on another provider (ADR 255) or another
// engine gets this as the attachment's readable copy, as an Office file's (lib/uploads.js). No extra software: the
// text of most PDFs is in Flate streams of drawing operators, and the fonts' ToUnicode maps say which letters the codes
// are. What it can't read (a scan, an encrypted file, an unusual filter) gives null, and the run is told so.
// docs/decisions/2026-12-17-pdf-text-is-read-by-botdot-itself.md says why this and not pdftotext.
const zlib = require('zlib');

const MAX_PAGES = 2000;
const MAX_CHARS = 5_000_000;
const MAX_STREAM = 32 * 1024 * 1024; // decoded, one stream
const MAX_DECODED = 256 * 1024 * 1024; // decoded, the whole file
const MAX_PAGE = 64 * 1024 * 1024; // decoded, the content streams of one page joined
const MAX_DEPTH = 6; // form XObjects inside each other
const MAX_WORK = 10_000_000; // tokens read and codes mapped, the whole file (the largest real PDFs tried took 500,000): a file made to keep it busy stops there
const FORM_WORK = 10_000; // a form drawn: its stream is read again each time
const MAX_CODES = 200_000; // codes a font's map or widths may name
const MAX_RANGES = 256; // ranges of codes a font's map may name (real ones name a few)

// ---------- reading PDF tokens and values ----------

const isWhite = (c) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
const isDelim = (c) => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;

// Tokens of a PDF body or content stream. A value is a number, a name ('/F1'), a string (a Buffer), an array, a dict
// (an object without the names' slashes), a reference ({ ref }), or an operator ({ op }).
function lexer(buf) {
  let i = 0;
  const n = buf.length;
  const back = [];
  function literal() {
    const out = [];
    let depth = 1;
    i++;
    while (i < n) {
      const c = buf[i++];
      if (c === 92) { // backslash
        const d = buf[i++];
        const esc = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 }[d];
        if (esc !== undefined) out.push(esc);
        else if (d >= 48 && d <= 55) {
          let v = d - 48;
          for (let k = 0; k < 2 && buf[i] >= 48 && buf[i] <= 55; k++) v = v * 8 + buf[i++] - 48;
          out.push(v & 255);
        } else if (d === 13) { if (buf[i] === 10) i++; } else if (d !== 10 && d !== undefined) out.push(d);
      } else if (c === 40) { depth++; out.push(c); } else if (c === 41) { if (--depth === 0) break; out.push(c); } else out.push(c);
    }
    return Buffer.from(out);
  }
  function hex() {
    i++;
    let s = '';
    while (i < n && buf[i] !== 62) { const c = buf[i++]; if (!isWhite(c)) s += String.fromCharCode(c); }
    i++;
    if (s.length % 2) s += '0';
    return Buffer.from(s, 'hex');
  }
  function word() {
    const start = i;
    while (i < n && !isWhite(buf[i]) && !isDelim(buf[i])) i++;
    return buf.toString('latin1', start, i);
  }
  function raw() {
    for (;;) {
      while (i < n && isWhite(buf[i])) i++;
      if (buf[i] !== 37) break;
      while (i < n && buf[i] !== 10 && buf[i] !== 13) i++;
    }
    if (i >= n) return undefined;
    const c = buf[i];
    if (c === 40) return literal();
    if (c === 60) {
      if (buf[i + 1] === 60) { i += 2; return { t: '<<' }; }
      return hex();
    }
    if (c === 62) { i += buf[i + 1] === 62 ? 2 : 1; return { t: '>>' }; }
    if (c === 91 || c === 93 || c === 123 || c === 125) { i++; return { t: String.fromCharCode(c) }; }
    if (c === 41) { i++; return raw(); }
    if (c === 47) { i++; return `/${word().replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))}`; }
    const w = word();
    if (!w) { i++; return raw(); }
    return NUMBER.test(w) ? Number(w) : { op: w };
  }
  const next = () => (back.length ? back.pop() : raw());
  // A value, with references (`12 0 R`) read whole; operators come back as they are.
  function value(tok = next()) {
    if (tok === undefined) return undefined;
    if (typeof tok === 'number' && Number.isInteger(tok)) {
      const a = next();
      if (typeof a === 'number' && Number.isInteger(a)) {
        const b = next();
        if (b && b.op === 'R') return { ref: tok };
        if (b !== undefined) back.push(b);
      }
      if (a !== undefined) back.push(a);
      return tok;
    }
    if (tok && tok.t === '<<') {
      const d = Object.create(null);
      for (;;) {
        const k = next();
        if (k === undefined || (k && k.t === '>>')) return d;
        if (typeof k !== 'string') continue;
        const v = value();
        if (v && v.t === '>>') return d;
        d[k.slice(1)] = v;
      }
    }
    if (tok && tok.t === '[') {
      const a = [];
      for (;;) {
        const t = next();
        if (t === undefined || (t && t.t === ']')) return a;
        a.push(value(t));
      }
    }
    return tok;
  }
  // Inline image data (BI … ID data EI): skipped.
  function skipInlineImage() {
    while (i < n) {
      if (buf[i] === 69 && buf[i + 1] === 73 && isWhite(buf[i - 1]) && (i + 2 >= n || isWhite(buf[i + 2]))) { i += 2; return; }
      i++;
    }
  }
  return { value, skipInlineImage };
}

// ---------- the file's objects ----------

function readObjects(buf, budget) {
  const s = buf.toString('latin1');
  const objects = new Map(); // number -> { body: Buffer, stream: Buffer | null }
  const head = /(?<!\d)(\d+)\s+\d+\s+obj\b/g; // from the start of a number
  // The next `word` from a place on, or -1. The places asked for only grow, so one that was found serves until it is passed.
  const next = (word) => { let at = s.indexOf(word); return (from) => { if (at >= 0 && at < from) at = s.indexOf(word, from); return at; }; };
  const nextStream = next('stream');
  const nextEndobj = next('endobj');
  let m;
  while ((m = head.exec(s))) {
    const start = m.index + m[0].length;
    const endobj = nextEndobj(start);
    let at = start;
    let streamAt = -1;
    for (;;) {
      at = nextStream(at);
      if (at < 0 || (endobj >= 0 && at > endobj)) break;
      if (s[at - 1] !== 'd' && /^stream(\r\n|\n|\r)/.test(s.slice(at, at + 8))) { streamAt = at; break; }
      at += 6;
    }
    if (streamAt < 0) {
      const end = endobj < 0 ? s.length : endobj;
      objects.set(Number(m[1]), { body: buf.subarray(start, end), stream: null });
      head.lastIndex = end;
      continue;
    }
    const body = buf.subarray(start, streamAt);
    let dataAt = streamAt + 6;
    if (s[dataAt] === '\r') dataAt++;
    if (s[dataAt] === '\n') dataAt++;
    const length = lexer(body).value()?.Length;
    let dataEnd = -1;
    if (typeof length === 'number' && length >= 0 && /^\s*endstream/.test(s.slice(dataAt + length, dataAt + length + 12))) dataEnd = dataAt + length;
    else {
      const e = s.indexOf('endstream', dataAt);
      dataEnd = e < 0 ? s.length : e;
      if (s[dataEnd - 1] === '\n') dataEnd--;
      if (s[dataEnd - 1] === '\r') dataEnd--;
    }
    objects.set(Number(m[1]), { body, stream: buf.subarray(dataAt, Math.max(dataAt, dataEnd)) });
    const after = s.indexOf('endstream', Math.max(dataAt, dataEnd));
    head.lastIndex = after < 0 ? s.length : after;
  }
  const values = new Map();
  const get = (num) => {
    if (values.has(num)) return values.get(num);
    const o = objects.get(num);
    const v = o ? lexer(o.body).value() : undefined;
    values.set(num, v);
    return v;
  };
  const resolve = (v, hops = 0) => (v && typeof v === 'object' && 'ref' in v && hops < 20 ? resolve(get(v.ref), hops + 1) : v);
  const decoded = new Map();
  // A stream's bytes, decoded; null for one it can't decode.
  const streamOf = (ref) => {
    const num = ref && typeof ref === 'object' && 'ref' in ref ? ref.ref : null;
    if (num === null) return null;
    if (decoded.has(num)) return decoded.get(num);
    let out = null;
    const o = objects.get(num);
    if (o?.stream) {
      const dict = get(num) || {};
      const filters = [].concat(resolve(dict.Filter) ?? []).map((f) => resolve(f));
      let data = o.stream;
      try {
        for (const f of filters) {
          if (f === '/FlateDecode' || f === '/Fl') data = zlib.inflateSync(data, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: MAX_STREAM });
          else throw new Error(`filter ${f}`);
        }
        budget.decoded += data.length;
        out = budget.decoded <= MAX_DECODED ? data : null;
      } catch { out = null; }
    }
    decoded.set(num, out);
    return out;
  };
  // Objects kept in object streams (PDF 1.5): read into the same map, unless the file defines them itself.
  for (const [num, o] of [...objects]) {
    if (!o.stream) continue;
    const dict = get(num);
    if (dict?.Type !== '/ObjStm') continue;
    const data = streamOf({ ref: num });
    const count = resolve(dict.N);
    const first = resolve(dict.First);
    if (!data || !Number.isInteger(count) || !Number.isInteger(first)) continue;
    const lx = lexer(data.subarray(0, first));
    const pairs = [];
    for (let k = 0; k < count; k++) {
      const id = lx.value();
      const off = lx.value();
      if (!Number.isInteger(id) || !Number.isInteger(off)) break;
      pairs.push([id, first + off]);
    }
    pairs.forEach(([id, off], k) => {
      if (objects.has(id)) return;
      objects.set(id, { body: data.subarray(off, k + 1 < pairs.length ? pairs[k + 1][1] : data.length), stream: null });
    });
  }
  // Work done so far, against MAX_WORK: false once there is no more to spend.
  const work = (n = 1) => (budget.work = (budget.work || 0) + n) <= MAX_WORK;
  return { objects, get, resolve, streamOf, text: s, work, fonts: new Map() };
}

// ---------- fonts: from codes to letters ----------

const CP1252 = { 128: 0x20ac, 130: 0x201a, 131: 0x192, 132: 0x201e, 133: 0x2026, 134: 0x2020, 135: 0x2021, 136: 0x2c6, 137: 0x2030, 138: 0x160, 139: 0x2039, 140: 0x152, 142: 0x17d, 145: 0x2018, 146: 0x2019, 147: 0x201c, 148: 0x201d, 149: 0x2022, 150: 0x2013, 151: 0x2014, 152: 0x2dc, 153: 0x2122, 154: 0x161, 155: 0x203a, 156: 0x153, 158: 0x17e, 159: 0x178 };
const GLYPHS = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', quotesingle: "'", quoteright: '’', quoteleft: '‘',
  parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-', period: '.', slash: '/', colon: ':', semicolon: ';',
  less: '<', equal: '=', greater: '>', question: '?', at: '@', bracketleft: '[', backslash: '\\', bracketright: ']', underscore: '_',
  braceleft: '{', bar: '|', braceright: '}', endash: '–', emdash: '—', bullet: '•', quotedblleft: '“', quotedblright: '”', ellipsis: '…',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', degree: '°', copyright: '©', registered: '®', Euro: '€', section: '§',
};
const glyph = (name) => {
  const g = String(name).slice(1);
  if (/^[A-Za-z]$/.test(g)) return g;
  if (Object.hasOwn(GLYPHS, g)) return GLYPHS[g];
  const uni = /^uni([0-9A-F]{4})/.exec(g) || /^u([0-9A-F]{4,6})$/.exec(g);
  return uni ? String.fromCodePoint(parseInt(uni[1], 16)) : '';
};
const utf16 = (b) => {
  const even = Buffer.from(b.length % 2 ? Buffer.concat([b, Buffer.alloc(1)]) : b);
  return even.swap16().toString('utf16le');
};
const codeOf = (b) => b.reduce((v, x) => v * 256 + x, 0);

// A ToUnicode CMap: its code lengths and what each code is (by the code's number).
function readCMap(data, work) {
  const lx = lexer(data);
  const ranges = [];
  const map = new Map();
  let ops = [];
  for (let tok = lx.value(); tok !== undefined && work(); tok = lx.value()) {
    if (!(tok && tok.op)) { ops.push(tok); continue; }
    if (tok.op === 'endcodespacerange') {
      for (let k = 0; k + 1 < ops.length && ranges.length < MAX_RANGES; k += 2) if (Buffer.isBuffer(ops[k]) && Buffer.isBuffer(ops[k + 1])) ranges.push({ len: ops[k].length, lo: codeOf(ops[k]), hi: codeOf(ops[k + 1]) });
    } else if (tok.op === 'endbfchar') {
      for (let k = 0; k + 1 < ops.length; k += 2) if (Buffer.isBuffer(ops[k]) && Buffer.isBuffer(ops[k + 1])) map.set(codeOf(ops[k]), utf16(ops[k + 1]));
    } else if (tok.op === 'endbfrange') {
      for (let k = 0; k + 2 < ops.length; k += 3) {
        const [lo, hi, dst] = ops.slice(k, k + 3);
        if (!Buffer.isBuffer(lo) || !Buffer.isBuffer(hi)) continue;
        const a = codeOf(lo);
        const z = Math.min(codeOf(hi), a + 65535);
        for (let c = a; c <= z && map.size < MAX_CODES && work(); c++) {
          if (Array.isArray(dst)) { if (Buffer.isBuffer(dst[c - a])) map.set(c, utf16(dst[c - a])); } else if (Buffer.isBuffer(dst) && dst.length) {
            // The destination counts up from its first value, as the format says: in its last two bytes.
            const d = Buffer.from(dst);
            const tail = Math.min(2, d.length);
            const v = d.readUIntBE(d.length - tail, tail) + (c - a);
            d.writeUIntBE(v % (tail === 2 ? 65536 : 256), d.length - tail, tail);
            map.set(c, utf16(d));
          }
        }
      }
    }
    ops = [];
  }
  return { ranges, map };
}

// A font: from a string's bytes to its letters and its width (in text space units of a font size of 1).
function fontDecoder(doc, ref) {
  const font = doc.resolve(ref) || {};
  const composite = font.Subtype === '/Type0';
  const cmapData = font.ToUnicode ? doc.streamOf(font.ToUnicode) : null;
  const cmap = cmapData ? readCMap(cmapData, doc.work) : null;
  // A simple font's codes are one byte, whatever its map says; a composite font's are what its map's ranges say.
  const ranges = composite && cmap?.ranges.length ? cmap.ranges : null;
  const encoding = doc.resolve(font.Encoding);
  const differences = new Map();
  const diffs = encoding && typeof encoding === 'object' && !Array.isArray(encoding) ? doc.resolve(encoding.Differences) : null;
  if (Array.isArray(diffs)) {
    let code = 0;
    for (const d of diffs) { if (typeof d === 'number') code = d; else if (typeof d === 'string') differences.set(code++, glyph(d)); }
  }
  // Widths: a simple font's /Widths from /FirstChar; a composite one's /W of its descendant, /DW for the rest.
  const widths = new Map();
  let fallback = 500;
  if (composite) {
    const desc = doc.resolve((doc.resolve(font.DescendantFonts) || [])[0]) || {};
    fallback = typeof doc.resolve(desc.DW) === 'number' ? doc.resolve(desc.DW) : 1000;
    const w = doc.resolve(desc.W);
    for (let k = 0; Array.isArray(w) && k < w.length && widths.size < MAX_CODES && doc.work();) {
      const first = doc.resolve(w[k]);
      const second = doc.resolve(w[k + 1]);
      if (Array.isArray(second)) { second.forEach((x, j) => widths.set(first + j, doc.resolve(x))); k += 2; } else {
        for (let c = first; c <= Math.min(doc.resolve(second), first + 65535) && doc.work(); c++) widths.set(c, doc.resolve(w[k + 2]));
        k += 3;
      }
    }
  } else {
    const first = doc.resolve(font.FirstChar);
    const list = doc.resolve(font.Widths);
    if (Array.isArray(list) && typeof first === 'number') list.forEach((x, j) => widths.set(first + j, doc.resolve(x)));
    const matrix = doc.resolve(font.FontMatrix);
    if (font.Subtype === '/Type3' && Array.isArray(matrix) && typeof matrix[0] === 'number') for (const [c, x] of widths) widths.set(c, x * matrix[0] * 1000);
  }
  const widthOf = (c) => { const x = widths.get(c); return typeof x === 'number' && Number.isFinite(x) ? x : fallback; };
  const simple = (c) => (differences.has(c) ? differences.get(c) : c < 32 ? '' : String.fromCharCode(CP1252[c] || c));
  return (bytes) => {
    let text = '';
    let width = 0;
    let codes = 0;
    let spaces = 0;
    for (let i = 0; i < bytes.length;) {
      let len = composite ? 2 : 1;
      if (ranges) {
        const fit = ranges.find((r) => { if (i + r.len > bytes.length) return false; const v = codeOf(bytes.subarray(i, i + r.len)); return v >= r.lo && v <= r.hi; });
        len = fit ? fit.len : ranges[0].len;
      }
      const code = codeOf(bytes.subarray(i, i + len));
      i += len;
      codes++;
      if (len === 1 && code === 32) spaces++;
      width += widthOf(code) / 1000;
      const mapped = cmap?.map.get(code);
      if (mapped !== undefined) text += mapped;
      else if (!composite) text += simple(code);
    }
    return { text: text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ''), width, codes, spaces };
  };
}

// ---------- pages ----------

function pagesOf(doc) {
  const roots = [...doc.text.matchAll(/\/Root\s+(\d+)\s+\d+\s+R/g)];
  const pages = [];
  const seen = new Set();
  const walk = (node, resources, depth) => {
    const ref = node && typeof node === 'object' && 'ref' in node ? node.ref : null;
    if (ref !== null) { if (seen.has(ref)) return; seen.add(ref); }
    const d = doc.resolve(node);
    if (!d || typeof d !== 'object' || depth > 64 || pages.length >= MAX_PAGES) return;
    const res = d.Resources ?? resources;
    if (d.Type === '/Pages' || Array.isArray(doc.resolve(d.Kids))) for (const kid of doc.resolve(d.Kids) || []) walk(kid, res, depth + 1);
    else pages.push({ page: d, resources: res });
  };
  if (roots.length) walk(doc.resolve({ ref: Number(roots[roots.length - 1][1]) })?.Pages, null, 0);
  if (pages.length) return pages;
  // No page tree it can follow: every page object, in the file's order.
  for (const num of [...doc.objects.keys()].sort((a, b) => a - b)) {
    const d = doc.get(num);
    if (d && d.Type === '/Page' && pages.length < MAX_PAGES) pages.push({ page: d, resources: d.Resources });
  }
  return pages;
}

// The text a content stream draws, into out.text: a line break where the text goes to another line, a space where it
// jumps further along than the letters before it reach (a word set with gaps or positioned word by word).
// forms: the forms being drawn, so that none draws itself.
function contentText(doc, data, resources, depth, out, forms = new Set()) {
  const res = doc.resolve(resources) || {};
  const fonts = doc.resolve(res.Font) || {};
  const xobjects = doc.resolve(res.XObject) || {};
  let decode = null;
  let size = 1;
  let tc = 0; // character spacing
  let tw = 0; // word spacing
  let th = 1; // horizontal scaling
  let lead = 0;
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = tm;
  const lx = lexer(data);
  let ops = [];
  const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const lineTo = (tx, ty) => { tlm = [tlm[0], tlm[1], tlm[2], tlm[3], tlm[4] + tx * tlm[0] + ty * tlm[2], tlm[5] + tx * tlm[1] + ty * tlm[3]]; tm = tlm; };
  const advance = (tx) => { tm = [tm[0], tm[1], tm[2], tm[3], tm[4] + tx * th * tm[0], tm[5] + tx * th * tm[1]]; };
  const add = (t) => { if (t) { out.text += t; out.last = t.slice(-1); } }; // `last`: its last character
  const show = (b) => {
    if (!decode || !Buffer.isBuffer(b)) return;
    const em = Math.abs(size) * (Math.hypot(tm[0], tm[1]) || 1);
    const emV = Math.abs(size) * (Math.hypot(tm[2], tm[3]) || 1);
    const last = out.end;
    if (last && out.text) {
      if (Math.abs(tm[5] - last.y) > 0.5 * Math.max(emV, last.emV)) { if (out.last !== '\n') add('\n'); } else {
        const gap = (tm[4] - last.x) * Math.sign(tm[0] || 1);
        if ((gap > 0.15 * Math.max(em, last.em) || gap < -Math.max(em, last.em)) && !/\s/.test(out.last)) add(' ');
      }
    }
    if (!doc.work(b.length)) return;
    const shown = decode(b);
    add(shown.text);
    advance(shown.width * size + tc * shown.codes + tw * shown.spaces);
    out.end = { x: tm[4], y: tm[5], em, emV };
  };
  for (let tok = lx.value(); tok !== undefined && out.text.length < MAX_CHARS && doc.work(); tok = lx.value()) {
    if (!(tok && tok.op)) { ops.push(tok); continue; }
    switch (tok.op) {
      case 'BT': tm = [1, 0, 0, 1, 0, 0]; tlm = tm; break;
      case 'Tf': {
        // One decoder per font of the file, whichever page or form names it.
        const ref = fonts[String(ops[0] || '').slice(1)];
        const key = ref && typeof ref === 'object' && 'ref' in ref ? ref.ref : ref;
        if (!doc.fonts.has(key)) doc.fonts.set(key, fontDecoder(doc, ref));
        decode = doc.fonts.get(key);
        size = num(ops[1], 1);
        break;
      }
      case 'Tc': tc = num(ops[0]); break;
      case 'Tw': tw = num(ops[0]); break;
      case 'Tz': th = num(ops[0], 100) / 100; break;
      case 'TL': lead = num(ops[0]); break;
      case 'Td': lineTo(num(ops[0]), num(ops[1])); break;
      case 'TD': lead = -num(ops[1]); lineTo(num(ops[0]), num(ops[1])); break;
      case 'Tm': if (ops.length >= 6 && ops.slice(0, 6).every((v) => typeof v === 'number')) { tm = ops.slice(0, 6); tlm = tm; } break;
      case 'T*': lineTo(0, -lead); break;
      case 'Tj': show(ops[0]); break;
      case "'": lineTo(0, -lead); show(ops[0]); break;
      case '"': tw = num(ops[0]); tc = num(ops[1]); lineTo(0, -lead); show(ops[2]); break;
      case 'TJ':
        for (const part of Array.isArray(ops[0]) ? ops[0] : []) {
          if (typeof part === 'number') advance((-part / 1000) * size); else show(part);
        }
        break;
      case 'ID': lx.skipInlineImage(); break;
      case 'Do': {
        const name = String(ops[0] || '').slice(1);
        const ref = xobjects[name];
        const form = doc.resolve(ref);
        const id = ref && typeof ref === 'object' && 'ref' in ref ? ref.ref : null;
        if (depth < MAX_DEPTH && id !== null && !forms.has(id) && form && form.Subtype === '/Form' && doc.work(FORM_WORK)) {
          const inner = doc.streamOf(ref);
          if (inner) contentText(doc, inner, form.Resources ?? resources, depth + 1, out, new Set([...forms, id]));
        }
        break;
      }
      default:
    }
    ops = [];
  }
}

// The PDF's text, page by page ("## Page 1" …), or null when there is none it can read.
function pdfText(buf) {
  if (!Buffer.isBuffer(buf) || buf.toString('latin1', 0, 1024).indexOf('%PDF') < 0) return null;
  const budget = { decoded: 0 };
  const doc = readObjects(buf, budget);
  if (/\/Encrypt\s*\d+\s+\d+\s+R|\/Encrypt\s*<</.test(doc.text)) return null; // its text is encrypted
  const parts = [];
  let total = 0;
  for (const [n, { page, resources }] of pagesOf(doc).entries()) {
    if (total >= MAX_CHARS) break;
    const contents = [].concat(page.Contents === undefined ? [] : Array.isArray(doc.resolve(page.Contents)) ? doc.resolve(page.Contents) : [page.Contents]);
    // A page's content streams are one stream cut in pieces: an operator may run across a cut.
    const pieces = [];
    let size = 0;
    for (const c of contents) {
      const b = doc.streamOf(c);
      if (b && (size += b.length) <= MAX_PAGE) pieces.push(b, Buffer.from('\n'));
    }
    const data = Buffer.concat(pieces);
    const out = { text: '', last: '', end: null };
    if (data.length) contentText(doc, data, resources, 0, out);
    const text = out.text.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    total += text.length;
    parts.push(`## Page ${n + 1}\n${text}`);
  }
  const body = parts.join('\n\n');
  return parts.some((p) => !/^## Page \d+\n?$/.test(p)) ? body.slice(0, MAX_CHARS) : null;
}

module.exports = { pdfText };
