// Who gets what you send (AI notice): the facts of the iPhone's notice (AiNotice.kt in android/shared), shown in this browser before
// anything goes to the bots and accepted once per version. The desktop app is a window on this page, so it is covered too.
// It shows when the page opens; "Not now" leaves the chats to read, and it shows again at the next thing that would go to
// a bot. Kept per browser, as the phones keep it per phone; the service worker (sw.js) reads it from a cache, as it has no
// localStorage.
// A plain <script>, as window.AiNotice; sw.js and the tests load it the same way.

(function (root) {

const VERSION = 2; // AiNotice.VERSION of android/shared: raised together, so that everyone is asked again (test/ai-notice-web.test.js)
const KEY = 'botdot.aiNotice';
const CACHE = 'botdot-ai-notice';
const ENTRY = '/ai-notice-accepted';

const text = () => tr('Your bots send your messages, files and what they read for you to the provider of the AI model they use: Anthropic for Claude, OpenAI for ChatGPT, Mistral, Google, or another provider you connect to botdot. Background work, such as deciding who answers in a group or reviewing a bot\'s memory, can go to the provider of another model of your account. If Jev is on for your server, some of it also goes to OpenRouter and TypeSafe. What a bot reads or does in an app you connect through Composio goes through Composio, also in scheduled jobs and when your server checks the app by itself. In a voice conversation, what you say and the replies also go to ElevenLabs.');
const refused = () => tr('Tap Continue on the notice in botdot first.');

// The requests that bring a bot nothing of yours: what the page sends by itself, settings, sign-ins, how things are laid
// out, each with its whole address. Every other one that is not a GET or a DELETE waits for the notice: also /settings itself
// and a bot's own, which carry the instructions written there, and a saved login, whose name and username the bots see. The same list as AiNotice.QUIET of android/shared.
const QUIET = [
  /^\/(presence|read|push|whats-new|setup|proxies|storage|backups|export|connectors|groups|cron|voice\/key|voice\/voices)(\/|$)/,
  /^\/settings\//,
  /^\/vault\/bitwarden\//,
  /^\/dashboard\/(layout|refresh|live)$/,
  /^\/dashboard\/tiles\/[^/]+\/(move|size)$/,
  /^\/bots\/[^/]+\/computer(\/desktop|\/move|\/stop)?$/,
  /^\/computer\//,
  /^\/company\/(layout|chief-chat|dispatch\/stop)$/,
  /^\/(runs|group-chats|chief\/chats)\/[^/]+\/(stop|stop-here|dismiss|choices-dismissed)$/,
  /^\/chief\/chats\/[^/]+\/messages\/\d+\/(rating|choices-dismissed)$/,
  /^\/bots\/[^/]+\/pages\/[^/]+\/(data|board|versions\/\d+)$/,
  /^\/bots\/[^/]+\/file-comments\/discard$/,
];

// Whether a request (its address on this botdot, "/api/…" or "/front-door/…") takes something to the bots.
function sends(method, address) {
  if (['GET', 'HEAD', 'DELETE'].includes(String(method || 'GET').toUpperCase())) return false;
  const path = address.split('?')[0];
  if (path.startsWith('/api/')) return !QUIET.some((r) => r.test(path.slice(4)));
  return /^\/front-door\/rooms\/[^/]+\/messages$/.test(path);
}

let here = false; // accepted in this page, where the browser keeps nothing (a private window)
const covers = (v) => Number(v) >= VERSION;
function accepted() {
  if (here) return true;
  try { return covers(root.localStorage.getItem(KEY)); } catch { return false; }
}
// For the service worker, which answers a notification without the page.
const tellWorker = async () => { try { await (await root.caches.open(CACHE)).put(ENTRY, new Response(String(VERSION))); } catch { /* no caches: its answers open the page */ } };
async function acceptedForWorker() {
  try { return covers(await (await root.caches.match(ENTRY, { cacheName: CACHE }))?.text()); } catch { return false; }
}
function accept() {
  here = true;
  try { root.localStorage.setItem(KEY, String(VERSION)); } catch { /* asked again when the page is next loaded */ }
  tellWorker();
}

let open = null; // the notice on screen: { dialog, answer }
// The notice, over whatever is open: true once accepted, false for "Not now". Asked twice, it shows once.
function ask() {
  if (accepted()) return Promise.resolve(true);
  if (open) return open.answer;
  const d = document.createElement('dialog');
  d.id = 'ai-notice';
  d.setAttribute('aria-labelledby', 'ai-notice-text');
  d.innerHTML = `<div class="modal-body"><p id="ai-notice-text">${esc(text())}</p></div>
    <div class="modal-foot"><button type="button" class="btn" data-later>${tr('Not now')}</button><button type="button" class="btn primary" data-go>${tr('Continue')}</button></div>`;
  const answer = new Promise((resolve) => {
    d.querySelector('[data-go]').onclick = () => { accept(); d.close(); };
    d.querySelector('[data-later]').onclick = () => d.close();
    d.addEventListener('close', () => { open = null; d.remove(); resolve(accepted()); }, { once: true });
  });
  open = { dialog: d, answer };
  document.body.append(d);
  d.showModal();
  d.querySelector('[data-go]').focus();
  return answer;
}

// Before a request goes: nothing for one the notice is not about, else the notice until it is accepted. "Not now" throws a
// refusal, which each place that sends shows as it shows botdot's own, with the text still in its box.
async function allow(method, address) {
  if (!sends(method, address) || await ask()) return;
  throw Object.assign(new Error(refused()), { status: 0, refused: true });
}

// The page opens: the notice, unless this browser accepted it. Accepted in another tab, it goes here too.
function start() {
  root.addEventListener('storage', (e) => { if (e.key === KEY && accepted()) open?.dialog.close(); });
  if (accepted()) tellWorker();
  return ask();
}

const api = { VERSION, KEY, CACHE, QUIET, sends, accepted, acceptedForWorker, ask, allow, start, tellWorker, refused };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.AiNotice = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
