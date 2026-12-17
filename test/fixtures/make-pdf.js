// Small PDFs for the tests (#2319): objects in order, numbered from 1, with an xref table and a trailer whose /Root is
// object 1. An object is { dict, stream?, deflate? }: dict its text, stream its content (deflated when deflate is set).
// With packed, the objects without a stream go into one object stream (PDF 1.5), as most PDFs written today keep them.
const zlib = require('zlib');

function makePdf(objects, { packed = false, trailer = '' } = {}) {
  const parts = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const offsets = [];
  const size = () => parts.reduce((n, b) => n + b.length, 0);
  const write = (num, dict, stream) => {
    offsets[num] = size();
    if (stream === undefined) { parts.push(Buffer.from(`${num} 0 obj\n${dict}\nendobj\n`, 'latin1')); return; }
    parts.push(Buffer.from(`${num} 0 obj\n${dict.replace(/>>\s*$/, ` /Length ${stream.length} >>`)}\nstream\n`, 'latin1'), stream, Buffer.from('\nendstream\nendobj\n', 'latin1'));
  };
  const loose = objects.map((o, i) => ({ ...o, num: i + 1 }));
  const inStream = packed ? loose.filter((o) => o.stream === undefined) : [];
  for (const o of loose) {
    if (inStream.includes(o)) continue;
    const data = Buffer.isBuffer(o.stream) ? o.stream : o.stream === undefined ? undefined : Buffer.from(o.stream, 'latin1');
    write(o.num, o.deflate ? o.dict.replace(/>>\s*$/, ' /Filter /FlateDecode >>') : o.dict, o.deflate ? zlib.deflateSync(data) : data);
  }
  if (inStream.length) {
    let body = '';
    const header = inStream.map((o) => { const at = body.length; body += `${o.dict}\n`; return `${o.num} ${at}`; }).join(' ') + '\n';
    write(objects.length + 1, `<< /Type /ObjStm /N ${inStream.length} /First ${header.length} /Filter /FlateDecode >>`, zlib.deflateSync(Buffer.from(header + body, 'latin1')));
  }
  const xref = size();
  const count = offsets.length;
  const rows = Array.from({ length: count }, (_, n) => (offsets[n] === undefined ? '0000000000 65535 f \n' : `${String(offsets[n]).padStart(10, '0')} 00000 n \n`));
  parts.push(Buffer.from(`xref\n0 ${count}\n${rows.join('')}trailer\n<< /Size ${count} /Root 1 0 R ${trailer}>>\nstartxref\n${xref}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(parts);
}

// A PDF of plain text pages in Helvetica, one line per entry of each page.
function textPdf(pages) {
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  const objects = [
    { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
    { dict: `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>` },
    { dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' },
  ];
  pages.forEach((lines, i) => {
    objects.push({ dict: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>` });
    const esc = (t) => t.replace(/[\\()]/g, (c) => `\\${c}`);
    objects.push({ dict: '<< >>', deflate: true, stream: `BT /F1 12 Tf 14 TL 72 760 Td ${lines.map((l, k) => `${k ? 'T* ' : ''}(${esc(l)}) Tj`).join(' ')} ET` });
  });
  return makePdf(objects);
}

module.exports = { makePdf, textPdf };
