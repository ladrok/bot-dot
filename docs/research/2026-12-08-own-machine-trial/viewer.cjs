#!/usr/bin/env node
// botdot's own screen viewer on a screen of the owner's own machine (#2115, trial only), through ssh.
//
//   node viewer.cjs <user@host> <bot> [--screen N] [--port P]
//   node viewer.cjs --check <user@host> <bot> [--screen N]     opens a websocket through the tunnel, reads the greeting of
//                                                              the screen's VNC server, prints it and ends (trial.sh uses it)
//
// It serves screen/viewer.html, screen/viewer/ and vendor/novnc/ of this checkout on 127.0.0.1, as serveScreen of
// server.js does, at /computer/<bot>/, and carries the page's WebSocket to the websockify of that bot's screen on the
// machine through `ssh -W`, the way screenSocket of server.js re-sends the upgrade into the computer
// (lib/computers.js screenPipe). The page is the real one: it watches until it is opened with ?view_only=0 (the
// owner's mouse and keys then reach the screen), and its "Take control" button does the same in place.
//
// <bot> is trial-a (screen 1) or trial-b (screen 2) as trial.sh starts them; any other name needs --screen N, the
// bot's seat (1..89): the screen is display :(10 + N) and websockify listens at 6100 + 10 + N on the machine's loopback
// (screenPorts of lib/computers.js). ssh goes through the connection trial.sh keeps open (the same ControlPath), or
// opens its own. Nothing but 127.0.0.1 listens on this Mac. Needs Node 22 and nothing installed.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../../..');
const SCREEN = path.join(ROOT, 'screen');
const VIEWER_PAGE = path.join(SCREEN, 'viewer.html');
// What the screen's address serves, by its first folder (server.js SCREEN_FOLDERS): the page's own scripts and styles,
// and the RFB client with the pako it loads. noVNC's demo page and app/ are not served.
const FOLDERS = { viewer: path.join(SCREEN, 'viewer'), core: path.join(ROOT, 'vendor', 'novnc', 'core'), vendor: path.join(ROOT, 'vendor', 'novnc', 'vendor') };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const SEATS = { 'trial-a': 1, 'trial-b': 2 };
const BOT = /^[a-z0-9][a-z0-9_-]{0,79}$/;
// The same ControlPath as trial.sh's, so that a tunnel is one more channel of the connection that is open.
const SSH = process.env.BOTDOT_TRIAL_SSH || 'ssh';
const SSH_OPTS = ['-o', 'ControlMaster=auto', '-o', 'ControlPath=/tmp/botdot-trial-%C', '-o', 'ControlPersist=900', '-o', 'ServerAliveInterval=20'];

function args(argv) {
  const out = { check: false, positional: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--check') out.check = true;
    else if (argv[i] === '--screen') out.screen = Number(argv[++i]);
    else if (argv[i] === '--port') out.port = Number(argv[++i]);
    else out.positional.push(argv[i]);
  }
  return out;
}

// The page of the viewer in the account's language, as lib/screen-page.js fills it: with that module itself when the
// checkout has it, else with English words (the words only; the page is the same).
function pageOf(html, bot) {
  try {
    return require(path.join(ROOT, 'lib', 'screen-page')).page(html, 'en', bot, { boat: false });
  } catch {
    const words = { starting: 'Starting the computer…', watching: 'Viewing', control: 'You have control', reconnecting: 'Reconnecting…', off: 'Turned off', keyboard: 'Keyboard', keys: 'Keys' };
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    return html.replace('{lang}', 'en').replace('{title}', 'Screen').replace('{words}', () => esc(JSON.stringify(words))).replace('{drop}', () => esc(JSON.stringify({ bot, boat: false, words: {} })));
  }
}

// Which file of the checkout a path under /computer/<bot> is, or null (server.js screenFile).
function fileOf(rel) {
  if (rel === '/' || rel === '/vnc.html') return VIEWER_PAGE;
  const folder = FOLDERS[rel.split('/')[1]];
  if (!folder) return null;
  const file = path.normalize(path.join(folder, rel.split('/').slice(2).join('/')));
  return file.startsWith(folder + path.sep) ? file : null;
}

// The page's own policy: its own scripts and styles, the screen's WebSocket on its own address, and nothing else.
const csp = (host) => ["default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:",
  `connect-src 'self' ws://${host} wss://${host}`, "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'"].join('; ');

// ssh -W: the connection's stdin and stdout are a TCP connection to the machine's websockify, from the machine.
function tunnel(target, port) {
  return spawn(SSH, [...SSH_OPTS, '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-W', `127.0.0.1:${port}`, target], { stdio: ['pipe', 'pipe', 'inherit'] });
}

function create({ target, bot, seat, host = '127.0.0.1' }) {
  const novnc = 6100 + 10 + seat;
  const server = http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    const hostName = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
    if (!['127.0.0.1', 'localhost'].includes(hostName)) { res.writeHead(403); return res.end('Forbidden'); } // DNS rebinding
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { pathname = ''; }
    if (pathname === '/') { res.writeHead(302, { Location: `/computer/${bot}/` }); return res.end(); }
    const m = pathname.match(/^\/computer\/([\w-]+)(\/.*)?$/);
    const file = m && m[1] === bot ? fileOf(m[2] || '/') : null;
    if (!['GET', 'HEAD'].includes(req.method) || !file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
    const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...(file === VIEWER_PAGE ? { 'Content-Security-Policy': csp(req.headers.host) } : {}) };
    if (file !== VIEWER_PAGE) { res.writeHead(200, headers); return req.method === 'HEAD' ? res.end() : fs.createReadStream(file).pipe(res); }
    const html = pageOf(fs.readFileSync(file, 'utf8'), bot);
    res.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8' });
    res.end(req.method === 'HEAD' ? undefined : html);
  });
  // noVNC's WebSocket, passed on to websockify on the machine (server.js screenSocket). WebSockets skip CORS, so also
  // require a page of this address.
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const m = req.url.match(/^\/computer\/([\w-]+)(\/websockify(?:\?.*)?)$/);
    let sameOrigin = false;
    try { sameOrigin = new URL(req.headers.origin || '').host === req.headers.host; } catch { /* no origin */ }
    if (!m || m[1] !== bot || !sameOrigin) return socket.destroy();
    const up = tunnel(target, novnc);
    const close = () => { socket.destroy(); up.kill(); };
    up.on('error', close);
    up.on('close', close);
    up.stdin.on('error', close);
    socket.on('error', close);
    socket.on('close', close);
    const headers = Object.entries({ ...req.headers, host: `127.0.0.1:${novnc}`, origin: `http://127.0.0.1:${novnc}` }).map(([k, v]) => `${k}: ${v}`).join('\r\n');
    up.stdin.write(`${req.method} ${m[2]} HTTP/1.1\r\n${headers}\r\n\r\n`);
    if (head.length) up.stdin.write(head);
    socket.pipe(up.stdin);
    up.stdout.pipe(socket);
  });
  return { server, novnc, listen: (port) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => resolve(server.address().port)); }) };
}

// --check: what the page's RFB client would meet first. A WebSocket upgrade through the tunnel, then the first frame:
// the VNC server's greeting, "RFB 003.008".
function check(port, bot) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const socket = net.connect(port, '127.0.0.1');
    let data = Buffer.alloc(0);
    const done = (err, said) => { socket.destroy(); err ? reject(err) : resolve(said); };
    const timer = setTimeout(() => done(new Error('no greeting from the screen in 20 s')), 20_000);
    socket.on('error', (e) => done(e));
    socket.on('close', () => done(new Error('the tunnel closed before the greeting')));
    socket.on('connect', () => socket.write([`GET /computer/${bot}/websockify HTTP/1.1`, `Host: 127.0.0.1:${port}`, `Origin: http://127.0.0.1:${port}`, 'Upgrade: websocket', 'Connection: Upgrade',
      `Sec-WebSocket-Key: ${key}`, 'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Protocol: binary', '', ''].join('\r\n')));
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
      const end = data.indexOf('\r\n\r\n');
      if (end < 0) return;
      if (!/^HTTP\/1\.1 101 /.test(data.toString('latin1', 0, 15))) return done(new Error(`not an upgrade: ${data.toString('latin1', 0, Math.min(end, 80))}`));
      const frame = data.subarray(end + 4);
      if (frame.length < 2) return;
      const length = frame[1] & 0x7f; // a server's frame is not masked; the greeting is 12 bytes
      if (length > 125 || frame.length < 2 + length) return;
      clearTimeout(timer);
      done(null, frame.subarray(2, 2 + length).toString('latin1').trim());
    });
  });
}

async function main() {
  const a = args(process.argv.slice(2));
  const [target, bot] = a.positional;
  if (!target || !bot) {
    console.error('usage: node viewer.cjs [--check] <user@host> <bot> [--screen N] [--port P]');
    process.exit(2);
  }
  const seat = a.screen ?? SEATS[bot];
  if (!BOT.test(bot) || !Number.isInteger(seat) || seat < 1 || seat > 89) {
    console.error(`${bot}: which screen? trial-a and trial-b are screens 1 and 2; any other bot needs --screen N (1..89).`);
    process.exit(2);
  }
  const v = create({ target, bot, seat });
  const port = await v.listen(a.check ? 0 : (a.port ?? 4860)).catch((e) => {
    console.error(e.code === 'EADDRINUSE' ? `127.0.0.1:${a.port ?? 4860} is taken: --port P picks another.` : e.message);
    process.exit(1);
  });
  if (a.check) {
    try {
      console.log(`the screen of ${bot} (display :${10 + seat}, websockify on the machine's 127.0.0.1:${v.novnc}) greets: ${await check(port, bot)}`);
      process.exit(0);
    } catch (e) {
      console.error(`${bot}: ${e.message} (is its screen on? sh trial.sh ${target} starts it)`);
      process.exit(1);
    }
  }
  const base = `http://127.0.0.1:${port}/computer/${bot}/`;
  console.log(`The screen of ${bot} (display :${10 + seat} on the machine), through ssh:\n`);
  console.log(`  watching        ${base}`);
  console.log(`  with control    ${base}?view_only=0\n`);
  console.log('Watching until you take control. Ctrl-C ends it; the screen goes on.');
  // Does the screen answer through ssh? Said once, now, so that a page that only says "Reconnecting…" has a reason beside it.
  check(port, bot).then(
    (greeting) => console.log(`\nThe tunnel works: the screen greets ${greeting}.`),
    (e) => console.error(`\nThe screen does not answer through ssh yet: ${e.message}\nIs it on? sh trial.sh ${target} starts it; and ssh ${target} must work with no question asked (an open connection of trial.sh, or your agent's key).`),
  );
}

if (require.main === module) main();
module.exports = { create, check, fileOf, pageOf };
