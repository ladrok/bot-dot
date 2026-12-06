// #1917: the documents the owner and agents read say the real limit of the Chief's unasked messages (ADR 175: 8 a day
// to start with, 10 at most), read from the constants of lib/look.js. History (ADRs, docs/product/milestone3*.md,
// docs/archive/) stays as written and is not checked.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { DEFAULT_A_DAY, MAX_A_DAY } = require('../lib/look');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const line = (file, re) => read(file).split('\n').find((l) => re.test(l));

const places = [
  ['docs/user-guide.md', /\*\*write to you first\*\*/],
  ['docs/api.md', /^A few times a day the botdot server gives the Chief a moment to look around/],
  ['CONTEXT.md', /^A message the Chief of Staff wrote to the user after a look/],
  ['AGENTS.md', /^\[Milestone 3\]/, 'scoped'], // describes the milestone as it was scoped, and adds the limit since ADR 175
];

for (const [file, re, scoped] of places) {
  test(`${file} says ${DEFAULT_A_DAY} unasked messages a day to start with and ${MAX_A_DAY} at most`, () => {
    const l = line(file, re);
    assert.ok(l, `the paragraph is in ${file}`);
    assert.ok(l.includes(`${DEFAULT_A_DAY} a day`) && l.includes(String(MAX_A_DAY)), `names ${DEFAULT_A_DAY} and ${MAX_A_DAY}: ${l}`);
    if (!scoped) assert.doesNotMatch(l, /at most three (such messages )?a day|at most three times a day/i, 'no old number');
  });
}

for (const file of ['docs/user-guide.md', 'docs/api.md', 'CONTEXT.md']) {
  test(`${file} gives no old limit of three a day anywhere`, () => {
    const stale = read(file).split('\n').filter((l) => /three a day|at most three (such messages )?a day|at most three times a day/i.test(l));
    assert.deepEqual(stale, [], 'every line names the real limit or none');
  });
}
