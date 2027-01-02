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
  for (const text of [guide, faq]) assert.match(text, /doesn't remove off-site backups or Boat PCs/);
  assert.match(under(read('install-linux.md'), '## Uninstall'), /Off-site backups and Boat PCs stay\. \[[^\]]*\]\(#what-stays-elsewhere\)/);
  assert.match(faq, /\(install-linux\.md#what-stays-elsewhere\)/);
  const after = guide.slice(guide.indexOf('**After uninstalling**'));
  assert.match(after, /\*\*Off-site backups\*\* stay until you delete them at your storage provider/);
  assert.match(after, /\*\*Boat PCs\*\* hold the bots' files\. Delete them in your \[boat\.dev dashboard\]/);
  // What the uninstall erases is read before it. A restore needs all three: the password, the repository's address and the server's id (install.sh).
  const before = guide.slice(guide.indexOf('**Before uninstalling**'), guide.indexOf('**After uninstalling**'));
  for (const words of ['`sudo cat /var/lib/botdot/offsite/password`', "`sudo grep -E 'BOT_DOT_(INSTANCE|OFFSITE_REPO)' /var/lib/botdot/front-door/.env`"]) assert.ok(before.includes(words), words);
  assert.match(before, /To keep the off-site backups, save their password[^\n]*the repository's address and this server's ID[^\n]*Uninstalling erases all three, and you need them to \[restore\]/);
  assert.match(before, /Everyone who uses the iPhone app with this server should sign out of it first/);
  // The names lib/boat.js gives them, so that they can be told apart there.
  const { machineName } = require('../lib/boat');
  assert.ok(machineName('@account', { account: 'ann', instance: '1a2b3c4d' }).startsWith('botdot-'));
  assert.match(after, /Their names start with `botdot-`/);
});

test('the install guide and the deletion page say what a Boat PC left behind costs, and they and the policy how long boat.dev keeps it', () => {
  const guide = under(read('install-linux.md'), '### What stays elsewhere'), deletion = read('google-play/delete-account.md');
  // docs.boat.dev/billing and /data-retention: only a running machine is charged for, and a stopped one's disk is kept at least 14 days.
  for (const text of [guide, deletion]) for (const words of [/A running Boat PC costs money until it stops, within about 2 hours/, /plan goes on until you cancel it/, /may delete a stopped Boat PC after 14 days at the earliest, so don't wait for it/]) assert.match(text, words);
  assert.match(read('google-play/privacy.md'), /boat\.dev may delete a stopped one itself, after 14 days at the earliest/);
});
