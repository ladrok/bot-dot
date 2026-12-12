const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, makeBot, waitFor, self, seedRuns, readData, writeData, fakeConnectedApp } = require('./helpers');

test('only an exact owner review dispatches tasks in order and the Board records their runs', async (t) => {
  const env = { BOT_DOT_LEAD_DELAY_MS: 'off' };
  let srv = await startServer({ env });
  t.after(() => srv.stop());
  const a = await makeBot(srv, { name: 'Dispatch Scout' });
  const b = await makeBot(srv, { name: 'Dispatch Filter' });
  const p = (await srv.api('/company', { method: 'POST', body: { name: 'Ordered demo', empty: true } })).data;
  const at = (pathname = '') => `/company${pathname}?project=${p.id}`;
  assert.equal((await srv.api(at('/bots'), { method: 'PUT', body: { bots: [a.id, b.id] } })).status, 200);
  const chat = (await srv.api(at('/chief-chat'), { method: 'POST' })).data.chatId;
  const body = { steps: [
    { bot: a.id, task: 'Find two ordered demo options', tools: [] },
    { bot: b.id, task: 'Filter the ordered demo options', tools: [] },
  ] };
  const propose = () => srv.asChief(at('/dispatch'), { method: 'PUT', body, headers: { 'X-Chief-Chat': chat } });
  assert.equal((await srv.asChief(at('/dispatch'), { method: 'PUT', body })).status, 403);
  const we = await propose();
  assert.equal(we.status, 200, JSON.stringify(we.data));
  assert.equal((await srv.api(at('/dispatch'), { method: 'PUT', body })).status, 403, 'the owner approves; the manager proposes');
  assert.equal((await srv.api(at(), { method: 'PATCH', body: { never: ['Never make an external request'] } })).status, 200);
  assert.equal((await srv.api(at('/dispatch/approve'), { method: 'POST', body: { review: we.data.dispatch.id } })).status, 409);
  const revised = await propose();
  assert.equal(revised.status, 200);
  const review = revised.data.dispatch.id;
  assert.equal(we.data.dispatch.manager, null);
  const approve = (id) => srv.api(at('/dispatch/approve'), { method: 'POST', body: { review: id } });
  assert.equal((await approve('old')).status, 409);
  assert.equal((await srv.asChief(at('/dispatch/approve'), { method: 'POST', body: { review } })).status, 403);
  srv.hold();
  srv.reply('The recorded result of Scout: A and B.');
  assert.equal((await approve(review)).status, 200);
  const scout = await srv.nextRun((r) => r.stdin.includes('Find two ordered demo options'), 'the reviewed Scout task');
  assert.equal(srv.runs().filter((r) => r.stdin.includes('Filter the ordered demo options')).length, 0);
  srv.release(scout);
  const filter = await srv.nextRun((r) => r.stdin.includes('Filter the ordered demo options'), 'the reviewed Filter task');
  assert.match(filter.stdin, /The recorded result of Scout: A and B\./);
  assert.equal((await approve(review)).status, 200);
  srv.reply('Option A fits.');
  srv.release(filter);
  const board = async () => (await srv.api(at())).data.company?.dispatch;
  assert.ok(await waitFor(async () => (await board())?.steps.every((s) => s.status === 'done'), { what: 'the Board records both completions' }));
  assert.ok((await board()).steps.every((s) => s.outputRunId));
  assert.equal((await board()).result, 'Option A fits.');
  const chiefNotes = async () => (await srv.api(`/chief/chats/${chat}`)).data.messages.filter((m) => m.projectUpdate?.startsWith('dispatch-'));
  await waitFor(async () => (await chiefNotes()).some((m) => /Option A fits\./.test(m.text)), { what: 'the recorded outcome in the Chief chat' });
  await srv.stop();
  srv = await startServer({ dir: srv.dir, env });
  assert.ok((await board()).steps.every((s) => s.status === 'done'));
  assert.equal((await chiefNotes()).length, 1, 'restart did not repeat the Chief’s notice');
  assert.equal(srv.runs().filter((r) => r.stdin.includes('Filter the ordered demo options')).length, 1);
});

test('the assigned Project Manager stages a plan, and a failure, cancellation or refused approval stops later work', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const pm = await makeBot(srv, { name: 'Plan Manager' });
  const a = await makeBot(srv, { name: 'Plan Scout' });
  const b = await makeBot(srv, { name: 'Plan Filter' });
  for (const [stop, result] of [['failed', 'Unused'], ['needs-approval', 'Which one can I check?\n[[choices: A | B]]'], ['permission', 'I still need permission.'], ['login', 'The login was not made.']]) {
    const p = (await srv.api('/company', { method: 'POST', body: { name: `Plan ${stop}`, empty: true } })).data;
    const at = (pathname = '') => `/company${pathname}?project=${p.id}`;
    const body = { project: p.id, steps: [
      { bot: a.id, task: `Scout for ${stop}`, tools: [] },
      { bot: b.id, task: `Filter for ${stop}`, tools: [] },
    ] };
    assert.equal((await srv.api(at('/bots'), { method: 'PUT', body: { bots: [pm.id, a.id, b.id] } })).status, 200);
    assert.equal((await srv.api(at(), { method: 'PATCH', body: { lead: pm.id } })).status, 200);
    const chat = (await srv.api(at('/chief-chat'), { method: 'POST' })).data.chatId;
    assert.equal((await srv.asChief(at('/dispatch'), { method: 'PUT', body, headers: { 'X-Chief-Chat': chat } })).status, 403);
    srv.hold();
    await srv.api(`/bots/${pm.id}/run`, { method: 'POST', body: { prompt: `Stage ${stop} outcome` } });
    const run = await srv.nextRun((r) => r.stdin.includes(`Stage ${stop} outcome`), 'the assigned manager’s own chat');
    const proposed = await self(srv, run.self.env.RUN_TOKEN, 'project-plan', body);
    assert.equal(proposed.status, 201, JSON.stringify(proposed.data));
    srv.release(run);
    const fail = path.join(srv.out, 'fail-PlanScout.txt');
    if (stop === 'failed') fs.writeFileSync(fail, 'Fixture failure.');
    srv.reply(result);
    const review = proposed.data.review;
    const approved = await srv.api(at('/dispatch/approve'), { method: 'POST', body: { review } });
    assert.equal(approved.status, 200, JSON.stringify(approved.data));
    assert.equal(approved.data.dispatch.manager, pm.id);
    const scout = await srv.nextRun((r) => r.stdin.includes(`Scout for ${stop}`), 'the Scout’s first step');
    const card = stop === 'permission' ? await self(srv, scout.self.env.RUN_TOKEN, 'ask', { kind: 'override', rule: 'Do not alter the example file', action: 'Alter the example file', reason: 'Prepare the reviewed output.' }) : null;
    if (card) assert.equal(card.data.ok, true, JSON.stringify(card.data));
    if (stop === 'login') {
      const request = await srv.api('/vault/session/request', { method: 'POST', body: { site: 'reviews.example.com', name: 'Sample login' }, headers: { 'X-Vault-Token': scout.self.env.RUN_TOKEN } });
      assert.equal(request.status, 201, JSON.stringify(request.data));
      assert.equal((await srv.api(`/vault/requests/${request.data.id}`, { method: 'POST', body: { action: 'decline' } })).status, 200);
    }
    srv.release(scout);
    const board = async () => (await srv.api(at())).data.company?.dispatch;
    assert.ok(await waitFor(async () => (await board())?.steps[0].status === (card ? 'needs-approval' : stop === 'login' ? 'stopped' : stop), { what: `the Board records ${stop}` }));
    if (card) {
      const waiting = (await srv.api('/asks?override=1')).data.find((item) => item.kind === 'override');
      assert.ok(waiting, 'the permission is still with the owner');
      assert.equal((await srv.api(`/asks/${waiting.id}`, { method: 'POST', body: { yes: false } })).status, 200);
      assert.equal((await board()).steps[0].status, 'stopped');
    }
    if (stop === 'needs-approval') {
      assert.equal((await srv.api(at('/dispatch/stop'), { method: 'POST', body: { review: 'stale' } })).status, 409);
      assert.equal((await srv.api(at('/dispatch/stop'), { method: 'POST', body: { review } })).status, 200);
      assert.equal((await board()).steps[0].status, 'stopped');
      await waitFor(async () => (await srv.api(`/runs?botId=${pm.id}`)).data.some((run) => run.projectUpdate?.endsWith('-stopped')), { what: 'the recorded Stop notice in the assigned manager’s chat' });
      assert.equal(srv.runs().filter((r) => r.stdin.includes('Stage needs-approval outcome')).length, 1);
    }
    assert.equal((await board()).steps[1].status, 'queued');
    assert.equal(srv.runs().filter((r) => r.stdin.includes(`Filter for ${stop}`)).length, 0);
    fs.rmSync(fail, { force: true });
  }
});

test('startup releases the next step from an already recorded completion, even if its Board status never changed', async (t) => {
  let srv = await startServer();
  t.after(() => srv.stop());
  const a = await makeBot(srv, { name: 'Before Restart' });
  const b = await makeBot(srv, { name: 'After Restart' });
  const p = (await srv.api('/company', { method: 'POST', body: { name: 'Crash boundary', empty: true } })).data;
  const at = (pathname = '') => `/company${pathname}?project=${p.id}`;
  assert.equal((await srv.api(at('/bots'), { method: 'PUT', body: { bots: [a.id, b.id] } })).status, 200);
  const chat = (await srv.api(at('/chief-chat'), { method: 'POST' })).data.chatId;
  const proposal = await srv.asChief(at('/dispatch'), { method: 'PUT', headers: { 'X-Chief-Chat': chat }, body: { steps: [
    { bot: a.id, task: 'Already happened', tools: [] }, { bot: b.id, task: 'Only after restart', tools: [] },
  ] } });
  assert.equal(proposal.status, 200, JSON.stringify(proposal.data));
  await srv.stop();
  const file = path.join(srv.data, 'company.json');
  const saved = readData(srv.data, 'company.json');
  const run = 'completed-predecessor';
  seedRuns(srv, a, [{ id: run, dispatchRun: run, dispatchProject: p.id, trigger: 'project', result: 'Saved before the restart.' }]);
  fs.renameSync(path.join(srv.data, 'runs', `seed-${a.id}-0000.json`), path.join(srv.data, 'runs', `${run}.json`));
  writeData(file, { ...saved, bots: [a.id, b.id], dispatch: { ...saved.dispatch, approved: true, steps: [
    { bot: a.id, task: 'Already happened', tools: [], runId: run, status: 'running' },
    { bot: b.id, task: 'Only after restart', tools: [], runId: 'approved-successor', status: 'queued' },
  ] } });
  srv = await startServer({ dir: srv.dir });
  const successor = await srv.nextRun((r) => r.stdin.includes('Only after restart'));
  assert.match(successor.stdin, /Saved before the restart\./);
  assert.equal((await srv.finished('approved-successor')).status, 'success');
  assert.equal((await srv.api(`/company?project=${p.id}`)).data.company.dispatch.steps[0].outputRunId, run);
  assert.equal(srv.runs().filter((r) => r.stdin.includes('Only after restart')).length, 1);
  assert.equal(srv.runs().filter((r) => r.stdin.includes('Already happened')).length, 0);
});

test('the finished team’s lead hands its output to the next bot and the assigned manager publishes the third step on the Board', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const pm = await makeBot(srv, { name: 'Weekend PM' });
  const a = await makeBot(srv, { name: 'Weekend Scout' });
  const b = await makeBot(srv, { name: 'Budget Keeper' });
  const p = (await srv.api('/company', { method: 'POST', body: { name: 'Weekend demo', empty: true } })).data;
  const at = (pathname = '') => `/company${pathname}?project=${p.id}`;
  assert.equal((await srv.api(at('/bots'), { method: 'PUT', body: { bots: [pm.id, b.id] } })).status, 200);
  assert.equal((await srv.api(at(), { method: 'PATCH', body: { lead: pm.id } })).status, 200);
  const added = await srv.api(at('/teams'), { method: 'POST', body: { name: 'Weekend research', bots: [a.id] } });
  assert.equal(added.status, 200);
  const team = added.data.teams[0];
  const body = { project: p.id, steps: [
    { team: team.id, task: 'Scout three sample weekend options', tools: ['read-only notes'], approvals: [] },
    { bot: b.id, task: 'Filter the weekend options using the budget', tools: [], approvals: [] },
    { bot: pm.id, task: 'Publish the final weekend shortlist on the Board', tools: [], approvals: [] },
  ] };
  srv.hold();
  await srv.api(`/bots/${pm.id}/run`, { method: 'POST', body: { prompt: 'Stage a weekend plan' } });
  const manager = await srv.nextRun((r) => r.stdin.includes('Stage a weekend plan'));
  const proposal = await self(srv, manager.self.env.RUN_TOKEN, 'project-plan', body);
  assert.equal(proposal.status, 201);
  srv.release(manager);
  const review = proposal.data.review;
  const approved = await srv.api(at('/dispatch/approve'), { method: 'POST', body: { review } });
  assert.deepEqual(approved.data.dispatch.steps.map((s) => [s.team || null, s.bot, s.approvals]), [[team.id, a.id, []], [null, b.id, []], [null, pm.id, []]]);
  assert.ok(approved.data.dispatch.steps.every((s) => !('scope' in s) && !('waitedRunId' in s)));
  const scout = await srv.nextRun((r) => r.stdin.includes('Scout three sample'));
  srv.reply('Museum €20, picnic €10, and train €90.');
  srv.release(scout);
  const filter = await srv.nextRun((r) => r.stdin.includes('Filter the weekend options'));
  assert.match(filter.stdin, /Museum €20, picnic €10, and train €90\./);
  srv.reply('Museum and picnic fit.');
  srv.release(filter);
  const report = await srv.nextRun((r) => r.stdin.includes('Publish the final weekend shortlist'));
  assert.match(report.stdin, /Museum and picnic fit\./);
  srv.reply('Shortlist: museum and picnic. No bookings made.');
  srv.release(report);
  await waitFor(async () => (await srv.api(at())).data.company?.dispatch?.result === 'Shortlist: museum and picnic. No bookings made.', { what: 'the manager’s report on the Board' });
});

for (const kind of ['connector-action', 'computer-step']) test(`an expired or dropped ${kind} card never releases the next step`, async (t) => {
  const app = await fakeConnectedApp({ connected: ['gmail'] });
  t.after(() => app.close());
  const env = { ...app.env, BOT_DOT_CONNECTOR_WAIT_MS: '350' };
  let srv = await startServer({ env });
  t.after(() => srv.stop());
  await app.connect(srv);
  const a = await makeBot(srv, { name: 'Connector Scout', connectors: ['gmail'] });
  const b = await makeBot(srv, { name: 'Connector Follower' });
  const p = (await srv.api('/company', { method: 'POST', body: { name: 'Connector expiry', empty: true } })).data;
  const at = (pathname = '') => `/company${pathname}?project=${p.id}`;
  assert.equal((await srv.api(at('/bots'), { method: 'PUT', body: { bots: [a.id, b.id] } })).status, 200);
  const chat = (await srv.api(at('/chief-chat'), { method: 'POST' })).data.chatId;
  const proposal = await srv.asChief(at('/dispatch'), { method: 'PUT', headers: { 'X-Chief-Chat': chat }, body: { steps: [
    { bot: a.id, task: 'Draft a sample email', tools: ['Gmail'], approvals: ['Sending a sample email'] },
    { bot: b.id, task: 'Do not run after an abandoned approval', tools: [] },
  ] } });
  assert.equal(proposal.status, 200);
  assert.deepEqual(proposal.data.dispatch.steps[0].available.connections.map((name) => name.toLowerCase()), ['gmail']);
  assert.deepEqual(proposal.data.dispatch.steps[0].available.tools, (await srv.api(`/bots/${a.id}`)).data.allowedTools);
  assert.equal(typeof proposal.data.dispatch.steps[0].available.computer, 'boolean');
  assert.deepEqual(proposal.data.dispatch.steps[0].tools, ['Gmail'], 'the proposed tools are separate');
  srv.hold();
  assert.equal((await srv.api(at('/dispatch/approve'), { method: 'POST', body: { review: proposal.data.dispatch.id } })).status, 200);
  const work = await srv.nextRun((r) => r.stdin.includes('Draft a sample email'));
  const action = await srv.api('/connectors/session/run', { method: 'POST', headers: { 'X-Run-Token': work.connectors.env.RUN_TOKEN }, body: {
    app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: { recipient_email: 'sample@example.com', subject: 'Demo', body: 'Demo only.' },
  } });
  assert.equal(action.data.needsApproval, true, JSON.stringify(action.data));
  srv.reply('No email was sent.');
  srv.release(work);
  const board = async () => (await srv.api(at())).data.company?.dispatch;
  await waitFor(async () => (await board())?.steps[0].status === 'needs-approval', { what: 'the outstanding approval' });
  await srv.stop();
  const expiredAt = new Date(Date.now() - (require("../lib/asks").CARRY_HOURS + 1) * 3600000).toISOString();
  const cards = readData(srv.data, 'asks.json').map((item) => item.id === action.data.requestId ? { ...item, kind, at: expiredAt, stoppedAt: expiredAt } : item);
  writeData(path.join(srv.data, 'asks.json'), cards);
  srv = await startServer({ dir: srv.dir, env });
  await waitFor(async () => (await board())?.steps[0].status === 'stopped', { what: 'the abandoned approval stopping the plan' });
  assert.equal(srv.runs().filter((r) => r.stdin.includes('Do not run after an abandoned approval')).length, 0);
  assert.equal(app.executed.filter((call) => call.action === 'GMAIL_SEND_EMAIL').length, 0);
});
