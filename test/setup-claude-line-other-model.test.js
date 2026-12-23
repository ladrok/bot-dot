// Until Setup is finished the account default is still Claude's, and "Meet your Chief of Staff" moves it to the model the owner
// connected when Claude is signed out. Before that the apps said "Claude is signed out: bots can't work." (and the phones
// rang it) though another model was connected and nothing was going to run on Claude (#2610): with such a model
// connected, the feed says nothing of a signed-out Claude; with none, or once it is removed, it does.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const file = require('node:path');
const { startServer, feed, waitFor } = require('./helpers');
const { projectKeyProvider, firstKey } = require('./fixtures/openai-project-key');

const FAKE_CODEX = file.join(__dirname, 'fixtures', 'fake-codex.js');
const says = (events) => events.filter((e) => e.type === 'claude').at(-1)?.data;

test('a signed-out Claude is no line while another model is connected and Setup is not finished', async (t) => {
  const upstream = await projectKeyProvider();
  t.after(() => upstream.close());
  const srv = await startServer({ env: { CODEX_BIN: FAKE_CODEX, BOT_DOT_TEST_OPENAI_URL: upstream.url } });
  t.after(() => srv.stop());
  fs.writeFileSync(file.join(srv.out, 'signed-out'), '');
  await srv.api('/setup?fresh');

  const events = await feed(srv);
  t.after(() => events.close());
  const hello = events.events.find((e) => e.type === 'hello').data;
  assert.equal(hello.claude.loggedIn, false, 'Claude is signed out and nothing else is connected: the line is right');

  assert.equal((await srv.api('/setup/openai-project-key', { method: 'PUT', body: { key: firstKey } })).status, 200);
  const clear = await events.wait('claude', (d) => d.loggedIn === true);
  assert.equal(clear.data.held, undefined, 'no "bots that use it can\'t work" line either');
  assert.equal((await srv.api('/setup')).data.claude.loggedIn, false, "Claude's own status is still signed out");

  // A new feed, as an app that connects now: the hello says the same.
  const later = await feed(srv);
  t.after(() => later.close());
  const again = later.events.find((e) => e.type === 'hello').data.claude;
  assert.equal(again.loggedIn, true);
  assert.equal(again.held, undefined);

  // The connection removed, the line is right again.
  assert.equal((await srv.api('/setup/openai-project-key', { method: 'DELETE' })).status, 200);
  await waitFor(() => says(events.events)?.loggedIn === false, { what: 'the line to come back' });

  // Connected again and Setup finished: the default moved to it, and still no line.
  assert.equal((await srv.api('/setup/openai-project-key', { method: 'PUT', body: { key: firstKey } })).status, 200);
  await waitFor(() => says(events.events)?.loggedIn === true, { what: 'the line to go' });
  assert.equal((await srv.api('/setup', { method: 'PUT', body: { done: true } })).data.done, true);
  assert.match((await srv.api('/settings')).data.settings.defaultModel, /^codex:project-key:/);
  assert.equal(says(events.events).loggedIn, true);
  assert.equal(says(events.events).held, undefined);
});
