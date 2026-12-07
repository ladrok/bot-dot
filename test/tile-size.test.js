// The owner resizes a tile (ADR 323): PUT /api/dashboard/tiles/:id/size { size } sets one of the four sizes a tile has,
// at once and with no approval. The owner's alone; an unknown size is refused; the size stays after the Board is read
// again, and the Home page and the Board's page draw the same one. The web page's part: test/tile-size-web.test.js.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('./helpers');

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.stop());

const tileOf = async (id) => (await srv.api('/dashboard')).data.tiles.find((t) => t.id === id);

test('the features say tile-size', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('tile-size'));
});

test('the owner sets each of the four sizes at once, and the Board keeps it when it is read again', async () => {
  const tile = (await srv.api('/dashboard/tiles', { method: 'POST', body: { kind: 'note', title: 'Mailbox', size: 'wide' } })).data;
  for (const size of ['small', 'wide', 'big', 'row']) {
    const r = await srv.api(`/dashboard/tiles/${tile.id}/size`, { method: 'PUT', body: { size } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.size, size);
    assert.equal(r.data.wide, size !== 'small', 'wide is for apps of before: everything but small');
    assert.equal((await tileOf(tile.id)).size, size, 'kept: the next read has it');
  }
});

test('an unknown size is refused and the tile keeps its own', async () => {
  const tile = (await srv.api('/dashboard/tiles', { method: 'POST', body: { kind: 'note', title: 'Notes', size: 'big' } })).data;
  for (const size of ['huge', '', 3, null, undefined]) {
    const r = await srv.api(`/dashboard/tiles/${tile.id}/size`, { method: 'PUT', body: size === undefined ? {} : { size } });
    assert.equal(r.status, 400, `${JSON.stringify(size)}: ${JSON.stringify(r.data)}`);
    assert.match(r.data.error, /size is one of small, wide, big, row/);
  }
  assert.equal((await tileOf(tile.id)).size, 'big');
});

test('only the owner resizes, and only a tile that is there', async () => {
  const tile = (await srv.api('/dashboard/tiles', { method: 'POST', body: { kind: 'note', title: 'Chief cannot' } })).data;
  assert.equal((await srv.asChief(`/dashboard/tiles/${tile.id}/size`, { method: 'PUT', body: { size: 'row' } })).status, 403);
  assert.equal((await tileOf(tile.id)).size, 'small');
  assert.equal((await srv.api('/dashboard/tiles/nope/size', { method: 'PUT', body: { size: 'row' } })).status, 404);
});

test('a resize needs no approval: a tile with a script that waits for the owner can be resized, and its yes keeps the owner\'s size', async () => {
  const { makeBot } = require('./helpers');
  const bot = await makeBot(srv, { name: 'Sizer' });
  const base = { kind: 'value', title: 'Load', bot: bot.id, every: 60, read: { type: 'script', script: 'echo 1' } };
  const made = (await srv.asChief('/dashboard/tiles', { method: 'POST', body: { ...base, size: 'small' } })).data;
  assert.equal((await tileOf(made.id))?.approved ?? made.approved, false, 'the Chief\'s script waits');
  const r = await srv.api(`/dashboard/tiles/${made.id}/size`, { method: 'PUT', body: { size: 'row' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.size, 'row');
  assert.equal(r.data.approved, false, 'the size is no approval of the script');
});

test('a change that waits beside an approved tile does not take the owner\'s size back', async () => {
  const bot = await makeBot2();
  const base = { kind: 'value', title: 'Disk', bot: bot.id, every: 60, read: { type: 'script', script: 'echo 1' } };
  const made = (await srv.api('/dashboard/tiles', { method: 'POST', body: { ...base, size: 'small' } })).data;
  assert.equal(made.approved, true);
  const proposed = (await srv.asChief(`/dashboard/tiles/${made.id}`, { method: 'PUT', body: { ...base, read: { type: 'script', script: 'echo 2' }, size: 'wide' } })).data;
  assert.ok(proposed, 'the Chief proposed a change');
  await srv.api(`/dashboard/tiles/${made.id}/size`, { method: 'PUT', body: { size: 'big' } });
  assert.equal((await tileOf(made.id)).size, 'big');
  const yes = await srv.api(`/dashboard/tiles/${made.id}/approve`, { method: 'POST', body: { approve: true } });
  assert.equal(yes.status, 200, JSON.stringify(yes.data));
  assert.equal((await tileOf(made.id)).size, 'big', 'its yes keeps the size the owner chose');
});

async function makeBot2() { return require('./helpers').makeBot(srv, { name: 'Sizer two' }); }
