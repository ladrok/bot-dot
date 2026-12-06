// The "Remember these" card (#1921, ADR 290) through the real server, the stand-in for Claude and the stand-in
// connected app: the meet look's [[facts]] block becomes `facts` on its message, the answer buttons for its three
// proposals stay, and the owner's tap on the card saves the lines kept as shared notes with source "outside" (no model),
// once. Not now saves nothing. Which line, which message and whose tap are refused as they should be.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, fakeConnectedApp, waitFor } = require('./helpers');

let app, srv;
before(async () => {
  app = await fakeConnectedApp({ connected: ['gmail'] });
  srv = await startServer({ env: { ...app.env, BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await app.connect(srv);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); app.close(); });

const FACTS = ['Works with Anna Nowak on the Qwotz launch', 'Pays the studio rent on the 5th', 'Flies to Lisbon every month', 'Reports to Marek Zieliński', 'Coaches a youth football team on Saturdays'];
const MEET = (lines = FACTS) => `Here is what 30 days of your mail show.\n- Qwotz comes back most (mail of 3 Nov).\n\n[[facts]]\n${lines.join('\n')}\n[[/facts]]\n\nProposals: 1. Track the studio rent.\n[[choices: Do 1 | Do 2 | Do 3 | Not now]]`;
const meet = async (reply = MEET()) => {
  srv.reply(reply);
  const r = (await srv.api('/chief/look', { method: 'POST', body: { kind: 'meet' } })).data;
  assert.deepEqual([r.looked, r.posted, r.kind], [true, true, 'meet']);
  const chat = (await srv.api(`/chief/chats/${r.chatId}`)).data;
  return { chatId: r.chatId, chat, index: chat.messages.length - 1, m: chat.messages.at(-1) };
};
const route = (c, body, method = 'POST') => srv.api(`/chief/chats/${c.chatId}/messages/${c.index}/facts`, { method, body });
const shared = async () => (await srv.api('/memory/shared')).data.memory;
const fromMail = async () => (await shared()).filter((n) => n.topic === 'from your mail');
const messageOf = async (c) => (await srv.api(`/chief/chats/${c.chatId}`)).data.messages[c.index];

test('the server announces the card', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('facts-card'));
});

test('the meet look is told about the block, and its message keeps the facts apart from the text and the answer buttons under them', async () => {
  const c = await meet();
  const rec = srv.runs().filter((x) => x.args.includes('🧭 Chief of Staff · look')).at(-1);
  assert.match(rec.system, /\[\[facts\]\][^]*\[\[\/facts\]\]/);
  assert.match(rec.system, /up to 8 facts/);
  assert.deepEqual(c.m.facts, { lines: FACTS, state: 'open' });
  assert.doesNotMatch(c.m.text, /\[\[facts|Pays the studio rent/, 'the lines are no part of the text');
  assert.match(c.m.text, /Qwotz comes back most/);
  assert.deepEqual(c.m.choices, ['Do 1', 'Do 2', 'Do 3', 'Not now'], 'the answer buttons of the three proposals stay');
  assert.deepEqual(await fromMail(), [], 'nothing is saved by the look');
});

test('a plain look (not the meet) takes no such block', async () => {
  srv.reply('Your report is due.\n[[facts]]\nA fact nobody asked for\n[[/facts]]');
  const r = (await srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } })).data;
  const chat = (await srv.api(`/chief/chats/${r.chatId}`)).data;
  assert.equal(chat.messages.at(-1).facts, undefined);
});

test('striking two of five lines and tapping Remember these saves three shared notes from the mail, once, and says how many', async () => {
  const c = await meet();
  const turns = srv.runs().length;
  const r = await route(c, { action: 'remember', keep: [0, 2, 4] });
  assert.deepEqual([r.status, r.data.ok, r.data.state, r.data.saved], [200, true, 'saved', 3], JSON.stringify(r.data));
  assert.equal(srv.runs().length, turns, 'no model saved them, and the Chief was not told');
  const notes = (await fromMail()).filter((n) => FACTS.includes(n.text));
  assert.deepEqual(notes.map((n) => n.text).sort(), [FACTS[0], FACTS[2], FACTS[4]].sort());
  assert.ok(notes.every((n) => n.source === 'outside' && n.topic === 'from your mail'), 'read from the mail, never what the owner said');
  assert.deepEqual((await messageOf(c)).facts, { lines: FACTS, state: 'saved', kept: [0, 2, 4], saved: 3, already: 0, told: false });
  assert.deepEqual((await messageOf(c)).choices, ['Do 1', 'Do 2', 'Do 3', 'Not now'], 'the proposals still have their buttons');

  // The same tap again, or the same on another app, saves each fact once.
  const again = await route(c, { action: 'remember', keep: [0, 1, 2, 3, 4] });
  assert.deepEqual([again.status, again.data.state, again.data.saved], [200, 'saved', 3]);
  assert.equal((await fromMail()).filter((n) => FACTS.includes(n.text)).length, 3);
  await route(c, { action: 'dismiss' });
  assert.equal((await messageOf(c)).facts.state, 'saved', 'a card that was answered stays as it was');

  const onDisk = fs.readdirSync(path.join(srv.data, 'chief')).map((n) => fs.readFileSync(path.join(srv.data, 'chief', n), 'utf8')).find((t) => t.includes(FACTS[4]));
  assert.match(onDisk, /"state": ?"saved"/, 'kept with the message, so that a reload and another app agree');
});

test('a fact that is already a note is not saved twice', async () => {
  await srv.api('/memory/notes', { method: 'POST', body: { owner: '_shared', text: 'Reports to Marek Zieliński.' } });
  const before = (await shared()).length;
  const c = await meet(MEET(['Reports to Marek Zieliński', 'Owns a red bicycle']));
  const r = await route(c, { action: 'remember', keep: [0, 1] });
  assert.deepEqual([r.data.saved, r.data.already], [1, 1]);
  assert.equal((await shared()).length, before + 1);
  assert.deepEqual((await messageOf(c)).facts.already, 1);
});

test('Not now saves nothing, and the card is gone for every app', async () => {
  const c = await meet(MEET(['A fact the owner does not want', 'Another one']));
  const before = (await shared()).length;
  const r = await route(c, { action: 'dismiss' });
  assert.deepEqual([r.status, r.data.state], [200, 'dismissed']);
  assert.equal((await shared()).length, before);
  assert.equal((await messageOf(c)).facts.state, 'dismissed');
  const late = await route(c, { action: 'remember', keep: [0] });
  assert.equal(late.status, 409, 'an app that still shows the card is told it was put away');
  assert.equal((await shared()).length, before);
});

test('the route refuses a message without a block, a line the card does not have, and the Chief', async () => {
  const plain = await (async () => {
    srv.reply('Your invoice is due.');
    const r = (await srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } })).data;
    const chat = (await srv.api(`/chief/chats/${r.chatId}`)).data;
    return { chatId: r.chatId, index: chat.messages.length - 1 };
  })();
  assert.equal((await route(plain, { action: 'remember', keep: [0] })).status, 400);
  assert.equal((await route(plain, { action: 'dismiss' })).status, 400);
  const c = await meet(MEET(['One', 'Two']));
  const before = (await shared()).length;
  for (const keep of [[2], [-1], [0, 5], [1.5], ['0'], [], null, 'all']) {
    assert.equal((await route(c, { action: 'remember', keep })).status, 400, `keep ${JSON.stringify(keep)}`);
  }
  assert.equal((await route(c, { action: 'save', keep: [0] })).status, 400, 'an action it does not know');
  assert.equal((await route({ ...c, index: 99 }, { action: 'remember', keep: [0] })).status, 400);
  assert.equal((await srv.api('/chief/chats/nope/messages/0/facts', { method: 'POST', body: { action: 'dismiss' } })).status, 404);
  assert.equal((await srv.asChief(`/chief/chats/${c.chatId}/messages/${c.index}/facts`, { method: 'POST', body: { action: 'remember', keep: [0] } })).status, 403, 'only the owner taps');
  assert.equal((await shared()).length, before, 'nothing was saved by any of them');
  assert.equal((await messageOf(c)).facts.state, 'open');
});

test('the Chief is told what the owner did with the card when they next write', async () => {
  const c = await meet(MEET(['The owner dislikes mornings', 'The owner loves tea']));
  await route(c, { action: 'remember', keep: [1] });
  srv.reply('Noted.');
  await srv.api(`/chief/chats/${c.chatId}/messages`, { method: 'POST', body: { text: 'Do 1' } });
  await waitFor(async () => { const x = (await srv.api(`/chief/chats/${c.chatId}`)).data; return !x.busy && !x.messages.at(-1).pending ? x : null; }, { what: 'the Chief to reply' });
  const turn = srv.runs().at(-1);
  assert.match(turn.stdin, /The owner tapped "Remember these": 1 saved \(The owner loves tea\)/);
  assert.match(turn.stdin, /- The owner dislikes mornings/);
});
