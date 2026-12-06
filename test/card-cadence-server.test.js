// A card's own rhythm and the refresh tools on a real botdot (#1886, ADR 285): every card says its `every`, the owner's
// look (GET /api/company, GET /api/company/overview) reads the cards older than their period and nobody else's does, and
// the Chief and a bot may refresh a card, at most once an hour and never while it asks or builds.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, writeData, heldRun, self, waitFor } = require('./helpers');

let srv; let a; let pid;
const isBuild = (x) => x.args.includes('🧭 Chief of Staff · card');
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
before(async () => {
  srv = await startServer();
  a = await makeBot(srv, { name: 'Board Lead', emoji: '📣' });
  assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'Quotes for builders' } })).status, 201);
  const c = (await srv.asChief('/company')).data.company; // the Chief's read is no look
  pid = c.id;
  writeData(path.join(srv.data, 'company.json'), { ...c, name: 'Quotz', phase: 'running', startedAt: new Date().toISOString(), teams: [{ id: 't1', name: 'Dev', bots: [a.id], lead: a.id }] });
  fs.writeFileSync(path.join(srv.out, 'card-questions.txt'), JSON.stringify({ title: 'Card', questions: [] }));
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); });

// The cards of the project as the file holds them: built once, `age` ago.
const put = (cards) => writeData(path.join(srv.data, 'project-cards.json'), { [pid]: cards.map((c, i) => ({ id: `k${i + 1}`, ask: c.title, state: 'ready', at: ago(30 * DAY), how: 'Read it.', body: { show: 'number', value: '5' }, readAt: ago(c.age), triedAt: ago(c.age), ...c })) });
const cardNow = async (id) => (await srv.asChief('/company')).data.company.cards.find((c) => c.id === id);
const seenFile = () => { try { return JSON.parse(fs.readFileSync(path.join(srv.data, 'project-seen.json'), 'utf8')); } catch { return {}; } };

test('the server announces card-cadence, and every card has an `every`, a day unless it says otherwise', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('card-cadence'));
  put([{ title: 'Daily', age: 1000 }, { title: 'Weekly', age: 1000, every: 'week' }]);
  const cards = (await srv.asChief('/company')).data.company.cards;
  assert.deepEqual(cards.map((c) => c.every), ['day', 'week']);
});

test("a read by the Chief or a bot is no look: the cards are not read again; the owner's is", async () => {
  srv.hold();
  put([{ title: 'Open bugs', age: 3 * DAY }, { title: 'Weekly revenue', age: 3 * DAY, every: 'week' }, { title: 'Only when asked', age: 30 * DAY, every: 'manual' }]);
  await srv.asChief('/company');
  await srv.asChief('/company/list');
  await srv.asChief('/company/cards');
  const { token } = await heldRun(srv, a, 'Look at the board');
  await self(srv, token, 'cards', { action: 'list' });
  await new Promise((r) => setTimeout(r, 400));
  assert.equal((await cardNow('k1')).state, 'ready', 'not read for the Chief or a bot');
  assert.equal(seenFile()[pid], undefined, 'no look recorded');
  // The owner opens the project: the one older than its day is read at once; the weekly and the manual one are not.
  assert.equal((await srv.api(`/company?project=${pid}`)).status, 200);
  await srv.nextRun(isBuild, 'the build of the card a day old');
  assert.equal((await cardNow('k1')).state, 'building');
  assert.equal((await cardNow('k2')).state, 'ready');
  assert.equal((await cardNow('k3')).state, 'ready');
  assert.ok(Date.now() - Date.parse(seenFile()[pid]) < 60_000, 'the look is recorded');
  srv.unhold();
  await waitFor(async () => (await cardNow('k1')).state !== 'building', { what: 'the build to end' });
});

test("the owner's overview poll is a look too, and a card older than its week is read then", async () => {
  srv.hold();
  fs.rmSync(path.join(srv.data, 'project-seen.json'), { force: true });
  put([{ title: 'Weekly revenue', age: 8 * DAY, every: 'week' }]);
  assert.equal((await srv.asChief(`/company/overview?project=${pid}`)).status, 403, 'the overview is the owner\'s alone');
  assert.equal((await srv.api(`/company/overview?project=${pid}`)).status, 200);
  await srv.nextRun(isBuild, 'the build of the weekly card');
  assert.equal((await cardNow('k1')).state, 'building');
  srv.unhold();
  await waitFor(async () => (await cardNow('k1')).state !== 'building', { what: 'the build to end' });
});

test('the owner sets the period from the card; an unknown one is refused; the Chief sets it too', async () => {
  put([{ title: 'Open bugs', age: 1000 }]);
  let r = await srv.api('/company/cards/k1', { method: 'PUT', body: { every: 'month' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.cards[0].every, 'month');
  assert.equal(r.data.cards[0].state, 'ready', 'only the period changed: no new questions, no build');
  r = await srv.api('/company/cards/k1', { method: 'PUT', body: { every: 'hour' } });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /every is one of day, week, month, manual/);
  r = await srv.asChief('/company/cards/k1?brief=1', { method: 'PUT', body: { every: 'week' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.text, /^Now card k1 .*updates weekly/);
  assert.equal((await cardNow('k1')).every, 'week');
  const line = (await srv.asChief('/company/cards')).data.text;
  assert.match(line, /updates weekly/);
});

test("a Change that also sets the period is closed back to the old period too: Close restores what the card was", async () => {
  put([{ title: 'Open bugs', age: 1000, every: 'week' }]);
  let r = await srv.api('/company/cards/k1', { method: 'PUT', body: { ask: 'Open bugs in acme/api', every: 'month' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.cards[0].every, 'month', 'the new rhythm shows while the change is open');
  r = await srv.api('/company/cards/k1/cancel', { method: 'POST' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.cards[0].every, 'week', 'closed: the old rhythm is back with the old ask');
  assert.equal(r.data.cards[0].ask, 'Open bugs');
});

test("the Chief refreshes a card by its title or id: built now, then not again within the hour, and not while it asks", async () => {
  srv.hold();
  put([{ title: 'Open bugs', age: 2 * 60 * 60 * 1000, every: 'manual' }, { title: 'Asks', age: 2 * 60 * 60 * 1000, state: 'asking', questions: [{ q: 'Which?', choices: [] }], answers: [], body: undefined }]);
  let r = await srv.asChief('/company/cards/Open%20bugs/refresh?brief=1', { method: 'POST' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.text, /^Refreshing card k1 "Open bugs"/);
  await srv.nextRun(isBuild, 'the refresh');
  assert.equal((await cardNow('k1')).state, 'building');
  r = await srv.asChief('/company/cards/k1/refresh?brief=1', { method: 'POST' });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /being built/);
  srv.unhold();
  await waitFor(async () => (await cardNow('k1')).state !== 'building', { what: 'the refresh to end' });
  r = await srv.asChief('/company/cards/k1/refresh?brief=1', { method: 'POST' });
  assert.equal(r.status, 429, JSON.stringify(r.data));
  assert.match(r.data.error, /at most once an hour/);
  r = await srv.asChief('/company/cards/k2/refresh?brief=1', { method: 'POST' });
  assert.equal(r.status, 409);
  assert.equal(r.data.state, 'asking');
  assert.equal((await srv.asChief('/company/cards/nothing-like-it/refresh?brief=1', { method: 'POST' })).status, 404);
});

test("the owner's Refresh is not limited, and the Chief's other card writes are as before", async () => {
  put([{ title: 'Open bugs', age: 1000 }]);
  srv.hold();
  const r = await srv.api('/company/cards/k1/refresh', { method: 'POST' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(Array.isArray(r.data.company?.cards || r.data.cards), 'the project, as before');
  await srv.nextRun(isBuild, 'the owner\'s refresh a second after the last try');
  srv.unhold();
  await waitFor(async () => (await cardNow('k1')).state !== 'building', { what: 'the build to end' });
});

test('a bot refreshes a card of its project from a clean run, and is refused after the run read outside content', async () => {
  srv.hold();
  put([{ title: 'Open bugs', age: 2 * 60 * 60 * 1000 }, { title: 'Weekly revenue', age: 2 * 60 * 60 * 1000, every: 'week' }]);
  const { token, rec, run } = await heldRun(srv, a, 'The issues are closed; refresh the card');
  let r = (await self(srv, token, 'cards', { action: 'refresh', card: 'Open bugs' })).data;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(r.text, /^Refreshing card k1 "Open bugs"/);
  await srv.nextRun(isBuild, 'the bot\'s refresh');
  r = (await self(srv, token, 'cards', { action: 'refresh', card: 'k1' })).data;
  assert.equal(r.ok, false);
  assert.match(r.error, /being built/);
  // The run reads a page: from then on it refreshes nothing.
  const events = [{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'WebFetch', input: { url: 'https://example.com' } }] } }];
  fs.writeFileSync(path.join(srv.out, `events-${rec.n}.json`), JSON.stringify(events));
  const id = run.run?.id || run.id;
  await waitFor(async () => ((await srv.api(`/runs/${id}`)).data.events || []).some((e) => e.type === 'assistant' && e.message?.content?.some((c) => c.name === 'WebFetch')), { what: 'the run to have read a page' });
  r = (await self(srv, token, 'cards', { action: 'refresh', card: 'Weekly revenue' })).data;
  assert.equal(r.ok, false);
  assert.match(r.error, /read something from outside/);
  assert.equal((await cardNow('k2')).state, 'ready', 'nothing was built');
  // Its change of how often a card updates is a Change of the card's words, as its other changes are: with the period alone it is free.
  r = (await self(srv, token, 'cards', { action: 'change', card: 'k2', every: 'month' })).data;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(r.text, /^Now card k2 .*updates monthly/);
  r = (await self(srv, token, 'cards', { action: 'change', card: 'k2', every: 'hour' })).data;
  assert.equal(r.ok, false);
  assert.match(r.error, /every is one of/);
  srv.unhold();
});
