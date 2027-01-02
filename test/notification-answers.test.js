// The answers of an unasked message on its notification (#1932, ADR 300): a Chief message that ends with answer buttons
// sends them with its event (`answers`, at most 3, each the text a tap would send) and a key (`answerKey`) both the chat
// and the notification send it with, so a tap in either sends once; a message with a card sends none. What a push says,
// what the web page's worker draws and does, and what the iOS app's seal holds.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const os = require('os');
const crypto = require('crypto');
const push = require('../lib/push');
const apns = require('../lib/apns');
const { startServer, feed, waitFor } = require('./helpers');
const { read, cut, esc } = require('./web-page');
const AiNotice = require('../public/ai-notice.js');
const KEYED = 'answer-key-one';

const SW = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
const KEY = /^[A-Za-z0-9_-]{8,64}$/;

let srv, f;
before(async () => {
  srv = await startServer({ env: { BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
  await srv.api('/settings/writing-first', { method: 'PUT', body: { perDay: 10 } }); // and look more often than a day allows by default
  f = await feed(srv);
  await f.wait('hello');
});
after(async () => { f.close(); await srv.stop(); });

const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const look = async (reply) => { srv.reply(reply); const r = (await srv.api('/chief/look', { method: 'POST' })).data; assert.equal(r.posted, true); return r; };
// A look's event: every look of these tests is in the same chat, so it is found by its words.
const sent = (r, words) => f.wait('chief_reply', (d) => d.chatId === r.chatId && d.text.startsWith(words)).then((e) => e.data);
const settled = (id) => waitFor(async () => { const c = await chatOf(id); return !c.busy && !c.messages.at(-1).pending ? c : null; }, { what: 'the Chief to reply' });

// ---------- the web page's chat ----------

test('web: the buttons under a Chief message send with the key its notification sends with', () => {
  const ctx = vm.createContext({ esc, state: { features: [] }, tr: (t) => t, Undo: require('../public/undo.js') });
  vm.runInContext(`${cut('// The text colour that reads best on a filled colour', '// Several questions at once')}\nObject.assign(this, { choicesHTML });`, ctx);
  assert.match(ctx.choicesHTML(['Yes', 'No'], 0, '#7f77dd', '', null, KEYED), /<div class="choices" data-key="answer-key-one">/);
  assert.doesNotMatch(ctx.choicesHTML(['Yes', 'No'], 0, '#7f77dd', '', null, undefined), /data-key/, 'a message without one is drawn as before');
  assert.doesNotMatch(ctx.choicesHTML(['Yes', 'No'], 0, '#7f77dd', '', null, '"><x'), /data-key/);
  assert.match(cut('function wireChoices', "$$('.ask-card'"), /b\.closest\('\.choices'\)\?\.dataset\.key \|\|/, 'a tap sends with that key before any of its own');
  assert.match(read('chief.js'), /choicesHTML\(m\.choices, m\.yes, CHIEF_COLOR, '', [^\n]*m\.answerKey\)/, "the Chief's chat hands it the message's key");
});

// ---------- the server ----------

test('an unasked message with answer buttons sends them with its event, and the chat message holds the same key', async () => {
  const r = await look('Shall I run the report again tomorrow?\n[[choices: Yes, run it again | No]]');
  const ev = await sent(r, 'Shall I run the report');
  assert.deepEqual(ev.answers, ['Yes, run it again', 'No']);
  assert.match(ev.answerKey, KEY);
  assert.doesNotMatch(ev.text, /choices/);
  const m = (await chatOf(r.chatId)).messages.find((x) => x.text.startsWith('Shall I run the report'));
  assert.equal(m.answerKey, ev.answerKey, 'the chat draws its buttons with the key the notification sends with');
  assert.deepEqual(m.choices, ['Yes, run it again', 'No']);
});

test('at most 3 answers go with the event', async () => {
  const r = await look('Three reports are due. Which first?\n[[choices: Sales | Costs | Hiring | All]]');
  const ev = await sent(r, 'Three reports');
  assert.deepEqual(ev.answers, ['Sales', 'Costs', 'Hiring']);
  assert.equal((await chatOf(r.chatId)).messages.find((m) => m.text.startsWith('Three reports')).choices.length, 4, 'the chat keeps all four');
});

test('a message with a card sends no answers, and a message without answers none either', async () => {
  const DRAFT = '[[draft]]\nTo: Anna <anna@example.com>\nSubject: Re: Plans\n\nHi Anna, Friday works.\n[[/draft]]';
  const withCard = await look(`Anna waits 3 days for your answer on Plans.\n\n${DRAFT}\n[[choices: Yes | No]]`);
  const card = await sent(withCard, 'Anna waits');
  assert.equal('answers' in card, false);
  assert.equal('answerKey' in card, false);
  assert.equal('answerKey' in (await chatOf(withCard.chatId)).messages.find((m) => m.draft), false);
  const plain = await look('Your 3 pm is moved to 4 pm.');
  const none = await sent(plain, 'Your 3 pm');
  assert.equal('answers' in none, false);
});

test('a tap in the notification and one in the chat send the answer once', async () => {
  const r = await look('Shall I move the review to Friday?\n[[choices: Yes | No]]');
  const { answerKey } = await sent(r, 'Shall I move');
  srv.reply('Moved to Friday.');
  const first = await srv.api(`/chief/chats/${r.chatId}/messages`, { method: 'POST', body: { text: 'Yes', key: answerKey } });
  assert.equal(first.status, 201);
  await settled(r.chatId);
  // The chat's own button, on another device, sends the other answer with the same key: it is the same reply's answer.
  const again = await srv.api(`/chief/chats/${r.chatId}/messages`, { method: 'POST', body: { text: 'No', key: answerKey } });
  assert.equal(again.status, 200);
  assert.equal(again.data.again, true);
  const chat = await chatOf(r.chatId);
  assert.deepEqual(chat.messages.filter((m) => m.role === 'user').map((m) => m.text), ['Yes']);
});

// The owner has read a chat up to now, in an app that then shows nothing (POST /api/read).
const readAll = async (chatId) => {
  await srv.api('/read', { method: 'POST', body: { chat: `chief:${chatId}`, app: 'answers-test' } });
  await srv.api('/read', { method: 'POST', body: { app: 'answers-test' } });
};
const lastChat = async () => (await srv.api('/chief')).data.chats[0].id;
const unreadOf = async (chatId) => (await srv.api('/chief')).data.chats.find((c) => c.id === chatId).unread;
const eventsAfter = (n, type, chatId) => f.events.slice(n).filter((e) => e.type === type && e.data.chat === `chief:${chatId}`);

test('answering from the notification reads the chat, so the notification goes on the other devices', async () => {
  await readAll(await lastChat()); // what the looks before said was read
  const r = await look('Shall I archive the old reports?\n[[choices: Yes | No]]');
  const { answerKey } = await sent(r, 'Shall I archive');
  assert.equal(await unreadOf(r.chatId), 1);
  const n = f.events.length;
  srv.reply('Archived.');
  await srv.api(`/chief/chats/${r.chatId}/messages`, { method: 'POST', body: { text: 'Yes', key: answerKey } });
  await f.wait('chat_seen', (d) => d.chat === `chief:${r.chatId}`);
  assert.equal(eventsAfter(n, 'unread', r.chatId).some((e) => e.data.unread === 0), true);
  assert.equal(eventsAfter(n, 'chat_seen', r.chatId).length, 1);
  await settled(r.chatId);
});

test('answering from the notification does not read an earlier reply the owner has not seen', async () => {
  await readAll(await lastChat());
  const earlier = await look('The costs report is ready.');
  await sent(earlier, 'The costs report');
  const r = await look('Shall I send the sales report to Anna?\n[[choices: Yes | No]]');
  const { answerKey } = await sent(r, 'Shall I send');
  assert.equal(r.chatId, earlier.chatId);
  assert.equal(await unreadOf(r.chatId), 2, 'the costs report and the question');
  const n = f.events.length;
  srv.reply('Sent.');
  const answered = await srv.api(`/chief/chats/${r.chatId}/messages`, { method: 'POST', body: { text: 'Yes', key: answerKey } });
  assert.equal(answered.status, 201);
  await settled(r.chatId);
  assert.equal(await unreadOf(r.chatId) >= 2, true, 'the earlier reply, and the question, stay new');
  assert.deepEqual(eventsAfter(n, 'chat_seen', r.chatId), [], 'the chat is not seen, so no app takes its notification away');
  assert.deepEqual(eventsAfter(n, 'unread', r.chatId).filter((e) => e.data.unread === 0), []);
});

// ---------- what a push says ----------

const ev = (type, data) => ({ type, data });
const take = (fl, e) => fl.take(e).notices;

test('a Chief reply with answers notifies with them beside Reply, and without a valid key or any answer, as today', () => {
  const fl = push.follower({ rung: new Set(), chiefName: () => 'Ada' });
  const [n] = take(fl, ev('chief_reply', { chatId: 'c1', status: 'success', text: 'Run it again?', unasked: true, new: true, answers: ['Yes, run it', 'No'], answerKey: KEYED }));
  assert.deepEqual(n.buttons, { reply: 'Reply', answers: ['Yes, run it', 'No'], key: KEYED });
  const polish = push.follower({ rung: new Set(), chiefName: () => 'Ada', language: () => 'pl' });
  assert.deepEqual(take(polish, ev('chief_reply', { chatId: 'c1', status: 'success', text: 'x', new: true, answers: ['Tak', 'Nie'], answerKey: KEYED }))[0].buttons, { reply: 'Odpowiedz', answers: ['Tak', 'Nie'], key: KEYED });
  const today = { reply: 'Reply' };
  for (const bad of [
    { answers: ['Yes', 'No'] }, // no key: a tap could not be told from a second one
    { answers: ['Yes', 'No'], answerKey: '../x' },
    { answers: [], answerKey: KEYED },
    { answers: 'Yes', answerKey: KEYED },
    { answers: ['Yes'], answerKey: KEYED }, // one is no choice of answers
    {},
  ]) assert.deepEqual(take(fl, ev('chief_reply', { chatId: 'c1', status: 'success', text: 'x', new: true, ...bad }))[0].buttons, today, JSON.stringify(bad));
  const many = take(fl, ev('chief_reply', { chatId: 'c1', status: 'success', text: 'x', new: true, answers: ['A', 'B', 'C', 'D', 'E'], answerKey: KEYED }))[0];
  assert.deepEqual(many.buttons.answers, ['A', 'B', 'C']);
  const long = take(fl, ev('chief_reply', { chatId: 'c1', status: 'success', text: 'x', new: true, answers: ['y'.repeat(100), 'No'], answerKey: KEYED }))[0];
  assert.equal(long.buttons.answers[0].length <= 40, true);
  assert.deepEqual(take(fl, ev('chief_reply', { chatId: 'c1', status: 'success', text: 'x', answers: ['Yes', 'No'], answerKey: KEYED })), [], 'a reply that is not new rings nothing');
  // Only a Chief reply has answers: a bot's reply keeps Reply alone.
  assert.deepEqual(take(fl, ev('run_finished', { botId: 'b1', botName: 'News', status: 'success', result: 'r', new: true, answers: ['Yes', 'No'], answerKey: KEYED }))[0].buttons, today);
});

test('a browser is sent the answers and the key; a push without them is what it was', async () => {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  const read = (message) => {
    const asPublic = message.subarray(21, 21 + message[20]);
    const body = message.subarray(21 + message[20]);
    const salt = message.subarray(0, 16);
    const hkdf = (k, ikm, info, n) => Buffer.from(crypto.hkdfSync('sha256', ikm, k, info, n));
    const ikm = hkdf(auth, ecdh.computeSecret(asPublic), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPublic]), 32);
    const d = crypto.createDecipheriv('aes-128-gcm', hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12));
    d.setAuthTag(body.subarray(body.length - 16));
    const out = Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]);
    return JSON.parse(out.subarray(0, out.length - 1).toString());
  };
  const bodies = [];
  const p = push.create(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-ans-')), { allowHttp: true, log: { log() {}, error() {} }, fetchImpl: async (url, opts) => { bodies.push(Buffer.from(opts.body)); return { status: 201, arrayBuffer: async () => new ArrayBuffer(0) }; } });
  p.add({ endpoint: 'http://push.example/a', keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') } }, { session: 'one' });
  p.publicKey();
  await p.notify({ title: 'Ada', body: 'Run it again?', target: 'chief:c1', tag: 'chief:c1', buttons: { reply: 'Reply', answers: ['Yes', 'No'], key: KEYED } });
  await p.notify({ title: 'News', body: 'Found 3.', target: 'bot:b1', tag: 'bot:b1', buttons: { reply: 'Reply' } });
  assert.deepEqual(p.preview(read(bodies[0]).preview, 'one'), { title: 'Ada', body: 'Run it again?', target: 'chief:c1', tag: 'chief:c1', answers: ['Yes', 'No'], answerKey: KEYED });
  assert.deepEqual(p.preview(read(bodies[1]).preview, 'one'), { title: 'News', body: 'Found 3.', target: 'bot:b1', tag: 'bot:b1' });
});

test('the seal of an iPhone holds the answers and their key', () => {
  const key = Buffer.alloc(32, 7);
  const req = apns.relayRequest({ token: 'a'.repeat(64), environment: 'production', key: key.toString('base64url') }, { title: 'Ada', body: 'Run it again?', target: 'chief:c1', tag: 'chief:c1', buttons: { reply: 'Reply', answers: ['Yes', 'No'], key: KEYED } });
  assert.deepEqual(apns.open(req.sealed, key.toString('base64url')).buttons, { reply: 'Reply', answers: ['Yes', 'No'], key: KEYED });
});

// ---------- the web page's worker ----------

// `accepted`: the version of the AI notice this browser accepted, as the page left it for the worker (public/ai-notice.js).
function worker({ pages = [], maxActions, fetchImpl, accepted = AiNotice.VERSION } = {}) {
  const on = {};
  const shown = [];
  const opened = [];
  const sent = [];
  const self = {
    location: { origin: 'https://botdot.example' },
    addEventListener: (type, fn) => { on[type] = fn; },
    skipWaiting() {},
    registration: { showNotification: async (title, opts) => { shown.push({ title, ...opts }); } },
    clients: { claim: async () => {}, matchAll: async () => pages, openWindow: async (url) => { opened.push(url); } },
    Notification: { maxActions },
    caches: { match: async (_, { cacheName }) => (cacheName === AiNotice.CACHE && accepted ? { text: async () => String(accepted) } : undefined) },
  };
  vm.runInNewContext(read('ai-notice.js'), { globalThis: self });
  const fetchStandIn = fetchImpl || (async (url, opts) => { sent.push({ url, ...opts, body: JSON.parse(opts.body) }); return { ok: true, status: 201 }; });
  vm.runInNewContext(SW, { self, URL, fetch: fetchStandIn, Notification: self.Notification, JSON, Promise });
  const fire = async (type, e) => { let done; on[type]({ ...e, waitUntil: (p) => { done = p; } }); await done; };
  return { fire, shown, opened, sent };
}
const pushOf = (extra) => ({ data: { json: () => ({ title: 'Ada', body: 'Run it again?', target: 'chief:c1', tag: 'chief:c1', ...extra }) } });

test('the worker draws as many answers as the browser allows, first answers first', async () => {
  const w = worker({ maxActions: 2 });
  await w.fire('push', pushOf({ answers: ['Yes', 'No', 'Later'], answerKey: KEYED }));
  assert.deepEqual(w.shown[0].actions.map((a) => [a.action, a.title]), [['answer:0', 'Yes'], ['answer:1', 'No']]);
  const roomy = worker({ maxActions: 3 });
  await roomy.fire('push', pushOf({ answers: ['Yes', 'No', 'Later'], answerKey: KEYED }));
  assert.equal(roomy.shown[0].actions.length, 3);
  const none = worker({ maxActions: 0 });
  await none.fire('push', pushOf({ answers: ['Yes', 'No'], answerKey: KEYED }));
  assert.equal('actions' in none.shown[0], false, 'a browser with no actions shows the notification as before');
  const old = worker({ maxActions: 2 });
  await old.fire('push', pushOf());
  assert.equal('actions' in old.shown[0], false, 'a push without answers is as before');
  const odd = worker({ maxActions: 2 });
  await odd.fire('push', pushOf({ target: 'bot:b1', answers: ['Yes', 'No'], answerKey: KEYED }));
  assert.equal('actions' in odd.shown[0], false, 'only a Chief chat has them');
  await odd.fire('push', pushOf({ answers: ['Yes', 'No'], answerKey: 'x y' }));
  assert.equal('actions' in odd.shown[1], false, 'without a key it could send twice');
});

test('a tap on an answer sends it through the chat\'s own route, with the key, and opens nothing', async () => {
  const w = worker({ maxActions: 2 });
  await w.fire('push', pushOf({ answers: ['Yes', 'No'], answerKey: KEYED }));
  let closed = false;
  await w.fire('notificationclick', { action: 'answer:1', notification: { data: w.shown[0].data, close: () => { closed = true; } } });
  assert.equal(closed, true);
  assert.deepEqual(w.opened, []);
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].url, '/api/chief/chats/c1/messages');
  assert.equal(w.sent[0].method, 'POST');
  assert.equal(w.sent[0].headers['X-Bot-Dot'], '1');
  assert.deepEqual(w.sent[0].body, { text: 'No', key: KEYED });
});

test('an answer that did not go opens the chat, where its buttons are', async () => {
  for (const failing of [async () => { throw new Error('offline'); }, async () => ({ ok: false, status: 500 })]) {
    const w = worker({ maxActions: 2, fetchImpl: failing });
    await w.fire('push', pushOf({ answers: ['Yes', 'No'], answerKey: KEYED }));
    await w.fire('notificationclick', { action: 'answer:0', notification: { data: w.shown[0].data, close() {} } });
    assert.deepEqual(w.opened, ['/#chief/c1']);
  }
  const taken = worker({ maxActions: 2, fetchImpl: async () => ({ ok: true, status: 200 }) });
  await taken.fire('push', pushOf({ answers: ['Yes', 'No'], answerKey: KEYED }));
  await taken.fire('notificationclick', { action: 'answer:0', notification: { data: taken.shown[0].data, close() {} } });
  assert.deepEqual(taken.opened, [], 'a 200 is the key taken before: the answer is in the chat');
});

test('before the AI notice is accepted an answer is not sent: the chat opens, and the page is told why', async () => {
  for (const accepted of [0, AiNotice.VERSION - 1]) {
    const page = { url: 'https://botdot.example/', postMessage: (m) => told.push({ ...m }), focus: async () => {} };
    const told = [];
    const w = worker({ maxActions: 2, accepted, pages: [page] });
    await w.fire('push', pushOf({ answers: ['Yes', 'No'], answerKey: KEYED }));
    await w.fire('notificationclick', { action: 'answer:0', notification: { data: w.shown[0].data, close() {} } });
    assert.deepEqual(w.sent, []);
    assert.deepEqual(told, [{ type: 'open', target: 'chief:c1', unsent: true }]);
    await w.fire('notificationclick', { action: '', notification: { data: w.shown[0].data, close() {} } });
    assert.deepEqual(told[1], { type: 'open', target: 'chief:c1' }, 'a tap on the notification itself opens it as before');
    const closed = worker({ maxActions: 2, accepted });
    await closed.fire('notificationclick', { action: 'answer:0', notification: { data: w.shown[0].data, close() {} } });
    assert.deepEqual(closed.opened, ['/?unsent#chief/c1'], 'no page open: the new one is told in its address');
  }
});

test('a tap on the notification itself, and an action it has no answer for, is a tap as before', async () => {
  const w = worker({ maxActions: 2 });
  await w.fire('push', pushOf({ answers: ['Yes', 'No'], answerKey: KEYED }));
  await w.fire('notificationclick', { action: '', notification: { data: w.shown[0].data, close() {} } });
  await w.fire('notificationclick', { action: 'answer:7', notification: { data: w.shown[0].data, close() {} } });
  assert.deepEqual(w.opened, ['/#chief/c1', '/#chief/c1']);
  assert.deepEqual(w.sent, []);
});
