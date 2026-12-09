// The same loopback port reaches botdot on Linux and through the desktop app's local VM forward.
const { CALLBACK, LAUNCH } = require('../chatgpt-openai');
const HEADER = 'x-botdot-chatgpt-port';

function callbackPath(pathname) {
  return pathname === CALLBACK || pathname === LAUNCH;
}

function localPort({ origin, host, port, account, managed }) {
  return !managed && account && origin.protocol === 'http:' && origin.hostname === 'localhost'
    && host === '127.0.0.1' && Number(origin.port) === port && port >= 1024 && port <= 65534 ? port : null;
}

function fromBrowser(req, port) {
  return port && req.method === 'GET' && req.headers.host === '127.0.0.1:' + port
    && ['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
}

module.exports = { HEADER, callbackPath, localPort, fromBrowser };
