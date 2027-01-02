// @ts-check
// What the front door keeps (ADR 028): accounts, their passkeys, the sessions signed in with them, sign-up links and
// the admin's sign-in links, the accounts the admin deleted (their names only, which root's step reads), and each
// account's share of the machine (the default, and an account's own, which root's step applies), whether an account
// updates automatically and the admin's deadline for those that don't (ADR 053), and the feedback an
// account's owner sent (#216): what they typed and the screenshots they added (#223), with an id, the account, the time,
// the app and the version. One file, front-door.json, private to the front door's user, read again when another process
// (the command that makes a sign-up link) changed it. A session and a sign-up link are kept as their SHA-256 only: the
// file never holds what lets someone in. Nothing else that belongs inside an account is here.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const capacity = require('./capacity');
const blockRules = require('./blocks');
const { cleanPicture } = require('./clean-picture');

const LINK_DAYS = 7;
// A sign-in link (the admin's, for an owner who lost every device) gives a way into an account that exists: one day.
const SIGN_IN_LINK_DAYS = 1;
const DAY = 24 * 3600_000;
// How stale an account's "last seen" may get before a request writes it again: not every request rewrites the file.
const SEEN_EVERY = 5 * 60_000;
// A session unused this long ends (#914): one in use goes on, whatever its age. Its last use is written as an
// account's last seen is, at most every SEEN_EVERY. A session kept before #914 has no `lastUsed`: it counts from its
// creation.
const SESSION_DAYS = 90;
// Also the name of the account's socket folder, of its Linux user (botdot-<name>, at most 31 characters) and, later,
// in its call addresses.
const ACCOUNT_NAME = /^[a-z][a-z0-9-]{1,23}$/;
const NAME_RULE = "An account's name is 2 to 24 lowercase letters, digits and dashes, starting with a letter.";
const APPS = ['web', 'android', 'desktop', 'ios'];
// An account's share of the machine (ADR 028): CPUs and GB of RAM (hard limits, and the limits of the account's one
// computer, ADR 035, #108), and GB of disk. The same default for every account unless the admin gives one its own.
// The default RAM holds an idle account and its computer (ADR 028, "Spike result"); the default disk holds its images
// (7.2 GB) and its data.
const DEFAULT_SHARE = { cpu: 2, ram: 5, disk: 30 };
// On a machine whose RAM root's step measured, the default RAM is half of it, at least DEFAULT_SHARE's (install.sh
// DEFAULT_RAM has the same rule): under gVisor a sandbox keeps its file cache in its own memory, so an account held to
// 4 GB on a 16 GB machine filled it and thrashed its disk (#126). It is never more than the machine less the 2 GB the
// system keeps (RESERVE in capacity.js), and never below the 2 GB a share can be: a 2 GB machine gives 2 GB, not 5 (#1557).
// Bytes of RAM in, whole GB out.
const SYSTEM_RESERVE_GB = 2;
const defaultRam = (ramTotal) => {
  if (!Number.isFinite(ramTotal) || ramTotal <= 0) return DEFAULT_SHARE.ram;
  const gb = Math.round(ramTotal / 2 ** 30);
  const fits = Math.max(SHARE_RANGE.ram[0], gb - SYSTEM_RESERVE_GB);
  return Math.min(SHARE_RANGE.ram[1], fits, Math.max(DEFAULT_SHARE.ram, Math.floor(gb / 2)));
};
const SHARE_RANGE = { cpu: [1, 256], ram: [2, 4096], disk: [12, 100000] };
const SHARE_RULE = 'A share is whole numbers: 1 to 256 CPUs, 2 to 4096 GB of RAM and 12 to 100000 GB of disk.';
// A share as it is kept and handed out: { cpu, ram, disk }. One kept before #108 also has `computers` (how many of the
// bots' computers ran at once), which is read without it, as is one an older admin page sends.
const shareOf = (share) => ({ cpu: share.cpu, ram: share.ram, disk: share.disk });
// A share from the admin page, checked: { cpu, ram, disk }, or throws with the status 400.
function checkShare(share) {
  const ok = share && typeof share === 'object' && Object.keys(SHARE_RANGE).every((k) => Number.isInteger(share[k]) && share[k] >= SHARE_RANGE[k][0] && share[k] <= SHARE_RANGE[k][1]);
  if (!ok) throw Object.assign(new Error(SHARE_RULE), { status: 400 });
  return shareOf(share);
}

// An account whose owner chose "When I say" waits for them on the version it ran, at most this many days
// after the admin's update (ADR 053): then it is switched without them. The admin sets it on the admin page.
const UPDATE_DAYS = 7;
// When an account moves to a new version, its owner's choice (ADR 271); `night` is the default.
const UPDATE_WHEN = ['ready', 'night', 'manual'];
const UPDATE_WHEN_RULE = 'when is ready, night or manual.';
const UPDATE_DAYS_RANGE = [1, 60];
const UPDATE_DAYS_RULE = 'The deadline is a whole number of days, 1 to 60.';

// Feedback (#216): a bug or a feature request an owner sends the admin from Settings' neighbour, on the web page or
// in the Android app. Only what they typed is kept, with the account, the time, the kind, the app and the version.
const FEEDBACK_KINDS = ['bug', 'feature'];
const FEEDBACK_MAX = 2000; // characters of text
const FEEDBACK_KEPT = 1000; // reports kept: past that, the oldest goes
const FEEDBACK_PER_HOUR = 10; // reports one account sends in an hour
const REFUSED_PER_HOUR = 20; // reports of one account refused in an hour for a picture that can't be cleaned: past that, it sends text alone
const FEEDBACK_ID = /^[0-9a-f]{32}$/;
const fail = (status, message) => Object.assign(new Error(message), { status });
// Screenshots a report may hold (#223): at most 3, each at most 5 MB, as PNG, JPEG or WebP, its type read from its first
// bytes and never from what the app says. No SVG (it can carry script) and no GIF. Each is its own file in
// feedback-screenshots/, beside front-door.json, and the report keeps only its type and size. Past 500 MB of them on
// the machine, the oldest reports' screenshots go first, and those reports keep their text.
const SCREENSHOTS_MAX = 3;
const SCREENSHOT_BYTES = 5 * 1024 * 1024;
const SCREENSHOTS_KEPT_BYTES = 500 * 1024 * 1024;
const SCREENSHOT_RULE = 'A screenshot is a PNG, JPEG or WebP picture.';
// The type of a picture from its first bytes, or null for anything else.
function pictureType(b) {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
// A screenshot's bytes, or throws when they are over the 5 MB. i: its place in the report.
const fits = (/** @type {Buffer} */ b, /** @type {number} */ i) => {
  if (b.length > SCREENSHOT_BYTES) throw fail(400, `Screenshot ${i + 1} is ${(b.length / 1024 / 1024).toFixed(1)} MB: each can be at most 5 MB.`);
  return b;
};
// The screenshots a report was sent with, as sent, checked: [{ type, bytes }], or throws with the status 400 in plain words.
// Each comes as { data: base64 } (a type sent with it is not read).
function checkScreenshots(list) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw fail(400, 'The screenshots are a list.');
  if (list.length > SCREENSHOTS_MAX) throw fail(400, `That is ${list.length} screenshots: at most ${SCREENSHOTS_MAX} go in one report.`);
  return list.map((s, i) => {
    const data = s && typeof s === 'object' ? s.data : null;
    if (typeof data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw fail(400, `Screenshot ${i + 1} isn't a picture. ${SCREENSHOT_RULE}`);
    const bytes = fits(Buffer.from(data, 'base64'), i);
    const type = pictureType(bytes);
    if (!type) throw fail(400, `Screenshot ${i + 1} isn't a PNG, JPEG or WebP picture. ${SCREENSHOT_RULE}`);
    return { type, bytes };
  });
}
// The same without what each carries beside the picture, such as the place it was taken (clean-picture.js): these
// are what is kept and passed on. Throws with the status 400 for one that can't be cleaned.
/** @param {{ type: string, bytes: Buffer }[]} shots */
function cleanScreenshots(shots) {
  return shots.map(({ type, bytes }, i) => {
    const clean = cleanPicture(type, bytes);
    if (!clean) throw fail(400, `Screenshot ${i + 1} can't be read: the file may be damaged. Remove it, or add another one.`);
    return { type, bytes: fits(clean, i) }; // it can have grown a little
  });
}

// Whether a sign-up link still makes an account: not used, not revoked, not ended.
const isOpen = (link, now) => !!link && !link.usedAt && !link.revokedAt && Date.parse(link.expires) > now;
const hash = (secret) => crypto.createHash('sha256').update(String(secret)).digest('hex');
const secret = () => crypto.randomBytes(32).toString('base64url');
// A link as the admin page shows it.
function shown(id, link, now) {
  const state = link.usedAt ? 'used' : isOpen(link, now) ? 'open' : 'ended';
  const out = { id, created: link.created, expires: link.expires, state };
  for (const k of ['for', 'signIn', 'account', 'usedAt', 'revokedAt']) if (link[k]) out[k] = link[k];
  return out;
}

// machineRam: the machine's bytes of RAM as root's step measured them, or null while unknown.
// share: the default share in place of DEFAULT_SHARE and half the machine's RAM: a managed machine's (ADR 154).
// screenshotsKept: the bytes of Feedback screenshots kept on the machine (SCREENSHOTS_KEPT_BYTES; smaller in tests).
// plansSwitches: whether the front door plans this machine's switches (ADR 271, #1689): then every account says `autoUpdate: false`.
function open(dir, { machineRam = () => null, share = null, screenshotsKept = SCREENSHOTS_KEPT_BYTES, plansSwitches = false } = {}) {
  const fallback = () => (share ? shareOf(share) : { ...DEFAULT_SHARE, ram: defaultRam(machineRam()) });
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const FILE = path.join(dir, 'front-door.json');
  const SHOTS = path.join(dir, 'feedback-screenshots');
  const shotFile = (id, n) => path.join(SHOTS, `${id}-${n}`);
  // A report's screenshot files go: when it goes, its account goes, or the machine keeps too many.
  const dropShots = (report) => { for (let n = 0; n < (report.screenshots?.length || 0); n++) fs.rmSync(shotFile(report.id, n), { force: true }); };
  /** @type {Map<string, number[]>} */
  const refused = new Map(); // account -> when a picture of its could not be cleaned; those older than an hour don't count
  let cache = null;
  let cachedAt = null;

  function load() {
    let stat = null;
    try { stat = fs.statSync(FILE); } catch { /* none yet */ }
    const stamp = stat ? `${stat.mtimeMs}:${stat.size}:${stat.ino}` : 'none';
    if (cache && cachedAt === stamp) return cache;
    const empty = { accounts: {}, passkeys: {}, sessions: {}, signUpLinks: {}, deleted: {}, share: null, feedback: [] };
    cache = stat ? { ...empty, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) } : empty;
    cachedAt = stamp;
    return cache;
  }
  function save(data) {
    settleWhen(data);
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
    cache = null;
  }
  const change = (fn) => { const data = load(); const out = fn(data); save(data); return out; };

  // ---------- sign-up links ----------

  // A new sign-up link: { url, expires }. origin: the front door's address. account: the one account it may make
  // (the install's link makes the admin's), or any name the person picks. Throws with a status when that account
  // exists already.
  // replace: the account's older open sign-up links are revoked with it, so that only the newest one works (#1279);
  // revoked says how many.
  function newSignUpLink({ origin, account = null, replace = false, now = Date.now() }) {
    if (account !== null && !ACCOUNT_NAME.test(account)) throw Object.assign(new Error(NAME_RULE), { status: 400 });
    if (account !== null && accountExists(account)) throw Object.assign(new Error(`The account ${account} exists already.`), { status: 409 });
    const token = secret();
    const expires = now + LINK_DAYS * DAY;
    const id = hash(token);
    let revoked = 0;
    const link = change((d) => {
      if (replace && account) revoked = revokeFor(d, account, now);
      return (d.signUpLinks[id] = { created: new Date(now).toISOString(), expires: new Date(expires).toISOString(), ...(account ? { for: account } : {}) });
    });
    return { url: `${origin}/sign-up/${token}`, expires, link: shown(id, link, now), revoked };
  }
  // Revokes, in d, every open sign-up link for the account `account` (not a sign-in link, not one for any name): how many.
  function revokeFor(d, account, now) {
    let n = 0;
    for (const link of Object.values(d.signUpLinks)) {
      if (link.signIn || link.for !== account || !isOpen(link, now)) continue;
      link.revokedAt = new Date(now).toISOString();
      n++;
    }
    return n;
  }
  // The fleet console cancels the sign-up links it made for the account `account` (#1279): every open one is revoked.
  // How many; 0 when it has none. Throws with a status (400) for a name that isn't one.
  function revokeSignUpLinks(account, now = Date.now()) {
    if (typeof account !== 'string' || !ACCOUNT_NAME.test(account)) throw Object.assign(new Error(NAME_RULE), { status: 400 });
    return change((d) => revokeFor(d, account, now));
  }
  // A new sign-in link for the account `account`, which exists: { url, expires, link }. Opened, it makes a new passkey
  // for that account (an owner who lost every device), once, within SIGN_IN_LINK_DAYS. It goes where a sign-up link
  // goes, /sign-up/<token>, and is listed with them (signIn: true). Throws with a status when there is no such account.
  function newSignInLink({ origin, account, now = Date.now() }) {
    if (!accountExists(account)) throw Object.assign(new Error(`There is no account ${account}.`), { status: 404 });
    const token = secret();
    const expires = now + SIGN_IN_LINK_DAYS * DAY;
    const id = hash(token);
    const link = change((d) => (d.signUpLinks[id] = { created: new Date(now).toISOString(), expires: new Date(expires).toISOString(), for: account, signIn: true }));
    return { url: `${origin}/sign-up/${token}`, expires, link: shown(id, link, now) };
  }
  // The open link for this token, or null: unknown, used, revoked or ended.
  function openLink(token, now = Date.now()) {
    const link = load().signUpLinks[hash(token)];
    return isOpen(link, now) ? link : null;
  }
  // Whether this token's link was revoked before it was used: { signIn } when it was, else null.
  function revokedLink(token) {
    const link = load().signUpLinks[hash(token)];
    return link && link.revokedAt && !link.usedAt ? { signIn: !!link.signIn } : null;
  }

  // Every sign-up link, newest first, as the admin page lists them: { id, created, expires, state, for?, signIn?,
  // account?, usedAt?, revokedAt? }. id is the link's hash, which lets nobody in. state: 'open', 'used' (account: the account it
  // made) or 'ended' (it ran out, or the admin revoked it: revokedAt).
  function listLinks(now = Date.now()) {
    return Object.entries(load().signUpLinks).map(([id, link]) => shown(id, link, now))
      .sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0));
  }
  // The admin revokes an open link: it makes no account from now on. Throws with a status when there is no such link
  // (404) or it is not open (409). The link as listed.
  function revokeLink(id, now = Date.now()) {
    return change((d) => {
      const link = typeof id === 'string' && Object.hasOwn(d.signUpLinks, id) ? d.signUpLinks[id] : null;
      if (!link) throw Object.assign(new Error('There is no such sign-up link.'), { status: 404 });
      if (!isOpen(link, now)) throw Object.assign(new Error('This sign-up link was used or has ended.'), { status: 409 });
      link.revokedAt = new Date(now).toISOString();
      return shown(id, link, now);
    });
  }

  // ---------- accounts and passkeys ----------

  const accountExists = (name) => Object.hasOwn(load().accounts, name);
  // The name an account signs in with (its passkey's): the one its owner chose at sign-up, else the account's own.
  const loginOf = (name) => (accountExists(name) ? load().accounts[name].login || name : null);
  // Whether another account than `except` has this name, as its own or as its sign-in name.
  const nameTaken = (d, login, except = null) => Object.entries(d.accounts).some(([n, a]) => n !== except && (n === login || a.login === login));
  const loginTaken = (login, except = null) => nameTaken(load(), login, except);
  const checkLogin = (d, name, login) => {
    if (login === name) return;
    if (!ACCOUNT_NAME.test(login)) throw Object.assign(new Error(NAME_RULE), { status: 400 });
    if (nameTaken(d, login, name)) throw Object.assign(new Error('That name is taken.'), { status: 409 });
  };
  const accountCount = () => Object.keys(load().accounts).length;

  // The account from an open sign-up link, with its first passkey. The link is used by it. Throws with a status
  // when the link is no longer open or the name was taken meanwhile.
  // terms: the version of the terms and privacy policy its owner agreed to (#987), kept with the time, or none.
  function createAccount({ token, name, login = name, userId, passkey, terms = null, now = Date.now() }) {
    return change((d) => {
      const link = d.signUpLinks[hash(token)];
      if (!isOpen(link, now)) throw Object.assign(new Error('This sign-up link was used or has ended.'), { status: 410 });
      if (link.signIn) throw Object.assign(new Error('This link makes a new passkey for an account that exists.'), { status: 400 });
      if (link.for && link.for !== name) throw Object.assign(new Error(`This sign-up link is for the account ${link.for}.`), { status: 400 });
      if (nameTaken(d, name)) throw Object.assign(new Error('That name is taken.'), { status: 409 });
      checkLogin(d, name, login);
      if (Object.hasOwn(d.passkeys, passkey.id)) throw Object.assign(new Error('That passkey belongs to an account already.'), { status: 409 });
      const at = new Date(now).toISOString();
      link.usedAt = at;
      link.account = name;
      d.accounts[name] = { created: at, userId, ...(login !== name ? { login } : {}), ...(terms ? { terms: { version: terms, at } } : {}) };
      delete d.deleted[name];
      d.passkeys[passkey.id] = { account: name, alg: passkey.alg, jwk: passkey.jwk, signCount: passkey.signCount, created: at };
    });
  }
  // A new passkey for an account that exists, from the admin's open sign-in link for it, which it uses. Every session
  // of the account ends (its owner lost the devices they were on); its other passkeys stay. Throws with a status when
  // the link is no longer open or the account is gone.
  function addPasskey({ token, name, passkey, now = Date.now() }) {
    return change((d) => {
      const link = d.signUpLinks[hash(token)];
      if (!isOpen(link, now) || !link.signIn) throw Object.assign(new Error('This sign-in link was used or has ended.'), { status: 410 });
      if (link.for !== name || !Object.hasOwn(d.accounts, name)) throw Object.assign(new Error(`This sign-in link is for the account ${link.for}.`), { status: 400 });
      if (Object.hasOwn(d.passkeys, passkey.id)) throw Object.assign(new Error('That passkey belongs to an account already.'), { status: 409 });
      const at = new Date(now).toISOString();
      link.usedAt = at;
      link.account = name;
      d.passkeys[passkey.id] = { account: name, alg: passkey.alg, jwk: passkey.jwk, signCount: passkey.signCount, created: at };
      for (const h of Object.keys(d.sessions)) if (d.sessions[h].account === name) delete d.sessions[h];
    });
  }
  // The account's own user handle, which a new passkey of it is made with.
  const userIdOf = (name) => (accountExists(name) ? load().accounts[name].userId : null);

  // ---------- the admin's accounts ----------

  // Every account, by name, as the admin page lists it: { name, created, lastSeen, share, ownShare, updateWhen, autoUpdate, suspended? }.
  // Nothing else: the front door holds nothing from inside an account, and this is all it shows of one.
  function listAccounts() {
    const d = load();
    return Object.entries(d.accounts).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, a]) => ({
      name, created: a.created, lastSeen: a.lastSeen || null, share: shareOf(a.share || d.share || fallback()), ownShare: !!a.share,
      updateWhen: whenOf(a), autoUpdate: whenOf(a) !== 'manual', ...(a.suspended ? { suspended: a.suspended } : {}), ...(a.held ? { held: a.held } : {}), ...(a.moving ? { moving: a.moving } : {}),
    }));
  }

  // ---------- shares of the machine ----------

  // The share every account has unless the admin gave it its own.
  const defaultShare = () => shareOf(load().share || fallback());
  // The admin sets the default share: { cpu, ram, disk }. Returns the accounts it applies to (those
  // without a share of their own), which the machine is asked about. Throws with the status 400 for a share that isn't one.
  function setDefaultShare(share) {
    const checked = checkShare(share);
    return change((d) => {
      d.share = checked;
      return Object.keys(d.accounts).filter((name) => !d.accounts[name].share).sort();
    });
  }
  // The admin gives one account its own share, or with null, the default again. Throws with a status: 400 for a share
  // that isn't one, 404 for no such account.
  function setAccountShare(name, share) {
    const checked = share === null ? null : checkShare(share);
    return change((d) => {
      const a = typeof name === 'string' && Object.hasOwn(d.accounts, name) ? d.accounts[name] : null;
      if (!a) throw Object.assign(new Error(`There is no account ${name}.`), { status: 404 });
      if (checked) a.share = checked; else delete a.share;
      return shareOf(a.share || d.share || fallback());
    });
  }
  // ---------- when an account switches to a new version (ADR 053) ----------

  // When the account moves to a new version, its owner's choice (ADR 271): `ready` (as soon as it is ready), `night`
  // (at night, when idle: the default) or `manual` (when they say). Read from `updateWhen`; an entry from before it has
  // none: `autoUpdate: false` reads as `manual`, no field as `night`, and so does a value this version doesn't know.
  const whenOf = (a) => (UPDATE_WHEN.includes(a.updateWhen) ? a.updateWhen : a.autoUpdate === false ? 'manual' : 'night');
  const updateWhen = (name) => (accountExists(name) ? whenOf(load().accounts[name]) : 'night');
  // What an account's entry says of it: `updateWhen` in words, and `autoUpdate`, the field root's step reads to leave an
  // account waiting (ADR 053). Where the front door plans the switches (plansSwitches, ADR 271, #1689) it is `false` for
  // every account: root's step carries out the switch it is asked for and never one of its own, so the admin's "Update
  // every account" only downloads. Where it doesn't (a managed machine, a machine of several accounts with no admin: no
  // one asks for a switch there) it is the old rule, `false` for `manual` alone, so the other accounts still switch by
  // root's step. The one place that writes them, so the two never disagree.
  const pinsOf = (when) => (plansSwitches || when === 'manual' ? false : undefined);
  function keepWhen(a, when) {
    a.updateWhen = when;
    const pin = pinsOf(when);
    if (pin === false) a.autoUpdate = false; else delete a.autoUpdate;
  }
  // Every account's entry says both as the rule above wants; true when one didn't, and was settled. An entry from before
  // reads as it always did (whenOf), so the owner's choice is put in words before `autoUpdate` is rewritten.
  function settleWhen(d) {
    let changed = false;
    for (const a of Object.values(d.accounts)) {
      if (!a || typeof a !== 'object') continue;
      const when = whenOf(a);
      if (a.updateWhen !== when || a.autoUpdate !== pinsOf(when)) { keepWhen(a, when); changed = true; }
    }
    return changed;
  }
  // The accounts it has already, settled as the front door starts: pinned where it plans the switches, un-pinned where
  // it no longer does.
  function pinUpdates() {
    const d = load();
    if (settleWhen(d)) save(d);
  }
  // Its owner chooses. Throws with the status 400 for anything but one of the three, 404 for no such account.
  function setUpdateWhen(name, when) {
    if (!UPDATE_WHEN.includes(when)) throw fail(400, UPDATE_WHEN_RULE);
    return change((d) => {
      const a = typeof name === 'string' && Object.hasOwn(d.accounts, name) ? d.accounts[name] : null;
      if (!a) throw fail(404, `There is no account ${name}.`);
      keepWhen(a, when);
      return when;
    });
  }
  // What an app older than "when" shows as "Update automatically": anything but `manual`. (Not what root's step reads:
  // that is `autoUpdate` in the entry, pinned to false for every account where the front door plans the switches.)
  const autoUpdate = (name) => updateWhen(name) !== 'manual';
  // "Tonight" (#1689): the owner's one-time choice for the version that waits, as "at night, when idle" for it alone. Kept
  // for one version at a time, named by `key` (the version it waits for): a later version asks again.
  const updatePlan = (name, key) => {
    const p = accountExists(name) ? load().accounts[name].updatePlan : null;
    return p && p.for === key && p.plan === 'night' ? 'night' : null;
  };
  function setUpdatePlan(name, key, plan) {
    if (plan !== 'night' || typeof key !== 'string' || !key) throw fail(400, 'plan is night.');
    return change((d) => {
      const a = typeof name === 'string' && Object.hasOwn(d.accounts, name) ? d.accounts[name] : null;
      if (!a) throw fail(404, `There is no account ${name}.`);
      a.updatePlan = { for: key, plan };
      return plan;
    });
  }
  // The days a waiting account waits at most, and the admin setting them.
  const updateDays = () => (Number.isInteger(load().updateDays) ? load().updateDays : UPDATE_DAYS);
  function setUpdateDays(days) {
    if (!Number.isInteger(days) || days < UPDATE_DAYS_RANGE[0] || days > UPDATE_DAYS_RANGE[1]) throw fail(400, UPDATE_DAYS_RULE);
    return change((d) => { d.updateDays = days; return days; });
  }

  // The most accounts this machine takes (#912), the admin's; null for none. Throws with the status 400 for one that
  // isn't a whole number or null.
  const maxAccounts = () => (Number.isInteger(load().maxAccounts) ? load().maxAccounts : null);
  function setMaxAccounts(value) {
    const max = capacity.checkMax(value);
    return change((d) => { if (max === null) delete d.maxAccounts; else d.maxAccounts = max; return max; });
  }

  // Blocked addresses and the daily limit of new accounts per address (#913, lib/front-door/blocks.js). A block that
  // ended is dropped from the file the next time the list changes, and is never handed out.
  const blocks = (now = Date.now()) => (Array.isArray(load().blocks) ? load().blocks : []).filter((b) => blockRules.live(b, now));
  function addBlock(body, now = Date.now()) {
    const block = blockRules.checkBlock(body, now);
    return change((d) => {
      const kept = (Array.isArray(d.blocks) ? d.blocks : []).filter((b) => blockRules.live(b, now));
      if (kept.length >= blockRules.MAX_BLOCKS) throw fail(409, `At most ${blockRules.MAX_BLOCKS} blocks. Remove one first.`);
      d.blocks = [...kept, block];
      return block;
    });
  }
  // The block removed, or throws with the status 404 when there is none of that id.
  function removeBlock(id, now = Date.now()) {
    return change((d) => {
      const all = Array.isArray(d.blocks) ? d.blocks : [];
      const block = all.find((b) => b.id === id && blockRules.live(b, now));
      if (!block) throw fail(404, 'No such block.');
      d.blocks = all.filter((b) => b !== block && blockRules.live(b, now));
      return block;
    });
  }
  const signUpLimit = () => (Number.isInteger(load().signUpLimit) ? load().signUpLimit : blockRules.LIMIT);
  function setSignUpLimit(value) {
    const limit = blockRules.checkLimit(value);
    return change((d) => { if (limit === blockRules.LIMIT) delete d.signUpLimit; else d.signUpLimit = limit; return limit; });
  }
  // When accounts were made from this address (limitKey) in the last 24 hours, oldest first.
  const signUpsFrom = (key, now = Date.now()) => ((load().signUps || {})[key] || []).filter((at) => now - Date.parse(at) < blockRules.DAY);
  // An account was made from this address: kept for 24 hours.
  function countSignUp(key, now = Date.now()) {
    change((d) => {
      const all = d.signUps && typeof d.signUps === 'object' ? d.signUps : {};
      for (const k of Object.keys(all)) { all[k] = all[k].filter((at) => now - Date.parse(at) < blockRules.DAY); if (!all[k].length) delete all[k]; }
      all[key] = [...(all[key] || []), new Date(now).toISOString()];
      d.signUps = all;
    });
  }

  const isSuspended = (name) => accountExists(name) && !!load().accounts[name].suspended;
  // The account was reached with one of its sessions: kept as its last seen, at most every SEEN_EVERY.
  function seen(name, now = Date.now()) {
    const a = accountExists(name) ? load().accounts[name] : null;
    if (!a || (a.lastSeen && now - Date.parse(a.lastSeen) < SEEN_EVERY)) return;
    change((d) => { if (d.accounts[name]) d.accounts[name].lastSeen = new Date(now).toISOString(); });
  }
  // The admin suspends (true) or resumes (false) an account. Throws with a status: 404 no such account, 409 when it is
  // suspended already, or running already.
  // `deleting` (#1313): a managed machine's owner asked for the account to be deleted, which suspends it until the
  // fleet console erases the machine; a resume drops the request with the suspension.
  function setSuspended(name, suspended, now = Date.now(), { deleting = false } = {}) {
    return change((d) => {
      const a = typeof name === 'string' && Object.hasOwn(d.accounts, name) ? d.accounts[name] : null;
      if (!a) throw Object.assign(new Error(`There is no account ${name}.`), { status: 404 });
      if (!!a.suspended === suspended) throw Object.assign(new Error(suspended ? `The account ${name} is suspended already.` : `The account ${name} isn't suspended.`), { status: 409 });
      // A resume ends a move's hold too, so a later release lifts no suspension made after it.
      if (suspended) a.suspended = new Date(now).toISOString(); else { delete a.suspended; delete a.deleting; delete a.held; delete a.moving; delete a.paused; }
      if (suspended && deleting) a.deleting = a.suspended;
    });
  }
  // The fleet console holds an account still while it moves to another machine (ADR 254): suspended from its last
  // backup on, so nothing it writes after is lost, and marked `held`, so that only such a hold is let go of, never a
  // suspension the admin or the console's customer made. Returns whether it changed. Throws with a status 404 when
  // there is no such account.
  /** @param {string} name @param {boolean | 'keep' | 'back'} on @param {number} [now] */
  function holdAccount(name, on, now = Date.now()) {
    let changed = false;
    change((d) => {
      const a = typeof name === 'string' && Object.hasOwn(d.accounts, name) ? d.accounts[name] : null;
      if (!a) throw Object.assign(new Error(`There is no account ${name}.`), { status: 404 });
      if (on === true && !a.suspended) { a.suspended = new Date(now).toISOString(); a.held = a.suspended; changed = true; }
      // `moving` whoever suspended it: the machine-wide resume leaves it still until the move lets go of it.
      if (on === true && !a.moving) { a.moving = new Date(now).toISOString(); changed = true; }
      if (!on && a.held) { delete a.suspended; delete a.held; changed = true; }
      if (!on && (a.moving || a.paused)) { delete a.moving; delete a.paused; changed = true; }
      // 'keep': the hold's suspension handed to one of the machine's (its customer paused), which a release then
      // leaves; still moving. 'back': the machine resumed while it moves, so its suspension is the hold's, for a release
      // to lift.
      if (on === 'keep' && a.held) { delete a.held; a.paused = true; changed = true; }
      // Any suspension the resume would have lifted: the pause's, from before the hold or after.
      if (on === 'back' && a.suspended && !a.held) { a.held = a.suspended; delete a.paused; changed = true; }
    });
    return changed;
  }
  // The fleet console asks for the account to be deleted once it runs on another machine (ADR 254): marked here by
  // `front-door.js delete-account`, a process of its own, for the running front door to erase it as the admin page
  // does. Throws with a status 404 when there is no such account.
  function askConsoleDelete(name, now = Date.now()) {
    return change((d) => {
      if (typeof name !== 'string' || !Object.hasOwn(d.accounts, name)) throw Object.assign(new Error(`There is no account ${name}.`), { status: 404 });
      d.accounts[name].consoleDelete ||= new Date(now).toISOString();
    });
  }
  // The accounts the fleet console asked to delete, not yet deleted.
  const consoleDeletes = () => Object.entries(load().accounts).filter(([, a]) => a.consoleDelete).map(([name]) => name);
  // When its owner asked for the account to be deleted (#1313), or null.
  const deletingSince = (name) => (accountExists(name) && load().accounts[name].deleting) || null;
  // The admin deletes an account: it, its passkeys, its sessions, its open sign-in links and its Feedback go (it returns the relay ids of the reports it sent to the developers), and its name is kept in
  // `deleted`, which tells root's step to erase it from the machine. Throws with a status 404 when there is no such
  // account, and 409 when `userId` is given and the account of that name is another one now (made again meanwhile).
  function deleteAccount(name, now = Date.now(), userId = null) {
    const gone = change((d) => {
      if (typeof name !== 'string' || !Object.hasOwn(d.accounts, name)) throw Object.assign(new Error(`There is no account ${name}.`), { status: 404 });
      if (userId !== null && d.accounts[name].userId !== userId) throw Object.assign(new Error(`The account ${name} is another one now.`), { status: 409 });
      delete d.accounts[name];
      d.deleted[name] = new Date(now).toISOString();
      for (const id of Object.keys(d.passkeys)) if (d.passkeys[id].account === name) delete d.passkeys[id];
      for (const h of Object.keys(d.sessions)) if (d.sessions[h].account === name) delete d.sessions[h];
      for (const link of Object.values(d.signUpLinks)) if (link.signIn && link.for === name && isOpen(link, now)) link.revokedAt = new Date(now).toISOString();
      const theirs = d.feedback.filter((f) => f.account === name);
      d.feedback = d.feedback.filter((f) => f.account !== name);
      return theirs;
    });
    gone.forEach(dropShots);
    // The relay ids of the reports this account sent to the developers, for the front door to ask the relay to delete (#1570).
    return gone.filter((f) => f.to === 'developers' && f.relayId).map((f) => f.relayId);
  }
  // An account moved here from another machine by root's step (IMPORT-<account>, ADR 254): made with no passkey, so
  // only a sign-in link for it lets its owner in, and with what the other machine's front door kept of it that is
  // no secret: its creation, its login, the terms its owner agreed to and when it updates. Its share is this
  // machine's. Throws with a status 409 when the name or its login is taken here.
  /** @param {string} name @param {{ login?: unknown, created?: unknown, terms?: { version?: unknown, at?: unknown }, updateWhen?: unknown, autoUpdate?: unknown }} [record] @param {number} [now] */
  function importAccount(name, record = {}, now = Date.now()) {
    return change((d) => {
      if (!ACCOUNT_NAME.test(String(name))) throw Object.assign(new Error(NAME_RULE), { status: 400 });
      if (nameTaken(d, name)) throw Object.assign(new Error(`This machine has an account ${name} already.`), { status: 409 });
      /** @type {{ login?: any, created?: any, terms?: any, updateWhen?: any, autoUpdate?: any }} */
      const r = record && typeof record === 'object' ? record : {};
      const login = typeof r.login === 'string' && ACCOUNT_NAME.test(r.login) && r.login !== name ? r.login : null;
      // The owner signs in with it: an import that couldn't keep it is refused, never one that drops it unsaid.
      if (login && nameTaken(d, login)) throw Object.assign(new Error(`The login ${login} of the account ${name} is taken on this machine.`), { status: 409 });
      const created = typeof r.created === 'string' && Number.isFinite(Date.parse(r.created)) ? r.created : new Date(now).toISOString();
      const terms = r.terms && (typeof r.terms.version === 'string' || Number.isFinite(r.terms.version)) && typeof r.terms.at === 'string' ? { version: r.terms.version, at: r.terms.at } : null;
      d.accounts[name] = { created, userId: secret(), imported: new Date(now).toISOString(), ...(login ? { login } : {}), ...(terms ? { terms } : {}) };
      // Its owner's "when" for updates, as the other machine kept it (an older one says only `autoUpdate: false`): nothing said, nothing kept.
      if (UPDATE_WHEN.includes(r.updateWhen) || r.autoUpdate === false) keepWhen(d.accounts[name], whenOf(r));
      delete d.deleted[name];
    });
  }
  // Whether the admin deleted an account of this name (which no account has since).
  const wasDeleted = (name) => typeof name === 'string' && Object.hasOwn(load().deleted, name);

  // The one account of a machine of one account (FRONT_DOOR_ONE_ACCOUNT, made with its setup key), with its passkey.
  // Throws with a status when the machine has an account already.
  function createOnlyAccount({ name, login = name, userId, passkey, terms = null, now = Date.now() }) {
    return change((d) => {
      if (Object.keys(d.accounts).length) throw Object.assign(new Error('This machine has its account already.'), { status: 410 });
      checkLogin(d, name, login);
      const at = new Date(now).toISOString();
      d.accounts[name] = { created: at, userId, ...(login !== name ? { login } : {}), ...(terms ? { terms: { version: terms, at } } : {}) };
      d.passkeys[passkey.id] = { account: name, alg: passkey.alg, jwk: passkey.jwk, signCount: passkey.signCount, created: at };
    });
  }
  // A dedicated demo has no customer's passkey. Only the explicit managed one-account demo configuration calls this.
  function createDemoAccount(name) {
    if (!ACCOUNT_NAME.test(name)) throw new Error('Invalid demo account');
    change((d) => {
      if (Object.hasOwn(d.accounts, name)) {
        if (d.accounts[name].demo !== true) throw new Error('An existing customer account cannot become a demo');
        // A demo made before a managed owner answered for themselves (#1571) has the reviewer's whole flow, Feedback included.
        if (typeof d.accounts[name].feedback !== 'boolean') d.accounts[name].feedback = true;
        return;
      }
      if (Object.keys(d.accounts).length) throw new Error('Demo requires a fresh one-account machine');
      // feedback: true (#1571): the reviewer sees Feedback and is never asked, as nobody answers for a demo's fictional account.
      d.accounts[name] = { created: new Date().toISOString(), userId: crypto.randomBytes(32).toString('base64url'), demo: true, feedback: true };
    });
  }
  // Whether this is the dedicated review demo's account: its Delete account and Sign out everywhere do nothing for real.
  const isDemo = (name) => accountExists(name) && load().accounts[name].demo === true;
  // The terms its owner agreed to last (#987): { version, at }, or null when never.
  const termsOf = (name) => (accountExists(name) ? load().accounts[name].terms || null : null);
  // Its owner agreed to the terms of this version now, at a sign-in after the version changed.
  function agreeToTerms(name, version, now = Date.now()) {
    const at = new Date(now).toISOString();
    change((d) => { if (Object.hasOwn(d.accounts, name)) d.accounts[name].terms = { version, at }; });
    return { version, at };
  }
  // A managed account's own answer to "Send Feedback to botdot's developers?" (#1571, ADR 259): true, false, or null while it
  // has not answered. Kept with the account.
  const feedbackAnswerOf = (name) => (accountExists(name) && typeof load().accounts[name].feedback === 'boolean' ? load().accounts[name].feedback : null);
  function setFeedbackAnswer(name, on) {
    if (typeof on !== 'boolean') throw Object.assign(new Error('Choose yes or no.'), { status: 400 });
    change((d) => { if (Object.hasOwn(d.accounts, name)) d.accounts[name].feedback = on; });
  }
  const passkey = (id) => (typeof id === 'string' && Object.hasOwn(load().passkeys, id) ? load().passkeys[id] : null);
  function counted(id, signCount) { change((d) => { if (d.passkeys[id]) d.passkeys[id].signCount = signCount; }); }

  // ---------- feedback ----------

  // An owner's report: { kind: 'bug' | 'feature', text, screenshots?, to? } from `account`, sent in `app`, on `version` (or
  // null). screenshots: [{ data: base64 }], checked by checkScreenshots and cleaned by cleanScreenshots. The report as kept: { id, account, created,
  // kind, text, app, version, screenshots? }, screenshots: [{ type, size }] (the bytes are files of their own). Throws
  // with a status: 400 for a kind, a text or a screenshot that isn't one, 429 for the 11th from one account within an hour,
  // and for pictures after REFUSED_PER_HOUR reports with one that can't be cleaned.
  function addFeedback({ account, kind, text, screenshots, app, version = null, to = null, now = Date.now() }) {
    if (!FEEDBACK_KINDS.includes(kind)) throw fail(400, 'Pick Bug or Feature request.');
    const said = typeof text === 'string' ? text.trim() : '';
    if (!said) throw fail(400, 'Write what happened, or what you would like.');
    if (said.length > FEEDBACK_MAX) throw fail(400, `That is ${said.length} characters: at most ${FEEDBACK_MAX} go in one report. Make it shorter.`);
    if (load().feedback.filter((f) => f.account === account && now - Date.parse(f.created) < 3600_000).length >= FEEDBACK_PER_HOUR) throw fail(429, `You sent ${FEEDBACK_PER_HOUR} reports in the last hour. Try again later.`);
    const sent = checkScreenshots(screenshots);
    const lately = (refused.get(account) || []).filter((at) => now - at < 3600_000);
    if (sent.length && lately.length >= REFUSED_PER_HOUR) throw fail(429, "Too many of your pictures were refused in the last hour. Send your report without them, or try again later.");
    let shots;
    try { shots = cleanScreenshots(sent); } catch (e) { refused.set(account, [...lately, now]); throw e; }
    const report = { id: crypto.randomBytes(16).toString('hex'), account, created: new Date(now).toISOString(), kind, text: said, app: APPS.includes(app) ? app : 'web', version: typeof version === 'string' ? version : null };
    // to 'developers' (#1566): the machine sends it to the developers' relay, not to the admin page.
    if (to === 'developers') report.to = 'developers';
    // The pictures are written before the report is kept, and gone again if it isn't: a kept report always has its files.
    // Those of the reports that make way go once the file no longer names them.
    if (shots.length) report.screenshots = shots.map((s) => ({ type: s.type, size: s.bytes.length }));
    let gone = [];
    try {
      if (shots.length) {
        fs.mkdirSync(SHOTS, { recursive: true, mode: 0o700 });
        shots.forEach((s, n) => fs.writeFileSync(shotFile(report.id, n), s.bytes, { mode: 0o600 }));
      }
      gone = change((d) => {
        const out = [];
        d.feedback.push({ ...report });
        if (d.feedback.length > FEEDBACK_KEPT) out.push(...d.feedback.splice(0, d.feedback.length - FEEDBACK_KEPT));
        // Past the machine's 500 MB of screenshots, the oldest reports' go first; each keeps its text and says they went.
        let total = d.feedback.reduce((sum, f) => sum + (f.screenshots || []).reduce((t, s) => t + s.size, 0), 0);
        for (const f of d.feedback) {
          if (total <= screenshotsKept) break;
          // A report still waiting for the developers' relay keeps its pictures: they are what is sent (#1566).
          if (!f.screenshots?.length || f.id === report.id || (f.to === 'developers' && !f.relayId)) continue;
          total -= f.screenshots.reduce((t, s) => t + s.size, 0);
          out.push({ ...f });
          delete f.screenshots;
          f.screenshotsDeleted = true;
        }
        return out;
      });
    } catch (e) { dropShots(report); throw e; }
    gone.forEach(dropShots);
    return { ...report };
  }
  // Every report, newest first, as the admin page lists them: { id, account, created, kind, text, app, version,
  // screenshots?: [{ id, type, size }] (id: its number in the report, from 0), screenshotsDeleted?, doneAt? }.
  const listFeedback = () => load().feedback.slice().reverse().map((f) => ({ ...f, ...(f.screenshots ? { screenshots: f.screenshots.map((s, id) => ({ id, ...s })) } : {}) }));
  // A report's screenshot n for the admin page: { type, bytes }, or null when there is no such report or screenshot.
  function feedbackScreenshot(id, n) {
    const f = FEEDBACK_ID.test(String(id)) ? load().feedback.find((x) => x.id === id) : null;
    const shot = f && Number.isInteger(n) ? f.screenshots?.[n] : null;
    if (!shot) return null;
    try { return { type: shot.type, bytes: fs.readFileSync(shotFile(f.id, n)) }; } catch { return null; }
  }
  // The reports the admin page lists: those sent to it, not those that went to the developers (#1566).
  const listAdminFeedback = () => listFeedback().filter((f) => f.to !== 'developers');
  // Reports for the developers' relay that it has not taken and may be sent now: { id, account, kind, text, app, version,
  // screenshots: [{ type, bytes }] }, oldest first. One whose try is not due yet, or that the relay refused, is left out.
  function feedbackToSend(now = Date.now()) {
    return load().feedback
      .filter((f) => f.to === 'developers' && !f.relayId && !f.refused && (f.retryAt || 0) <= now)
      .map((f) => ({
        id: f.id, account: f.account, kind: f.kind, text: f.text, app: f.app, version: f.version, tries: f.tries || 0,
        screenshots: (f.screenshots || []).map((_, n) => feedbackScreenshot(f.id, n)).filter(Boolean),
      }));
  }
  // What came of a try to send a report to the relay: { relayId } when taken, { retryAt, tries } to try again then,
  // { refused: true } never again. A report that is gone meanwhile is ignored; false when it was gone (#1570: one the relay
  // took after its account was deleted has to be deleted there too).
  function feedbackTried(id, patch) {
    let sent = null;
    let there = true;
    change((d) => {
      const f = d.feedback.find((x) => x.id === id && x.to === 'developers' && !x.relayId);
      if (!f) { there = false; return; }
      // Taken: the relay holds the pictures now, so the machine keeps none of them (the admin's 500 MB is the admin's).
      if (patch.relayId) { f.relayId = patch.relayId; delete f.retryAt; delete f.tries; sent = { ...f }; delete f.screenshots; } else if (patch.refused) f.refused = true; else { f.tries = patch.tries; f.retryAt = patch.retryAt; }
    });
    if (sent) dropShots(sent);
    return there;
  }
  // The relay ids of the reports whose status is still asked (#1568): taken by the relay and not yet fixed or won't fix.
  const feedbackOpenIds = () => load().feedback.filter((f) => f.to === 'developers' && f.relayId && !['fixed', 'wontfix'].includes(f.status)).map((f) => f.relayId);
  // What the relay (or a managed machine's agent) said of reports: { <relay id>: { status, fixedIn?, issue?, note? } }, each
  // already checked by feedback-relay's cleanStatus. It replaces what was kept of that report, and says nothing of one that
  // isn't this machine's. Returns how many reports it changed. `by` is what the keys name: the relay id a self-hosted machine
  // keeps beside a report, or, from a managed machine's agent (#1572), the report's own id ('id').
  function feedbackStatuses(statuses, by = 'relayId') {
    let changed = 0;
    change((d) => {
      for (const f of d.feedback) {
        const s = f.to === 'developers' && f[by] && Object.hasOwn(statuses, f[by]) ? statuses[f[by]] : null;
        if (!s) continue;
        const same = f.status === s.status && f.fixedIn === s.fixedIn && f.issue === s.issue && f.note === s.note;
        if (same) continue;
        f.status = s.status;
        for (const k of ['fixedIn', 'issue', 'note']) { if (s[k] === undefined) delete f[k]; else f[k] = s[k]; }
        changed++;
      }
    });
    return changed;
  }
  // The reports an account sent to the developers, newest first, as My reports shows them (#1568): { id, created, kind,
  // text, status, fixedIn?, issue?, note? }. A report the relay has not taken yet, or has said nothing of, is Sent. Never
  // another account's, and nothing sent to an admin page. One the relay refused for good was never taken: it is not listed,
  // so it is never shown as Sent.
  const ownFeedback = (account) => load().feedback.filter((f) => f.to === 'developers' && f.account === account && !f.refused);
  const listOwnFeedback = (account) => ownFeedback(account).reverse().map((f) => {
    const r = { id: f.id, created: f.created, kind: f.kind, text: f.text, status: f.status || 'sent' };
    for (const k of ['fixedIn', 'issue', 'note']) if (f[k] !== undefined) r[k] = f[k];
    if (f.fixedSeen) r.fixedSeen = true;
    return r;
  });
  const hasOwnFeedback = (account) => ownFeedback(account).length > 0;
  // The owner closed the notice that a report was fixed (#1569): kept with the report, so every app of the account stops
  // showing it. Only a fixed report of the account's own; closing it again changes nothing. Throws with the status 404
  // for no such report of this account, 409 for one that is not fixed.
  function feedbackFixedSeen(account, id) {
    change((d) => {
      const f = FEEDBACK_ID.test(String(id)) ? d.feedback.find((x) => x.id === id && x.to === 'developers' && x.account === account && !x.refused) : null;
      if (!f) throw fail(404, 'There is no such report.');
      if (f.status !== 'fixed') throw fail(409, 'That report is not fixed.');
      f.fixedSeen = true;
    });
  }
  // The admin marks a report done (it stays, shown as done) or deletes it, with its screenshots. Throws with the
  // status 404 for no such report.
  function feedbackDone(id, now = Date.now()) {
    return change((d) => {
      const f = FEEDBACK_ID.test(String(id)) ? d.feedback.find((x) => x.id === id) : null;
      if (!f) throw fail(404, 'There is no such report.');
      f.doneAt ||= new Date(now).toISOString();
      return { ...f };
    });
  }
  function deleteFeedback(id) {
    const gone = change((d) => {
      const at = FEEDBACK_ID.test(String(id)) ? d.feedback.findIndex((x) => x.id === id) : -1;
      if (at < 0) throw fail(404, 'There is no such report.');
      return d.feedback.splice(at, 1)[0];
    });
    dropShots(gone);
  }

  // ---------- sessions ----------

  // When a session was last used, and whether it still reaches its account at `now`.
  const usedAt = (s) => Date.parse(s.lastUsed || s.created);
  const live = (s, now) => !!s && now - usedAt(s) < SESSION_DAYS * DAY;
  // A new session of `account` in one app: the secret its cookie holds. Sessions unused for SESSION_DAYS go with it.
  function newSession(account, app, now = Date.now(), { adminSetup = false } = {}) {
    const token = secret();
    change((d) => {
      for (const h of Object.keys(d.sessions)) if (!live(d.sessions[h], now)) delete d.sessions[h];
      d.sessions[hash(token)] = { account, app: APPS.includes(app) ? app : 'web', created: new Date(now).toISOString(), ...(adminSetup ? { adminSetup: true } : {}) };
    });
    return token;
  }
  // The app a session's secret was signed in with ('web', 'android', 'desktop' or 'ios'; 'mac' for one made before ADR 142), or null.
  function sessionApp(token, now = Date.now()) {
    if (typeof token !== 'string' || !token) return null;
    const s = load().sessions[hash(token)];
    return live(s, now) ? s.app || null : null;
  }
  // A live session, or null. A session unused for SESSION_DAYS ends here.
  // Reaching it is a use, written at most every SEEN_EVERY.
  function sessionRecord(token, now = Date.now(), { touch = true } = {}) {
    if (typeof token !== 'string' || !token) return null;
    const h = hash(token);
    const s = load().sessions[h];
    if (!s || !Object.hasOwn(load().accounts, s.account)) return null;
    if (!live(s, now)) { change((d) => { delete d.sessions[h]; }); return null; }
    if (touch && now - usedAt(s) >= SEEN_EVERY) change((d) => { if (d.sessions[h]) d.sessions[h].lastUsed = new Date(now).toISOString(); });
    return { account: s.account, adminSetup: s.adminSetup === true };
  }
  const sessionAccount = (token, now = Date.now(), options = {}) => sessionRecord(token, now, options)?.account ?? null;
  function endSession(token) { if (token) change((d) => { delete d.sessions[hash(token)]; }); }
  // "Sign out everywhere": every session of `account`, in every app, ends. Returns how many did.
  function endAccountSessions(account) {
    return change((d) => {
      const ended = Object.keys(d.sessions).filter((h) => d.sessions[h].account === account);
      for (const h of ended) delete d.sessions[h];
      return ended.length;
    });
  }

  return {
    newSignUpLink, newSignInLink, openLink, revokedLink, listLinks, revokeLink, revokeSignUpLinks, accountExists, loginOf, loginTaken, accountCount, createAccount, createOnlyAccount, createDemoAccount, isDemo, addPasskey, userIdOf, termsOf, agreeToTerms,
    listAccounts, defaultShare, setDefaultShare, setAccountShare, updateWhen, setUpdateWhen, autoUpdate, updatePlan, setUpdatePlan, pinUpdates, updateDays, setUpdateDays, maxAccounts, setMaxAccounts, blocks, addBlock, removeBlock, signUpLimit, setSignUpLimit, signUpsFrom, countSignUp, isSuspended, deletingSince, seen, setSuspended, deleteAccount, holdAccount, askConsoleDelete, consoleDeletes, importAccount, wasDeleted, passkey, counted, newSession, sessionRecord, sessionAccount, endSession, endAccountSessions,
    sessionApp, feedbackAnswerOf, setFeedbackAnswer, addFeedback, listFeedback, listAdminFeedback, feedbackToSend, feedbackTried, feedbackOpenIds, feedbackStatuses, listOwnFeedback, hasOwnFeedback, feedbackFixedSeen, feedbackScreenshot, feedbackDone, deleteFeedback,
  };
}

module.exports = { open, UPDATE_WHEN, SESSION_DAYS, ACCOUNT_NAME, NAME_RULE, LINK_DAYS, UPDATE_DAYS, UPDATE_DAYS_RULE, SIGN_IN_LINK_DAYS, DEFAULT_SHARE, SHARE_RULE, defaultRam, FEEDBACK_MAX, FEEDBACK_PER_HOUR, FEEDBACK_KEPT,
  SCREENSHOTS_MAX, SCREENSHOT_BYTES, SCREENSHOTS_KEPT_BYTES };
