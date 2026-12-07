// A new mail whose sender's address is on a note about a person the owner said matters starts a look (ADR 307): once per mail,
// by the rule of a card or a failed job, with or without Jev, not urgent, at most 3 a day, and a look it starts is told of every such mail.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const appSignals = require('../lib/app-signals');
const attention = require('../lib/attention');

const NOW = new Date('2026-12-07T10:00:00');
const at = (min) => new Date(NOW.getTime() + min * 60000);
const dir = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-person-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const mail = (id, sender, subject = 'Hello') => ({ messageId: id, sender, subject });
const reader = (messages, people, apps = ['gmail']) => appSignals.create({ connected: () => apps, execute: async () => ({ messages }), people: () => people, log: () => {} });
const signalsOf = async (messages, people, now = NOW) => { const s = reader(messages, people); await s.read(now); return s.signals(now); };

test('a mail from an address on a note that matters is an item of kind `person`; any other mail is as it was', async () => {
  const found = await signalsOf([
    mail('m1', 'Anna Nowak <Anna@Example.com>', 'The invoice'),
    mail('m2', 'Newsletter <news@shop.example>', 'Sale'),
    mail('m3', 'anna@example.com.evil.io', 'Look-alike'),
    mail('m4', 'Anna Nowak', 'No address at all'),
  ], ['anna@example.com']);
  assert.deepEqual(found.map((f) => [f.key, f.kind, f.weight]), [['mail:m1', 'person', 2], ['mail:m2', 'mail', 2], ['mail:m3', 'mail', 2], ['mail:m4', 'mail', 2]]);
  assert.equal(found[0].text, 'New mail from Anna Nowak, who matters to the owner: "The invoice"', 'no word of the note, and no address, is in the item');
  assert.equal(found[1].text, 'New mail from Newsletter: "Sale"', 'a plain mail reads as before');
});

test('the sender\'s address is kept for Outlook too, and nobody matters when nobody is named', async () => {
  const s = appSignals.create({
    connected: () => ['outlook'], log: () => {}, people: () => ['boss@example.com'],
    execute: async () => ({ value: [{ id: 'AAA=', isRead: false, receivedDateTime: NOW.toISOString(), subject: 'Budget', from: { emailAddress: { name: 'The Boss', address: 'Boss@Example.com' } } }] }),
  });
  await s.read(NOW);
  assert.deepEqual(s.signals(NOW).map((f) => [f.kind, f.text]), [['person', 'New mail from The Boss, who matters to the owner: "Budget"']]);
  assert.deepEqual((await signalsOf([mail('m1', 'Anna <anna@example.com>')], [])).map((f) => f.kind), ['mail']);
  assert.deepEqual((await signalsOf([mail('m1', 'Anna <anna@example.com>')], undefined)).map((f) => f.kind), ['mail']);
  const broken = appSignals.create({ connected: () => ['gmail'], execute: async () => ({ messages: [mail('m1', 'Anna <anna@example.com>')] }), people: () => { throw new Error('boom'); }, log: () => {} });
  await broken.read(NOW);
  assert.deepEqual(broken.signals(NOW).map((f) => f.kind), ['mail'], 'a memory that cannot answer makes every mail a plain one');
});

const items = (n, base = 'person') => Array.from({ length: n }, (_, i) => ({ key: `mail:m${i + 1}`, kind: base, weight: 2, text: `New mail from Anna, who matters to the owner: "n${i + 1}"` }));
const gate = (extra = {}) => ({ config: () => ({ router: 'haiku' }), ...extra });

test('a new mail from someone who matters starts one look, with no Jev; a second mail the same minute starts none of its own', async (t) => {
  const a = attention.create({ dataDir: dir(t), ...gate() });
  a.refresh(items(2), NOW);
  const first = await a.wake({ now: NOW, nextInMin: null });
  assert.equal(first.kind, 'person');
  assert.equal(first.weight, 2, 'not urgent: weight 2, so its look is not announced as urgent');
  a.woke(first.key, NOW);
  assert.equal(await a.wake({ now: at(1), nextInMin: null }), null, 'the second mail rides the first look');
  assert.deepEqual(a.open().map((i) => !!i.wokeAt), [true, true]);
});

test('it starts a look by Jev\'s own rule, without asking Jev, whoever the router is', async (t) => {
  let asked = 0;
  const jev = { config: () => ({ router: 'jev', key: 'k' }), fetch: async () => { asked++; return { ok: true, json: async () => ({ answers: { now: { noul: 0.1 } } }) }; } };
  const a = attention.create({ dataDir: dir(t), ...jev });
  a.refresh(items(1), NOW);
  assert.equal((await a.wake({ now: NOW, nextInMin: null })).kind, 'person');
  assert.equal(asked, 0, 'no word of the mail goes to an outside service');
  const none = attention.create({ dataDir: dir(t), config: () => ({}) });
  none.refresh(items(1), NOW);
  assert.equal((await none.wake({ now: NOW, nextInMin: null })).kind, 'person', 'without Jev too');
});

test('it waits for the next look when that is within 45 minutes, as a card does, and is told to it', async (t) => {
  const a = attention.create({ dataDir: dir(t), ...gate() });
  a.refresh(items(1), NOW);
  assert.equal(await a.wake({ now: NOW, nextInMin: 45 }), null);
  assert.equal((await a.wake({ now: NOW, nextInMin: 46 })).kind, 'person');
  const told = attention.forLook(a.open(), { kind: 'look' });
  assert.equal(told.length, 1, 'a plain look is told of it');
});

test('a fourth such look in a day starts none; the mail waits for the next look, and the next day starts again', async (t) => {
  const a = attention.create({ dataDir: dir(t), ...gate() });
  // Three mails, each arriving on its own, each starts its look (the one before it was read).
  for (let i = 1; i <= 3; i++) {
    a.refresh(items(i).slice(i - 1), at(i * 100));
    const item = await a.wake({ now: at(i * 100), nextInMin: null });
    assert.equal(item?.key, `mail:m${i}`, `look ${i}`);
    a.woke(item.key, at(i * 100));
  }
  a.refresh(items(4).slice(3), at(400));
  assert.equal(await a.wake({ now: at(400), nextInMin: null }), null, 'the fourth mail of the day starts no look');
  assert.equal(a.open().find((i) => i.key === 'mail:m4').kind, 'person', 'it stays open, for the next look to be told');
  assert.deepEqual(attention.forLook(a.open(), { kind: 'look' }).map((i) => i.key), ['mail:m4'], 'a look by the clock is told of it');
  const tomorrow = new Date(NOW.getTime() + 24 * 3600e3);
  a.refresh(items(4).slice(3), tomorrow);
  assert.equal((await a.wake({ now: tomorrow, nextInMin: null })).key, 'mail:m4', 'the next day it starts one');
});

test('a mail from anyone else behaves as today, and so does the same mail once the note is forgotten', async (t) => {
  const a = attention.create({ dataDir: dir(t), ...gate() });
  a.refresh([{ key: 'mail:m9', kind: 'mail', weight: 2, text: 'New mail from Someone: "x"' }], NOW);
  assert.equal(await a.wake({ now: NOW, nextInMin: null }), null, 'a plain mail waits for the next look');
  // The note is forgotten: the same mail, read again, is a plain one, and starts no look.
  a.refresh(items(1), NOW);
  assert.equal((await a.wake({ now: at(1), nextInMin: null })).kind, 'person');
  a.refresh([{ key: 'mail:m1', kind: 'mail', weight: 2, text: 'New mail from Anna: "n1"' }], at(2));
  assert.equal(a.open().find((i) => i.key === 'mail:m1').kind, 'mail');
  assert.equal(await a.wake({ now: at(2), nextInMin: null }), null, 'that address starts no look');
});

test('a mail that is read leaves the agenda, and a look that said it marks it said once', async (t) => {
  const a = attention.create({ dataDir: dir(t), ...gate() });
  a.refresh(items(2), NOW);
  a.said(['mail:m1'], at(5));
  assert.deepEqual(a.open().map((i) => [i.key, !!i.saidAt]), [['mail:m1', true], ['mail:m2', false]]);
  assert.equal((await a.wake({ now: at(6), nextInMin: null })).key, 'mail:m2', 'a mail said starts no look');
  a.refresh(items(2).slice(1), at(7));
  assert.deepEqual(a.open().map((i) => i.key), ['mail:m2'], 'read: gone');
});

test('only a plain look is told of such a mail, and it is told which look said it', () => {
  const [item] = items(1).map((i) => ({ ...i, firstAt: NOW.toISOString() }));
  assert.deepEqual(attention.forLook([item], { kind: 'look' }).map((i) => i.key), ['mail:m1']);
  for (const kind of ['brief', 'wrap', 'handoff', 'meet', 'prep', 'week']) assert.deepEqual(attention.forLook([item], { kind }), [], kind);
  assert.deepEqual(attention.forLook([{ ...item, saidAt: NOW.toISOString() }], { kind: 'look' }), [], 'one said is told no more');
  assert.deepEqual(attention.tilesTold([item], null, 'look'), ['mail:m1']);
  assert.deepEqual(attention.tilesTold([item], item, 'brief'), []);
  assert.match(attention.promptBlock([item], item), /Why this look starts now: New mail from Anna, who matters to the owner/);
});
