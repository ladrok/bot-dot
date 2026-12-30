// Requests passed on by the front door (front-door.js ONE_ANSWER) and files sent whole (lib/routes/files.js download). Uploads, downloads, the live feed and a WebSocket go through a real front door as before.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { startFrontDoor } = require('./front-door-helpers');
const { startServer, makeBot, freePort, waitFor, trackStandIn } = require('./helpers');
const store = require('../lib/front-door/store');
const files = require('../lib/routes/files');
const reads = require('../lib/principal-fs'); // what download() reads with

const session = (door, account) => {
  const doors = store.open(door.data);
  doors.importAccount(account);
  return { Cookie: `botdot_session=${doors.newSession(account, 'web')}`, 'X-Bot-Dot': '1' };
};

test('an answer that breaks off ends for the owner too', async (t) => {
  const door = await startFrontDoor();
  t.after(() => door.stop());
  const owner = session(door, 'ann');
  fs.mkdirSync(path.join(door.sockets, 'ann'), { recursive: true, mode: 0o700 });
  const account = net.createServer((s) => { s.on('error', () => {}); s.once('data', () => s.end('HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nok')); });
  await new Promise((r) => account.listen(path.join(door.sockets, 'ann', 'botdot.sock'), r));
  t.after(() => account.close());
  trackStandIn(account);
  const closed = await new Promise((resolve, reject) => {
    const late = setTimeout(() => { s.destroy(); resolve(false); }, 5000);
    const s = net.connect(door.port, '127.0.0.1', () => s.write(`GET /x HTTP/1.1\r\nHost: ${new URL(door.origin).host}\r\nCookie: ${owner.Cookie}\r\n\r\n`));
    s.resume();
    s.on('close', () => { clearTimeout(late); resolve(true); });
    s.on('error', reject);
  });
  assert.ok(closed, 'the connection is closed, and the owner is not left waiting for the rest');
});

// A server whose every answer is download() of `file`: `get` reads it as a client does, `wire` all the connection carried.
async function serving(t, file) {
  const server = http.createServer((req, res) => {
    try { files.download(res, file, path.basename(file), 'no-store'); } catch (e) { res.writeHead(500); res.end(e.message); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const get = () => new Promise((resolve, reject) => http.get({ port: server.address().port, host: '127.0.0.1', agent: false }, (res) => { const got = []; res.on('data', (c) => got.push(c)); res.on('end', () => resolve({ status: res.statusCode, length: res.headers['content-length'], body: Buffer.concat(got).toString() })); res.on('error', reject); }).on('error', reject));
  const wire = () => new Promise((resolve, reject) => { let got = ''; const s = net.connect(server.address().port, '127.0.0.1', () => s.write('GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')); s.on('data', (c) => { got += c; }); s.on('close', () => resolve(got.slice(got.indexOf('\r\n\r\n') + 4))); s.on('error', reject); });
  return { get, wire };
}
const scratch = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-answer-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
// What happens to the file between the moment its length is read and the moment it is.
const afterStat = (t, then) => { const stat = reads.statSync; t.mock.method(reads, 'statSync', (...a) => { const st = stat(...a); then(); return st; }); };

test('an empty file and a large one are sent whole; one that is gone before it is read is answered as gone', async (t) => {
  const file = path.join(scratch(t), 'notes.txt');
  const { get } = await serving(t, file);
  fs.writeFileSync(file, '');
  assert.deepEqual(await get(), { status: 200, length: '0', body: '' });
  const large = 'x'.repeat(3_000_000);
  fs.writeFileSync(file, large);
  const got = await get();
  assert.deepEqual([got.status, got.length, got.body === large], [200, '3000000', true]);
  afterStat(t, () => fs.rmSync(file, { force: true }));
  for (const when of ['after its length was read', 'before']) {
    const gone = await get();
    assert.deepEqual([gone.status, JSON.parse(gone.body)], [404, { error: 'This file is gone.', state: 'gone' }], when);
  }
});

test('large uploads, downloads, a video, the live feed and a WebSocket pass through a real front door', async (t) => {
  const srv = await startServer({ account: 'ann' });
  t.after(() => srv.stop());
  const door = await startFrontDoor({ sockets: path.join(srv.dir, 'fd') });
  t.after(() => door.stop());
  const owner = session(door, 'ann');
  const host = new URL(door.origin).host;
  const bot = await makeBot(srv);
  const bytes = crypto.randomBytes(20 * 1024 * 1024);
  // chunked: a body whose length is not said before it.
  const upload = (name, body, chunked) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: door.port, agent: false, method: 'POST', path: `/api/uploads?to=bot:${bot.id}`, headers: { ...owner, Host: host, 'X-File-Name': name, 'Content-Type': 'application/octet-stream', ...(chunked ? { 'Transfer-Encoding': 'chunked' } : { 'Content-Length': body.length }) } }, (res) => { let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(text) })); });
    req.on('error', reject);
    for (let i = 0; i < body.length; i += 1 << 20) req.write(body.subarray(i, i + (1 << 20)));
    req.end();
  });
  for (const [name, chunked] of [['film.mp4', false], ['film-2.mp4', true]]) {
    const sent = await upload(name, bytes, chunked);
    assert.equal(sent.status, 201, JSON.stringify(sent.data));
    const p = `/api/bots/${bot.id}/path?path=${encodeURIComponent(sent.data.file)}`;
    // A player asks for a part first; botdot has no parts, and answers with the whole file, as HTTP allows.
    for (const headers of [{}, { Range: 'bytes=0-1' }]) {
      const got = await door.request('GET', p, { headers: { ...owner, ...headers } });
      assert.equal(got.status, 200, got.text.slice(0, 200));
      assert.equal(got.headers['content-length'], String(bytes.length));
      assert.ok(got.bytes.equals(bytes));
    }
  }
  assert.equal((await door.request('POST', '/api/bots', { headers: owner, body: { name: 'Large', prompt: 'x'.repeat(1_000_000) } })).status, 413, 'botdot\'s own answer to a body just over its limit');

  // The live feed stays open and carries what happens while other requests come and go.
  const feed = await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: door.port, agent: false, path: '/api/events', headers: { ...owner, Host: host } }, resolve).on('error', reject));
  t.after(() => feed.destroy());
  assert.match(feed.headers['content-type'], /^text\/event-stream/);
  let heard = '';
  feed.on('data', (c) => { heard += c; });
  await waitFor(() => heard.includes('event: hello'), { what: 'the feed to open' });
  assert.equal((await door.request('POST', `/api/bots/${bot.id}/run`, { headers: owner, body: { prompt: 'Hi' } })).status, 201);
  await waitFor(() => heard.includes('event: run_finished'), { what: 'the run on the feed' });

  // An own PC's WebSocket gets the account's own answer.
  assert.match(await door.upgrade('/link/ann', { 'X-Botdot-Key': 'wrong' }), /^HTTP\/1\.1 401/);
});
