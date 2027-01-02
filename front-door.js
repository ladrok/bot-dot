#!/usr/bin/env node
// The front door (ADR 028): the one program on a machine that people reach. It signs them in with a passkey,
// takes single-use sign-up links, and passes every other request of a signed-in session to that account's own
// botdot server over the account's socket, naming the account. A request without a session never reaches a
// botdot server. Its routes are in docs/api.md, "The front door".
//
//   node front-door.js                                 serve
//   node front-door.js sign-up-link [--account NAME]   print a new sign-up link (7 days, works once), for the account
//                                                      NAME only when given (status 3 when NAME exists already)
//   node front-door.js sign-in-link --account NAME     print a new sign-in link (1 day, works once) that makes a new
//                                                      passkey for the account NAME (status 3 when there is none): the
//                                                      admin's own way back in after losing every device
//   … --by console                                   either one asked by the fleet console through root's step
//                                                      (#985): one line of JSON, the link or why it was refused, and
//                                                      an audit entry by the console
//   node front-door.js revoke-links --account NAME     revoke every open sign-up link made for the account NAME
//                                                      (#1279); with --by console one line of JSON, how many
//   node front-door.js suspend|resume --by console      every account suspended or resumed, for the fleet console
//                                                      through root's step: one line of JSON, the accounts changed
//
// FRONT_DOOR_ORIGIN   the address people open, e.g. https://botdot.example.com (a passkey belongs to its name)
// FRONT_DOOR_SOCKETS  the folder of the accounts' botdot servers' sockets: <folder>/<account>/botdot.sock, each in a
//                     folder of its own that only that account's botdot server and the front door may enter
// FRONT_DOOR_DATA     where it keeps accounts, passkeys, sessions and sign-up links (default ./front-door-data)
// FRONT_DOOR_ADMIN    the admin's account (install.sh names it): until it exists, each start prints a link for it;
//                     its session alone reaches the admin page, /admin
// FRONT_DOOR_REQUESTS the folder where the front door asks the machine to make, stop, start again or erase an account:
//                     one empty file per account, named as it, which install.sh's root step takes, reading what the
//                     account should be from this front door's data (docs/decisions/, 2026-10-16, #467, #470); and
//                     the admin page's update, as a file named UPDATE, which no account can be named (#473); and
//                     "Update now" for one account, as a file named SWITCH-<account> (ADR 053)
// FRONT_DOOR_STATUS   the folder where root's step says back what it did: version.json (the version installed),
//                     update.json (the last update), latest.json (the newest signed version, #193) and
//                     account-<account>.json (what became of that account's version, ADR 053), which only root writes
//                     and the admin page and the account's Settings show (#473)
// FRONT_DOOR_LOAD     the folder where root's step writes the machine's load and each account's use of its share
//                     (install.sh --load), which the admin page shows (lib/front-door/load.js)
// FRONT_DOOR_HOST, FRONT_DOOR_PORT   where it listens (default 127.0.0.1:4700), behind Caddy or Tailscale Serve
// FRONT_DOOR_SITES_ORIGIN  the sandbox's own address for bots' interactive pages (#399, ADR 072), another origin than
//                     FRONT_DOOR_ORIGIN (install.sh: the same name on port 8443), e.g. https://botdot.example.com:8443.
//                     Unset: no interactive page opens. FRONT_DOOR_SITES_PORT: where it listens (default 4701)
// FRONT_DOOR_ANDROID_KEYS  the SHA-256 fingerprints of the Android app's signing certificates (AA:BB:…, comma
//                     separated) besides botdot's release key, which is always named: the app's passkey sign-in is
//                     taken from those, and /.well-known/assetlinks.json names them. Only apps from before the
//                     sign-in in the browser use it: today the app signs in on the sign-in page, with a hand-off
// FRONT_DOOR_ONE_ACCOUNT  a machine of exactly this one account (npm start, ADR 028): no
//                     sign-up link is printed or opens, and the account's passkey is made with FRONT_DOOR_SETUP_KEY
// FRONT_DOOR_SETUP_KEY  with FRONT_DOOR_ONE_ACCOUNT or FRONT_DOOR_FIRST_ACCOUNT: the secret (32 to 100 base64url
//                     characters) that only its starter holds, which opens that account's sign-up page until it exists
// FRONT_DOOR_MANAGED  1 on a managed machine (ADR 154), which the fleet console runs through root's step: no admin page
//                     (/admin and /admin/… are 404), no admin and no shared rooms, its Feedback goes to the console
//                     through FRONT_DOOR_DATA/outbox (ADR 164), and each account has a
//                     guaranteed share (6 CPUs, 9 GB of RAM, 150 GB of disk by default) that a new account must fit
//                     beside the others' (lib/front-door/capacity.js). One account with FRONT_DOOR_ONE_ACCOUNT; several
//                     with FRONT_DOOR_FIRST_ACCOUNT, the first one, made with the setup key, and the others from
//                     sign-up links root's step makes
// FRONT_DOOR_FIRST_ACCOUNT  with FRONT_DOOR_MANAGED: the first account of a managed machine of several, whose passkey
//                     is made with FRONT_DOOR_SETUP_KEY while the machine has no account
// FRONT_DOOR_TERMS_URL, FRONT_DOOR_PRIVACY_URL, FRONT_DOOR_TERMS_VERSION  the terms of service and the privacy policy
//                     an owner agrees to at sign-up, and their version (default 1), for a machine sold as hosting (#987,
//                     lib/front-door/terms.js): with both addresses set, no passkey is made before "I agree" is ticked,
//                     and a sign-in after the version changed asks once more. Unset: nothing is asked
// FRONT_DOOR_FEEDBACK_TO_DEVELOPERS  1 or 0, what install.sh gives once at the first install: whether Feedback goes to
//                     botdot's developers (ADR 259, #1566). Taken only while the front door's data has no answer; after
//                     that the admin page's switch decides. FRONT_DOOR_FEEDBACK_RELAY: the relay's https address
//                     (default https://relay.botdot.app). Not on a managed machine
// FRONT_DOOR_SUBSCRIPTION_URL  with FRONT_DOOR_MANAGED: the https page where an owner manages their subscription,
//                     which Settings opens as "Subscription" (ADR 234, lib/front-door/subscription.js); `{account}` in
//                     it is the account's name. Unset: no Subscription row
const fs = require('fs');
const http = require('http');
const { watchRequestBody, drained } = require('./lib/routes/http');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const store = require('./lib/front-door/store');
const openRequests = require('./lib/front-door/open-requests');
const nightUpdate = require('./lib/front-door/night-update');
const newVersion = require('./lib/front-door/new-version');
const switchPlan = require('./lib/front-door/switch-plan');
const webauthn = require('./lib/front-door/webauthn');
const limits = require('./lib/front-door/limits');
const pages = require('./lib/front-door/pages');
const calls = require('./lib/front-door/calls');
const drops = require('./lib/front-door/drops');
const ownPcLink = require('./lib/front-door/link');
const loadFiles = require('./lib/front-door/load');
const capacity = require('./lib/front-door/capacity');
const blockRules = require('./lib/front-door/blocks');
const whatsNew = require('./lib/whats-new');
const roomStore = require('./lib/front-door/rooms');
const roomTurns = require('./lib/front-door/room-turns');
const groupRouterStore = require('./lib/front-door/group-router');
const groupRouterLib = require('./lib/group-router');
const boatStore = require('./lib/front-door/boat');
const installKeys = require('./lib/front-door/install-keys');
const storageBox = require('./lib/front-door/storage-box');
const boatLib = require('./lib/boat');
const connectorsLib = require('./lib/connectors');
const usageStore = require('./lib/front-door/usage');
const auditStore = require('./lib/front-door/audit');
const termsLib = require('./lib/front-door/terms');
const subscriptionLib = require('./lib/front-door/subscription');
const outboxLib = require('./lib/front-door/outbox');
const inboxLib = require('./lib/front-door/inbox');
const feedbackRelayLib = require('./lib/front-door/feedback-relay');

const ORIGIN = (() => {
  try { return new URL(process.env.FRONT_DOOR_ORIGIN || ''); } catch { return null; }
})();
if (!ORIGIN || !['http:', 'https:'].includes(ORIGIN.protocol)) {
  console.error('Set FRONT_DOOR_ORIGIN to the address people open, e.g. https://botdot.example.com');
  process.exit(1);
}
const RP_ID = ORIGIN.hostname;
// The sandbox's own address (#399, ADR 072): only another origin than the front door's own, or none.
const SITES_ORIGIN = (() => {
  if (!process.env.FRONT_DOOR_SITES_ORIGIN) return null;
  let u = null;
  try { u = new URL(process.env.FRONT_DOOR_SITES_ORIGIN); } catch { /* said below */ }
  if (!u || !['http:', 'https:'].includes(u.protocol) || u.origin === ORIGIN.origin || u.pathname !== '/') {
    console.error(`[front door] FRONT_DOOR_SITES_ORIGIN must be an address of its own, another origin than ${ORIGIN.origin}: interactive pages don't open`);
    return null;
  }
  return u;
})();
const DATA = path.resolve(process.env.FRONT_DOOR_DATA || path.join(__dirname, 'front-door-data'));
// One account (npm start): its name, and the setup key that makes its passkey.
const ONE_ACCOUNT = process.env.FRONT_DOOR_ONE_ACCOUNT || null;
if (ONE_ACCOUNT !== null && !store.ACCOUNT_NAME.test(ONE_ACCOUNT)) {
  console.error("FRONT_DOOR_ONE_ACCOUNT is an account's name: 2 to 31 lowercase letters, digits and dashes, starting with a letter.");
  process.exit(1);
}
const TERMS = termsLib.fromEnv(process.env, (line) => console.error(line));
// A managed machine (ADR 154): its first account, when it holds several.
const MANAGED = process.env.FRONT_DOOR_MANAGED === '1';
// Settings' "Subscription" on a managed machine (ADR 234): the billing page the fleet console names, or null.
const SUBSCRIPTION = subscriptionLib.fromEnv(process.env, MANAGED, (line) => console.error(line));
const FIRST_ACCOUNT = MANAGED && !ONE_ACCOUNT ? process.env.FRONT_DOOR_FIRST_ACCOUNT || null : null;
if (FIRST_ACCOUNT !== null && !store.ACCOUNT_NAME.test(FIRST_ACCOUNT)) {
  console.error("FRONT_DOOR_FIRST_ACCOUNT is an account's name: 2 to 24 lowercase letters, digits and dashes, starting with a letter.");
  process.exit(1);
}
// A managed machine has no admin: the fleet console is (ADR 154).
const ADMIN = MANAGED ? null : process.env.FRONT_DOOR_ADMIN || null;
const REQUESTS = process.env.FRONT_DOOR_REQUESTS ? path.resolve(process.env.FRONT_DOOR_REQUESTS) : null;
// Whether the front door plans the switches (ADR 271, #1689): on a machine of one account, and on a machine of several that
// root's step serves and that has an admin (every account, the admin's own too, #274). Never on a managed machine, one account
// or several: the fleet console is its admin and no owner chooses there; and none on a machine that names no admin.
const plansSwitches = () => !!REQUESTS && !MANAGED && (!!ONE_ACCOUNT || !!ADMIN);
// `updates` in `GET /front-door/session` says the same, and the apps then draw the Updates card in Settings (#1691).
// The account the setup key makes: the one account, or a managed machine's first.
const SETUP_ACCOUNT = ONE_ACCOUNT || FIRST_ACCOUNT;
const SETUP_KEY = SETUP_ACCOUNT && /^[A-Za-z0-9_-]{32,100}$/.test(process.env.FRONT_DOOR_SETUP_KEY || '') ? process.env.FRONT_DOOR_SETUP_KEY : null;
// The machine's RAM sizes the default share (#126): the last root's step measured, kept while its file is stale.
let machineRam = null;
const doors = store.open(DATA, { machineRam: () => { const m = load.machine(); if (m?.ramTotal) machineRam = m.ramTotal; return machineRam; }, share: MANAGED ? capacity.MANAGED_SHARE : null, plansSwitches: plansSwitches() });
// Where the front door plans the switches (plansSwitches) root's step leaves every account waiting and the front door
// switches each one when its owner chose and it is idle (ADR 271, #1689): every account it has already says
// `autoUpdate: false` from the first start, each keeping its "when" in words. Elsewhere the old rule, `false` for `manual`
// alone, and an account pinned before is let go.
doors.pinUpdates();

// A review code is enabled only on an explicitly configured, dedicated managed one-account machine.
const DEMO_HASH = process.env.FRONT_DOOR_DEMO_CODE_SHA256 || '';
if (DEMO_HASH && (!MANAGED || !ONE_ACCOUNT || !/^[0-9a-f]{64}$/.test(DEMO_HASH))) {
  throw new Error('Demo access requires a managed one-account machine and a SHA256 code hash');
}
if (DEMO_HASH) doors.createDemoAccount(ONE_ACCOUNT);
// What the review demo answers to Delete account and Sign out everywhere, which it keeps from doing anything for real.
const DEMO_NOT_DELETED = 'This is a demo account: it is not deleted. On your own account, this deletes it and erases its data.';
const DEMO_KEPT_SIGNED_IN = "This is a demo account: Sign out everywhere is off, so other reviewers stay signed in.";

// The audit log (#911, ADR 141): what the admin did on the admin page, and the front door's security events, for the
// admin page alone. None on a machine of one account, which has no admin page, unless it asks for agreement to terms
// (#987), whose record the operator keeps, or is managed (ADR 154), whose links the fleet console asks for (#985). Never a key, a session, a link or a passkey in an entry: each detail below
// is written here, from what the front door knows, never from a request.
const audit = ONE_ACCOUNT && !TERMS && !MANAGED ? null : auditStore.open(DATA);
function audited(action, { account, detail, actor = ADMIN } = {}) {
  if (!audit) return;
  try { audit.record({ actor: actor || 'front-door', action, account, detail }); } catch (e) { console.error(`[front door] couldn't keep an audit entry (${action}): ${e.message}`); }
}
// A failed try counted against a client; the one after which it waits is kept in the audit log.
function failedTry(limit, client, what) {
  if (limit.failed(client) === limits.FREE) audited('slowed-down', { actor: 'front-door', detail: `${client} · after failed ${what}` });
}

// The links printed on the command line: the install's sign-up link, the admin's way back in, and those the fleet
// console asks of root's step on a managed machine (#985), with --by console. A console's link is one line of JSON
// for root's step to keep, { state: 'made', kind, account?, url, expires } or { state: 'refused', kind, account?, error },
// and every one made or refused is an audit entry by the console, never with the link in it (ADR 141).
if (process.argv[2] === 'sign-up-link' || process.argv[2] === 'sign-in-link') {
  const kind = process.argv[2] === 'sign-in-link' ? 'sign-in' : 'sign-up';
  const at = process.argv.indexOf('--account');
  const account = at > 0 ? process.argv[at + 1] ?? '' : null;
  const by = process.argv.indexOf('--by');
  const byConsole = by > 0 && process.argv[by + 1] === 'console';
  const named = account && store.ACCOUNT_NAME.test(account) ? account : undefined;
  const refused = (error, status) => {
    if (!byConsole) { console.error(error); process.exit(status); }
    audited('link-refused', { actor: 'console', account: named, detail: `${kind} link · ${error}` });
    console.log(JSON.stringify({ state: 'refused', kind, ...(named ? { account: named } : {}), error }));
    process.exit(status);
  };
  // One account takes no sign-up link; a new passkey for it, from a sign-in link, it does.
  if (ONE_ACCOUNT && kind === 'sign-up') refused(`This machine holds one account, ${ONE_ACCOUNT}, and takes no sign-up links.`, 1);
  // A new sign-up link for an account closes its older ones: only the newest works (#1279).
  let revoked = 0;
  const newSignUp = () => {
    const made = doors.newSignUpLink({ origin: ORIGIN.origin, account, replace: true });
    revoked = made.revoked;
    return made;
  };
  try {
    const { url, expires } = kind === 'sign-in'
      ? doors.newSignInLink({ origin: ORIGIN.origin, account: account ?? '' })
      : newSignUp();
    if (byConsole) {
      if (revoked) audited('link-revoked', { actor: 'console', account: named, detail: `${revoked} older sign-up link${revoked === 1 ? '' : 's'}` });
      audited(kind === 'sign-in' ? 'sign-in-link' : 'link-made', { actor: 'console', account: named, detail: `until ${new Date(expires).toISOString().slice(0, 16).replace('T', ' ')} UTC` });
      console.log(JSON.stringify({ state: 'made', kind, ...(named ? { account: named } : {}), url, expires: new Date(expires).toISOString() }));
    } else console.log(`${url}\n(works once, until ${new Date(expires).toISOString()})`);
    process.exit(0);
  } catch (e) {
    if (!e.status) throw e;
    refused(e.message, e.status === 409 || e.status === 404 ? 3 : 2);
  }
}
// The sign-up links for one account cancelled (#1279): a refund, a wrong address, a link sent again. Every open
// sign-up link made for the account is revoked; with --by console one line of JSON, { state: 'revoked', account,
// count } or { state: 'refused', account?, error }, and an audit entry by the console, never with a link in it.
// Exit 2 for a name that isn't one, as sign-up-link.
if (process.argv[2] === 'revoke-links') {
  const at = process.argv.indexOf('--account');
  const account = at > 0 ? process.argv[at + 1] ?? '' : '';
  const by = process.argv.indexOf('--by');
  const byConsole = by > 0 && process.argv[by + 1] === 'console';
  let count;
  try {
    count = doors.revokeSignUpLinks(account);
  } catch (e) {
    if (!e.status) throw e;
    if (!byConsole) { console.error(e.message); process.exit(2); }
    audited('link-refused', { actor: 'console', detail: `revoke sign-up links · ${e.message}` });
    console.log(JSON.stringify({ state: 'refused', error: e.message }));
    process.exit(2);
  }
  if (byConsole) {
    audited('link-revoked', { actor: 'console', account, detail: `${count} sign-up link${count === 1 ? '' : 's'}` });
    console.log(JSON.stringify({ state: 'revoked', account, count }));
  } else console.log(`${count} sign-up link${count === 1 ? '' : 's'} for ${account} revoked.`);
  process.exit(0);
}
// The whole machine paused or started again by the fleet console through root's step (its customer suspended or
// activated): every account suspended, or resumed, as the admin page does for one, each an audit entry by the
// console. One line of JSON, { state: 'suspended' | 'resumed', accounts }, the accounts it changed; an account that
// was so already is left as it is, and so is one held for its move. Root's step then makes the machine match.
if (process.argv[2] === 'suspend' || process.argv[2] === 'resume') {
  const suspend = process.argv[2] === 'suspend';
  const changed = [];
  for (const { name, suspended, held, moving } of doors.listAccounts()) {
    // A held account the machine's pause reaches is the pause's from now on: the move's release leaves it suspended.
    if (suspend && held) doors.holdAccount(name, 'keep');
    if (!!suspended === suspend) continue;
    // An account held for its move stays still until the move lets go of it (ADR 254).
    // The pause it was handed to ends: its suspension is the hold's again, which the move's release lifts.
    if (!suspend && moving) { doors.holdAccount(name, 'back'); continue; }
    doors.setSuspended(name, suspend);
    audited(suspend ? 'suspend' : 'resume', { actor: 'console', account: name });
    changed.push(name);
  }
  console.log(JSON.stringify({ state: suspend ? 'suspended' : 'resumed', accounts: changed }));
  process.exit(0);
}
// An account the fleet console moves to another machine (ADR 254), held still from its last backup on: `hold-account
// --account NAME` suspends it, as the admin page does, unless it is so already, and `release-account` lets go of that
// hold only. One line of JSON, { state: 'held' | 'released', account, changed }, or { state: 'refused', error }; an
// audit entry by the console when it changed. Root's step then makes the account match.
if (process.argv[2] === 'hold-account' || process.argv[2] === 'release-account') {
  const on = process.argv[2] === 'hold-account';
  const at = process.argv.indexOf('--account');
  const account = at > 0 ? process.argv[at + 1] ?? '' : '';
  try {
    if (!store.ACCOUNT_NAME.test(account)) throw Object.assign(new Error(store.NAME_RULE), { status: 400 });
    // A held account's botdot server is stopped, so the delete at the move's end couldn't remove its boat.dev machines
    // (eraseBoat): on a machine with a boat.dev key no account is held. A managed machine has none.
    if (on && !ONE_ACCOUNT && boatStore.open(DATA).shown().keySet) throw Object.assign(new Error('This machine has a boat.dev key, and an account moved off it would leave its boat.dev machines behind: remove the key first.'), { status: 409 });
    const changed = doors.holdAccount(account, on);
    if (changed) audited(on ? 'suspend' : 'resume', { actor: 'console', account, detail: 'move' });
    console.log(JSON.stringify({ state: on ? 'held' : 'released', account, changed }));
    process.exit(0);
  } catch (e) {
    if (!e.status) throw e;
    console.log(JSON.stringify({ state: 'refused', error: e.message }));
    process.exit(3);
  }
}
// An account moved between machines by the fleet console through root's step (ADR 254). `import-account --account
// NAME --record FILE` makes NAME here, with no passkey, from what FILE (the other machine's front-door.json, from its
// off-site backup) kept of it, before root's step puts its data back: refused when the name is taken, on a machine of
// one account unless it is that one and the machine has none yet, and on a managed machine without room for its share.
// `delete-account --account NAME` has the running front door delete NAME as the admin page does, once it runs on its
// new machine, and waits for it. Each says one
// line of JSON, { state: 'imported' | 'deleted' | 'deleting', account } or { state: 'refused', account?, error }
// (deleting: the running front door hadn't finished when the wait ran out, and goes on), and is an audit
// entry by the console.
if (process.argv[2] === 'import-account' || process.argv[2] === 'delete-account') {
  const importing = process.argv[2] === 'import-account';
  const arg = (flag) => { const at = process.argv.indexOf(flag); return at > 0 ? process.argv[at + 1] ?? '' : ''; };
  const account = arg('--account');
  const named = store.ACCOUNT_NAME.test(account) ? account : undefined;
  const refused = (error) => {
    audited('console-refused', { actor: 'console', account: named, detail: `${importing ? 'import' : 'delete'} · ${error}` });
    console.log(JSON.stringify({ state: 'refused', ...(named ? { account: named } : {}), error }));
    process.exit(3);
  };
  if (!named) refused(store.NAME_RULE);
  try {
    if (importing) {
      // Counted, not listed: a listing sizes each share, which on a self-hosted machine reads the load files this CLI
      // hasn't opened (only the managed branch below, whose shares are fixed, lists them).
      if (ONE_ACCOUNT && (account !== ONE_ACCOUNT || doors.accountCount())) refused(`This machine holds one account, ${ONE_ACCOUNT}, and takes no other.`);
      if (MANAGED && !ONE_ACCOUNT) {
        const others = doors.listAccounts();
        const machine = loadFiles.create(process.env.FRONT_DOOR_LOAD ? path.resolve(process.env.FRONT_DOOR_LOAD) : null).machine();
        if (capacity.roomByShares(machine, others.map((a) => a.share), doors.defaultShare()) === 0) refused(`This machine has no room for another account's share.`);
      }
      let record = {};
      try { record = JSON.parse(fs.readFileSync(arg('--record'), 'utf8')).accounts?.[account] || {}; } catch { /* none kept: made as new */ }
      doors.importAccount(account, record);
      audited('import', { actor: 'console', account });
      console.log(JSON.stringify({ state: 'imported', account }));
    } else {
      // The running front door erases it (consoleDeletes), as the admin page does: its boat.dev machines, its rooms
      // and its usage go too, which only that process holds. Asked again after a wait that ran out, it waits again.
      if (!doors.accountExists(account) && doors.wasDeleted(account)) {
        console.log(JSON.stringify({ state: 'deleted', account }));
        process.exit(0);
      }
      doors.askConsoleDelete(account);
      const until = Date.now() + (Number(process.env.FRONT_DOOR_CONSOLE_DELETE_WAIT_MS) || 150_000);
      const pause = new Int32Array(new SharedArrayBuffer(4));
      while (doors.accountExists(account) && Date.now() < until) Atomics.wait(pause, 0, 0, Math.max(1, Math.min(250, until - Date.now())));
      // Not refused: the running front door goes on deleting it, and root's step erases it once it has. Asked again
      // then, it says deleted.
      if (doors.accountExists(account)) {
        console.log(JSON.stringify({ state: 'deleting', account }));
        process.exit(0);
      }
      console.log(JSON.stringify({ state: 'deleted', account }));
    }
    process.exit(0);
  } catch (e) {
    if (!e.status) throw e;
    refused(e.message);
  }
}
const SOCKETS = process.env.FRONT_DOOR_SOCKETS ? path.resolve(process.env.FRONT_DOOR_SOCKETS) : null;
if (!SOCKETS) {
  console.error("Set FRONT_DOOR_SOCKETS to the folder of the accounts' botdot servers' sockets.");
  process.exit(1);
}
const PORT = Number(process.env.FRONT_DOOR_PORT) || 4700;
const HOST = process.env.FRONT_DOOR_HOST || '127.0.0.1';
const chatgpt = require('./lib/chatgpt-loopback');
const { PUSH_SESSION_HEADER } = require('./lib/web-push');
const chatgptPort = chatgpt.localPort({ origin: ORIGIN, host: HOST, port: PORT, account: ONE_ACCOUNT, managed: MANAGED });
const COOKIE = 'botdot_session';
const BODY_MAX = 64 * 1024;
// What is still read, and dropped, of a body past its limit, before the front door hangs up on it (readJson).
const DROPPED_MAX = 32 * 1024 * 1024;
// A Feedback report with its screenshots (#223): three of 5 MB as base64, and the text. Every other route keeps BODY_MAX.
const FEEDBACK_BODY_MAX = Math.ceil((store.SCREENSHOTS_MAX * store.SCREENSHOT_BYTES * 4) / 3) + BODY_MAX;
const FEEDBACK_TOO_LARGE = `That is too much to send at once: at most ${store.SCREENSHOTS_MAX} screenshots of 5 MB each go in one report.`;
const CHALLENGE_MS = 5 * 60_000;
// review-demo: this is the dedicated review demo, whose Delete account answers { demo: true } and keeps the account.
const VERSION = { app: 'bot-dot', frontDoor: true, features: ['accounts', 'passkeys', ...(DEMO_HASH ? ['review-demo'] : [])] };
// The Android app (dev.botdot.app) signs in with the site's passkey through Android's Credential Manager, which
// trusts an app with a site's passkeys when the site's asset links name it. The app's sign-in then comes from
// android:apk-key-hash:<the certificate's SHA-256, base64url> in place of the site's own origin.
const ANDROID_PACKAGE = 'dev.botdot.app';
// botdot's release key, which signs the app on botdot's releases page (.github/workflows/android.yml checks each release
// against it): always named, so that app signs in with no setting (#82). FRONT_DOOR_ANDROID_KEYS adds a build of one's own.
const RELEASE_ANDROID_KEY = 'CC:05:CE:8B:44:37:30:33:BF:34:93:34:73:21:FD:0C:C8:4B:E3:6B:0E:E5:F1:5D:23:C6:88:8F:C7:BE:6B:E3';
const ANDROID_GIVEN = String(process.env.FRONT_DOOR_ANDROID_KEYS || '').split(',').map((s) => s.trim()).filter(Boolean);
const isFingerprint = (s) => /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/i.test(s);
const ANDROID_KEYS = [...new Set([RELEASE_ANDROID_KEY, ...ANDROID_GIVEN.filter(isFingerprint).map((s) => s.toUpperCase())])];
const ORIGINS = [ORIGIN.origin, ...ANDROID_KEYS.map((f) => `android:apk-key-hash:${Buffer.from(f.replace(/:/g, ''), 'hex').toString('base64url')}`)];
const ASSET_LINKS = [{
  relation: ['delegate_permission/common.get_login_creds'],
  target: { namespace: 'android_app', package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: ANDROID_KEYS },
}];
// The admin page must still open when the admin's account is stopped. Serve the
// web page's own Appearance script here, falling back to the device if absent.
const pageScripts = new Map([
  ['/front-door/passkey.js', pages.SCRIPT],
  ['/front-door/admin.js', pages.ADMIN_SCRIPT],
]);
try { pageScripts.set('/front-door/theme.js', fs.readFileSync(path.join(__dirname, 'public', 'theme.js'), 'utf8')); } catch { /* system colours */ }
// Read once at start: a missing file is no font, and the page falls back to the system's.
const FONTS = Object.fromEntries(['Geist.ttf', 'GeistMono.ttf'].flatMap((f) => {
  try { return [[`/front-door/fonts/${f}`, fs.readFileSync(path.join(__dirname, 'public', 'fonts', f))]]; } catch { return []; }
}));
// What installing botdot from the browser needs before anyone signs in (issue #163): a browser fetches the manifest
// and its icons without cookies, and the service worker keeps the offline page. Read once at start, the same files
// every account's botdot server serves, with nothing of an account in them.
const INSTALL_TYPES = { '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8' };
// The manifest's icons and screenshots are taken from it, so a new one needs no change here.
const installNames = () => {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'manifest.webmanifest'), 'utf8'));
    return [...(m.icons || []), ...(m.screenshots || [])].map((i) => new URL(i.src, 'http://x').pathname.slice(1));
  } catch { return []; }
};
const INSTALL_FILES = Object.fromEntries([...new Set(['manifest.webmanifest', 'apple-touch-icon.png', 'offline.html', ...installNames()])].flatMap((f) => {
  try {
    const body = fs.readFileSync(path.join(__dirname, 'public', f));
    return [[`/${f}`, { body, type: INSTALL_TYPES[path.extname(f)], etag: `"${crypto.createHash('sha256').update(body).digest('base64url').slice(0, 16)}"` }]];
  } catch { return []; }
}));
const NOT_RUNNING = "Your account's botdot server isn't running. Try again in a moment, or ask the admin of this machine.";
const CALL_NOT_RUNNING = "This account's botdot server isn't running. Try the call again later.";
const DROP_NOT_RUNNING = "botdot isn't running right now. Try again in a moment.";
const PAUSED = 'Your account is paused by the admin.';

const tries = limits.create(); // failed sign-ins and sign-up links
const callTries = limits.create(); // calls with a wrong key, or none, or to an account that doesn't exist
const dropTries = limits.create(); // phones' requests with a code that was never made, or to an account that doesn't exist
const linkTries = limits.create(); // an own PC's requests with a line's code that was never made or a key that is none, or to an account that doesn't exist

// The challenges given out and not yet answered: challenge → { kind: 'create' | 'get', client, until, token?, name?,
// userId? }. Asking for one needs no sign-in, so each client holds at most CHALLENGES_PER_CLIENT and all of them at
// most CHALLENGES_MAX: past that, the oldest goes.
const challenges = new Map();
const CHALLENGES_PER_CLIENT = 20;
const CHALLENGES_MAX = 10_000;
// The native apps sign in on this front door's own page in a browser: the Android app in a Custom Tab, the desktop
// app in the system browser (ADR 137), so the browser's password manager answers the passkey.
// The page hands the sign-in back to the app as a code at botdot://signed-in?code=…. The app sends the code with the
// secret whose SHA-256 the page carried (`handoff`) and gets its session: a code alone, seen by anything else (on
// Android, another app may claim botdot:// too), signs nobody in.
// code → { account, app, challenge, until, adminSetup }: each works once, for 2 minutes, and is kept in memory only.
const handoffs = new Map();
const HANDOFF_MS = 2 * 60_000;
const HANDOFFS_MAX = 1000;
const HANDOFF_CHALLENGE = /^[A-Za-z0-9_-]{43}$/; // a SHA-256 in base64url
const APP_CALLBACK = 'botdot://signed-in';
const HANDOFF_APPS = ['android', 'desktop', 'ios']; // the apps that sign in through the browser
// Sign-ins whose passkey was right, waiting for their owner to agree to terms that changed (#987):
// code → { account, app, handoff, until }. Each works once, for 10 minutes, kept in memory only.
const agreements = new Map();
const AGREEMENT_MS = 10 * 60_000;
setInterval(() => {
  for (const map of [challenges, handoffs, agreements]) for (const [c, v] of map) if (v.until < Date.now()) map.delete(c);
}, 60_000).unref();
// Every request to a botdot server has a connection of its own, closed after its one answer. The front door closes it, not
// botdot (agent: false would send Connection: close): botdot may answer before it has read the whole body.
const ONE_ANSWER = new http.Agent({ keepAlive: true });
ONE_ANSWER.keepSocketAlive = () => false;
const socketOf = (account) => path.join(SOCKETS, account, 'botdot.sock');
const STATUS = process.env.FRONT_DOOR_STATUS ? path.resolve(process.env.FRONT_DOOR_STATUS) : null;
const load = loadFiles.create(process.env.FRONT_DOOR_LOAD ? path.resolve(process.env.FRONT_DOOR_LOAD) : null);
// Feedback (#216) goes to the admin page: none on a machine of one account, or without an admin. A managed machine's
// goes to the fleet console, through an outbox beside the front door's data that the console's agent empties (ADR 164).
const outbox = MANAGED ? outboxLib.create(path.join(DATA, 'outbox')) : null;
// The way back (ADR 259, #1572): the console's agent writes the statuses of the machine's reports to a file of DATA/inbox,
// a folder it never makes, so the front door's start does (mode 700). Read on a timer, only on a managed machine.
const inbox = MANAGED ? inboxLib.create(path.join(DATA, 'inbox')) : null;
// Feedback to the developers (ADR 259, #1566): on a self-hosted machine the machine's switch, set on the admin page (or by
// the install, once, FRONT_DOOR_FEEDBACK_TO_DEVELOPERS 1 or 0), sends every account's Feedback to the developers' relay
// instead; a machine of one account then shows Feedback too.
const feedbackRelay = MANAGED ? null : feedbackRelayLib.open(DATA, {
  initial: { 1: true, 0: false }[process.env.FRONT_DOOR_FEEDBACK_TO_DEVELOPERS ?? ''] ?? null,
  url: feedbackRelayLib.addressOf(process.env.FRONT_DOOR_FEEDBACK_RELAY, (line) => console.error(line)),
});
// A token the relay revoked (#1570) turns the switch's effect off: nothing is sent, and Feedback is hidden where it would go to
// the developers (not sent to an admin page instead: an owner is never told it goes somewhere else unsaid).
const toDevelopers = () => !!feedbackRelay && feedbackRelay.on() === true && !feedbackRelay.revoked();
// Where an owner's Feedback goes now: 'developers', 'admin' (the admin page, or a managed machine's console), or nowhere.
// A managed machine's owner answers for themselves (#1571): yes sends their Feedback to the developers through the console's
// outbox (ADR 164), no or not answered yet shows no Feedback and writes nothing to the outbox. `account` is the session's.
const feedbackTo = (account) => (MANAGED ? (doors.feedbackAnswerOf(account) === true ? 'developers' : null) : feedbackRelay?.on() === true ? (toDevelopers() ? 'developers' : null) : (!ONE_ACCOUNT && !!ADMIN) ? 'admin' : null);
const FEEDBACK_MOVED = {
  developers: "Not sent yet: Feedback now goes to botdot's developers, and they may publish its text.",
  admin: 'Not sent yet: Feedback now goes to the admin of this machine.',
};
const FEEDBACK_WAITS = 'Feedback can\'t be sent right now. Try again later.';
const feedbackSwitch = () => ({ on: feedbackRelay.on(), relay: feedbackRelay.url, registered: !!feedbackRelay.token(), revoked: feedbackRelay.revoked() });

// A report for the developers waits on the machine until the relay takes it (#1566): sent when it is written, and then
// every FEEDBACK_EVERY_MS, a failed one again after 1, 2, 4 … minutes at most 6 hours, never twice for the same id (the
// relay treats it as idempotent, and one is sent at a time). The text goes only with its account's name and its bots'
// names replaced: when the account's botdot server can't say them, the report waits.
const FEEDBACK_BACKOFF_MS = Number(process.env.FRONT_DOOR_FEEDBACK_BACKOFF_MS) || 60_000;
const feedbackSending = new Set();
async function botNames(account) {
  const r = await askAccount(account, 'GET', '/api/bots', null, 5000, 16 * 1024 * 1024); // the whole list: a part of it would leave a name in the text
  const list = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.bots) ? r.data.bots : null;
  return r.status === 200 && list ? list.map((b) => b?.name).filter((n) => typeof n === 'string') : null;
}
async function sendFeedback(report) {
  const bots = await botNames(report.account);
  let out = { retry: true };
  if (bots) {
    out = await feedbackRelay.send(report.id, {
      kind: report.kind,
      text: feedbackRelayLib.neutral(report.text, { account: [report.account, doors.loginOf(report.account)], bots }),
      app: report.app,
      version: report.version,
      screenshots: report.screenshots.map((s) => ({ type: s.type, data: s.bytes.toString('base64') })),
    });
  }
  // Taken by the relay after its account was deleted meanwhile: the relay holds it, so it is deleted there too (#1570).
  if (out.relayId) { if (!doors.feedbackTried(report.id, { relayId: out.relayId })) { feedbackRelay.queueDelete([out.relayId]); flushDeletions(); } return; }
  if (!out.retry) return doors.feedbackTried(report.id, { refused: true });
  const tries = report.tries + 1;
  doors.feedbackTried(report.id, { tries, retryAt: Date.now() + Math.min(FEEDBACK_BACKOFF_MS * 2 ** (tries - 1), 6 * 3600_000) });
}
let feedbackFlushing = false;
let feedbackAgain = false; // a report was written while one was sent: go through them again at once
async function flushFeedback() {
  if (feedbackFlushing) { feedbackAgain = true; return; }
  feedbackFlushing = true;
  try {
    do {
      feedbackAgain = false;
      if (!toDevelopers()) return;
      for (const report of doors.feedbackToSend()) {
        if (!toDevelopers()) break; // turned off meanwhile: nothing more goes
        if (feedbackSending.has(report.id)) continue;
        feedbackSending.add(report.id);
        try { await sendFeedback(report); } catch (e) { console.error(`[front door] couldn't send a report to the developers: ${e.message}`); } finally { feedbackSending.delete(report.id); }
      }
    } while (feedbackAgain);
  } finally { feedbackFlushing = false; }
}
// Deleted accounts' reports (#1570): the relay is asked to delete them, with the switch on or off, and a request that
// fails is kept and asked again after 1 minute, then 2, 4 and so on up to 6 hours, until the relay takes it.
let deletionsFlushing = false;
let deletionTries = 0;
let deletionsDueAt = 0;
async function flushDeletions({ force = false } = {}) {
  if (!feedbackRelay || deletionsFlushing || !feedbackRelay.deleting()) return;
  if (!force && Date.now() < deletionsDueAt) return;
  deletionsFlushing = true;
  try {
    if (await feedbackRelay.flushDeletes()) { deletionTries = 0; deletionsDueAt = 0; } else {
      deletionsDueAt = Date.now() + Math.min(FEEDBACK_BACKOFF_MS * 2 ** deletionTries++, 6 * 3600_000);
    }
  } catch (e) { console.error(`[front door] couldn't ask the Feedback relay to delete reports: ${e.message}`); } finally { deletionsFlushing = false; }
}
if (feedbackRelay) {
  setTimeout(flushDeletions, 3000).unref();
  setInterval(flushDeletions, Number(process.env.FRONT_DOOR_FEEDBACK_EVERY_MS) || 60_000).unref();
  setTimeout(flushFeedback, 3000).unref();
  setInterval(flushFeedback, Number(process.env.FRONT_DOOR_FEEDBACK_EVERY_MS) || 60_000).unref();
}

// The statuses of the reports the relay holds (#1568): every 6 hours (FRONT_DOOR_FEEDBACK_STATUS_EVERY_MS in tests), and
// once soon after start, while the machine holds reports not yet fixed or won't fix. Asked with the switch off too, so an
// owner keeps hearing of fixes. Each answer is checked field by field (feedback-relay.js cleanStatus) before it is kept.
const STATUS_IDS_AT_ONCE = 100;
let statusesAsking = false;
async function askFeedbackStatuses() {
  if (!feedbackRelay || statusesAsking) return;
  statusesAsking = true;
  try {
    const ids = doors.feedbackOpenIds();
    // A revoked token with no open report, the switch on: asked with no ids, as a probe that notices the relay taking the token
    // again (#1570). With the switch off nothing is sent.
    if (!ids.length && feedbackRelay.revoked() && feedbackRelay.on() === true) await feedbackRelay.statuses([]);
    for (let i = 0; i < ids.length; i += STATUS_IDS_AT_ONCE) {
      const answer = await feedbackRelay.statuses(ids.slice(i, i + STATUS_IDS_AT_ONCE));
      if (answer) doors.feedbackStatuses(answer.statuses);
    }
  } catch (e) { console.error(`[front door] couldn't ask the Feedback relay for statuses: ${e.message}`); } finally { statusesAsking = false; }
}
if (feedbackRelay) {
  const every = Number(process.env.FRONT_DOOR_FEEDBACK_STATUS_EVERY_MS) || 6 * 3600_000;
  setTimeout(askFeedbackStatuses, Math.min(30_000, every)).unref();
  setInterval(askFeedbackStatuses, every).unref();
}

// A managed machine's statuses (#1572): the file the console's agent writes to the inbox is read every minute
// (FRONT_DOOR_FEEDBACK_INBOX_EVERY_MS in tests). Only ids of reports this machine holds are applied, each field as the
// relay's answer is checked; the file is removed once applied, and left, with the reason logged once, when it can't be
// read or parsed (inbox.js). Never read on any other machine.
let inboxProblem = null;
function readFeedbackInbox() {
  if (!inbox) return;
  try {
    inbox.ensure();
    const took = inbox.take((statuses) => doors.feedbackStatuses(statuses, 'id'));
    if (took) console.log(`[front door] applied the statuses file of the fleet console: ${took.kept} of ${took.entries} entries well-formed, ${took.result} reports changed`);
    inboxProblem = null;
  } catch (e) {
    // The same trouble is said once, not at every minute.
    if (inboxProblem !== e.message) console.error(`[front door] couldn't apply the statuses file of the fleet console, left as it is: ${e.message}`);
    inboxProblem = e.message;
  }
}
if (inbox) {
  readFeedbackInbox(); // makes the folder before the first request
  const every = Number(process.env.FRONT_DOOR_FEEDBACK_INBOX_EVERY_MS) || 60_000;
  setTimeout(readFeedbackInbox, Math.min(5_000, every)).unref();
  setInterval(readFeedbackInbox, every).unref();
}
// Whether this account has My reports (#1568): the machine sends Feedback to the developers, or this account sent some
// while it did (and so keeps hearing of them with the switch off). On a managed machine: this account has some, which the
// console's agent gives the statuses of (#1572).
const feedbackReports = (account) => (feedbackRelay ? toDevelopers() || doors.hasOwnFeedback(account) : !!inbox && doors.hasOwnFeedback(account));
// Shared rooms (ADR 060): never on a machine of one account; elsewhere when the admin turned them on.
const rooms = ONE_ACCOUNT ? null : roomStore.open(DATA);
const roomsOn = () => !!rooms && !!ADMIN && rooms.isOn();
const MAKING = 'Your account is being made. It takes a few minutes; try again then.';
const STARTING = 'Your account is starting. Try again in a moment.';

// ---------- the machine, asked to make, stop, start or erase an account ----------

// The front door never runs as root, and tells the machine nothing but a name: an empty file named as the account in
// REQUESTS. Root's step (install.sh --requested) reads what that account should be from this front door's data and
// makes the machine match: it makes an account the machine doesn't have yet (Linux user, rootless Docker, botdot
// server and docker-helper), stops a suspended one, starts one the admin resumed, and erases one the admin deleted.
// It removes the file when it is done.
function askMachine(name) {
  if (!REQUESTS || !store.ACCOUNT_NAME.test(name)) return;
  try { fs.writeFileSync(path.join(REQUESTS, name), `${new Date().toISOString()}\n`, { flag: 'wx', mode: 0o640 }); } catch (e) {
    if (e.code !== 'EEXIST') console.error(`[front door] couldn't ask the machine about the account ${name}: ${e.message}`);
  }
}
// A new account from a sign-up link: asked of the machine, unless its botdot server is there already (the install's).
function askForAccount(name) {
  if (!fs.existsSync(path.join(SOCKETS, name))) askMachine(name);
}
const asked = (account) => !!REQUESTS && store.ACCOUNT_NAME.test(account) && fs.existsSync(path.join(REQUESTS, account));
// Whether the machine is still making this account (its socket's folder isn't there yet), or starting it again.
const making = (account) => asked(account) && !fs.existsSync(path.join(SOCKETS, account));
const starting = (account) => asked(account) && fs.existsSync(path.join(SOCKETS, account));
// An account that should run but doesn't answer, with nothing asked: the machine is asked to start it again (root's
// step makes it match the front door's data), once in REVIVE_MS, so that a server that can't start isn't asked forever.
const REVIVE_MS = 5 * 60 * 1000;
const revived = new Map();
function revive(account) {
  if (!REQUESTS || !doors.accountExists(account) || doors.isSuspended(account) || doors.wasDeleted(account)) return false;
  const now = Date.now();
  if (now - (revived.get(account) || 0) < REVIVE_MS) return false;
  revived.set(account, now);
  console.error(`[front door] the account ${account}'s botdot server doesn't answer: the machine is asked to start it again`);
  askMachine(account);
  return asked(account);
}
// A name the admin deleted whose account the machine hasn't erased yet: nobody takes it until the machine has.
const stillErasing = (name) => doors.wasDeleted(name) && (asked(name) || fs.existsSync(path.join(SOCKETS, name)));
// Whether the account's botdot server answers on its socket: a connection, opened and closed, with nothing sent.
function answers(account) {
  return new Promise((resolve) => {
    const s = net.connect(socketOf(account));
    const done = (yes) => { s.destroy(); resolve(yes); };
    s.setTimeout(1000, () => done(false));
    s.on('connect', () => done(true));
    s.on('error', () => done(false));
  });
}

// ---------- the update of the machine ----------

// The admin page's update (#473): the front door asks for it as it asks for an account, with an empty file whose name
// no account can have, and root's step moves the front door and every account to the newest version together. It
// says back what it did in STATUS. Nothing the front door writes says which version: root's step finds it.
const UPDATE = 'UPDATE';
const UPDATE_STALE_MS = 3 * 60 * 60_000; // an update root's step never ended (the machine restarted meanwhile)
const readStatus = (name) => {
  if (!STATUS) return null;
  try { const j = JSON.parse(fs.readFileSync(path.join(STATUS, name), 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; }
};
const short = (v) => (typeof v === 'string' && /^[0-9a-f]{7,12}$/.test(v) ? v : null);
const when = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
// The phases root's step names while it updates (#195), in their order; clean, preflight, download and switch are
// done account by account, and name the account too.
const UPDATE_PHASES = ['check', 'clean', 'preflight', 'download', 'switch', 'front-door', 'done'];
const UPDATE_LOG_LINES = 40;
// What the admin page shows: { version, selfBuilt, asked, update: { state, at, from, to, error?, accounts?, phase?,
// account?, log? } | null, newest: { version, at } | null }.
// Only what root's step wrote, checked field by field: the version is a short revision, a state one of three, an error
// a line, each account's result (#194) a name, updated, kept (with the version it runs) or failed, and a line why
// when it wasn't updated, a phase one of UPDATE_PHASES with the account it was at, and the log (only of a failed
// update) at most its last 40 lines of plain text. A field root's step left out, or wrote wrong, is left out. newest is
// the newest signed release root's step found (latest.json, at most once an hour, #193), none for images built on the
// machine.
const line = (v, max) => (typeof v === 'string' ? v.replace(/[^\x20-\x7e]/g, ' ').slice(0, max) : null);
// An account left waiting for its owner (ADR 053) is `waiting`, with the version it runs.
const accountResults = (list) => (Array.isArray(list) ? list : [])
  .filter((a) => a && typeof a.name === 'string' && store.ACCOUNT_NAME.test(a.name) && ['updated', 'kept', 'failed', 'waiting'].includes(a.result))
  .slice(0, 1000)
  .map((a) => (a.result === 'updated' ? { name: a.name, result: a.result }
    : a.result === 'waiting' ? { name: a.name, result: a.result, ...(short(a.version) ? { version: a.version } : {}) }
      : { name: a.name, result: a.result, ...(a.result === 'kept' && short(a.version) ? { version: a.version } : {}), error: line(a.error, 300) }));
function updateStatus() {
  const installed = readStatus('version.json') || {};
  const latest = readStatus('latest.json') || {};
  const newest = { version: short(latest.version), at: when(latest.at) };
  const last = readStatus('update.json');
  let update = null;
  if (last && ['updating', 'updated', 'failed'].includes(last.state)) {
    update = { state: last.state, at: when(last.at), from: short(last.from), to: short(last.to) };
    if (last.state === 'failed') update.error = line(last.error, 500);
    if (last.state !== 'updating' && Array.isArray(last.accounts)) update.accounts = accountResults(last.accounts);
    if (last.state !== 'updated' && UPDATE_PHASES.includes(last.phase)) {
      update.phase = last.phase;
      if (typeof last.account === 'string' && store.ACCOUNT_NAME.test(last.account)) update.account = last.account;
    }
    if (last.state === 'failed' && Array.isArray(last.log)) {
      const log = last.log.filter((l) => typeof l === 'string').slice(-UPDATE_LOG_LINES).map((l) => line(l, 300).trimEnd());
      if (log.length) update.log = log;
    }
    if (last.state === 'updating' && (!update.at || Date.now() - Date.parse(update.at) > UPDATE_STALE_MS)) {
      update = { ...update, state: 'failed', error: "The update didn't finish. Update again." };
    }
  }
  const asked = !!REQUESTS && fs.existsSync(path.join(REQUESTS, UPDATE));
  const selfBuilt = installed.selfBuilt === true;
  return { version: short(installed.version), selfBuilt, asked, update, newest: !selfBuilt && newest.version && newest.at ? newest : null, days: doors.updateDays() };
}
// Whether the account is being updated now, so that its botdot server is stopped for its switch: the admin's update
// at this account's switch, or the switch of this account alone. A stale one isn't.
const UPDATING = 'Your account is being updated. It takes a few minutes; try again then.';
function beingUpdated(account) {
  const last = readStatus('update.json');
  const fresh = (at) => !!when(at) && Date.now() - Date.parse(at) <= UPDATE_STALE_MS;
  if (last && last.state === 'updating' && last.phase === 'switch' && last.account === account && fresh(last.at)) return true;
  return accountStatus(account)?.state === 'switching';
}
function askForUpdate() {
  if (!REQUESTS) return false;
  // Empty: a first line is the version asked for (#979), and the admin page's Update asks for the newest.
  try { fs.writeFileSync(path.join(REQUESTS, UPDATE), '', { flag: 'wx', mode: 0o640 }); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  return true;
}

// ---------- when one account switches (ADR 053) ----------

// An account whose owner turned "Update automatically" off is left on the version it ran by the admin's update, with the
// new one in its Docker. Its owner (Settings) or the admin (the admin page) asks for its switch with an empty file named
// SWITCH-<account>, which no account can be named, and root's step switches that account alone to the version this front
// door's machine pins. Root says what became of it in STATUS/account-<account>.json. Past the admin's deadline, this
// front door asks for the switch itself.
const SWITCH = (name) => `SWITCH-${name}`;
const ACCOUNT_STATES = ['waiting', 'switching', 'updated', 'kept', 'failed'];
const DAY = 24 * 3600_000;
const switchAsked = (name) => !!REQUESTS && fs.existsSync(path.join(REQUESTS, SWITCH(name)));
// What root's step said of the account, checked field by field: { state, at, since?, version?, from?, error? } or null.
function accountStatus(name) {
  const s = store.ACCOUNT_NAME.test(name) ? readStatus(`account-${name}.json`) : null;
  if (!s || !ACCOUNT_STATES.includes(s.state)) return null;
  const out = { state: s.state, at: when(s.at) };
  if (s.state === 'waiting') {
    out.since = when(s.since) || out.at;
    if (!out.since) return null;
    for (const k of ['version', 'from']) if (short(s[k])) out[k] = s[k];
  }
  if (s.state === 'kept' || s.state === 'failed') out.error = line(s.error, 300);
  // A switch root's step never finished (the machine restarted meanwhile).
  if (s.state === 'switching' && (!out.at || Date.now() - Date.parse(out.at) > UPDATE_STALE_MS)) return { state: 'failed', at: out.at, error: "The update didn't finish. Update now again." };
  return out;
}
// What the account's owner sees in Settings, and the admin on its card: { when, autoUpdate, plan, asked, canUpdate, ready, last }.
// when: the owner's choice, `ready`, `night` or `manual` (ADR 271); autoUpdate is `when !== 'manual'`, for an app older than it.
// plan: `night` when they chose "Tonight" for the version that waits (#1689), else null.
// ready: { version, from, since, deadline } while it waits for a version the admin installed; last: how its last switch
// went, { state, at, error? }. canUpdate: "Update now" may be asked: it waits, or its last switch didn't happen.
// What "Tonight" is kept for: the version that waits (the time it began to wait when root's step doesn't say which).
const planKey = (ready) => ready.version || ready.since;
function ownUpdate(name) {
  const s = accountStatus(name);
  const asked = switchAsked(name);
  const ready = s && s.state === 'waiting'
    ? { version: s.version || null, from: s.from || null, since: s.since, deadline: new Date(Date.parse(s.since) + doors.updateDays() * DAY).toISOString() }
    : null;
  const last = s && s.state !== 'waiting' ? { state: s.state, at: s.at, ...(s.error !== undefined ? { error: s.error } : {}) } : null;
  return { when: doors.updateWhen(name), autoUpdate: doors.autoUpdate(name), plan: ready ? doors.updatePlan(name, planKey(ready)) : null, asked, canUpdate: !asked && !!s && ['waiting', 'kept', 'failed'].includes(s.state), ready, last };
}
// What a waiting version brings (#303): the notes this front door's version ships after the newest one the account's
// botdot server ships, which it says in its /api/version, in the account's language (its /api/settings, #646). A
// server that doesn't say (older than #303), or doesn't answer: none; one that has no language: English.
function getFromAccount(account, to) {
  return new Promise((resolve) => {
    const up = http.request({ agent: ONE_ANSWER, socketPath: socketOf(account), method: 'GET', path: to, headers: { 'x-botdot-account': account }, timeout: 5000 }, (answer) => {
      let body = '';
      answer.setEncoding('utf8');
      answer.on('data', (c) => { if (body.length < BODY_MAX) body += c; });
      answer.on('end', () => { try { resolve(answer.statusCode === 200 ? JSON.parse(body) : null); } catch { resolve(null); } });
      answer.on('error', () => resolve(null));
    });
    up.on('timeout', () => up.destroy());
    up.on('error', () => resolve(null));
    up.end();
  });
}
async function pendingNotes(account) {
  if (!ownUpdate(account).ready) return [];
  const [version, settings] = await Promise.all([getFromAccount(account, '/api/version'), getFromAccount(account, '/api/settings')]);
  return whatsNew.after(version?.whatsNew ?? null, { lang: settings?.settings?.language });
}
function askSwitch(name) {
  if (!REQUESTS || !store.ACCOUNT_NAME.test(name)) return false;
  try { fs.writeFileSync(path.join(REQUESTS, SWITCH(name)), `${new Date().toISOString()}\n`, { flag: 'wx', mode: 0o640 }); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  return true;
}
// The front door decides every switch (ADR 271, #1689): root's step leaves every account waiting (`autoUpdate: false` for each,
// lib/front-door/store.js) and carries out the switch it is asked for. Each minute, and whenever an owner or the admin
// looks, the front door asks each account that waits what lib/front-door/switch-plan.js says, and when the plan says
// `switch` asks for it with SWITCH-<account>, as "Update now" does.
const SWITCH_EVERY_MS = Number(process.env.FRONT_DOOR_SWITCH_EVERY_MS) || 60_000;
const IDLE_MS = 5000;
// Whether the account says it is idle: its own verdict (GET /api/update/idle, #1688), true or false; null when it doesn't
// answer, or is a version older than the route.
async function idleOf(name) {
  const r = await askAccount(name, 'GET', '/api/update/idle', null, IDLE_MS);
  return r.status === 200 && typeof r.data?.idle === 'boolean' ? r.data.idle : null;
}
const switchTold = new Map(); // the account → { key, at }: the switch last asked, and for which wait of which version
const switching = new Set(); // the accounts being looked at now: a look at one begun is left to finish
async function switchOne(name, { now, quick }) {
  const u = ownUpdate(name);
  if (!u.ready || u.asked) return;
  const key = planKey(u.ready);
  const told = switchTold.get(name);
  const input = {
    when: u.when, waiting: { version: u.ready.version, since: u.ready.since, deadline: u.ready.deadline }, tonight: u.plan === 'night',
    lastAskAt: told && told.key === `${key}@${u.ready.since}` ? told.at : null, now,
  };
  const need = switchPlan.needs(input);
  if (need === 'nothing' || (quick && need !== 'switch')) return;
  let idle = null, quietHours, timeZone;
  if (need === 'night') {
    // The owner's quiet hours and their time zone say when the night is: asked of the account only when the rest holds.
    quietHours = (await getFromAccount(name, '/api/settings'))?.settings?.quietHours;
    timeZone = quietHours?.timeZone;
    if (!switchPlan.inNight({ timeZone, quietHours, now })) return;
  }
  if (need !== 'switch') idle = await idleOf(name);
  // What was waited for may have changed: its owner asked, or the machine switched it.
  const again = ownUpdate(name);
  if (!again.ready || again.asked || planKey(again.ready) !== key) return;
  const d = switchPlan.plan({ ...input, idle, timeZone, quietHours });
  if (d.action !== 'switch') return;
  if (!askSwitch(name)) return;
  switchTold.set(name, { key: `${key}@${u.ready.since}`, at: new Date(now).toISOString() });
  console.log(`[front door] the machine is asked to switch the account ${name} to the new version: ${d.why}`);
  audited('update-switch', { account: name, detail: d.why, actor: 'front-door' });
  tellAccountUpdate(name, { again: true });
}
// only: the one account to look at (its owner looks), else every account. quick: only what needs no question to an account
// (an account a day past its deadline), for a look that must not wait for one: an owner's or the admin's page.
async function switchDue({ only = null, now = Date.now(), quick = false } = {}) {
  if (!REQUESTS || !plansSwitches()) return;
  // An update asked or going: root's step will switch what it switches, and what waits is another version after it.
  const s = updateStatus();
  if (s.asked || s.update?.state === 'updating') return;
  await Promise.all(doors.listAccounts().filter((a) => (!only || a.name === only) && !a.suspended && plansSwitches() && !switching.has(a.name)).map(async (a) => {
    switching.add(a.name);
    try { await switchOne(a.name, { now, quick }); } catch (e) { console.error(`[front door] couldn't plan the switch of the account ${a.name}: ${e.message}`); } finally { switching.delete(a.name); }
  }));
}
setInterval(() => switchDue().catch((e) => console.error(`[front door] couldn't plan the switches: ${e.message}`)), SWITCH_EVERY_MS).unref();

// ---------- the update said in the account's chat (#1690, ADR 271) ----------

// The front door tells each account its update state, on a change and every minute, and again after a failure, as it tells
// accounts what the off-site backups did (tellAccountsOffsite): POST /api/update/offer { state: "ready" | "moving" |
// "none", version, from, when, plan, deadline, notes, busy? }. The account keeps one card in Needs you (Now, Tonight,
// whose buttons are this front door's own routes) and says the version once in its Chief's chat (lib/update-offer.js).
// `busy` is the account's own idle answer, `!idle`: left out when it couldn't be asked, or is older than that route (#1688).
// Only where this front door plans the switches (plansSwitches), a machine of one account too.
const OFFER_EVERY_MS = Number(process.env.FRONT_DOOR_UPDATE_TELL_MS) || 60_000;
const OFFER_FIRST_MS = Number(process.env.FRONT_DOOR_UPDATE_TELL_FIRST_MS) || 5000;
const NOTES_AGAIN_MS = 10 * 60_000; // a version whose notes came back empty (the account didn't say) asks for them again after this
const offerTold = new Map(); // the account → the body it was told last, as text
const offerLine = new Map(); // the account → the tell in flight, so that two never cross
const offerNotes = new Map(); // the account → { key, at, notes }: the titles of the version that waits, asked once
const busyOf = async (name) => { const idle = await idleOf(name); return idle === null ? null : !idle; };
async function titlesOf(name, key) {
  const kept = offerNotes.get(name);
  if (kept && kept.key === key && (kept.notes.length || Date.now() - kept.at < NOTES_AGAIN_MS)) return kept.notes;
  const notes = (await pendingNotes(name)).map(({ id, title }) => ({ id, title }));
  offerNotes.set(name, { key, at: Date.now(), notes });
  return notes;
}
async function offerOf(name) {
  const u = ownUpdate(name);
  const moving = u.asked || accountStatus(name)?.state === 'switching';
  if (!u.ready && !moving) return { state: 'none' };
  const about = u.ready ? { version: u.ready.version, from: u.ready.from, when: u.when, plan: u.plan, deadline: u.ready.deadline } : {};
  if (moving) return { state: 'moving', ...about };
  const [notes, busy] = await Promise.all([titlesOf(name, planKey(u.ready)), busyOf(name)]);
  return { state: 'ready', ...about, notes, ...(busy === null ? {} : { busy }) };
}
// again: tell it though nothing changed (an owner pressed a button).
function tellAccountUpdate(name, { again = false } = {}) {
  if (!plansSwitches()) return Promise.resolve();
  const run = async () => {
    const body = JSON.stringify(await offerOf(name));
    if (!again && offerTold.get(name) === body) return;
    offerTold.set(name, body);
    const r = await askAccount(name, 'POST', '/api/update/offer', JSON.parse(body), 10_000);
    if (r.status !== 200 && offerTold.get(name) === body) offerTold.delete(name);
  };
  const line = (offerLine.get(name) || Promise.resolve()).then(run, run).catch((e) => console.error(`[front door] couldn't tell the account ${name} its update: ${e.message}`));
  offerLine.set(name, line);
  return line;
}
function tellAccountsUpdate() {
  if (!plansSwitches()) return;
  for (const { name } of doors.listAccounts()) if (doors.accountExists(name) && !doors.isSuspended(name)) tellAccountUpdate(name);
}
setTimeout(() => tellAccountsUpdate(), OFFER_FIRST_MS).unref();
setInterval(() => tellAccountsUpdate(), OFFER_EVERY_MS).unref();

// ---------- a machine of one account downloads its update by itself (ADR 183, ADR 271) ----------
// No admin page and no one who presses Update: the front door asks root's step to download the newest signed release
// itself, once a night: at 04:00 in the owner's time zone (their quiet hours' zone, the machine's when the account doesn't
// say), or as soon as root's step found the release when the owner chose "As soon as it's ready". The account is left
// waiting; its switch is planned above, as every account's.
const NIGHT_ASKED = path.join(DATA, 'night-update.json');
const NIGHT_HOUR = /^\d{1,2}$/.test(process.env.FRONT_DOOR_NIGHT_HOUR || '') ? Number(process.env.FRONT_DOOR_NIGHT_HOUR) : nightUpdate.NIGHT_HOUR; // a test's hour
async function downloadAtNight(now = new Date()) {
  if (!ONE_ACCOUNT || !REQUESTS) return;
  const s = updateStatus();
  const installed = { version: s.version, selfBuilt: s.selfBuilt };
  const asked = s.asked || s.update?.state === 'updating';
  // Root's step would switch an account that waits (never two versions behind, ADR 053): not while it waits, or moves.
  const u = ownUpdate(ONE_ACCOUNT);
  const waits = !!u.ready || u.asked || u.last?.state === 'switching';
  const when = u.when;
  let last = null;
  try { last = JSON.parse(fs.readFileSync(NIGHT_ASKED, 'utf8')); } catch { /* never asked */ }
  const may = (hour) => nightUpdate.shouldUpdate({ installed, newest: s.newest, last, asked, waits, when, hour, now: now.getTime(), nightHour: NIGHT_HOUR });
  if (!may(NIGHT_HOUR)) return; // all but the hour: the account is asked for its time zone only when the rest holds
  if (when !== 'ready') {
    const settings = await getFromAccount(ONE_ACCOUNT, '/api/settings');
    if (!may(switchPlan.hourIn(settings?.settings?.quietHours?.timeZone, now.getTime()))) return;
  }
  if (!askForUpdate()) return;
  fs.writeFileSync(NIGHT_ASKED, JSON.stringify({ version: s.newest.version, at: now.toISOString() }));
  const how = when === 'ready' ? '' : ' at night';
  console.log(`[front door] botdot downloads its update${how}: ${s.version} to ${s.newest.version}`);
  audited('update', { detail: `${when === 'ready' ? 'as soon as it is ready' : 'at night'}, by itself` });
}
setInterval(() => downloadAtNight().catch((e) => console.error(`[front door] couldn't download the update: ${e.message}`)), Number(process.env.FRONT_DOOR_NIGHT_EVERY_MS) || 60_000).unref();

// ---------- requests ----------

// Who is asking, for the limits.
const { clientOf } = limits;

const cookiesOf = (req) => String(req.headers.cookie || '').split(/;\s*/).filter(Boolean);
const isSession = (c) => c.startsWith(`${COOKIE}=`);
const sessionOf = (req) => cookiesOf(req).find(isSession)?.slice(COOKIE.length + 1) || null;
// The cookies a botdot server gets: all but the session.
const withoutSession = (req) => cookiesOf(req).filter((c) => !isSession(c)).join('; ');

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}
function html(res, status, text) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'X-Frame-Options': 'DENY',
  });
  res.end(text);
}
// The session's cookie, kept for 400 days (the most a browser keeps), or with no token, cleared.
const sessionCookie = (token) => `${COOKIE}=${token || ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? 34560000 : 0}${ORIGIN.protocol === 'https:' ? '; Secure' : ''}`;

// max: the most bytes kept (BODY_MAX unless said); past it, a 413 with `tooLarge` as its sentence. The rest is read and
// dropped first: a sender whose connection closes while it still sends often never sees the answer, and its app says that
// botdot can't be reached (#2601). One that sends more than DROPPED_MAX past the limit is cut off.
function readJson(req, { max = BODY_MAX, tooLarge = 'Too large' } = {}) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let chunks = [];
    const take = (c) => {
      size += c.length;
      if (size <= max) return chunks.push(c);
      chunks = null;
      req.off('data', take);
      drained(req, DROPPED_MAX).then(() => reject(Object.assign(new Error(tooLarge), { status: 413 }))); // the answer closes the connection
    };
    req.on('data', take);
    req.on('end', () => {
      if (!chunks) return;
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('Not JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

// The challenge a credential answers, taken from the waiting ones: each is used once, right or wrong.
function takeChallenge(credential, kind) {
  let challenge;
  try { challenge = JSON.parse(Buffer.from(String(credential?.response?.clientDataJSON || ''), 'base64url').toString('utf8')).challenge; } catch { return null; }
  const waiting = typeof challenge === 'string' ? challenges.get(challenge) : null;
  if (!waiting) return null;
  challenges.delete(challenge);
  return waiting.kind === kind && waiting.until > Date.now() ? { challenge, ...waiting } : null;
}
function newChallenge(client, entry) {
  const own = [...challenges].filter(([, v]) => v.client === client);
  if (own.length >= CHALLENGES_PER_CLIENT) challenges.delete(own[0][0]);
  if (challenges.size >= CHALLENGES_MAX) challenges.delete(challenges.keys().next().value);
  const challenge = crypto.randomBytes(32).toString('base64url');
  challenges.set(challenge, { ...entry, client, until: Date.now() + CHALLENGE_MS });
  return challenge;
}

// Too many failed tries from this client: answered here, and true.
function slowedDown(req, res, limit = tries, what = 'failed sign-ins') {
  const ms = limit.wait(clientOf(req));
  if (!ms) return false;
  const s = Math.ceil(ms / 1000);
  send(res, 429, { error: `Too many ${what}. Try again in ${s} second${s === 1 ? '' : 's'}.` }, { 'Retry-After': String(s) });
  return true;
}

// ---------- the front door's own routes ----------

// What a page that signs in asks for: { challenge } when it is a native app's browser (the
// Android app's Custom Tab, the desktop app's system browser), which hands the sign-in back, {} for any other, which gets its session's cookie. Null,
// answered here, for a hand-off that is wrong.
function handoffOf(body, res) {
  if (body.handoff === undefined) return {};
  if (!HANDOFF_APPS.includes(body.app) || typeof body.handoff !== 'string' || !HANDOFF_CHALLENGE.test(body.handoff)) {
    send(res, 400, { error: 'Only the botdot apps sign in through the browser.' });
    return null;
  }
  return { challenge: body.handoff };
}
// Only the front door handles the credential. The account receives an equality check (ADR 364).
const pushFingerprint = session => crypto.createHash('sha256').update('botdot-push:' + session).digest('hex');

// The requests that are open for each session: ended with it (#2618), not only refused the next time.
const sessionRequests = openRequests.create();
// A request, or a WebSocket's socket, that `session` of `account` holds open until it closes by itself or the session ends.
function holdOpen(account, session, closable) {
  const forget = sessionRequests.add(account, session, () => closable.destroy());
  closable.on('close', forget);
}

// Removing delivery is best effort. Even if the account is stopped, the
// front door has already ended access to every pending preview.
function endBrowserSession(session) {
  if (!session) return;
  const account = doors.sessionAccount(session, Date.now(), { touch: false });
  doors.endSession(session);
  sessionRequests.endSession(session);
  if (account) void askAccount(account, 'POST', '/api/push/end', { session: pushFingerprint(session) }, 2000);
}

function endAllSessions(account) {
  const count = doors.endAccountSessions(account);
  sessionRequests.endAccount(account);
  endAllPushes(account);
  return count;
}
const endAllPushes = account => void askAccount(account, 'POST', '/api/push/end', { session: null }, 2000);

// `account` is signed in, in `app`: its session's cookie, or for a native app's browser, the code that hands it on.
// A cookie replaces the one this browser had, whose session ends with it (#466: another account, signed in on top).
function signedIn(req, res, status, account, app, handoff, { adminSetup = false } = {}) {
  doors.seen(account);
  if (!handoff.challenge) {
    const before = sessionOf(req);
    if (before) endBrowserSession(before);
    return send(res, status, { ok: true, account }, { 'Set-Cookie': sessionCookie(doors.newSession(account, app, Date.now(), { adminSetup })) });
  }
  if (handoffs.size >= HANDOFFS_MAX) handoffs.delete(handoffs.keys().next().value);
  const code = crypto.randomBytes(32).toString('base64url');
  handoffs.set(code, { account, app, adminSetup, challenge: handoff.challenge, until: Date.now() + HANDOFF_MS });
  return send(res, status, { ok: true, account, code, next: `${APP_CALLBACK}?code=${code}` });
}
// The hand-off that `code` names, taken (each works once, right or wrong), when `verifier` is its secret.
function takeHandoff(code, verifier) {
  const waiting = typeof code === 'string' ? handoffs.get(code) : null;
  if (!waiting) return null;
  handoffs.delete(code);
  if (waiting.until < Date.now() || typeof verifier !== 'string') return null;
  const hash = crypto.createHash('sha256').update(verifier).digest('base64url');
  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(waiting.challenge)) ? waiting : null;
}

const SIGN_UP_CANCELLED = 'This sign-up link was cancelled. Ask for a new one.';
const SIGN_IN_CANCELLED = 'This sign-in link was cancelled. Ask for a new one.';
// The sign-up this token opens: the setup key while the machine has no account (for the account it makes: the one
// account, or a managed machine's first), else an open sign-up link, or on a machine of one account its sign-in link.
function signUpLink(token) {
  const setup = !!SETUP_KEY && !doors.accountCount() && token.length === SETUP_KEY.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(SETUP_KEY));
  if (setup) return { for: SETUP_ACCOUNT, setup: true };
  // One account opens no sign-up link, only a sign-in link for itself, which makes it a new passkey (#985).
  const link = doors.openLink(token);
  return ONE_ACCOUNT && !(link?.signIn && link.for === ONE_ACCOUNT) ? null : link;
}

// The name a sign-up page for the account `account` offers to sign in with: `asked` (the desktop app sends its
// computer's user name) made into a name as the installer makes one of the user who ran it, when nobody has it, else
// the account's own.
function suggestedLogin(asked, account) {
  const made = String(asked || '').toLowerCase().replace(/[_.]/g, '-').replace(/[^a-z0-9-]/g, '').replace(/^[^a-z]+/, '').slice(0, 24);
  return store.ACCOUNT_NAME.test(made) && !doors.loginTaken(made, account) ? made : account;
}

// A passkey that is right, from an address an access block stops: no session (#913). The admin's account is never
// stopped, so that the admin is never shut out of the admin page.
function refusedSignIn(req, res, account) {
  refusalAudited('blocked', clientOf(req), 'no access', account);
  return send(res, 403, { error: BLOCKED, refused: true });
}

// ---------- the terms an owner agrees to (#987) ----------

const NOT_AGREED = 'Tick the box to agree to the Terms and the Privacy policy first.';
// Whether the account's owner must agree to the terms in force before it opens: never when this machine asks for none.
const mustAgree = (account) => !!TERMS && doors.termsOf(account)?.version !== TERMS.version;
function agreedLog(account, version, how) {
  console.log(`[front door] the account ${account} agreed to the terms, version ${version}, ${how}`);
  audited('terms-agreed', { actor: 'front-door', account, detail: `version ${version} · ${how}` });
}
function agreedNow(account, how) {
  doors.agreeToTerms(account, TERMS.version);
  agreedLog(account, TERMS.version, how);
}
// A managed account's answer about Feedback to the developers (#1571): kept with the account and in the audit log.
const FEEDBACK_CHOOSE = "Choose yes or no for Feedback to botdot's developers first.";
const mustAsk = (account) => MANAGED && doors.feedbackAnswerOf(account) === null;
function answerFeedback(account, on, how) {
  doors.setFeedbackAnswer(account, on);
  console.log(`[front door] the account ${account} turned Feedback to the developers ${on ? 'on' : 'off'} ${how}`);
  audited('feedback-developers', { actor: account, account, detail: `${on ? 'on' : 'off'} · ${how}` });
}
// A right passkey for an account that hasn't agreed to these terms or, on a managed machine, hasn't answered about Feedback:
// no session yet, a code that waits for its "I agree" and its answer.
function askAgreement(res, account, app, handoff) {
  if (agreements.size >= HANDOFFS_MAX) agreements.delete(agreements.keys().next().value);
  const code = crypto.randomBytes(32).toString('base64url');
  agreements.set(code, { account, app, handoff, until: Date.now() + AGREEMENT_MS });
  // terms: what to agree to, or null when the version is the one agreed to; feedbackAsk: the owner has yet to answer (#1571).
  return send(res, 200, { ok: false, agreement: code, terms: mustAgree(account) ? { terms: TERMS.terms, privacy: TERMS.privacy, version: TERMS.version } : null, feedbackAsk: mustAsk(account) });
}

async function signInRoutes(req, res, p) {
  // Until the first account is made, nobody can sign in, and only the install's link makes it.
  if (p === '/sign-in' && req.method === 'GET') return html(res, 200, doors.accountCount() ? pages.signIn({ terms: TERMS, ask: MANAGED, demo: !!DEMO_HASH }) : pages.notYet());
  if (p === '/sign-in/options' && req.method === 'POST') {
    if (slowedDown(req, res)) return;
    return send(res, 200, { publicKey: webauthn.requestOptions({ rpId: RP_ID, challenge: newChallenge(clientOf(req), { kind: 'get' }) }) });
  }
  if (p === '/sign-in' && req.method === 'POST') {
    if (slowedDown(req, res)) return;
    const body = await readJson(req);
    if (Object.hasOwn(body, 'demoCode')) {
      const supplied = crypto.createHash('sha256').update(typeof body.demoCode === 'string' ? body.demoCode : '').digest();
      if (!DEMO_HASH || !crypto.timingSafeEqual(supplied, Buffer.from(DEMO_HASH, 'hex')) || doors.isSuspended(ONE_ACCOUNT)) {
        failedTry(tries, clientOf(req), 'sign-ins');
        return send(res, 401, { error: 'That demo code did not sign you in.' });
      }
      const handoff = handoffOf(body, res);
      if (!handoff) return;
      if (shutOut(clientOf(req))) return refusedSignIn(req, res, ONE_ACCOUNT);
      tries.succeeded(clientOf(req));
      if (mustAgree(ONE_ACCOUNT) || mustAsk(ONE_ACCOUNT)) return askAgreement(res, ONE_ACCOUNT, body.app, handoff);
      audited('demo-sign-in', { account: ONE_ACCOUNT });
      return signedIn(req, res, 200, ONE_ACCOUNT, body.app, handoff);
    }
    const { credential, app } = body;
    const handoff = handoffOf(body, res);
    if (!handoff) return;
    const waiting = takeChallenge(credential, 'get');
    const key = doors.passkey(credential?.id);
    let count = null;
    if (waiting && key) {
      try { count = webauthn.verifyAssertion(credential, key, { rpId: RP_ID, origin: ORIGINS, challenge: waiting.challenge }); } catch { count = null; }
    }
    if (count === null) {
      failedTry(tries, clientOf(req), 'sign-ins');
      return send(res, 401, { error: "That passkey didn't sign you in." });
    }
    tries.succeeded(clientOf(req));
    doors.counted(credential.id, count);
    if (key.account !== ADMIN && shutOut(clientOf(req))) return refusedSignIn(req, res, key.account);
    if (mustAgree(key.account) || mustAsk(key.account)) return askAgreement(res, key.account, app, handoff);
    return signedIn(req, res, 200, key.account, app, handoff);
  }
  // The owner agreed to the terms that changed since their last agreement (#987): the sign-in it waited for goes on.
  if (p === '/sign-in/agree' && req.method === 'POST') {
    if (slowedDown(req, res)) return;
    const { agreement, agree, feedback } = (await readJson(req)) || {};
    const waiting = typeof agreement === 'string' ? agreements.get(agreement) : null;
    if (!waiting || waiting.until < Date.now()) {
      if (waiting) agreements.delete(agreement);
      failedTry(tries, clientOf(req), 'sign-ins');
      return send(res, 401, { error: 'That sign-in has ended. Sign in again.' });
    }
    if (mustAgree(waiting.account) && agree !== true) return send(res, 400, { error: NOT_AGREED });
    if (mustAsk(waiting.account) && typeof feedback !== 'boolean') return send(res, 400, { error: FEEDBACK_CHOOSE });
    agreements.delete(agreement);
    if (!doors.accountExists(waiting.account)) return send(res, 401, { error: 'That sign-in has ended. Sign in again.' });
    if (mustAgree(waiting.account)) agreedNow(waiting.account, 'at sign-in');
    if (mustAsk(waiting.account)) answerFeedback(waiting.account, feedback, 'at sign-in');
    return signedIn(req, res, 200, waiting.account, waiting.app, waiting.handoff);
  }
  // A native app, back from the browser with the code and the secret it kept: its own session.
  if (p === '/sign-in/handoff' && req.method === 'POST') {
    if (slowedDown(req, res)) return;
    const { code, verifier } = await readJson(req);
    const waiting = takeHandoff(code, verifier);
    if (!waiting) {
      failedTry(tries, clientOf(req), 'sign-ins');
      return send(res, 401, { error: "That sign-in didn't come from this app. Sign in again." });
    }
    tries.succeeded(clientOf(req));
    if (waiting.account !== ADMIN && shutOut(clientOf(req))) return refusedSignIn(req, res, waiting.account);
    return send(res, 200, { ok: true, account: waiting.account }, { 'Set-Cookie': sessionCookie(doors.newSession(waiting.account, waiting.app, Date.now(), { adminSetup: waiting.adminSetup })) });
  }
  if (p === '/sign-out' && req.method === 'POST') {
    endBrowserSession(sessionOf(req));
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(null) });
  }
  // "Sign out everywhere" (Settings, on the web page and in the apps): every session of this session's account ends,
  // this one too. Only the person signed in reaches it: no botdot server, and so no Chief or bot, ever sees a session.
  if (p === '/sign-out-everywhere' && req.method === 'POST') {
    const account = doors.sessionAccount(sessionOf(req));
    if (!account) return send(res, 401, { error: 'Sign in first.', signIn: '/sign-in' });
    // The review demo's code is shared by every store reviewer: one of them must not sign the others out.
    if (doors.isDemo(account)) return send(res, 403, { error: DEMO_KEPT_SIGNED_IN });
    const ended = endAllSessions(account);
    console.log(`[front door] account ${account} signed out everywhere (${ended} session${ended === 1 ? '' : 's'})`);
    return send(res, 200, { ok: true, ended }, { 'Set-Cookie': sessionCookie(null) });
  }
  // "Delete account" in Settings (#1307): the owner signed in deletes their own account, the same way the admin does,
  // after typing its name. Only the person signed in reaches it: no botdot server, and so no Chief or bot. The session
  // is gone with the account, and the cookie is cleared.
  if (p === '/front-door/delete-account' && req.method === 'POST') {
    const account = doors.sessionAccount(sessionOf(req));
    if (!account) { req.resume(); return send(res, 401, { error: 'Sign in first.', signIn: '/sign-in' }); }
    const body = (await readJson(req)) || {};
    if (account === ADMIN) return send(res, 409, { error: `${account} is the admin's account: it can't be deleted here. The machine is removed by its admin instead.` });
    if (!deletesItself(account) && !asksDeletion(account)) return send(res, 404, { error: 'Not found' });
    if (body.name !== account) return send(res, 400, { error: `Type your account's name, ${account}, to delete it.` });
    // The review demo goes through the whole form, but is neither suspended nor erased: the next reviewer still gets in.
    if (doors.isDemo(account)) {
      console.log(`[front door] the review demo ${account} was asked to delete itself; it is a demo and is kept`);
      return send(res, 200, { ok: true, demo: true, said: DEMO_NOT_DELETED });
    }
    if (asksDeletion(account)) return askDeletion(res, account, body);
    const boatGone = await eraseAccount(account, account);
    return send(res, 200, { ok: true, deleted: '/front-door/deleted', ...(boatGone?.failed ? { boat: boatGone.text } : {}) }, { 'Set-Cookie': sessionCookie(null) });
  }
  // What a deleted account's browser sees after "Delete account" (#1307): no session is needed.
  if (p === '/front-door/deleted' && req.method === 'GET') return html(res, 200, pages.deleted());
  // What it sees after asking for a managed machine's account to be deleted (#1313).
  if (p === '/front-door/deleting' && req.method === 'GET') return html(res, 200, pages.deleting());
  // What the web page and the Android app ask of their session: whether it is the admin's, which then shows the way
  // to /admin, and whether Feedback goes anywhere (#216): to the admin page, which a machine of one account has not.
  if (p === '/front-door/session' && req.method === 'GET') {
    const session = doors.sessionRecord(sessionOf(req));
    if (!session) return send(res, 401, { error: 'Sign in first.', signIn: '/sign-in' });
    const { account } = session;
    const admin = !ONE_ACCOUNT && !!ADMIN && account === ADMIN;
    const sendsFeedbackTo = feedbackTo(account), sendsFeedback = sendsFeedbackTo !== null;
    // feedbackScreenshots (#223): Feedback takes screenshots too; an older front door leaves it out, and the apps add none.
    // updates (ADR 053): this account's owner chooses when it switches to a new version (/front-door/update).
    // updateAvailable (#2668): the admin's alone, true while the machine is behind the newest release: a dot on Admin.
    // account: whose session it is; rooms (ADR 060): the admin turned shared rooms on (/front-door/rooms); roomLinks
    // (ADR 068): a room's maker makes an invite link, and opening one joins.
    // roomUnread (#2292): rooms carry unread and firstUnread for the session, and POST /front-door/rooms/:id/read marks one read.
    // roomMembers (ADR 365): a room's maker takes a person out, and a leaving maker hands the room on.
    // deleteAccount (#1307): its owner may delete it in Settings (POST /front-door/delete-account). deleteAccountPage
    // (#1312): where an older managed front door's owner started deleting it, a page of botdot.app; null now, since
    // a managed machine's owner asks for it in Settings (#1313), told so by deletionRequest.
    // subscriptionPage (ADR 234): the billing page the fleet console names for this account; null elsewhere.
    return send(res, 200, { account, admin, ...(admin && session.adminSetup ? { adminSetup: true } : {}), ...(admin ? { updateAvailable: newVersion.behind(updateStatus()) } : {}), deleteAccount: deletesItself(account) || asksDeletion(account), deletionRequest: asksDeletion(account), deleteAccountPage: null, subscriptionPage: subscriptionLib.page(SUBSCRIPTION, account), feedback: sendsFeedback, feedbackTo: sendsFeedbackTo, feedbackScreenshots: sendsFeedback, feedbackReports: feedbackReports(account), ...(MANAGED ? { feedbackAsk: doors.feedbackAnswerOf(account) === null } : {}), updates: plansSwitches(), rooms: roomsOn(), roomLinks: roomsOn(), roomUnread: roomsOn(), roomMembers: roomsOn() });
  }
  // When this account switches to a new version (ADR 053): its owner's "Update automatically", and "Update now" for a
  // version the admin installed. Only the owner signed in reaches it, never a botdot server.
  if (p === '/front-door/update' || p === '/front-door/update/now' || p === '/front-door/update/notes') {
    const account = doors.sessionAccount(sessionOf(req));
    if (!account) return send(res, 401, { error: 'Sign in first.', signIn: '/sign-in' });
    if (!plansSwitches()) return send(res, 404, { error: 'Not found' });
    if (req.method === 'GET' && p === '/front-door/update') {
      await switchDue({ only: account, quick: true });
      // busy (#1690): the account's own idle answer, `!idle`, so that "Now" asks first only when work would stop; none when
      // it can't be asked, or nothing is there to switch to.
      const u = ownUpdate(account);
      const busy = u.canUpdate ? await busyOf(account) : null;
      return send(res, 200, busy === null ? u : { ...u, busy });
    }
    // What's new in the version it waits for (#303): none while nothing waits.
    if (p === '/front-door/update/notes') return req.method === 'GET' ? send(res, 200, { entries: await pendingNotes(account) }) : send(res, 404, { error: 'Not found' });
    if (req.method !== 'POST') return send(res, 404, { error: 'Not found' });
    if (doors.isSuspended(account)) { req.resume(); return send(res, 503, { error: PAUSED, paused: true }); }
    const body = (await readJson(req)) || {};
    if (p === '/front-door/update') {
      // "Tonight" (#1689, the card's button of #1690): for the version that waits, as "at night, when idle". With `when` too,
      // the choice of `when` is made first.
      if (body.plan !== undefined && body.plan !== 'night') return send(res, 400, { error: 'plan is night.' });
      if (body.plan === 'night' && !ownUpdate(account).ready) return send(res, 409, { error: 'There is no new version to switch to.' });
      // `when`, or the old `autoUpdate` (true is `night`, false is `manual`): `when` wins when both come.
      const when = body.when !== undefined ? body.when : body.autoUpdate === true ? 'night' : body.autoUpdate === false ? 'manual' : undefined;
      if (when !== undefined || body.plan === undefined) {
        doors.setUpdateWhen(account, when);
        console.log(`[front door] the account ${account} chose to update ${when}`);
      }
      const ready = ownUpdate(account).ready;
      if (body.plan === 'night' && ready) {
        doors.setUpdatePlan(account, planKey(ready), 'night');
        console.log(`[front door] the account ${account} chose to switch to the new version tonight`);
      }
      tellAccountUpdate(account, { again: true }); // its card says what it is now (#1690)
      return send(res, 200, ownUpdate(account));
    }
    if (!ownUpdate(account).canUpdate) return send(res, 409, { error: 'There is no new version to switch to.' });
    askSwitch(account);
    console.log(`[front door] the account ${account} asked to switch to the new version now`);
    tellAccountUpdate(account, { again: true }); // its card says it moves
    return send(res, 202, ownUpdate(account));
  }
  // A managed machine's owner answers "Send Feedback to botdot's developers?" for their own account (#1571, ADR 259): asked
  // once at sign-in beside the terms, and changed here from Settings. Only the owner signed in, never a botdot server.
  if (p === '/front-door/feedback-to-developers' && req.method === 'POST') {
    const account = doors.sessionAccount(sessionOf(req));
    if (!account) { req.resume(); return send(res, 401, { error: 'Sign in first.', signIn: '/sign-in' }); }
    if (!MANAGED) { req.resume(); return send(res, 404, { error: 'Not found' }); }
    if (req.headers['x-bot-dot'] !== '1') { req.resume(); return send(res, 403, { error: 'Missing X-Bot-Dot header' }); }
    const { on } = (await readJson(req)) || {};
    if (typeof on !== 'boolean') return send(res, 400, { error: FEEDBACK_CHOOSE });
    answerFeedback(account, on, 'in Settings');
    return send(res, 200, { ok: true, on });
  }
  // Feedback (#216): a bug or a feature request, kept here for the admin page. Only the owner signed in sends it, from
  // the web page or the phone apps; it never reaches a botdot server. Beside the text and the screenshots the owner added
  // (#223, checked by the store) it holds the account, the time, the app and the version, which the form says.
  if (p === '/front-door/feedback' && req.method === 'POST') {
    const session = sessionOf(req);
    const account = doors.sessionAccount(session);
    if (!account) return send(res, 401, { error: 'Sign in first.', signIn: '/sign-in' });
    if (!feedbackTo(account)) return send(res, 404, { error: 'Not found' });
    if (doors.isSuspended(account)) { req.resume(); return send(res, 503, { error: PAUSED, paused: true }); }
    // A managed machine whose console has been away long enough that 100 reports wait for it (ADR 164).
    if (outbox?.full()) { req.resume(); return send(res, 503, { error: FEEDBACK_WAITS }); }
    const { kind, text, screenshots, feedbackTo: shown } = (await readJson(req, { max: FEEDBACK_BODY_MAX, tooLarge: FEEDBACK_TOO_LARGE })) || {};
    // Where it goes is read once the whole report is here: the switch may have been turned while it was written or sent.
    // `feedbackTo` is the reader the form named. Another one now: nothing is kept or sent, and the form says who reads it
    // before the owner sends it again. An older app doesn't say what it showed, and its report goes where Feedback goes.
    const to = feedbackTo(account);
    if (!to) return send(res, 404, { error: 'Not found' });
    if (shown !== undefined && shown !== to) return send(res, 409, { error: FEEDBACK_MOVED[to], feedbackTo: to });
    const report = doors.addFeedback({ account, kind, text, screenshots, app: doors.sessionApp(session), version: short(readStatus('version.json')?.version), to: MANAGED ? null : to });
    // On a managed machine a report is kept only with its file in the outbox, so the console never misses one the
    // owner was told went (ADR 164).
    if (outbox) {
      try {
        outbox.put(report, (report.screenshots || []).map((_, n) => doors.feedbackScreenshot(report.id, n)).filter(Boolean));
      } catch (e) {
        console.error(`[front door] couldn't put the feedback of ${account} in the outbox: ${e.message}`);
        doors.deleteFeedback(report.id);
        return send(res, 503, { error: FEEDBACK_WAITS });
      }
    }
    console.log(`[front door] the account ${account} sent feedback (${report.kind}, ${report.text.length} characters, ${report.screenshots?.length || 0} screenshots)${to === 'developers' ? ' to the developers' : ''}`);
    // To the developers: the report waits on the machine and goes on its own, so a relay that is down never holds Send.
    if (to === 'developers' && !MANAGED) flushFeedback();
    return send(res, 201, { ok: true, id: report.id });
  }
  // My reports (#1568): the session's own account's reports sent to the developers, newest first, with the status the relay
  // last gave. Never another account's, and not the reports an admin page holds.
  if (p === '/front-door/feedback' && req.method === 'GET') {
    const account = doors.sessionAccount(sessionOf(req));
    if (!account) return send(res, 401, { error: 'Sign in first.', signIn: '/sign-in' });
    if (!feedbackReports(account)) return send(res, 404, { error: 'Not found' });
    const reports = doors.listOwnFeedback(account);
    // A fixed report is `fixed: true` once this account runs the fix (#1569): its botdot server ships the What's new note
    // that names the fix, or a newer one (note ids sort by date; whatsNew.ships reads ids from before the notes got
    // their merge dates), as its /api/version says now, so an account that
    // postponed its update gets it only after it switches. A fixed report with no such note, or one the server can't say
    // anything about, is not.
    const named = reports.filter((r) => r.status === 'fixed' && r.fixedIn);
    if (named.length) {
      const newest = (await getFromAccount(account, '/api/version'))?.whatsNew;
      if (typeof newest === 'string' && newest.length <= 120) for (const r of named) if (whatsNew.ships(newest, r.fixedIn)) r.fixed = true;
    }
    return send(res, 200, { reports });
  }
  // The owner closed the notice that a report was fixed (#1569): kept for the account, so no app of it shows it again.
  const closed = p.match(/^\/front-door\/feedback\/([0-9a-f]{32})\/fixed-seen$/);
  if (closed && req.method === 'POST') {
    const account = doors.sessionAccount(sessionOf(req));
    if (!account) return send(res, 401, { error: 'Sign in first.', signIn: '/sign-in' });
    if (!feedbackReports(account)) { req.resume(); return send(res, 404, { error: 'Not found' }); }
    req.resume();
    doors.feedbackFixedSeen(account, closed[1]);
    return send(res, 200, { ok: true });
  }
  if (p === '/front-door/rooms' || p.startsWith('/front-door/rooms/')) return roomRoutes(req, res, p);
  const m = p.match(/^\/sign-up\/([A-Za-z0-9_-]{1,100})(\/options)?$/);
  if (!m) return false;
  const [, token, options] = m;
  if (slowedDown(req, res)) return;
  const link = signUpLink(token);
  if (!link) {
    failedTry(tries, clientOf(req), 'sign-up links');
    // A link revoked before it was used says so (#1279); used, ended and unknown ones say the same as ever.
    const revoked = doors.revokedLink(token);
    if (revoked && !(ONE_ACCOUNT && !revoked.signIn)) {
      const said = revoked.signIn ? SIGN_IN_CANCELLED : SIGN_UP_CANCELLED;
      return req.method === 'GET' ? html(res, 410, pages.refused(said)) : send(res, 410, { error: said });
    }
    if (req.method === 'GET') return html(res, 410, pages.ended());
    return send(res, 410, { error: 'This sign-up link was used or has ended.' });
  }
  // The admin's sign-in link: a new passkey for an account that exists.
  const signIn = !!link.signIn;
  // A full machine makes no account (#912): the link stays open for later, and the admin's install link always works.
  if (!signIn && !link.setup && !ONE_ACCOUNT && link.for !== ADMIN) {
    if (signUpRefused(req, res, link)) return;
    const c = capacityNow();
    if (c.full) return refusedFull(req, res, token, link, c);
  }
  if (req.method === 'GET' && !options) {
    if (signIn) return html(res, 200, pages.newPasskey({ name: link.for, login: doors.loginOf(link.for), terms: mustAgree(link.for) ? TERMS : null, ask: mustAsk(link.for) }));
    return html(res, 200, pages.signUp({ name: link.for, login: link.for ? suggestedLogin(new URL(req.url, 'http://x').searchParams.get('name'), link.for) : null, terms: TERMS, ask: MANAGED }));
  }
  if (req.method !== 'POST') return false;
  const body = await readJson(req);
  // One account: its own name, whatever the page sent.
  const name = ONE_ACCOUNT || (typeof body.name === 'string' ? body.name.trim() : '');
  if (!store.ACCOUNT_NAME.test(name)) return send(res, 400, { error: store.NAME_RULE });
  if (link.for && name !== link.for) return send(res, 400, { error: `This ${signIn ? 'sign-in' : 'sign-up'} link is for the account ${link.for}.` });
  if (signIn && !doors.accountExists(name)) return send(res, 410, { error: 'This sign-in link was used or has ended.' });
  if (!signIn && (doors.accountExists(name) || doors.loginTaken(name) || stillErasing(name))) return send(res, 409, { error: 'That name is taken.' });
  // The name the passkey signs in with: an account the link names takes the one its owner chose, else its own.
  const login = signIn ? doors.loginOf(name) : link.for && typeof body.login === 'string' && body.login.trim() ? body.login.trim() : name;
  if (!store.ACCOUNT_NAME.test(login)) return send(res, 400, { error: store.NAME_RULE });
  if (!signIn && login !== name && doors.loginTaken(login, name)) return send(res, 409, { error: 'That name is taken.' });
  // No passkey before the box is ticked (#987): a sign-up, or a new passkey for an account that hasn't agreed to these.
  const agreeing = signIn ? mustAgree(name) : !!TERMS;
  if (agreeing && body.agree !== true) return send(res, 400, { error: NOT_AGREED });
  if (options) {
    const userId = signIn ? doors.userIdOf(name) : crypto.randomBytes(16).toString('base64url');
    const challenge = newChallenge(clientOf(req), { kind: 'create', token, name, login, userId });
    return send(res, 200, { publicKey: webauthn.creationOptions({ rpId: RP_ID, challenge, userId, name: login }) });
  }
  const handoff = handoffOf(body, res);
  if (!handoff) return;
  const waiting = takeChallenge(body.credential, 'create');
  if (!waiting || waiting.token !== token || waiting.name !== name || waiting.login !== login) return send(res, 400, { error: 'That passkey was not made for this sign-up. Try again.' });
  let key;
  try { key = webauthn.verifyRegistration(body.credential, { rpId: RP_ID, origin: ORIGIN.origin, challenge: waiting.challenge }); } catch {
    return send(res, 400, { error: 'That passkey could not be checked. Try again.' });
  }
  try {
    if (signIn) doors.addPasskey({ token, name, passkey: key });
    else if (link.setup) doors.createOnlyAccount({ name, login, userId: waiting.userId, passkey: key, terms: TERMS?.version });
    else doors.createAccount({ token, name, login, userId: waiting.userId, passkey: key, terms: TERMS?.version });
  } catch (e) {
    if (e.status) return send(res, e.status, { error: e.message });
    throw e;
  }
  tries.succeeded(clientOf(req));
  if (signIn) {
    sessionRequests.endAccount(name); // addPasskey ended every session of the account
    endAllPushes(name);
    console.log(`[front door] the account ${name} has a new passkey, from the admin's sign-in link; its other sessions ended`);
    audited('passkey-added', { actor: 'front-door', account: name, detail: "from the admin's sign-in link" });
    if (agreeing) agreedNow(name, "with the admin's sign-in link");
    if (mustAsk(name) && typeof body.feedback === 'boolean') answerFeedback(name, body.feedback, "with the console's sign-in link");
    return signedIn(req, res, 201, name, body.app, handoff);
  }
  if (!link.setup && !ONE_ACCOUNT && name !== ADMIN && !blockRules.local(clientOf(req))) doors.countSignUp(blockRules.limitKey(clientOf(req)));
  console.log(`[front door] account ${name} was made ${link.setup ? 'with the setup key' : 'from a sign-up link'}`);
  audited('account-made', { actor: 'front-door', account: name, detail: link.setup ? 'with the setup key' : 'from a sign-up link' });
  if (TERMS) agreedLog(name, TERMS.version, 'at sign-up');
  if (MANAGED && typeof body.feedback === 'boolean') answerFeedback(name, body.feedback, 'at sign-up');
  askForAccount(name);
  // Only the session that created the admin gets Setup's shortcuts. A replacement passkey signs in above.
  return signedIn(req, res, 201, name, body.app, handoff, { adminSetup: !ONE_ACCOUNT && name === ADMIN });
}

// How many more accounts this machine takes (#912): { room, max, accounts, full }. room: accounts that still fit its
// measured RAM and disk (lib/front-door/capacity.js), null while nothing is measured; full: a sign-up link makes no account now.
// On a managed machine room is counted by shares (ADR 154): what the machine has against the shares its accounts hold.
function capacityNow() {
  const room = MANAGED ? capacity.roomByShares(load.machine(), doors.listAccounts().map((a) => a.share), doors.defaultShare()) : capacity.room(load.machine());
  const c = { room, max: doors.maxAccounts(), accounts: doors.accountCount() };
  return { ...c, full: capacity.full(c) };
}
const FULL = 'This machine is full. Your link still works: try it again later.';
// A sign-up a full machine refused, kept in the audit log once an hour for each link: a page opened again and again
// writes one entry.
const refusedAt = new Map(); // the link's token's SHA-256 → when it was last kept
function refusedFull(req, res, token, link, c) {
  const id = crypto.createHash('sha256').update(token).digest('hex');
  const now = Date.now();
  for (const [k, t] of refusedAt) if (now - t > 3600_000) refusedAt.delete(k);
  if (!refusedAt.has(id)) {
    refusedAt.set(id, now);
    const why = c.room === 0 ? 'no room on the machine' : `the maximum of ${c.max} account${c.max === 1 ? '' : 's'}`;
    console.log(`[front door] a sign-up link made no account: ${why}`);
    audited('sign-up-refused', { actor: 'front-door', account: link.for, detail: why });
  }
  if (req.method === 'GET') return html(res, 409, pages.full());
  req.resume();
  return send(res, 409, { error: FULL, full: true });
}

// ---------- blocked addresses (#913) ----------

// The admin's blocks and the daily limit of new accounts per address (lib/front-door/blocks.js). A blocked person is
// told plainly, never the block's note or range. A refusal is an audit entry once an hour for each address and kind:
// a page and its files asked again and again write one.
const BLOCKED = "You can't reach this machine from here.";
const NO_SIGN_UP = 'This machine takes no new accounts from here.';
const LIMITED = 'Too many new accounts from here today. Try again tomorrow.';
const refusalAt = new Map(); // `${action} ${client}` → when it was last kept
function refusalAudited(action, client, detail, account) {
  const key = `${action} ${client}`;
  const now = Date.now();
  for (const [k, t] of refusalAt) if (now - t > 3600_000) refusalAt.delete(k);
  if (refusalAt.has(key)) return;
  refusalAt.set(key, now);
  console.log(`[front door] refused ${client}: ${detail}`);
  audited(action, { actor: 'front-door', account, detail: `${client} · ${detail}` });
}
// The live access block that stops this client, or null. None on a machine of one account, which has no admin page.
const shutOut = (client) => (ONE_ACCOUNT ? null : blockRules.blocking(doors.blocks(), client, 'access'));
// What a client an access block stops may still reach: signing in, which lets the admin's account alone through.
const OPEN_TO_BLOCKED = new Set(['/sign-in', '/sign-in/options', '/sign-in/handoff', '/front-door/passkey.js']);
function refused(req, res, status, text, headers = {}) {
  req.resume();
  if (req.method === 'GET' && !new URL(req.url, ORIGIN.origin).pathname.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    return html(res, status, pages.refused(text));
  }
  return send(res, status, { error: text, refused: true }, headers);
}
// Whether a sign-up from this client is refused (answered here, and true): a block, or the daily limit reached.
function signUpRefused(req, res, link) {
  const client = clientOf(req);
  const block = blockRules.blocking(doors.blocks(), client, 'sign-up');
  if (block) {
    refusalAudited('blocked', client, block.level === 'access' ? 'no access' : 'no sign-up', link.for);
    refused(req, res, 403, NO_SIGN_UP);
    return true;
  }
  if (blockRules.local(client)) return false;
  const made = doors.signUpsFrom(blockRules.limitKey(client));
  const limit = doors.signUpLimit();
  if (made.length < limit) return false;
  refusalAudited('sign-up-limited', client, `${made.length} account${made.length === 1 ? '' : 's'} in a day`, link.for);
  const wait = Math.max(1, Math.ceil((Date.parse(made[made.length - limit]) + blockRules.DAY - Date.now()) / 1000));
  refused(req, res, 429, LIMITED, { 'Retry-After': String(wait) });
  return true;
}
// The blocks and the limit as the admin page reads them; address: the admin's own, as the front door sees it.
const blocksNow = (req) => ({ blocks: doors.blocks(), limit: doors.signUpLimit(), address: clientOf(req) });
const blockText = (b) => `${b.cidr} · ${b.level === 'access' ? 'no access' : 'no sign-up'} · ${b.until ? `until ${utc(b.until)}` : 'until removed'}${b.note ? ` · ${b.note}` : ''}`;

// ---------- shared rooms ----------

// Shared rooms (ADR 060): people of several accounts and their bots in one chat, kept here, the one shared piece. Only
// a signed-in member reaches a room; every name of an account is a session's or the admin's. A bot gets a turn
// through its own account's botdot server (lib/front-door/room-turns.js), which is the last word on it. A room's text
// never reaches an account but in a turn of a bot it names, and comes back as a reply's plain text.

// x-bot-dot: a botdot server takes no write without it (as from a page of its own).
const ROOM_HEADERS = (account) => ({ 'x-botdot-account': account, 'x-botdot-room': '1', 'x-bot-dot': '1' });
const ROOM_ANSWER_MAX = 256 * 1024;
// One request to an account's botdot server, from the front door itself: { status, data }, status 0 when it could
// not be reached in time. A suspended or deleted account is not asked.
// whileSuspended: the account's server is asked though the account is suspended (its deletion was just asked for, and
// root's step hasn't stopped its server yet: eraseBoat).
function askAccount(account, method, to, body, timeoutMs, answerMax = ROOM_ANSWER_MAX, { whileSuspended = false, signal = null } = {}) {
  if (!doors.accountExists(account) || (doors.isSuspended(account) && !whileSuspended)) return Promise.resolve({ status: 0, data: null });
  if (signal?.aborted) return Promise.resolve({ status: 0, data: null });
  return new Promise((resolve) => {
    const text = body === null || body === undefined ? null : JSON.stringify(body);
    const headers = { ...ROOM_HEADERS(account), ...(text ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } : {}) };
    const up = http.request({ agent: ONE_ANSWER, socketPath: socketOf(account), method, path: to, headers, timeout: timeoutMs }, (answer) => {
      const chunks = [];
      let size = 0;
      answer.on('data', (c) => { size += c.length; if (size > answerMax) { up.destroy(); resolve({ status: 0, data: null }); } else chunks.push(c); });
      answer.on('end', () => {
        let data = null;
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not JSON */ }
        resolve({ status: answer.statusCode, data });
      });
      answer.on('error', () => resolve({ status: 0, data: null }));
    });
    up.on('timeout', () => up.destroy());
    up.on('error', () => resolve({ status: 0, data: null }));
    // Aborted (a Stop in a room, #2294): the request is cut, and the account sees it gone.
    if (signal) {
      const cut = () => { up.destroy(); resolve({ status: 0, data: null }); };
      signal.addEventListener('abort', cut, { once: true });
      up.on('close', () => signal.removeEventListener('abort', cut));
    }
    up.end(text || undefined);
  });
}

// The group router the admin chose (#513): handed to every account's botdot server on a change and every minute, so
// that one that started again has it back (it keeps it in memory alone). Haiku meanwhile. A managed machine of one
// account has it too: the fleet console sets its key (ADR 162).
const groupRouter = ONE_ACCOUNT && !MANAGED ? null : groupRouterStore.open(DATA);
function handRouter() {
  if (!groupRouter) return;
  const body = groupRouter.forAccounts();
  for (const { name } of doors.listAccounts()) askAccount(name, 'POST', '/api/group-router', body, 5000);
}
// The admin's boat.dev key (#529): handed the same way, on a change and, while one is set, every minute. A removed
// key is handed every minute too to each account that gave no answer yet; after that there is nothing to hand: an account starts
// with none.
const boat = ONE_ACCOUNT ? null : boatStore.open(DATA);
let boatRemovedFrom = new Set(); // the accounts that still had the key when it was removed
function handBoat(changed = false) {
  if (!boat) return;
  const body = boat.forAccounts();
  const names = doors.listAccounts().map((a) => a.name);
  if (changed) boatRemovedFrom = new Set(body.key ? [] : names);
  for (const name of body.key ? names : [...boatRemovedFrom]) {
    askAccount(name, 'POST', '/api/boat', body, 5000).then((r) => { if (!body.key && (r.status || !doors.accountExists(name))) boatRemovedFrom.delete(name); });
  }
}
// The off-site backup (#1017): root's step says how its runs went in status/offsite.json (#1016); a machine without one
// has none, or says state off, and nothing is said of it. It is late when its last run failed, or its last good one
// (before any, the first run's start) is older than OFFSITE_LATE_MS. The admin's /admin shows it, and their account is
// told once when it turns late and once when it works again (POST /api/backups/machine), the account holding what it
// is told through quiet hours. A managed machine has no admin: the fleet console's agent reads the status file itself.
const OFFSITE_LATE_MS = Number(process.env.FRONT_DOOR_OFFSITE_LATE_MS) || 26 * 3600_000;
function offsiteStatus(now = Date.now()) {
  const s = readStatus('offsite.json');
  if (!s || !['backing-up', 'done', 'failed'].includes(s.state)) return null;
  const lastSuccess = when(s.lastSuccess);
  const since = lastSuccess || when(s.started) || when(s.at);
  const failed = s.state === 'failed';
  // The weekly check (#1018) as the last run said it, and the last restore test (`install.sh --restore-test`), whose
  // failure is late too until one passes.
  const check = s.check && typeof s.check === 'object' && when(s.check.at)
    ? { at: when(s.check.at), subset: /^\d{1,2}\/\d{1,2}$/.test(s.check.subset) ? s.check.subset : null, ok: s.check.ok === true, ...(s.check.ok === true ? {} : { error: line(s.check.error, 200) }) } : null;
  const t = readStatus('restore-test.json');
  const restoreTest = t && ['testing', 'passed', 'failed', 'refused'].includes(t.state) && when(t.at)
    ? { state: t.state, at: when(t.at), account: store.ACCOUNT_NAME.test(t.account) ? t.account : null,
      ...(Number.isInteger(t.bots) ? { bots: t.bots } : {}), ...(['failed', 'refused'].includes(t.state) ? { error: line(t.error, 300) } : {}) } : null;
  return { state: s.state, at: when(s.at), lastSuccess, ...(failed ? { error: line(s.error, 300) } : {}), check, restoreTest,
    late: failed || restoreTest?.state === 'failed' || !since || now - Date.parse(since) > OFFSITE_LATE_MS };
}
// The off-site backup set up from the admin page (ADR 161): the front door makes the Storage Box's sub-account
// (lib/front-door/storage-box.js) and asks root's step with OFFSITE-SET (its lines: the repository's address, an empty
// line where root alone may give the repository's password, and the sub-account's password once); root puts this
// machine's key on it and opens the repository, says setting-up in status/offsite.json, then off with setup and the
// error when it fails, and leaves the repository's new password in OFFSITE_PASSWORD, which the admin page shows until
// the admin says it is saved. OFFSITE asks for a run now.
const OFFSITE_SET = 'OFFSITE-SET';
const OFFSITE_NOW = 'OFFSITE';
const OFFSITE_PASSWORD = path.join(DATA, 'offsite-password.json');
// The number of latest backups the repository keeps, as the admin set it, read by root's step's forget; none: 7 days,
// 4 weeks and 3 months (ADR 157).
const OFFSITE_KEEP = path.join(DATA, 'offsite-keep.json');
function offsiteKeep() {
  try { const n = JSON.parse(fs.readFileSync(OFFSITE_KEEP, 'utf8')).last; return Number.isInteger(n) && n >= 1 && n <= 99 ? n : null; } catch { return null; }
}
const requested = (name) => !!REQUESTS && fs.existsSync(path.join(REQUESTS, name));
function offsiteSetup() {
  const s = readStatus('offsite.json');
  let password = null;
  try {
    const j = JSON.parse(fs.readFileSync(OFFSITE_PASSWORD, 'utf8'));
    if (typeof j?.password === 'string' && /^[\x21-\x7e]{8,200}$/.test(j.password)) password = j.password;
  } catch { /* none waits */ }
  return {
    can: !!REQUESTS,
    busy: requested(OFFSITE_SET) || s?.state === 'setting-up',
    now: requested(OFFSITE_NOW),
    error: s?.state === 'off' && s.setup === true ? line(s.error, 300) : null,
    password,
    keep: offsiteKeep(),
  };
}
async function connectStorageBox(token, box) {
  const boxes = await storageBox.boxes(token);
  if (!boxes.length) throw new storageBox.HetznerError('This project has no Storage Box.', 400);
  const chosen = boxes.length === 1 ? boxes[0] : boxes.find((b) => b.id === box);
  if (!chosen) return { boxes };
  const name = storageBox.subaccountName(ORIGIN.hostname);
  const sub = await storageBox.subaccount(token, chosen.id, name, /^[0-9a-f]{8}$/.test(process.env.BOT_DOT_INSTANCE || '') ? process.env.BOT_DOT_INSTANCE : '');
  const repo = `sftp://${sub.username}@${sub.server}:23/botdot`;
  fs.writeFileSync(path.join(REQUESTS, OFFSITE_SET), `${repo}\n\n${sub.password}\n`, { mode: 0o640 });
  console.log(`[front door] the admin connected the Storage Box ${chosen.name}: ${sub.username}`);
  audited('offsite-connected', { detail: `${chosen.name} · ${sub.username}` });
  return { repo };
}
const OFFSITE_TOLD = path.join(DATA, 'offsite-told.json'); // { late }: what the admin's account was last told
function tellOffsite() {
  const o = ADMIN && !ONE_ACCOUNT ? offsiteStatus() : null;
  if (!o) return;
  let told = false;
  try { told = JSON.parse(fs.readFileSync(OFFSITE_TOLD, 'utf8')).late === true; } catch { /* never told */ }
  if (o.late === told) return;
  const error = o.error || (o.restoreTest?.state === 'failed' ? `the restore test of ${o.restoreTest.account} failed: ${o.restoreTest.error}` : null);
  askAccount(ADMIN, 'POST', '/api/backups/machine', { late: o.late, lastSuccess: o.lastSuccess, error }, 10_000).then((r) => {
    if (r.status !== 200) return; // told again at the next look
    fs.writeFileSync(OFFSITE_TOLD, JSON.stringify({ late: o.late, at: new Date().toISOString() }), { mode: 0o600 });
  });
}
// A new version the machine doesn't run yet (#2668), told to the admin's account alone: what is told, and when, is
// lib/front-door/new-version.js's. Not on a machine of one account, which updates itself, nor on a managed one.
const NEW_VERSION_TOLD = path.join(DATA, 'new-version-told.json');
let newVersionAsking = false; // one ask at a time
async function tellNewVersion() {
  if (newVersionAsking) return;
  let kept = null;
  try { kept = JSON.parse(fs.readFileSync(NEW_VERSION_TOLD, 'utf8')); } catch { /* nothing kept yet */ }
  const keep = (state) => {
    if (JSON.stringify(state) !== JSON.stringify(kept)) fs.writeFileSync(NEW_VERSION_TOLD, JSON.stringify(state), { mode: 0o600 });
    kept = state;
  };
  const { state, tell } = newVersion.look(kept, updateStatus());
  if (kept || tell) keep(state);
  if (!tell) return;
  newVersionAsking = true;
  try {
    const r = await askAccount(ADMIN, 'POST', '/api/update/available', tell, 10_000);
    if (r.status === 200) keep(newVersion.took(state, tell)); // else told again at the next look
  } finally { newVersionAsking = false; }
}
if (ADMIN && !ONE_ACCOUNT) {
  const watch = () => tellNewVersion().catch((e) => console.error(`[front door] new version: ${e.message}`));
  setTimeout(watch, 5000).unref();
  setInterval(watch, Number(process.env.FRONT_DOOR_NEW_VERSION_EVERY_MS) || 60_000).unref();
}
// An erased account's off-site snapshots that root's step forgot after the grace period (#1019), in
// status/offsite-forgotten.json: each kept once in the audit log, the ones kept remembered in offsite-audited.json.
const OFFSITE_AUDITED = path.join(DATA, 'offsite-audited.json');
function auditForgotten() {
  const list = readStatus('offsite-forgotten.json')?.forgotten;
  if (!audit || !Array.isArray(list)) return;
  let done = [];
  try { done = JSON.parse(fs.readFileSync(OFFSITE_AUDITED, 'utf8')).done || []; } catch { /* none yet */ }
  const fresh = list.filter((f) => f && store.ACCOUNT_NAME.test(f.account) && when(f.erased) && when(f.at) && !done.includes(`${f.account} ${f.at}`));
  if (!fresh.length) return;
  for (const f of fresh) {
    audited('offsite-forgotten', { actor: 'front-door', account: f.account, detail: `erased ${utc(when(f.erased))} · ${Number.isInteger(f.snapshots) ? f.snapshots : 0} snapshots` });
    done.push(`${f.account} ${f.at}`);
  }
  fs.writeFileSync(OFFSITE_AUDITED, JSON.stringify({ done: done.slice(-100) }), { mode: 0o600 });
}
function watchOffsite() {
  try { tellOffsite(); } catch (e) { console.error(`[front door] off-site backup: ${e.message}`); }
  try { auditForgotten(); } catch (e) { console.error(`[front door] off-site forgets: ${e.message}`); }
}
if ((ADMIN && !ONE_ACCOUNT) || audit) {
  setTimeout(watchOffsite, 5000).unref();
  setInterval(watchOffsite, Number(process.env.FRONT_DOOR_OFFSITE_EVERY_MS) || 10 * 60_000).unref();
}
// Each account's own off-site backup (ADR 158): what root's step says of the machine's runs, told to every account
// whenever it changes for it (POST /api/backups/offsite), so that its owner sees in Settings when its data last went
// off-site. A run's account counts as backed up when its data part was (snapshots["accounts/<name>/data.tar"]); when that
// last happened is kept in offsite-accounts.json, since status/offsite.json holds the last run alone. A machine without
// an off-site backup tells every account it is off.
const OFFSITE_ACCOUNTS = path.join(DATA, 'offsite-accounts.json'); // { <account>: when its data last went off-site }
const offsiteTold = new Map(); // account → what it was last told, as JSON
function offsiteOfAccounts(now = Date.now()) {
  const s = readStatus('offsite.json');
  const on = !!s && ['backing-up', 'done', 'failed'].includes(s.state);
  let last = {};
  try { const j = JSON.parse(fs.readFileSync(OFFSITE_ACCOUNTS, 'utf8')); if (j && typeof j === 'object') last = j; } catch { /* none yet */ }
  const names = doors.listAccounts().map((a) => a.name);
  const finished = on ? when(s.finished) : null;
  const done = new Set();
  if (finished && s.snapshots && typeof s.snapshots === 'object') {
    for (const k of Object.keys(s.snapshots)) { const m = /^accounts\/([a-z][a-z0-9-]{1,30})\/data\.tar$/.exec(k); if (m) done.add(m[1]); }
  }
  let changed = false;
  for (const n of done) if (names.includes(n) && (!last[n] || Date.parse(last[n]) < Date.parse(finished))) { last[n] = finished; changed = true; }
  for (const n of Object.keys(last)) if (!names.includes(n)) { delete last[n]; changed = true; }
  if (changed) fs.writeFileSync(OFFSITE_ACCOUNTS, JSON.stringify(last), { mode: 0o600 });
  const failed = new Set(on && Array.isArray(s.failed) ? s.failed.filter((p) => typeof p === 'string') : []);
  return Object.fromEntries(names.map((n) => {
    if (!on) return [n, { state: 'off', lastSuccess: null, late: false }];
    const lastSuccess = last[n] || null;
    const state = s.state === 'backing-up' ? 'backing-up' : finished && !done.has(n) && [...failed].some((p) => p === `accounts/${n}` || p.startsWith(`accounts/${n}/`)) ? 'failed' : 'done';
    return [n, { state, lastSuccess, late: state === 'failed' || (!!lastSuccess && now - Date.parse(lastSuccess) > OFFSITE_LATE_MS) }];
  }));
}
function tellAccountsOffsite() {
  for (const [name, o] of Object.entries(offsiteOfAccounts())) {
    const body = JSON.stringify(o);
    if (offsiteTold.get(name) === body) continue;
    offsiteTold.set(name, body);
    askAccount(name, 'POST', '/api/backups/offsite', o, 10_000).then((r) => { if (r.status !== 200) offsiteTold.delete(name); }, () => offsiteTold.delete(name));
  }
}
setTimeout(() => { try { tellAccountsOffsite(); } catch (e) { console.error(`[front door] accounts' off-site backup: ${e.message}`); } }, 5000).unref();
setInterval(() => { try { tellAccountsOffsite(); } catch (e) { console.error(`[front door] accounts' off-site backup: ${e.message}`); } }, Number(process.env.FRONT_DOOR_OFFSITE_TELL_MS) || 60_000).unref();
if (boat) {
  setTimeout(() => handBoat(), 3000).unref();
  setInterval(() => handBoat(), Number(process.env.BOT_DOT_ROUTER_HAND_MS) || 60_000).unref();
}
// The keys the installer took (install.sh, lib/front-door/install-keys.js): taken when the front door starts and, should
// an install leave them while it runs, within a minute.
function takeInstallKeys() {
  const took = installKeys.take(DATA, { groupRouter, boat });
  if (took?.openrouter) {
    console.log('[front door] the installer chose Jev as the decision model');
    audited('decision-model', { detail: 'Jev, a new key · from the installer' });
    handRouter();
  }
  if (took?.boat) {
    console.log('[front door] the installer set the boat.dev key');
    audited('boat-key-set', { detail: 'from the installer' });
    handBoat(true);
  }
  handComposio();
}
// The machine's Composio key (ADR 206): from the installer, the fleet console (KEYS, ADR 162) or the admin page, handed
// to every account. An account keeps a key its owner pasted, and one its owner removed is not handed again; one taken
// from here follows the machine's: a new key replaces it, a removed one goes. Each account is asked once for each key
// (again after a restart), and an hour after it refused one: a project key the fleet console has just made may not be
// accepted yet, and the account says why on its Apps page meanwhile.
const COMPOSIO_REFUSED_WAIT_MS = Number(process.env.FRONT_DOOR_COMPOSIO_RETRY_MS) || 3600_000;
const composioAnswered = new Map(); // account → the key's mark it answered for, or { refused: ms }
const composioHanding = new Set();
let composioMark = null;
function handComposio() {
  const state = installKeys.composioState(DATA);
  if (!state) return; // never set: nothing to hand, nothing to take back
  const key = state.key;
  const mark = key ? crypto.createHash('sha256').update(key).digest('hex').slice(0, 16) : 'none';
  if (mark !== composioMark) { composioAnswered.clear(); composioMark = mark; }
  for (const { name } of doors.listAccounts()) {
    const was = composioAnswered.get(name);
    if (was === mark || composioHanding.has(name) || (was?.refused && Date.now() - was.refused < COMPOSIO_REFUSED_WAIT_MS)) continue;
    composioHanding.add(name);
    askAccount(name, 'POST', '/api/connectors/install-key', { key }, 30_000).then((r) => {
      composioHanding.delete(name);
      if (composioMark !== mark) return; // the key changed meanwhile: the new one is handed
      if (!r.status || r.status >= 500) return; // not running, or Composio gave no answer: next minute
      if (r.status === 400 && key) {
        composioAnswered.set(name, { refused: Date.now() });
        console.error(`[front door] ${name} didn't take the machine's Composio key, tried again in an hour: ${r.data?.error || r.status}`);
        return;
      }
      composioAnswered.set(name, mark);
      if (r.status !== 200) console.error(`[front door] ${name} didn't take the machine's Composio key: ${r.data?.error || r.status}`);
      else if (r.data?.taken) console.log(`[front door] the machine's Composio key went to ${name}`);
      else if (r.data?.removed) console.log(`[front door] the machine's Composio key was taken back from ${name}`);
    });
  }
}
takeInstallKeys();
setInterval(takeInstallKeys, 60_000).unref();
if (groupRouter) {
  setTimeout(handRouter, 3000).unref();
  setInterval(handRouter, Number(process.env.BOT_DOT_ROUTER_HAND_MS) || 60_000).unref();
}

// How the accounts use botdot (ADR 105): each account's counts of every finished day, asked for once a day (checked
// every hour, so a day an account didn't answer is asked for again), for the admin page. Never on a machine of one
// account, which has no admin page.
const usage = ONE_ACCOUNT ? null : usageStore.open(DATA);
let collecting = false;
async function collectUsage() {
  if (!usage || collecting) return;
  collecting = true;
  try {
    await usage.collect(doors.listAccounts(), (name, day) => askAccount(name, 'GET', `/api/usage-summary?day=${day}`, null, 10_000));
  } catch (e) { console.error(`[front door] couldn't collect the usage: ${e.message}`); } finally { collecting = false; }
}
if (usage) {
  setTimeout(collectUsage, Number(process.env.BOT_DOT_USAGE_FIRST_MS) || 60_000).unref();
  setInterval(collectUsage, Number(process.env.BOT_DOT_USAGE_EVERY_MS) || 3600_000).unref();
}

// The live events of rooms, per account: GET /front-door/rooms/events.
const roomStreams = new Map(); // account → Set of responses
function toAccount(account, event, data) {
  for (const res of roomStreams.get(account) || []) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
function closeRoomStreams() {
  for (const set of roomStreams.values()) for (const res of set) res.end();
  roomStreams.clear();
}
const roomsAll = () => (rooms ? rooms.all() : []);
// A room as `account` gets it: with what it has not read (#2292).
const roomShown = (room, account) => rooms.shown(room, turns.working(room.id), account);
// A room changed: each member is told, with its own unread.
function roomChanged(room) {
  for (const m of room.members) toAccount(m.account, 'room', { room: roomShown(room, m.account) });
}
// A new message: each member is told, and for a person's or a bot's message (not a notice) each member's account
// but the writer's may push a notification (best effort).
function roomSaid(room, message) {
  for (const m of room.members) {
    toAccount(m.account, 'room_message', { roomId: room.id, message, ...rooms.unread(room, m.account) });
    if (message.kind === 'text' && (m.account !== message.account || message.bot)) askAccount(m.account, 'POST', '/api/room-notice', { room: { id: room.id, name: room.name }, message }, 10_000);
  }
}
const turns = roomTurns.create({ rooms: rooms || /** @type {any} */ ({}), ask: (account, method, to, body, ms, { signal = null } = {}) => askAccount(account, method, to, body, ms, undefined, { signal }), changed: (room) => room && roomChanged(room), said: roomSaid, isOn: roomsOn });
// What the accounts send to rooms after their owner's OK (ADR 067): collected every few seconds while rooms are on.
if (rooms) turns.startCollecting(Number(process.env.BOT_DOT_ROOM_COLLECT_MS) || undefined);

// An account the admin deleted leaves every room.
function roomsWithout(account) {
  if (!rooms) return;
  for (const { room, gone, said } of rooms.dropAccount(account)) {
    if (gone) { turns.forget(room.id); for (const i of room.invites) toAccount(i.account, 'invite_gone', { id: room.id }); } else { roomChanged(room); if (said) roomSaid(room, said); }
  }
  roomStreams.delete(account);
}

// A room's id in a path: /front-door/rooms/<id>[/<what>[/<more>]].
const ROOM_PATH = /^\/front-door\/rooms\/([0-9a-f]{32})(?:\/(name|invite|link|accept|decline|leave|delete|bots|members|messages|stop|read)(?:\/(remove))?)?$/;
// An invite link's token in a path: /front-door/rooms/join/<token> (ADR 068).
const JOIN_PATH = /^\/front-door\/rooms\/join\/([A-Za-z0-9_-]{1,100})$/;
// The address of a room's invite link, as its maker shares it: the web page, which opens "Join" for it. The token is
// in the fragment, so it reaches no proxy's log on the way, and the page takes it to the sign-in and back.
const linkOut = (l) => (l ? { url: `${ORIGIN.origin}/#rooms/join=${l.token}`, expires: l.expires } : null);

async function roomRoutes(req, res, p) {
  const account = doors.sessionAccount(sessionOf(req));
  if (!account) { req.resume(); return send(res, 401, { error: 'Sign in first.', signIn: '/sign-in' }); }
  if (!roomsOn()) { req.resume(); return send(res, 404, { error: 'Not found' }); }
  if (doors.isSuspended(account)) { req.resume(); return send(res, 503, { error: PAUSED, paused: true }); }
  doors.seen(account);
  if (p === '/front-door/rooms/events' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.write(': rooms\n\n');
    if (!roomStreams.has(account)) roomStreams.set(account, new Set());
    roomStreams.get(account).add(res);
    holdOpen(account, sessionOf(req), res);
    const beat = setInterval(() => res.write(': still here\n\n'), 25_000);
    res.on('close', () => { clearInterval(beat); roomStreams.get(account)?.delete(res); });
    return;
  }
  if (p === '/front-door/rooms' && req.method === 'GET') {
    const mine = rooms.roomsOf(account);
    return send(res, 200, {
      rooms: mine.filter((r) => rooms.isMember(r, account)).map((r) => roomShown(r, account)),
      invites: mine.filter((r) => rooms.isInvited(r, account)).map((r) => rooms.inviteShown(r, account)),
    });
  }
  if (p === '/front-door/rooms' && req.method === 'POST') {
    const room = rooms.create(account, ((await readJson(req)) || {}).name);
    console.log(`[front door] the account ${account} made a room (${room.id.slice(0, 8)})`);
    roomChanged(room);
    return send(res, 201, { room: roomShown(room, account) });
  }
  const j = p.match(JOIN_PATH);
  if (j && req.method === 'GET') return send(res, 200, rooms.linkPreview(j[1], account));
  if (j && req.method === 'POST') {
    req.resume();
    const { room, joined } = rooms.joinByLink(j[1], account);
    if (joined) {
      console.log(`[front door] the account ${account} joined a room with its invite link (${room.id.slice(0, 8)})`);
      roomChanged(room);
      roomSaid(room, room.messages.at(-1));
    }
    return send(res, 200, { room: roomShown(room, account) });
  }
  const m = p.match(ROOM_PATH);
  if (!m) { req.resume(); return send(res, 404, { error: 'Not found' }); }
  const [, id, what = null, more = null] = m;
  if (what === null && req.method === 'GET') return send(res, 200, { room: roomShown(rooms.memberRoom(id, account), account) });
  if (what === 'link' && req.method === 'GET') return send(res, 200, { link: linkOut(rooms.link(id, account)) });
  if (what === 'messages' && req.method === 'GET') {
    const q = new URL(req.url, ORIGIN.origin).searchParams;
    const limit = q.has('limit') ? Number(q.get('limit')) : 50;
    return send(res, 200, rooms.messages(id, account, { before: q.get('before') || null, limit }));
  }
  if (req.method !== 'POST' || what === null || (more && what !== 'bots' && what !== 'link' && what !== 'members') || (what === 'members' && !more)) { req.resume(); return send(res, 404, { error: 'Not found' }); }
  const body = (await readJson(req)) || {};
  if (what === 'name') {
    const room = rooms.rename(id, account, body.name);
    roomChanged(room);
    return send(res, 200, { room: roomShown(room, account) });
  }
  // Only the room's maker: a new link (the one before stops working), or none.
  if (what === 'link') {
    if (more === 'remove') return send(res, 200, { link: rooms.dropLink(id, account) });
    const link = linkOut(rooms.makeLink(id, account));
    console.log(`[front door] the account ${account} made an invite link for a room (${id.slice(0, 8)}, until ${link.expires})`);
    return send(res, 200, { link });
  }
  if (what === 'invite') {
    const room = rooms.invite(id, account, body.account, doors.accountExists);
    const invited = room.invites.at(-1).account;
    console.log(`[front door] the account ${account} invited the account ${invited} to a room (${room.id.slice(0, 8)})`);
    roomChanged(room);
    toAccount(invited, 'invite', rooms.inviteShown(room, invited));
    return send(res, 200, { room: roomShown(room, account) });
  }
  if (what === 'accept') {
    const room = rooms.accept(id, account);
    roomChanged(room);
    roomSaid(room, room.messages.at(-1));
    return send(res, 200, { room: roomShown(room, account) });
  }
  if (what === 'decline') {
    const room = rooms.decline(id, account);
    roomChanged(room);
    toAccount(account, 'invite_gone', { id: room.id });
    return send(res, 200, { ok: true });
  }
  if (what === 'leave') {
    const { room, gone } = rooms.leave(id, account);
    toAccount(account, 'room_gone', { id: room.id });
    if (gone) { turns.forget(room.id); for (const i of room.invites) toAccount(i.account, 'invite_gone', { id: room.id }); } else { roomChanged(room); roomSaid(room, room.messages.at(-1)); }
    return send(res, 200, { ok: true });
  }
  // Only the room's maker takes a person out, with its bots (ADR 365): the room says so, and the person is told it is gone.
  if (what === 'members') {
    const whom = typeof body.account === 'string' ? body.account : '';
    const { room, uninvited } = rooms.removeMember(id, account, whom);
    console.log(`[front door] the account ${account} took the account ${whom} out of a room (${room.id.slice(0, 8)})`);
    toAccount(whom, 'room_gone', { id: room.id });
    for (const a of uninvited) toAccount(a, 'invite_gone', { id: room.id });
    roomChanged(room);
    roomSaid(room, room.messages.at(-1));
    return send(res, 200, { room: roomShown(room, account) });
  }
  if (what === 'delete') {
    const room = rooms.remove(id, account);
    turns.forget(room.id);
    console.log(`[front door] the account ${account} deleted a room (${room.id.slice(0, 8)})`);
    for (const x of room.members) toAccount(x.account, 'room_gone', { id: room.id });
    for (const i of room.invites) toAccount(i.account, 'invite_gone', { id: room.id });
    return send(res, 200, { ok: true });
  }
  if (what === 'bots' && more === 'remove') {
    const room = rooms.removeBot(id, account, typeof body.bot === 'string' ? body.bot : '');
    roomChanged(room);
    roomSaid(room, room.messages.at(-1));
    return send(res, 200, { room: roomShown(room, account) });
  }
  if (what === 'bots') {
    rooms.memberRoom(id, account);
    const botId = typeof body.bot === 'string' ? body.bot : '';
    // The bot as its own account answers for it, and only one its room settings let in.
    const answer = await askAccount(account, 'GET', '/api/room-bots', null, 15_000);
    if (answer.status !== 200 || !Array.isArray(answer.data?.bots)) return send(res, 502, { error: "Your account's botdot server didn't say which bots may be in rooms. Try again in a moment." });
    const bot = answer.data.bots.find((b) => b && b.id === botId);
    // These two checks stay for account servers older than `rooms-every-bot` (ADR 269): there a bot whose owner kept it out
    // of rooms is left out of /api/room-bots or sent with allowRooms false. On a new one every bot has allowRooms true.
    if (!bot) return send(res, 404, { error: 'You have no such bot.' });
    if (bot.rooms?.allowRooms !== true) return send(res, 403, { error: `${String(bot.name || 'This bot').slice(0, 60)} is kept out of rooms. Turn "Rooms" on in its settings first.` });
    const room = rooms.addBot(id, account, bot);
    roomChanged(room);
    roomSaid(room, room.messages.at(-1));
    return send(res, 200, { room: roomShown(room, account) });
  }
  if (what === 'messages') {
    const { room, message, named, again } = rooms.post(id, account, body);
    if (again) return send(res, 200, { message });
    roomSaid(room, message);
    turns.person(room, message, named);
    return send(res, 201, { message });
  }
  // Read up to `message`, or to the last: the account's other apps take their dots away too.
  if (what === 'read') {
    const shown = roomShown(rooms.markRead(id, account, typeof body.message === 'string' ? body.message : null), account);
    toAccount(account, 'room', { room: shown });
    return send(res, 200, { room: shown });
  }
  if (what === 'stop') {
    rooms.memberRoom(id, account);
    turns.stop(id, account);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Not found' });
}

// ---------- the admin page ----------

// /admin and everything under it: the admin's session alone (FRONT_DOOR_ADMIN), web only, never passed on (ADR 028).
// account: the session's. Another session is answered as if there were nothing here.
async function adminRoutes(req, res, p, account) {
  if (!ADMIN || account !== ADMIN) return send(res, 404, { error: 'Not found' });
  if (p === '/admin' && req.method === 'GET') return html(res, 200, pages.admin());
  if (p === '/admin/links' && req.method === 'GET') return send(res, 200, { links: doors.listLinks() });
  if (p === '/admin/links' && req.method === 'POST') {
    await readJson(req);
    const { url, expires, link } = doors.newSignUpLink({ origin: ORIGIN.origin });
    console.log(`[front door] the admin made a sign-up link (${link.id.slice(0, 12)}, until ${new Date(expires).toISOString()})`);
    audited('link-made', { detail: `until ${utc(expires)}` });
    return send(res, 201, { url, link });
  }
  const m = p.match(/^\/admin\/links\/([0-9a-f]{64})\/revoke$/);
  if (m && req.method === 'POST') {
    const link = doors.revokeLink(m[1]);
    console.log(`[front door] the admin revoked a sign-up link (${link.id.slice(0, 12)})`);
    audited('link-revoked', { detail: `made ${utc(link.created)}` });
    return send(res, 200, { ok: true, link });
  }
  if (p === '/admin/update' && req.method === 'GET') return send(res, 200, updateStatus());
  // The off-site backup (#1017): null on a machine without one.
  if (p === '/admin/offsite' && req.method === 'GET') return send(res, 200, { offsite: offsiteStatus(), setup: offsiteSetup() });
  // A Storage Box connected with a Hetzner API token (ADR 161): the token is used here and kept nowhere.
  if (p === '/admin/offsite' && req.method === 'POST') {
    const body = (await readJson(req)) || {};
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (!/^[\x21-\x7e]{10,200}$/.test(token)) return send(res, 400, { error: 'Paste a Hetzner API token.' });
    const setup = offsiteSetup();
    if (!setup.can) return send(res, 409, { error: "This machine's off-site backup is set up with its installer." });
    if (offsiteStatus() || setup.busy) return send(res, 409, { error: 'This machine has an off-site backup already.' });
    try {
      const done = await connectStorageBox(token, Number.isInteger(body.box) ? body.box : null);
      if (done.boxes) return send(res, 200, { boxes: done.boxes, offsite: null, setup: offsiteSetup() });
    } catch (e) {
      if (e instanceof storageBox.HetznerError) return send(res, e.status, { error: e.message });
      throw e;
    }
    return send(res, 202, { offsite: offsiteStatus(), setup: offsiteSetup() });
  }
  if (p === '/admin/offsite/now' && req.method === 'POST') {
    await readJson(req);
    const o = offsiteStatus();
    if (!o || !REQUESTS) return send(res, 409, { error: 'This machine has no off-site backup.' });
    if (o.state !== 'backing-up') {
      try { fs.writeFileSync(path.join(REQUESTS, OFFSITE_NOW), '', { flag: 'wx', mode: 0o640 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
      audited('offsite-now');
    }
    return send(res, 202, { offsite: o, setup: offsiteSetup() });
  }
  if (p === '/admin/offsite/keep' && req.method === 'POST') {
    const last = ((await readJson(req)) || {}).last;
    if (last !== null && !(Number.isInteger(last) && last >= 1 && last <= 99)) return send(res, 400, { error: 'Keep 1 to 99 backups.' });
    if (last === null) fs.rmSync(OFFSITE_KEEP, { force: true });
    else fs.writeFileSync(OFFSITE_KEEP, JSON.stringify({ last }), { mode: 0o644 });
    console.log(`[front door] the admin set the off-site backups kept: ${last ?? '7 days, 4 weeks, 3 months'}`);
    audited('offsite-keep', { detail: last ? `${last} latest` : '7 days · 4 weeks · 3 months' });
    return send(res, 200, { offsite: offsiteStatus(), setup: offsiteSetup() });
  }
  // The repository's password is shown until the admin says it is kept elsewhere; then it is gone from here.
  if (p === '/admin/offsite/password-saved' && req.method === 'POST') {
    await readJson(req);
    fs.rmSync(OFFSITE_PASSWORD, { force: true });
    return send(res, 200, { offsite: offsiteStatus(), setup: offsiteSetup() });
  }
  // The deadline (ADR 053): the days an account whose owner turned "Update automatically" off waits at most.
  if (p === '/admin/update/days' && req.method === 'POST') {
    const days = doors.setUpdateDays(((await readJson(req)) || {}).days);
    console.log(`[front door] the admin set the update deadline: ${days} days`);
    audited('update-days', { detail: `${days} days` });
    await switchDue({ quick: true });
    return send(res, 200, updateStatus());
  }
  if (p === '/admin/update' && req.method === 'POST') {
    await readJson(req);
    if (!askForUpdate()) return send(res, 409, { error: "This machine can't be updated from here. Run its installer again." });
    console.log('[front door] the admin asked to update botdot: the front door and every account');
    audited('update', { detail: 'the front door and every account' });
    return send(res, 202, updateStatus());
  }
  // Shared rooms (ADR 060): the admin's switch for the machine, off until turned on. Off, no room is served and no
  // turn given; what the rooms hold is kept.
  if (p === '/admin/rooms' && req.method === 'GET') return send(res, 200, { on: rooms.isOn() });
  if (p === '/admin/rooms' && req.method === 'POST') {
    const on = rooms.setOn(((await readJson(req)) || {}).on);
    console.log(`[front door] the admin turned shared rooms ${on ? 'on' : 'off'}`);
    audited('rooms', { detail: on ? 'on' : 'off' });
    if (!on) { for (const r of roomsAll()) turns.stop(r.id); closeRoomStreams(); }
    return send(res, 200, { on });
  }
  // The group router (#513): Haiku, or Jev with the admin's OpenRouter key, checked with one call before it is kept.
  // The key is never answered.
  if (p === '/admin/group-router' && req.method === 'GET') return send(res, 200, groupRouter.shown());
  if (p === '/admin/group-router' && req.method === 'POST') {
    const body = (await readJson(req)) || {};
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    if (body.router === 'jev' && key) {
      const checked = await groupRouterLib.checkKey(key);
      if (checked === 'refused') return send(res, 400, { error: 'OpenRouter refused this key.' });
      if (checked === 'unreachable') return send(res, 502, { error: "OpenRouter can't be reached. Try again." });
    }
    let shown;
    try { shown = groupRouter.set(body.router, key || undefined, typeof body.wakeGate === 'boolean' ? body.wakeGate : undefined, body.replaysPerHour); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    console.log(`[front door] the admin chose ${shown.router === 'jev' ? 'Jev' : 'Haiku'} as the decision model; the wake gate is ${shown.wakeGate ? 'on' : 'off'}; ${shown.replaysPerHour} replays an hour`);
    audited('decision-model', { detail: `${shown.router === 'jev' ? 'Jev' : 'Haiku'}${key && shown.router === 'jev' ? ', a new key' : ''} · wake gate ${shown.wakeGate ? 'on' : 'off'}` });
    handRouter();
    return send(res, 200, shown);
  }
  // Replays an hour (ADR 101, #616): its own section on the admin page, kept beside the decision model's choice and
  // handed to the accounts with it.
  if (p === '/admin/replays' && req.method === 'GET') return send(res, 200, { replaysPerHour: groupRouter.shown().replaysPerHour });
  if (p === '/admin/replays' && req.method === 'POST') {
    let shown;
    try { shown = groupRouter.setReplays(((await readJson(req)) || {}).replaysPerHour); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    console.log(`[front door] the admin set ${shown.replaysPerHour} replays an hour`);
    audited('replays', { detail: `${shown.replaysPerHour} an hour` });
    handRouter();
    return send(res, 200, shown);
  }
  // The boat.dev key (#529), checked with one call before it is kept; null removes it. It is never answered.
  if (p === '/admin/boat' && req.method === 'GET') return send(res, 200, { ...boat.shown(), unsaved: await boatLib.unsaved(boat.forAccounts().key) });
  if (p === '/admin/boat' && req.method === 'POST') {
    const body = (await readJson(req)) || {};
    const key = typeof body.key === 'string' ? body.key.trim() : null;
    if (body.key !== null && !key) return send(res, 400, { error: 'Paste a boat.dev API key.' });
    if (key) {
      const checked = await boatLib.checkKey(key);
      if (checked === 'refused') return send(res, 400, { error: 'boat.dev refused this key.' });
      if (checked === 'billing') return send(res, 400, { error: 'boat.dev wants a plan or a payment method on this account first.' });
      if (checked === 'unreachable') return send(res, 502, { error: "boat.dev can't be reached. Try again." });
    }
    const shown = boat.set(key);
    console.log(`[front door] the admin ${key ? 'set' : 'removed'} the boat.dev key`);
    audited(key ? 'boat-key-set' : 'boat-key-removed');
    handBoat(true);
    return send(res, 200, shown);
  }
  // The machine's Composio key (ADR 206): every account without a key of its own connects apps with it. Checked with
  // Composio before it is kept; null removes it, and the accounts that took it lose it. It is never answered.
  if (p === '/admin/composio' && req.method === 'GET') return send(res, 200, { keySet: !!installKeys.composio(DATA) });
  if (p === '/admin/composio' && req.method === 'POST') {
    const body = (await readJson(req)) || {};
    const key = typeof body.key === 'string' ? body.key.trim() : null;
    if (body.key !== null && !key) return send(res, 400, { error: 'Paste a Composio API key.' });
    if (key) {
      const checked = installKeys.KEY.test(key) ? await connectorsLib.checkKey(key) : 'refused';
      if (checked === 'refused') return send(res, 400, { error: "Composio doesn't accept that key. Copy a project API key from Composio's dashboard (Settings → API keys)." });
      if (checked === 'unreachable') return send(res, 502, { error: "Composio can't be reached. Try again." });
    }
    installKeys.setComposio(DATA, key);
    console.log(`[front door] the admin ${key ? 'set' : 'removed'} the machine's Composio key`);
    audited(key ? 'composio-key-set' : 'composio-key-removed');
    handComposio();
    return send(res, 200, { keySet: !!key });
  }
  if (p === '/admin/accounts' && req.method === 'GET') {
    await switchDue({ quick: true });
    return send(res, 200, { accounts: await listAccounts() });
  }
  // The shares of the machine: the default, and the machine's load.
  // How the accounts use botdot (ADR 105): counts alone, from each account's daily summary.
  if (p === '/admin/usage' && req.method === 'GET') return send(res, 200, usage ? usage.report(doors.listAccounts()) : { day: null, totals: null, accounts: [] });
  if (p.startsWith('/admin/usage/') && req.method === 'GET') {
    let name = '';
    try { name = decodeURIComponent(p.slice('/admin/usage/'.length)); } catch { /* not a name */ }
    const one = usage && usage.account(name, doors.listAccounts());
    return one ? send(res, 200, one) : send(res, 404, { error: 'No such account.' });
  }
  // How many more accounts fit, and the admin's maximum (#912).
  if (p === '/admin/capacity' && req.method === 'GET') return send(res, 200, capacityNow());
  if (p === '/admin/capacity' && req.method === 'POST') {
    const body = (await readJson(req)) || {};
    const max = doors.setMaxAccounts(body.max);
    console.log(`[front door] the admin set the maximum of accounts: ${max === null ? 'none' : max}`);
    audited('max-accounts', { detail: max === null ? 'none' : `${max} account${max === 1 ? '' : 's'}` });
    return send(res, 200, capacityNow());
  }
  // Blocked addresses and the daily limit of new accounts per address (#913).
  if (p === '/admin/blocks' && req.method === 'GET') return send(res, 200, blocksNow(req));
  if (p === '/admin/blocks' && req.method === 'POST') {
    const body = (await readJson(req)) || {};
    const own = clientOf(req);
    // The admin is never shut out by a block of their own address: refused, and said why.
    if (body.level === 'access' && typeof body.cidr === 'string') {
      const cidr = blockRules.checkCidr(body.cidr);
      if (blockRules.covers(cidr, own)) return send(res, 409, { error: `This block covers your own address, ${own}: it would shut you out.`, own: true });
    }
    const block = doors.addBlock(body);
    console.log(`[front door] the admin blocked ${blockText(block)}`);
    audited('block-added', { detail: blockText(block) });
    return send(res, 201, { block, ...blocksNow(req) });
  }
  if (p === '/admin/blocks/limit' && req.method === 'POST') {
    const limit = doors.setSignUpLimit(((await readJson(req)) || {}).limit);
    console.log(`[front door] the admin set the limit of new accounts per address: ${limit} a day`);
    audited('sign-up-limit', { detail: `${limit} account${limit === 1 ? '' : 's'} a day` });
    return send(res, 200, blocksNow(req));
  }
  const blockMatch = p.match(/^\/admin\/blocks\/([0-9a-f]{16})\/remove$/);
  if (blockMatch && req.method === 'POST') {
    await readJson(req);
    const block = doors.removeBlock(blockMatch[1]);
    console.log(`[front door] the admin removed the block of ${block.cidr}`);
    audited('block-removed', { detail: blockText(block) });
    return send(res, 200, blocksNow(req));
  }
  if (p === '/admin/share' && req.method === 'GET') return send(res, 200, { share: doors.defaultShare(), machine: load.machine() });
  if (p === '/admin/share' && req.method === 'POST') {
    const accounts = doors.setDefaultShare(await readJson(req));
    console.log(`[front door] the admin set the default share: ${JSON.stringify(doors.defaultShare())}`);
    audited('default-share', { detail: shareText(doors.defaultShare()) });
    for (const name of accounts) askMachine(name);
    return send(res, 200, { ok: true, share: doors.defaultShare() });
  }
  // The owners' feedback (#216), newest first: the admin marks a report done, which keeps it, or deletes it.
  if (p === '/admin/feedback' && req.method === 'GET') return send(res, 200, { reports: doors.listAdminFeedback() });
  // Feedback to the developers (ADR 259, #1566): the machine's switch, read and set by the admin alone; turning it on
  // the first time registers with the relay, which gives the install token the front door keeps.
  if (p === '/admin/feedback-to-developers' && feedbackRelay) {
    if (req.method === 'GET') return send(res, 200, feedbackSwitch());
    if (req.method === 'POST') {
      const { on } = (await readJson(req)) || {};
      if (typeof on !== 'boolean') return send(res, 400, { error: 'on is true or false.' });
      if (on) {
        try { await feedbackRelay.register(); } catch (e) { return send(res, 502, { error: e.message.replace("botdot's Feedback relay", "The Feedback relay") }); }
      }
      feedbackRelay.set(on);
      audited('feedback-developers', { detail: on ? 'on' : 'off' });
      console.log(`[front door] the admin turned Feedback to the developers ${on ? 'on' : 'off'}`);
      if (on) flushFeedback();
      return send(res, 200, feedbackSwitch());
    }
  }
  // A report's screenshot, as the type the front door read from its bytes, shown inline and never as a page (#223).
  const shot = p.match(/^\/admin\/feedback\/([0-9a-f]{32})\/screenshot\/([0-9])$/);
  if (shot && req.method === 'GET') {
    const found = doors.feedbackScreenshot(shot[1], Number(shot[2]));
    if (!found) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': found.type, 'Content-Length': found.bytes.length, 'Content-Disposition': 'inline', 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    return res.end(found.bytes);
  }
  const f = p.match(/^\/admin\/feedback\/([0-9a-f]{32})\/(done|delete)$/);
  if (f && req.method === 'POST') {
    await readJson(req);
    if (f[2] === 'delete') { doors.deleteFeedback(f[1]); return send(res, 200, { ok: true }); }
    return send(res, 200, { ok: true, report: doors.feedbackDone(f[1]) });
  }
  // The audit log (#911, ADR 141), newest first: ?account=, ?action= and ?before= (an entry's `at`) to page.
  if (p === '/admin/audit' && req.method === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    return send(res, 200, audit.list({ account: q.get('account') || undefined, action: q.get('action') || undefined, before: q.get('before') || undefined, limit: Number(q.get('limit')) || undefined }));
  }
  const a = p.match(/^\/admin\/accounts\/([a-z][a-z0-9-]{1,23})\/(suspend|resume|delete|sign-in-link|share|update|sign-out|computer|boat-size)$/);
  if (a && req.method === 'POST') return accountAction(req, res, a[1], a[2]);
  return send(res, 404, { error: 'Not found' });
}

// What each account's server says runs long (#831), asked every two minutes, and each account said once in the log
// when a command has run past its limit or it held over 85% of its memory for ten minutes.
const LONG_ASK_MS = Number(process.env.BOT_DOT_LONG_ASK_MS) || 2 * 60_000;
const COMMAND_OVER_SECONDS = 900;
const RAM_HIGH_SECONDS = 600;
const longOf = new Map(); // account -> { count, oldestSeconds }
const warned = new Set(); // `${account} ${what}` while it lasts
function warnOnce(name, what, on, line) {
  const key = `${name} ${what}`;
  if (on && !warned.has(key)) { warned.add(key); console.warn(`[front door] ${name}: ${line}`); }
  if (!on) warned.delete(key);
}
async function askLong() {
  await Promise.all(doors.listAccounts().map(async (a) => {
    const { status, data } = await askAccount(a.name, 'GET', '/api/long-commands', null, 10_000);
    const long = status === 200 && Number.isFinite(data?.count) && Number.isFinite(data?.oldestSeconds) ? { count: data.count, oldestSeconds: data.oldestSeconds } : null;
    if (long) longOf.set(a.name, long); else longOf.delete(a.name);
    warnOnce(a.name, 'command', (long?.oldestSeconds || 0) > COMMAND_OVER_SECONDS, `a command has run for ${long?.oldestSeconds} seconds`);
    warnOnce(a.name, 'memory', (load.account(a.name)?.ramHighSeconds || 0) >= RAM_HIGH_SECONDS, 'over 85% of its memory for ten minutes');
  }));
}
if (!ONE_ACCOUNT) setInterval(() => askLong().catch((e) => console.error(`[front door] ${e.message}`)), LONG_ASK_MS).unref();

// The accounts as the admin page lists them: { name, created, lastSeen, state, share, ownShare, use, admin?, update? }, from
// the front door's own data, whether each botdot server answers on its socket, and what root's step measured of the
// account from outside it (use, or null), never from inside an account. state: 'running', 'suspended', 'making' (the
// machine is making it), 'starting' (or starting it again) or 'stopped' (its botdot server doesn't answer). update: when
// it switches to a new version (ownUpdate, ADR 053), for every account, the admin's own too (#274).
async function listAccounts() {
  return Promise.all(doors.listAccounts().map(async (a) => {
    const state = a.suspended ? 'suspended' : (await answers(a.name)) ? 'running' : making(a.name) ? 'making' : starting(a.name) ? 'starting' : 'stopped';
    // Where its computer is (ADR 146), while boat.dev has a key: asked of the account, which keeps it.
    // An account that pays with its own boat.dev key chooses both itself (ADR 263): its row offers the admin neither.
    const where = state === 'running' && boat?.shown().keySet ? (await askAccount(a.name, 'GET', '/api/settings/computer', null, 2000)).data : undefined;
    const computer = where?.ownKey === true ? undefined : where?.place;
    // And, while it is the Boat PC, its size and the sizes boat.dev makes (ADR 163): the admin's too.
    const size = computer === 'boat' ? (await askAccount(a.name, 'GET', '/api/settings/boat-size', null, 2000)).data : null;
    const boatSize = typeof size?.size === 'string' && Array.isArray(size.sizes)
      ? { size: size.size, sizes: size.sizes.map((s) => ({ id: String(s.id), cpus: s.cpus, memoryGB: s.memoryGB, available: s.available !== false })) } : null;
    return { name: a.name, created: a.created, lastSeen: a.lastSeen, state, share: a.share, ownShare: a.ownShare, use: load.account(a.name), ...(longOf.has(a.name) ? { long: longOf.get(a.name) } : {}),
      ...(computer === 'linux' || computer === 'boat' ? { computer } : {}), ...(boatSize ? { boatSize } : {}),
      ...(a.name === ADMIN ? { admin: true } : {}), ...(plansSwitches() ? { update: ownUpdate(a.name) } : {}) };
  }));
}

// A time in an audit entry's words: "2026-11-10 04:00 UTC".
const utc = (t) => `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
// A share in an audit entry's words: "2 CPUs · 5 GB RAM · 30 GB disk".
const shareText = (s) => `${s.cpu} CPU${s.cpu === 1 ? '' : 's'} · ${s.ram} GB RAM · ${s.disk} GB disk`;

// A deleted account's machines on boat.dev (#982): its botdot server deletes them before root's step stops it for good.
// Null when there is nothing to say (no key on this machine, nothing on boat.dev), else { text, failed }: what was
// deleted, or why not all of it was. A failure never stops the erase: it is said in the log, the audit entry and the
// answer to the admin.
const BOAT_ERASE_MS = Number(process.env.BOT_DOT_BOAT_ERASE_MS) || 90_000;
// The account's machines go with the key they were made with (ADR 263): its own, when it has one, else the machine's. So
// the account is asked on every kind of machine, also one with no key of its own or no admin page. An account that
// can't be asked is named only where the machine's own key is set: nothing is known of what its own key made.
// keepOwn: an account the console moved (ADR 254) keeps the machines its own key made, which the new machine uses.
async function eraseBoat(name, { keepOwn = false, whileSuspended = false } = {}) {
  if (!fs.existsSync(path.join(SOCKETS, name))) return null;
  const { status, data } = await askAccount(name, 'POST', '/api/boat/erase', keepOwn ? { keepOwn: true } : {}, BOAT_ERASE_MS, undefined, { whileSuspended });
  const machines = (n) => `${n} machine${n === 1 ? '' : 's'}`;
  if (status === 200 && Number.isInteger(data?.deleted) && Array.isArray(data?.failed)) {
    if (!data.failed.length) return data.deleted ? { text: `boat.dev: ${machines(data.deleted)} deleted`, failed: false } : null;
    return { text: `boat.dev: ${machines(data.failed.length)} not deleted (${line(data.failed[0]?.error, 200) || 'no answer'})${data.deleted ? `, ${data.deleted} deleted` : ''}`, failed: true };
  }
  if (!boat?.shown().keySet) return null;
  return { text: `boat.dev: its machines not deleted (${doors.isSuspended(name) ? 'the account is suspended, so its server is stopped' : 'its server gave no answer'})`, failed: true };
}

// Deleting an account, by the admin on the admin page or by its owner in Settings (#1307): its machines on boat.dev go
// first, then the front door forgets it, its passkeys, sessions and open sign-in links at once, it leaves its rooms,
// and root's step erases it from the machine. `actor` is who deleted it, kept in the audit entry. Returns what
// eraseBoat said.
// The account is bound by its userId before eraseBoat waits: one made again with the same name meanwhile is never
// deleted by a request for the one before (409).
// An account the console moved (actor 'console', ADR 254) keeps the machines its own key made on boat.dev: the new machine
// has the account's own key and its list of them, and uses them. The machine's key's machines go as before.
async function eraseAccount(name, actor) {
  const userId = doors.userIdOf(name);
  const boatGone = await eraseBoat(name, { keepOwn: actor === 'console' });
  const theirReports = doors.deleteAccount(name, Date.now(), userId);
  sessionRequests.endAccount(name);
  if (feedbackRelay && theirReports.length) { feedbackRelay.queueDelete(theirReports); flushDeletions({ force: true }); }
  roomsWithout(name);
  usage?.forget(name);
  const who = actor === name ? 'its owner' : 'the admin';
  console.log(`[front door] ${who} deleted the account ${name}; the machine erases it${boatGone ? ` (${boatGone.text})` : ''}`);
  audited('delete', { actor, account: name, detail: boatGone?.text });
  askMachine(name);
  return boatGone;
}

// The accounts the fleet console asked to delete (ADR 254, `front-door.js delete-account`), each erased once as the
// admin page erases one, by the console.
const consoleErasing = new Set();
function consoleDeletes() {
  for (const name of doors.consoleDeletes()) {
    if (consoleErasing.has(name)) continue;
    consoleErasing.add(name);
    eraseAccount(name, 'console')
      .catch((e) => console.error(`[front door] couldn't delete the account ${name} the console asked to: ${e.message}`))
      .finally(() => consoleErasing.delete(name));
  }
}
setInterval(consoleDeletes, Number(process.env.FRONT_DOOR_CONSOLE_DELETE_MS) || 2000).unref();

// Whether this account's owner may delete it in Settings (#1307): only on a machine of several accounts with an admin,
// who has the admin page. Never the admin's own account: it is the only admin, and nobody would be left to run the
// machine, which its admin removes instead. A machine of one account and a managed machine (ADR 154) offer it to none:
// there the account is the machine, removed by whoever runs it.
const deletesItself = (account) => !ONE_ACCOUNT && !MANAGED && !!ADMIN && !!account && account !== ADMIN;

// On a managed machine (ADR 154) the account is the machine, which the fleet console runs, so Settings' "Delete account"
// asks the console for it instead (#1313, ADR 241): the request goes through the Feedback outbox (ADR 164), the account
// is suspended and signed out everywhere at once, and the console cancels its subscription and erases the machine
// behind its operator's passkey. A resume by the console drops the request.
const asksDeletion = (account) => MANAGED && !!outbox && !!account && account !== ADMIN;

// Its boat.dev machines go only once the request is in the outbox and the account is suspended (so nothing makes a new
// one meanwhile and a second request is a 409): a request that fails (503) or is refused (409) deletes nothing. They are
// deleted here, not left to the console's erase of the machine, which takes the account's own boat.dev key with it
// (it is kept in the account's data) and could not delete what that key made. A console that resumes the account
// instead of erasing the machine drops the request, but not what was deleted: the owner asked for it.
async function askDeletion(res, account, body) {
  if (doors.isSuspended(account)) return send(res, 409, { error: doors.deletingSince(account) ? 'Your account is being deleted already.' : PAUSED });
  try {
    outbox.deletion({ id: crypto.randomBytes(16).toString('hex'), account, created: new Date().toISOString(), app: body.app === 'android' ? 'android' : 'web', version: typeof body.version === 'string' ? body.version.slice(0, 40) : null });
  } catch (e) {
    console.error(`[front door] couldn't put the deletion request of ${account} in the outbox: ${e.message}`);
    return send(res, 503, { error: "Your request couldn't be sent. Try again later." });
  }
  doors.setSuspended(account, true, Date.now(), { deleting: true });
  doors.endAccountSessions(account);
  sessionRequests.endAccount(account);
  const boatGone = await eraseBoat(account, { whileSuspended: true });
  audited('deletion-requested', { actor: account, account, detail: boatGone?.text });
  console.log(`[front door] the owner of ${account} asked for it to be deleted; it is suspended until the console erases the machine${boatGone ? ` (${boatGone.text})` : ''}`);
  askMachine(account);
  return send(res, 200, { ok: true, requested: true, deleted: '/front-door/deleting', ...(boatGone?.failed ? { boat: boatGone.text } : {}) }, { 'Set-Cookie': sessionCookie(null) });
}

// The admin suspends, resumes or deletes an account, makes a sign-in link for it or signs it out everywhere. The admin's own account is
// neither suspended nor deleted here: nobody would be left to resume it, nor to reach the admin page.
async function accountAction(req, res, name, action) {
  const body = await readJson(req);
  if (!doors.accountExists(name)) return send(res, 404, { error: `There is no account ${name}.` });
  if (name === ADMIN && (action === 'suspend' || action === 'delete')) {
    return send(res, 409, { error: `${name} is your own account, the admin's: it can't be ${action === 'suspend' ? 'suspended' : 'deleted'} here.` });
  }
  // Its own share, or with { default: true } the default again: the machine applies it to the account.
  if (action === 'share') {
    const share = doors.setAccountShare(name, body.default === true ? null : body);
    console.log(`[front door] the admin set the share of the account ${name}: ${JSON.stringify(share)}`);
    audited('share', { account: name, detail: body.default === true ? `the default, ${shareText(share)}` : shareText(share) });
    askMachine(name);
    return send(res, 200, { ok: true, share });
  }
  // Where the account's computer is (ADR 146): this machine or its Boat PC on boat.dev, for every bot of
  // it with a computer, their files copied along with moveFiles. The admin alone chooses it; the account keeps it.
  if (action === 'computer') {
    const place = body.place;
    if (place !== 'linux' && place !== 'boat') return send(res, 400, { error: 'place is linux or boat.' });
    const moveFiles = body.moveFiles === true;
    const r = await askAccount(name, 'PUT', '/api/settings/computer', { place, moveFiles }, 10_000);
    if (!r.status) return send(res, 502, { error: `The account ${name} isn't running: its computer can be moved once it is.` });
    if (r.status !== 200) return send(res, r.status, { error: r.data?.error || `The account ${name} didn't move its computer.` });
    const where = place === 'boat' ? 'the Boat PC' : 'this machine';
    console.log(`[front door] the admin moved the computer of the account ${name} to ${where}${moveFiles ? ', its files copied' : ''}`);
    audited('computer', { account: name, detail: `${where}${moveFiles ? ' · files copied' : ' · started empty'}` });
    return send(res, 200, { ok: true, computer: r.data.place });
  }
  // The size of the account's Boat PC (ADR 163): the admin alone chooses it, as where it is. Each machine
  // takes it when it starts next.
  if (action === 'boat-size') {
    if (typeof body.size !== 'string' || !body.size) return send(res, 400, { error: 'size is one of the sizes boat.dev makes.' });
    const r = await askAccount(name, 'PUT', '/api/settings/boat-size', { size: body.size }, 10_000);
    if (!r.status) return send(res, 502, { error: `The account ${name} isn't running: its size can be changed once it is.` });
    if (r.status !== 200) return send(res, r.status, { error: r.data?.error || `The account ${name} didn't change its size.` });
    console.log(`[front door] the admin set the size of the Boat PC of the account ${name} to ${r.data.size}`);
    audited('boat-size', { account: name, detail: r.data.size });
    return send(res, 200, { ok: true, size: r.data.size });
  }
  // "Update now" for an account that waits (ADR 053): as its owner's, to the version the admin installed.
  if (action === 'update') {
    if (!plansSwitches() || !ownUpdate(name).canUpdate) return send(res, 409, { error: `The account ${name} has no new version to switch to.` });
    askSwitch(name);
    console.log(`[front door] the admin asked to switch the account ${name} to the new version now`);
    audited('update-now', { account: name });
    tellAccountUpdate(name, { again: true });
    return send(res, 202, { ok: true, update: ownUpdate(name) });
  }
  if (action === 'sign-in-link') {
    const { url, link } = doors.newSignInLink({ origin: ORIGIN.origin, account: name });
    console.log(`[front door] the admin made a sign-in link for the account ${name} (${link.id.slice(0, 12)})`);
    audited('sign-in-link', { account: name, detail: `until ${utc(link.expires)}` });
    return send(res, 201, { url, link });
  }
  // "Sign out everywhere" (#914): every session of the account, in every app, ends; the passkeys stay. On the admin's
  // own account the admin is signed out too (the page asks first).
  if (action === 'sign-out') {
    const ended = endAllSessions(name);
    console.log(`[front door] the admin signed the account ${name} out everywhere (${ended} session${ended === 1 ? '' : 's'})`);
    audited('sign-out', { account: name, detail: `${ended} session${ended === 1 ? '' : 's'}` });
    const self = name === ADMIN;
    return send(res, 200, { ok: true, ended, ...(self ? { signIn: '/sign-in' } : {}) }, self ? { 'Set-Cookie': sessionCookie(null) } : {});
  }
  if (action === 'delete') {
    if (body.name !== name) return send(res, 400, { error: `Type the account's name, ${name}, to delete it.` });
    const boatGone = await eraseAccount(name, ADMIN);
    return send(res, 200, { ok: true, ...(boatGone?.failed ? { boat: boatGone.text } : {}) });
  }
  doors.setSuspended(name, action === 'suspend');
  console.log(`[front door] the admin ${action === 'suspend' ? 'suspended' : 'resumed'} the account ${name}`);
  audited(action, { account: name });
  askMachine(name);
  return send(res, 200, { ok: true });
}

// ---------- passing a request on ----------

// Never passed on: the account is the front door's to name, a room turn is the front door's alone to ask for (ADR 060),
// and the Chief's key belongs to the Chief's tools inside the account, which never come through here. A phone's upload
// (ADR 165) is the front door's alone to mark.
// The sandbox's request for a file (#399) and its address are the front door's alone to say, too.
const PASSED_OFF = new Set([chatgpt.HEADER, PUSH_SESSION_HEADER, 'x-botdot-account', 'x-botdot-drop', 'x-botdot-link', 'x-botdot-room', 'x-chief-key', 'x-botdot-sandbox', 'x-botdot-sites', 'connection', 'keep-alive', 'proxy-connection', 'upgrade']);
function headersFor(req, account) {
  const out = {};
  for (const [k, v] of Object.entries(req.headers)) if (!PASSED_OFF.has(k)) out[k] = v;
  const cookie = withoutSession(req);
  if (cookie) out.cookie = cookie; else delete out.cookie;
  out['x-forwarded-proto'] = ORIGIN.protocol.slice(0, -1);
  out['x-botdot-account'] = account;
  // A non-credential for matching a notification to the signed-in browser (ADR 364).
  const session = sessionOf(req);
  if (session && req.url.startsWith('/api/push/')) {
    out[PUSH_SESSION_HEADER] = pushFingerprint(session);
  }
  if (chatgptPort && account === ONE_ACCOUNT) out[chatgpt.HEADER] = String(chatgptPort);
  if (SITES_ORIGIN) out['x-botdot-sites'] = SITES_ORIGIN.origin;
  return out;
}

// path, headers: what the botdot server is sent (the request's own, by default). answered(status): told botdot's answer.
function pass(req, res, account, { path: to = req.url, headers: sent = headersFor(req, account), answered = () => {}, notRunning = NOT_RUNNING } = {}) {
  const up = http.request({ agent: ONE_ANSWER, socketPath: socketOf(account), method: req.method, path: to, headers: sent }, (answer) => {
    answered(answer.statusCode);
    const { connection, 'keep-alive': _, ...headers } = answer.headers;
    // botdot answered before the whole body came (one too large): the rest is never read, so this connection ends.
    res.writeHead(answer.statusCode, req.complete ? headers : { ...headers, connection: 'close' });
    answer.on('error', () => res.destroy()); // it broke off: so does this one
    answer.pipe(res);
  });
  up.on('error', () => {
    if (res.headersSent) return res.destroy();
    const page = to === req.url && (req.method === 'GET' || req.method === 'HEAD') && !String(req.url).startsWith('/api/');
    if (notRunning === NOT_RUNNING && beingUpdated(account)) {
      return page ? html(res, 503, pages.updating()) : send(res, 503, { error: UPDATING, updating: true }, { 'Retry-After': '15' });
    }
    // Down with nothing asked of the machine (its server or its Docker stopped): the machine is asked to start it
    // again, at most once in a few minutes, and the owner sees it starting. A job's call only learns it isn't running.
    if (!asked(account) && !(notRunning === NOT_RUNNING && revive(account))) {
      return page ? html(res, 503, pages.notRunning()) : send(res, 502, { error: notRunning });
    }
    // The machine is still making this account, or starting it again: a page says so and looks again by itself.
    const made = !making(account);
    if (page) return html(res, 503, made ? pages.starting() : pages.making());
    send(res, 503, made ? { error: STARTING, starting: true } : { error: MAKING, making: true }, { 'Retry-After': made ? '10' : '30' });
  });
  res.on('close', () => { if (!res.writableFinished) up.destroy(); });
  // A body goes on only with the header that gives its length or says it is chunked.
  if (!up.hasHeader('content-length') && !up.hasHeader('transfer-encoding')) { req.resume(); up.end(); return; }
  calls.sendOn(req, up);
}

// A job's call (ADR 026): passed to its account's botdot server without a session, which lets it in on the job's key
// alone. A wrong key, none, or an account that doesn't exist (answered as a wrong key, so that a sender without the
// key learns nothing) counts against the client, which is slowed down as sign-ins are. A call let in forgets nothing:
// a key of one job must not clear the guesses at another's; an hour without a wrong key does.
function takeCall(req, res, call) {
  if (slowedDown(req, res, callTries, 'calls with a wrong key')) return;
  const client = clientOf(req);
  if (!doors.accountExists(call.account)) {
    failedTry(callTries, client, 'calls');
    req.resume();
    return send(res, 401, { error: 'Wrong key.' });
  }
  // A suspended account's botdot server isn't running: said as for any that isn't, to a sender who may be anyone.
  if (doors.isSuspended(call.account)) { req.resume(); return send(res, 502, { error: CALL_NOT_RUNNING }); }
  const answered = (status) => { if (status === 401) failedTry(callTries, client, 'calls'); };
  pass(req, res, call.account, { path: call.path, headers: calls.callHeaders(req, call.account, client), answered, notRunning: CALL_NOT_RUNNING });
}

// A phone's request of Upload from phone (ADR 165): passed to its account's botdot server without a session, which lets
// it reach that code's page and upload alone. A code that was never made, or an account that doesn't exist (answered
// the same), counts against the client, which is slowed down as sign-ins are.
function takeDrop(req, res, drop) {
  if (slowedDown(req, res, dropTries, 'wrong codes')) return;
  const client = clientOf(req);
  if (!doors.accountExists(drop.account) || doors.isSuspended(drop.account)) {
    failedTry(dropTries, client, 'codes');
    req.resume();
    return send(res, 404, { error: 'This code has expired.' });
  }
  const answered = (status) => { if (status === 404) failedTry(dropTries, client, 'codes'); };
  pass(req, res, drop.account, { path: drop.path, headers: drops.dropHeaders(req, drop.account, client, ORIGIN.protocol.slice(0, -1)), answered, notRunning: DROP_NOT_RUNNING });
}

// An own PC's line (ADR 330): the script, the connector and the trade of a code, passed on to the account's botdot server
// without a session, marked, which lets them reach that code's parts alone. A code that was never made, or an account
// that doesn't exist (answered the same), counts against the client, which is slowed down as sign-ins are.
function takeConnect(req, res, link) {
  if (slowedDown(req, res, linkTries, 'wrong lines')) return;
  const client = clientOf(req);
  if (!doors.accountExists(link.account) || doors.isSuspended(link.account)) {
    failedTry(linkTries, client, 'lines');
    req.resume();
    return send(res, 404, { error: 'This line has expired. Make a new one in botdot\'s Settings.' });
  }
  const answered = (status) => { if (status === 404) failedTry(linkTries, client, 'lines'); };
  pass(req, res, link.account, { path: link.path, headers: ownPcLink.linkHeaders(req, link.account, client, ORIGIN.protocol.slice(0, -1)), answered, notRunning: DROP_NOT_RUNNING });
}

// The connector's WebSocket (ADR 330): passed on to its account's botdot server without a session, which lets it in on the
// PC's key alone. A wrong key, or an account that doesn't exist (answered as a wrong key), counts against the client.
function takeLinkSocket(req, socket, link) {
  const refuse = (line) => socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  const client = clientOf(req);
  if (linkTries.wait(client)) return refuse('429 Too Many Requests');
  if (!doors.accountExists(link.account)) { failedTry(linkTries, client, 'keys'); return refuse('401 Unauthorized'); }
  if (doors.isSuspended(link.account)) return refuse('503 Service Unavailable');
  const up = net.connect(socketOf(link.account));
  up.on('error', () => { refuse('502 Bad Gateway'); up.destroy(); });
  up.on('connect', () => {
    const headers = ownPcLink.linkHeaders(req, link.account, client, ORIGIN.protocol.slice(0, -1), true);
    const lines = Object.entries(headers).flatMap(([k, v]) => [].concat(v).map((x) => `${k}: ${String(x).replace(/[\r\n]/g, '')}`));
    up.write(`GET ${link.path} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
    up.once('data', (first) => {
      if (/^HTTP\/1\.1 401/.test(first.toString('latin1', 0, 16))) failedTry(linkTries, client, 'keys');
      socket.write(first);
      socket.pipe(up);
      up.pipe(socket);
    });
    up.on('close', () => socket.destroy());
    socket.on('close', () => up.destroy());
  });
}

// ---------- the server ----------

// A request whose Origin is "null" comes from a sandboxed page, such as a bot's interactive page, which may reach https:
// and so this address (ADR 363): it is answered as signed out, whatever cookie the browser sent with it. A browser sends
// a SameSite=Lax session from there in no case we know of; this keeps it so if one did. Nothing of botdot's own sends it.
const dropSandboxCookie = (req) => { if (req.headers.origin === 'null') delete req.headers.cookie; };
const server = http.createServer({ requestTimeout: 0, headersTimeout: 60_000 }, async (req, res) => {
  watchRequestBody(req);
  dropSandboxCookie(req);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  let p;
  try {
    try { p = new URL(req.url, ORIGIN.origin).pathname; } catch { return send(res, 400, { error: 'Bad address' }); }
    // OAuth navigates to 127.0.0.1, which cannot use the localhost passkey or cookie.
    // These two GETs are scoped by a one-use launch key or OAuth state in the account server.
    if (chatgpt.callbackPath(p) && chatgpt.fromBrowser(req, chatgptPort)) {
      if (!doors.accountExists(ONE_ACCOUNT) || doors.isSuspended(ONE_ACCOUNT)) return send(res, 404, { error: 'Not found' });
      return pass(req, res, ONE_ACCOUNT, { headers: {
        host: req.headers.host, 'x-botdot-account': ONE_ACCOUNT, [chatgpt.HEADER]: String(chatgptPort),
      } });
    }
    if (chatgpt.callbackPath(p)) return send(res, 404, { error: 'Not found' });
    if (String(req.headers.host || '').toLowerCase() !== ORIGIN.host) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      return res.end(`The front door answers only as ${ORIGIN.host}.`);
    }
    // A write from a page of another site can't send this header without a preflight, which nothing approves.
    // A machine of one account (the Mac app's) has no admin page (ADR 028): there /admin is the account's own.
    // A managed machine has none either, and nothing answers there (ADR 154): the fleet console is its admin.
    if (MANAGED && (p === '/admin' || p.startsWith('/admin/'))) return send(res, 404, { error: 'Not found' });
    const isAdmin = !ONE_ACCOUNT && (p === '/admin' || p.startsWith('/admin/'));
    const own = isAdmin || p === '/sign-in' || p === '/sign-in/options' || p === '/sign-in/handoff' || p === '/sign-in/agree' || p === '/sign-out' || p === '/sign-out-everywhere' || p.startsWith('/sign-up/') || p.startsWith('/front-door/');
    if (own && req.method !== 'GET' && req.headers['x-bot-dot'] !== '1') return send(res, 403, { error: 'Missing X-Bot-Dot header' });
    // An access block (#913): from there only signing in is reached, and only the admin's account gets through.
    if (!OPEN_TO_BLOCKED.has(p) && !FONTS[p] && shutOut(clientOf(req)) && !(ADMIN && doors.sessionAccount(sessionOf(req)) === ADMIN)) {
      refusalAudited('blocked', clientOf(req), 'no access', doors.sessionAccount(sessionOf(req)) || undefined);
      return refused(req, res, 403, BLOCKED);
    }
    if (req.method === 'GET' && pageScripts.has(p)) {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(pageScripts.get(p));
    }
    // The admin page's fonts, the web page's own (#22): Geist and Geist Mono from public/fonts, under its OFL.txt.
    if (FONTS[p] && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'max-age=86400' });
      return res.end(FONTS[p]);
    }
    const install = INSTALL_FILES[p];
    if (install && (req.method === 'GET' || req.method === 'HEAD')) {
      const headers = { 'Content-Type': install.type, 'Cache-Control': 'no-cache', ETag: install.etag };
      if (req.headers['if-none-match'] === install.etag) { res.writeHead(304, headers); return res.end(); }
      res.writeHead(200, { ...headers, 'Content-Length': install.body.length });
      return res.end(req.method === 'HEAD' ? undefined : install.body);
    }
    if (p === '/.well-known/assetlinks.json' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=3600' });
      return res.end(JSON.stringify(ASSET_LINKS));
    }
    if (own && (await signInRoutes(req, res, p)) !== false) return;
    const call = calls.callOf(p);
    if (call) return takeCall(req, res, call);
    if (p.startsWith('/call/')) return send(res, 404, { error: 'This is no call address.' });
    const drop = drops.dropOf(p);
    if (drop) return takeDrop(req, res, drop);
    const connect = ownPcLink.connectOf(p);
    if (connect) return takeConnect(req, res, connect);
    if (ownPcLink.linkOf(p)) { req.resume(); return send(res, 426, { error: "This is the address of an own PC's connector, which dials it as a WebSocket." }, { Upgrade: 'websocket' }); }
    // A worker fetching a preview is not a visit and must not extend an idle session.
    const visit = p !== '/api/push/preview';
    const account = doors.sessionAccount(sessionOf(req), Date.now(), { touch: visit });
    if (account && visit) doors.seen(account);
    if (account && isAdmin) return await adminRoutes(req, res, p, account);
    // A suspended account: its owner is told that and nothing else, whatever they ask, until the admin resumes it.
    if (account && doors.isSuspended(account)) {
      req.resume();
      if ((req.method === 'GET' || req.method === 'HEAD') && !p.startsWith('/api/')) return html(res, 503, doors.deletingSince(account) ? pages.deleting() : pages.paused());
      return send(res, 503, { error: PAUSED, paused: true });
    }
    if (account && calls.isPassedCall(p)) return send(res, 404, { error: 'A call goes to its call address, /call/<account>/<bot>/<job>.' });
    if (account) {
      holdOpen(account, sessionOf(req), res);
      return pass(req, res, account);
    }
    if (isAdmin && p !== '/admin') return send(res, 401, { error: 'Sign in first.', signIn: '/sign-in' });
    if (p === '/api/version' && req.method === 'GET') return send(res, 200, VERSION);
    if (!p.startsWith('/api/') && (req.method === 'GET' || req.method === 'HEAD')) { res.writeHead(302, { Location: '/sign-in', 'Cache-Control': 'no-store' }); return res.end(); }
    return send(res, 401, { error: 'Sign in first.', signIn: '/sign-in' });
  } catch (e) {
    if (!e.status) console.error(`[front door] ${req.method} ${String(chatgpt.callbackPath(p) ? p : req.url).slice(0, 100)}: ${e.stack || e.message}`);
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong' }, e.status === 413 ? { Connection: 'close' } : {});
    else res.destroy();
  }
});

// A WebSocket (a bot's live screen): passed on as it is, with the account named, once its session is known.
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  dropSandboxCookie(req);
  // An own PC's connector has no session: its key is what lets it in (takeLinkSocket).
  let link = null;
  try { if (String(req.headers.host || '').toLowerCase() === ORIGIN.host) link = ownPcLink.linkOf(new URL(req.url, ORIGIN.origin).pathname); } catch { /* a bad address is no connector's */ }
  if (link) {
    if (shutOut(clientOf(req))) return void socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    return takeLinkSocket(req, socket, link);
  }
  const account = String(req.headers.host || '').toLowerCase() === ORIGIN.host ? doors.sessionAccount(sessionOf(req)) : null;
  if (!account) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
  if (account !== ADMIN && shutOut(clientOf(req))) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
  if (doors.isSuspended(account)) { socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
  holdOpen(account, sessionOf(req), socket);
  const up = net.connect(socketOf(account));
  up.on('error', () => { socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); up.destroy(); });
  up.on('connect', () => {
    const headers = { ...headersFor(req, account), connection: 'Upgrade', upgrade: req.headers.upgrade };
    const lines = Object.entries(headers).flatMap(([k, v]) => [].concat(v).map((x) => `${k}: ${String(x).replace(/[\r\n]/g, '')}`));
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
    if (head.length) up.write(head);
    socket.pipe(up);
    up.pipe(socket);
    up.on('close', () => socket.destroy());
    socket.on('close', () => up.destroy());
  });
});

// ---------- the sandbox's own address: bots' interactive pages (#399, ADR 072) ----------

// A file of an interactive page: GET /<account>/<token>/<path>, the token signed by that account's botdot server for its
// owner alone and for a short while. Passed on without a cookie or any header of the browser's, and answered with
// the sandbox's rules whatever botdot says: the page runs in a sandbox of its own (no origin, so no cookie, storage or
// API of the front door's), loads its own files under its own address, and is framed by the front door's own page alone.
// A bot's page may also load and fetch from https: and wss: addresses (ADR 363), never plain http:; an HTML file the owner
// opened (ADR 281, 282) loads only its own files. botdot says which it is (x-botdot-sandbox-kind: page), and a missing or
// other word is the closed rules. A request on this address never reaches any other route.
const SITES_PATH = /^\/([a-z][a-z0-9-]{1,23})\/([A-Za-z0-9_-]{10,400}\.[A-Za-z0-9_-]{32})\/([^#]*)$/;
function sitesHeaders(prefix, internet = false) {
  const own = `${SITES_ORIGIN.origin}${prefix}`;
  const web = internet ? ' https:' : '';
  return {
    'Content-Security-Policy': [
      'sandbox allow-scripts', "default-src 'none'", `script-src ${own}${web} 'unsafe-inline'`, `style-src ${own}${web} 'unsafe-inline'`, `img-src ${own}${web} data: blob:`,
      `font-src ${own}${web} data:`, `media-src ${own}${web} data: blob:`, `connect-src ${own}${internet ? ' https: wss:' : ''}`, "worker-src 'none'", "frame-src 'none'", "object-src 'none'",
      "form-action 'none'", "base-uri 'none'", `frame-ancestors ${ORIGIN.origin}`,
    ].join('; '),
    // The page's own origin is opaque, so its scripts and its fetch of data.json are requests from another origin.
    'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), serial=(), bluetooth=(), payment=()',
    'X-Robots-Tag': 'noindex',
  };
}
function sitesAnswer(req, res) {
  const fail = (status, text) => {
    req.resume();
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "sandbox; default-src 'none'" });
    res.end(text);
  };
  if (String(req.headers.host || '').toLowerCase() !== SITES_ORIGIN.host) return fail(403, `This address answers only as ${SITES_ORIGIN.host}.`);
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'Only pages are read here.');
  const m = String(req.url || '').split('?')[0].match(SITES_PATH); // a query (a bundle's cache busting) is dropped
  if (!m || !doors.accountExists(m[1]) || doors.isSuspended(m[1])) return fail(404, 'Not found');
  const [, account, token, rest] = m;
  const headers = { host: 'sandbox', 'x-botdot-account': account, 'x-botdot-sandbox': '1', ...(req.headers['if-none-match'] ? { 'if-none-match': String(req.headers['if-none-match']).slice(0, 200) } : {}) };
  const up = http.request({ agent: ONE_ANSWER, socketPath: socketOf(account), method: req.method, path: `/sandbox/${token}/${rest}`, headers, timeout: 30_000 }, (answer) => {
    const out = sitesHeaders(`/${account}/${token}/`, answer.headers['x-botdot-sandbox-kind'] === 'page');
    for (const k of ['content-type', 'content-length', 'etag', 'cache-control']) if (answer.headers[k]) out[k] = answer.headers[k];
    res.writeHead(answer.statusCode, out);
    answer.on('error', () => res.destroy());
    answer.pipe(res);
  });
  up.on('timeout', () => up.destroy());
  up.on('error', () => { if (res.headersSent) res.destroy(); else fail(502, "This account's botdot server isn't running. Try again in a moment."); });
  res.on('close', () => { if (!res.writableFinished) up.destroy(); });
  up.end();
}
const SITES_PORT = Number(process.env.FRONT_DOOR_SITES_PORT) || 4701;
if (SITES_ORIGIN) {
  const sites = http.createServer((req, res) => {
    try { sitesAnswer(req, res); } catch (e) { console.error(`[front door] sandbox: ${e.message}`); if (!res.headersSent) { res.writeHead(500); res.end(); } else res.destroy(); }
  });
  sites.on('upgrade', (req, socket) => socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'));
  // A port taken leaves interactive pages closed, never the front door.
  sites.on('error', (e) => console.error(`Interactive pages can't open on ${HOST}:${SITES_PORT}: ${e.message}`));
  sites.listen(SITES_PORT, HOST, () => console.log(`Interactive pages are at ${SITES_ORIGIN.origin} (listening on ${HOST}:${SITES_PORT})`));
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(0));

server.listen(PORT, HOST, () => {
  console.log(`The front door is at ${ORIGIN.origin} (listening on ${HOST}:${PORT})`);
  // Which Android builds sign in, said once: a build the asset links leave out finds no passkey on the phone (#82).
  for (const s of ANDROID_GIVEN.filter((s) => !isFingerprint(s))) {
    console.log(`[front door] FRONT_DOOR_ANDROID_KEYS: "${s.slice(0, 120)}" is no SHA-256 fingerprint (AA:BB:…, 32 pairs), so it is left out`);
  }
  const more = ANDROID_KEYS.length - 1;
  console.log(ANDROID_GIVEN.length
    ? `[front door] the Android app signs in as botdot's release build and with ${more} more key${more === 1 ? '' : 's'} from FRONT_DOOR_ANDROID_KEYS`
    : "[front door] FRONT_DOOR_ANDROID_KEYS is not set: the Android app signs in only as botdot's release build; a build of your own needs its signing key's SHA-256 there (docs/install-linux.md)");
  // Until the first account is made, every start prints a link that makes it: the admin's own (ADR 028).
  if (!doors.accountCount() && !ONE_ACCOUNT && !MANAGED) {
    const { url } = doors.newSignUpLink({ origin: ORIGIN.origin, account: ADMIN });
    console.log(`Sign-up link for the first account${ADMIN ? `, ${ADMIN},` : ''} which is the admin's: ${url}`);
  }
});
