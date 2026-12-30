// install.sh on a stand-in machine (test/installer-helpers.js): what an account's snapshot is good for after a switch was
// cut off while its new server was waited for (#2629).
// Part 3 of 4 of the cut rollback tests: the parts run side by side (docs/decisions/2026-11-25-installer-tests-in-parts.md).
const { test } = require('node:test');
if (require('./linux').linuxOnlyFile('install.sh uses GNU sed and stat')) return;
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { NAMED, OLD, NEW, QUICK, stoppedWaiting, upFor, write, holds, machine } = require('./installer-rollback-helpers');

// bob's switch, stopped while its new server was waited for: the snapshot is whole, and the data half changed.
function waited(t) {
  const m = machine(t);
  m.ask('UPDATE', NAMED);
  stoppedWaiting(m, [NEW], m.at('data', 'changed-by-up'));
  assert.ok(holds(m.at('snapshot', 'data'), 'before') && fs.existsSync(m.at('compose.yaml.before')), 'as a stop there leaves it');
  assert.equal(m.version(), NEW);
  return m;
}
test('the next start, on the version the front door still pins, runs it on the data it had, not on the half changed one', (t) => {
  const m = waited(t);
  m.ask('bob');
  const done = m.requested([NEW]);
  assert.equal(done.status, 0, done.stderr);
  assert.ok(holds(m.at('data'), 'before'), done.said);
  assert.equal(m.version(), OLD);
  assert.deepEqual(m.left(), []);
});

test("the next update doesn't replace the whole snapshot while the server doesn't answer", (t) => {
  const m = waited(t);
  m.ask('UPDATE', NAMED);
  const done = m.requested([NEW]);
  assert.equal(done.status, 0, done.stderr);
  assert.ok(holds(m.at('data'), 'before'), m.log());
  assert.equal(m.version(), OLD);
  assert.deepEqual(m.left(), []);
});

test('an account whose switch was cut off but came up by itself keeps its newer chats', (t) => {
  // Up at the next update: the files the cut left start no rollback.
  const m = waited(t);
  m.keep();
  fs.rmSync(m.at('data'), { recursive: true });
  write(m.at('data'), 'newer');
  m.listen();
  m.ask('UPDATE', NAMED);
  assert.equal(m.requested([]).status, 0);
  assert.ok(holds(m.at('data'), 'newer'), m.log());
  assert.deepEqual(m.left(), []);

  // Up for a while, then down: at a start nothing is taken back.
  m.back();
  upFor(m, 'newer');
  assert.ok(!fs.existsSync(m.at('snapshot', 'half-switched')), 'the load run saw it answer');
  m.ask('bob');
  assert.equal(m.requested([]).status, 0);
  assert.ok(holds(m.at('data'), 'newer'));
});

test("a snapshot with no mark is neither put back nor replaced while the account's server doesn't answer", (t) => {
  const m = waited(t);
  fs.rmSync(m.at('snapshot', 'half-switched'));
  fs.writeFileSync(m.at('.env'), fs.readFileSync(m.at('.env'), 'utf8').replace(NEW, OLD));
  m.keep();
  for (const [request, broken] of [['bob', []], ['UPDATE', []], ['UPDATE', [NEW]]]) {
    m.back();
    m.ask(request, request === 'UPDATE' ? NAMED : '');
    assert.equal(m.requested(broken, QUICK).status, 0);
    assert.ok(holds(m.at('data'), 'before', { changed: true }) && fs.existsSync(m.at('data', 'changed-by-up')), `${request}: the data stays`);
    assert.ok(holds(m.at('snapshot', 'data'), 'before'), `${request}: and so does the snapshot`);
  }
  // Two updates in a row whose new version doesn't start, on an old one that doesn't either.
  m.back();
  for (let i = 0; i < 2; i++) {
    m.ask('UPDATE', NAMED);
    assert.equal(m.requested([OLD, NEW], QUICK).status, 0);
    assert.ok(['snapshot', 'snapshot.before'].some((s) => holds(m.at(s, 'data'), 'before')), `update ${i + 1}: the snapshot is still there`);
  }
  // Only it is there, as a stop just before the new snapshot leaves it: a rollback request finds it.
  fs.rmSync(m.at('snapshot'), { recursive: true });
  m.ask('ROLLBACK-bob');
  assert.equal(m.requested([]).status, 0);
  assert.equal(m.status().state, 'rolledback');
  assert.ok(holds(m.at('data'), 'before'));
});

test("a switch cut off is never said to be done, and a failed rollback of it keeps the whole snapshot", (t) => {
  const m = waited(t);
  m.keep();
  m.ask('SWITCH-bob');
  assert.equal(m.requested([OLD, NEW], QUICK).status, 0);
  assert.notEqual(m.status().state, 'updated');

  m.back();
  m.ask('ROLLBACK-bob');
  assert.equal(m.requested([OLD, NEW], QUICK).status, 0);
  assert.equal(m.status().state, 'failed');
  m.ask('bob');
  assert.equal(m.requested([]).status, 0);
  assert.ok(holds(m.at('data'), 'before', { changed: true }));
  assert.equal(m.version(), OLD, 'the next start takes it back');
});

test('an account whose data is only in its snapshot gets it back, not an empty folder', (t) => {
  const m = waited(t);
  fs.rmSync(m.at('data'), { recursive: true });
  fs.rmSync(m.at('snapshot', 'half-switched'));
  m.ask('bob');
  const done = m.requested([NEW]);
  assert.equal(done.status, 0, done.stderr);
  assert.ok(holds(m.at('data'), 'before'), done.said);
  assert.deepEqual(m.left(), []);
});

test("a failed switch whose old server doesn't answer either keeps its mark and both datas, and an update may still bring a new version", (t) => {
  const m = waited(t);
  m.ask('bob');
  assert.equal(m.requested([OLD, NEW], QUICK).status, 0);
  assert.ok(holds(m.at('data'), 'before', { changed: true }) && fs.existsSync(m.at('data.after')) && fs.existsSync(m.at('snapshot', 'rollback')), 'nothing is deleted');

  m.ask('UPDATE', NAMED);
  const done = m.requested([OLD], QUICK);
  assert.equal(done.status, 0, done.stderr);
  assert.ok(holds(m.at('data'), 'before', { changed: true }), m.log());
  assert.equal(m.version(), NEW, 'it runs the new version');
  assert.deepEqual(m.left(), []);
});
