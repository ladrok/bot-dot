// The decision a botdot machine would make about one inbound mail before any of its text reaches a prompt:
// did a receiver we trust say the sender's domain authenticated (DMARC pass, aligned), and is the sender one of the
// owner's own addresses? Written for the findings in ../2026-12-07-forward-a-mail-to-botdot.md (point 5).
//
// It reads ONE local file, makes NO network call, holds NO secret, and prints a verdict and a reason, never the mail.
// It proves our rule against crafted samples; it proves nothing about what any provider actually writes (not verified).
//
//   node inbound-check.mjs --selftest
//   node inbound-check.mjs <file.eml> --authserv mx.example.net --owner me@example.com [--owner other@example.com]
//
// Rules (each is a case of --selftest):
//  1. Only the FIRST Authentication-Results field counts, and only when its authserv-id is the one named. A receiver
//     prepends its own field; a sender can add fields of its own below it, which must never be searched (RFC 8601 §5, and
//     Cloudflare's page on its Authentication-Results says the same).
//  2. dmarc=pass is required. spf=pass or dkim=pass alone is not alignment (RFC 7489 §4.2: a pass on an aligned identifier).
//     A message that failed DMARC under p=none is still delivered by receivers (RFC 7489 §6.3 "none"), and gmail.com
//     and outlook.com publish p=none, so "the receiver let it in" proves nothing.
//  3. Exactly one From address, one of the owner's. A display name is not an address.
//  4. If the result names header.from, it is the From address's domain.
import { lstatSync, readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { argv, exit } from 'node:process';

const MAX_BYTES = 1024 * 1024; // the header block is all that is read; a larger file is refused unread
const ADDRESS = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,}$/;
const HOST = /^[A-Za-z0-9.-]{1,255}$/;

const same = (a, b) => { // constant time on equal lengths; a different length is a different address
  const x = Buffer.from(String(a).toLowerCase()); const y = Buffer.from(String(b).toLowerCase());
  return x.length === y.length && timingSafeEqual(x, y);
};

// The header fields of a raw message, in order, unfolded: [{ name, value }]. Stops at the first empty line.
export function headersOf(raw) {
  const head = String(raw).split(/\r?\n\r?\n/, 1)[0];
  const fields = [];
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && fields.length) { fields[fields.length - 1].value += ` ${line.trim()}`; continue; }
    const i = line.indexOf(':');
    if (i > 0) fields.push({ name: line.slice(0, i).trim().toLowerCase(), value: line.slice(i + 1).trim() });
  }
  return fields;
}

// The addresses a From value holds: every <...> part, else the bare value. "a@b <c@d>" is c@d.
export function addressesOf(value) {
  const angle = [...String(value).matchAll(/<([^<>]*)>/g)].map((m) => m[1].trim());
  if (angle.length) return angle;
  return String(value).split(',').map((s) => s.trim()).filter(Boolean);
}

// { ok, reason }. owners: the owner's own addresses. authserv: the receiver's authserv-id (host name).
export function decide(raw, { owners, authserv }) {
  if (!authserv || !HOST.test(authserv)) return { ok: false, reason: 'bad authserv-id' };
  const mine = (owners || []).filter((o) => ADDRESS.test(o));
  if (!mine.length) return { ok: false, reason: 'no valid owner address' };
  const fields = headersOf(raw);
  const results = fields.filter((f) => f.name === 'authentication-results');
  if (!results.length) return { ok: false, reason: 'no Authentication-Results: results unavailable' };
  const [idPart, ...rest] = results[0].value.split(';').map((s) => s.trim());
  if (!same(idPart.split(/\s+/)[0], authserv)) return { ok: false, reason: 'first Authentication-Results is not the receiver\'s: results unavailable' };
  const dmarc = rest.map((r) => /^dmarc\s*=\s*(\w+)\b(.*)$/is.exec(r)).find(Boolean);
  if (!dmarc || dmarc[1].toLowerCase() !== 'pass') return { ok: false, reason: `dmarc is ${dmarc ? dmarc[1].toLowerCase() : 'missing'}` };
  const froms = fields.filter((f) => f.name === 'from');
  const addresses = froms.length === 1 ? addressesOf(froms[0].value) : [];
  if (addresses.length !== 1 || !ADDRESS.test(addresses[0])) return { ok: false, reason: 'not exactly one From address' };
  const from = addresses[0];
  const named = /header\.from\s*=\s*([^\s;]+)/i.exec(dmarc[2] || '');
  if (named && !same(named[1], from.split('@')[1])) return { ok: false, reason: 'header.from is not the From domain' };
  if (!mine.some((o) => same(o, from))) return { ok: false, reason: 'From is not one of the owner\'s addresses' };
  return { ok: true, reason: 'dmarc pass and the sender is the owner' };
}

function selftest() {
  const owners = ['me@example.com'];
  const authserv = 'mx.example.net';
  const mail = (ar, from = 'Me <me@example.com>', extra = '') => `${ar}\r\nFrom: ${from}\r\nTo: chief@in.example.org\r\n${extra}Subject: x\r\n\r\nbody`;
  const pass = 'Authentication-Results: mx.example.net; spf=pass; dkim=pass; dmarc=pass header.from=example.com';
  const cases = [
    ['owner, dmarc pass', mail(pass), true],
    ['dmarc fail (delivered under p=none)', mail('Authentication-Results: mx.example.net; spf=fail; dkim=none; dmarc=fail'), false],
    ['spf pass alone is not alignment', mail('Authentication-Results: mx.example.net; spf=pass; dkim=none; dmarc=fail'), false],
    ['dmarc pass but not the owner', mail(pass.replace('example.com', 'evil.test'), 'x <x@evil.test>'), false],
    ['a forged pass BELOW the real failing result', mail('Authentication-Results: mx.example.net; dmarc=fail', 'Me <me@example.com>', 'Authentication-Results: mx.example.net; dmarc=pass\r\n'), false],
    ['first result is another server\'s', mail('Authentication-Results: mx.other.net; dmarc=pass'), false],
    ['no Authentication-Results at all', 'From: me@example.com\r\n\r\nbody', false],
    ['display name holds the owner, address is not', mail(pass.replace('example.com', 'evil.test'), '"me@example.com" <x@evil.test>'), false],
    ['two From headers', mail(pass, 'Me <me@example.com>', 'From: x@evil.test\r\n'), false],
    ['two addresses in one From', mail(pass, 'me@example.com, x@evil.test'), false],
    ['header.from names another domain', mail('Authentication-Results: mx.example.net; dmarc=pass header.from=evil.test'), false],
    ['folded result and upper case', mail('AUTHENTICATION-RESULTS: mx.example.net;\r\n  dmarc=PASS\r\n  header.from=EXAMPLE.COM', 'ME@EXAMPLE.COM'), true],
  ];
  let bad = 0;
  for (const [name, raw, want] of cases) {
    const got = decide(raw, { owners, authserv });
    const ok = got.ok === want;
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} -> ${got.ok ? 'accept' : 'reject'} (${got.reason})`);
  }
  console.log(bad ? `${bad} failed` : `${cases.length} checks, all as expected (our rule only: nothing about any provider was observed)`);
  return bad === 0;
}

function main() {
  const args = argv.slice(2);
  if (args.includes('--selftest')) exit(selftest() ? 0 : 1);
  const owners = []; let authserv = ''; let file = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--owner') owners.push(args[++i] || '');
    else if (args[i] === '--authserv') authserv = args[++i] || '';
    else if (!file) file = args[i];
    else { console.error(`unexpected argument: ${args[i].slice(0, 40)}`); exit(2); }
  }
  if (!file) { console.error('usage: node inbound-check.mjs <file.eml> --authserv <host> --owner <address> [--owner ...] | --selftest'); exit(2); }
  const stat = lstatSync(file); // lstat: a symbolic link is not followed
  if (!stat.isFile() || stat.size > MAX_BYTES) { console.error('refused: not a regular file of at most 1 MiB'); exit(2); }
  const got = decide(readFileSync(file, 'utf8'), { owners, authserv });
  console.log(`${got.ok ? 'accept' : 'reject'}: ${got.reason}`);
  exit(got.ok ? 0 : 1);
}

if (import.meta.url === `file://${argv[1]}`) main();
