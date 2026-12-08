// The account's own PC (ADR 330; docs/api.md, "Own PC"). The owner, in Settings → Computer, asks for a line to paste on a PC
// (POST /api/settings/own-pc/line), reads whether it is connected (GET /api/settings/own-pc) and removes it (DELETE).
// The PC reaches the account's server through the front door without a session, as the phone's upload does (ADR 165):
// the front door marks X-Botdot-Link on /connect/<account>/<code> (the script, the connector and the trade of the code)
// and on /link/<account> (the connector's WebSocket, in server.js), and those reach `marked` below and
// lib/own-pc.js `accept` and nothing else of botdot. Only the owner makes a line or removes the PC: the Chief, a bot and
// the front door's own header (the admin's page) get 403. The Chief reads the state in computer_status.
const { NEXT, send } = require('./http');
const B = require('../bots');
const { addressOf } = require('./drops');
const { said } = require('../i18n');

function create(ctx) {
  const { callAddresses, ACCOUNT, audit } = ctx;
  const record = (action, by = 'you') => { try { audit(action, by); } catch (e) { console.error(`[audit] ${e.message}`); } };
  // Whether a PC can reach this botdot at all: the front door's own address as it last named it, unless that is this
  // machine alone (the loopback, a .localhost name), as for a phone (ADR 165).
  const reachable = () => !!callAddresses.origin() && addressOf(callAddresses.origin(), ACCOUNT, 'x').reachable;
  // bots: how many work on it, which Remove puts back on the account's place with empty folders (ADR 332).
  const view = () => ({ ...B.ownPc.status(), reachable: reachable(), ...(B.ownPc.status().linked ? { bots: B.ownPcBots() } : {}) });
  const owner = (req, by) => by === 'you' && req.headers['x-botdot-room'] !== '1';
  const NOT_YOURS = 'Not done: the owner links or removes their own PC, in Settings → Computer. Nothing was changed.';

  // The account's own PC for the Chief to read (its own_pc_status tool), in the server's words: whether one is linked,
  // whether it is connected or since when away, and what it said of itself. The Chief cannot add or remove it.
  function line() {
    const s = B.ownPc.status();
    if (!s.linked) return { linked: false, connected: false, text: 'No own PC is linked. The owner adds one in Settings → Computer, with Advanced on.' };
    const what = [s.name, s.cpus ? `${s.cpus} CPUs` : null, s.memory ? `${(s.memory / 1024 ** 3).toFixed(1)} GB memory` : null, s.system].filter(Boolean).join(', ');
    const now = s.connected ? `Connected since ${s.since}.` : s.awaySince ? `Away since ${s.awaySince}.` : 'Linked, and has not connected yet.';
    const there = B.bots.list().filter((b) => b.computer === 'own').map((b) => b.name);
    return { ...s, text: `Own PC${what ? ` (${what})` : ''}: ${now} ${there.length ? `Bots working on it: ${there.join(', ')}.` : 'No bot works on it yet.'}` };
  }

  async function routes(req, res, url, { parts, m, by }) {
    if (parts[0] === 'computer' && parts[1] === 'own-pc' && !parts[2]) return m === 'GET' ? send(res, 200, line()) : send(res, 405, { error: 'GET' });
    if (parts[0] !== 'settings' || parts[1] !== 'own-pc') return NEXT;
    if (!parts[2] && m === 'GET') return send(res, 200, view());
    if (!parts[2] && m === 'DELETE') {
      if (!owner(req, by)) return send(res, 403, { error: said(req.lang, NOT_YOURS) });
      if (!B.ownPcRemovable()) return send(res, 409, { error: said(req.lang, "A bot's files are still being copied to or from your own PC: remove it once that is done.") });
      const moved = B.ownPcBots();
      const r = await B.ownPc.remove();
      if (r.removed) { record('own-pc.removed'); B.ownPcRemoved(); } // the bots that worked there are on the account's place again
      return send(res, 200, { ...view(), removed: r.removed, ...(r.removed ? { moved } : {}) });
    }
    if (parts[2] === 'line' && !parts[3] && m === 'POST') {
      if (!owner(req, by)) return send(res, 403, { error: said(req.lang, NOT_YOURS) });
      if (!reachable()) return send(res, 409, { error: said(req.lang, "A PC can't reach your botdot yet."), reachable: false });
      const { code, expires } = B.ownPc.makeLine();
      const scriptUrl = `${callAddresses.origin()}/connect/${ACCOUNT}/${code}`;
      record('own-pc.line-made');
      return send(res, 201, { line: `curl -fsSL ${scriptUrl} | sudo sh`, scriptUrl, expires });
    }
    return send(res, 405, { error: 'GET /api/settings/own-pc, POST …/line or DELETE' });
  }

  // The PC's own requests, marked by the front door: GET /api/connect/<code> (the script), …/connector.py and POST …/trade.
  // A code that was never made, or is used or expired, answers 404 whatever it was asked for, which the front door counts
  // against the sender.
  async function marked(req, res, url) {
    const m = /^\/api\/connect\/([A-Za-z0-9_-]{32})(\/connector\.py|\/trade)?\/?$/.exec(url.pathname);
    if (!m) return send(res, 404, { error: 'Not found' });
    const [, code, what] = m;
    const gone = () => send(res, 404, { error: "This line has expired. Make a new one in botdot's Settings." });
    const origin = callAddresses.origin();
    if (!what && (req.method === 'GET' || req.method === 'HEAD')) {
      const script = origin ? B.ownPc.script(code, { origin, account: ACCOUNT }) : null;
      if (!script) return gone();
      res.writeHead(200, { 'Content-Type': 'text/x-shellscript; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': 'inline; filename="botdot-connect.sh"' });
      return res.end(req.method === 'HEAD' ? undefined : script);
    }
    if (what === '/connector.py' && (req.method === 'GET' || req.method === 'HEAD')) {
      const py = B.ownPc.connector(code);
      if (!py) return gone();
      res.writeHead(200, { 'Content-Type': 'text/x-python; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : py);
    }
    if (what === '/trade' && req.method === 'POST') {
      const key = req.headers['x-botdot-key'];
      const got = await B.ownPc.trade(code, typeof key === 'string' ? key : null);
      if (!got) return gone();
      record('own-pc.linked');
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(got.kept ? 'kept' : got.key);
    }
    return send(res, 405, { error: 'Not here' });
  }

  return { routes, marked };
}

module.exports = { create };
