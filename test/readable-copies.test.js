// Files are read for their text beside the server (lib/text-reader.js, lib/readable-copies.js): a content is read once, and
// one that gives no text is kept and remembered.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, makeBot, heldRun, self, waitFor, zip } = require('./helpers');
const { textPdf } = require('./fixtures/make-pdf');
const reader = require('../lib/text-reader');
const copies = require('../lib/readable-copies');
const uploads = require('../lib/uploads');
const principalFs = require('../lib/principal-fs');
const botFiles = require('../lib/bot-files');

const LIMIT = { timeout: 60_000 };
const word = (body) => zip({ 'word/document.xml': `<w:document><w:body>${body}</w:body></w:document>` });
const sheet = (rows, shared = '') => zip({
  'xl/workbook.xml': '<workbook><sheets><sheet name="Prices" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${rows}</sheetData></worksheet>`,
  ...(shared ? { 'xl/sharedStrings.xml': `<sst>${shared}</sst>` } : {}),
});

let srv; let bot; let mate;
before(async () => {
  srv = await startServer();
  mate = await makeBot(srv, { name: 'Filing Clerk', emoji: '🗄️', mayMessage: [] });
  bot = await makeBot(srv, { name: 'Reader', emoji: '📖', mayMessage: [mate.id] });
});
after(async () => { await srv?.stop(); });

const ws = (b) => path.join(srv.data, 'workspaces', b.id);
function folder() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-copies-'));
  fs.mkdirSync(path.join(dir, 'uploads'));
  return dir;
}
// reader.file replaced for one test: it counts, and answers as `answer` does.
async function withReader(answer, work) {
  const real = reader.file; const seen = [];
  reader.file = (bytes, ext, o) => { seen.push(ext); return answer ? answer(bytes, ext, o) : real(bytes, ext, o); };
  try { await work(seen, real); } finally { reader.file = real; }
}
const tooLong = () => Promise.reject(Object.assign(new Error('Reading it took too long.'), { ofFile: true }));

test('a file handed to a teammate: the run it starts is told of the readable copy', LIMIT, async () => {
  const { rec, run, token } = await heldRun(srv, bot);
  fs.writeFileSync(path.join(ws(bot), 'terms.docx'), word('<w:p><w:r><w:t>Terms of the lease</w:t></w:r></w:p>'));
  const r = await self(srv, token, 'message', { to: mate.id, message: 'File this please', priority: true, files: ['terms.docx'] });
  assert.equal(r.data.ok, true, JSON.stringify(r.data));
  const theirs = await srv.nextRun((x) => x.args.includes('🗄️ Filing Clerk'), 'the teammate to start');
  assert.match(theirs.stdin, /uploads\/\S+-terms\.docx\.txt/);
  assert.match(theirs.stdin, /Terms of the lease/);
  srv.release(theirs); srv.release(rec);
  await srv.finished(run.id);
  srv.unhold();
  await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.every((x) => x.status !== 'running'), { what: 'the runs to finish' });
});

test('a read past its time or memory ends, and says the file is why', LIMIT, async () => {
  await assert.rejects(reader.file(textPdf([['Hello']]), 'pdf', { ms: 1 }), (e) => e.ofFile === true && /too long/.test(e.message));
  const long = textPdf(Array.from({ length: 1500 }, (_, p) => Array.from({ length: 50 }, (_, l) => `page ${p}, line ${l}, ${p * l}`)));
  await assert.rejects(reader.file(long, 'pdf', { heapMb: 8 }), (e) => e.ofFile === true);
  assert.equal(await reader.file(textPdf([['Hello']]), 'pdf'), '## Page 1\nHello');
});

test('a file that could not be read is kept, remembered by its content, and read anew once it changed', LIMIT, async () => {
  const dir = folder();
  try {
    copies.keepIn(dir);
    const abs = path.join(dir, 'uploads/a.pdf');
    fs.writeFileSync(abs, 'slow one');
    await withReader(tooLong, async (seen) => {
      const list = uploads.check(dir, [{ name: 'a.pdf', file: 'uploads/a.pdf' }]);
      await uploads.ready(dir, list);
      assert.equal(list[0].readable, null);
      await uploads.ready(dir, uploads.check(dir, [{ name: 'a.pdf', file: 'uploads/a.pdf' }]));
      copies.keepIn(dir); // as a restart does
      fs.copyFileSync(abs, path.join(dir, 'uploads/b.pdf'));
      await uploads.ready(dir, uploads.check(dir, [{ name: 'a.pdf', file: 'uploads/a.pdf' }, { name: 'b.pdf', file: 'uploads/b.pdf' }]));
      assert.equal(seen.length, 1);
    });
    assert.equal(fs.readFileSync(abs, 'utf8'), 'slow one');
    fs.writeFileSync(abs, textPdf([['Changed']]));
    const list = uploads.check(dir, [{ name: 'a.pdf', file: 'uploads/a.pdf' }]);
    await uploads.ready(dir, list);
    assert.equal(list[0].readable, 'uploads/a.pdf.txt');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a read that a restart cut short twice is not tried a third time', LIMIT, async () => {
  const dir = folder();
  try {
    const abs = path.join(dir, 'uploads/a.pdf');
    fs.writeFileSync(abs, 'a document');
    const key = `${require('node:crypto').createHash('sha256').update('a document').digest('hex')}.pdf`;
    fs.writeFileSync(path.join(dir, 'file-texts.json'), JSON.stringify({ [key]: { tries: 2 } }));
    copies.keepIn(dir);
    await withReader(null, async (seen) => {
      await copies.make(abs);
      assert.equal(seen.length, 0);
    });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'file-texts.json'), 'utf8')), { [key]: { none: true } });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a copy that could not be written is made once there is room, however often that failed; a link gets none', LIMIT, async () => {
  const dir = folder();
  const { writeFileSync } = principalFs;
  try {
    copies.keepIn(dir);
    const abs = path.join(dir, 'uploads/a.pdf');
    fs.writeFileSync(abs, textPdf([['Room again']]));
    principalFs.writeFileSync = () => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); };
    for (let i = 0; i < 3; i++) await copies.make(abs);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'uploads')), ['a.pdf']);
    principalFs.writeFileSync = writeFileSync;
    await copies.make(abs);
    assert.equal(fs.readFileSync(`${abs}.txt`, 'utf8'), '## Page 1\nRoom again');
    fs.symlinkSync(abs, path.join(dir, 'uploads/link.pdf'));
    await copies.make(path.join(dir, 'uploads/link.pdf'));
    assert.equal(fs.existsSync(path.join(dir, 'uploads/link.pdf.txt')), false);
  } finally { principalFs.writeFileSync = writeFileSync; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a file handed on is read once, and each has its copy', LIMIT, async () => {
  const dir = folder(); const other = folder();
  try {
    copies.keepIn(dir);
    const lease = path.join(dir, 'lease.pdf');
    fs.writeFileSync(lease, textPdf([['The lease']]));
    await withReader(null, async (seen) => {
      const first = uploads.copyIn(other, lease);
      assert.equal(first.readable, null);
      const second = uploads.copyIn(dir, lease);
      await Promise.all([uploads.ready(other, [first]), uploads.ready(dir, [second])]);
      const third = uploads.copyIn(other, lease);
      await uploads.ready(other, [third]);
      for (const [where, f] of [[other, first], [dir, second], [other, third]]) assert.equal(fs.readFileSync(path.join(where, f.readable), 'utf8'), '## Page 1\nThe lease');
      assert.equal(seen.length, 1);
    });
  } finally { for (const d of [dir, other]) fs.rmSync(d, { recursive: true, force: true }); }
});

test('a file deleted while it is read leaves nothing behind, and one changed meanwhile gets no copy of its old text', LIMIT, async () => {
  const dir = folder();
  try {
    copies.keepIn(dir);
    const files = botFiles.create(dir);
    let go; const held = new Promise((r) => { go = r; });
    fs.writeFileSync(path.join(dir, 'uploads/20261201090000-ab12-a.pdf'), 'one');
    fs.writeFileSync(path.join(dir, 'uploads/20261201090000-ab13-b.pdf'), 'two');
    await withReader(() => held.then(() => 'old text'), async (seen) => {
      const ready = files.ready('b1', dir);
      await waitFor(() => seen.length === 2, { what: 'both files to be read' });
      files.remove('b1', dir, 'uploads/20261201090000-ab12-a.pdf');
      fs.writeFileSync(path.join(dir, 'uploads/20261201090000-ab13-b.pdf'), 'changed');
      go();
      await ready;
    });
    assert.deepEqual(fs.readdirSync(path.join(dir, 'uploads')), ['20261201090000-ab13-b.pdf']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the text of ordinary Word and Excel files', LIMIT, async () => {
  assert.equal((await reader.file(word('<w:p><w:r><w:t>Dear Alex,</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">A &amp; B</w:t></w:r></w:p>'), 'docx')).trim(), 'Dear Alex,\nA & B');
  const text = await reader.file(sheet('<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>12</v></c></row><row r="2"/><row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3"/></row>', '<si><t>Milk</t></si><si><r><t>Bre</t></r><r><t>ad</t></r></si>'), 'xlsx');
  assert.match(text, /Prices/); assert.match(text, /Milk.*12/); assert.match(text, /Bread/);
});

// `work`, or a failure when it is not done in 5 seconds.
async function soon(work, what) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} is still waited for`)), 5000); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}
test('two that share a read: when the turn that began it ends, the other reads by itself', LIMIT, async () => {
  const dir = folder();
  try {
    copies.keepIn(dir);
    for (const n of ['a', 'b']) fs.writeFileSync(path.join(dir, `uploads/${n}.pdf`), textPdf([['Shared']]));
    let first = true;
    const answer = async () => {
      if (!first) return 'Shared';
      first = false;
      await new Promise((r) => { setTimeout(r, 100); });
      throw Object.assign(new Error('Its turn was over.'), { ofFile: false });
    };
    await withReader(answer, async (seen) => {
      const list = [{ file: 'uploads/a.pdf' }, { file: 'uploads/b.pdf' }];
      await soon(uploads.ready(dir, list), 'both');
      assert.equal(seen.length, 2);
      assert.equal(list.filter((f) => f.readable).length, 1);
      await soon(uploads.ready(dir, list), 'the one that was cut short');
      assert.equal(list.filter((f) => f.readable).length, 2);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
