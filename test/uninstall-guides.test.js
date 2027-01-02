// The uninstall guides say what `install.sh --uninstall` leaves outside the machine: it calls neither the off-site
// backup's storage nor boat.dev.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '../docs', f), 'utf8');
/** A heading's text, up to the next heading of any level. */
const under = (md, heading) => md.split(`\n${heading}\n`)[1]?.split(/\n#{2,} /)[0] ?? '';

test('both uninstall guides say that off-site backups and Boat PCs stay, and the install guide how to remove them', () => {
  const guide = under(read('install-linux.md'), '### What stays elsewhere');
  const faq = under(read('FAQ.md'), '### How do I uninstall?');
  for (const text of [guide, faq]) for (const words of [/off-site backups/i, /Boat PCs/]) assert.match(text, words);
  assert.match(faq, /\(install-linux\.md#what-stays-elsewhere\)/);
  assert.match(guide, /delete [^\n]*storage provider/i);
  assert.match(guide, /delete [^\n]*boat\.dev/i);
  // What the uninstall erases is read before it: the repository's password and the server's id.
  const before = guide.slice(guide.indexOf('**Before uninstalling**'), guide.indexOf('**After uninstalling**'));
  for (const words of [/repository password/, /BOT_DOT_INSTANCE/]) assert.match(before, words);
  // The names lib/boat.js gives them, so that they can be told apart there.
  const { machineName } = require('../lib/boat');
  assert.ok(machineName('@account', { account: 'ann', instance: '1a2b3c4d' }).startsWith('botdot-'));
  assert.match(guide, /`botdot-/);
});
