// A prep (ADR 295, #1926) on a real botdot server with the stand-in Claude and the stand-in connected app: it is a look, so its
// session only reads: botdot's reading tools and web search, no tool that keeps a page, and the owner's apps through the read-only
// session, which refuses a write and an app that is not mail or a calendar. The meeting an item is about, and which look an item
// starts, need a real Composio account and a clock: test/meeting-prep.test.js checks them on their own.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, fakeConnectedApp } = require('./helpers');
const { rpcClient } = require('./memory-helpers');
const look = require('../lib/look');

let app, srv;
before(async () => {
  app = await fakeConnectedApp({ connected: ['gmail', 'github'] });
  srv = await startServer({ env: { ...app.env, BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await app.connect(srv);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); app.close(); });

const said = (result) => result.content.map((c) => c.text).join('\n');
const flagged = (args, flag) => { const i = args.indexOf(flag) + 1; let j = i; while (j < args.length && !args[j].startsWith('--')) j++; return args.slice(i, j); };
const isLook = (x) => x.args.includes('🧭 Chief of Staff · look');

test('a prep is told its task, may only read, keeps no writing tool, and its session refuses every app action that is not a plain read', async (t) => {
  srv.hold();
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'prep' } });
  const rec = await srv.nextRun(isLook, 'the prep');
  assert.match(rec.system, /Last with them/);
  assert.match(rec.system, /At most about 150 words/);
  assert.match(rec.stdin, /Your prep, or NOTHING:$/);
  assert.match(rec.stdin, /Read the meeting's event for its web address and the newest mail with its people/);
  // The tools are a look's: reading tools and the apps' two, never save_page (a prep is a message, not a page).
  assert.deepEqual(flagged(rec.args, '--allowedTools'), look.tools(true));
  assert.ok(!flagged(rec.args, '--allowedTools').some((x) => /save_page/.test(x)), 'no tool that keeps a page');
  assert.deepEqual(flagged(rec.args, '--tools'), ['WebSearch']);
  assert.equal(rec.botdot.env.BOT_DOT_LOOK, '1', 'its tools\' server offers the reading tools only');
  assert.equal(rec.botdot.env.BOT_DOT_PAGE, undefined);
  const env = rec.connectors.env;
  assert.deepEqual([env.CONNECTOR_APPS, env.CONNECTOR_CALLER], ['gmail', 'look'], 'mail only, never GitHub');
  const tools = rpcClient(t, 'connectors-mcp.js', env);
  const before = app.executed.length;
  assert.ok(!(await tools.call('connector_run', { app: 'gmail', action: 'GMAIL_READ', arguments: { max: 5 } })).isError, 'a plain read goes through');
  assert.match(said(await tools.call('connector_run', { app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: { to: 'anna@example.com' } })), /^Error: This look only reads: botdot refuses every action that sends, changes or deletes/);
  assert.match(said(await tools.call('connector_run', { app: 'gmail', action: 'GMAIL_MYSTERY', arguments: {} })), /^Error: This look only reads/, 'an action Composio does not describe as a read is refused');
  const github = await srv.api('/connectors/session/run', { method: 'POST', headers: { 'X-Run-Token': env.RUN_TOKEN }, body: { app: 'github', action: 'GITHUB_LIST_ISSUES', arguments: {} } });
  assert.match(github.data.error, /^This look may not read GitHub\. It reads Gmail only\./);
  assert.deepEqual(app.executed.slice(before), [{ action: 'GMAIL_READ', args: { max: 5 } }], 'only the read reached the app');
  assert.deepEqual((await srv.api('/asks')).data.filter((a) => a.kind === 'connector-action'), [], 'no card');
  srv.reply('Who: Anna Kowalska\nLast with them: "The quote" (2 October)\n[[choices: Yes, draft the questions | No]]');
  srv.unhold();
  srv.release(rec);
  const r = (await looking).data;
  assert.deepEqual([r.looked, r.posted, r.kind], [true, true, 'prep'], 'the answer says it was a prep');
  const chat = (await srv.api(`/chief/chats/${r.chatId}`)).data;
  assert.deepEqual(chat.messages.at(-1).choices, ['Yes, draft the questions', 'No']);
  const kept = JSON.parse(fs.readFileSync(path.join(srv.data, 'looks.json'), 'utf8')).raised.at(-1);
  assert.equal(kept.kind, 'prep', 'its record says so');
});

test('a plain look on the same server is a plain look: its task is not the prep\'s', async () => {
  srv.reply('NOTHING');
  assert.equal((await srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } })).data.kind, undefined);
  const rec = srv.runs().filter(isLook).at(-1);
  assert.match(rec.system, /One message, at most 60 words/);
  assert.doesNotMatch(rec.system, /Last with them/);
});
