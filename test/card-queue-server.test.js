// The card queue on a real botdot with the stand-in Claude (#1869, ADR 123): a card run that ignores SIGTERM is killed
// and the next card is built, and after a restart a card that was waiting in line, or caught mid-build, is built
// without waiting for the sweep or for STUCK_MS. The queue's logic has its own, quicker tests (card-queue.test.js).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, restartServer, writeData, readData, waitFor } = require('./helpers');
const { LOOK_ON_SIGNAL, lookLimitPasses } = require('./run-limit-helpers');

let srv;
after(async () => { if (srv) { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); } });

const cardsNow = async () => (await srv.api('/company')).data.company.cards;
const card = async (id) => (await cardsNow()).find((c) => c.id === id);
const ready = (id) => waitFor(async () => { const c = await card(id); return c.state === 'ready' ? c : null; }, { what: 'the card built' });
const isBuild = (x) => x.args.includes('🧭 Chief of Staff · card');

test('a card run that ignores SIGTERM is killed, its card fails and the next card is built', async () => {
  srv = await startServer({ env: { ...LOOK_ON_SIGNAL, BOT_DOT_CARDS_EVERY_MS: '60000', BOT_DOT_KILL_AFTER_MS: '300' } });
  await srv.api('/company', { method: 'POST', body: { start: 'fernhill.app' } });
  const co = (await srv.api('/company')).data.company;
  writeData(path.join(srv.data, 'company.json'), { ...co, phase: 'running', startedAt: new Date().toISOString() });
  fs.writeFileSync(path.join(srv.out, 'card-questions.txt'), JSON.stringify({ title: 'Card', questions: [] }));
  fs.writeFileSync(path.join(srv.out, 'ignore-term'), '');
  srv.hold();
  const hung = (await srv.api('/company/cards', { method: 'POST', body: { ask: 'A card that hangs' } })).data.cards.at(-1).id;
  await srv.nextRun(isBuild, 'the hung build');
  const next = (await srv.api('/company/cards', { method: 'POST', body: { ask: 'The next card' } })).data.cards.at(-1).id;
  assert.equal((await card(hung)).state, 'building');
  lookLimitPasses(srv); // now, not after a second or so: that ended the builds below too, before a slow stand-in had started (#2604)
  const failed = await waitFor(async () => { const c = await card(hung); return c.state === 'failed' ? c : null; }, { what: 'the hung card to fail' });
  assert.ok(failed.error);
  srv.reply('```card\n{"title":"The next card","show":"number","value":"3","how":"Read it."}\n```');
  srv.unhold();
  const built = await ready(next);
  assert.equal(built.body.value, '3');
  fs.rmSync(path.join(srv.out, 'ignore-term'), { force: true });
});

test('after a restart a card that was waiting in line and one caught mid-build are built at once', async () => {
  const pid = (await srv.api('/company')).data.company.id;
  const before = srv.runs().filter(isBuild).length;
  const at = new Date().toISOString();
  // The answer is set before the restart: botdot builds the cards that waited as it boots, and the stand-in reads its
  // answer when a run starts. Set after the restart, a slow runner's first build read the earlier test's "3".
  srv.reply('```card\n{"show":"number","value":"9","how":"Read it."}\n```');
  const base = { state: 'asking', at, answers: [], apps: [] };
  srv = await restartServer(srv, (data) => {
    const file = path.join(data, 'project-cards.json');
    const cards = fs.existsSync(file) ? readData(data, 'project-cards.json') : {};
    cards[pid] = [
      ...(cards[pid] || []),
      { ...base, id: 'aaaaaaa1', ask: 'A starter card', title: 'Starter', questions: [] },
      { ...base, id: 'aaaaaaa2', ask: 'An answered card', title: 'Answered', questions: [{ q: 'Which?', choices: [] }], answers: [{ q: 'Which?', a: 'This' }] },
      { ...base, id: 'aaaaaaa3', ask: 'A card with an open question', title: 'Open', questions: [{ q: 'Which?', choices: [] }] },
      { ...base, id: 'aaaaaaa4', ask: 'A card cut off', title: 'Cut off', state: 'building', startedAt: at, steps: 2 },
    ];
    writeData(file, cards);
  });
  for (const id of ['aaaaaaa1', 'aaaaaaa2', 'aaaaaaa4']) assert.equal((await ready(id)).body.value, '9');
  await new Promise((r) => setTimeout(r, 300));
  const open = await card('aaaaaaa3');
  assert.equal(open.state, 'asking', 'a card that waits for the owner is not built');
  assert.equal(srv.runs().filter(isBuild).length - before, 3);
});
