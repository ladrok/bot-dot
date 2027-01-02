// botdot's service worker (issue #87): it shows the notifications botdot sends this browser through its push service,
// and a tap opens the chat or the card they are about. And one page for no connection (issue #163): a page of botdot
// that can't be loaded shows offline.html, kept with i18n.js, which draws it in the account's language (#647). Nothing
// else is cached: not the app, not the API.
// The page registers it on every load (install.js), and again when "Notifications on this device" is turned on (push.js).
//
// A push is { title, body, target, tag } and, for a Chief message that ends with answers, `answers` and `answerKey` (ADR 300): `target` is "bot:<id>", "chief:<chatId>", "group:<id>", "room:<id>" (a
// shared room), "needs" (Needs you) or "app"; `tag` names the notification, so a newer one of the same chat or card
// takes its place.

// Where a target opens: the page's own address for it.
const ID = /^[\w.-]{1,80}$/;
function hashOf(target) {
  const t = String(target || '');
  const i = t.indexOf(':');
  const [kind, id] = i > 0 ? [t.slice(0, i), t.slice(i + 1)] : [t, ''];
  if (['bot', 'chief', 'group'].includes(kind) && ID.test(id)) return `#${kind}/${id}`;
  if (kind === 'room' && ID.test(id)) return `#rooms/${id}`; // a shared room (ADR 060): the page's Rooms view
  if (t === 'needs') return '#needs';
  return '#chief';
}

// The offline page: kept at install, under a name that changes with it (a new offline.html needs a new name here);
// older names go when this worker takes over. Its words (i18n.js) are kept with it, and answered from here only when
// they can't be loaded.
const OFFLINE = '/offline.html';
const WORDS = '/i18n.js';
const KEPT = 'botdot-offline-2';

// The offline page and its words, each kept unless it is already. Never fails: without the page a failed page fails
// as it would without botdot; without the words it is drawn in English.
const keep = async () => {
  for (const file of [OFFLINE, WORDS]) {
    try {
      if (await caches.match(file, { cacheName: KEPT })) continue;
      await (await caches.open(KEPT)).add(new Request(file, { cache: 'reload' }));
    } catch { /* no connection: the next page that loads tries again */ }
  }
};

self.addEventListener('install', (e) => {
  self.skipWaiting();
  // A worker installs even when the page can't be kept now: failing here would take push away with it.
  e.waitUntil(keep());
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== KEPT && name !== self.AiNotice?.CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

// A page that can't be loaded: the offline page in its place. Only pages, and the words the offline page loads: any
// other script, a picture or the API fails as before.
self.addEventListener('fetch', (e) => {
  const words = new URL(e.request.url, self.location.origin).pathname === WORDS;
  if (e.request.mode !== 'navigate' && !words) return;
  e.respondWith(fetch(e.request).then((page) => {
    e.waitUntil(keep()); // kept now if the install couldn't
    return page;
  }, async () => (await caches.match(words ? WORDS : OFFLINE, { cacheName: KEPT })) || Response.error()));
});

// The answers of a Chief message's push (ADR 300): [] unless it has 2 or more and the key that sends them once, and its target is
// a Chief chat. { chat, answers, key }.
const ANSWER_KEY = /^[A-Za-z0-9_-]{8,64}$/;
function answersOf(d) {
  const t = typeof d.target === 'string' ? d.target : '';
  const chat = t.startsWith('chief:') && ID.test(t.slice(6)) ? t.slice(6) : null;
  const answers = Array.isArray(d.answers) ? d.answers.filter((a) => typeof a === 'string' && a.trim()).slice(0, 3) : [];
  return chat && answers.length >= 2 && typeof d.answerKey === 'string' && ANSWER_KEY.test(d.answerKey) ? { chat, answers, key: d.answerKey } : null;
}

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { /* not botdot's: a plain notification */ }
  e.waitUntil(showPush(d));
});

async function showPush(d) {
  if (d?.preview) {
    try {
      const response = await fetch('/api/push/preview', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1' }, body: JSON.stringify({ preview: d.preview }) });
      // A userVisibleOnly subscription needs a notification even offline.
      // No private text or action without a confirmed preview.
      d = response.ok ? await response.json() : {};
    } catch { d = {}; }
  }
  const title = typeof d.title === 'string' && d.title ? d.title : 'botdot';
  const tag = typeof d.tag === 'string' && d.tag ? d.tag : typeof d.target === 'string' ? d.target : undefined;
  // As many answers as the browser allows (often 2), first answers first; all of them are kept for the tap.
  const given = answersOf(d);
  const room = typeof Notification !== 'undefined' && Number.isInteger(Notification.maxActions) ? Notification.maxActions : 0;
  const actions = given ? given.answers.slice(0, room).map((title, i) => ({ action: `answer:${i}`, title })) : [];
  return self.registration.showNotification(title, {
    body: typeof d.body === 'string' ? d.body : '',
    tag,
    renotify: !!tag,
    icon: '/icon-512.png',
    ...(actions.length ? { actions } : {}),
    data: { target: typeof d.target === 'string' ? d.target : 'app', ...(given ? { answers: given.answers, answerKey: given.key } : {}) },
  });
}

// An answer tapped in the notification: sent through the route the chat's own buttons use, with the key they use, and the page
// is not opened. false when it did not go (offline, refused): the tap then opens the chat, where the buttons are. A 200 is
// the same key taken before, the answer is in the chat already.
async function sendAnswer(data, action) {
  const m = /^answer:(\d)$/.exec(String(action || ''));
  const given = answersOf({ target: data?.target, answers: data?.answers, answerKey: data?.answerKey });
  const text = m && given ? given.answers[Number(m[1])] : undefined;
  if (typeof text !== 'string') return false;
  try {
    const res = await fetch(`/api/chief/chats/${encodeURIComponent(given.chat)}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1' }, body: JSON.stringify({ text, key: given.key }) });
    return !!res.ok;
  } catch { return false; }
}

// A tap: the page that is open is brought to the front and opens the target; without one, a new page opens on it.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = e.notification.data?.target || 'app';
  e.waitUntil((async () => {
    // Nothing goes to the bots before the AI notice is accepted (ai-notice.js): the page opens instead, says so and shows it.
    const unsent = !!e.action && !await self.AiNotice.acceptedForWorker();
    if (e.action && !unsent && await sendAnswer(e.notification.data, e.action)) return;
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const page = pages.find((c) => new URL(c.url).origin === self.location.origin);
    if (page) {
      page.postMessage({ type: 'open', target, ...(unsent ? { unsent } : {}) });
      return page.focus();
    }
    return self.clients.openWindow(`/${unsent ? '?unsent' : ''}${hashOf(target)}`);
  })());
});

if (typeof importScripts === 'function') importScripts('/push.js', '/ai-notice.js');

// The push service renewed the subscription: botdot is given the new one.
self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil((async () => {
    const key = e.oldSubscription?.options?.applicationServerKey;
    const sub = e.newSubscription || (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
    if (!sub) return;
    const current = await fetch('/api/push/key', { cache: 'no-store' });
    if (!current.ok) return;
    const serverKey = (await current.json()).publicKey;
    if (!self.Push.sameKey(sub.options?.applicationServerKey, serverKey)) return;
    await fetch('/api/push/subscriptions', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1' }, body: JSON.stringify(sub.toJSON()) });
  })().catch(() => {}));
});
