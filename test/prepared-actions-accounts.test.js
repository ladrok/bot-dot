// A prepared card sends from the Gmail account its draft came from (ADR 291, #1922, the review of #1973): with two
// accounts connected, the tap goes through the account the look or the Chief's turn read the mail through, never the
// newest one by chance; the card names it; a connection that is gone or made again between the card and the tap is
// never replaced by another account. Through the real server, the stand-in for Claude and the stand-in connected
// app, with two Gmail accounts.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, fakeConnectedApp, waitFor } = require('./helpers');

const WORK = { id: 'ca_work', toolkit: { slug: 'gmail' }, status: 'ACTIVE', created_at: '2026-10-01T08:00:00Z', alias: 'work@example.com' };
const HOME = { id: 'ca_home', toolkit: { slug: 'gmail' }, status: 'ACTIVE', created_at: '2026-10-23T08:00:00Z', alias: 'home@example.com' };
const accounts = [WORK, HOME];
let app, srv;
before(async () => {
  app = await fakeConnectedApp({ accounts, authed: ['GMAIL_SEND_EMAIL'] });
  srv = await startServer({ env: { ...app.env, BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await app.connect(srv);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
});
after(async () => { srv.unhold(); await srv.stop(); app.close(); });

const isChief = (x) => x.args.includes('🧭 Chief of Staff');
const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const sends = () => app.executed.filter((e) => e.action === 'GMAIL_SEND_EMAIL');
const tap = (chatId, index, answer) => srv.api(`/chief/chats/${chatId}/messages/${index}/prepared`, { method: 'POST', body: { answer } });
const DRAFT = (to, subject, text) => `[[draft]]\nTo: ${to}\nSubject: ${subject}\n\n${text}\n[[/draft]]`;
const set = (...list) => { accounts.splice(0, accounts.length, ...list); return srv.api('/connectors'); }; // the server reads Composio's list again
const quiet = (id) => waitFor(async () => { const c = await chatOf(id); return !c.busy && !c.queued.length && !c.messages.at(-1)?.pending ? c : null; }, { what: 'the Chief to finish' });

async function lookWith(draft) {
  srv.reply(`Anna waits 3 days for your answer.\n\n${draft}`);
  const r = (await srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } })).data;
  assert.deepEqual([r.looked, r.posted], [true, true], JSON.stringify(r));
  const chat = await chatOf(r.chatId);
  return { chatId: r.chatId, index: chat.messages.length - 1, message: chat.messages.at(-1) };
}

// A turn of the Chief's the owner started, which reads the mail through the accounts `through` names (a read of Gmail's,
// by its address, or by none: the newest), then writes the draft.
async function turnReading(through, draft) {
  srv.hold();
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: `Reply to Anna ${Math.random()}` } });
  const rec = await srv.nextRun((r) => isChief(r) && r.stdin.includes('Reply to Anna'), "the Chief's turn");
  for (const account of through) {
    const r = await srv.api('/connectors/session/run', { method: 'POST', body: { app: 'gmail', action: 'GMAIL_FETCH_EMAILS', arguments: {}, ...(account ? { account } : {}) }, headers: { 'X-Run-Token': rec.connectors.env.RUN_TOKEN } });
    assert.equal(r.data.ok, true, JSON.stringify(r.data));
  }
  srv.reply(`Ready.\n\n${draft}`);
  srv.release(rec);
  srv.unhold();
  const c = await quiet(chat.id);
  return { chatId: chat.id, index: c.messages.length - 1, message: c.messages.at(-1) };
}

test('a look reads through the newest account, so its card is for that one: the tap sends through it, and the card names it', async () => {
  await set(WORK, HOME);
  const { chatId, index, message } = await lookWith(DRAFT('Anna <anna@example.com>', 'Re: Plans', 'Friday works.'));
  assert.equal(message.prepared.state, 'ready');
  assert.equal(message.prepared.from, 'home@example.com', 'the card says which account sends it');
  assert.equal(message.prepared.account, undefined, 'the connection itself stays with the server');
  const n = sends().length;
  const r = await tap(chatId, index, 'yes');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.state, 'sent');
  assert.equal(sends().length, n + 1);
  assert.equal(sends().at(-1).account, 'ca_home');
});

test('a draft of the Chief\'s turn that read through the older account is sent through it, not through the newest', async () => {
  await set(WORK, HOME);
  const { chatId, index, message } = await turnReading(['work@example.com'], DRAFT('Bea <bea@example.com>', 'Lunch', 'Thursday?'));
  assert.equal(message.prepared?.state, 'ready', JSON.stringify(message));
  assert.equal(message.prepared.from, 'work@example.com');
  const n = sends().length;
  assert.equal((await tap(chatId, index, 'yes')).data.state, 'sent');
  assert.equal(sends().length, n + 1);
  assert.equal(sends().at(-1).account, 'ca_work', 'the account the draft came from');
});

test('a draft of a turn that used no Gmail, or both accounts, with two connected, keeps the old way: it is not known which one it belongs to', async () => {
  await set(WORK, HOME);
  for (const through of [[], ['work@example.com', 'home@example.com']]) {
    const { message } = await turnReading(through, DRAFT('Cy <cy@example.com>', `Both ${through.length}`, 'Hello.'));
    assert.equal(message.prepared, undefined, `read through ${through.length} accounts`);
    assert.deepEqual(message.choices, ['Send now', 'Not now'], 'its buttons are the Chief\'s words, and the Chief names the account on its own card');
  }
});

test('with one account, nothing is named on the card and the send goes through it', async () => {
  await set(HOME);
  const { chatId, index, message } = await turnReading([], DRAFT('Dee <dee@example.com>', 'One account', 'Hi.'));
  assert.equal(message.prepared.state, 'ready');
  assert.equal(message.prepared.from, undefined, 'no need to say which when there is one');
  const n = sends().length;
  assert.equal((await tap(chatId, index, 'yes')).data.state, 'sent');
  assert.equal(sends().at(-1).account, 'ca_home');
  assert.equal(sends().length, n + 1);
});

test('a second account connected after the card is made: the card names the account it will send from', async () => {
  await set(WORK);
  const { chatId, index, message } = await lookWith(DRAFT('Eli <eli@example.com>', 'Invoice', 'Attached soon.'));
  assert.equal(message.prepared.from, undefined);
  await set(WORK, HOME);
  const m = (await chatOf(chatId)).messages[index];
  assert.equal(m.prepared.from, 'work@example.com', 'it will still go from the one it came from');
  const n = sends().length;
  assert.equal((await tap(chatId, index, 'yes')).data.state, 'sent');
  assert.equal(sends().at(-1).account, 'ca_work');
  assert.equal(sends().length, n + 1);
});

test('the draft\'s account disconnected before the tap: nothing is sent, not from the other account either, and the words say which account', async () => {
  await set(WORK, HOME);
  const { chatId, index } = await lookWith(DRAFT('Flo <flo@example.com>', 'Gone', 'Hi Flo.'));
  await set(WORK); // home is gone
  const n = sends().length;
  const r = await tap(chatId, index, 'yes');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.state, 'failed');
  assert.equal(sends().length, n, 'nothing went, from no account');
  assert.match(r.data.message.prepared.error, /home@example\.com/);
  assert.match(r.data.message.prepared.error, /nothing was sent/);
  // Connected again (a new connection of the same address): the card can be tapped again and goes through that one.
  await set(WORK, { ...HOME, id: 'ca_home2', created_at: '2026-11-30T08:00:00Z' });
  const again = await tap(chatId, index, 'yes');
  assert.equal(again.data.state, 'sent', JSON.stringify(again.data));
  assert.equal(sends().length, n + 1);
  assert.equal(sends().at(-1).account, 'ca_home2');
});

test('the account was connected again between the card and the tap: it is the same address, so the mail goes through the new connection', async () => {
  await set(WORK, HOME);
  const { chatId, index } = await lookWith(DRAFT('Gus <gus@example.com>', 'Again', 'Hi Gus.'));
  await set(WORK, { ...HOME, id: 'ca_home3', created_at: '2026-11-30T09:00:00Z' });
  const n = sends().length;
  assert.equal((await tap(chatId, index, 'yes')).data.state, 'sent');
  assert.equal(sends().at(-1).account, 'ca_home3');
  assert.equal(sends().length, n + 1);
});

test('the Chief is told which account a tap sent from, and a typed Send now tells it which to act through', async () => {
  await set(WORK, HOME);
  const first = await lookWith(DRAFT('Hal <hal@example.com>', 'Told', 'Hi Hal.'));
  assert.equal((await tap(first.chatId, first.index, 'yes')).data.state, 'sent');
  srv.reply('Noted.');
  await srv.api(`/chief/chats/${first.chatId}/messages`, { method: 'POST', body: { text: 'thanks' } });
  await quiet(first.chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /I tapped Send now on the card of your mail draft to Hal <hal@example\.com>, "Told" \(from my Gmail account home@example\.com\): botdot sent it itself/);

  const typed = await lookWith(DRAFT('Ivy <ivy@example.com>', 'Typed', 'Hi Ivy.'));
  srv.reply('Sending.');
  await srv.api(`/chief/chats/${typed.chatId}/messages`, { method: 'POST', body: { text: 'Send now' } });
  await quiet(typed.chatId);
  assert.match(srv.runs().filter(isChief).at(-1).stdin, /send it now, from my Gmail account home@example\.com \(name it as connector_run's account\)/);
});

const prepared = require('../lib/prepared-actions');

test('the account a card goes through: its own connection, else the same address made again, never another', () => {
  const list = [
    { id: 'a', toolkit: 'gmail', status: 'ACTIVE', label: 'Work@Example.com', createdAt: '2026-01-01' },
    { id: 'b', toolkit: 'gmail', status: 'ACTIVE', label: 'home@example.com', createdAt: '2026-02-01' },
    { id: 'c', toolkit: 'gmail', status: 'EXPIRED', label: 'old@example.com', createdAt: '2026-03-01' },
    { id: 'd', toolkit: 'slack', status: 'ACTIVE', label: 'home@example.com', createdAt: '2026-04-01' },
    { id: 'e', toolkit: 'gmail', status: 'ACTIVE', label: 'home@example.com', createdAt: '2026-05-01' },
  ];
  assert.equal(prepared.accountNow(list, 'gmail', { id: 'a', label: 'work@example.com' }).id, 'a');
  assert.equal(prepared.accountNow(list, 'gmail', { id: 'gone', label: 'WORK@example.com' }).id, 'a', 'the same address, in any case');
  assert.equal(prepared.accountNow(list, 'gmail', { id: 'gone', label: 'home@example.com' }).id, 'e', 'the newest working one of that address, and no other app\'s');
  assert.equal(prepared.accountNow(list, 'gmail', { id: 'c', label: 'old@example.com' }), null, 'one that no longer works is none');
  assert.equal(prepared.accountNow(list, 'gmail', { id: 'gone', label: null }), null, 'no address to find it by');
  assert.equal(prepared.accountNow(list, 'gmail', { id: 'gone', label: 'nobody@example.com' }), null, 'never another account');
});

test('the apps get the sending account only while there are two or more', () => {
  const m = { prepared: { id: 'p', kind: 'mail', state: 'ready', lines: [], from: 'home@example.com', at: '2026-12-01T00:00:00Z' } };
  assert.deepEqual(prepared.shown(m, { many: true }), { id: 'p', kind: 'mail', state: 'ready', lines: [], from: 'home@example.com' });
  assert.deepEqual(prepared.shown(m), { id: 'p', kind: 'mail', state: 'ready', lines: [] });
  assert.deepEqual(prepared.shown({ prepared: { ...m.prepared, from: undefined } }, { many: true }), { id: 'p', kind: 'mail', state: 'ready', lines: [] });
});
