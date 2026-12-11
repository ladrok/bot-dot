// The account's Google sign-in for the Antigravity CLI (ADR 354): sign-in with the code pasted back, readiness by a real turn, the models,
// a chat on one, the failures, sign-out. The real pinned `agy` runs against a fake Gemini server; only `agy --login`, which needs a real
// Google account, is a stand-in (test/fixtures/fake-agy-login.js) and says so. Run with BOT_DOT_NATIVE_AGY=<antigravity>.
// As root (the server image's job in CI) botdot never runs agy, so that job sets BOT_DOT_TEST_AGY_BROKER=1: the servers start
// under the privilege broker, which runs them as their own user and each bot's run as the bot's, as test/agy-pilot.test.js does.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { startServer, makeBot, waitFor, feed } = require('./helpers');
const { gateway } = require('./fixtures/fake-gemini-gateway');
const { agyBinary } = require('./fixtures/agy-binary');
const { useTool, resultOf } = require('./fixtures/agy-pilot');
const failure = require('../lib/agy-failure');

const BROKER = process.env.BOT_DOT_TEST_AGY_BROKER === '1';
const ROUTE = '/setup/agy-google';
const GOOD = 'GOOD-CODE-1234';
const MODELS = ['agy-fixture', 'claude-fixture', 'gpt-oss-fixture'];
const ANSWER = 'Hello from the account\'s Google sign-in.';
const id = (name) => `agy:google:${name}`;

// `agy` as the tests run it: the real binary, with `--login` answered by the stand-in, and the tokens renewed while a `renew` file exists.
function wrapper(t, real) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agy-wrap-'));
  if (BROKER) fs.chmodSync(dir, 0o755); // the server's user and the bots' users run it, not the test's
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'antigravity');
  fs.writeFileSync(bin, `#!/bin/sh
for a in "$@"; do
  [ "$a" = "--login" ] && exec "${process.execPath}" "${path.join(__dirname, 'fixtures', 'fake-agy-login.js')}" "$@"
  case "$a" in --gemini-dir=*) gem="\${a#--gemini-dir=}";; esac
done
if [ -f "${dir}/renew" ] && [ -n "$gem" ] && [ -f "$gem/antigravity-cli/antigravity-oauth-token" ]; then
  printf '%s' "{\\"renewed\\":\\"$$\\"}" > "$gem/antigravity-cli/antigravity-oauth-token"
fi
exec "${real}" "$@"
`, { mode: 0o755 });
  return { bin, renew: () => fs.writeFileSync(path.join(dir, 'renew'), '') };
}

// What the fake model answers: a plain answer, unless `mode.chatFails` (a bot's turn) or `mode.checkFails` (the readiness turn) says
// the request fails with that text, as Google's API answers a refused request.
async function connection(t, { models = MODELS, env = {}, enabled = true } = {}) {
  const found = await agyBinary();
  if (found.skip) return t.skip(found.skip) ?? null;
  const mode = { chatFails: null, checkFails: null, checks: 0 };
  const gw = await gateway({
    models,
    // The turn of the readiness check says "Reply with OK."; the toolless request beside each turn is agy's title for it.
    respond: async (call) => {
      if (call.text.includes('Reply with OK.')) {
        mode.checks++;
        if (mode.checkDelay) await new Promise((resolve) => setTimeout(resolve, mode.checkDelay));
        if (mode.checkFails) return call.fail(400, mode.checkFails);
        call.send([{ text: 'OK' }]);
        return call.end();
      }
      if (mode.chatFails) return call.fail(400, mode.chatFails);
      if (mode.respond) return mode.respond(call);
      // A turn that does not answer until the client goes (`gw.hold`): work that is still running when the owner signs out.
      if (gw.hold && call.text.includes('HOLD_GOOGLE')) { while (!call.closed) await new Promise((resolve) => setTimeout(resolve, 50)); return; }
      call.send([{ text: ANSWER }]);
      call.end();
    },
  });
  t.after(() => gw.close());
  const wrap = wrapper(t, found.bin);
  const srv = await startServer({ broker: BROKER, env: { ...(enabled ? { BOT_DOT_AGY_ENABLED: '1' } : {}), AGY_BIN: wrap.bin, BOT_DOT_AGY_TEST_GATEWAY: gw.url, BOT_DOT_RUNS_MAX: '1', ...env } });
  t.after(() => srv.stop());
  const login = () => srv.api(`${ROUTE}/login`, { method: 'POST' });
  const paste = (code) => srv.api(`${ROUTE}/login/paste`, { method: 'POST', body: { code } });
  const signIn = async (code = GOOD) => {
    const started = await login();
    assert.equal(started.status, 200, JSON.stringify(started.data));
    const done = await paste(code);
    assert.equal(done.status, 200, JSON.stringify(done.data));
    return done.data;
  };
  const chat = async (bot, prompt) => {
    const response = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt } });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    return response.data;
  };
  const token = () => path.join(srv.dir, 'config', 'agy-google', 'antigravity-cli', 'antigravity-oauth-token');
  // Where a run of a bot keeps its private folder while it goes (the broker gives each bot's user a home of its own).
  const area = (bot) => BROKER ? path.join(srv.data, 'homes', bot.id) : path.join(srv.data, 'run-config');
  return { srv, gw, wrap, mode, login, paste, signIn, chat, token, area };
}

test('the owner signs in with a link and a pasted code, and the models appear once a real turn works', { timeout: 120_000 }, async (t) => {
  const c = await connection(t);
  if (!c) return;
  const { srv } = c;
  assert.ok((await srv.api('/version')).data.features.includes('agy-google'));
  assert.deepEqual((await srv.api(ROUTE)).data, { status: 'disconnected' });
  assert.equal((await srv.api('/setup')).data.agyGoogle.status, 'disconnected');
  assert.equal((await srv.api('/settings')).data.models.some((m) => m.provider === 'agy-google'), false);
  // Only the owner: not the Chief's tools, not a room.
  assert.equal((await srv.asChief(`${ROUTE}/login`, { method: 'POST' })).status, 403);
  assert.equal((await srv.api(`${ROUTE}/login`, { method: 'POST', headers: { 'x-botdot-room': '1' } })).status, 403);

  const started = await c.login();
  assert.equal(started.status, 200, JSON.stringify(started.data));
  assert.equal(started.data.status, 'disconnected');
  const link = new URL(started.data.signIn.link);
  assert.equal(link.hostname, 'accounts.google.com');
  assert.ok(Date.parse(started.data.signIn.expiresAt) > Date.now());
  assert.deepEqual((await srv.api(ROUTE)).data.signIn.link, started.data.signIn.link);

  // A code Google refuses ends that sign-in, says so plainly and leaves nothing behind.
  const refused = await c.paste('WRONG-CODE-0000');
  assert.equal(refused.status, 400);
  assert.equal(refused.data.error, 'Google did not accept that code. Start the sign-in again.');
  assert.deepEqual((await srv.api(ROUTE)).data, { status: 'disconnected' });
  assert.equal((await c.paste(GOOD)).status, 409, 'no sign-in waits any more');
  // Something that is not a code is refused before it reaches agy.
  await c.login();
  assert.equal((await c.paste('two words')).status, 400);
  assert.equal((await c.paste('https://evil.example/oauth-callback?code=GOOD-CODE-1234')).status, 400);

  // The page Google ends on, whole, as the owner copies it from the address bar.
  const done = await c.paste(`https://antigravity.google/oauth-callback?code=${GOOD}&state=${link.searchParams.get('state')}`);
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.deepEqual(done.data, { status: 'ready', modelCount: MODELS.length });
  assert.ok(c.mode.checks >= 1, 'a real turn on synthetic text ran');

  // Every model agy lists, under the connection, in the pickers.
  const listed = (await srv.api('/settings')).data.models.filter((m) => m.provider === 'agy-google');
  assert.deepEqual(listed.map((m) => m.id), MODELS.map(id));
  assert.ok(listed.every((m) => m.group === 'Google' && m.effort === false));
  assert.equal((await srv.api('/settings')).data.settings.defaultModel, '');

  // The token is in the account's private folder, outside the data folder and everything it holds, and in no answer.
  assert.equal(fs.statSync(c.token()).mode & 0o777, 0o600);
  const secret = fs.readFileSync(c.token(), 'utf8');
  assert.match(secret, /FIXTURE_REFRESH_TOKEN/);
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.isFile() ? [path.join(dir, e.name)] : []));
  assert.deepEqual(walk(srv.data).filter((file) => fs.readFileSync(file).includes('FIXTURE_REFRESH_TOKEN')), []);
  for (const url of ['/setup', ROUTE, '/settings', '/version']) assert.doesNotMatch(JSON.stringify((await srv.api(url)).data), /FIXTURE_/);
  assert.deepEqual(fs.readdirSync(path.join(srv.dir, 'config')).filter((name) => /^agy-(login|check|run)-/.test(name)), [], 'no folder of a sign-in or a check stays');
  assert.deepEqual(gwTokens(c.gw), [], 'the token reached no model request');
});
const gwTokens = (gw) => gw.requests.filter((r) => /FIXTURE_(REFRESH|ACCESS)/.test(r.text));

test('without the operator\'s switch there is no Google sign-in', { timeout: 60_000 }, async (t) => {
  const c = await connection(t, { enabled: false });
  if (!c) return;
  assert.equal((await c.srv.api('/version')).data.features.includes('agy-google'), false);
  assert.equal((await c.srv.api(ROUTE)).status, 404);
  assert.equal((await c.login()).status, 404);
  assert.equal('agyGoogle' in (await c.srv.api('/setup')).data, false);
});

test('a bot on a Google model answers its owner\'s chat, and the token it renewed is kept', { timeout: 120_000 }, async (t) => {
  const c = await connection(t);
  if (!c) return;
  const { srv } = c;
  await c.signIn();
  const first = fs.readFileSync(c.token(), 'utf8');
  const bot = await makeBot(srv, { model: id('claude-fixture'), prompt: 'GOOGLE_ASSIGNMENT: answer.' });
  const other = await makeBot(srv, { name: 'Other bot' });
  assert.equal((await srv.api('/settings/models-in-use')).data.bots.find((b) => b.id === bot.id)?.provider, 'Google');
  c.wrap.renew();
  const done = await srv.finished((await c.chat(bot, 'GOOGLE_CHAT: hello')).id);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.equal(done.result, ANSWER);
  assert.equal(done.model, id('claude-fixture'));
  const turn = c.gw.requests.find((r) => r.text.includes('GOOGLE_CHAT') && r.text.includes('GOOGLE_ASSIGNMENT'));
  assert.ok(turn, 'the model got the owner\'s message and the main assignment');
  assert.match(turn.url, /claude-fixture/, 'the model that was chosen is the one asked');
  // The run's folder is gone, and the account has the token the run renewed, not the one it started with.
  await waitFor(() => fs.readFileSync(c.token(), 'utf8') !== first, { what: 'the account to keep the renewed token' });
  const kept = fs.readFileSync(c.token(), 'utf8');
  assert.match(kept, /renewed/);
  assert.deepEqual(gwTokens(c.gw), []);
  await waitFor(() => !fs.existsSync(c.area(bot)) || !fs.readdirSync(c.area(bot)).some((name) => name.startsWith('botdot-agy-')), { what: 'the run\'s folder to go' });
  // Other bots are not on it, and the owner's other turns of that bot ask for another model.
  srv.reply('Another connection answered.');
  assert.equal((await srv.finished((await c.chat(other, 'OTHER_CHAT')).id)).result, 'Another connection answered.');
  const tile = await srv.api('/dashboard/tiles', { method: 'POST', body: { kind: 'button', title: 'Hi', bot: bot.id, do: { type: 'bot', message: 'GOOGLE_TILE: hi' } } });
  const tapped = await srv.api(`/dashboard/tiles/${tile.data.id}/tap`, { method: 'POST', body: {} });
  const ended = await srv.finished(tapped.data.runId);
  assert.equal(ended.status, 'error');
  assert.equal(ended.error, 'This work needs another model.');
  assert.ok(!c.gw.requests.some((r) => r.text.includes('GOOGLE_TILE')), 'Google was asked nothing');
  // The Chief on a Google model is not served by it yet, and does not fall back to Claude either.
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { chiefModel: id('agy-fixture') } })).status, 200);
});

test('a bot on a Google model has botdot\'s tools, and the result of a tool reaches the model (ADR 355)', { timeout: 120_000 }, async (t) => {
  const c = await connection(t);
  if (!c) return;
  const { srv } = c;
  await c.signIn();
  const bot = await makeBot(srv, { model: id('agy-fixture') });
  let seen = null;
  c.mode.respond = async (call) => {
    if (!call.response) call.send([useTool(call, 'self', 'list_jobs')]);
    else { seen = resultOf(call); call.send([{ text: 'Tool done.' }]); }
    call.end();
  };
  const done = await srv.finished((await c.chat(bot, 'GOOGLE_TOOLS: what jobs do you have?')).id);
  assert.equal(done.status, 'success', JSON.stringify(done));
  assert.equal(done.result, 'Tool done.');
  assert.equal(done.model, id('agy-fixture'));
  assert.ok(seen && !/error/i.test(seen), `the model read the tool's result: ${seen}`);
});

test('Google\'s failures become plain sentences, and only a limit or a refused sign-in holds the connection', { timeout: 240_000 }, async (t) => {
  const c = await connection(t);
  if (!c) return;
  const { srv, mode } = c;
  await c.signIn();
  const apps = await feed(srv);
  t.after(() => apps.close());
  const bot = await makeBot(srv, { model: id('agy-fixture') });
  const failing = async (text) => {
    mode.chatFails = text;
    const run = await srv.finished((await c.chat(bot, 'FAILING_CHAT')).id);
    mode.chatFails = null;
    assert.equal(run.status, 'error', JSON.stringify(run));
    return run.error;
  };
  const link = 'https://accounts.google.com/signin/continue?continue=https://developers.google.com/gemini-code-assist/auth/auth_success_gemini&x=1';
  const cases = [
    ['User location is not supported for the API use.', 'Google does not offer its models in the place this server is in.'],
    ['Resource exhausted: MODEL_CAPACITY_EXHAUSTED for model agy-fixture', 'Google has no room for agy-fixture right now. Try again soon or choose another model.'],
    [`Verification required. Please verify your account at ${link} to go on`, `Google needs you to verify your account before it can go on: ${link}`],
    ['Invalid JSON payload received. GenerateContentRequest.tools[0].function_declarations[2]: `mcp_botdot_list_jobs` functionDeclaration is refused', 'Google refused the tool "list_jobs", so this work could not run.'],
    ['Something nobody has seen before', "Something went wrong and I couldn't finish."],
  ];
  for (const [text, sentence] of cases) {
    assert.equal(await failing(text), sentence, text);
    assert.equal((await srv.api(ROUTE)).data.status, 'ready', `${text}: the connection is not held`);
  }

  // A limit holds the connection until it resets (here: in 2 hours 30 minutes), and that is all it holds.
  assert.equal(await failing('Quota exceeded for quota metric. Your quota will reset after 2h30m0s.'), "Google's limit for your plan was reached. Work on Google models waits and starts again later.");
  const held = (await srv.api(ROUTE)).data;
  assert.equal(held.status, 'limited');
  const wait = Date.parse(held.backAt) - Date.now();
  assert.ok(wait > 2.4 * 3600_000 && wait < 2.6 * 3600_000, `held for ${wait} ms`);
  const told = (await apps.wait('claude', (d) => (d.held || []).some((h) => h.connection === 'agy-google'))).data;
  assert.deepEqual(told.held.map((h) => [h.connection, h.name, typeof h.backAt]), [['agy-google', 'Google', 'string']], 'the apps hear which connection it is');
  const other = await makeBot(srv, { name: 'Claude bot' });
  srv.reply('Claude answered.');
  assert.equal((await srv.finished((await c.chat(other, 'OTHER_CHAT')).id)).result, 'Claude answered.', 'another connection goes on');
  // Checking the connection again lifts it.
  assert.equal((await srv.api(ROUTE, { method: 'POST' })).data.status, 'ready');
  await apps.wait('claude', (d) => !(d.held || []).some((h) => h.connection === 'agy-google'));
  assert.equal((await srv.finished((await c.chat(bot, 'AFTER_THE_LIMIT')).id)).result, ANSWER);

  // A sign-in Google refuses takes the connection out until the owner signs in again.
  assert.equal(await failing('Request had invalid authentication credentials. UNAUTHENTICATED'), 'Your Google sign-in has ended. Sign in again in Setup or Models.');
  assert.equal((await srv.api(ROUTE)).data.status, 'invalid');
  assert.equal((await srv.api('/settings')).data.models.some((m) => m.provider === 'agy-google'), false, 'its models are not offered');
  // Checking a sign-in whose token is gone says it, and a sign-in that works again (the model answers) is ready once more.
  fs.rmSync(c.token());
  const checked = await srv.api(ROUTE, { method: 'POST' });
  assert.equal(checked.status, 400);
  assert.equal(checked.data.error, 'Your Google sign-in has ended. Sign in again in Setup or Models.');
  await c.signIn();
  assert.equal((await srv.api(ROUTE)).data.status, 'ready');
  assert.equal((await srv.finished((await c.chat(bot, 'SIGNED_IN_AGAIN')).id)).result, ANSWER);
});

test('a model the account loses is said in the chat that used it, and is not swapped for another', { timeout: 120_000 }, async (t) => {
  const c = await connection(t);
  if (!c) return;
  const { srv } = c;
  await c.signIn();
  const bot = await makeBot(srv, { model: id('retired-fixture') });
  const run = await srv.finished((await c.chat(bot, 'LOST_MODEL_CHAT')).id);
  assert.equal(run.status, 'error');
  assert.equal(run.error, 'Google no longer offers retired-fixture for your sign-in. Choose another model.');
  assert.ok(!c.gw.requests.some((r) => r.text.includes('LOST_MODEL_CHAT')), 'no other model was asked instead');
  assert.equal((await srv.api(ROUTE)).data.status, 'ready', 'the connection is not held for one model');
});

test('a sign-in whose turn does not work is not offered, and the sign-in it had stays', { timeout: 120_000 }, async (t) => {
  const c = await connection(t);
  if (!c) return;
  const { srv, mode } = c;
  mode.checkFails = 'User location is not supported for the API use.';
  await c.login();
  const refused = await c.paste(GOOD);
  assert.equal(refused.status, 400);
  assert.equal(refused.data.error, 'Google does not offer its models in the place this server is in.');
  assert.deepEqual((await srv.api(ROUTE)).data, { status: 'disconnected' });
  assert.equal(fs.existsSync(c.token()), false);
  assert.equal((await srv.api('/settings')).data.models.some((m) => m.provider === 'agy-google'), false);
  mode.checkFails = null;
  await c.signIn();
  const before = fs.readFileSync(c.token(), 'utf8');
  // Signing in again that fails leaves the working connection as it was.
  mode.checkFails = 'Resource exhausted: MODEL_CAPACITY_EXHAUSTED';
  await c.login();
  assert.equal((await c.paste(GOOD)).status, 400);
  assert.equal((await srv.api(ROUTE)).data.status, 'ready');
  assert.equal(fs.readFileSync(c.token(), 'utf8'), before);
});

test('a code pasted late in the sign-in window still signs in when the window ends during the exchange or the check', { timeout: 120_000 }, async (t) => {
  const c = await connection(t, { env: { BOT_DOT_TEST_AGY_ATTEMPT_MS: '4000' } });
  if (!c) return;
  const { srv, mode } = c;
  mode.checkDelay = 6000; // the window (4 s) ends while the readiness turn still runs
  await c.login();
  await new Promise((resolve) => setTimeout(resolve, 2000));
  const done = await c.paste(GOOD);
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(done.data.status, 'ready');
  assert.ok(fs.existsSync(c.token()), 'the token the sign-in gave is kept');
  assert.equal((await srv.api(ROUTE)).data.status, 'ready');
});

test('signing out calls agy\'s logout, removes the token files, ends its runs and leaves the other connections alone', { timeout: 120_000 }, async (t) => {
  const c = await connection(t, { env: { BOT_DOT_TEST_AGY_TOOL_MS: '60000' } });
  if (!c) return;
  const { srv, gw } = c;
  await c.signIn();
  assert.ok(fs.existsSync(c.token()));
  const bot = await makeBot(srv, { model: id('agy-fixture') });
  const other = await makeBot(srv, { name: 'Claude bot' });
  gw.hold = true;
  const waiting = await c.chat(bot, 'HOLD_GOOGLE');
  await waitFor(() => gw.requests.some((r) => r.text.includes('HOLD_GOOGLE')), { what: 'the model request of the run' });
  const out = await srv.api(ROUTE, { method: 'DELETE' });
  assert.equal(out.status, 200, JSON.stringify(out.data));
  assert.deepEqual(out.data, { status: 'disconnected' });
  assert.equal(fs.existsSync(path.join(srv.dir, 'config', 'agy-google')), false);
  assert.equal(fs.existsSync(path.join(srv.dir, 'config', 'agy-google.json')), false);
  assert.equal((await srv.api('/settings')).data.models.some((m) => m.provider === 'agy-google'), false);
  const ended = await srv.finished(waiting.id);
  assert.notEqual(ended.status, 'success');
  srv.reply('Claude answered.');
  assert.equal((await srv.finished((await c.chat(other, 'OTHER_CHAT')).id)).result, 'Claude answered.');
  // A bot that chose a Google model keeps the choice and waits for a sign-in.
  assert.equal((await srv.api(`/bots/${bot.id}`)).data.model, id('agy-fixture'));
  assert.equal((await srv.api(ROUTE, { method: 'POST' })).status, 409);
});

test('Setup takes a Google sign-in as the one working connection, and makes its verified model the default', { timeout: 120_000 }, async (t) => {
  const c = await connection(t);
  if (!c) return;
  const { srv } = c;
  fs.writeFileSync(path.join(srv.out, 'signed-out'), '');
  assert.equal((await srv.api('/setup?fresh')).data.modelReady, false);
  await c.signIn();
  assert.equal((await srv.api('/setup')).data.modelReady, true);
  assert.equal((await srv.api('/setup', { method: 'PUT', body: { done: true } })).data.done, true);
  assert.equal((await srv.api('/settings')).data.settings.defaultModel, id('agy-fixture'));
  const bot = await makeBot(srv);
  assert.equal((await srv.finished((await c.chat(bot, 'GOOGLE_DEFAULT')).id)).result, ANSWER);
});

test('what Google says is told apart, and the link shown is only ever Google\'s own', () => {
  const kinds = [
    ['User location is not supported for the API use.', 'location'],
    ['Resource exhausted: MODEL_CAPACITY_EXHAUSTED', 'capacity'],
    ['No capacity available for model gemini-3-pro on the server', 'capacity'],
    ['Authentication required', 'signedOut'],
    ['oauth2: "invalid_grant" "Bad Request"', 'signedOut'],
    ['Token has been expired or revoked.', 'signedOut'],
    ['request had invalid authentication credentials', 'signedOut'],
    // A short network failure while agy renews its token does not end the sign-in: only a refusal that means the grant is gone does.
    ['failed to refresh token: dial tcp: i/o timeout', null],
    ['context deadline exceeded while using refresh token', null],
    ['Error 429, Message: Resource has been exhausted (e.g. check quota)., Status: RESOURCE_EXHAUSTED', 'limit'],
    ['Usage Limit Reached\n\nYou have exhausted your capacity on this model. Your quota will reset after 1h5m.', 'limit'],
    ['too many requests, rate limit', 'limit'],
    ['building toolbox: tool "mcp_botdot_send_note" advertises an invalid parameter schema', 'tool'],
    ['Plain words with no known cause', null],
  ];
  for (const [text, kind] of kinds) assert.equal(failure.classify(text)?.kind ?? null, kind, text);
  assert.equal(failure.classify('Your quota will reset after 1h5m30s: quota exceeded').holdMs, (3600 + 300 + 30) * 1000);
  assert.equal(failure.classify('quota exceeded').holdMs, 5 * 60_000, 'a limit with no end says nothing it does not know');
  // The reset is a Go duration: "ms" is milliseconds (never minutes), and a reset under half a minute is held for half a minute.
  const hold = (text) => failure.classify(`Quota exceeded. Your quota will reset after ${text}`)?.holdMs;
  for (const [text, ms] of [
    ['850ms', 30_000], ['2h30m5s', (2 * 3600 + 30 * 60 + 5) * 1000], ['1m30s', 90_000], ['45s', 45_000], ['1.5s', 30_000], ['500us', 30_000],
    ['2h0m0.5s', 2 * 3600_000 + 500], ['90.5s', 90_500], ['1500ms', 30_000], ['40000ms', 40_000], ['1000h', 24 * 3600_000], ['no time given', 5 * 60_000], ['soon', 5 * 60_000],
  ]) assert.equal(hold(text), ms, text);
  assert.equal(failure.classify('building toolbox: tool "mcp_botdot_send_note" advertises an invalid parameter schema').tool, 'send_note');
  assert.equal(failure.classify('GenerateContentRequest.tools[0].function_declarations[1].parameters: missing field').tool, undefined);
  // Verification: the link is the one in the answer when it is Google's, and never one on another site.
  const google = 'https://accounts.google.com/signin/continue?sarp=1&continue=https://developers.google.com/gemini-code-assist/auth/auth_success_gemini';
  assert.equal(failure.classify(`Verify your account to continue. ${google}.`).link, google);
  assert.equal(failure.classify('Verification required: https://evil.example/auth_success_gemini').link, failure.VERIFICATION_FALLBACK);
  assert.equal(failure.classify('Verification required').link, failure.VERIFICATION_FALLBACK);
});
