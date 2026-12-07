// A local receiver for Composio's webhook deliveries, to answer points 1, 3 and 6 of #1936 on a TEST project.
// Not run by the research ticket (no test key was available). Node 22, no dependencies.
//
//   node receiver.mjs --selftest            checks the verifier against itself, offline (no Composio, no key)
//   COMPOSIO_WEBHOOK_SECRET=... node receiver.mjs [port]     listens on 127.0.0.1 (default 8787)
//
// It checks each delivery the way Composio's page "Receiving events" says (HMAC-SHA256 over
// "<webhook-id>.<webhook-timestamp>.<raw body>", base64, header `webhook-signature: v1,<signature>`, 300 s tolerance,
// the timestamp a whole number of seconds, the signature compared in constant time, an empty secret never accepted),
// flags (does not refuse) a webhook-id it has seen before (replay), and prints ONE line per delivery: when it arrived, the type, the trigger,
// the connected account and the user, and how late it is against the event's own timestamp. It never prints or stores
// a body, so no mail text, subject or address of the test account reaches a log.
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const TOLERANCE_S = 300;
const MAX_BODY = 1024 * 1024; // a webhook event is small; a bigger body is refused (413) without being read on
const MAX_SEEN = 10_000;
const seen = new Map(); // webhook-id -> ms, the oldest dropped past MAX_SEEN so a flood of signed ids cannot grow it without end

// The secrets worth trying: the string as Composio shows it, and, if it starts with "whsec_", the Standard Webhooks
// form (its base64 part decoded). Composio's sample code uses the first; the open standard its header names follow, the second.
// An empty key is never offered: an HMAC with an empty key is one anybody can compute.
const keysOf = (secret) => {
  const keys = [Buffer.from(secret)];
  if (secret.startsWith('whsec_')) keys.push(Buffer.from(secret.slice(6), 'base64'));
  return keys.filter((k) => k.length > 0);
};

// Header values and request lines come from the sender: print them as a JSON string, never raw, so a log line stays one line.
const clean = (v) => JSON.stringify(String(v).slice(0, 200));

// { ok, why, form } for one delivery. `body` is the raw bytes (a Buffer) or a string; it is signed as received, never re-encoded.
// The header may hold several space-separated signatures (a secret being rotated); only the `v1,` ones count.
export function verify({ id, timestamp, signature, body, secret, now = Date.now() }) {
  if (!id || !timestamp || !signature) return { ok: false, why: 'a header is missing' };
  if (String(id).length > 256) return { ok: false, why: 'webhook-id too long' };
  // Only whole seconds: Number('abc') is NaN, and `Math.abs(NaN) > 300` is false, which would let a signed delivery of any age through.
  if (!/^\d{1,15}$/.test(String(timestamp))) return { ok: false, why: 'timestamp is not a whole number of seconds' };
  if (Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE_S) return { ok: false, why: 'timestamp too far from the clock' };
  const given = String(signature).split(' ').filter((s) => s.startsWith('v1,')).map((s) => Buffer.from(s.slice(3)));
  if (given.length === 0) return { ok: false, why: 'no v1 signature' };
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  for (const [i, key] of keysOf(secret).entries()) {
    const expected = Buffer.from(crypto.createHmac('sha256', key).update(`${id}.${timestamp}.`).update(raw).digest('base64'));
    // timingSafeEqual throws on buffers of different byte lengths, so compare the lengths first, on bytes (not string length).
    if (given.some((g) => g.length === expected.length && crypto.timingSafeEqual(g, expected))) return { ok: true, form: i === 0 ? 'secret as shown' : 'whsec_ base64-decoded' };
  }
  return { ok: false, why: 'signature does not match' };
}

function selftest() {
  const secret = 'whsec_' + Buffer.from('a test secret of thirty-two bytes!!').toString('base64');
  const body = JSON.stringify({ id: 'msg_1', type: 'composio.trigger.message', metadata: { user_id: 'u' }, data: {} });
  const now = Date.now(); const ts = String(Math.floor(now / 1000));
  const signAt = (t, key, b = body) => 'v1,' + crypto.createHmac('sha256', key).update(`msg_1.${t}.`).update(b).digest('base64');
  const sign = (key) => signAt(ts, key);
  const shown = Buffer.from(secret);
  const check = (name, got, want) => { if (got !== want) { console.error(`FAIL ${name}`); process.exitCode = 1; } else console.log(`ok   ${name}`); };
  const run = (o) => verify({ id: 'msg_1', timestamp: ts, signature: sign(shown), body, secret, now, ...o }).ok;
  check('secret as shown', run({}), true);
  check('whsec_ decoded', run({ signature: sign(Buffer.from(secret.slice(6), 'base64')) }), true);
  check('two signatures, the second right', run({ signature: 'v1,AAAA ' + sign(shown) }), true);
  check('body as a Buffer', run({ body: Buffer.from(body) }), true);
  check('body changed', run({ body: body + ' ' }), false);
  check('too old', run({ timestamp: String(Number(ts) - 301), signature: signAt(String(Number(ts) - 301), shown) }), false);
  check('too far in the future', run({ timestamp: String(Number(ts) + 301), signature: signAt(String(Number(ts) + 301), shown) }), false);
  check('just inside the tolerance', run({ timestamp: String(Number(ts) - 299), signature: signAt(String(Number(ts) - 299), shown) }), true);
  // A timestamp that is not a whole number must never pass the age check, even with a signature that matches it.
  for (const bad of ['abc', 'NaN', 'Infinity', '-5', '1.5', '1e3', '0x10', ' 12', '12 ', '+12', '1'.repeat(40)]) {
    check(`timestamp ${JSON.stringify(bad)} refused`, run({ timestamp: bad, signature: signAt(bad, shown) }), false);
  }
  check('a header missing', run({ id: undefined }), false);
  check('signature without the v1 prefix', run({ signature: sign(shown).slice(3) }), false);
  check('signature with another version', run({ signature: 'v2,' + sign(shown).slice(3) }), false);
  check('signature of other bytes, same string length (no throw)', run({ signature: 'v1,' + 'é'.repeat(sign(shown).length - 3) }), false);
  check('empty signature value', run({ signature: 'v1,' }), false);
  check('empty secret', run({ secret: '' }), false);
  check('"whsec_" alone: an empty key is not a key', run({ secret: 'whsec_', signature: signAt(ts, Buffer.alloc(0)) }), false);
  check('id too long', run({ id: 'x'.repeat(300) }), false);
}

if (process.argv.includes('--selftest')) selftest();
else if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const secret = (process.env.COMPOSIO_WEBHOOK_SECRET || '').trim();
  if (!secret) { console.error('Set COMPOSIO_WEBHOOK_SECRET (the test project webhook subscription\'s secret).'); process.exit(2); }
  const port = Number(process.argv[2]) || 8787;
  const reply = (res, code) => { res.writeHead(code, { 'Content-Type': 'application/json', Connection: 'close' }); res.end('{}'); };
  http.createServer((req, res) => {
    if (req.method !== 'POST') { console.log(`${new Date().toISOString()} ${clean(req.method)} ${clean(req.url)} REFUSED: not a POST`); return reply(res, 405); }
    const chunks = []; let size = 0; let tooBig = false;
    req.on('error', () => {});
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { tooBig = true; chunks.length = 0; req.destroy(); } else chunks.push(c); });
    req.on('close', () => { if (tooBig && !res.writableEnded) { console.log(`${new Date().toISOString()} ${clean(req.url)} REFUSED: body over ${MAX_BODY} bytes`); } });
    req.on('end', () => {
      if (tooBig) return;
      const at = Date.now(); const h = req.headers; const body = Buffer.concat(chunks); // the raw bytes: signed as received, parsed only after the signature is right
      let v;
      try { v = verify({ id: h['webhook-id'], timestamp: h['webhook-timestamp'], signature: h['webhook-signature'], body, secret, now: at }); } catch { v = { ok: false, why: 'verifier error' }; }
      let line = `${new Date(at).toISOString()} ${req.method} ${clean(req.url)} ${v.ok ? 'signed-ok (' + v.form + ')' : 'REFUSED: ' + v.why}`;
      if (v.ok) {
        // A replay is reported, not refused: the point is to see whether Composio's retries reuse the id (point 6). It answers 200 either way.
        if (seen.has(h['webhook-id'])) line += ' REPLAY (same webhook-id seen before)';
        else { seen.set(h['webhook-id'], at); if (seen.size > MAX_SEEN) seen.delete(seen.keys().next().value); }
        try {
          const e = JSON.parse(body.toString('utf8')); const m = e.metadata || {};
          const late = Number.isFinite(Date.parse(e.timestamp)) ? `${((at - Date.parse(e.timestamp)) / 1000).toFixed(1)}s after its timestamp` : 'no timestamp';
          line += ` type=${clean(e.type)} trigger=${clean(m.trigger_slug || '-')} ti=${clean(m.trigger_id || '-')} ca=${clean(m.connected_account_id || '-')} user=${clean(m.user_id || '-')} ${late}`;
        } catch { line += ' (not JSON)'; }
      }
      console.log(line);
      reply(res, v.ok ? 200 : 401);
    });
  }).listen(port, '127.0.0.1', () => console.log(`receiver on http://127.0.0.1:${port} (bodies are never printed)`));
}
