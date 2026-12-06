// The look of the page on this device (#1867): System (the default: the device's light or dark, as the stylesheet's
// `prefers-color-scheme` says), Light or Dark. The choice is kept in this browser only, and a <script> in the head
// applies it as the page loads, before the first paint, so a dark choice on a light device never flashes light.
// It sets `data-theme` on <html> (style.css: `:root[data-theme="dark"]` and `:root:not([data-theme="light"])`), turns the
// browser's bar colour (the `theme-color` meta tags) to it, and says `themechange` on the window when the look turns,
// whether by the choice or by the device while the choice is System (diagrams.js draws again in the other scheme).
// A plain <script>, not a module, in the page and in the tests.

(function (root) {

const KEY = 'botdot.theme';
const CHOICES = ['system', 'light', 'dark'];
const doc = root.document;
const DEVICE = root.matchMedia?.('(prefers-color-scheme: dark)');

const load = () => {
  try { const v = root.localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'system'; } catch { return 'system'; }
};
let choice = load();

// 'light' or 'dark', as the page is drawn now: the choice, or the device's while it is System (dark where the browser can't say).
const scheme = () => (choice !== 'system' ? choice : DEVICE ? (DEVICE.matches ? 'dark' : 'light') : 'dark');

// The bar colour per scheme, as the page's meta tags give them for the device; a choice makes both tags say the chosen one.
const bars = [...(doc?.querySelectorAll?.('meta[name="theme-color"][media]') ?? [])].map((el) => ({ el, content: el.getAttribute('content'), scheme: /\blight\b/.test(el.getAttribute('media')) ? 'light' : 'dark' }));

function apply() {
  const html = doc?.documentElement;
  if (!html) return;
  if (choice === 'system') delete html.dataset.theme; else html.dataset.theme = choice;
  const chosen = bars.find((b) => b.scheme === choice);
  for (const b of bars) b.el.setAttribute('content', chosen ? chosen.content : b.content);
}

let shown = scheme();
function changed() {
  apply();
  if (scheme() === shown) return;
  shown = scheme();
  root.dispatchEvent?.(new root.Event('themechange'));
}

// Saves the choice ('system' forgets it) and applies it at once. A browser that won't keep it still shows it until the page closes.
function set(next) {
  if (!CHOICES.includes(next) || next === choice) return choice;
  choice = next;
  try { if (next === 'system') root.localStorage.removeItem(KEY); else root.localStorage.setItem(KEY, next); } catch { /* not kept, shown */ }
  changed();
  return choice;
}

apply();
// The device turns light or dark: it matters only while the choice is System.
DEVICE?.addEventListener?.('change', () => { if (choice === 'system') changed(); });
// Another tab of this browser chose: this one follows.
root.addEventListener?.('storage', (e) => { if (e.key === KEY || e.key === null) { choice = load(); changed(); } });

root.Theme = { CHOICES, get choice() { return choice; }, scheme, set };
})(typeof globalThis !== 'undefined' ? globalThis : this);
