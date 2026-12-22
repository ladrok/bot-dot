// Every kind of card, one by one (ADR 372): its entry says all a card needs, its words are there in every language, and a
// kind botdot does not know does nothing.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { KINDS, kindOf } = require('../lib/cards');
const asksLib = require('../lib/asks');
const { startServer, makeBot } = require('./helpers');

// One card of each kind, as its maker adds it. rules: what the owner decided for it. A new kind goes here too: the test fails until it does.
const bot = { botId: 'b' };
const room = { id: 'r1', name: 'Garden club' };
const CARDS = {
  permission: { card: { ...bot, permission: 'web' }, onCard: false, own: false, listed: true, held: [{ permission: 'web' }] },
  'bot-change': { card: { ...bot, by: 'bot', asked: 'computer', changes: { computer: 'docker' }, before: { computer: null } }, onCard: true, own: false, listed: true, held: [{ permission: 'computer' }] },
  skill: { card: { ...bot, forBots: ['b'], url: 'https://github.com/a/b', skill: { name: 'pdf' } }, onCard: false, own: false, listed: true, held: [] },
  tool: { card: { ...bot, askedBy: 'b', tool: { name: 'ffmpeg', version: '7', summary: 'Video.', size: 2e6, source: { type: 'registry' }, list: ['a', 'b'] } }, onCard: false, own: false, listed: true, held: [{ tool: 'ffmpeg' }] },
  'connector-action': { card: { ...bot, runId: 'r', app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: { to: 'a@example.com' }, fingerprint: 'f' }, onCard: true, own: false, listed: true, held: [], ringsNow: true },
  'computer-step': { card: { ...bot, runId: 'r', site: 'shop.example', control: 'Delete', says: 'This cannot be undone', step: 's' }, onCard: true, own: true, listed: false, held: [], ringsNow: true },
  'chief-action': { card: { botId: null, chatId: 'c', method: 'POST', path: 'bots', body: { name: 'X' }, title: 'Create the bot “X”' }, onCard: true, own: false, listed: false, held: [], ringsNow: true },
  override: { card: { ...bot, rule: 'Never buy', action: 'Buy milk' }, onCard: true, own: false, listed: false, held: [{ override: 'Never buy\nBuy milk' }] },
  'room-tool': { card: { ...bot, runId: 'r', room, tool: 'Bash', input: { command: 'ls' }, call: 'c' }, onCard: true, own: true, listed: false, held: [], ringsNow: true },
  'room-post': { card: { ...bot, runId: 'r', room, text: 'Hello', from: 'tool' }, onCard: true, own: true, listed: false, held: [], ringsNow: true },
  'vault-switch': { card: { ...bot, loginId: 'l', loginName: 'NAS', site: 'nas.example', vaultSwitch: 'inComputer' }, onCard: true, own: true, listed: false, held: [{ vaultSwitch: 'l:inComputer' }] },
  'vault-save': { card: { ...bot, name: 'Key', from: 'generate', secret: 'SEALED' }, onCard: true, own: true, listed: false, held: [{ vaultSave: 'key' }] },
  'vault-file': { card: { ...bot, place: 'p', entries: [{ id: '1', name: 'Key' }], target: 'computer', path: '/x', mode: '0600' }, onCard: true, own: true, listed: false, held: [{ vaultFile: 'p' }] },
  'vault-remove': { card: { ...bot, itemId: 'i', loginName: 'Old' }, onCard: true, own: false, listed: false, held: [{ vaultRemove: 'i' }] },
  'connect-app': { card: { ...bot, app: 'gmail', name: 'Gmail', mode: 'connect' }, onCard: true, own: true, listed: false, alone: true, held: [{ connectApp: 'gmail' }] },
  update: { card: { botId: null, when: 'manual', deadline: '2027-01-02T10:00:00Z', timeZone: 'Europe/Warsaw' }, onCard: true, own: false, listed: false, alone: true, held: [], silent: true },
};
// The kinds whose card each app words itself, from the ask's own fields.
const WORDED_BY_THE_APPS = ['permission', 'skill'];
const KNOWN = ['view', 'text', 'same', 'yes', 'no', 'shown', 'brief', 'byName', 'onCard', 'own', 'alone', 'ringsNow', 'silent', 'waiting', 'grants', 'done', 'holds', 'again', 'chatCounts', 'runsCount', 'then', 'startsNothing', 'standsIn', 'takesOver', 'given', 'withdrawn'];
const LANGS = ['en', 'pl', ...fs.readdirSync(path.join(__dirname, '..', 'lib', 'i18n')).filter((f) => fs.existsSync(path.join(__dirname, '..', 'lib', 'i18n', f, 'server.json')))];

test('each kind of card is defined once and says all a card needs', () => {
  assert.deepEqual(Object.keys(CARDS).sort(), Object.keys(KINDS).sort(), 'a kind without its row here, or a row without its kind');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-kinds-'));
  const store = asksLib.create(dir);
  for (const [kind, want] of Object.entries(CARDS)) {
    const entry = KINDS[kind];
    for (const must of ['view', 'text', 'same', 'yes', 'no']) assert.equal(typeof entry[must], 'function', `${kind}: ${must}`);
    assert.deepEqual(Object.keys(entry).filter((k) => !KNOWN.includes(k)), [], `${kind}: a rule nobody reads`);
    const a = store.add({ kind, ...want.card, reason: 'why' });
    assert.equal(store.add({ kind, ...want.card, reason: 'why' }).id, a.id, `${kind}: asked twice is one card`);
    assert.equal(!!entry.onCard?.(a), want.onCard, `${kind}: its yes is on the card alone`);
    assert.equal(asksLib.ownYes(a), want.own, `${kind}: "Allow all" gives its yes`);
    assert.equal(!entry.byName, want.listed, `${kind}: listed for an app from before it`);
    assert.equal(!!entry.alone, !!want.alone, `${kind}: a card of its own`);
    assert.equal(!!entry.ringsNow?.(a), !!want.ringsNow, `${kind}: rings now`);
    assert.equal(!!entry.silent, !!want.silent, `${kind}: never rings`);
    assert.deepEqual(entry.holds?.(a) || [], want.held, `${kind}: what a no holds back`);
    for (const lang of LANGS) {
      const line = asksLib.askText(a, { lang });
      assert.ok(line && line.length <= asksLib.TEXT_MAX && !/undefined|\{\w+\}/.test(line), `${kind} in ${lang}: ${line}`);
      const view = asksLib.proposalView(a, 'Scout', { lang });
      if (WORDED_BY_THE_APPS.includes(kind)) assert.deepEqual(view, {});
      else assert.ok(view.title && !/undefined|\{\w+\}/.test(JSON.stringify(view)), `${kind} in ${lang}: ${JSON.stringify(view)}`);
    }
    assert.ok(!JSON.stringify(entry.shown?.(a, 'en') || {}).includes('SEALED'), `${kind}: no secret in what the apps have`);
    store.drop((x) => x.id === a.id);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a kind botdot does not know is never made, and one in the file can only be declined: its yes installs nothing', async (t) => {
  assert.equal(kindOf({ kind: 'toString' }), null);
  const srv = await startServer();
  t.after(async () => { await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); });
  const scout = await makeBot(srv, { name: 'Scout' });
  const file = path.join(srv.data, 'asks.json');
  const strange = { id: 'odd', kind: 'from-a-newer-botdot', botId: scout.id, url: 'https://github.com/a/b', skill: { name: 'pdf' }, sealed: 'SEALED', reason: '', at: new Date().toISOString() };
  assert.throws(() => asksLib.create(srv.data).add({ kind: strange.kind }), /No such kind of card/);
  fs.writeFileSync(file, JSON.stringify([strange]));
  const listed = (await srv.api('/asks')).data;
  assert.deepEqual(listed.map((a) => a.id), ['odd'], 'the owner sees it, and can say no');
  assert.ok(!JSON.stringify(listed).includes('SEALED'), 'what only its own botdot knows to hide is not sent');
  const yes = await srv.api('/asks/odd', { method: 'POST', body: { yes: true } });
  assert.equal(yes.status, 409);
  assert.match(yes.data.error, /nothing was done/);
  assert.ok(!JSON.stringify((await srv.api('/skills')).data).includes('pdf'));
  assert.deepEqual((await srv.api('/asks/odd', { method: 'POST', body: { yes: false } })).data, { ok: true, declined: true });
  assert.deepEqual((await srv.api('/asks')).data, []);
});
