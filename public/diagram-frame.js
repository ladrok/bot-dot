// The frame the web page's diagrams are drawn in (diagram-frame.html, ADR 041): botdot's own Mermaid draws each source
// the page sends and hands the SVG back as text, which the page cleans before it shows it (diagrams.js). It answers
// only the page that holds it, from the same address, and first says whether Mermaid is there.
// A plain <script> after vendor/mermaid/mermaid.min.js; the tests load it the same way.

(function (root) {

// Drawn only when asked, at the strict level (no script, no click handler, labels cleaned), in the system's theme on
// the page's surface and in its font (#1854: the dark theme on black, Mermaid's default on the light grey). Mermaid puts
// no error drawing of its own on the frame: a failed block is the page's.
const settings = (dark) => ({
  startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: dark ? 'dark' : 'default',
  themeVariables: { background: dark ? '#000000' : '#cdcdcf', fontFamily: 'Geist, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
});
// What the system says now; dark where the frame cannot ask. The page says which it is showing (#1867: the owner may have chosen), and that wins.
const isDark = (asked) => (typeof asked === 'boolean' ? asked : root.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true);

const page = root.parent;
const say = (message) => page.postMessage(message, root.location.origin);

try { root.mermaid.initialize(settings(isDark())); }
catch (e) { say({ ready: false, error: `Mermaid did not load: ${e.message}` }); return; }

root.addEventListener('message', async (e) => {
  if (e.source !== page || e.origin !== root.location.origin) return;
  const { id, source, dark } = e.data || {};
  if (!Number.isInteger(id) || typeof source !== 'string') return;
  try { root.mermaid.initialize(settings(isDark(dark))); say({ id, svg: (await root.mermaid.render(`diagram-${id}`, source)).svg }); }
  catch (err) { say({ id, error: String(err?.message || err) }); }
});
say({ ready: true });
})(typeof globalThis !== 'undefined' ? globalThis : this);
