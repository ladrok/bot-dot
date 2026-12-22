// boat.dev as an HTTP server for tests that start the account's server (BOT_DOT_BOAT_URL): `GET /me` says what the key is
// worth (boat_refusedkey…: 401, boat_billingkey…: 402, boat_downkey…: 500, any other: ok); machines are made, found and
// deleted by the key that made them (another key finds none, as at boat.dev). `hang` makes every other call wait for ever.
//
// Its file API (#1747), as docs.boat.dev/api describes it: `PUT /sandboxes/:id/files` for up to 5 MiB, and an address for
// one large file (`files/upload-url`, `files/download-url`), which takes and gives the bytes with no key. What arrived
// is in `files` (path -> Buffer). `state.run(command, { id, files })` answers a command ({ exitCode, stdout }); `state.answer`
// ({ status, code }) refuses every call to a machine; `state.fail` ({ status, code }) every file sent to it; `state.cut` keeps
// only that many bytes of one, as a transfer that broke off; `state.halt` machine ids
// are stopped; `state.desktopUrl` is the address of every desktop's stream.
const http = require('node:http');
const { randomBytes } = require('node:crypto');

async function fakeBoatHttp() {
  const seen = []; // { method, path, key }
  const machines = new Map(); // id -> { key, name }
  const state = { hang: false, failDelete: false, n: 0, run: null, answer: null, fail: null, cut: null, desktopUrl: '', halt: new Set() };
  const files = new Map(); // path on a machine -> its bytes
  const signed = new Map(); // token -> { way, path }
  const cut = (bytes) => (state.cut === null ? bytes : bytes.subarray(0, state.cut));
  const large = async (req, res, token) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    seen.push({ method: req.method, path: '/signed', key: String(req.headers.authorization || ''), size: Buffer.concat(chunks).length });
    const to = signed.get(token);
    if (!to || req.method !== (to.way === 'upload' ? 'PUT' : 'GET')) { res.writeHead(403); return res.end(); }
    if (state.fail) { res.writeHead(state.fail.status); return res.end(); }
    if (to.way === 'upload') { files.set(to.path, cut(Buffer.concat(chunks))); res.writeHead(200); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    return res.end(cut(files.get(to.path) || Buffer.alloc(0)));
  };
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/signed/')) return large(req, res, req.url.slice(8));
    const key = String(req.headers.authorization || '').replace(/^Bearer /, '');
    const path = new URL(req.url, 'http://x').pathname.replace(/^\/api\/v1/, '');
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { /* none */ }
      seen.push({ method: req.method, path, key, body });
      const reply = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
      if (path === '/me') {
        if (key.startsWith('boat_refusedkey')) return reply(401, { ok: false, code: 'unauthorized' });
        if (key.startsWith('boat_billingkey')) return reply(402, { ok: false, code: 'payment_required' });
        if (key.startsWith('boat_downkey')) return reply(500, { ok: false });
        return reply(200, { ok: true });
      }
      if (state.hang) return;
      if (path === '/sandboxes' && req.method === 'POST') {
        const id = `bx_${String(++state.n).padStart(8, 'f')}`;
        machines.set(id, { key, name: body?.name });
        return reply(202, { ok: true, sandbox: { id, state: 'provisioning' } });
      }
      const m = path.match(/^\/sandboxes\/(bx_[a-z0-9]+)(?:\/(.+))?$/);
      const box = m && machines.get(m[1]);
      if (!box || box.key !== key) return reply(404, { ok: false, code: 'not_found' });
      if (!m[2] && req.method === 'DELETE') {
        if (state.failDelete) return reply(500, { ok: false, code: 'internal' });
        machines.delete(m[1]);
        return reply(200, { ok: true });
      }
      if (state.answer) return reply(state.answer.status, { ok: false, code: state.answer.code });
      if (!m[2]) return reply(200, { ok: true, sandbox: { id: m[1], state: state.halt.has(m[1]) ? 'archived' : 'ready' } });
      if (m[2] === 'stop') { state.halt.add(m[1]); return reply(202, { ok: true }); }
      if (m[2] === 'resume') { state.halt.delete(m[1]); return reply(202, { ok: true }); }
      if (state.halt.has(m[1])) return reply(409, { ok: false, code: 'machine_not_running' });
      if (m[2] === 'files' && req.method === 'PUT') {
        if (state.fail) return reply(state.fail.status, { ok: false, code: state.fail.code });
        const bytes = Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8');
        if (bytes.length > 5 * 1024 * 1024) return reply(413, { ok: false, code: 'file_too_large' });
        files.set(body.path, cut(bytes));
        return reply(200, { ok: true, path: body.path, size: bytes.length });
      }
      const way = m[2].match(/^files\/(upload|download)-url$/)?.[1];
      if (way) {
        const token = randomBytes(12).toString('hex');
        signed.set(token, { way, path: body.path });
        return reply(200, { ok: true, url: `http://${req.headers.host}/signed/${token}`, method: way === 'upload' ? 'PUT' : 'GET', path: body.path, expiresAt: new Date(Date.now() + 600_000).toISOString() });
      }
      if (m[2] === 'desktop' && state.desktopUrl) return reply(200, { ok: true, desktopUrl: state.desktopUrl });
      if (m[2] === 'host') return reply(200, { ok: true, url: 'https://screen.invalid/?_token=t' });
      if (m[2] === 'commands' && state.run) {
        const r = state.run(body.command, { id: m[1], files });
        if (r) return reply(200, { ok: true, exitCode: 0, stdout: '', stderr: '', timedOut: false, ...r });
      }
      return reply(200, { ok: true, exitCode: 0, stdout: '', stderr: '', timedOut: false });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    seen, machines, state, files,
    close: () => { server.closeAllConnections?.(); server.close(); },
  };
}

module.exports = { fakeBoatHttp };
