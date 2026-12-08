// The own PC through the account's server and a stand-in front door (ADR 330): the owner asks for a line, the PC fetches the
// script and the connector and trades the code once for its key, a fake connector dials /link with it and shows as
// connected with what it said of itself, then away with a time; Remove tells it to stop; only the owner makes a line or
// removes the PC; a bot's computer is not the PC yet. The marked requests reach nothing else of botdot.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, waitFor } = require('./helpers');
const { connector, dial } = require('./own-pc-helpers');

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });

const ADMIN = { 'X-Botdot-Room': '1' };
const HOST = 'hq.example';
// A request as the front door passes it on: it names the address it was reached at (botdot learns its own from the last
// one), which fetch cannot set.
const call = (p, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: srv.port, path: p, method, agent: false, headers: { Host: HOST, 'X-Bot-Dot': '1', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => {
      const out = Buffer.concat(chunks).toString('utf8');
      let data = null;
      try { data = JSON.parse(out); } catch { /* not JSON */ }
      resolve({ status: res.statusCode, headers: res.headers, text: out, data });
    });
  });
  req.on('error', reject);
  req.end(body ? JSON.stringify(body) : undefined);
});
const api = (p, o) => call(`/api${p}`, o);
const asChief = (p, o = {}) => api(p, { ...o, headers: { 'X-Chief-Key': srv.chiefKey, ...o.headers } });
const state = async () => (await api('/settings/own-pc')).data;

test('announced in features, and nothing is linked at first', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('own-pc'));
  assert.ok((await srv.api('/version')).data.features.includes('own-pc-screen'), 'the screens and browsers are there (#2124)');
  assert.deepEqual((await srv.api('/settings/own-pc')).data, { linked: false, connected: false, reachable: false }, 'reached at the loopback');
  assert.deepEqual(await state(), { linked: false, connected: false, reachable: true });
});

test('a botdot that only this computer reaches makes no line', async () => {
  const r = await srv.api('/settings/own-pc/line', { method: 'POST' });
  assert.equal(r.status, 409);
  assert.equal(r.data.reachable, false);
  assert.equal(r.data.error, "A PC can't reach your botdot yet.");
});

test('only the owner makes a line or removes the PC: the Chief and the front door\'s own header get 403', async () => {
  assert.equal((await asChief('/settings/own-pc/line', { method: 'POST' })).status, 403);
  assert.equal((await api('/settings/own-pc/line', { method: 'POST', headers: ADMIN })).status, 403);
  assert.equal((await asChief('/settings/own-pc', { method: 'DELETE' })).status, 403);
  assert.equal((await api('/settings/own-pc', { method: 'DELETE', headers: ADMIN })).status, 403);
  // The Chief reads it in computer_status, and cannot read the route itself.
  assert.equal((await asChief('/settings/own-pc')).status, 403);
  const status = (await asChief('/computer/own-pc')).data;
  assert.equal(status.linked, false);
  assert.match(status.text, /No own PC is linked/);
  assert.equal((await asChief('/computer/own-pc', { method: 'DELETE' })).status, 403);
});

let key;
test('a line is the front door\'s address with the account and the code; its script, connector and trade are served without a session, once', async () => {
  const made = await api('/settings/own-pc/line', { method: 'POST' });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const m = /^curl -fsSL (http:\/\/hq\.example\/connect\/tester\/([A-Za-z0-9_-]{32})) \| sudo sh$/.exec(made.data.line);
  assert.ok(m, made.data.line);
  assert.equal(made.data.scriptUrl, m[1]);
  assert.ok(Date.parse(made.data.expires) > Date.now() + 9 * 60_000);
  const code = m[2];

  const script = await call(`/connect/tester/${code}`);
  assert.equal(script.status, 200);
  assert.match(script.headers['content-type'], /^text\/x-shellscript/);
  assert.ok(script.text.startsWith('#!/bin/sh'));
  assert.ok(script.text.includes(`BASE='http://hq.example/connect/tester/${code}'`));
  assert.ok(script.text.includes("LINK='ws://hq.example/link/tester'"));
  const py = await call(`/connect/tester/${code}/connector.py`);
  assert.equal(py.status, 200);
  assert.match(py.text, /^#!\/usr\/bin\/env python3/);
  // Reading them uses nothing up. Only the trade does, and only once.
  assert.equal((await call(`/connect/tester/${code}`)).status, 200);
  const trade = await call(`/connect/tester/${code}/trade`, { method: 'POST' });
  assert.equal(trade.status, 200);
  assert.match(trade.text, /^[A-Za-z0-9_-]{43}$/);
  key = trade.text;
  assert.equal((await call(`/connect/tester/${code}/trade`, { method: 'POST' })).status, 404, 'a second use is refused');
  assert.equal((await call(`/connect/tester/${code}`)).status, 404, 'a used code gives no script');
  assert.equal((await call(`/connect/tester/${code}/connector.py`)).status, 404);
  assert.equal((await call(`/connect/tester/${'A'.repeat(32)}`)).status, 404, 'a code never made');
  assert.equal((await call(`/connect/other/${code}`)).status, 404, "another account's address");
  assert.deepEqual({ ...(await state()), linkedAt: undefined }, { linked: true, connected: false, reachable: true, bots: 0, linkedAt: undefined });
});

test('the marked routes reach nothing else of botdot, and an unmarked request to them is no line', async () => {
  // Through the stand-in a client's own mark is stripped, as the real front door strips it.
  const forged = await call('/api/bots', { headers: { 'X-Botdot-Link': '1' } });
  assert.equal(forged.status, 200, 'an ordinary API request, the mark stripped');
  assert.equal((await call('/api/connect/' + 'A'.repeat(32))).status, 404);
  const none = await call('/link/tester');
  assert.notEqual(none.status, 200);
});

test('a connector with the key connects: connected with its name, CPUs and memory; away with a time when it goes; refused with a wrong key', async () => {
  assert.equal((await dial({ port: srv.port, headers: { Host: HOST, 'X-Botdot-Key': 'wrong' } })).status, 401);
  assert.equal((await dial({ port: srv.port, path: '/link/other', headers: { Host: HOST, 'X-Botdot-Key': key } })).status, 401, "another account's address");
  const { ws } = await connector({ port: srv.port, key, headers: { Host: HOST }, hello: { host: 'spare-pc', cpus: 6, memory: 16 * 1024 ** 3 } });
  const s = await state();
  assert.equal(s.connected, true);
  assert.deepEqual([s.name, s.cpus, s.memory], ['spare-pc', 6, 16 * 1024 ** 3]);
  assert.ok(s.since);
  const status = (await asChief('/computer/own-pc')).data;
  assert.equal(status.connected, true);
  assert.match(status.text, /^Own PC \(spare-pc, 6 CPUs, 16\.0 GB memory, Ubuntu 24\.04\.5 LTS\): Connected since .* No bot works on it yet\.$/);
  ws.close();
  await waitFor(async () => !(await state()).connected, { what: 'away' });
  const away = await state();
  assert.ok(away.awaySince);
  assert.equal(away.name, 'spare-pc');
  assert.match((await asChief('/computer/own-pc')).data.text, /Away since /);
});

test('Remove forgets the key, tells the connected connector to stop and refuses it afterwards', async () => {
  const { ws } = await connector({ port: srv.port, key, headers: { Host: HOST } });
  const r = await api('/settings/own-pc', { method: 'DELETE' });
  assert.equal(r.status, 200);
  assert.equal(r.data.removed, true);
  assert.equal((await ws.next((o) => o.type === 'removed')).type, 'removed');
  await waitFor(() => ws.closed, { what: 'closed' });
  assert.equal((await dial({ port: srv.port, headers: { Host: HOST, 'X-Botdot-Key': key } })).status, 401);
  assert.equal((await state()).linked, false);
  assert.equal((await api('/settings/own-pc', { method: 'DELETE' })).data.removed, false);
});
