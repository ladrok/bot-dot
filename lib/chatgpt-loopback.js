// @ts-check
// The same loopback port reaches botdot on Linux and through the desktop app's local VM forward.
const CALLBACK = '/auth/callback';
const LAUNCH = '/auth/chatgpt';
const HEADER = 'x-botdot-chatgpt-port';
// Where OpenAI redirects when the browser is not on the server's computer: the page does not load there, and the
// owner pastes its address back. A port few programs listen on, so the page is unlikely to load by accident.
const PASTE_PORT = 41735;

/** @param {string} pathname */
function callbackPath(pathname) {
  return pathname === CALLBACK || pathname === LAUNCH;
}

/** @param {{ origin: URL, host: string, port: number, account: string | null, managed: boolean }} settings */
function localPort({ origin, host, port, account, managed }) {
  return !managed && account && origin.protocol === 'http:' && origin.hostname === 'localhost'
    && host === '127.0.0.1' && Number(origin.port) === port && port >= 1024 && port <= 65534 ? port : null;
}

/** @param {import('node:http').IncomingMessage} req @param {number | null} port */
function fromBrowser(req, port) {
  return port !== null && req.method === 'GET' && req.headers.host === '127.0.0.1:' + port
    && ['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '');
}

module.exports = { CALLBACK, LAUNCH, HEADER, PASTE_PORT, callbackPath, localPort, fromBrowser };
