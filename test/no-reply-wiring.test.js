// After a draft is sent, the Chief watches for the answer and says when none came (ADR 311, #1945), on a real botdot server with the
// stand-in Claude and the stand-in connected app: the tap on Send now sets the watch, a failed send or Not now sets none, the chip is
// the Chief's own watch, and a look that is told of a missing answer says it and takes it. The 3 days are test/no-reply.test.js's.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, fakeConnectedApp, waitFor } = require('./helpers');

const fails = {};
let app, srv;
before(async () => {
  app = await fakeConnectedApp({ connected: ['gmail'], fails });
  srv = await startServer({ env: { ...app.env, BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await app.connect(srv);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
});
after(async () => { srv.unhold(); await srv.stop(); app.close(); });

const file = (name) => { try { return fs.readFileSync(path.join(srv.data, name), 'utf8'); } catch { return ''; } };
const json = (name) => { try { return JSON.parse(file(name)); } catch { return {}; } };
const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const tap = (chatId, index, answer) => srv.api(`/chief/chats/${chatId}/messages/${index}/prepared`, { method: 'POST', body: { answer } });
const watches = async () => (await srv.api('/chief/watches')).data;
const reads = () => app.executed.filter((e) => e.action === 'GMAIL_FETCH_EMAILS');
const DRAFT = (to, subject, text) => `[[draft]]\nTo: ${to}\nSubject: ${subject}\n\n${text}\n[[/draft]]`;

// A look that ends with a draft of a reply owed: the chat and the draft's place in it.
async function lookWith(draft) {
  srv.reply(`Anna waits 3 days for your answer.\n\n${draft}`);
  const r = (await srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } })).data;
  assert.deepEqual([r.looked, r.posted], [true, true], JSON.stringify(r));
  const chat = await chatOf(r.chatId);
  return { chatId: r.chatId, index: chat.messages.length - 1 };
}
const clearWatches = async () => { for (const w of await watches()) await srv.api(`/chief/watches/${w.id}`, { method: 'DELETE' }); };

test('a look is told of an answer that did not come, says it with one step, and then it is gone; the kind is learned as every kind is', async () => {
  fs.writeFileSync(path.join(srv.data, 'no-reply.json'), JSON.stringify({ items: [
    { id: 'a1b2c3', who: 'Anna Lind', subject: 'Contract', sentAt: new Date(Date.now() - 3.5 * 864e5).toISOString(), endedAt: new Date(Date.now() - 0.5 * 864e5).toISOString(), until: new Date(Date.now() + 6 * 864e5).toISOString() },
    { id: 'd4e5f6', who: 'Bob', subject: 'Offer', sentAt: new Date(Date.now() - 3.5 * 864e5).toISOString(), endedAt: new Date(Date.now() - 0.4 * 864e5).toISOString(), until: new Date(Date.now() + 6 * 864e5).toISOString() },
  ] }));
  const SAID = 'Anna Lind has not answered "Contract" in 3 days. Shall I draft a nudge?';
  srv.reply(`${SAID}\n[[choices: Yes, draft a nudge | No]]\n[[noreply: a1b2c3]]`);
  const r = (await srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } })).data;
  assert.deepEqual([r.looked, r.posted], [true, true], JSON.stringify(r));
  const run = srv.runs().filter((x) => x.args.includes('🧭 Chief of Staff · look')).at(-1);
  assert.match(run.stdin, /\[now\]|\[today\] No answer from Anna Lind to "Contract" since \w+ \d{4}-\d\d-\d\d \[noreply a1b2c3\]/);
  assert.match(run.stdin, /\[today\] No answer from Bob to "Offer" since/);
  assert.match(run.system, /starts "No answer from"/);

  const chat = await chatOf(r.chatId);
  assert.equal(chat.messages.at(-1).text, SAID, 'the mark is shown nowhere');
  assert.deepEqual(chat.messages.at(-1).choices, ['Yes, draft a nudge', 'No'], 'one step, the yes first and the no last');
  assert.deepEqual(json('looks.json').raised.map((x) => x.noticed).at(-1), 'noreply', 'learned as a kind of its own');
  assert.deepEqual(json('no-reply.json').items.map((i) => i.id), ['d4e5f6'], 'what the look said is done; the other waits for a later look');
  assert.doesNotMatch(file('agenda.json'), /Anna Lind/, 'and gone from the agenda at once');
  assert.match(file('agenda.json'), /Bob/);
});

test('a look that says nothing closes nothing; the item is no look of its own and no brief is told it', async () => {
  srv.reply('NOTHING');
  const r = (await srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } })).data;
  assert.deepEqual([r.looked, r.posted], [true, false]);
  assert.deepEqual(json('no-reply.json').items.map((i) => i.id), ['d4e5f6']);
  srv.reply('NOTHING');
  await srv.api('/chief/look', { method: 'POST', body: { kind: 'brief' } });
  const brief = srv.runs().filter((x) => x.args.includes('🧭 Chief of Staff · brief')).at(-1);
  assert.ok(!brief || !/No answer from Bob/.test(brief.stdin), 'a brief has a job of its own');
});

test('Send now sets one watch for the first recipient and the subject, 3 days long, and the owner\'s tap is answered first', async () => {
  const { chatId, index } = await lookWith(DRAFT('Anna Lind <anna@example.com>, Bob <bob@example.com>', 'Re: Contract', 'Hi Anna, the terms are fine.'));
  const r = await tap(chatId, index, 'yes');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.state, 'sent');
  const [w] = await waitFor(async () => { const l = await watches(); return l.length ? l : null; }, { what: 'the watch for the answer' });
  assert.equal(w.kind, 'mail');
  assert.equal(w.auto, 'noreply');
  assert.equal(w.name, 'Answer from Anna Lind');
  assert.equal(w.what, 'Mail from anna@example.com "Contract"');
  assert.ok(Math.abs(Date.parse(w.until) - (Date.now() + 3 * 864e5)) < 60e3, w.until);
  assert.equal(w.every, 15);
  const read = reads().at(-1);
  assert.match(read.args.query, /^from:\(anna@example\.com\) subject:\(Contract\) after:\d+$/);
  assert.equal(read.account, 'ca_gmail', 'the answer is looked for in the account the mail went from');
  await clearWatches();
});

test('a subject with quotes or brackets is watched by the sender alone', async () => {
  const { chatId, index } = await lookWith(DRAFT('Bea <bea@example.com>', 'The "Q3" plan (draft)', 'Hello Bea.'));
  assert.equal((await tap(chatId, index, 'yes')).status, 200);
  const [w] = await waitFor(async () => { const l = await watches(); return l.length ? l : null; }, { what: 'the watch' });
  assert.equal(w.what, 'Mail from bea@example.com');
  await clearWatches();
});

test('a send that failed, and Not now, set no watch', async () => {
  fails.GMAIL_SEND_EMAIL = 'Gmail refused it';
  const a = await lookWith(DRAFT('Cy <cy@example.com>', 'Failing', 'Hello Cy.'));
  assert.equal((await tap(a.chatId, a.index, 'yes')).data.state, 'failed');
  delete fails.GMAIL_SEND_EMAIL;
  const b = await lookWith(DRAFT('Dee <dee@example.com>', 'Not now', 'Hello Dee.'));
  assert.equal((await tap(b.chatId, b.index, 'no')).data.state, 'declined');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(await watches(), []);
});

test('the chip is the Chief\'s own watch: stopping it ends it and makes no item for the next look', async () => {
  const { chatId, index } = await lookWith(DRAFT('Eve <eve@example.com>', 'Stopped', 'Hello Eve.'));
  assert.equal((await tap(chatId, index, 'yes')).status, 200);
  const [w] = await waitFor(async () => { const l = await watches(); return l.length ? l : null; }, { what: 'the watch' });
  assert.equal((await srv.api(`/chief/watches/${w.id}`, { method: 'DELETE' })).status, 200);
  assert.deepEqual(await watches(), []);
  assert.deepEqual((json('no-reply.json').items || []).map((i) => i.who), ['Bob'], 'only the one the test put there; stopping made none');
});

test('a mail that went out twice is watched once; the Chief\'s own watch limit is not used by botdot\'s', async () => {
  const a = await lookWith(DRAFT('Fay <fay@example.com>', 'Twice', 'First.'));
  assert.equal((await tap(a.chatId, a.index, 'yes')).status, 200);
  await waitFor(async () => (await watches()).length === 1, { what: 'the first watch' });
  const b = await lookWith(DRAFT('Fay <fay@example.com>', 'Twice', 'Second.'));
  assert.equal((await tap(b.chatId, b.index, 'yes')).status, 200);
  await waitFor(async () => (await watches()).length === 1 && (await watches())[0].createdAt > a.at, { what: 'the newer watch' }).catch(() => {});
  assert.equal((await watches()).length, 1);
  // The Chief may still set ten of its own.
  for (let i = 0; i < 10; i++) {
    const r = await srv.api('/chief/watches', { method: 'POST', body: { name: `own ${i}`, from: `own${i}@example.com`, then: 'Tell the owner' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  assert.equal((await srv.api('/chief/watches', { method: 'POST', body: { name: 'too many', from: 'x@example.com', then: 'y' } })).status, 400);
  await clearWatches();
});
