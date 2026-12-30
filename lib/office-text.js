// The text of an Office or OpenDocument file, for its readable copy (lib/readable-copies.js): spreadsheets as CSV per
// sheet, documents and slides as plain text. No extra software: those formats are zip files of XML. It runs in the
// readers' thread (lib/text-reader.js).
const zlib = require('zlib');
const { tags, elements, elementsOrEmpty, between, withoutTags } = require('./scan-tags');

const MAX_TEXT = 25 * 1024 * 1024; // bytes, one document
const EXTENSIONS = ['xlsx', 'xlsm', 'docx', 'pptx', 'odt', 'ods', 'odp'];

// ---------- reading zip files (just enough for Office documents) ----------

function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < count && buf.readUInt32LE(p) === 0x02014b50; n++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    files.set(name, { method, size, local, expanded: buf.readUInt32LE(p + 24) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  let remaining = MAX_TEXT;
  const read = (name) => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.local + 30 + buf.readUInt16LE(f.local + 26) + buf.readUInt16LE(f.local + 28);
    const limit = Math.min(8 * 1024 * 1024, f.size * 20);
    const tooLarge = () => Object.assign(new Error('Office member exceeds the expansion limit (8 MB or 20 times compressed size).'), { code: 'OFFICE_EXPANSION' });
    if (f.expanded > limit || f.method === 0 && f.size > limit) throw tooLarge();
    const noBudget = () => new Error('Document exceeds the readable copy budget.');
    if (f.expanded > remaining || f.method === 0 && f.size > remaining) throw noBudget();
    const data = buf.subarray(start, start + f.size);
    if (f.method === 0) { remaining -= data.length; return data.toString('utf8'); }
    if (f.method === 8) {
      try {
        const bytes = zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, Math.min(limit, remaining)) });
        if (bytes.length > remaining) throw noBudget();
        remaining -= bytes.length;
        return bytes.toString('utf8');
      } catch (e) {
        if (e.code === 'ERR_BUFFER_TOO_LARGE') throw remaining < limit ? noBudget() : tooLarge();
        throw e;
      }
    }
    throw new Error('unsupported compression');
  };
  return { read, has: (name) => files.has(name) };
}

const unxml = (s) => withoutTags(String(s)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
// Every tag that begins with `open`, as it is written.
const whole = (s, open) => [...tags(s, open, 1)].map(({ at, end }) => s.slice(at, end + 1));
const csvCell = (v) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

// Excel: every sheet as CSV. Cells keep their values (formulas as their last computed result).
function xlsxToText(read) {
  const shared = [];
  const ss = read('xl/sharedStrings.xml');
  if (ss) for (const si of elements(ss, '<si>', '</si>')) shared.push(unxml(elements(si, '<t', '</t>').join('')));
  const wb = read('xl/workbook.xml') || '';
  const rels = read('xl/_rels/workbook.xml.rels') || '';
  const target = {};
  for (const r of whole(rels, '<Relationship ')) {
    const id = r.match(/Id="([^"]+)"/)?.[1];
    const t = r.match(/Target="([^"]+)"/)?.[1];
    if (id && t) target[id] = t.replace(/^\/?xl\//, '').replace(/^\//, '');
  }
  const out = [];
  let remaining = MAX_TEXT;
  for (const s of whole(wb, '<sheet ')) {
    const name = unxml(s.match(/name="([^"]*)"/)?.[1] || 'Sheet');
    const rid = s.match(/r:id="([^"]+)"/)?.[1];
    const xml = read(`xl/${target[rid] || ''}`);
    if (!xml) continue;
    const rows = [];
    for (const row of elementsOrEmpty(xml, '<row', '</row>', { selfFirst: false })) {
      const cells = [];
      for (const c of elementsOrEmpty(row, '<c ', '</c>', { selfFirst: true })) {
        const ref = c.match(/r="([A-Z]+)\d+"/)?.[1];
        const col = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cells.length;
        const type = c.match(/ t="([^"]+)"/)?.[1];
        let v = between(c, '<v>', '</v>');
        if (type === 's') v = shared[Number(v)] ?? '';
        else if (type === 'inlineStr') v = unxml(elements(c, '<t', '</t>').join(''));
        else v = v === undefined ? '' : unxml(v);
        if (col >= 16_384) throw new Error('Invalid spreadsheet column.');
        cells[col] = v;
      }
      const values = [];
      for (let col = 0; col < cells.length; col++) {
        const value = csvCell(cells[col] ?? '');
        remaining -= value.length + 1;
        if (remaining < 0) throw new Error('Document exceeds the readable copy budget.');
        values.push(value);
      }
      rows.push(values.join(','));
    }
    while (rows.length && !rows[rows.length - 1].replace(/,/g, '')) rows.pop();
    out.push(`## Sheet: ${name}\n${rows.join('\n')}`);
  }
  return out.join('\n\n');
}

// Word: paragraphs as lines, table cells separated by tabs.
function docxToText(read) {
  const xml = read('word/document.xml') || '';
  return unxml(xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<\/w:p>(\s*)<\/w:tc>/g, '</w:tc>') // a cell's last paragraph ends the cell, not the line
    .replace(/<\/w:tc>/g, '\t').replace(/<\/w:tr>/g, '\n')
    .replace(/<w:br\/>|<\/w:p>/g, '\n'))
    .replace(/(?<!\t)\t+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// PowerPoint: each slide's text.
function pptxToText(read, names) {
  const slides = names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  return slides.map((n, i) => `## Slide ${i + 1}\n${unxml((read(n) || '').replace(/<\/a:p>/g, '\n')).trim()}`).join('\n\n');
}

// OpenDocument (odt, ods, odp): the text, with table cells separated by tabs.
function odfToText(read) {
  const xml = read('content.xml') || '';
  return unxml(xml
    .replace(/<\/text:p>(\s*)<\/table:table-cell>/g, '</table:table-cell>')
    .replace(/<\/table:table-cell>/g, '\t')
    .replace(/<\/table:table-row>|<\/text:p>|<\/text:h>/g, '\n'))
    .replace(/(?<!\t)\t+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function officeText(buf, ext) {
  const { read, has } = unzip(buf);
  const names = []; // a deck's slides, by the zip's directory
  if (ext === 'pptx') {
    for (let i = 1; i < 500 && has(`ppt/slides/slide${i}.xml`); i++) names.push(`ppt/slides/slide${i}.xml`);
  }
  const text = ext.startsWith('xls') ? xlsxToText(read) : ext === 'docx' ? docxToText(read) : ext === 'pptx' ? pptxToText(read, names) : odfToText(read);
  return text && text.trim() ? text : null;
}

module.exports = { officeText, EXTENSIONS };
