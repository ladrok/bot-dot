// A card waiting in the build queue says so (#1880): the project hands each card in the line its `queued` (how many builds
// are before it), and the server announces it as `card-queue`. Builds run one at a time, so the second card waits.
const fs = require('fs');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, writeData, waitFor } = require('./helpers');

let srv;
before(async () => {
  srv = await startServer({ env: { BOT_DOT_CARDS_EVERY_MS: '600000' } });
  await srv.api('/company', { method: 'POST', body: { start: 'fernhill.app' } });
  const co = (await srv.api('/company')).data.company;
  writeData(path.join(srv.data, 'company.json'), { ...co, phase: 'running', startedAt: new Date().toISOString() });
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); });

const isBuild = (x) => x.args.includes('🧭 Chief of Staff · card');
const cardsNow = async () => (await srv.api('/company')).data.company.cards;

test('features name card-queue', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('card-queue'));
});

test('the card behind a build under way is handed `queued`, and none once it builds', async () => {
  fs.writeFileSync(path.join(srv.out, 'card-questions.txt'), JSON.stringify({ title: 'Card', questions: [] }));
  srv.reply('```card\n{"title":"Card","show":"number","value":"1","how":"Read it."}\n```');
  srv.hold();
  const first = (await srv.api('/company/cards', { method: 'POST', body: { ask: 'First card' } })).data.cards.at(-1).id;
  const run = await srv.nextRun(isBuild, 'the first build');
  const second = (await srv.api('/company/cards', { method: 'POST', body: { ask: 'Second card' } })).data.cards.at(-1).id;
  const waiting = await waitFor(async () => { const c = (await cardsNow()).find((x) => x.id === second); return c.queued !== undefined ? c : null; }, { what: 'the second card in the line' });
  assert.equal(waiting.queued, 1, 'one build is before it');
  assert.equal((await cardsNow()).find((x) => x.id === first).queued, undefined, 'the build under way is in no line');
  srv.unhold();
  srv.release(run);
  const run2 = await srv.nextRun(isBuild, 'the second build');
  srv.release(run2);
  await waitFor(async () => (await cardsNow()).every((c) => c.state === 'ready' && c.queued === undefined), { what: 'both cards built' });
});
