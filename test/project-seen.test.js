// When the owner last looked at each project (#1886, ADR 285): kept in memory, written to disk at most once an hour, so a
// project's open board costs no write per poll.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const seenLib = require('../lib/project-seen');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-project-seen-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const HOUR = 3_600_000;
let n = 0;
function world() {
  const w = { at: new Date('2026-12-01T10:00:00Z'), file: path.join(dir, `seen-${++n}.json`) };
  w.make = () => seenLib.create({ file: w.file, now: () => w.at });
  w.later = (ms) => { w.at = new Date(w.at.getTime() + ms); };
  w.disk = () => (fs.existsSync(w.file) ? JSON.parse(fs.readFileSync(w.file, 'utf8')) : null);
  return w;
}

test('a project nobody looked at has no time; a look is told at once from memory', () => {
  const w = world();
  const seen = w.make();
  assert.equal(seen.at('p1'), undefined);
  seen.mark('p1');
  assert.equal(seen.at('p1'), '2026-12-01T10:00:00.000Z');
  w.later(5 * 60_000);
  seen.mark('p1');
  assert.equal(seen.at('p1'), '2026-12-01T10:05:00.000Z');
});

test('the file is written at most once an hour, and a new process reads what was written', () => {
  const w = world();
  const seen = w.make();
  seen.mark('p1');
  assert.deepEqual(w.disk(), { p1: '2026-12-01T10:00:00.000Z' }, 'the first look is written');
  w.later(10 * 60_000);
  seen.mark('p1');
  seen.mark('p2');
  assert.deepEqual(w.disk(), { p1: '2026-12-01T10:00:00.000Z' }, 'ten minutes later: memory only');
  w.later(HOUR);
  seen.mark('p1');
  assert.deepEqual(w.disk(), { p1: '2026-12-01T11:10:00.000Z', p2: '2026-12-01T10:10:00.000Z' }, 'an hour after the write: all of it');
  assert.equal(w.make().at('p2'), '2026-12-01T10:10:00.000Z', 'a restart knows it');
});

test('a project with no record is seeded as seen now once, and a record is never moved back by it', () => {
  const w = world();
  const seen = w.make();
  seen.mark('p1');
  w.later(2 * HOUR);
  seen.seed(['p1', 'p2']);
  assert.equal(seen.at('p1'), '2026-12-01T10:00:00.000Z', 'kept');
  assert.equal(seen.at('p2'), '2026-12-01T12:00:00.000Z', 'given a week of grace from now');
  assert.equal(w.disk().p2, '2026-12-01T12:00:00.000Z', 'written at once');
});

test('a deleted project is forgotten; a damaged file is no record', () => {
  const w = world();
  const seen = w.make();
  seen.mark('p1');
  seen.drop('p1');
  assert.equal(seen.at('p1'), undefined);
  fs.writeFileSync(w.file, '{ nope');
  assert.equal(w.make().at('p1'), undefined);
  fs.writeFileSync(w.file, JSON.stringify({ p1: 'yesterday', p2: '2026-12-01T10:00:00.000Z', p3: 5 }));
  const read = w.make();
  assert.deepEqual([read.at('p1'), read.at('p2'), read.at('p3')], [undefined, '2026-12-01T10:00:00.000Z', undefined]);
});
