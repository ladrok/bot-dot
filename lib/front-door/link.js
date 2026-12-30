// @ts-check
// An own PC through the front door (ADR 330, ADR 165): the line the owner pastes on the PC, /connect/<account>/<code>,
// and the connector's WebSocket, /link/<account>, are passed on to that account's botdot server without a session, as
// /api/connect/<code>[/connector.py|/trade] and /api/link, marked X-Botdot-Link. The botdot server checks the code or the
// key; the front door names the account and slows down wrong codes and keys. Also what the tests' stand-in front door
// (test/helpers.js) passes on, so that both pass it the same way.
const { ACCOUNT_NAME } = require('./store');

// The address of a line's parts (the script, the connector, the trade), or null. A code is 32 letters, digits, - and _.
/** @param {string} pathname @returns {{ account: string, code: string, path: string } | null} */
function connectOf(pathname) {
  const m = /^\/connect\/([^/]+)\/([A-Za-z0-9_-]{32})(\/connector\.py|\/trade)?\/?$/.exec(String(pathname));
  if (!m || !ACCOUNT_NAME.test(m[1])) return null;
  return { account: m[1], code: m[2], path: `/api/connect/${m[2]}${m[3] || ''}` };
}

// The connector's address, or null.
/** @param {string} pathname @returns {{ account: string, path: string } | null} */
function linkOf(pathname) {
  const m = /^\/link\/([^/]+)\/?$/.exec(String(pathname));
  if (!m || !ACCOUNT_NAME.test(m[1])) return null;
  return { account: m[1], path: '/api/link' };
}

// What a PC's request carries on: its key, its body's length (the trade), what a WebSocket's upgrade needs, and what the
// front door says of it. Nothing else the PC wrote: no cookie, no other key, no Tailscale login.
const KEPT = ['x-botdot-key', 'user-agent', 'host', 'accept-language', 'sec-websocket-key', 'sec-websocket-version'];
const BODY_HEADERS = ['content-length', 'transfer-encoding']; // an upgrade has no body
/** @param {import('http').IncomingMessage} req @param {string} account @param {string} client @param {string} proto @param {boolean} [upgrade] */
function linkHeaders(req, account, client, proto, upgrade = false) {
  /** @type {import('http').OutgoingHttpHeaders} */
  const out = {};
  for (const k of upgrade ? KEPT : [...KEPT, ...BODY_HEADERS]) if (req.headers[k] !== undefined) out[k] = req.headers[k];
  if (upgrade) { out.connection = 'Upgrade'; out.upgrade = 'websocket'; }
  out['x-forwarded-for'] = client;
  out['x-forwarded-proto'] = proto;
  out['x-botdot-account'] = account;
  out['x-botdot-link'] = '1';
  return out;
}

module.exports = { connectOf, linkOf, linkHeaders };
