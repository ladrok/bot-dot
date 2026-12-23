// Web Push for the web page (issue #87, docs/api.md "Notifications on this device"): the account's VAPID keys, the
// browsers that subscribed, and what of the feed becomes a notification for them.
//
// The Android app makes its notifications itself from the feed it keeps open. A browser keeps nothing open, so here
// the botdot server follows the same feed and sends each browser what the phone would show, with the same rules:
//   - a reply of a bot or the Chief, only when its event says `new`. The server already leaves out a reply whose chat
//     is on screen in any app, a quiet run and one held for the morning (it is sent, new, when it is delivered);
//   - a question in a group, only with `notify: true`, and a group that stopped at the limit (`group_limit`), only with
//     `notify: true` too (#2026);
//   - what waits for the owner (a login, a job, a tile, a memory change, an ask, a plan of a bot): once each, and not
//     while the web page is in use, where it shows already (`webActive`);
//   - that Claude is signed out: once per sign-out, also while the web page is in use;
//   - that Bitwarden is locked while a bot wants a saved login: once per bot, not while the web page is in use (#2461);
//   - a new message in a shared room (`room_notice`, ADR 060), not while the web page is in use.
//   - that boat.dev can't save the Boat PC (`boat_unsaved`, #901): once per machine, also while the web
//     page is in use.
// What rang is kept in the file, so a restart does not ring it again; it is forgotten once it is answered.
//
// Each notification is also said on the feed, as `notification` with what a push says, and its end as
// `notification_closed` (a card answered, a chat read): the desktop app, whose WebView has no Web Push, shows those
// (ADR 138).
//
// The file (push.json in the data folder) holds the keys, made on first use, and the subscriptions. A push service
// that answers 404 or 410 has dropped its subscription, and botdot drops it too.
//
// The iOS app's devices (`apns`, #964, ADR 150) get the same notifications, sealed for each device and sent through
// the project's push relay (lib/apns.js), when the relay's address is set. A token Apple says is gone is forgotten.
const path = require('path');
const { randomUUID } = require('crypto');
const { readJson, writeJson } = require('./jsonfile');
const webPush = require('./web-push');
const apns = require('./apns');

const MAX_SUBSCRIPTIONS = 20; // the browsers of one account: an old one goes when a new one comes past this
const MAX_PREVIEWS = 1000;
const PREVIEW_MS = 24 * 3600_000;
const MAX_DEVICES = 10; // the iPhones of one account, the same way
const BODY_MAX = 300;
const ID = /^[\w.-]{1,80}$/;
const { tr } = require('./i18n');
const answerViews = require('./answer-text');

// ---------- what a notification says ----------

const clip = (t, n = BODY_MAX) => { t = String(t ?? '').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));

// Replies are Markdown; a notification shows plain text ("## This week" -> "This week"), as the phone's does. An answer view
// (a ```ui fence, ADR 264) is its one-line `alt`.
function plain(md) {
  return answerViews.alt(str(md)).split('\n').map((line) => line.trim()
    .replace(/^#{1,6}\s+/, '')
    .replace(/^[-*+]\s+/, '• ')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2')
    .replace(/(?<![*\w])\*([^*]+)\*(?!\w)/g, '$1')
    .replace(/`/g, ''))
    .filter((l) => l && l !== '---' && !l.startsWith('|---')).join('\n');
}

// botdot's own words in a notification are in the account's language (`lang`, ADR 108); a reply, a name and a
// problem stay as they were written.
// A finished run: its reply, or why it didn't finish, under its job's name (Android runText).
function runText(d, lang = 'en') {
  const body = d.status === 'success' ? str(d.result).trim() || tr(lang, 'Done.') : str(d.problem).trim() || tr(lang, "Didn't finish: {why}", { why: str(d.error).trim() || str(d.status) });
  return (d.jobName ? `${d.jobName}\n` : '') + body;
}

// A Chief reply: the reply, or, when it failed, the problem and not the half-written text (Android chiefReplyText).
function chiefText(d, lang = 'en') {
  const text = str(d.text).trim();
  const error = str(d.error).trim();
  return (d.status === 'error' ? error || text : text || error) || tr(lang, 'Replied.');
}

// Whom a card names, and what a tap opens: a card asked in a group names its bot and the group and opens the group;
// any other names its bot and opens Needs you (Android cardPlace).
function place(o, bot, lang = 'en') {
  const group = ID.test(str(o.groupId)) ? o.groupId : null;
  return group ? { title: tr(lang, '{bot} in {group}', { bot, group: str(o.groupName) || tr(lang, 'a group') }), target: `group:${group}` } : { title: bot, target: 'needs' };
}

// `buttons`: what the iOS app's notification offers (only its seal carries them, lib/apns.js): `{ reply }` on a chat's,
// `{ no, yes }` on a card's, each the label in the account's language; none where it is answered on its card alone.
const notice = (title, body, target, tag, urgency, buttons) => ({ title: clip(title, 80) || 'botdot', body: clip(plain(body)), target, tag: tag || target, urgency, ...(buttons ? { buttons } : {}) });
const replyButton = (lang) => ({ reply: tr(lang, 'Reply') });

// A Chief message's answers on its notification, beside Reply (ADR 300): `answers`, 2 to 3 of the texts a tap sends (each 40
// characters at most, as `choices` are), and `key`, the message key that tap and the chat's own buttons send them with. Without
// both, valid, it is today's Reply alone: a tap that could not be told from a second one is never offered.
const ANSWERS = 3;
const ANSWER_CHARS = 40;
const ANSWER_KEY = /^[A-Za-z0-9_-]{8,64}$/;
function chiefButtons(d, lang) {
  const answers = Array.isArray(d.answers) ? d.answers.filter((a) => typeof a === 'string' && a.trim()).slice(0, ANSWERS).map((a) => a.trim().slice(0, ANSWER_CHARS)) : [];
  return answers.length >= 2 && typeof d.answerKey === 'string' && ANSWER_KEY.test(d.answerKey) ? { ...replyButton(lang), answers, key: d.answerKey } : replyButton(lang);
}

// A card's Decline and Approve, as the Android app's notification draws them (Notifier answerButtons): `no` and `yes`
// are the labels, with no `yes` when the entry's yes is given on its card only (`yesOn: "card"`).
const answers = (o, no, yes) => ({ no, ...(o.yesOn === 'card' ? {} : { yes }) });

// The buttons of an entry of what waits (Android jobWords, tileWords, memoryWords, askWords). A guarded memory change, an
// ask without its line and a card of several have none: they are answered on their card.
function cardButtons(type, o, lang) {
  if (type === 'job' || type === 'tile') {
    const change = o.change === true;
    return answers(o, str(o.no).trim() || (change ? tr(lang, 'Keep as it is') : tr(lang, 'Decline')), str(o.yes).trim() || (change ? tr(lang, 'Approve the change') : tr(lang, 'Approve')));
  }
  if (type === 'memory') return o.guarded === true ? null : answers(o, str(o.no).trim() || tr(lang, 'Decline'), str(o.yes).trim() || tr(lang, 'Approve'));
  if (type === 'ask') {
    if (!str(o.text).trim()) return null;
    const kind = str(o.kind) || 'permission';
    const yes = kind === 'skill' || kind === 'tool' ? tr(lang, 'Install') : kind === 'permission' ? tr(lang, 'Allow') : tr(lang, 'Approve');
    return answers(o, tr(lang, 'Decline'), yes);
  }
  return null;
}
const chatTarget = (kind, id) => (ID.test(str(id)) ? `${kind}:${id}` : null);

// What waits for the owner, from the lists the feed sends whole: [{ key, title, body, target }].
function waiting(type, d, chiefName, lang = 'en') {
  const bot = (o, fallback = tr(lang, 'A bot')) => str(o.botName).trim() || fallback;
  const need = (key, o, body, fallback, kind) => { const p = place(o, bot(o, fallback), lang); const buttons = kind && cardButtons(kind, o, lang); return { key, ...p, body, ...(buttons ? { buttons } : {}) }; };
  if (type === 'approvals') {
    return [
      ...(Array.isArray(d.jobs) ? d.jobs : []).map((o) => need(`job:${o.botId}/${o.jobId}`, o, str(o.text) || tr(lang, 'Waiting for your OK: {name}', { name: str(o.jobName) }), undefined, 'job')),
      ...(Array.isArray(d.tiles) ? d.tiles : []).map((o) => need(`tile:${o.tileId}`, o, str(o.text) || tr(lang, 'Waiting for your OK: “{title}” on your Board', { title: str(o.title) }), chiefName, 'tile')),
      ...(Array.isArray(d.memoryChanges) ? d.memoryChanges : []).map((o) => need(`memory:${o.id}`, o, str(o.title) || tr(lang, 'A change to the shared memory waits for your OK'), undefined, 'memory')),
    ];
  }
  if (type === 'asks') {
    // What one run waits on is one card (`batch`, #277), and one notification, `ask:batch:<id>`, with the card's title.
    // `keys`: it and every ask on it, so that one that joins later, or the first answered on its own, rings nothing new.
    const list = Array.isArray(d.list) ? d.list : [];
    const batchOf = (o) => (o?.batch && typeof o.batch === 'object' && str(o.batch.id) ? o.batch : null);
    const firsts = new Map();
    for (const o of list) if (batchOf(o) && !firsts.has(o.batch.id)) firsts.set(o.batch.id, o);
    return list.flatMap((o) => {
      const batch = batchOf(o);
      // A card nobody waits for right now is named by the morning's brief, and rings nothing (ADR 185): `later`. One run's
      // card of several rings when one of its asks is waited for.
      const later = (batch ? list.filter((x) => batchOf(x)?.id === batch.id) : [o]).every((x) => x.waitsForBrief === true);
      if (!batch) return [{ ...need(`ask:${o.id}`, o, str(o.text) || tr(lang, 'Needs your OK'), chiefName, 'ask'), ...(later ? { later } : {}) }];
      if (firsts.get(batch.id) !== o) return [];
      const key = `ask:batch:${batch.id}`;
      const keys = [key, ...list.filter((x) => batchOf(x)?.id === batch.id).map((x) => `ask:${x.id}`)];
      return [{ ...need(key, o, str(batch.title) || str(o.text) || tr(lang, 'Needs your OK'), chiefName), keys, ...(later ? { later } : {}) }];
    });
  }
  return [];
}

const PREFIXES = { approvals: ['job:', 'tile:', 'memory:'], asks: ['ask:'] };
// What rang of Bitwarden, per bot that waited. Bitwarden starts locked anew with the server, so a restart forgets them.
const BITWARDEN = 'bitwarden:';
const isBitwarden = (k) => k.startsWith(BITWARDEN);

// Follows the feed's events and says which notifications they make. `rung`: the keys of what rang (a Set, kept by
// the caller), `onScreen(chat)`: whether an app shows that chat now, `chiefName()`: what the Chief is called,
// `language()`: the account's language.
// take(ev) returns [{ title, body, target, tag, urgency }] and whether `rung` changed.
function follower({ rung, onScreen = () => false, chiefName = () => 'Chief of Staff', language = () => 'en' }) {
  let changed = false;
  let closed = [];
  for (const k of [...rung]) if (isBitwarden(k)) rung.delete(k);
  const ring = (key) => { if (rung.has(key)) return false; rung.add(key); changed = true; return true; };
  const forget = (match) => { for (const k of [...rung]) if (match(k)) { rung.delete(k); changed = true; closed.push(k); } };

  function notices(ev) {
    const d = ev.data || {};
    const lang = language();
    const aBot = () => tr(lang, 'A bot');
    switch (ev.type) {
      case 'run_finished': {
        const target = chatTarget('bot', d.botId);
        if (d.new !== true || !target) return [];
        const name = str(d.botName).trim() || aBot();
        if (d.asks === true) return [notice(str(d.title).trim() || tr(lang, '{bot} asks', { bot: name }), str(d.question).trim() || str(d.result), target, undefined, undefined, replyButton(lang))];
        return [notice(name, runText(d, lang), target, undefined, undefined, replyButton(lang))];
      }
      case 'group_run_finished': {
        const target = chatTarget('group', d.groupId);
        if (d.notify !== true || !target) return [];
        const name = str(d.botName).trim() || aBot();
        return [notice(str(d.title).trim() || tr(lang, '{bot} asks', { bot: name }), str(d.question).trim() || str(d.result), target, undefined, undefined, replyButton(lang))];
      }
      // A group that stopped at the limit and waits for the owner (#2026): its name and that. "Go on" takes it away.
      case 'group_limit': {
        const target = chatTarget('group', d.groupId);
        if (!target) return [];
        if (!d.limit) closed.push(target);
        if (d.notify !== true) return [];
        return [notice(str(d.groupName).trim(), tr(lang, 'The group stopped and waits for you.'), target, undefined, undefined, replyButton(lang))];
      }
      case 'chief_reply': {
        const target = chatTarget('chief', d.chatId);
        if (d.new !== true || !target) return [];
        const from = d.from && typeof d.from === 'object' ? str(d.from.name).trim() || aBot() : chiefName();
        // An unasked message for what needs the owner within the hour rings at once (ADR 175, P4).
        return [notice(from, chiefText(d, lang), target, undefined, d.urgent === true ? 'high' : undefined, d.from && typeof d.from === 'object' ? replyButton(lang) : chiefButtons(d, lang))];
      }
      case 'chief_suggestion': {
        const target = chatTarget('chief', d.chatId);
        if (!target || onScreen(target) || !ring(`plan:${d.chatId}`)) return [];
        return [notice(str(d.from?.name).trim() || aBot(), tr(lang, 'A plan for the Chief: {title}', { title: str(d.title) }), target, `plan:${d.chatId}`, 'high', { no: tr(lang, 'Decline'), yes: tr(lang, 'Approve') })];
      }
      case 'plan_closed': forget((k) => k === `plan:${d.chatId}`); return [];
      // A chat read in any app: its notification goes. A reply's tag is its chat.
      case 'unread':
      case 'group_unread': if (d.unread === 0 && /^(bot|chief|group):[\w.-]{1,80}$/.test(str(d.chat))) closed.push(d.chat); return [];
      case 'login_request': {
        if (!ID.test(str(d.id)) || !ring(`login:${d.id}`) || ev.webActive) return [];
        const site = str(d.site);
        const text = d.kind === 'card' ? (d.amount ? tr(lang, 'Wants to pay on {site} ({amount})', { site, amount: str(d.amount) }) : tr(lang, 'Wants to pay on {site}', { site })) : tr(lang, 'Asks for the {site} login', { site });
        const p = place(d, str(d.botName).trim() || aBot(), lang);
        return [notice(p.title, text, p.target, `login:${d.id}`, 'high')];
      }
      case 'login_request_closed': forget((k) => k === `login:${d.id}`); return [];
      case 'approvals':
      case 'asks': {
        if (ev.type === 'asks' && !Array.isArray(d.list)) return []; // a bot's open question: its run notifies
        const open = waiting(ev.type, d, chiefName(), lang);
        const keys = new Set(open.flatMap((n) => n.keys || [n.key]));
        forget((k) => PREFIXES[ev.type].some((p) => k.startsWith(p)) && !keys.has(k));
        // A card of several rings once: when none of its asks rang before.
        // One the brief names (`later`) neither rings nor counts as rung: it rings once its run waits for the answer.
        const fresh = open.filter((n) => { if (n.later) return false; const all = n.keys || [n.key]; const rang = all.some((k) => rung.has(k)); return all.map(ring).some(Boolean) && !rang; });
        return ev.webActive ? [] : fresh.map((n) => notice(n.title, n.body, n.target, n.key, 'high', n.buttons));
      }
      // A new message in a shared room (ADR 060): who wrote it in the room's name, and a tap opens the room. A newer
      // one of the same room takes its place. Not while the web page is in use: the room shows there.
      case 'room_notice': {
        const target = chatTarget('room', d.roomId);
        if (!target || ev.webActive) return [];
        const from = str(d.from?.name).trim() || tr(lang, 'Someone');
        return [notice(tr(lang, '{bot} in {group}', { bot: from, group: str(d.roomName).trim() || tr(lang, 'a room') }), str(d.preview), target)];
      }
      // Bitwarden locked while a bot wants a saved login (Android Notifier bitwarden, #2461): once per bot that waits, in
      // the phone's words, and not while the web page is in use, where it shows already. Locked with no bot waiting rings
      // nothing (the phone's is quiet then). Unlocked, or no longer used: its one notification goes.
      case 'bitwarden': {
        if (d.configured !== true || d.unlocked === true) {
          const had = [...rung].filter(isBitwarden);
          for (const k of had) rung.delete(k);
          if (had.length) { changed = true; closed.push('bitwarden'); }
          return [];
        }
        const w = d.wantedBy && typeof d.wantedBy === 'object' ? d.wantedBy : null;
        if (!w || !ID.test(str(w.id)) || !ring(`${BITWARDEN}${w.id}`) || ev.webActive) return [];
        return [notice(tr(lang, 'Bitwarden is locked'), tr(lang, "{name} wants a saved login. Bots can't use them until you unlock it.", { name: str(w.name).trim() || aBot() }), 'needs', 'bitwarden', 'high')];
      }
      case 'claude': {
        if (d.loggedIn === true) { forget((k) => k === 'claude'); return []; }
        if (d.loggedIn !== false || !ring('claude')) return [];
        return [notice('botdot', tr(lang, "Claude is signed out: bots can't work."), 'app', 'claude', 'high')]; // the words of the apps' own line
      }
      // The Boat PC boat.dev can't save (#901): once per machine, also while the web page is in use, and
      // ended once it can be saved again. The list is whole each time.
      case 'boat_unsaved': {
        if (!Array.isArray(d.machines)) return [];
        const ids = d.machines.map((m) => str(m?.id)).filter((id) => ID.test(id));
        forget((k) => k.startsWith('boat:') && !ids.includes(k.slice(5)));
        return ids.filter((id) => ring(`boat:${id}`)).map((id) => notice('botdot', tr(lang, "The Boat PC can't be saved: what changed on it may be lost."), 'app', `boat:${id}`, 'high'));
      }
      default: return [];
    }
  }
  return {
    take(ev) {
      changed = false;
      closed = [];
      const out = notices(ev);
      return { notices: out, changed, closed };
    },
  };
}

// ---------- the keys, the subscriptions and the sending ----------

// A subscription as a browser sends it: { endpoint, keys: { p256dh, auth } }. http endpoints only for the tests.
function checkSubscription(sub, { allowHttp = false } = {}) {
  let url;
  try { url = new URL(str(sub?.endpoint)); } catch { throw Object.assign(new Error('A subscription needs its endpoint, an https address.'), { status: 400 }); }
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) throw Object.assign(new Error('A subscription needs its endpoint, an https address.'), { status: 400 });
  if (str(sub.endpoint).length > 2000) throw Object.assign(new Error('That endpoint is too long.'), { status: 400 });
  if (!webPush.validKeys(sub.keys)) throw Object.assign(new Error('A subscription needs its keys, p256dh and auth, as the browser gave them.'), { status: 400 });
  return { endpoint: url.href, keys: { p256dh: str(sub.keys.p256dh), auth: str(sub.keys.auth) } };
}

// `relay`: the push relay's address for the iOS app's devices (BOT_DOT_PUSH_RELAY); unset is the project's relay,
// `off` sends them nothing.
function create(dataDir, { fetchImpl = (...a) => fetch(...a), allowHttp = false, relay = null, log = console } = {}) {
  const relayUrl = apns.relayAddress(relay, { allowHttp });
  const asked = String(relay ?? '').trim();
  if (!relayUrl && asked.toLowerCase() !== 'off') log.error(`[push] BOT_DOT_PUSH_RELAY is not an https address, so iPhones get no notifications: ${asked}`);
  const file = path.join(dataDir, 'push.json');
  const stored = readJson(file, null);
  const store = {
    vapid: stored?.vapid?.publicKey && stored?.vapid?.privateKey ? stored.vapid : null,
    subscriptions: Array.isArray(stored?.subscriptions) ? stored.subscriptions.filter((s) => s?.session && typeof s.endpoint === 'string' && s.keys) : [],
    rung: Array.isArray(stored?.rung) ? stored.rung.filter((k) => typeof k === 'string') : [],
    apns: Array.isArray(stored?.apns) ? stored.apns.filter((d) => d && typeof d.token === 'string' && typeof d.key === 'string') : [],
  };
  const rung = new Set(store.rung);
  const save = () => { store.rung = [...rung]; writeJson(file, store, { mode: 0o600 }); }; // it holds the private key

  // The account's keys, made the first time a browser asks for them.
  function vapid() {
    if (!store.vapid) { store.vapid = webPush.vapidKeys(); save(); }
    return store.vapid;
  }

  // Keeps a browser's subscription (the same endpoint again replaces it). `subject`: botdot's https address, as the
  // browser reached it, for the push service. `device`: a few words the page says of itself.
  function add(sub, { subject, device, session } = {}) {
    const s = checkSubscription(sub, { allowHttp });
    if (!session) throw Object.assign(new Error('Sign in first.'), { status: 401 });
    const kept = { ...s, session, device: clip(device, 80) || null, subject: /^https:\/\/[^\s/]+$/.test(str(subject)) ? subject : null, at: new Date().toISOString() };
    store.subscriptions = [...store.subscriptions.filter((x) => x.endpoint !== s.endpoint), kept].slice(-MAX_SUBSCRIPTIONS);
    save();
    return kept;
  }

  function remove(endpoint) {
    const before = store.subscriptions.length;
    store.subscriptions = store.subscriptions.filter((x) => x.endpoint !== endpoint);
    if (store.subscriptions.length === before) return false;
    save();
    return true;
  }

  const has = (endpoint) => store.subscriptions.some((x) => x.endpoint === endpoint);

  // Keeps an iOS app's device ({ token, key, environment }, lib/apns.js); the same token again replaces it. `session`:
  // the fingerprint of the session that registered it, which takes the device with it when it is signed out (ADR 364). One
  // kept from before #2615 has none until its app registers again.
  function addDevice(d, { device, session } = {}) {
    if (!relayUrl) throw Object.assign(new Error('This botdot has iPhone notifications turned off (BOT_DOT_PUSH_RELAY).'), { status: 409 });
    const dev = apns.checkDevice(d);
    const kept = { ...dev, session: session || null, device: clip(device, 80) || null, at: new Date().toISOString() };
    store.apns = [...store.apns.filter((x) => x.token !== dev.token), kept].slice(-MAX_DEVICES);
    save();
    return kept;
  }

  function removeDevice(token) {
    const t = String(token || '').trim().toLowerCase();
    const before = store.apns.length;
    store.apns = store.apns.filter((x) => x.token !== t);
    if (store.apns.length === before) return false;
    save();
    return true;
  }

  // Sends one notification to every iOS device, through the relay. Never what it says in the log.
  async function notifyDevices(notice) {
    if (!relayUrl || !store.apns.length) return [];
    return Promise.all(store.apns.map(async (dev) => {
      const short = dev.token.slice(0, 8);
      let r;
      try { r = await apns.send(relayUrl, dev, notice, { fetchImpl }); } catch (e) {
        log.error(`[push] relay, device ${short}…: ${e.message}`);
        return { token: dev.token, error: e.message };
      }
      if (r.gone) { removeDevice(dev.token); log.log(`[push] Apple says device ${short}… is gone; botdot forgot it`); }
      else if (r.status < 200 || r.status >= 300) log.error(`[push] relay answered ${r.status} for device ${short}…`);
      return { token: dev.token, status: r.status };
    }));
  }

  // The push itself contains no private data. A closed tab can still receive it
  // long after sign-out. Only the original session can collect its preview.
  const previews = new Map();
  function preview(id, session) {
    const item = previews.get(id);
    if (!item || !session || item.session !== session || item.until <= Date.now()) return null;
    if (!store.subscriptions.some(s => s.endpoint === item.endpoint && s.session === session)) return null;
    return item.payload;
  }

  // A session ended (its fingerprint), or every one of the account (null): its browsers and its iPhones get nothing more.
  // A device without a fingerprint goes only with null.
  function endSession(session) {
    const ended = item => session === null || item.session === session;
    for (const [id, item] of previews) if (ended(item)) previews.delete(id);
    const kept = store.subscriptions.filter(sub => !ended(sub));
    const devices = store.apns.filter(dev => !ended(dev));
    if (kept.length === store.subscriptions.length && devices.length === store.apns.length) return;
    store.subscriptions = kept;
    store.apns = devices;
    save();
  }

  function keepPreview(sub, payload) {
    const now = Date.now();
    for (const [key, item] of previews) {
      if (item.until > now && previews.size < MAX_PREVIEWS) break;
      previews.delete(key);
    }
    const id = randomUUID();
    previews.set(id, { session: sub.session, endpoint: sub.endpoint, payload, until: now + PREVIEW_MS });
    return id;
  }

  // Sends one notification to every browser that subscribed and every iOS device. Resolves once each has answered.
  async function notify(notice) {
    const [browsers, devices] = await Promise.all([notifyBrowsers(notice), notifyDevices(notice)]);
    return [...browsers, ...devices];
  }

  async function notifyBrowsers({ title, body, target, tag, urgency, buttons }) {
    if (!store.subscriptions.length || !store.vapid) return [];
    // A Chief message's answers go to the worker, which draws them as the browser allows (public/sw.js).
    const payload = { title, body, target, tag, ...(buttons?.answers ? { answers: buttons.answers, answerKey: buttons.key } : {}) };
    return Promise.all(store.subscriptions.map(async (sub) => {
      let status;
      const id = keepPreview(sub, payload);
      try {
        status = await webPush.send(sub, { preview: id }, { vapid: store.vapid, subject: sub.subject || 'mailto:botdot@localhost', urgency: urgency || 'normal', fetchImpl });
      } catch (e) {
        log.error(`[push] ${new URL(sub.endpoint).host}: ${e.message}`);
        return { endpoint: sub.endpoint, error: e.message };
      }
      if ((status === 404 || status === 410) && store.subscriptions.includes(sub)) { remove(sub.endpoint); log.log(`[push] ${new URL(sub.endpoint).host} dropped a subscription (${status}); botdot dropped it too`); }
      else if (status < 200 || status >= 300) log.error(`[push] ${new URL(sub.endpoint).host} answered ${status}`);
      return { endpoint: sub.endpoint, status };
    }));
  }

  // Follows the feed: what makes a notification is sent to every browser that subscribed, and said on the feed after
  // the event that made it (`notification`, `notification_closed`). `sent` gets each send's promise (for the tests).
  function follow(feed, { onScreen, chiefName, language, sent = () => {} } = {}) {
    const f = follower({ rung, onScreen, chiefName, language });
    const say = (type, data) => { if (typeof feed.emit === 'function') setImmediate(() => feed.emit(type, data)); };
    return feed.subscribe((ev) => {
      const { notices, changed, closed } = f.take(ev);
      if (changed) save();
      for (const n of notices) {
        sent(notify(n).catch((e) => log.error(`[push] ${e.message}`)));
        say('notification', { title: n.title, body: n.body, target: n.target, tag: n.tag });
      }
      for (const tag of new Set(closed)) say('notification_closed', { tag });
    });
  }

  return {
    publicKey: () => vapid().publicKey, add, remove, preview, endSession, has, count: () => store.subscriptions.length, notify, follow,
    relayOn: () => !!relayUrl, addDevice, removeDevice, deviceCount: () => store.apns.length,
  };
}

module.exports = { create, follower, checkSubscription, plain, runText, chiefText, BODY_MAX, MAX_SUBSCRIPTIONS, MAX_DEVICES };
