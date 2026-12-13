// Count the work done by real requests, independent of disk speed and CPU load.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, makeBot, seedRuns } = require('./helpers');

test('search and read reports only read the requested chat, once per change', async t => {
  const first = await startServer();
  const a = await makeBot(first, { name: 'Apple' });
  const b = await makeBot(first, { name: 'Banana' });
  await first.stop();
  seedRuns(first, a, [{}]);
  seedRuns(first, b, [{ times: 10 }]);
  const probe = path.join(first.dir, 'reads.cjs');
  const log = path.join(first.dir, 'reads.log');
  fs.writeFileSync(probe, `
    const fs = require('node:fs');
    const read = require(${JSON.stringify(require.resolve('../lib/read'))});
    const count = read.unreadOf, load = fs.readFileSync;
    const record = value => fs.appendFileSync(${JSON.stringify(log)}, value + '\\n');
    read.unreadOf = (list, at) => {
      if (list[0]?.botId) record(list[0].botId);
      return count(list, at);
    };
    fs.readFileSync = function(file, ...args) {
      if (String(file).includes('/chief/') && String(file).endsWith('.json')) record('chat');
      return load.call(this, file, ...args);
    };
  `);
  const srv = await startServer({ dir: first.dir, env: { NODE_OPTIONS: '--require=' + JSON.stringify(probe) } });
  t.after(() => srv.stop());
  const report = chat => srv.api('/read', { method: 'POST', body: { chat, app: 'web' } });
  const clear = () => fs.writeFileSync(log, '');
  const work = () => fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean);
  await t.test('one bot', async () => {
    clear();
    assert.equal((await report('bot:' + a.id)).status, 200);
    assert.deepEqual(work(), [a.id]);
  });
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  for (const word of ['one', 'two']) {
    srv.reply('Orchard ' + word);
    await srv.api('/chief/chats/' + chat.id + '/messages', { method: 'POST', body: { text: 'Orchard ' + word } });
    await require('./helpers').waitFor(async () => (await srv.api('/search?q=orchard')).data.length === (word === 'one' ? 1 : 2));
  }
  await t.test('one title for two hits', async () => {
    clear();
    assert.equal((await srv.api('/search?q=orchard')).data.length, 2);
    assert.ok(work().length <= 1, JSON.stringify(work()));
  });
  await t.test('unchanged Chief chat', async () => {
    await report('chief:' + chat.id);
    clear();
    assert.equal((await report('chief:' + chat.id)).status, 200);
    assert.deepEqual(work(), []);
  });
});
