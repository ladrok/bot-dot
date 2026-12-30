// install.sh on a stand-in machine (test/installer-helpers.js): a switch whose new server doesn't answer, stopped at each
// step from its snapshot to the end of its rollback, and then started again (#2629).
// Part 1 of 3 of the cut rollback tests: the parts run side by side (docs/decisions/2026-11-25-installer-tests-in-parts.md).
const { test } = require('node:test');
if (require('./linux').linuxOnlyFile('install.sh uses GNU sed and stat')) return;
const assert = require('node:assert/strict');
const { NAMED, OLD, NEW, holds, machine, atEveryStep } = require('./installer-rollback-helpers');

test('a failed switch stopped at any step is taken back by the next start, with every file', (t) => {
  const m = machine(t);
  m.ask('UPDATE', NAMED);
  atEveryStep(m, { from: 'case "$*" in *snapshot.new*) true ;; *) false ;; esac', least: 16 },
    (options) => m.requested([NEW], options),
    (n) => {
      assert.ok(holds(m.at('data'), 'before') || holds(m.at('snapshot', 'data'), 'before'), `step ${n}: the whole data is on the disk`);
      m.ask('bob');
      const done = m.requested([NEW]);
      assert.equal(done.status, 0, done.stderr);
      const said = `step ${n}:\n${done.said}\n${done.stderr}`;
      assert.ok(holds(m.at('data'), 'before'), `every file is back, ${said}`);
      assert.equal(m.version(), OLD, `its version is back, ${said}`);
      assert.deepEqual(m.left(), [], `nothing of it is left, ${said}`);
    });
});
