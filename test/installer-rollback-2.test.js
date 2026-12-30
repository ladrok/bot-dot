// install.sh on a stand-in machine (test/installer-helpers.js): a rollback asked for (ROLLBACK-<name>), stopped at each
// step and then started again (#2629).
// Part 2 of 4 of the cut rollback tests: the parts run side by side (docs/decisions/2026-11-25-installer-tests-in-parts.md).
const { test } = require('node:test');
if (require('./linux').linuxOnlyFile('install.sh uses GNU sed and stat')) return;
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { NAMED, OLD, NEW, QUICK, stoppedWaiting, upFor, write, holds, machine, atEveryStep } = require('./installer-rollback-helpers');

const FROM = 'case "$*" in *snapshot/ran*) true ;; *) false ;; esac';

// bob after a switch that was cut off and came up by itself: its snapshot is there, and its data went on.
function switched(t) {
  const m = machine(t);
  fs.mkdirSync(m.at('snapshot'), { mode: 0o700 });
  write(m.at('snapshot', 'data'), 'before');
  for (const f of ['compose.yaml', '.env']) fs.copyFileSync(m.at(f), m.at('snapshot', f));
  fs.writeFileSync(m.at('.env'), fs.readFileSync(m.at('.env'), 'utf8').replace(OLD, NEW));
  write(m.at('data'), 'after');
  m.ask('ROLLBACK-bob');
  return m;
}

test('a rollback asked for and stopped at any step is finished by the next start, or never began', (t) => {
  const m = switched(t);
  atEveryStep(m, { from: FROM, least: 10 },
    (options) => m.requested([], options),
    (n) => {
      const began = fs.existsSync(m.at('snapshot', 'rollback')) || !fs.existsSync(m.at('snapshot'));
      assert.ok(holds(m.at('data'), 'before') || holds(m.at('snapshot', 'data'), 'before'), `step ${n}: the snapshot's data is on the disk`);
      m.ask('bob');
      const done = m.requested([]);
      assert.equal(done.status, 0, done.stderr);
      const is = began ? 'before' : 'after';
      assert.ok(holds(m.at('data'), is), `step ${n}: its data is the one ${is}\n${done.said}\n${done.stderr}`);
      if (!began) return;
      assert.equal(m.version(), OLD, `step ${n}: and its version`);
      assert.equal(m.status().state, 'rolledback', `step ${n}`);
      assert.deepEqual(m.left(), [], `step ${n}: nothing of it is left`);
    });
});

test("a rollback whose old server doesn't answer, stopped at any step: the next start gives it what it ran just before back", (t) => {
  const m = switched(t);
  atEveryStep(m, { from: FROM, least: 12 },
    (options) => m.requested([OLD], { ...options, ...QUICK }),
    (n) => {
      const kept = (said) => ['data', 'data.after', 'snapshot/data'].some((d) => holds(m.at(d), said, { changed: true }));
      assert.ok(kept('before') && kept('after'), `step ${n}: both are on the disk`);
      const began = fs.existsSync(m.at('snapshot', 'rollback'));
      m.ask('bob');
      const done = m.requested([OLD], QUICK);
      assert.equal(done.status, 0, done.stderr);
      assert.ok(holds(m.at('data'), 'after'), `step ${n}: it has what it ran just before\n${done.said}\n${done.stderr}`);
      if (!began) return;
      assert.equal(m.version(), NEW, `step ${n}: and its version`);
      assert.equal(m.status().state, 'kept', `step ${n}`);
    });
});

test('an update after such a stop deletes none of the newer data either', (t) => {
  const m = switched(t);
  // Stopped while the old server is waited for: the data is moved, and the mark there.
  stoppedWaiting(m, [OLD], m.at('data.after'));
  assert.ok(holds(m.at('data.after'), 'after') && fs.existsSync(m.at('snapshot', 'rollback')));
  m.ask('UPDATE', NAMED);
  assert.equal(m.requested([OLD], QUICK).status, 0);
  assert.ok(holds(m.at('data'), 'after'), m.log());
  assert.equal(m.version(), NEW);
});

test('a rollback cut off whose old server then came up by itself keeps the chats made since', (t) => {
  const m = switched(t);
  stoppedWaiting(m, [OLD], m.at('data.after'));
  upFor(m, 'days');
  m.keep();
  m.ask('bob');
  assert.equal(m.requested([OLD], QUICK).status, 0);
  assert.ok(holds(m.at('data'), 'days', { changed: true }), 'a start that fails deletes nothing');
  m.back();
  m.ask('UPDATE', NAMED);
  assert.equal(m.requested([OLD], QUICK).status, 0);
  assert.ok(holds(m.at('data'), 'days', { changed: true }), m.log());
  assert.equal(m.version(), NEW);
  assert.deepEqual(m.left(), []);
});
