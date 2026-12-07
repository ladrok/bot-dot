// A message's answer is taken once for good (#1932, ADR 300): the key of its buttons is kept by botdot for a day, but the
// message itself says it was answered (`answered`, with the answer), so a tap on a notification of long ago sends nothing, and
// neither does one of another device. A typed answer answers it too. And what
// the owner reads by answering is the answered message and nothing the owner has not seen, also with one of the same time.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, restartServer, feed, waitFor } = require('./helpers');

let srv, f;
before(async () => {
  srv = await startServer({ env: { BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
  await srv.api('/settings/writing-first', { method: 'PUT', body: { perDay: 10 } }); // and look more often than a day allows by default
  f = await feed(srv);
  await f.wait('hello');
});
after(async () => { f.close(); await srv.stop(); });

const chatOf = async (id, on = srv) => (await on.api(`/chief/chats/${id}`)).data;
const look = async (reply, on = srv) => { on.reply(reply); const r = (await on.api('/chief/look', { method: 'POST' })).data; assert.equal(r.posted, true); return r; };
const sent = (r, words) => f.wait('chief_reply', (d) => d.chatId === r.chatId && d.text.startsWith(words)).then((e) => e.data);
const settled = (id, on = srv) => waitFor(async () => { const c = await chatOf(id, on); return !c.busy && !c.queued.length && !c.messages.at(-1).pending ? c : null; }, { what: 'the Chief to reply' });
const say = (id, body, on = srv) => on.api(`/chief/chats/${id}/messages`, { method: 'POST', body });
const owners = (chat) => chat.messages.filter((m) => m.role === 'user').map((m) => m.text);
const readAll = async (chatId) => {
  await srv.api('/read', { method: 'POST', body: { chat: `chief:${chatId}`, app: 'once-test' } });
  await srv.api('/read', { method: 'POST', body: { app: 'once-test' } });
};
const lastChat = async () => (await srv.api('/chief')).data.chats[0].id;
const chatFile = (id) => path.join(srv.data, 'chief', `${id}.json`);

test('the answered message says so, with the answer, and a tap on it a day later sends nothing', async () => {
  const on = await startServer({ env: { BOT_DOT_LOOK_ON_DEMAND: '1' } });
  let later;
  try {
    await on.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
    await on.api('/settings/writing-first', { method: 'PUT', body: { perDay: 10 } });
    const r = await look('Shall I tidy the folder?\n[[choices: Yes | No]]', on);
    const { answerKey } = (await chatOf(r.chatId, on)).messages.find((m) => m.answerKey);
    on.reply('Tidied.');
    assert.equal((await say(r.chatId, { text: 'Yes', key: answerKey }, on)).status, 201);
    const chat = await settled(r.chatId, on);
    const m = chat.messages.find((x) => x.answerKey === answerKey);
    assert.equal(m.answered.text, 'Yes', 'which answer');
    assert.ok(!Number.isNaN(Date.parse(m.answered.at)), 'and when');
    // The key is kept for 24 hours only: a day later botdot has forgotten it, and the message has not.
    later = await restartServer(on, (data) => fs.rmSync(path.join(data, 'message-keys.json'), { force: true }));
    const stale = await say(r.chatId, { text: 'No', key: answerKey }, later);
    assert.equal(stale.status, 200);
    assert.equal(stale.data.again, true);
    assert.equal(stale.data.messages.find((x) => x.answerKey === answerKey).answered.text, 'Yes', 'the answer that went');
    assert.deepEqual(owners(await chatOf(r.chatId, later)), ['Yes'], 'nothing was sent');
    assert.equal((await chatOf(r.chatId, later)).busy, false, 'and no turn started');
  } finally { await (later || on).stop(); }
});

test('a typed answer answers the message too: a tap on its notification after it sends nothing', async () => {
  const r = await look('Shall I book the room?\n[[choices: Yes | No]]');
  const { answerKey } = await sent(r, 'Shall I book');
  srv.reply('Booked.');
  assert.equal((await say(r.chatId, { text: 'Yes, but the small one' })).status, 201);
  await settled(r.chatId);
  const late = await say(r.chatId, { text: 'No', key: answerKey });
  assert.equal(late.status, 200);
  assert.equal(late.data.again, true);
  assert.deepEqual(owners(await chatOf(r.chatId)).filter((t) => /small one|^No$/.test(t)), ['Yes, but the small one']);
});

test('answering reads the message and an older reply of the same time is not read with it', async () => {
  await readAll(await lastChat());
  const r = await look('Shall I send the report to Anna?\n[[choices: Yes | No]]');
  const { answerKey } = await sent(r, 'Shall I send');
  // Another report of the same turn, which the owner has not seen: it carries the question's own time.
  const chat = await chatOf(r.chatId);
  const at = chat.messages.find((m) => m.answerKey === answerKey).at;
  chat.messages.splice(chat.messages.findIndex((m) => m.answerKey === answerKey), 0, { role: 'chief', text: 'The costs are in too.', at, unasked: true });
  chat.messages.push({ role: 'chief', text: 'And the plan.', at, unasked: true });
  fs.writeFileSync(chatFile(r.chatId), JSON.stringify(chat));
  const n = f.events.length;
  srv.reply('Sent.');
  assert.equal((await say(r.chatId, { text: 'Yes', key: answerKey })).status, 201);
  await settled(r.chatId);
  const after = f.events.slice(n).filter((e) => e.data.chat === `chief:${r.chatId}`);
  assert.deepEqual(after.filter((e) => e.type === 'chat_seen'), [], 'the chat is not seen: two replies of the same time are new');
  assert.deepEqual(after.filter((e) => e.type === 'unread' && e.data.unread === 0), []);
});

test('answering reads the message when the only reply of its time is itself', async () => {
  await readAll(await lastChat());
  const r = await look('Shall I water the plants?\n[[choices: Yes | No]]');
  const { answerKey } = await sent(r, 'Shall I water');
  const n = f.events.length;
  srv.reply('Watered.');
  await say(r.chatId, { text: 'Yes', key: answerKey });
  await f.wait('chat_seen', (d) => d.chat === `chief:${r.chatId}`);
  assert.equal(f.events.slice(n).some((e) => e.type === 'chat_seen' && e.data.chat === `chief:${r.chatId}`), true);
  await settled(r.chatId);
});

test('a chat that is deleted tells the apps, so its notification goes', async () => {
  await readAll(await lastChat());
  const r = await look('Shall I clear the drafts?\n[[choices: Yes | No]]');
  await sent(r, 'Shall I clear');
  const n = f.events.length;
  assert.deepEqual((await srv.api(`/chief/chats/${r.chatId}`, { method: 'DELETE' })).data, { ok: true });
  await waitFor(() => f.events.slice(n).some((e) => e.type === 'chat_seen' && e.data.chat === `chief:${r.chatId}`), { what: 'the feed to say the chat is seen' });
  const key = 'a-key-of-a-gone-chat';
  assert.equal((await say(r.chatId, { text: 'Yes', key })).status, 404, 'and an answer to it is refused');
});

// An app from before `notification-answers` never sends the message's `answerKey`: it sends a key it made itself (or none), so the
// key does not find the message. Its second tap is found by its words instead: a word of the answered message's own choices, while
// that message is still the one being answered, that is, while no other message of the owner has come after its answer.
// Each of these has a server of its own: the Chief writes first a few times a day only.
async function withServer(body) {
  const on = await startServer({ env: { BOT_DOT_LOOK_ON_DEMAND: '1' } });
  try {
    await on.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
    await on.api('/settings/writing-first', { method: 'PUT', body: { perDay: 10 } });
    await body(on);
  } finally { await on.stop(); }
}
const asked = async (on, text) => {
  const r = await look(`${text}\n[[choices: Yes | No]]`, on);
  return { r, answerKey: (await chatOf(r.chatId, on)).messages.find((m) => m.answerKey).answerKey };
};
const OLD = (n = 1) => `a-key-of-the-old-app-${n}`;
const refused = (res) => { assert.equal(res.status, 200); assert.equal(res.data.again, true); };

test('a second tap of an app from before, with a key of its own, sends nothing while the first answer is being handled', () => withServer(async (on) => {
  const { r, answerKey } = await asked(on, 'Shall I pay the invoice?');
  on.hold();
  try {
    assert.equal((await say(r.chatId, { text: 'Yes', key: answerKey }, on)).status, 201);
    await waitFor(async () => (await chatOf(r.chatId, on)).busy, { what: 'the Chief to be busy with the answer' });
    refused(await say(r.chatId, { text: 'No', key: OLD() }, on));
    assert.deepEqual((await chatOf(r.chatId, on)).queued, [], 'nothing waits');
  } finally { on.unhold(); }
  on.reply('Paid.');
  assert.deepEqual(owners(await settled(r.chatId, on)), ['Yes']);
}));

test('a second tap of an app from before is refused after the Chief replied, and so is one with no key', () => withServer(async (on) => {
  const { r, answerKey } = await asked(on, 'Shall I renew the plan?');
  on.reply('Renewed.');
  assert.equal((await say(r.chatId, { text: 'Yes', key: answerKey }, on)).status, 201);
  await settled(r.chatId, on);
  refused(await say(r.chatId, { text: 'No', key: OLD() }, on));
  refused(await say(r.chatId, { text: 'No' }, on));
  assert.deepEqual(owners(await chatOf(r.chatId, on)), ['Yes']);
  assert.equal((await chatOf(r.chatId, on)).busy, false, 'and no turn started');
}));

test('a word of the choices typed after another message of the owner is a message like any other', () => withServer(async (on) => {
  const { r, answerKey } = await asked(on, 'Shall I cancel the trip?');
  on.reply('Cancelled.');
  assert.equal((await say(r.chatId, { text: 'Yes', key: answerKey }, on)).status, 201);
  await settled(r.chatId, on);
  on.reply('You are welcome.');
  assert.equal((await say(r.chatId, { text: 'Thanks', key: OLD(1) }, on)).status, 201); // another message: the window of the answer is over
  await settled(r.chatId, on);
  on.reply('Noted.');
  const later = await say(r.chatId, { text: 'Yes', key: OLD(2) }, on);
  assert.equal(later.status, 201, 'a later Yes goes through');
  assert.ok(!later.data.again);
  await settled(r.chatId, on);
  assert.deepEqual(owners(await chatOf(r.chatId, on)), ['Yes', 'Thanks', 'Yes']);
}));

test('a word that is not one of the answered message\'s choices goes through in its window', () => withServer(async (on) => {
  const { r, answerKey } = await asked(on, 'Shall I archive the old mail?');
  on.reply('Archived.');
  assert.equal((await say(r.chatId, { text: 'Yes', key: answerKey }, on)).status, 201);
  await settled(r.chatId, on);
  on.reply('Noted.');
  assert.equal((await say(r.chatId, { text: 'Not the mail from Anna', key: OLD() }, on)).status, 201);
  await settled(r.chatId, on);
}));

test('a word of the choices of a message that was not answered goes through', () => withServer(async (on) => {
  const { r } = await asked(on, 'Shall I file the receipts?');
  on.reply('Filed.');
  assert.equal((await say(r.chatId, { text: 'Yes', key: OLD() }, on)).status, 201);
  await settled(r.chatId, on);
}));

test('a newer question of the Chief with the same choices is its own: its words are not refused for the answered one before', () => withServer(async (on) => {
  const first = await asked(on, 'Shall I sort the photos?');
  on.reply('Sorted.');
  assert.equal((await say(first.r.chatId, { text: 'Yes', key: first.answerKey }, on)).status, 201);
  await settled(first.r.chatId, on);
  const second = await asked(on, 'Shall I delete the copies?');
  assert.equal(second.r.chatId, first.r.chatId, 'in the same chat');
  on.reply('Deleted.');
  assert.equal((await say(second.r.chatId, { text: 'Yes', key: OLD() }, on)).status, 201, 'its answer goes');
  await settled(second.r.chatId, on);
}));
