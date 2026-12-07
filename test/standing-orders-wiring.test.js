// Standing orders through the real server (ADR 322, #1950): the owner's yes to a prepared action's card is kept with its kind, the Chief lists
// and ends orders by chat, no order can be given for a mail or the answer to an invitation (by the route, by the tool, or by writing the
// settings file), and a look that has nothing on offer is told nothing of them. The steps a standing order takes are tested with each kind
// that can stand (test/standing-todo.test.js, and the time block's when it is in): the cards of this file's base, a mail and an invitation, cannot.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT, startServer, fakeConnectedApp } = require('./helpers');
const { rpcClient } = require('./memory-helpers');

const answers = {};
const fails = {};
let app, srv;
before(async () => {
  app = await fakeConnectedApp({ connected: ['googlecalendar'], fails, answers, authed: ['GOOGLECALENDAR_PATCH_EVENT'] });
  srv = await startServer({ env: { ...app.env, BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await app.connect(srv);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  await srv.api('/settings', { method: 'PUT', body: { unaskedPerDay: 10 } });
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); app.close(); });

const isLook = (x) => x.args.includes('🧭 Chief of Staff · look');
const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const tap = (chatId, index, answer) => srv.api(`/chief/chats/${chatId}/messages/${index}/prepared`, { method: 'POST', body: { answer } });
const offersFile = () => { try { return JSON.parse(fs.readFileSync(path.join(srv.data, 'offers.json'), 'utf8')).offers; } catch { return []; } };
const freshDay = () => { const f = path.join(srv.data, 'looks.json'); const s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; fs.writeFileSync(f, JSON.stringify({ ...s, posted: 0, bots: 0, overDay: undefined })); };
const hours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const event = (id) => ({
  id, summary: `Workshop ${id}`, status: 'confirmed', eventType: 'default', start: { dateTime: hours(30) }, end: { dateTime: hours(31) },
  organizer: { email: 'anna@example.com', displayName: 'Anna Kowalska' },
  attendees: [{ email: 'anna@example.com', organizer: true, responseStatus: 'accepted' }, { email: 'me@example.com', self: true, responseStatus: 'needsAction' }],
});

// A plain look that reads the calendar and ends its message with an invitation's card. Returns the chat and the message's place.
async function invitationCard(t, id) {
  freshDay();
  srv.hold();
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const rec = await srv.nextRun(isLook, 'the look');
  answers.GOOGLECALENDAR_EVENTS_LIST = { items: [event(id)] };
  const tools = rpcClient(t, 'connectors-mcp.js', rec.connectors.env);
  const r = await tools.call('connector_run', { app: 'googlecalendar', action: 'GOOGLECALENDAR_EVENTS_LIST', arguments: { calendarId: 'primary' } });
  assert.ok(!r.isError, JSON.stringify(r));
  srv.reply(`Anna invited you.\n\n[[invite]]\nEvent: ${id}\nAnswer: accept\n[[/invite]]`);
  srv.unhold();
  srv.release(rec);
  const done = (await looking).data;
  assert.deepEqual([done.looked, done.posted], [true, true], JSON.stringify(done));
  const chat = await chatOf(done.chatId);
  return { chatId: done.chatId, index: chat.messages.length - 1 };
}

test("the owner's yes to a card is kept in the record of answered offers with the kind of the card; Not now keeps nothing", async (t) => {
  const before = offersFile().length;
  const a = await invitationCard(t, 'evtA');
  assert.equal((await tap(a.chatId, a.index, 'no')).status, 200);
  assert.equal(offersFile().length, before, 'Not now is not a no to the kind, and no yes');
  const b = await invitationCard(t, 'evtB');
  assert.equal((await tap(b.chatId, b.index, 'accept')).status, 200);
  const kept = offersFile().slice(before);
  assert.equal(kept.length, 1);
  assert.deepEqual([kept[0].answer, kept[0].kind, kept[0].source, kept[0].by.id], ['yes', 'invite', 'card', 'chief']);
  assert.equal(kept[0].text, 'Workshop evtB');
  // a tap that failed is no yes
  const c = await invitationCard(t, 'evtC');
  fails.GOOGLECALENDAR_PATCH_EVENT = 'HTTP 429 too many requests';
  assert.equal((await tap(c.chatId, c.index, 'accept')).data.state, 'failed');
  delete fails.GOOGLECALENDAR_PATCH_EVENT;
  assert.equal(offersFile().length, before + 1);
});

test('no order stands to start with, and an Undo on a card that botdot did not take by itself changes nothing', async (t) => {
  assert.deepEqual((await srv.api('/settings/standing-orders')).data, { standingOrders: [], stepsToday: 0, limit: 5 });
  const a = await invitationCard(t, 'evtD');
  const r = await tap(a.chatId, a.index, 'undo');
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.error, 'There is nothing to take back on that message.');
  assert.equal((await chatOf(a.chatId)).messages[a.index].prepared.state, 'ready');
  const done = await tap(a.chatId, a.index, 'accept');
  assert.equal(done.data.state, 'sent');
  assert.deepEqual((await tap(a.chatId, a.index, 'undo')).data.error, 'There is nothing to take back on that message.', 'a tapped step is not taken back');
});

test('a standing order for a mail or the answer to an invitation cannot be given: not by the route, the Chief, or the settings', async (t) => {
  for (const kind of ['mail', 'invite', 'send', 'nothing']) {
    const r = await srv.api('/settings/standing-orders', { method: 'PUT', body: { allow: kind } });
    assert.equal(r.status, 400, kind);
    assert.match(r.data.error, /only a step that reaches no one can/i);
  }
  assert.equal((await srv.api('/settings/standing-orders', { method: 'PUT', body: {} })).status, 400);
  // the settings route does not take them
  await srv.api('/settings', { method: 'PUT', body: { standingOrders: { mail: { since: '2026-12-01T00:00:00.000Z' } } } });
  const file = path.join(srv.data, 'settings.json');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).standingOrders, undefined, 'the settings route leaves them to their own');
  // the file edited by hand
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), standingOrders: { mail: { since: '2026-12-01T00:00:00.000Z' }, invite: { since: '2026-12-01T00:00:00.000Z' } } }));
  assert.deepEqual((await srv.api('/settings/standing-orders')).data.standingOrders, []);
  assert.equal((await srv.asChief('/settings/standing-orders')).status, 200, 'the Chief may read them');
  // the card of an invitation still waits for the tap
  const m = await invitationCard(t, 'evtE');
  assert.equal((await chatOf(m.chatId)).messages[m.index].prepared.state, 'ready', 'an invitation is never answered by itself');
});

test('the Chief changes them only in a turn the owner started, a bot never, and ending one that is not there is a 404', async () => {
  const chief = await srv.asChief('/settings/standing-orders', { method: 'PUT', body: { allow: 'todo' } });
  assert.equal(chief.status, 403);
  assert.match(chief.data.error, /only in a turn the user started/);
  assert.equal((await srv.asChief('/settings/standing-orders/todo', { method: 'DELETE' })).status, 403);
  const owner = await srv.api('/settings/standing-orders/todo', { method: 'DELETE' });
  assert.equal(owner.status, 404);
  assert.match(owner.data.error, /no standing order for that kind/);
});

test('the look is told nothing of standing orders while none is on offer', async () => {
  freshDay();
  srv.hold();
  const looking = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const rec = await srv.nextRun(isLook, 'the look');
  assert.doesNotMatch(rec.system, /Standing orders on offer/);
  assert.doesNotMatch(rec.stdin, /Standing orders on offer/);
  assert.doesNotMatch(rec.system, /\[\[standing:/);
  srv.reply('NOTHING');
  srv.unhold();
  srv.release(rec);
  await looking;
  // a line it makes up is no question
  freshDay();
  srv.hold();
  const again = srv.api('/chief/look', { method: 'POST', body: { kind: 'look' } });
  const second = await srv.nextRun(isLook, 'the look');
  srv.reply('Something to say.\n[[standing: todo]]');
  srv.unhold();
  srv.release(second);
  const r = (await again).data;
  assert.equal(r.posted, true);
  const m = (await chatOf(r.chatId)).messages.at(-1);
  assert.equal(m.text, 'Something to say.', 'the mark is not shown');
  assert.equal(m.standing, undefined, 'and asks nothing');
  assert.equal(m.choices, undefined);
});

// ---------- the Chief's tool ----------

async function toolsServer(t, lookMode) {
  const requests = [];
  const api = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { requests.push({ method: req.method, url: req.url, body }); res.setHeader('Content-Type', 'application/json'); res.end('{}'); });
  });
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  const child = spawn(process.execPath, ['lib/mcp-server.js'], { cwd: ROOT, env: { PATH: process.env.PATH, BOT_DOT_URL: `http://127.0.0.1:${api.address().port}`, ...(lookMode ? { BOT_DOT_LOOK: '1' } : {}) }, stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => { child.kill(); api.close(); });
  const waiting = new Map();
  let buf = '';
  child.stdout.on('data', (c) => {
    buf += c;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) { const msg = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1); waiting.get(msg.id)?.(msg); }
  });
  let id = 0;
  const call = (method, params) => new Promise((resolve) => { waiting.set(++id, resolve); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  return { requests, call };
}

test('the Chief has one tool to show the standing orders and end one; a look has none', async (t) => {
  const s = await toolsServer(t, false);
  const tool = (await s.call('tools/list')).result.tools.find((x) => x.name === 'standing_orders');
  assert.ok(tool);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ['allow', 'end']);
  assert.match(tool.description, /never sending a mail, answering an invitation, paying or deleting/);
  await s.call('tools/call', { name: 'standing_orders', arguments: {} });
  await s.call('tools/call', { name: 'standing_orders', arguments: { end: 'todo' } });
  await s.call('tools/call', { name: 'standing_orders', arguments: { allow: 'mail' } });
  assert.deepEqual(s.requests.map((q) => [q.method, q.url, q.body]), [
    ['GET', '/api/settings/standing-orders', ''],
    ['DELETE', '/api/settings/standing-orders/todo', ''],
    ['PUT', '/api/settings/standing-orders', '{"allow":"mail"}'],
  ]);
  const both = await s.call('tools/call', { name: 'standing_orders', arguments: { end: 'todo', allow: 'todo' } });
  assert.match(both.result.content[0].text, /end or allow, not both/);
  const reading = await toolsServer(t, true);
  assert.match((await reading.call('tools/call', { name: 'standing_orders', arguments: { end: 'todo' } })).error?.message || '', /Unknown tool/, 'a look has no such tool, also by name');
  assert.equal(reading.requests.length, 0);
});
