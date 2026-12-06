// A card a bot removes during its build ends that build at once, as the owner's Remove does (#1869, ADR 123): the
// bot's remove_project_card goes through the same removeCard, so the run is stopped and the one slot of card runs is
// free for the next card, not held until the run times out (LOOK_TIMEOUT_MS, 5 minutes).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, writeData, heldRun, self } = require('./helpers');

let srv; let bot;
before(async () => {
  srv = await startServer();
  bot = await makeBot(srv, { name: 'Board Lead', emoji: '📣' });
  assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'Quotes for builders' } })).status, 201);
  const c = (await srv.api('/company')).data.company;
  writeData(path.join(srv.data, 'company.json'), { ...c, name: 'Quotz', phase: 'running', startedAt: new Date().toISOString(), teams: [{ id: 't1', name: 'Dev', bots: [bot.id], lead: bot.id }] });
  fs.writeFileSync(path.join(srv.out, 'card-questions.txt'), JSON.stringify({ title: 'Card', questions: [] }));
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); });

const isBuild = (x) => x.args.includes('🧭 Chief of Staff · card');
const cardNow = async (id) => (await srv.api('/company')).data.company.cards.find((c) => c.id === id);

test('a bot that removes a card during its build ends the run, and the next card is built at once', async () => {
  const { token, run } = await heldRun(srv, bot, 'Remove the card that is being built');
  const going = (await srv.api('/company/cards', { method: 'POST', body: { ask: 'A card that is built now' } })).data.cards.at(-1).id;
  await srv.nextRun(isBuild, 'the build of the first card');
  const next = (await srv.api('/company/cards', { method: 'POST', body: { ask: 'The card behind it' } })).data.cards.at(-1).id;
  assert.equal((await cardNow(going)).state, 'building');
  const r = (await self(srv, token, 'cards', { action: 'remove', card: going })).data;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(await cardNow(going), undefined);
  // The slot was free within seconds: the next card's build starts (it is held by the stand-in Claude).
  await srv.nextRun(isBuild, "the next card's build, once the first one's run is ended");
  assert.equal((await cardNow(next)).state, 'building');
  srv.unhold();
  await srv.finished(run.run?.id || run.id);
});
