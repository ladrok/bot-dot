// Requests the owner answers in a pop-up: "please add a login" (from bots or the Chief; the owner
// types the password there, so it goes straight into the vault and never through the AI), and
// "may I use this card here?" (kind 'card', every time a bot wants to pay).
const crypto = require('crypto');
const EventEmitter = require('events');
const { itemType } = require('./vault');

const requests = new Map(); // id -> request
const events = new EventEmitter();
events.setMaxListeners(100);

const TTL_MS = 15 * 60_000;
// A bot's login request whose run gave up waiting stays open this long (ADR 189): added in that time, the run's work
// carries on (server.js, B.carryOnAfterLogin). In memory, as every request: a restart forgets it.
const LATER_MS = 7 * 24 * 3600_000;
const keepsAfterRun = (r) => r.kind === 'login' && r.from === 'bot' && !!r.runId;

// A bot's run that asks the owner for a login or a card waits for them inside its run (#1095), as one whose action in
// a connected app waits for their OK: its `waitingFor` is "ok" meanwhile (routes/shared.js withLine), and the feed says
// when it begins and ends (`run_waits`, server.js). A request of the Chief's, or of no run, is no run's wait.
const waitsAsRun = (r) => !!(r && r.runId && r.botId && r.from !== 'chief');
const waitsFor = (runId) => !!runId && [...requests.values()].some((r) => r.status === 'pending' && !r.ranOut && r.runId === runId && waitsAsRun(r));
const onRunWaits = (fn) => { events.on('run-waits', fn); return () => events.off('run-waits', fn); };

function create({ botId, runId = null, site, name, username = '', reason = '', from, kind = 'login', type, card = null, amount = '' }) {
  // One open request per bot, kind and site is enough.
  const asked = String(username || '').toLowerCase();
  for (const r of requests.values()) {
    if (r.status === 'pending' && r.botId === botId && r.site === site && r.kind === kind) {
      // The one exception (#1818): the Chief asking for another username than a bot's open request names is asking for
      // another login. It gets its own request, so each card says the login its own save replaces and each wait is
      // answered by its own save.
      if (from === 'chief' && r.from === 'bot' && kind === 'login' && asked && r.username && r.username.toLowerCase() !== asked) continue;
      // One its earlier run gave up on is this run's now: added, this run gets it.
      if (r.ranOut && runId) { events.emit('settled', { ...r, status: 'withdrawn' }); Object.assign(r, { runId, ranOut: false }); events.emit('opened', r); events.emit('changed'); if (waitsAsRun(r)) events.emit('run-waits', r, true); }
      // The Chief asking for what a bot's open request asks for joins it (#1818): one request, so one save answers both
      // waits. It stays the bot's (`from`, its run's wait), and `chiefAsked` puts its card in the Chief's chat too,
      // where the owner is talking to the Chief that waits for it. What the bot left unsaid (a username, a type other
      // than the default login) is the Chief's, so the card names the login a save replaces (`replacedBy`, routes/vault.js).
      if (from === 'chief' && r.from === 'bot' && kind === 'login') {
        let filled = false;
        if (asked && !r.username) { r.username = String(username).slice(0, 200); filled = true; }
        if (r.type === 'login' && itemType(type) !== 'login') { r.type = itemType(type); filled = true; }
        if (!r.chiefAsked || filled) { r.chiefAsked = true; events.emit('changed'); }
      }
      return r;
    }
  }
  const r = {
    id: crypto.randomUUID().slice(0, 8),
    botId, runId, site,
    name: String(name || site).slice(0, 60),
    username: String(username || '').slice(0, 200),
    reason: String(reason || '').slice(0, 300),
    from, // 'bot' | 'chief'
    kind, // 'login' | 'card'
    // for 'login': what is asked for, 'login' | 'api-token' | 'other' (a login when none or an unknown one is
    // named). The pop-up's fields start from it, and the owner can change it there.
    ...(kind === 'login' ? { type: itemType(type) } : {}),
    card, // for 'card': { id, name, brand, last4 } (never the number)
    amount: String(amount || '').slice(0, 60),
    status: 'pending', // -> saved | allowed | declined | expired | withdrawn (its bot no longer needs it)
    loginName: null,
    createdAt: new Date().toISOString(),
  };
  requests.set(r.id, r);
  events.emit('opened', r);
  setTimeout(() => { if (!requests.get(r.id)?.ranOut) settle(r.id, 'expired'); }, TTL_MS).unref();
  events.emit('changed');
  if (waitsAsRun(r)) events.emit('run-waits', r, true);
  return r;
}

function settle(id, status, loginName = null) {
  const r = requests.get(id);
  if (!r || r.status !== 'pending') return r || null;
  r.status = status;
  r.loginName = loginName;
  events.emit('settled', r);
  events.emit(id, r);
  if (r.ranOut && (status === 'saved' || status === 'allowed')) events.emit('later', r);
  events.emit('changed');
  if (waitsAsRun(r) && !waitsFor(r.runId)) events.emit('run-waits', r, false); // its last wait for the owner ended
  setTimeout(() => requests.delete(id), 60_000).unref();
  return r;
}

// Resolve when the request is answered, or after `ms` with the still-pending request. early(): looked at each second,
// true ends the wait sooner with the still-pending request (the owner wrote to the run that waits, ADR 228).
function wait(id, ms = 25_000, early = null) {
  const r = requests.get(id);
  if (!r || r.status !== 'pending') return Promise.resolve(r || null);
  return new Promise((resolve) => {
    const done = (x) => { clearTimeout(t); clearInterval(look); events.off(id, done); resolve(x); };
    const t = setTimeout(() => done(requests.get(id) || null), ms);
    const look = early ? setInterval(() => { if (early()) done(requests.get(id) || null); }, 1000) : null;
    events.once(id, done);
  });
}

// The saved logins a request can be answered with, as the store's public views. existing: those of the
// request's site. others, for a login request only: every other login a bot can use, saved for another
// website; picking one adds the request's site to its additional hosts (server.js, the allow action).
function logins(store, r) {
  const existing = store.findBySite(r.site);
  if (r.kind === 'card') return { existing };
  const ofSite = new Set(existing.map((e) => e.id));
  return { existing, others: store.list().filter((e) => (e.kind || 'login') === 'login' && !e.reprompt && !ofSite.has(e.id)) };
}

const pending = () => [...requests.values()].filter((r) => r.status === 'pending');
const get = (id) => requests.get(id) || null;

// A run ended: nobody is waiting for its requests any more. A bot's login request stays in Needs you for a week
// (ADR 189): `ranOut`, its run no longer waits, and once it is added the run's work carries on (onLater).
function cancelForRun(runId) {
  for (const r of pending()) {
    if (r.runId !== runId || r.ranOut) continue;
    if (!keepsAfterRun(r)) { settle(r.id, 'expired'); continue; }
    r.ranOut = true;
    events.emit('changed');
    events.emit('run-waits', r, false);
    setTimeout(() => { if (requests.get(r.id)?.ranOut) settle(r.id, 'expired'); }, LATER_MS).unref();
  }
}
// A request that was answered after its run gave up on it: fn(request) for one saved or allowed.
const onLater = (fn) => events.on('later', fn);

// Its bot no longer needs it (withdraw_card): it goes from Needs you, a run that waits for it is told so, and nothing
// carries on. Returns the request, or null when it is not pending.
const withdraw = (id) => (requests.get(id)?.status === 'pending' ? settle(id, 'withdrawn') : null);

// Called whenever a request opens or closes.
const onOpened = (fn) => events.on('opened', fn);
const onSettled = (fn) => events.on('settled', fn);
const onChange = (fn) => events.on('changed', fn);

module.exports = { create, settle, withdraw, wait, pending, get, logins, cancelForRun, onChange, onOpened, onSettled, onLater, waitsFor, onRunWaits, LATER_MS };
