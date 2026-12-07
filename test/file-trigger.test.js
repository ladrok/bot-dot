// A job that starts when a new file arrives in a folder of its bot's files (ADR 302): what counts as a new file.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const ft = require('../lib/file-trigger');
const { createPrincipalFs } = require('../lib/principal-fs');
const { executeFs, encode, decode } = require('../lib/principal-fs-worker');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-file-trigger-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const f = (name, size = 10, mtimeMs = 1000, ino = 0) => ({ name, size, mtimeMs, ino });

test('names count by their pattern: any letters, one letter, several patterns, any case', () => {
  assert.equal(ft.matches('a.pdf', '*.pdf'), true);
  assert.equal(ft.matches('A.PDF', '*.pdf'), true);
  assert.equal(ft.matches('a.pdf.part', '*.pdf'), false);
  assert.equal(ft.matches('a.png', '*.pdf, *.png'), true);
  assert.equal(ft.matches('x1.txt', 'x?.txt'), true);
  assert.equal(ft.matches('x12.txt', 'x?.txt'), false);
  assert.equal(ft.matches('a(1).pdf', 'a(1).pdf'), true, 'a bracket is a letter of the name');
  assert.equal(ft.matches('anything', null), true);
});

test('a pattern is matched by plain walking, never a regular expression: stars, question marks and edges', () => {
  assert.equal(ft.matches('report-2026.pdf', 'report-*-*.pdf'), false);
  assert.equal(ft.matches('report-a-b.pdf', 'report-*-*.pdf'), true);
  assert.equal(ft.matches('abc', '*'), true);
  assert.equal(ft.matches('', '*'), true);
  assert.equal(ft.matches('abc', 'a**c'), true, 'a run of stars is one star');
  assert.equal(ft.matches('ac', 'a*c'), true, 'a star may be nothing');
  assert.equal(ft.matches('abcabc', '*abc'), true);
  assert.equal(ft.matches('abcabd', '*abc'), false);
  assert.equal(ft.matches('abc', '???'), true);
  assert.equal(ft.matches('ab', '???'), false);
  assert.equal(ft.matches('abc', '?*?'), true);
  assert.equal(ft.matches('a', '?*?'), false);
  assert.equal(ft.matches('a.b', 'a.b'), true);
  assert.equal(ft.matches('axb', 'a.b'), false, 'a dot is a dot');
  assert.equal(ft.matches('a+b', 'a+b'), true);
  assert.equal(ft.matches('É.PDF', 'é.pdf'), true);
  assert.equal(ft.matches('a.txt', ' , *.pdf , *.txt,'), true, 'empty patterns between commas are skipped');
  assert.equal(ft.matches('a.txt', ' , '), true, 'only blanks: every name');
});

test('a pattern with many stars against a long name returns at once (no backtracking blow-up)', () => {
  const pattern = '*a*a*a*a*a*a*a*a*a*a*a*a*b';
  const name = `${'a'.repeat(250)}.txt`;
  assert.equal(name.length, 254);
  const t0 = process.hrtime.bigint();
  assert.equal(ft.matches(name, pattern), false);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 50, `took ${ms} ms`);
  assert.equal(ft.matches(`${'a'.repeat(250)}b`, pattern), true, 'and it still matches what it should');
  const t1 = process.hrtime.bigint();
  assert.equal(ft.matches(`${'ab'.repeat(120)}c`, '*a*b'.repeat(25) + '*d'), false);
  assert.ok(Number(process.hrtime.bigint() - t1) / 1e6 < 50);
});

test('the files there when the list begins start nothing, now or later', () => {
  const first = ft.look(null, 'invoices', [f('old.pdf')]);
  assert.deepEqual(first.ready, []);
  assert.equal(first.kept.files['old.pdf'].done, true);
  assert.deepEqual(ft.look(first.kept, 'invoices', [f('old.pdf')]).ready, []);
});

test('a new file is ready at the second look that finds its size and time still; one still growing is not', () => {
  const begun = ft.look(null, 's', []).kept;
  const one = ft.look(begun, 's', [f('a.pdf', 10, 1000)]);
  assert.deepEqual(one.ready, [], 'seen once');
  const growing = ft.look(one.kept, 's', [f('a.pdf', 20, 2000)]);
  assert.deepEqual(growing.ready, [], 'it grew');
  const still = ft.look(growing.kept, 's', [f('a.pdf', 20, 2000)]);
  assert.deepEqual(still.ready, ['a.pdf']);
  // Until the caller marks it started it is still ready at the next look: a run that waited is not lost.
  assert.deepEqual(ft.look(still.kept, 's', [f('a.pdf', 20, 2000)]).ready, ['a.pdf']);
  ft.markDone(still.kept, 'a.pdf');
  assert.deepEqual(ft.look(still.kept, 's', [f('a.pdf', 20, 2000)]).ready, [], 'once');
});

test('a file with the same size but a newer time is still being written', () => {
  const one = ft.look(ft.look(null, 's', []).kept, 's', [f('a.bin', 10, 1000)]);
  assert.deepEqual(ft.look(one.kept, 's', [f('a.bin', 10, 1500)]).ready, []);
});

test('three files at once are three ready files, the oldest first', () => {
  const begun = ft.look(null, 's', []).kept;
  const seen = ft.look(begun, 's', [f('c.pdf', 1, 3000), f('a.pdf', 1, 2000), f('b.pdf', 1, 1000)]);
  assert.deepEqual(ft.look(seen.kept, 's', [f('c.pdf', 1, 3000), f('a.pdf', 1, 2000), f('b.pdf', 1, 1000)]).ready, ['b.pdf', 'a.pdf', 'c.pdf']);
});

test('a file renamed after it was handled, or while it waited, is the same file', () => {
  const begun = ft.look(null, 's', []).kept;
  const seen = ft.look(begun, 's', [f('a.pdf.part', 10, 1000, 77)]);
  // Renamed (same size, time and inode) at the next look: its second look, under its new name.
  const renamed = ft.look(seen.kept, 's', [f('a.pdf', 10, 1000, 77)]);
  assert.deepEqual(renamed.ready, ['a.pdf']);
  ft.markDone(renamed.kept, 'a.pdf');
  const again = ft.look(renamed.kept, 's', [f('b.pdf', 10, 1000, 77)]);
  assert.deepEqual(again.ready, [], 'handled already: a rename starts nothing');
  assert.equal(again.kept.files['b.pdf'].done, true);
  // A new file that reuses the inode but is another file (other time) is new.
  const other = ft.look(again.kept, 's', [f('c.pdf', 10, 5000, 77)]);
  assert.deepEqual(ft.look(other.kept, 's', [f('c.pdf', 10, 5000, 77)]).ready, ['c.pdf']);
});

test('a file that is gone is forgotten: the same name again is a new file', () => {
  const kept = ft.look(null, 's', [f('a.pdf', 1, 1)]).kept;
  const gone = ft.look(kept, 's', []);
  assert.deepEqual(gone.kept.files, {});
  const back = ft.look(ft.look(gone.kept, 's', [f('a.pdf', 1, 9)]).kept, 's', [f('a.pdf', 1, 9)]);
  assert.deepEqual(back.ready, ['a.pdf']);
});

test('another folder or other names is another list: what is there then starts nothing', () => {
  const kept = ft.look(null, 'one\u0000', []).kept;
  const moved = ft.look(kept, 'two\u0000', [f('x.pdf')]);
  assert.deepEqual(moved.ready, []);
  assert.equal(moved.kept.sig, 'two\u0000');
  assert.equal(ft.sigOf({ folder: 'invoices', names: '*.pdf' }), 'invoices\u0000*.pdf');
});

test('twenty runs an hour: the twenty-first waits, and the hour moves on', () => {
  const now = 10 * 3600_000;
  const starts = Array.from({ length: 19 }, (_, i) => now - i * 60_000);
  assert.equal(ft.room(starts, now), 1);
  assert.equal(ft.room([...starts, now], now), 0);
  assert.equal(ft.room([...starts, now - 3600_000], now), 1, 'a start an hour ago no longer counts');
  assert.equal(ft.MAX_PER_HOUR, 20);
});

test('the folder is read for plain files only: no link, no hidden file, nothing outside the workspace, names by pattern', () => {
  const ws = path.join(dir, 'ws');
  fs.mkdirSync(path.join(ws, 'invoices', 'sub'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'secret'));
  fs.writeFileSync(path.join(dir, 'secret', 'x.pdf'), 'x');
  fs.writeFileSync(path.join(ws, 'invoices', 'a.pdf'), 'aaa');
  fs.writeFileSync(path.join(ws, 'invoices', 'b.txt'), 'b');
  fs.writeFileSync(path.join(ws, 'invoices', '.c.pdf'), 'c');
  fs.writeFileSync(path.join(ws, 'invoices', 'new\nline.pdf'), 'n');
  fs.writeFileSync(path.join(ws, 'invoices', 'sub', 'd.pdf'), 'd');
  fs.symlinkSync(path.join(dir, 'secret', 'x.pdf'), path.join(ws, 'invoices', 'link.pdf'));
  fs.symlinkSync(path.join(dir, 'secret'), path.join(ws, 'out'));
  assert.deepEqual(ft.listFolder(fs, ws, 'invoices', '*.pdf').map((x) => [x.name, x.size]), [['a.pdf', 3]]);
  assert.deepEqual(ft.listFolder(fs, ws, 'invoices', null).map((x) => x.name), ['a.pdf', 'b.txt']);
  assert.equal(ft.listFolder(fs, ws, 'out', null), null, 'a link out of the workspace is not read');
  assert.deepEqual(ft.listFolder(fs, ws, 'nothing-yet', null), [], 'a folder that is not there yet is an empty list');
  assert.equal(ft.listFolder(fs, path.join(dir, 'no-workspace'), 'invoices', null), null, 'a failed read is no empty list');
});

test('what is kept is written when it changed, and read back', () => {
  const s = ft.store(dir);
  const all = s.read();
  assert.deepEqual(all, { jobs: {}, starts: [] });
  const before = JSON.stringify(all);
  s.write(all, before);
  assert.equal(fs.existsSync(path.join(dir, 'file-triggers.json')), false, 'nothing changed, nothing written');
  all.starts.push(5);
  all.jobs['b/j'] = { sig: 'x', files: {} };
  s.write(all, before);
  assert.deepEqual(s.read(), all);
});

// ADR 302, the privilege broker: a stand-in for the broker that runs each request in this process and counts them. Each
// call of the real one is a blocking round trip (callSync), so the scan of a folder must be one, not one per file.
test('under the privilege broker a folder is read in one call, however many files it holds', () => {
  const root = fs.mkdtempSync(path.join(dir, 'broker-'));
  const calls = [];
  const client = {
    callSync(op, { principal, request }) {
      calls.push(request.op);
      try { return { value: encode(executeFs(root, principal, request.op, decode(request.args))) }; } catch (e) { return { error: { code: e.code || 'EIO', message: 'Principal filesystem operation failed' } }; }
    },
  };
  const api = createPrincipalFs({ dataDir: root, client, enabled: true });
  const ws = path.join(root, 'workspaces', 'alice');
  fs.mkdirSync(path.join(ws, 'invoices', 'sub'), { recursive: true });
  for (let i = 0; i < 60; i++) fs.writeFileSync(path.join(ws, 'invoices', `n${String(i).padStart(2, '0')}.pdf`), 'x'.repeat(i + 1));
  fs.writeFileSync(path.join(ws, 'invoices', 'b.txt'), 'b');
  fs.writeFileSync(path.join(ws, 'invoices', '.hidden.pdf'), 'h');
  fs.writeFileSync(path.join(ws, 'invoices', 'sub', 'd.pdf'), 'd');
  fs.symlinkSync(path.join(ws, 'invoices', 'b.txt'), path.join(ws, 'invoices', 'link.pdf'));
  fs.mkdirSync(path.join(root, 'secret'));
  fs.symlinkSync(path.join(root, 'secret'), path.join(ws, 'out'));
  const listed = ft.listFolder(api, ws, 'invoices', '*.pdf');
  assert.equal(listed.length, 60, 'plain files that count, no link, no hidden file, no folder');
  assert.deepEqual(listed[3], { name: 'n03.pdf', size: 4, mtimeMs: fs.lstatSync(path.join(ws, 'invoices', 'n03.pdf')).mtimeMs, ino: fs.lstatSync(path.join(ws, 'invoices', 'n03.pdf')).ino });
  assert.equal(calls.length, 1, `one broker call for the folder, not one per file: ${calls.join(', ')}`);
  for (const [folder, want] of [['out', null], ['nothing-yet', []]]) {
    calls.length = 0;
    assert.deepEqual(ft.listFolder(api, ws, folder, null), want, folder);
    assert.equal(calls.length, 1, `${folder}: ${calls.join(', ')}`);
  }
  calls.length = 0;
  assert.equal(ft.listFolder(api, path.join(root, 'workspaces', 'nobody'), 'invoices', null), null, 'no workspace: a failed read');
  assert.equal(calls.length, 1);
});

test('a file whose run failed before the work is open again, three times at most, each after its wait; a file not yet marked starts only when its wait is over', () => {
  const sig = 'in\u0000';
  let { kept } = ft.look(null, sig, []);
  ({ kept } = ft.look(kept, sig, [f('a.pdf')]));
  let r = ft.look(kept, sig, [f('a.pdf')]);
  kept = r.kept;
  assert.deepEqual(r.ready, ['a.pdf']);
  const waits = [5, 10, 15];
  const now = Date.UTC(2031, 0, 1);
  let run = 0;
  for (const [i, minutes] of waits.entries()) {
    ft.markDone(kept, 'a.pdf', `run-${++run}`);
    assert.equal(kept.files['a.pdf'].run, `run-${run}`);
    assert.equal(ft.reopen(kept, 'run-other', now, waits), null, 'another run is no file of its');
    assert.equal(ft.reopen(kept, `run-${run}`, now, waits), new Date(now + minutes * 60_000).toISOString());
    assert.equal(kept.files['a.pdf'].tries, i + 1);
    r = ft.look(kept, sig, [f('a.pdf')]); // the same size and time: seen again, with its wait and tries kept
    kept = r.kept;
    assert.deepEqual(r.ready, ['a.pdf']);
    assert.deepEqual(ft.due(kept, r.ready, now), [], 'its wait is not over');
    assert.deepEqual(ft.due(kept, r.ready, now + minutes * 60_000), ['a.pdf']);
  }
  ft.markDone(kept, 'a.pdf', 'run-4');
  assert.equal(ft.reopen(kept, 'run-4', now, waits), null, 'the fourth failure is final');
  assert.equal(kept.files['a.pdf'].done, true);
  assert.equal(ft.look(kept, sig, [f('a.pdf')]).ready.length, 0, 'done stays done');
});

test('a file whose queued run was dropped is open again at once', () => {
  const sig = 'in\u0000';
  let { kept } = ft.look(null, sig, []);
  kept = ft.look(kept, sig, [f('q.pdf')]).kept;
  ft.markDone(kept, 'q.pdf', 'run-1');
  assert.equal(ft.reopenByName(kept, 'q.pdf'), true);
  assert.equal(ft.reopenByName(kept, 'q.pdf'), false, 'not done any more: nothing to open');
  assert.equal(ft.reopenByName(kept, 'gone.pdf'), false);
  assert.deepEqual(ft.look(kept, sig, [f('q.pdf')]).ready, ['q.pdf']);
});
