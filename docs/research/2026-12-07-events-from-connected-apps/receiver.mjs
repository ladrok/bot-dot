// A local receiver for Composio's webhook deliveries, to answer points 1, 3 and 6 of #1936 on a TEST project.
// Not run by the research ticket (no test key was available). Node 22, no dependencies.
//
//   node receiver.mjs --selftest            checks the verifier against itself, offline (no Composio, no key)
//   COMPOSIO_WEBHOOK_SECRET=... node receiver.mjs [port]     listens on 127.0.0.1 (default 8787)
//
// It checks each delivery the way Composio's page "Receiving events" says (HMAC-SHA256 over
// "<webhook-id>.<webhook-timestamp>.<raw body>", base64, header `webhook-signature: v1,<signature>`, 300 s tolerance),
// refuses a webhook-id it has seen (replay), and prints ONE line per delivery: when it arrived, the type, the trigger,
// the connected account and the user, and how late it is against the event's own timestamp. It never prints or stores
// a body, so no mail text, subject or address of the test account reaches a log.
import http from 'node:http';
import crypto from 'node:crypto';

const TOLERANCE_S = 300;
const seen = new Map(); // webhook-id -> ms

// The secrets worth trying: the string as Composio shows it, and, if it starts with "whsec_", the Standard Webhooks
// form (its base64 part decoded). Composio's sample code uses the first; the open standard its header names follow, the second.
const keysOf = (secret) => [Buffer.from(secret), ...(secret.startsWith('whsec_') ? [Buffer.from(secret.slice(6), 'base64')] : [])];

// { ok, why, form } for one delivery. The header may hold several space-separated signatures (a secret being rotated).
export function verify({ id, timestamp, signature, body, secret, now = Date.now() }) {
  if (!id || !timestamp || !signature) return { ok: false, why: 'a header is missing' };
  if (Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE_S) return { ok: false, why: 'timestamp too far from the clock' };
  const given = String(signature).split(' ').map((s) => (s.includes(',') ? s.split(',', 2)[1] : s));
  for (const [i, key] of keysOf(secret).entries()) {
    const expected = crypto.createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
    if (given.some((g) => g.length === expected.length && crypto.timingSafeEqual(Buffer.from(g), Buffer.from(expected)))) return { ok: true, form: i === 0 ? 'secret as shown' : 'whsec_ base64-decoded' };
  }
  return { ok: false, why: 'signature does not match' };
}

function selftest() {
  const secret = 'whsec_' + Buffer.from('a test secret of thirty-two bytes!!').toString('base64');
  const body = JSON.stringify({ id: 'msg_1', type: 'composio.trigger.message', metadata: { user_id: 'u' }, data: {} });
  const now = Date.now(); const ts = String(Math.floor(now / 1000));
  const sign = (key) => 'v1,' + crypto.createHmac('sha256', key).update(`msg_1.${ts}.${body}`).digest('base64');
  const check = (name, got, want) => { if (got !== want) { console.error(`FAIL ${name}`); process.exitCode = 1; } else console.log(`ok   ${name}`); };
  check('secret as shown', verify({ id: 'msg_1', timestamp: ts, signature: sign(Buffer.from(secret)), body, secret, now }).ok, true);
  check('whsec_ decoded', verify({ id: 'msg_1', timestamp: ts, signature: sign(Buffer.from(secret.slice(6), 'base64')), body, secret, now }).ok, true);
  check('two signatures, the second right', verify({ id: 'msg_1', timestamp: ts, signature: 'v1,AAAA ' + sign(Buffer.from(secret)), body, secret, now }).ok, true);
  check('body changed', verify({ id: 'msg_1', timestamp: ts, signature: sign(Buffer.from(secret)), body: body + ' ', secret, now }).ok, false);
  check('too old', verify({ id: 'msg_1', timestamp: String(Number(ts) - 301), signature: sign(Buffer.from(secret)), body, secret, now }).ok, false);
}

if (process.argv.includes('--selftest')) selftest();
else if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const secret = process.env.COMPOSIO_WEBHOOK_SECRET;
  if (!secret) { console.error('Set COMPOSIO_WEBHOOK_SECRET (the test project webhook subscription\'s secret).'); process.exit(2); }
  const port = Number(process.argv[2]) || 8787;
  http.createServer((req, res) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size <= 10 * 1024 * 1024) chunks.push(c); });
    req.on('end', () => {
      const at = Date.now(); const h = req.headers; const body = Buffer.concat(chunks).toString('utf8');
      const v = verify({ id: h['webhook-id'], timestamp: h['webhook-timestamp'], signature: h['webhook-signature'], body, secret, now: at });
      let line = `${new Date(at).toISOString()} ${req.method} ${req.url} ${v.ok ? 'signed-ok (' + v.form + ')' : 'REFUSED: ' + v.why}`;
      if (v.ok) {
        if (seen.has(h['webhook-id'])) line += ' REPLAY (same webhook-id seen before)'; else seen.set(h['webhook-id'], at);
        try {
          const e = JSON.parse(body); const m = e.metadata || {};
          const late = Number.isFinite(Date.parse(e.timestamp)) ? `${((at - Date.parse(e.timestamp)) / 1000).toFixed(1)}s after its timestamp` : 'no timestamp';
          line += ` type=${e.type} trigger=${m.trigger_slug || '-'} ti=${m.trigger_id || '-'} ca=${m.connected_account_id || '-'} user=${m.user_id || '-'} ${late}`;
        } catch { line += ' (not JSON)'; }
      }
      console.log(line);
      res.writeHead(v.ok ? 200 : 401, { 'Content-Type': 'application/json' }); res.end('{}');
    });
  }).listen(port, '127.0.0.1', () => console.log(`receiver on http://127.0.0.1:${port} (bodies are never printed)`));
}
