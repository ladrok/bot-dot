const { NEXT, send, readBody } = require('./http');
const plan = require('../chatgpt-plan');
const { CALLBACK, LAUNCH, HEADER } = require('../chatgpt-loopback');
const { tr } = require('../i18n');

// What an app on the owner's computer shows in the page it answers the browser with, once it sent the redirect on.
function outcomeText(lang, result) {
  if (result === 'ready') return tr(lang, 'Signed in. You can close this tab and go back to botdot.');
  if (['failed', 'denied'].includes(result)) return tr(lang, 'ChatGPT sign-in did not finish. Go back to botdot and start again.');
  return tr(lang, 'Return to botdot to check your ChatGPT connection.');
}

function portOf(req) {
  const port = Number(req.headers[HEADER]);
  return Number.isInteger(port) && port >= 1024 && port <= 65534 ? port : null;
}

// The owner's own session through the front door, on every install: not a room's turn, a bot's sandbox or the Chief's tools.
function canManage(req, fromFrontDoor) {
  return fromFrontDoor && !req.headers['x-botdot-room'] && !req.headers['x-botdot-sandbox'];
}

// A write from a page of another site is refused: the page's own origin is the address it was asked for, and on a local
// install the browser may also say 127.0.0.1 for the front door's loopback port.
function sameOrigin(req, port) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { if (new URL(origin).host === req.headers.host) return true; } catch { return false; }
  return !!port && (origin === 'http://localhost:' + port || origin === 'http://127.0.0.1:' + port);
}

function create({ fromFrontDoor }) {
  return async function routes(req, res, url, { parts, m, by }) {
    if (parts[0] !== 'setup' || parts[1] !== 'chatgpt') return NEXT;
    const port = portOf(req);
    if (!canManage(req, fromFrontDoor(req)) || by !== 'you') return send(res, 404, { error: 'Unknown endpoint' });
    if (!sameOrigin(req, port)) return send(res, 403, { error: 'Wrong origin' });
    if (!parts[2] && m === 'GET') return send(res, 200, plan.status());
    if (parts[2] === 'login' && !parts[3] && m === 'POST') return send(res, 200, plan.begin(port, await readBody(req, 4096) || {}));
    if (parts[2] === 'login' && parts[3] === 'paste' && !parts[4] && m === 'POST') {
      const status = await plan.paste((await readBody(req, 16384))?.address);
      return send(res, 200, { ...status, message: outcomeText(req.lang, status.signInResult) });
    }
    if (parts[2] === 'login' && parts[3] === 'catch' && !parts[4] && m === 'PUT') return send(res, 200, plan.catching((await readBody(req, 4096))?.catching));
    if (parts[2] === 'login' && !parts[3] && m === 'DELETE') {
      plan.cancel();
      return send(res, 200, plan.status());
    }
    if (parts[2] && parts[3] === 'check' && !parts[4] && m === 'POST') return send(res, 200, await plan.check(parts[2]));
    if (parts[2] && !parts[3] && m === 'PUT') return send(res, 200, plan.background(parts[2], (await readBody(req, 4096))?.background));
    if (parts[2] && !parts[3] && m === 'DELETE') return send(res, 200, await plan.signOut(parts[2]));
    return send(res, 404, { error: 'Unknown endpoint' });
  };
}

async function browser(req, res, url, fromFrontDoor) {
  const port = portOf(req);
  if (!fromFrontDoor || !port || req.method !== 'GET' || req.headers.host !== '127.0.0.1:' + port) {
    return send(res, 404, { error: 'Unknown endpoint' });
  }
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  if (url.pathname === LAUNCH) {
    if (url.searchParams.get('done') === '1') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(tr(req.lang, 'Return to botdot to check your ChatGPT connection.'));
    }
    const location = plan.launch(url.searchParams.get('start'));
    if (!location) return send(res, 400, { error: 'Unknown or expired sign-in' });
    res.writeHead(302, { Location: location });
    return res.end();
  }
  const outcome = await plan.finish(url.searchParams, 'http://127.0.0.1:' + port + CALLBACK);
  if (!outcome) return send(res, 400, { error: 'Unknown or expired sign-in' });
  res.writeHead(303, { Location: LAUNCH + '?done=1' });
  return res.end();
}

module.exports = { create, browser, canManage };
