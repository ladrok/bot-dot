// Connect to the address we checked, without redirects, a proxy or a shared connection pool.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns/promises');
const net = require('node:net');
const { addAbortListener } = require('node:events');
const { hostname } = require('./network-address');
const { isBlockedAddress } = require('./mcp-client');
const { keyDir } = require('./vault');

const denied = () => Object.assign(new Error('Responses destination refused'), { code: 'responses-destination' });
const privateRanges = new net.BlockList();
for (const [address, bits] of [['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]]) {
  privateRanges.addSubnet(address, bits, 'ipv4');
}
privateRanges.addSubnet('fc00::', 7, 'ipv6');
privateRanges.addAddress('::1', 'ipv6');

function baseOf(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  // Paths use literal URL segments. Keep the prefix and disallow dot segments, escaped separators and credentials.
  if (raw.length > 2000 || !/^https?:\/\/[^/@?#\\\s%]+(?:\/[A-Za-z0-9._~/-]*)?$/i.test(raw) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(raw)) throw denied();
  try {
    const url = new URL(raw);
    if (url.port === '0') throw denied();
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch { throw denied(); }
}

function privateAllowed(base) {
  let allowed = process.env.BOT_DOT_CUSTOM_RESPONSES_PRIVATE_URLS || '';
  try { allowed += '\n' + fs.readFileSync(path.join(keyDir(), 'custom-responses-private-urls'), 'utf8'); } catch { /* optional operator file */ }
  return allowed.split(/[,\n]/).some((entry) => {
    try { return baseOf(entry) === base; } catch { return false; }
  });
}

const publicAddress = ({ address, family }) => !isBlockedAddress(address) &&
  (family === 4 || /^[23]/i.test(address) && !/^2002:/i.test(address));
const privateAddress = ({ address, family }) => privateRanges.check(address, family === 4 ? 'ipv4' : 'ipv6');

async function resolve(host, signal) {
  signal.throwIfAborted();
  const { promise, reject } = Promise.withResolvers();
  const abort = addAbortListener(signal, () => reject(signal.reason));
  try { return await Promise.race([dns.lookup(host, { all: true, verbatim: true }), promise]); }
  finally { abort[Symbol.dispose](); }
}

async function destination(base, signal, savedPins) {
  if (baseOf(base) !== base) throw denied();
  const url = new URL(base);
  const host = hostname(url.hostname);
  const family = net.isIP(host);
  const local = privateAllowed(base);
  if (!local && (url.protocol !== 'https:' || (!family && (!host.includes('.') ||
    /\.(localhost|local|localdomain|internal|intranet|lan|home|corp|home\.arpa)$/.test(host))))) throw denied();
  // Check literal IPs before request(), which skips lookup for them.
  const addresses = family ? [{ address: host, family }] : await resolve(host, signal);
  signal.throwIfAborted();
  const predicate = local ? privateAddress : publicAddress;
  if (!addresses.length || !addresses.every(predicate)) throw denied();
  const pins = local ? [...new Set(addresses.map(({ address }) => address))].sort() : null;
  if (savedPins !== undefined && JSON.stringify(savedPins) !== JSON.stringify(pins)) throw denied();
  return { pins, addresses };
}

async function request(base, resource, { key, body, signal, pins }) {
  const target = await destination(base, signal, pins);
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const headers = {
    Accept: body === undefined ? 'application/json' : 'text/event-stream',
    ...(key ? { Authorization: `Bearer ${key}` } : {}),
    ...(payload === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }),
  };
  const url = new URL(`${base}/${resource}`);
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.request(url, {
      method: payload === undefined ? 'GET' : 'POST',
      headers, signal, agent: false,
      lookup(_host, options, done) {
        const first = target.addresses[0];
        if (options.all) done(null, target.addresses);
        else done(null, first.address, first.family);
      },
    }, resolve);
    req.once('error', reject);
    req.end(payload);
  });
}

module.exports = { baseOf, destination, request };
