// Notifications on this device (issue #87, lib/push.js): the account's public key, the subscriptions of the browsers
// that asked for them, and the iOS app's devices (#964). The owner's alone: the Chief's tools are refused
// (CHIEF_ROUTES), a bot is stopped at the gate, and so is anything that did not come through the front door.
const { PUSH_SESSION_HEADER } = require('../web-push');
const { NEXT, send, readBody } = require('./http');

function create({ push, fromFrontDoor }) {
  return async function routes(req, res, url, { parts, m, by }) {
    if (parts[0] !== 'push') return NEXT;
    if (by !== 'you') return send(res, 403, { error: 'Only the owner turns on notifications.' });
    if (parts[1] === 'key' && !parts[2] && m === 'GET') return send(res, 200, { publicKey: push.publicKey() });
    const session = req.headers[PUSH_SESSION_HEADER];
    // Only the front door's own calls have this internal header (as in settings.js).
    if (parts[1] === 'end' && !parts[2] && m === 'POST' && fromFrontDoor(req) && req.headers['x-botdot-room'] === '1') {
      const body = await readBody(req, 1024);
      if (body?.session === null || typeof body?.session === 'string') push.endSession(body.session);
      return send(res, 200, { ok: true });
    }
    if (parts[1] === 'preview' && !parts[2] && m === 'POST') {
      const body = await readBody(req, 1024);
      const notice = push.preview(body?.preview, session);
      return send(res, notice ? 200 : 404, notice || {});
    }
    if (parts[1] === 'subscriptions' && !parts[2] && (m === 'POST' || m === 'DELETE')) {
      const body = await readBody(req, 16 * 1024);
      if (m === 'DELETE') return send(res, 200, { ok: true, removed: push.remove(String(body.endpoint || '')) });
      push.publicKey(); // the keys exist before the first push
      // The push service is told where a push comes from: botdot's address, as this browser reached it.
      const host = String(req.headers.host || '');
      push.add(body, { session, subject: /^[\w.-]+(:\d+)?$/.test(host) ? `https://${host}` : null, device: body.device });
      return send(res, 200, { ok: true });
    }
    // The iOS app's device (#964, ADR 150): its APNs token and the key its notifications are sealed with.
    if (parts[1] === 'apns' && !parts[2] && (m === 'POST' || m === 'DELETE')) {
      const body = await readBody(req, 4 * 1024);
      if (m === 'DELETE') return send(res, 200, { ok: true, removed: push.removeDevice(String(body.token || '')) });
      push.addDevice(body, { session, device: body.device });
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'Unknown push route.' });
  };
}

module.exports = { create };
