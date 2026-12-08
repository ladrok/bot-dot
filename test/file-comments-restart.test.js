// Comments that were sent and a restart cut off (ADR 329, ADR 140): when the run carries on, they stay sent for it and
// are drafts again when it ends without answering them; when it does not carry on, they are drafts at once.
process.env.BOT_DOT_RESTART_CARRY_ON = 'on';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, restartServer, readData, makeBot, waitFor, self } = require('./helpers');

const FILE = 'reports/qa.md';
const isRunOf = (bot) => (x) => x.args.includes(`${bot.emoji} ${bot.name}`);
const states = async (srv, bot) => (await srv.api(`/bots/${bot.id}/file-comments?path=${FILE}`)).data.comments.map((c) => c.state);
async function sendOne(srv, bot) {
  srv.hold();
  const add = (text) => srv.api(`/bots/${bot.id}/file-comments`, { method: 'POST', body: { path: FILE, quote: 'Karta zatwierdzenia.', before: '', after: '', text } });
  const first = (await add('Dopisz komputer.')).data;
  const second = (await add('Zmień ton.')).data;
  const sent = await srv.api(`/bots/${bot.id}/file-comments/send`, { method: 'POST', body: { path: FILE } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  await srv.nextRun((x) => isRunOf(bot)(x) && x.stdin.includes(`[${first.id}]`), 'the run of the comments');
  return { first, second };
}

test('a restart cuts the run off and it carries on: the comments stay sent for it, and come back when it ends without them', async () => {
  let srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Writer', emoji: '✍️' });
    const { first, second } = await sendOne(srv, bot);
    srv = await restartServer(srv);
    const rec = await srv.nextRun((x) => isRunOf(bot)(x) && /was cut off because botdot was restarted/.test(x.stdin), 'the run that carries on');
    assert.deepEqual(await states(srv, bot), ['sent', 'sent'], 'the run that carries on has them to answer');
    assert.equal((await self(srv, rec.self.env.RUN_TOKEN, 'file-comment', { id: first.id, reply: 'Gotowe.' })).data.ok, true);
    srv.release(rec);
    await waitFor(async () => (await states(srv, bot)).includes('draft'), { what: 'the comment it did not answer to come back' });
    const now = (await srv.api(`/bots/${bot.id}/file-comments?path=${FILE}`)).data.comments;
    assert.deepEqual(now.map((c) => [c.id, c.state]), [[first.id, 'done'], [second.id, 'draft']]);
  } finally { srv.unhold(); await srv.stop(); }
});

test('a run a restart cut off that does not carry on gives its comments back at once', async () => {
  let srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Sleeper', emoji: '😴' });
    await sendOne(srv, bot);
    assert.deepEqual(await states(srv, bot), ['sent', 'sent']);
    srv = await restartServer(srv, (data) => {
      fs.writeFileSync(path.join(data, 'scheduler.json'), JSON.stringify({ ...readData(data, 'scheduler.json'), lookedAt: new Date(Date.now() - 2 * 3600_000).toISOString() }));
    });
    await waitFor(async () => (await states(srv, bot)).every((s) => s === 'draft'), { what: 'the comments to be drafts again' });
  } finally { srv.unhold(); await srv.stop(); }
});
