// A bot goes on by itself with what it could not find (ADR 381), on a real botdot server with the stand-in Claude: kept in the
// owner's chat, started with no message of theirs, silent when it found nothing, and one message when it did.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, makeBot, heldRun, self, waitFor } = require('./helpers');
const { rpcClient } = require('./memory-helpers');

test('kept in the chat, taken up in the background, and the owner hears of it only once something is found', { timeout: 120_000 }, async (t) => {
  const srv = await startServer({ env: { BOT_DOT_PURSUIT_FIRST_MS: '300', BOT_DOT_PURSUIT_TICK_MS: '200' } });
  try {
    await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
    const bot = await makeBot(srv, { name: 'Archivist', emoji: '📜' });
    const h = await heldRun(srv, bot, 'Find something about my great-grandmother Helena');
    assert.match(h.rec.system, /keep it with keep_after/);
    const chat = rpcClient(t, 'self-mcp.js', h.rec.self.env);
    assert.equal((await chat.request('tools/list')).tools.some((x) => x.name === 'log_step'), false);
    assert.match(await chat.text('keep_after', { name: 'Helena', goal: 'Find a document about Helena', missing: 'Any document', known: ['Born about 1910'] }), /^Kept \[g[0-9a-f]{8}\] "Helena"/);
    const [chip] = (await srv.api(`/bots/${bot.id}/watches`)).data;
    assert.deepEqual([chip.kind, chip.name], ['pursuit', 'Helena'], 'a chip the owner can stop');
    srv.release(h.rec);
    await srv.finished(h.run.id);

    srv.hold();
    const rec = await srv.nextRun((r) => r.stdin.includes('Take one more step'), 'its step in the background');
    assert.match(rec.stdin, /Born about 1910/);
    assert.match(rec.system, /nobody is waiting/);
    const names = (await rpcClient(t, 'self-mcp.js', rec.self.env).request('tools/list')).tools.map((x) => x.name);
    for (const n of ['log_step', 'notify_owner']) assert.ok(names.includes(n), `${n} of ${names}`);
    for (const n of ['keep_after', 'message_bot', 'send_to_chief', 'hand_to_chief']) assert.equal(names.includes(n), false, n);
    for (const n of ['remind_me', 'watch', 'add_job', 'ask_override']) assert.equal(names.includes(n), false, n);
    const token = rec.self.env.RUN_TOKEN;
    assert.equal((await self(srv, token, 'reminders', { text: 'Nothing new', at: '2030-01-01T10:00' })).status, 403, 'no way round the gate');
    const early = await self(srv, token, 'notify', { message: 'Nothing new' });
    assert.equal(early.status, 409, 'no report of no news');
    assert.equal((await self(srv, token, 'pursuits', { goal: 'Another', missing: 'x' })).status, 403, 'it sets itself no more work');
    const logged = await self(srv, token, 'pursuits', { action: 'step', result: 'found', what: 'Searched the school archive', found: 'A 1926 report signed Helena K.', source: 'https://archive.example/7', check: 'Read the scan; that it is her is not proven', done: true });
    assert.equal(logged.status, 200, JSON.stringify(logged.data));
    assert.equal((await self(srv, token, 'notify', { message: 'I found a 1926 school report signed Helena K. It is not proven that it is her.' })).status, 200);
    srv.release(rec);
    const run = await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.find((r) => r.trigger === 'schedule' && r.status === 'success'), { what: 'its run to end' });
    assert.equal(run.jobName, 'Helena');
    assert.equal(run.reporting, 'delivered');
    assert.match(run.result, /1926 school report/);
    await waitFor(async () => !(await srv.api(`/bots/${bot.id}/watches`)).data.length, { what: 'the chip to go once it is done' });
  } finally { srv.unhold(); await srv.stop(); }
});

test('a step that found nothing, or failed, says nothing; the Chief gives one, lists them and turns it all off', { timeout: 120_000 }, async () => {
  const srv = await startServer({ env: { BOT_DOT_PURSUIT_FIRST_MS: '300', BOT_DOT_PURSUIT_TICK_MS: '200' } });
  try {
    const bot = await makeBot(srv, { name: 'Archivist', emoji: '📜' });
    const kept = await srv.asChief(`/bots/${bot.id}/pursuits`, { method: 'POST', body: { name: 'Flat', goal: 'Find a cheaper flat', missing: 'An offer under 2000' } });
    assert.equal(kept.status, 201, JSON.stringify(kept.data));
    const quiet = () => srv.runs().filter((r) => r.stdin.includes('Take one more step')).length;
    await new Promise((r) => { setTimeout(r, 1200); });
    assert.equal(quiet(), 0, 'nothing starts for an owner who never wrote');
    const h = await heldRun(srv, bot, 'Hello');
    srv.release(h.rec);
    await srv.finished(h.run.id);
    srv.unhold();
    const run = await waitFor(async () => (await srv.api(`/runs?botId=${bot.id}`)).data.find((r) => r.trigger === 'schedule' && r.status !== 'running'), { timeout: 20_000, what: 'its step' });
    assert.equal(run.reporting, 'quiet');
    const listed = (await srv.asChief('/chief/pursuits')).data;
    assert.match(JSON.stringify(listed.pursuits[0]), /Find a cheaper flat/);
    assert.equal((await srv.asChief('/chief/pursuits', { method: 'PUT', body: { off: true } })).data.off, true);
    assert.equal((await srv.api(`/bots/${bot.id}/watches/${kept.data.id}`, { method: 'DELETE' })).status, 200, 'the owner stops it from its chip');
    assert.deepEqual((await srv.asChief('/chief/pursuits')).data, { off: true, pursuits: [] });
  } finally { srv.unhold(); await srv.stop(); }
});
