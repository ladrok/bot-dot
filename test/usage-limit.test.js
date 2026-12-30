// Claude's usage limit holds the work until it resets, and the run that hit it carries on then (#1090).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, feed, waitFor, sleep } = require('./helpers');
const { USAGE_LIMIT, LIMIT_GUESS_MS, limitResetOf, ofOneModel, limitOfEvent } = require('../lib/usage-limit');
const { errorKind } = require('../lib/outcomes');
const { friendlyProblem, problemKind } = require('../lib/problems');

const TEMPORARY = 'API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited';

test('Claude Code\'s words for the limit, and when it resets', () => {
  const now = Date.parse('2026-11-06T10:00:00');
  for (const said of ['Claude AI usage limit reached|1794000000', "You've hit your limit · resets 3pm", '5-hour limit reached ∙ resets 3pm', 'Your limit will reset at 3pm']) assert.ok(USAGE_LIMIT.test(said), said);
  for (const said of ['API Error: 429 rate_limit_error', 'API Error: 529 overloaded', 'Done.']) assert.equal(USAGE_LIMIT.test(said), false, said);
  assert.equal(limitResetOf('', now + 5000, now), now + 5000, 'the rate_limit_event\'s reset first');
  assert.equal(limitResetOf('Claude AI usage limit reached|1794000000', 0, now), 1794000000 * 1000);
  assert.equal(new Date(limitResetOf("You've hit your limit · resets 3pm", 0, now)).getHours(), 15);
  const early = limitResetOf('resets 9am', 0, now);
  assert.ok(early > now && new Date(early).getHours() === 9, 'a time gone by today is tomorrow');
  assert.equal(new Date(limitResetOf('limit will reset at 16:30', 0, now)).getMinutes(), 30);
  assert.equal(limitResetOf('Claude AI usage limit reached', 0, now), now + LIMIT_GUESS_MS, 'no time given: a guess');
});

test('words that are no limit of the account (#2623): a server that is busy, one model\'s own limit, an unrelated one', () => {
  assert.equal(USAGE_LIMIT.test(TEMPORARY), false);
  assert.deepEqual([errorKind({ status: 'error', error: TEMPORARY }), problemKind(TEMPORARY)], ['rate_limit', 'busy']);
  assert.match(friendlyProblem({ status: 'error', error: TEMPORARY }), /^Claude's servers were busy/);
  assert.equal(USAGE_LIMIT.test('recursion limit reached'), false);
  for (const said of ["You've hit your Opus limit · resets 3pm", "You've hit your Sonnet limit · resets Jan 2, 3pm (UTC)", "You're out of usage credits. /model to switch models.", "You've hit your monthly spend limit. It resets Jan 2. Run /usage-credits to raise it and keep using Fable 5 or /model to switch models."]) assert.ok(ofOneModel(said), said);
  const event = { modelLimited: true };
  assert.deepEqual([ofOneModel("You've hit your limit", event), ofOneModel("You've hit your weekly limit · resets 3pm", event), ofOneModel("You've hit your limit", { ...event, limitResetsAt: 1 })], [true, false, false], 'the event names a model: the words say whether it is the account\'s');
  for (const said of ["You've hit your limit · resets 3pm", "You've hit your weekly limit · resets Jan 2, 3pm (UTC)", "You've hit your session limit", "You've hit your org's monthly spend limit", "You're out of extra usage · resets 3pm"]) {
    assert.deepEqual([USAGE_LIMIT.test(said), ofOneModel(said)], [true, false], said);
    assert.equal(errorKind({ status: 'error', error: said }), 'claude_limit', said);
    assert.equal(problemKind(said), 'limit', said);
  }
});

test('a reset given with its date', () => {
  const now = new Date(2026, 11, 30, 10, 0).getTime();
  const at = (said) => new Date(limitResetOf(said, 0, now));
  assert.equal(at("You've hit your weekly limit · resets Jan 2, 3pm (UTC)").getTime(), new Date(2027, 0, 2, 15).getTime(), 'next year');
  assert.equal(at('resets Dec 31 at 9:30am').getTime(), new Date(2026, 11, 31, 9, 30).getTime());
  assert.equal(at('resets January 3, 2027, 12am').getTime(), new Date(2027, 0, 3, 0).getTime());
  assert.equal(at('resets Jan 5').getTime(), new Date(2027, 0, 5).getTime(), 'no hour');
  assert.equal(at('resets Dec 29, 3pm').getTime(), now + LIMIT_GUESS_MS, 'a day gone by is no reset');
});

test('only a refusal in the event counts, not one that the paid extra usage covers', () => {
  const event = (info) => limitOfEvent({ resetsAt: 1794000000, ...info });
  assert.equal(event({ status: 'allowed', rateLimitType: 'five_hour' }), null);
  assert.equal(event({ status: 'allowed_warning', rateLimitType: 'seven_day' }), null);
  assert.equal(event({ status: 'rejected', rateLimitType: 'five_hour', isUsingOverage: true }), null);
  assert.equal(limitOfEvent(undefined), null);
  assert.deepEqual(event({ status: 'rejected', rateLimitType: 'five_hour' }), { at: 1794000000000, model: false, holds: true });
  assert.deepEqual(event({ status: 'rejected', rateLimitType: 'seven_day_opus' }), { at: 1794000000000, model: true, holds: false });
  assert.deepEqual(event({ status: 'rejected', rateLimitType: 'seven_day_new_kind' }), { at: 1794000000000, model: false, holds: false }, 'the words the run ends with decide');
});

test('a failed script is not explained in Claude\'s words because of what it printed', () => {
  for (const printed of ['usage limit reached', 'HTTP 429', 'connect ECONNREFUSED 127.0.0.1', 'run /login first']) {
    assert.match(friendlyProblem({ kind: 'script', status: 'error', error: 'The script ended with exit code 1', result: printed }), /exit code 1/, printed);
  }
});

test('the page\'s copy of the pattern is the server\'s', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'computers.js'), 'utf8');
  assert.ok(page.includes(`if (${USAGE_LIMIT}.test(text)) return meta.limitOf`));
});

test('nothing is held by a busy server, one model\'s limit, an ordinary turn\'s event or paid extra usage; a sign-in lifts a hold', async (t) => {
  const srv = await startServer({ env: { BOT_DOT_TRANSIENT_RETRY_MS: '100' } });
  t.after(() => srv.stop());
  const bot = await makeBot(srv, { name: 'Reader', emoji: '📖' });
  const f = await feed(srv);
  t.after(() => f.close());
  const kept = () => { try { return Object.keys(JSON.parse(fs.readFileSync(path.join(srv.data, 'scheduler.json'), 'utf8')).limits || {}); } catch { return []; } };
  const said = path.join(srv.out, 'error-result.txt');
  const events = path.join(srv.out, 'events.json');
  const later = Math.ceil(Date.now() / 1000) + 4 * 3600;
  const run = async ({ error = null, info = null }) => {
    if (error) fs.writeFileSync(said, error); else fs.rmSync(said, { force: true });
    if (info) fs.writeFileSync(events, JSON.stringify([{ type: 'rate_limit_event', rate_limit_info: { resetsAt: later, ...info } }])); else fs.rmSync(events, { force: true });
    try { return await srv.finished((await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Do it' } })).data.id); } finally { fs.rmSync(said, { force: true }); fs.rmSync(events, { force: true }); }
  };
  const allowed = { status: 'allowed', rateLimitType: 'five_hour' };

  let before = srv.runs().length;
  const busy = await run({ error: TEMPORARY, info: allowed });
  assert.match(busy.problem, /^Claude's servers were busy/);
  assert.equal(srv.runs().length - before, 2, 'it carried on by itself once');
  assert.deepEqual(kept(), []);

  before = srv.runs().length;
  const opus = await run({ error: "You've hit your Opus limit · resets 3pm", info: { status: 'rejected', rateLimitType: 'seven_day_opus' } });
  assert.deepEqual([opus.status, opus.carriesOnAfterLimit], ['error', undefined]);
  assert.match(opus.problem, new RegExp(`^${opus.limitOf}'s usage limit was reached, so I stopped\\. Try again once it resets\\.`));
  assert.equal(srv.runs().length - before, 1);
  assert.deepEqual(kept(), []);

  assert.equal((await run({ info: { status: 'rejected', rateLimitType: 'five_hour', isUsingOverage: true } })).status, 'success');
  assert.deepEqual(kept(), [], 'the owner lets the bots go on, on the extra usage they pay for');

  // The account's limit, whose event of the same turn was an ordinary one: its reset is not the limit's.
  const limited = await run({ error: "You've hit your limit", info: allowed });
  assert.equal(limited.carriesOnAfterLimit, true);
  const told = (await f.wait('claude', (d) => !!d.backAt)).data;
  assert.ok(Date.parse(told.backAt) < Date.now() + LIMIT_GUESS_MS + 60_000, 'a guess, not the 4 hours of the event');
  await srv.api('/setup/claude/login', { method: 'POST' });
  const signedIn = await srv.api('/setup/claude/code', { method: 'POST', body: { code: 'the-code' } });
  assert.equal(signedIn.status, 200, JSON.stringify(signedIn.data));
  assert.deepEqual(kept(), []);
  assert.ok(await srv.nextRun((x) => x.stdin.includes("stopped because Claude's usage limit was reached"), 'the run that hit the limit, carrying on'));
});

test('a run that hits the limit holds what follows until the reset, then the waiting message and the run carry on', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const bot = await makeBot(srv, { name: 'Writer', emoji: '✍️' });
  const f = await feed(srv);
  t.after(() => f.close());
  const resetSec = Math.ceil(Date.now() / 1000) + 4;
  const said = path.join(srv.out, 'error-result.txt');
  fs.writeFileSync(said, `Claude AI usage limit reached|${resetSec}`);
  const first = (await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Write the report.' } })).data;
  const ended = await srv.finished(first.id);
  fs.rmSync(said);
  assert.equal(ended.status, 'error');
  assert.equal(ended.carriesOnAfterLimit, true);
  assert.equal(ended.problem, "Claude's usage limit was reached, so I stopped. I'll carry on by myself once it resets.");
  const told = (await f.wait('claude', (d) => !!d.backAt)).data;
  assert.equal(Date.parse(told.backAt), resetSec * 1000);
  assert.equal(told.loggedIn, true);

  // Meanwhile a message waits, also to a bot with nothing going: it would only fail.
  const before = srv.runs().length;
  const waits = (await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'And the summary.' } })).data;
  assert.equal(waits.status, 'queued');
  // And the owner's message to the Chief, in a chat with nothing going.
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  const sent = (await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Plan my week.' } })).data;
  assert.equal(sent.queued.length, 1, 'the Chief\'s message waits');
  await sleep(500);
  assert.equal(srv.runs().length, before, 'nothing started');

  // The reset: the line goes, and what waited starts, the owner's message first.
  await waitFor(() => f.events.some((e) => e.type === 'claude' && !e.data.backAt && e.data.loggedIn === true), { what: 'the claude event of the reset', timeout: 10_000 });
  const msg = await srv.nextRun((x) => x.stdin.includes('And the summary.'), 'the waiting message');
  assert.ok(msg);
  const carry = await srv.nextRun((x) => x.stdin.includes("stopped because Claude's usage limit was reached"), 'the run that hit the limit, carrying on');
  assert.match(carry.stdin, /Write the report\./);
  assert.ok(await srv.nextRun((x) => x.stdin.includes('Plan my week.'), 'the Chief\'s turn'));
});
