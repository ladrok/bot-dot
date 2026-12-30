// What the front door tells the admin's account of a new version the machine doesn't run yet (#2668, lib/new-version.js):
// POST /api/update/available { available, since? } → { ok: true }. Only the front door, as with /api/update/offer.
const { NEXT, send, readBody } = require('./http');

function create({ fromFrontDoor, newVersion }) {
  return async function routes(req, res, url, { parts, m }) {
    if (parts[0] !== 'update' || parts[1] !== 'available' || parts[2]) return NEXT;
    if (!fromFrontDoor(req) || req.headers['x-botdot-room'] !== '1') return send(res, 403, { error: 'Only the front door says that a new version is available.' });
    if (m !== 'POST') return send(res, 405, { error: 'Use POST.' });
    const b = await readBody(req);
    if (typeof b?.available !== 'boolean') return send(res, 400, { error: 'Say whether a new version is available.' });
    const since = typeof b.since === 'string' && !Number.isNaN(Date.parse(b.since)) ? new Date(b.since).toISOString() : null;
    if (b.available && !since) return send(res, 400, { error: 'Say since when, as a date.' });
    newVersion.tell({ available: b.available, since });
    return send(res, 200, { ok: true });
  };
}

module.exports = { create };
