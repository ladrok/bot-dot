// Feedback to the developers stays off until the admin opts in. A managed account makes its
// own choice. The front door's side is in test/front-door-feedback-relay.test.js.
// Part 1 of 2 of the Feedback tests: the parts run side by side, so that no one file sets the time of a shard (docs/decisions/2026-11-25-installer-tests-in-parts.md).
const { test } = require('node:test');
if (require('./linux').linuxOnlyFile('install.sh uses GNU sed and stat')) return;
const assert = require('node:assert/strict');
const { installer } = require('./installer-helpers');

const VAR = 'FRONT_DOOR_FEEDBACK_TO_DEVELOPERS';

test('a first install never asks about Feedback and never takes extra input as consent', (t) => {
  const done = installer(t, { dotenv: '', input: '1\nbots.example.org\nann\ny\n' });
  assert.equal(done.status, 0, `${done.said}\n${done.stderr}`);
  assert.doesNotMatch(done.said, /Feedback/);
  assert.equal(done.env[VAR], '0');
});

test('a first install without a terminal leaves Feedback to the developers off', (t) => {
  const given = installer(t, { dotenv: '', given: { BOT_DOT_REACH: 'public', BOT_DOT_DOMAIN: 'bots.example.org', BOT_DOT_ADMIN: 'ann' } });
  assert.equal(given.status, 0, `${given.said}\n${given.stderr}`);
  assert.equal(given.env[VAR], '0', 'an install with every answer given and no terminal');
});

test('botdot on this computer only is not asked, and its answer is no', (t) => {
  const done = installer(t, { dotenv: '', input: 'y\ny\ny\ny\n', given: { BOT_DOT_REACH: 'local' } });
  assert.equal(done.status, 0, `${done.said}\n${done.stderr}`);
  assert.doesNotMatch(done.said, /Feedback/);
  assert.equal(done.env[VAR], '0');
});
