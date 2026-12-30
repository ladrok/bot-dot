// install.sh on a stand-in machine (test/installer-helpers.js): a switch whose new server doesn't answer, stopped at each
// even step from its snapshot to the end of its rollback, and then started again (#2629).
// Part 4 of 4 of the cut rollback tests: the parts run side by side (docs/decisions/2026-11-25-installer-tests-in-parts.md).
const { test } = require('node:test');
if (require('./linux').linuxOnlyFile('install.sh uses GNU sed and stat')) return;
const { failedSwitch } = require('./installer-rollback-helpers');

test('a failed switch stopped at any even step is taken back by the next start, with every file', (t) => failedSwitch(t, 2));
