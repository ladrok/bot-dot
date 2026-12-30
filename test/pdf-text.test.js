// A PDF's text, read by botdot itself for a model that can't open PDFs (#2319, lib/pdf-text.js), and how a run is told
// about an attached PDF: a run on Claude reads the PDF, one on another provider its readable copy (lib/uploads.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pdfText } = require('../lib/pdf-text');
const uploads = require('../lib/uploads');
const { makePdf, textPdf } = require('./fixtures/make-pdf');

test('the text of each page, a line where the text goes to the next line', () => {
  const pdf = textPdf([['Insurance policy (home)', 'Premium: \x80120 a year'], ['Page two says this.']]);
  assert.equal(pdfText(pdf), '## Page 1\nInsurance policy (home)\nPremium: €120 a year\n\n## Page 2\nPage two says this.');
});

test('words set apart by a kerning gap, or placed one by one, read with a space between them; letters placed one by one read as one word', () => {
  const widths = Array.from({ length: 95 }, () => 500).join(' '); // every letter half the font size wide
  const pdf = makePdf([
    { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
    { dict: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { dict: '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>' },
    { dict: `<< /Type /Font /Subtype /TrueType /BaseFont /Arial /FirstChar 32 /LastChar 126 /Widths [${widths}] >>` },
    { dict: '<< >>', stream: 'BT /F1 10 Tf 1 0 0 1 72 700 Tm [(Due)-600(date)] TJ ET\nBT /F1 10 Tf 1 0 0 1 72 680 Tm (A) Tj 5 0 Td (B) Tj 5 0 Td (C) Tj 20 0 Td (next) Tj ET' },
  ]);
  assert.equal(pdfText(pdf), '## Page 1\nDue date\nABC next');
});

test('a font of two-byte codes reads through its ToUnicode map, also when its objects are packed in an object stream', () => {
  const cmap = [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '1 begincodespacerange <0000> <FFFF> endcodespacerange',
    '2 beginbfchar <0001> <0141> <0002> <00F3> endbfchar', // Ł ó
    '1 beginbfrange <0010> <0012> <0064> endbfrange', // d e f
    '1 beginbfrange <0020> <0021> [<0020> <0021>] endbfrange', // space !
    'endcmap CMapName currentdict /CMap defineresource pop end end',
  ].join('\n');
  const pdf = makePdf([
    { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
    { dict: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { dict: '<< /Type /Page /Parent 2 0 R /Resources << /Font << /C0 4 0 R >> >> /Contents 7 0 R >>' },
    { dict: '<< /Type /Font /Subtype /Type0 /BaseFont /Lato /Encoding /Identity-H /DescendantFonts [5 0 R] /ToUnicode 6 0 R >>' },
    { dict: '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Lato /DW 600 >>' },
    { dict: '<< >>', deflate: true, stream: cmap },
    { dict: '<< >>', deflate: true, stream: 'BT /C0 11 Tf 72 700 Td <0001000200100011001200200021> Tj ET' },
  ], { packed: true });
  assert.equal(pdfText(pdf), '## Page 1\nŁódef !');
});

test('a PDF with no text in it (a scan), an encrypted one and a file that is no PDF give none', () => {
  const scan = makePdf([
    { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
    { dict: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { dict: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>' },
    { dict: '<< >>', stream: 'q 595 0 0 842 0 0 cm /Im0 Do Q' },
    { dict: '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 >>', stream: '\x00' },
  ]);
  assert.equal(pdfText(scan), null);
  const locked = makePdf([{ dict: '<< /Type /Catalog /Pages 2 0 R >>' }, { dict: '<< /Filter /Standard /V 2 >>' }], { trailer: '/Encrypt 2 0 R ' });
  assert.equal(pdfText(locked), null);
  assert.equal(pdfText(Buffer.from('just some text')), null);
  assert.equal(pdfText(Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 9 0 R\nbroken')), null, 'a broken file gives none and throws nothing');
});

test('an attached PDF: a run on Claude reads the PDF, one on another provider its readable copy, and may not Read a PDF', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-pdf-'));
  try {
    fs.mkdirSync(path.join(ws, 'uploads'));
    fs.writeFileSync(path.join(ws, 'uploads/policy.pdf'), textPdf([['Policy number 42']]));
    fs.writeFileSync(path.join(ws, 'uploads/scan.pdf'), makePdf([{ dict: '<< /Type /Catalog /Pages 2 0 R >>' }, { dict: '<< /Type /Pages /Kids [] /Count 0 >>' }]));
    // Attached before PDFs had a readable copy: it gets one before the run that is told of it.
    const [policy, scan] = uploads.check(ws, [{ name: 'policy.pdf', file: 'uploads/policy.pdf' }, { name: 'scan.pdf', file: 'uploads/scan.pdf' }]);
    await uploads.ready(ws, [policy, scan]);
    assert.equal(policy.readable, 'uploads/policy.pdf.txt');
    assert.equal(fs.readFileSync(path.join(ws, policy.readable), 'utf8'), '## Page 1\nPolicy number 42');
    assert.equal(scan.readable, null);

    const onClaude = { engine: 'claude', connection: 'claude' };
    const onProvider = { engine: 'claude', connection: 'opencode-go' };
    assert.equal(uploads.readsPdf(onClaude), true);
    assert.equal(uploads.readsPdf(onProvider), false);
    assert.equal(uploads.readsPdf({ engine: 'codex', connection: 'codex' }), false);
    assert.deepEqual(uploads.pdfDenied(onClaude), []);
    assert.deepEqual(uploads.pdfDenied(onProvider), ['Read(//**/*.pdf)', 'Read(//**/*.PDF)']);

    const claude = uploads.promptNote(ws, [policy], null, { opensPdf: true });
    assert.match(claude, /- policy\.pdf: uploads\/policy\.pdf$/, 'Claude opens the PDF itself, as before');
    const provider = uploads.promptNote(ws, [policy, scan], null, { opensPdf: false });
    assert.match(provider, /- policy\.pdf: uploads\/policy\.pdf\.txt \(the text of the PDF uploads\/policy\.pdf: read this copy, not the PDF, which your model can't open\)\n<file name="policy\.pdf">\n## Page 1\nPolicy number 42\n<\/file>/);
    assert.match(provider, /- scan\.pdf: uploads\/scan\.pdf \(a PDF your model can't open, and botdot has no text of it: say so, and don't try to read it\)/);
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }
});

test("a bot's file list gives a PDF from before PDFs had a copy its readable copy", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-pdf-'));
  try {
    const ws = path.join(data, 'ws');
    fs.mkdirSync(path.join(ws, 'uploads'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'uploads/20261201090000-ab12-terms.pdf'), textPdf([['Terms of the lease']]));
    const files = require('../lib/bot-files').create(data);
    await files.ready('b1', ws);
    const [listed] = files.list('b1', ws);
    assert.equal(listed.readable, 'uploads/20261201090000-ab12-terms.pdf.txt');
    assert.equal(fs.readFileSync(path.join(ws, listed.readable), 'utf8'), '## Page 1\nTerms of the lease');
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});

test('a PDF made to keep the reader busy stops at its limits: forms that draw themselves, or each other many times', () => {
  const draws = Array.from({ length: 40 }, () => '/X Do').join(' ');
  // Objects 4 to 10 are forms: each draws the next 40 times (40^6 draws in all), and the last draws the first.
  const forms = Array.from({ length: 7 }, (_, i) => ({
    dict: `<< /Type /XObject /Subtype /Form /Resources << /Font << /F1 11 0 R >> /XObject << /X ${i < 6 ? 5 + i : 4} 0 R >> >> >>`,
    stream: `BT /F1 1 Tf (x) Tj ET ${draws}`,
  }));
  const pdf = makePdf([
    { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
    { dict: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { dict: '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 11 0 R >> /XObject << /X 4 0 R >> >> /Contents 12 0 R >>' },
    ...forms,
    { dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' },
    { dict: '<< >>', stream: `BT /F1 10 Tf (start) Tj ET ${draws}` },
  ]);
  const t0 = Date.now();
  const text = pdfText(pdf);
  assert.ok(Date.now() - t0 < 5000, `it took ${Date.now() - t0} ms`);
  assert.match(text, /^## Page 1\nstart/);
});
