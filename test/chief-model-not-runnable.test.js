// A bot the Chief makes or changes never gets a model that no connection of the account can run (#2609): with only an OpenAI
// key connected, the Chief passed "claude-3-5-sonnet" to create_bot, and the bot could not start. The model is not saved
// (a new bot takes the account default; a changed bot keeps its model) and the answer's `hints` says so; the owner's own choice
// and a model the Chief says the owner named on purpose (`keepModel`) are kept as before, and with Claude signed in nothing changes.
// When a bot can't start because its model's connection is not signed in while the default's is, the message says so and
// offers the default.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const file = require('node:path');
const { startServer, waitFor } = require('./helpers');
const { rpcClient } = require('./memory-helpers');
const { projectKeyProvider, firstKey } = require('./fixtures/openai-project-key');
const problems = require('../lib/problems');

const FAKE_CODEX = file.join(__dirname, 'fixtures', 'fake-codex.js');
const GOOD = 'You watch one price and tell me when it drops.\nYou never buy anything.\nVoice: brief.\nWake: whenever I ask.';
const OPENAI = 'codex:project-key:gpt-5.4-mini';
const chiefTools = (srv, t) => rpcClient(t, 'mcp-server.js', { BOT_DOT_URL: srv.base, BOT_DOT_CHIEF_KEY: srv.chiefKey });
const said = (r) => (r.hints || []).filter((h) => /can't run now/.test(h));

async function onlyOpenAI(t) {
  const upstream = await projectKeyProvider();
  t.after(() => upstream.close());
  const srv = await startServer({ env: { CODEX_BIN: FAKE_CODEX, BOT_DOT_TEST_OPENAI_URL: upstream.url } });
  t.after(() => srv.stop());
  fs.writeFileSync(file.join(srv.out, 'signed-out'), '');
  assert.equal((await srv.api('/setup?fresh')).data.claude.loggedIn, false);
  assert.equal((await srv.api('/setup/openai-project-key', { method: 'PUT', body: { key: firstKey } })).status, 200);
  assert.equal((await srv.api('/setup', { method: 'PUT', body: { done: true } })).data.done, true);
  assert.equal((await srv.api('/settings')).data.settings.defaultModel, OPENAI);
  return srv;
}

test('with only OpenAI connected, the Chief\'s Claude model is not saved, and the answer says so', async (t) => {
  const srv = await onlyOpenAI(t);
  const chief = chiefTools(srv, t);

  const made = await chief.json('create_bot', { name: 'Price', prompt: GOOD, model: 'claude-3-5-sonnet', effort: 'medium' });
  assert.equal(made.model, 'default', 'the bot is on the account default');
  assert.equal(said(made).length, 1, JSON.stringify(made.hints));
  assert.match(said(made)[0], /claude-3-5-sonnet/);
  assert.match(said(made)[0], /account default/);
  assert.match(said(made)[0], /keepModel: true/);
  assert.equal(made.modelNote, undefined, 'a hint, not a field');
  assert.equal((await srv.api(`/bots/${made.id}`)).data.model, '');

  // A model the connected one runs is kept, with no hint.
  const kept = await chief.json('create_bot', { name: 'Own', prompt: GOOD, model: OPENAI });
  assert.equal(kept.model, OPENAI);
  assert.equal(said(kept).length, 0);

  // The owner named it on purpose, to connect it later: kept as it was.
  const later = await chief.json('create_bot', { name: 'Later', prompt: GOOD, model: 'opus', keepModel: true });
  assert.equal(later.model, 'opus');
  assert.equal(said(later).length, 0);
  assert.equal((await srv.api(`/bots/${later.id}`)).data.keepModel, undefined, 'keepModel is not saved');

  // A changed bot keeps its model; resending the model it has, or the empty one, changes nothing and says nothing.
  const changed = await chief.json('update_bot', { id: kept.id, model: 'sonnet', description: 'Watches' });
  assert.equal(changed.model, OPENAI);
  assert.equal(changed.description, 'Watches', 'the rest of the change is saved');
  assert.equal(said(changed).length, 1);
  assert.equal(said((await chief.json('update_bot', { id: later.id, description: 'Waits for Claude' }))).length, 0, 'a model it has already is not asked again');
  const reset = await chief.json('update_bot', { id: later.id, model: '' });
  assert.equal(reset.model, 'default');
  assert.equal(said(reset).length, 0);
  assert.equal((await chief.json('update_bot', { id: kept.id, model: 'sonnet', keepModel: true })).model, 'sonnet');

  // The owner's own choice, in the app, is kept as before.
  const owned = await srv.api('/bots', { method: 'POST', body: { name: 'Mine', prompt: GOOD, model: 'sonnet' } });
  assert.equal(owned.data.model, 'sonnet');
  assert.equal(owned.data.modelNote, undefined);
  const edited = await srv.api(`/bots/${owned.data.id}`, { method: 'PUT', body: { ...owned.data, model: 'opus' } });
  assert.equal(edited.data.model, 'opus');
});

test('with Claude signed in, a Claude model is kept as before', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const chief = chiefTools(srv, t);
  const made = await chief.json('create_bot', { name: 'Claudey', prompt: GOOD, model: 'claude-sonnet-4-5' });
  assert.equal(made.model, 'claude-sonnet-4-5');
  assert.equal(said(made).length, 0, JSON.stringify(made.hints));

  // With only Claude connected, another provider's model is the one that cannot run.
  const other = await chief.json('create_bot', { name: 'Other', prompt: GOOD, model: OPENAI });
  assert.equal(other.model, 'default');
  assert.equal(said(other).length, 1, JSON.stringify(other.hints));
  assert.match(said(other)[0], /gpt-5\.4-mini/);
});

test('a run on a model whose connection is signed out says so to the owner, offers the default, and the Chief sees the cause', async (t) => {
  const srv = await onlyOpenAI(t);
  fs.writeFileSync(file.join(srv.out, 'fail.txt'), 'Not logged in · Please run /login');
  // The owner chose the model themselves: it is kept as sent.
  const bot = (await srv.api('/bots', { method: 'POST', body: { name: 'Own', prompt: GOOD, model: 'sonnet' } })).data;
  assert.equal(bot.model, 'sonnet');
  const run = (await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'hi' } })).data;
  const ended = await waitFor(async () => { const r = (await srv.api(`/runs/${run.id}`)).data; return r.status === 'running' ? null : r; }, { what: 'the run to end' });
  assert.equal(ended.status, 'error');
  assert.match(ended.problem, /my model is set to use it/);
  assert.match(ended.problem, /gpt-5\.4-mini/);
  const seen = await chiefTools(srv, t).json('get_run', { runId: run.id });
  assert.equal(seen.model, 'sonnet');
  assert.match(seen.cause, /not signed in/);
  assert.match(seen.cause, /model ""/);
});

test('a bot that cannot start because its model\'s connection is not signed in, while the default\'s is, offers the default', () => {
  const instead = { name: 'Claude', model: 'gpt-5.4-mini' };
  const asked = [];
  problems.use(() => 'en', (model) => { asked.push(model); return model === 'sonnet' ? instead : null; });
  try {
    const failed = (model) => problems.friendlyProblem({ status: 'error', error: 'Not logged in · Please run /login', model });
    assert.equal(failed('sonnet'), "I couldn't start because Claude isn't signed in, and my model is set to use it. Set my model to the default, gpt-5.4-mini, in my settings, or ask the Chief to.");
    assert.equal(failed(null), "I couldn't start because Claude isn't signed in yet. Open Settings → Models → Claude and sign in, then try again.");
    assert.equal(failed('opus'), "I couldn't start because Claude isn't signed in yet. Open Settings → Models → Claude and sign in, then try again.");
    problems.use(() => 'pl', () => instead);
    assert.match(failed('sonnet'), /gpt-5\.4-mini/);
    assert.doesNotMatch(failed('sonnet'), /I couldn't start/);
  } finally {
    problems.use(() => 'en');
  }
});
