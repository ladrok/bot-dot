// The decision a botdot machine would make about one inbound mail before any of its text reaches a prompt:
// did a receiver we trust say the sender's DOMAIN authenticated (DMARC pass, aligned), is the sender one of the owner's
// own addresses, and is that address on a domain whose provider is DECLARED to enforce send-as per mailbox?
// Written for the findings in ../2026-12-07-forward-a-mail-to-botdot.md ("Proving it is the owner's").
//
// DMARC authenticates the domain, not the mailbox. An aligned dmarc=pass says "this domain sent it"; it says nothing of
// the local part. On a work or shared domain a colleague, or any service the domain lets send for it, can send
// From: owner@work.example with an aligned pass, and no header can tell. So the owner check holds ONLY where the provider
// itself refuses a From that the authenticated mailbox may not use. That is a fact about the provider, which this script
// cannot see: the operator declares it per domain (--per-mailbox-domain), and with none declared every mail is refused.
// Which providers do so is not verified (the findings say what was and was not found).
//
// It reads ONE local file, makes NO network call, holds NO secret, and prints a verdict and a reason, never the mail.
// It proves our rule against crafted samples; it proves nothing about what any provider actually writes (not verified).
//
//   node inbound-check.mjs --selftest
//   node inbound-check.mjs <file.eml> --authserv mx.example.net --owner me@example.com [--owner other@example.com] \
//        --per-mailbox-domain example.com [--per-mailbox-domain other.example]
//
// Rules (each is a case of --selftest):
//  1. Only the FIRST Authentication-Results field counts, and only when its authserv-id is the one named. A receiver
//     prepends its own field and a sender can add fields of its own below it, which must never be searched (RFC 8601 §4.1:
//     the field is prepended, and a reader uses only the ones whose authserv-id it trusts; §5: a receiver removes a field
//     that claims its own authserv-id but did not come from it; Cloudflare's page says to read the first field only).
//     Every LATER field is checked too, and the mail is refused when one of them (a) has a leading token (comments
//     skipped, quotes removed) equal to the authserv-id, or (b) cannot be parsed at all (an unclosed quote or comment,
//     a result that is not method=result, ...): a field we cannot read may be a forgery we cannot rule out, whatever it
//     claims. A later field that parses and names another authserv-id is ignored. A first field that cannot be parsed is
//     refused too.
//  2. The field is read the RFC 8601 way, not split on ";": quoted strings (which a sender can fill, for instance a quoted
//     local part in smtp.mailfrom) and (comments) are skipped first, then it is cut at the top-level ";" into the
//     authserv-id and the method results. Of each result only the method and its result (dmarc, spf, ...) are looked at, and
//     for the dmarc result its header.from property.
//  3. Exactly one dmarc result, and it is dmarc=pass with exactly one header.from. spf=pass or dkim=pass alone is not
//     alignment (RFC 7489 §4.2: a pass on an aligned identifier). A message that failed DMARC under p=none is still
//     delivered by receivers (RFC 7489 §6.3 "none"), and gmail.com and outlook.com publish p=none, so "the receiver let it
//     in" proves nothing. A pass that names no header.from cannot be tied to the From address and is refused.
//  4. Exactly one From address, one of the owner's. A display name, a quoted string and a comment are not an address.
//  5. header.from is the From address's domain.
//  6. The From domain is one the operator declared as enforcing send-as per mailbox (exact match, not a parent domain).
//     Not declared, or nothing declared: refused, however good the DMARC pass, because a pass cannot show the mailbox.
//     A declared domain is the operator's assertion, not something this script or the header proves.
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { argv, exit } from 'node:process';
import { fileURLToPath } from 'node:url';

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

// Cuts a structured field value at every top-level `sep` (null: no cutting), the way RFC 5322 and RFC 8601 read it:
// a "quoted string" (with \x pairs) stays whole, and a (comment), nested and with \x pairs, becomes one space. Returns the
// pieces, or null when a quote or a comment is not closed. Nothing inside a quote or a comment ever splits or matches.
export function scan(value, sep = null) {
  const pieces = [''];
  let depth = 0; let quoted = false;
  const s = String(value);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      pieces[pieces.length - 1] += c;
      if (c === '\\') { if (i + 1 >= s.length) return null; pieces[pieces.length - 1] += s[++i]; } else if (c === '"') quoted = false;
    } else if (depth) {
      if (c === '\\') i++; else if (c === '(') depth++; else if (c === ')') depth--;
      if (!depth) pieces[pieces.length - 1] += ' ';
    } else if (c === '(') depth = 1;
    else if (c === '"') { quoted = true; pieces[pieces.length - 1] += c; }
    else if (sep && c === sep) pieces.push('');
    else pieces[pieces.length - 1] += c;
  }
  return quoted || depth ? null : pieces.map((p) => p.trim());
}

const unquote = (v) => (/^".*"$/s.test(v) ? v.slice(1, -1).replace(/\\(.)/gs, '$1') : v);
const PVALUE = '(?:"(?:[^"\\\\]|\\\\.)*"|[^\\s"])+';
const METHOD = /^([A-Za-z0-9][A-Za-z0-9-]*)(?:\s*\/\s*(\d+))?\s*=\s*([A-Za-z0-9][A-Za-z0-9-]*)(?=\s|$)/;
const REASON = new RegExp(`^reason\\s*=\\s*${PVALUE}`, 'i');
const PROP = new RegExp(`^([A-Za-z][A-Za-z0-9-]*)\\s*\\.\\s*([A-Za-z0-9][A-Za-z0-9_-]*)\\s*=\\s*(${PVALUE})`);

// One Authentication-Results value (RFC 8601 §2.2): { id, results: [{ method, result, props: [{ ptype, property, value }] }] },
// or null when it is not well formed. Only the top level is read: a quoted string or a comment never becomes a result.
export function parseAuthResults(value) {
  const parts = scan(value, ';');
  if (!parts) return null;
  const head = /^(\S+?)(?:\s+(\d+))?$/.exec(parts[0]);
  if (!head || !HOST.test(head[1]) || (head[2] && head[2] !== '1')) return null;
  if (parts.length === 2 && parts[1].toLowerCase() === 'none') return { id: head[1], results: [] };
  const results = [];
  for (const part of parts.slice(1)) {
    const m = METHOD.exec(part);
    if (!m) return null;
    const props = [];
    let rest = part.slice(m[0].length).trim();
    while (rest) {
      const r = REASON.exec(rest) || null;
      const p = r ? null : PROP.exec(rest);
      if (!r && !p) return null;
      if (p) props.push({ ptype: p[1].toLowerCase(), property: p[2].toLowerCase(), value: unquote(p[3]) });
      rest = rest.slice((r || p)[0].length).trim();
    }
    results.push({ method: m[1].toLowerCase(), result: m[3].toLowerCase(), props });
  }
  return { id: head[1], results };
}

// True when the first token of an Authentication-Results value is the receiver's authserv-id. Leading spaces and (comments,
// nested, with \x pairs) are skipped; a quoted token is unquoted. It reads only the front of the value, so it answers for a
// field that does not parse too, for instance one with an unclosed quote further on. An unclosed comment before the token
// is not a claim (the field is refused anyway, as it cannot be parsed).
export function claims(value, authserv) {
  const s = String(value);
  let i = 0;
  for (;;) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (s[i] !== '(') break;
    for (let depth = 0; i < s.length; i++) {
      if (s[i] === '\\') i++; else if (s[i] === '(') depth++; else if (s[i] === ')' && !--depth) { i++; break; }
    }
  }
  const lead = /^(?:"(?:[^"\\]|\\.)*"|[^\s";(]+)/.exec(s.slice(i));
  return Boolean(lead) && same(unquote(lead[0]), authserv);
}

// The one address a From value holds, or '' when it holds none or more than one. Quoted strings and comments are removed
// first, so "a <x@y>" (display name) and (<x@y>) (comment) are never read as the address. "Name <c@d>" and "c@d" only.
export function addressOf(value) {
  const parts = scan(String(value).replace(/"(?:[^"\\]|\\.)*"/gs, '""'));
  if (!parts) return '';
  const text = parts[0];
  const angle = [...text.matchAll(/<([^<>]*)>/g)];
  if (!angle.length) return /^[^\s<>@,;:"]+@[^\s<>@,;:"]+$/.test(text) ? text : '';
  if (angle.length !== 1 || /[@,;:<>]/.test(text.replace(angle[0][0], ''))) return '';
  return angle[0][1].trim();
}

// { ok, reason }. owners: the owner's own addresses. authserv: the receiver's authserv-id (host name). perMailboxDomains:
// the domains declared to enforce send-as per mailbox (default none: every mail is refused).
export function decide(raw, { owners, authserv, perMailboxDomains }) {
  if (!authserv || !HOST.test(authserv)) return { ok: false, reason: 'bad authserv-id' };
  const mine = (owners || []).filter((o) => ADDRESS.test(o));
  if (!mine.length) return { ok: false, reason: 'no valid owner address' };
  const perMailbox = (perMailboxDomains || []).filter((d) => HOST.test(d) && d.includes('.') && !d.startsWith('.'));
  const fields = headersOf(raw);
  const results = fields.filter((f) => f.name === 'authentication-results');
  if (!results.length) return { ok: false, reason: 'no Authentication-Results: results unavailable' };
  const first = parseAuthResults(results[0].value);
  if (!first) return { ok: false, reason: 'first Authentication-Results is not well formed: results unavailable' };
  if (!same(first.id, authserv)) return { ok: false, reason: 'first Authentication-Results is not the receiver\'s: results unavailable' };
  for (const later of results.slice(1)) {
    if (claims(later.value, authserv)) return { ok: false, reason: 'a later Authentication-Results claims the receiver\'s authserv-id: ambiguous' };
    if (!parseAuthResults(later.value)) return { ok: false, reason: 'a later Authentication-Results cannot be parsed: it may be a forgery' };
  }
  const dmarcs = first.results.filter((r) => r.method === 'dmarc');
  if (dmarcs.length !== 1) return { ok: false, reason: dmarcs.length ? 'more than one dmarc result: ambiguous' : 'dmarc is missing' };
  if (dmarcs[0].result !== 'pass') return { ok: false, reason: `dmarc is ${dmarcs[0].result}` };
  const named = dmarcs[0].props.filter((p) => p.ptype === 'header' && p.property === 'from');
  if (named.length !== 1) return { ok: false, reason: 'dmarc pass does not name exactly one header.from' };
  const froms = fields.filter((f) => f.name === 'from');
  const from = froms.length === 1 ? addressOf(froms[0].value) : '';
  if (!ADDRESS.test(from)) return { ok: false, reason: 'not exactly one From address' };
  if (!same(named[0].value, from.split('@')[1])) return { ok: false, reason: 'header.from is not the From domain' };
  if (!mine.some((o) => same(o, from))) return { ok: false, reason: 'From is not one of the owner\'s addresses' };
  if (!perMailbox.some((d) => same(d, from.split('@')[1]))) {
    return { ok: false, reason: 'the From domain is not declared to enforce send-as per mailbox: dmarc pass proves the domain only, not the mailbox' };
  }
  return { ok: true, reason: 'dmarc pass for the owner\'s domain, From is an owner address' };
}

function selftest() {
  const owners = ['me@example.com'];
  const authserv = 'mx.example.net';
  const perMailboxDomains = ['example.com']; // declared for the crafted samples only: no real provider was observed
  const AR = 'Authentication-Results:';
  const mail = (ar, from = 'Me <me@example.com>', extra = '') => `${ar}\r\nFrom: ${from}\r\nTo: chief@in.example.org\r\n${extra}Subject: x\r\n\r\nbody`;
  const pass = `${AR} mx.example.net; spf=pass; dkim=pass; dmarc=pass header.from=example.com`;
  const cases = [
    ['owner, dmarc pass', mail(pass), true],
    ['dmarc fail (delivered under p=none)', mail(`${AR} mx.example.net; spf=fail; dkim=none; dmarc=fail header.from=example.com`), false],
    ['spf pass alone is not alignment', mail(`${AR} mx.example.net; spf=pass; dkim=none; dmarc=fail`), false],
    ['dmarc pass but not the owner', mail(pass.replace('example.com', 'evil.test'), 'x <x@evil.test>'), false],
    ['a forged pass BELOW the real failing result', mail(`${AR} mx.example.net; dmarc=fail header.from=example.com`, 'Me <me@example.com>', `${AR} mx.example.net; dmarc=pass header.from=example.com\r\n`), false],
    ['first result is another server\'s', mail(`${AR} mx.other.net; dmarc=pass header.from=example.com`), false],
    ['no Authentication-Results at all', 'From: me@example.com\r\n\r\nbody', false],
    ['display name holds the owner, address is not', mail(pass.replace('example.com', 'evil.test'), '"me@example.com" <x@evil.test>'), false],
    ['quoted display name holds an angle address, the real one is not the owner\'s', mail(pass, '"x <me@example.com>" <x@evil.test>'), false],
    ['two From headers', mail(pass, 'Me <me@example.com>', 'From: x@evil.test\r\n'), false],
    ['two addresses in one From', mail(pass, 'me@example.com, x@evil.test'), false],
    ['header.from names another domain', mail(`${AR} mx.example.net; dmarc=pass header.from=evil.test`), false],
    ['dmarc pass names no header.from', mail(`${AR} mx.example.net; dmarc=pass`), false],
    ['dmarc pass names two header.from', mail(`${AR} mx.example.net; dmarc=pass header.from=example.com header.from=example.com`), false],
    ['folded result and upper case', mail(`AUTHENTICATION-RESULTS: mx.example.net;\r\n  dmarc=PASS\r\n  header.from=EXAMPLE.COM`, 'ME@EXAMPLE.COM'), true],
    // The sender fills some values of the receiver's own field; none of it may turn into a result.
    ['quoted local part holds "; dmarc=pass" in smtp.mailfrom', mail(`${AR} mx.example.net; spf=fail smtp.mailfrom="x;dmarc=pass"@evil.test; dmarc=fail header.from=example.com`), false],
    ['quoted smtp.mailfrom holds a whole dmarc=pass result for the owner, real one is for evil.test', mail(`${AR} mx.example.net; spf=pass smtp.mailfrom="a; dmarc=pass header.from=example.com"@evil.test; dmarc=pass header.from=evil.test`), false],
    ['quoted header.d holds "; dmarc=pass"', mail(`${AR} mx.example.net; dkim=fail header.d="x; dmarc=pass header.from=example.com"; dmarc=fail header.from=example.com`), false],
    ['quoted reason holds dmarc=pass', mail(`${AR} mx.example.net; spf=fail reason="x; dmarc=pass"; dmarc=fail header.from=example.com`), false],
    ['comment holds "; dmarc=pass"', mail(`${AR} mx.example.net; spf=fail (x; dmarc=pass header.from=example.com); dmarc=fail header.from=example.com`), false],
    ['comment holds a dmarc=pass result, nested and with an escaped paren', mail(`${AR} mx.example.net; spf=fail (a (b) \\) ; dmarc=pass header.from=example.com); dmarc=fail header.from=example.com`), false],
    ['comment after dmarc=fail repeats the pass', mail(`${AR} mx.example.net; dmarc=fail (dmarc=pass) header.from=example.com`), false],
    ['quoted header.from holds a second result', mail(`${AR} mx.example.net; dmarc=fail header.from="example.com; dmarc=pass"`), false],
    ['unclosed quote', mail(`${AR} mx.example.net; spf=fail smtp.mailfrom="x; dmarc=pass header.from=example.com`), false],
    ['unclosed comment', mail(`${AR} mx.example.net; spf=fail (x; dmarc=pass header.from=example.com`), false],
    ['two dmarc results, both pass', mail(`${AR} mx.example.net; dmarc=pass header.from=example.com; dmarc=pass header.from=example.com`), false],
    ['two dmarc results, fail then pass', mail(`${AR} mx.example.net; dmarc=fail header.from=example.com; dmarc=pass header.from=example.com`), false],
    ['"none" says nothing', mail(`${AR} mx.example.net; none`), false],
    ['a result that is not method=result', mail(`${AR} mx.example.net; dmarc pass header.from=example.com`), false],
    // A sender can add Authentication-Results fields of its own; only the receiver's, topmost one is read.
    ['forged extra field with another authserv-id below the real pass is ignored', mail(pass, 'Me <me@example.com>', `${AR} evil.test; dmarc=fail header.from=example.com\r\n`), true],
    ['forged extra field with another authserv-id ABOVE the real pass', `${AR} evil.test; dmarc=pass header.from=example.com\r\n${mail(pass)}`, false],
    ['forged extra field with the receiver\'s own authserv-id below the real pass', mail(pass, 'Me <me@example.com>', `${AR} mx.example.net; dmarc=pass header.from=example.com\r\n`), false],
    ['a later field with the receiver\'s authserv-id and an unclosed quote, below the real pass', mail(pass, 'Me <me@example.com>', `${AR} mx.example.net; dmarc=fail header.from="x\r\n`), false],
    ['a later field of another authserv-id that cannot be parsed (unclosed quote), below the real pass', mail(pass, 'Me <me@example.com>', `${AR} evil.test; dmarc=fail header.from="x\r\n`), false],
    ['a later field of another authserv-id with a result that is not method=result', mail(pass, 'Me <me@example.com>', `${AR} evil.test; dmarc fail header.from=example.com\r\n`), false],
    ['a later field whose leading token is the receiver\'s authserv-id after a comment, in upper case', mail(pass, 'Me <me@example.com>', `${AR} (note) MX.EXAMPLE.NET; dmarc=pass header.from=example.com\r\n`), false],
    ['a later field whose leading token is the receiver\'s authserv-id, quoted', mail(pass, 'Me <me@example.com>', `${AR} "mx.example.net"; dmarc=pass header.from=example.com\r\n`), false],
    ['authserv-id only starts with the receiver\'s', mail(`${AR} mx.example.net.evil.test; dmarc=pass header.from=example.com`), false],
    ['quoted authserv-id', mail(`${AR} "mx.example.net"; dmarc=pass header.from=example.com`), false],
    // Valid forms the RFC allows must still pass.
    ['comments and spaces around the tokens, a version, a quoted header.from', mail(`${AR} (receiver) mx.example.net 1 (v1); spf=pass smtp.mailfrom=me@example.com; dmarc (x) = pass (ok) header . from = "example.com"`), true],
    ['method version and a reason', mail(`${AR} mx.example.net; dkim/1=pass reason="good signature" header.d=example.com; dmarc/1=pass header.from=example.com`), true],
    ['a comment after the address is not part of it', mail(pass, 'me@example.com (<x@evil.test>)'), true],
  ];
  // The sixth rule (domain declared per mailbox). A 4th element overrides the options of a case.
  cases.push(
    ['owner on a work domain that is NOT declared: refused although dmarc passes', mail(pass.replace('example.com', 'work.example'), 'Me <me@work.example>'), false, { owners: ['me@work.example'] }],
    ['no domain declared at all: refused although everything else holds', mail(pass), false, { perMailboxDomains: [] }],
    ['a declared parent domain does not cover a subdomain', mail(pass.replace('example.com', 'mail.example.com'), 'me@mail.example.com'), false, { owners: ['me@mail.example.com'] }],
    ['a wildcard or bare label is not a declared domain', mail(pass), false, { perMailboxDomains: ['*', '.example.com', 'com'] }],
    ['declared domain in upper case still matches', mail(pass), true, { perMailboxDomains: ['EXAMPLE.COM'] }],
    // The limit of the whole rule, kept visible: on a declared domain the check is only as good as the provider's own.
    ['KNOWN LIMIT: a colleague of the declared domain, aligned pass, From set to the owner, is accepted', mail(`${AR} mx.example.net; spf=pass smtp.mailfrom=colleague@example.com; dkim=pass header.d=example.com; dmarc=pass header.from=example.com`), true],
  );
  let ran = 0; let bad = 0;
  for (const [name, raw, want, opts] of cases) {
    const got = decide(raw, { owners, authserv, perMailboxDomains, ...opts });
    ran++;
    const ok = got.ok === want;
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} -> ${got.ok ? 'accept' : 'reject'} (${got.reason})`);
  }
  if (ran === 0 || ran !== cases.length) { console.error(`FAIL: ${ran} of ${cases.length} checks ran`); return false; }
  console.log(bad ? `${bad} failed` : `${ran} checks, all as expected (our rule only: nothing about any provider was observed)`);
  return bad === 0;
}

// Reads at most MAX_BYTES of a regular file, never through a symbolic link (O_NOFOLLOW), on one descriptor so that what was
// checked is what is read.
function readRegular(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES) return null;
    const buf = Buffer.alloc(stat.size);
    let n = 0;
    while (n < buf.length) { const r = readSync(fd, buf, n, buf.length - n, n); if (!r) break; n += r; }
    return buf.subarray(0, n).toString('utf8');
  } finally { closeSync(fd); }
}

function main() {
  const args = argv.slice(2);
  if (args.includes('--selftest')) exit(selftest() ? 0 : 1);
  const owners = []; const perMailboxDomains = []; let authserv = ''; let file = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--owner') owners.push(args[++i] || '');
    else if (args[i] === '--authserv') authserv = args[++i] || '';
    else if (args[i] === '--per-mailbox-domain') perMailboxDomains.push(args[++i] || '');
    else if (args[i].startsWith('--')) { console.error(`unknown option: ${args[i].slice(0, 40)}`); exit(2); }
    else if (!file) file = args[i];
    else { console.error(`unexpected argument: ${args[i].slice(0, 40)}`); exit(2); }
  }
  if (!file) { console.error('usage: node inbound-check.mjs <file.eml> --authserv <host> --owner <address> [--owner ...] --per-mailbox-domain <domain> [...] | --selftest'); exit(2); }
  let text = null;
  try { text = readRegular(file); } catch { /* a missing file, a symbolic link or no permission: refused the same way */ }
  if (text === null) { console.error('refused: not a readable regular file (no symbolic link) of at most 1 MiB'); exit(2); }
  const got = decide(text, { owners, authserv, perMailboxDomains });
  console.log(`${got.ok ? 'accept' : 'reject'}: ${got.reason}`);
  exit(got.ok ? 0 : 1);
}

// Run directly: compare real file paths, not the percent-encoded URL with the raw argv[1] (they differ for a space or a symlink).
let direct = false;
try { direct = Boolean(argv[1]) && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(argv[1]); } catch { direct = false; }
if (direct) main();
