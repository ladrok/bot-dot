// Home returns to the first question that Setup posted (ADR 304, #2275).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, waitFor, makeBot, writeData } = require('./helpers');

const env = { BOT_DOT_INTERVIEW: 'on' };
async function fresh(t) {
  const srv = await startServer({ env });
  t.after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); });
  return srv;
}
const chats = async (srv) => (await srv.api('/chief')).data.chats;
const pending = async (srv) => (await chats(srv)).filter((c) => c.firstQuestion).map((c) => [c.id, c.firstQuestion]);
const setup = (srv, chiefName = '') => srv.api('/setup', { method: 'PUT', body: { chiefName, done: true } });

test('Home can find the original question after reading it, opening a newer chat and completing Setup again', async (t) => {
  const srv = await fresh(t);
  await srv.api('/settings', { method: 'PUT', body: { language: 'pl' } });
  await setup(srv, 'Alfred');
  const [{ id }] = await chats(srv);
  const { messages } = (await srv.api(`/chief/chats/${id}`)).data;
  assert.match(messages[0].text, /^Jestem Alfred, twój Szef sztabu\./);
  assert.deepEqual(messages[0].choices, ['Pomiń']);
  assert.equal((await srv.api('/read', { method: 'POST', body: { app: 'phone', chat: `chief:${id}` } })).status, 200);
  assert.equal((await chats(srv))[0].unread, 0);
  await srv.api('/chief/chats', { method: 'POST' });
  await setup(srv, 'Alfred');
  assert.deepEqual(await pending(srv), [[id, 'Czym się zajmujesz?']]);
  assert.equal((await chats(srv)).length, 2);
  srv.hold();
  srv.reply('Co zajmuje Ci najwięcej czasu?\n[[interview: ask]]');
  await srv.api(`/chief/chats/${id}/messages`, { method: 'POST', body: { text: 'Prowadzę piekarnię' } });
  assert.deepEqual(await pending(srv), [], 'an answer already sent, even while the Chief is replying');
  srv.unhold();
  await waitFor(async () => !(await srv.api(`/chief/chats/${id}`)).data.busy, { what: 'the next question' });
  assert.deepEqual(await pending(srv), []);
});

test('the first question is absent after either Skip, after the interview and in a new interview requested by chat', async (t) => {
  const srv = await fresh(t);
  await setup(srv);
  const [{ id }] = await chats(srv);
  assert.deepEqual(await pending(srv), [[id, 'What do you do?']]);
  async function send(text, reply) {
    srv.reply(reply);
    const chat = `/chief/chats/${id}`;
    assert.equal((await srv.api(`${chat}/messages`, { method: 'POST', body: { text } })).status, 201);
    await waitFor(async () => !(await srv.api(chat)).data.busy, { what: 'the Chief to reply' });
    assert.deepEqual(await pending(srv), []);
  }
  await send('Skip', 'What takes up your week?\n[[interview: ask]]');
  await send('Skip', 'Ask me to get to know you any time.');
  await setup(srv);
  assert.deepEqual(await pending(srv), []);
  await send('Get to know me', 'What do you do?\n[[interview: ask]]');
});

test('a question left unanswered for more than a week expires', async (t) => {
  const srv = await fresh(t);
  await setup(srv);
  const [{ id }] = await chats(srv);
  const file = path.join(srv.data, 'chief', `${id}.json`);
  const chat = JSON.parse(fs.readFileSync(file, 'utf8'));
  chat.messages[0].at = new Date(Date.now() - 8 * 86400e3).toISOString();
  writeData(file, chat);
  assert.deepEqual(await pending(srv), []);
});

test('deleting the pending chat takes its question off Home and never starts another interview', async (t) => {
  const srv = await fresh(t);
  await setup(srv);
  const [[id]] = await pending(srv);
  assert.equal((await srv.api(`/chief/chats/${id}`, { method: 'DELETE' })).status, 200);
  await setup(srv);
  assert.deepEqual(await chats(srv), []);
});

test('an account with a bot or with interviews switched off has no question on Home', async (t) => {
  const srv = await fresh(t);
  await setup(srv);
  await srv.stop();
  const off = await startServer({ dir: srv.dir, env: { BOT_DOT_INTERVIEW: 'off' } });
  try { assert.deepEqual(await pending(off), []); } finally { await off.stop(); }
  const again = await startServer({ dir: srv.dir, env });
  try {
    assert.equal((await pending(again)).length, 1, 'a restart keeps the one question');
    await makeBot(again);
    assert.deepEqual(await pending(again), []);
  } finally { await again.stop(); }
});
