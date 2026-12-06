// A card's questions reach the owner (#1885) on a real botdot with the stand-in Claude: the Chief's and a bot's add/change
// tools wait for the questions and return them; the project's overview carries them as an asks row; and only the owner
// answers (ADR 123).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, writeData, heldRun, self, waitFor } = require('./helpers');

let srv; let a; let pid;
const questions = (qs) => fs.writeFileSync(path.join(srv.out, 'card-questions.txt'), JSON.stringify({ title: 'Open PRs', questions: qs, apps: [] }));
before(async () => {
  srv = await startServer();
  a = await makeBot(srv, { name: 'Board Lead', emoji: '📣' });
  assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'Quotes for builders' } })).status, 201);
  const c = (await srv.api('/company')).data.company;
  pid = c.id;
  writeData(path.join(srv.data, 'company.json'), { ...c, name: 'Quotz', phase: 'running', startedAt: new Date().toISOString(), teams: [{ id: 't1', name: 'Dev', bots: [a.id], lead: a.id }] });
});
after(() => { srv.unhold(); return srv.stop(); });
const overview = async () => (await srv.api(`/company/overview?project=${pid}`)).data;

test('the server announces card-asks-in-needs', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('card-asks-in-needs'));
});

test("the Chief's add waits for the questions and returns them with their choices and the card's id", async () => {
  questions([{ q: 'Which repository?', choices: ['acme/api', 'acme/web'] }]);
  const r = await srv.asChief('/company/cards?brief=1', { method: 'POST', body: { ask: 'Open PRs' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.text.match(/^Added card (\w+)/)[1];
  assert.match(r.data.text, /"Which repository\?" \(acme\/api \/ acme\/web\)/);
  assert.match(r.data.text, new RegExp(`by its id ${id}`));
  // It is not a to-do of a later turn: the questions are on the card already.
  const card = (await srv.api('/company')).data.company.cards.find((c) => c.id === id);
  assert.deepEqual(card.questions, [{ q: 'Which repository?', choices: ['acme/api', 'acme/web'] }]);
  // And one asks row of the project's overview, for Needs you.
  const row = (await overview()).blockers.find((x) => x.id === `card:${id}`);
  assert.deepEqual([row.cardId, row.name, row.state, row.text, row.choices], [id, 'Open PRs', 'asks', 'Which repository?', ['acme/api', 'acme/web']]);
  assert.ok(row.at);
  // The Chief cannot answer for the owner; the owner does, and the row goes.
  assert.equal((await srv.asChief(`/company/cards/${id}/answer`, { method: 'POST', body: { text: 'acme/api' } })).status, 403);
  assert.equal((await srv.api(`/company/cards/${id}/answer`, { method: 'POST', body: { text: 'acme/api' } })).status, 200);
  assert.equal((await overview()).blockers.some((x) => x.id === `card:${id}`), false);
});

test('with no question the add says it is built at once, and no row is made', async () => {
  questions([]);
  const r = await srv.asChief('/company/cards?brief=1', { method: 'POST', body: { ask: 'Customer calls this week' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.match(r.data.text, /It has no question: the Chief builds it at once/);
  const id = r.data.text.match(/^Added card (\w+)/)[1];
  assert.equal((await overview()).blockers.some((x) => x.id === `card:${id}`), false);
});

test("the Chief's change waits for the questions about the change", async () => {
  questions([{ q: 'Which label?', choices: ['bug'] }]);
  const made = await srv.asChief('/company/cards?brief=1', { method: 'POST', body: { ask: 'Issues of acme/api' } });
  const id = made.data.text.match(/^Added card (\w+)/)[1];
  await srv.api(`/company/cards/${id}/answer`, { method: 'POST', body: { text: 'bug' } });
  questions([{ q: 'Which period?', choices: ['week', 'month'] }]);
  const r = await srv.asChief(`/company/cards/${id}?brief=1`, { method: 'PUT', body: { ask: 'only this period' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.text, /^Changing card /);
  assert.match(r.data.text, /"Which period\?" \(week \/ month\)/);
  // textSize alone asks nothing and says nothing of questions.
  const sized = await srv.asChief(`/company/cards/${id}?brief=1`, { method: 'PUT', body: { textSize: 1.5 } });
  assert.doesNotMatch(sized.data.text, /question/);
});

test('the owner\'s own New card does not wait: the apps get the project at once', async () => {
  questions([{ q: 'Which?', choices: [] }]);
  const r = await srv.api('/company/cards', { method: 'POST', body: { ask: 'Another card' } });
  assert.equal(r.status, 201);
  assert.ok(Array.isArray(r.data.cards), 'the project, not a line');
});

test("a bot's add names the questions, so its reply asks the owner", async () => {
  questions([{ q: 'Which board?', choices: ['Kanban'] }]);
  const { token } = await heldRun(srv, a, 'Put the open PRs of kordal/buildr on the board');
  const r = (await self(srv, token, 'cards', { action: 'add', ask: 'Open PRs of kordal/buildr' })).data;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(r.text, /"Which board\?" \(Kanban\)/);
  const id = r.text.match(/^Added card (\w+)/)[1];
  assert.match(r.text, new RegExp(`by its id ${id}`));
  const c = await waitFor(async () => (await overview()).blockers.find((x) => x.id === `card:${id}`), { what: 'its row' });
  assert.equal(c.text, 'Which board?');
  srv.unhold();
});

// The Project Manager is told the board as the owner sees it: Needs you holds the card's question, by the real snapshot
// path of lib/project-manager.js (a project update's snapshot leaves the card rows out; this one does not).
test("the Chief in the project's chat is told a card's question under Needs you", async () => {
  questions([{ q: 'Which quarter?', choices: ['Q1', 'Q2'] }]);
  const r = await srv.asChief('/company/cards?brief=1', { method: 'POST', body: { ask: 'Quarterly revenue' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const chat = (await srv.api('/company/chief-chat', { method: 'POST' })).data.chatId;
  const sent = await srv.api(`/chief/chats/${chat}/messages`, { method: 'POST', body: { text: 'What waits for me?' } });
  assert.ok(sent.status < 300, JSON.stringify(sent.data));
  const turn = await srv.nextRun((x) => x.stdin.includes('What waits for me?'), "the Chief's turn");
  assert.match(turn.stdin, /Needs you tile: [^\n]*\n(?:- [^\n]*\n)*- Open PRs \(asks[^\n]*\): Which quarter\?/);
});
