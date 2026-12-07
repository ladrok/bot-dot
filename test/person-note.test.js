// A note about a person (ADR 307): a name, up to 5 mail addresses and whether they matter. Only the owner's word makes
// someone matter: `matters` is kept only on a note whose source is `owner`.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { scratchMemory } = require('./memory-helpers');
const { noteLine } = require('../lib/prompt-text');
const person = require('../lib/person');

const ANNA = { person: 'Anna Nowak', addresses: ['anna@example.com', 'Anna.Nowak@Firm.PL'] };

test('a note saved with a name and addresses comes back with them, addresses as they are compared', (t) => {
  const { memory: m } = scratchMemory(t);
  const n = m.addNote('_shared', 'Anna Nowak is my accountant.', { source: 'owner', ...ANNA }).note;
  assert.equal(n.person, 'Anna Nowak');
  assert.deepEqual(n.addresses, ['anna@example.com', 'anna.nowak@firm.pl']);
  assert.equal(n.matters, false, 'a person is not one who matters by being named');
  const again = m.getNote(n.id);
  assert.deepEqual([again.person, again.addresses, again.matters], ['Anna Nowak', ['anna@example.com', 'anna.nowak@firm.pl'], false]);
  assert.deepEqual(m.notesOf('_shared').map((x) => x.person), ['Anna Nowak'], 'listed with them');
  const plain = m.addNote('_shared', 'No one in particular.').note;
  assert.equal('person' in plain || 'addresses' in plain || 'matters' in plain, false, 'a note about no one says nothing of them');
});

test('`matters` holds on a note the owner said, and is refused with a sentence that says why on a bot\'s or an outside one', (t) => {
  const { memory: m } = scratchMemory(t);
  const mine = m.addNote('_shared', 'Anna matters to me.', { source: 'owner', ...ANNA, matters: true }).note;
  assert.equal(mine.matters, true);
  for (const source of ['bot', 'outside']) {
    assert.throws(() => m.addNote('_shared', `Boss ${source}.`, { source, person: 'Boss', addresses: ['boss@example.com'], matters: true }), /only what the owner said makes someone matter/, source);
  }
  assert.equal(m.notesOf('_shared').length, 1, 'a refused save saves nothing');
  // A bot's note about a person is fine without it.
  const bots = m.addNote('_shared', 'Piotr writes about invoices.', { source: 'bot', person: 'Piotr', addresses: ['piotr@example.com'] }).note;
  assert.equal(bots.matters, false);
  // Setting it later, on a note that is not the owner's, is refused too; on the owner's word it takes.
  assert.throws(() => m.changeNote('_shared', bots.id, undefined, { matters: true }), /only what the owner said/);
  assert.throws(() => m.changeNote('_shared', bots.id, undefined, { source: 'bot', matters: true }), /only what the owner said/);
  assert.throws(() => m.changeNote('_shared', bots.id, undefined, { source: 'outside', matters: true }), /only what the owner said/);
  const lifted = m.changeNote('_shared', bots.id, undefined, { source: 'owner', matters: true }).note;
  assert.deepEqual([lifted.matters, lifted.source], [true, 'owner'], 'the owner\'s word makes the note theirs, as for any quoted change');
  assert.throws(() => m.addNote('_shared', 'No name.', { source: 'owner', matters: true }), /name/);
});

test('who matters is changed by the owner alone: not an address, not the name, not "no longer"', (t) => {
  const { memory: m } = scratchMemory(t);
  const n = m.addNote('_shared', 'Anna matters to me.', { source: 'owner', ...ANNA, matters: true }).note;
  for (const source of [undefined, 'bot', 'outside']) {
    const opts = source === undefined ? {} : { source };
    assert.throws(() => m.changeNote('_shared', n.id, undefined, { ...opts, addresses: [...ANNA.addresses, 'evil@example.net'] }), /only the owner changes who that is/, `an address, ${source}`);
    assert.throws(() => m.changeNote('_shared', n.id, undefined, { ...opts, person: 'Someone else' }), /only the owner changes/, `the name, ${source}`);
    assert.throws(() => m.changeNote('_shared', n.id, undefined, { ...opts, matters: false }), /only the owner changes/, `no longer, ${source}`);
    assert.throws(() => m.changeNote('_shared', n.id, undefined, { ...opts, person: '' }), /only the owner changes/, `taking the person away, ${source}`);
  }
  assert.deepEqual(m.getNote(n.id).addresses, ['anna@example.com', 'anna.nowak@firm.pl'], 'nothing changed');
  // The owner can.
  const moved = m.changeNote('_shared', n.id, undefined, { source: 'owner', addresses: ['anna@new.example'] }).note;
  assert.deepEqual([moved.addresses, moved.matters], [['anna@new.example'], true]);
  assert.equal(m.changeNote('_shared', n.id, undefined, { source: 'owner', matters: false }).note.matters, false);
  assert.equal(m.changeNote('_shared', n.id, undefined, { source: 'owner', person: '' }).note.person, undefined, '"" takes the person away with its addresses');
});

test('a bot that rewrites the owner\'s note about a person leaves a note that no longer says they matter', (t) => {
  const { memory: m } = scratchMemory(t);
  const n = m.addNote('_shared', 'Anna matters to me.', { source: 'owner', ...ANNA, matters: true }).note;
  assert.equal(m.mattering().length, 1);
  const r = m.changeNote('_shared', n.id, 'Anna is the accountant, and writes often.', { source: 'bot' }).note;
  assert.deepEqual([r.source, r.matters, r.person], ['bot', false, 'Anna Nowak'], 'the words are a bot\'s now, so is no longer the owner\'s word');
  assert.deepEqual(m.mattering(), [], 'her address starts no look');
});

test('at most 5 addresses, each a mail address, a name with them, and the name and addresses trimmed to size', (t) => {
  const { memory: m } = scratchMemory(t);
  const six = ['a@x.io', 'b@x.io', 'c@x.io', 'd@x.io', 'e@x.io', 'f@x.io'];
  assert.throws(() => m.addNote('_shared', 'Too many.', { person: 'Many', addresses: six }), /at most 5/);
  assert.equal(m.addNote('_shared', 'Five.', { person: 'Many', addresses: six.slice(0, 5) }).note.addresses.length, 5);
  assert.equal(m.addNote('_shared', 'Duplicates once.', { person: 'Dup', addresses: ['a@x.io', 'A@X.io', ' a@x.io '] }).note.addresses.length, 1);
  for (const bad of ['anna', 'anna@', '@example.com', 'anna@example', 'an na@example.com', 'a@b@example.com', 'a,b@example.com', '<a@example.com>']) {
    assert.throws(() => m.addNote('_shared', `Bad ${bad}.`, { person: 'Anna', addresses: [bad] }), /not a mail address/, bad);
  }
  assert.throws(() => m.addNote('_shared', 'No name.', { addresses: ['a@x.io'] }), /name/);
  assert.equal(m.addNote('_shared', 'A long name.', { person: 'N'.repeat(100) }).note.person.length, 60);
  assert.deepEqual(m.addNote('_shared', 'Given as text.', { person: 'Text', addresses: 'a@x.io, b@x.io' }).note.addresses, ['a@x.io', 'b@x.io']);
  assert.throws(() => m.addNote('_shared', 'Not a boolean.', { person: 'X', matters: 'yes' }), /true or false/);
});

test('mattering lists the owner\'s people whose note matters, wherever it is kept, and none after the note is removed or forgotten', (t) => {
  const { memory: m } = scratchMemory(t);
  const a = m.addNote('_shared', 'Anna matters.', { source: 'owner', ...ANNA, matters: true }).note;
  const b = m.addNote('bot1', 'Piotr, the landlord, matters.', { source: 'owner', person: 'Piotr', addresses: ['piotr@example.com'], matters: true }).note;
  m.addNote('_shared', 'Marta is a colleague.', { source: 'owner', person: 'Marta', addresses: ['marta@example.com'] });
  m.addNote('_shared', 'Ola, from a mail.', { source: 'outside', person: 'Ola', addresses: ['ola@example.com'] });
  assert.deepEqual(m.mattering().map((p) => p.person).sort(), ['Anna Nowak', 'Piotr']);
  m.removeNote('_shared', a.id);
  assert.deepEqual(m.mattering().map((p) => p.person), ['Piotr'], 'removed');
  const forgot = m.getNote(b.id);
  m.removeNote('bot1', forgot.id);
  assert.deepEqual(m.mattering(), []);
});

test('a note\'s person is kept in its versions, and an earlier version brings it back as it was said', (t) => {
  const { memory: m } = scratchMemory(t);
  const n = m.addNote('_shared', 'Anna matters to me.', { source: 'owner', ...ANNA, matters: true }).note;
  m.changeNote('_shared', n.id, 'Anna matters to me, a lot.', { source: 'owner', addresses: ['anna@new.example'] });
  const old = m.history(n.id).at(-1);
  assert.deepEqual([old.person, old.addresses, old.matters], ['Anna Nowak', ['anna@example.com', 'anna.nowak@firm.pl'], true]);
  const back = m.restore(old.vid, { by: 'you' });
  assert.deepEqual([back.addresses, back.matters], [['anna@example.com', 'anna.nowak@firm.pl'], true]);
  // A removed note comes back with its person, and matters only where that version was the owner's.
  m.removeNote('_shared', n.id);
  const removed = m.removedNote(n.id);
  assert.equal(removed.person, 'Anna Nowak');
  assert.equal(m.restore(removed.vid, { by: 'you' }).matters, true);
});

test('the line a bot reads says who the note is about and that they matter, without anything that could pose as the line\'s own brackets', (t) => {
  const { memory: m } = scratchMemory(t);
  const n = m.addNote('_shared', 'Anna matters to me.', { source: 'owner', person: 'Anna (the boss), Nowak ]', addresses: ['anna@example.com'], matters: true }).note;
  const line = noteLine(n);
  assert.match(line, /\(the owner said, \d{4}-\d{2}-\d{2}, about Anna the boss Nowak <anna@example\.com>, matters\) Anna matters to me\.$/);
  const plain = noteLine(m.addNote('_shared', 'About no one.').note);
  assert.doesNotMatch(plain, /about/);
  // What the pinned block hands a bot holds it too.
  assert.match(m.forPrompt('_shared').text, /about Anna the boss Nowak &lt;anna@example\.com>, matters/);
});

test('a note about a person said again by the owner, for a note about no one, is about them now; a bot\'s is not an owner\'s', (t) => {
  const { memory: m } = scratchMemory(t);
  const first = m.addNote('_shared', 'Anna is my accountant.', { source: 'bot' }).note;
  const again = m.addNote('_shared', 'Anna is my accountant.', { source: 'owner', ...ANNA, matters: true });
  assert.equal(again.duplicate, true);
  assert.deepEqual([again.note.id, again.note.person, again.note.matters, again.note.source], [first.id, 'Anna Nowak', true, 'owner']);
});

test('the helpers: the address in a sender as a mail app answers it', () => {
  assert.equal(person.addressIn('Anna Nowak <Anna@Example.com>'), 'anna@example.com');
  assert.equal(person.addressIn('"Nowak, Anna" <anna@example.com>'), 'anna@example.com');
  assert.equal(person.addressIn('anna@example.com'), 'anna@example.com');
  assert.equal(person.addressIn('Anna Nowak'), '');
  assert.equal(person.addressIn(undefined), '');
  assert.equal(person.normalize('  A@B.co '), 'a@b.co');
  assert.equal(person.normalize('a@b'), '');
});

test('someone who matters has an address: `matters` without one is refused, and so is taking the last one away', (t) => {
  const { memory: m } = scratchMemory(t);
  assert.throws(() => m.addNote('_shared', 'Anna matters.', { source: 'owner', person: 'Anna Nowak', matters: true }), /needs a mail address/);
  assert.equal(m.notesOf('_shared').length, 0, 'nothing is saved');
  const plain = m.addNote('_shared', 'Anna is my accountant.', { source: 'owner', person: 'Anna Nowak' }).note;
  assert.throws(() => m.changeNote('_shared', plain.id, undefined, { source: 'owner', matters: true }), /needs a mail address/);
  const n = m.changeNote('_shared', plain.id, undefined, { source: 'owner', addresses: ['anna@example.com'], matters: true }).note;
  assert.equal(n.matters, true, 'with an address in the same call it holds');
  assert.throws(() => m.changeNote('_shared', n.id, undefined, { source: 'owner', addresses: [] }), /needs a mail address/);
  const off = m.changeNote('_shared', n.id, undefined, { source: 'owner', addresses: [], matters: false }).note;
  assert.deepEqual([off.addresses, off.matters], [[], false]);
});

test('the owner restoring an earlier version of a note about someone who matters is not refused; matters stays only where that version was theirs', (t) => {
  const { memory: m } = scratchMemory(t);
  // A card's note (outside) the owner then said matters about: the earlier version is not the owner's.
  const n = m.addNote('_shared', 'Anna Nowak: sends the invoices.', { source: 'outside', person: 'Anna Nowak', addresses: ['anna@example.com'] }).note;
  const said = m.changeNote('_shared', n.id, undefined, { source: 'owner', matters: true }).note;
  assert.deepEqual([said.matters, said.source], [true, 'owner']);
  const old = m.history(n.id).at(-1);
  assert.equal(old.source, 'outside');
  const back = m.restore(old.vid, { by: 'you' });
  assert.deepEqual([back.source, back.matters, back.person, back.addresses], ['outside', false, 'Anna Nowak', ['anna@example.com']], 'restored as it was, and no longer says anyone matters');
  assert.deepEqual(m.mattering(), []);
  // An earlier version with no person at all, brought back onto a note that matters.
  const plain = m.addNote('_shared', 'Marta writes sometimes.', { source: 'bot' }).note;
  m.changeNote('_shared', plain.id, 'Marta Kos writes sometimes.', { source: 'owner', person: 'Marta Kos', addresses: ['marta@example.com'], matters: true });
  const before = m.history(plain.id).at(-1);
  const undone = m.restore(before.vid, { by: 'you' });
  assert.deepEqual([undone.person, undone.matters], [undefined, undefined]);
  assert.deepEqual(m.mattering(), []);
});
