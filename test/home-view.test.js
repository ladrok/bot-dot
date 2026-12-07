// A tile's own view on Home (home-view): `home`, blocks that only show, checked and filled in like its face
// (lib/tile-blocks.js), set by the Chief with update_tile and read back in the tile's look; and the owner's ask
// from Home says "on Home", so the Chief changes that view and not the Board's face.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const blocks = require('../lib/tile-blocks');
const { changeAsk } = require('../lib/tile-change');
const { startServer, makeBot, waitFor } = require('./helpers');

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.stop());

const tile = (fields = {}) => ({ id: 't1', kind: 'custom', read: { type: 'http' }, actions: { go: { type: 'http' } }, ...fields });

test('home holds blocks that only show, filled in from the same data as the face', () => {
  const t = tile();
  Object.assign(t, blocks.check({ face: [{ type: 'kpi', bind: 'value.users' }, { type: 'kpi', bind: 'value.errors' }], home: [{ type: 'row', blocks: [{ type: 'kpi', bind: 'value.errors', label: 'Errors' }] }] }, t));
  const look = blocks.look(t, { data: { value: { users: 35, errors: 3 } } });
  assert.equal(look.face.length, 2, 'the Board keeps its face');
  assert.equal(look.home[0].type, 'row');
  assert.equal(look.home[0].blocks[0].text, '3');
  assert.equal(look.home[0].blocks[0].label, 'Errors');
});

test('a chart or kpi only Home shows keeps its recent values, as one on the face does', () => {
  const t = tile();
  Object.assign(t, blocks.check({ face: [{ type: 'text', text: 'x' }], home: [{ type: 'chart', bind: 'value.users' }, { type: 'row', blocks: [{ type: 'kpi', bind: 'value.errors' }] }] }, t));
  assert.deepEqual(blocks.chartPaths(t), ['value.users']);
  assert.deepEqual(blocks.historyPaths(t).sort(), ['value.errors', 'value.users']);
});

test('a tile without home has no home in its look; an empty list is none', () => {
  const t = tile();
  Object.assign(t, blocks.check({ face: [{ type: 'text', text: 'x' }], home: [] }, t));
  assert.equal(t.home, null);
  assert.equal('home' in blocks.look(t, {}), false);
});

test('home refuses a control, a table, a picture or a chat link, also inside a row', () => {
  for (const b of [{ type: 'button', label: 'Go', action: 'go' }, { type: 'chat' }, { type: 'row', blocks: [{ type: 'button', label: 'Go', action: 'go' }] }]) {
    assert.throws(() => blocks.check({ home: [b] }, tile()), /Home only shows/, JSON.stringify(b));
  }
  assert.throws(() => blocks.check({ home: 'big' }, tile()), /give a list of blocks/);
});

test('the Chief sets a tile\'s view on Home with update_tile; null takes it away; the features say home-view', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('home-view'));
  const made = (await srv.asChief('/dashboard/tiles', { method: 'POST', body: { kind: 'custom', title: 'PostHog', size: 'wide', value: { users: 35, errors: 3 }, face: [{ type: 'kpi', bind: 'value.users' }, { type: 'kpi', bind: 'value.errors' }] } })).data;
  assert.ok(made.id, JSON.stringify(made));
  const put = await srv.asChief(`/dashboard/tiles/${made.id}`, { method: 'PUT', body: { home: [{ type: 'kpi', bind: 'value.errors', label: 'Errors 24h' }] } });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  const read = async () => (await srv.api('/dashboard')).data.tiles.find((t) => t.id === made.id);
  const t = await read();
  assert.equal(t.look.face.length, 2);
  assert.deepEqual(t.look.home.map((b) => [b.type, b.label]), [['kpi', 'Errors 24h']]);
  assert.equal(t.approved, true, 'a view changes no script: nothing waits for the owner');
  const bad = await srv.asChief(`/dashboard/tiles/${made.id}`, { method: 'PUT', body: { home: [{ type: 'slider', bind: 'value.users', action: 'x' }] } });
  assert.equal(bad.status, 400);
  assert.equal((await srv.asChief(`/dashboard/tiles/${made.id}`, { method: 'PUT', body: { home: null } })).status, 200);
  assert.equal('home' in (await read()).look, false);
});

test('an ask from Home says "on Home"; one from the Board\'s page does not', async () => {
  assert.equal(changeAsk({ id: 't1', title: 'PostHog', section: 'Qwotz' }, 'More here', 'Qwotz Manager', 'home'), '> Board tile “PostHog” · id t1 · heading Qwotz · bot Qwotz Manager · on Home\n\nMore here');
  assert.equal(changeAsk({ id: 't1', title: 'PostHog' }, 'x', null, 'anywhere'), '> Board tile “PostHog” · id t1\n\nx');
  const bot = await makeBot(srv, { name: 'Qwotz Manager' });
  const t = (await srv.api('/dashboard/tiles', { method: 'POST', body: { kind: 'note', title: 'PostHog notes', bot: bot.id } })).data;
  assert.ok(t.id, JSON.stringify(t));
  srv.reply('On it.');
  const r = await srv.api(`/dashboard/tiles/${t.id}/change`, { method: 'POST', body: { text: 'Give me more details here', where: 'home' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  await waitFor(async () => !(await srv.api(`/chief/chats/${r.data.chatId}`)).data.busy, { what: 'the Chief to reply' });
  const chat = (await srv.api(`/chief/chats/${r.data.chatId}`)).data;
  assert.equal(chat.messages[0].text, `> Board tile “PostHog notes” · id ${t.id} · bot Qwotz Manager · on Home\n\nGive me more details here`);
});
