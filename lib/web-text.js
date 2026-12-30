// What botdot reads of a web page it fetched: the icons it names (lib/favicon.js) and its text (lib/company-chief.js). A
// page is anyone's, so both read it in one pass, and in the readers' thread (lib/text-reader.js).
const { withoutTags } = require('./scan-tags');

const TEXT_MAX = 6000; // what of a page or a file the model is given

// The icons a page's <link> tags name, best first: a plain icon before the touch icon (larger), never an SVG.
function iconLinks(html, base) {
  const s = String(html);
  const found = [];
  const open = /<link\b/gi;
  while (open.exec(s)) {
    const at = open.lastIndex - 5;
    const end = s.indexOf('>', open.lastIndex);
    if (end < 0) break;
    open.lastIndex = end + 1;
    const tag = s.slice(at, end + 1);
    const attr = (name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'))?.slice(1).find((v) => v !== undefined);
    const rel = String(attr('rel') || '').toLowerCase().split(/\s+/);
    const href = attr('href');
    if (!href || !rel.some((r) => r === 'icon' || r === 'apple-touch-icon' || r === 'apple-touch-icon-precomposed')) continue;
    if (/svg/i.test(attr('type') || '') || /\.svgz?(\?|#|$)/i.test(href)) continue;
    let url;
    try { url = new URL(href.replace(/&amp;/g, '&'), base); } catch { continue; }
    if (url.protocol !== 'https:') continue;
    found.push({ url: url.href, touch: !rel.includes('icon') });
  }
  return [...found.filter((f) => !f.touch), ...found.filter((f) => f.touch)].map((f) => f.url);
}

// The first place `pattern` (with the g flag) matches from `at` on: { at, end }, or null.
function next(pattern, s, at) {
  pattern.lastIndex = at;
  const m = pattern.exec(s);
  return m && { at: m.index, end: pattern.lastIndex };
}
function titleOf(s) {
  const open = next(/<title/gi, s, 0);
  const from = open ? s.indexOf('>', open.end) : -1;
  const close = from < 0 ? null : next(/<\/title>/gi, s, from + 1);
  return close ? s.slice(from + 1, close.at) : '';
}
// The tag <meta name="description" …>, or ''.
function descriptionTag(s) {
  for (let open = next(/<meta\b/gi, s, 0); open;) {
    const end = s.indexOf('>', open.end);
    if (end < 0) return '';
    const tag = s.slice(open.at, end + 1);
    if (/name\s*=\s*["']?description/i.test(tag)) return tag;
    open = next(/<meta\b/gi, s, end + 1);
  }
  return '';
}
// The page without its scripts, styles, drawings and comments, each a space.
function shown(s) {
  let out = '';
  let from = 0;
  const unclosed = new Set(); // the names no closing tag follows any more
  const open = /<(script|style|noscript|svg|template)\b/gi;
  for (let m = open.exec(s); m; m = open.exec(s)) {
    const name = m[1].toLowerCase();
    const close = unclosed.has(name) ? null : next(new RegExp(`</${name}>`, 'gi'), s, open.lastIndex);
    if (!close) { unclosed.add(name); continue; }
    out += `${s.slice(from, m.index)} `;
    from = open.lastIndex = close.end;
  }
  const page = out + s.slice(from);
  out = '';
  from = 0;
  for (let at = page.indexOf('<!--'); at >= 0; at = page.indexOf('<!--', from)) {
    const end = page.indexOf('-->', at + 4);
    if (end < 0) break;
    out += `${page.slice(from, at)} `;
    from = end + 3;
  }
  return out + page.slice(from);
}

// A page's text: its title, its description, then what it shows, without scripts, styles or tags.
function pageText(html) {
  const s = String(html || '');
  const desc = descriptionTag(s).match(/content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i);
  const body = withoutTags(shown(s), ' ');
  const decode = (t) => t.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n) % 0x110000));
  return [titleOf(s), desc ? desc[1] ?? desc[2] : '', body].map((t) => decode(t).replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n').slice(0, TEXT_MAX);
}

module.exports = { iconLinks, pageText, TEXT_MAX };
