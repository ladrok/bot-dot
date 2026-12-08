// A reply as speech (ADR 328): what a voice conversation reads aloud of a bot's reply, and in which pieces. The page loads
// this file as a plain <script> (window.SpeechText), Node as a module (the tests). It touches nothing outside itself.
//
//   SpeechText.speakable(text)           the words of a reply that are said: no code, Markdown marks, links (their words stay),
//                                        web addresses, tables, `ui` fences or [[choices: …]] / [[ask: …]] markers; one line per
//                                        paragraph, heading or list item, each ending as a sentence
//   SpeechText.pieces(text, opts)        the pieces of a speakable text that are complete: { pieces, rest } (below)
//   SpeechText.planner()                 what to say as a reply's draft grows (draft(text)) and ends (end(reply)): the pieces
//                                        that are new, each once, in order, never again when the draft shrinks or is cleared;
//                                        drop() leaves out the rest of the message being written (it was spoken over);
//                                        held() is what of it was not given as a piece yet (a sentence still growing)
//   SpeechText.isInterruption(heard, saying)  whether a partial transcript is the owner speaking over the voice: at least
//                                        3 letters of words that are not words of what is being said
//
// A piece is a sentence, or a clause of one that is longer than the piece may be: the first piece of a reply at most
// FIRST_MAX characters (it is spoken at once), the later ones at most LATER_MAX. A sentence is complete when more text
// follows it (a draft's last sentence may still grow); the end of the reply completes the last.

(function (root) {
const FIRST_MAX = 90;
const LATER_MAX = 220;
const MIN_CUT = 25; // a piece cut out of a long sentence is not shorter than this, where a clause allows it

// Words that end with a full stop without ending a sentence (English and Polish; lower case, no stop).
const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'inc', 'ltd', 'fig', 'approx', 'dept', 'cf', 'ca', 'est', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'np', 'tzn', 'tzw', 'itd', 'itp', 'godz', 'ul', 'pl', 'ok', 'mgr', 'inż', 'hab', 'tys', 'mln', 'mld', 'wg', 'ww', 'ws', 'im', 'św', 'ks', 'płk', 'gen', 'por', 'kpt', 'nr', 'tel', 'art', 'pkt', 'ust', 'poz', 'zob', 'red', 'wyd', 'os', 'pn', 'wt', 'śr', 'czw', 'sob', 'niedz', 'ndz', 'ang', 'pol', 'ros', 'niem', 'fr',
]);

// ---------- the words that are said ----------

function speakable(text) {
  const lines = [];
  let fence = null; // a code fence is open: its first run of marks
  for (const line of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !line.replace(/^\s*[`~]+/, '').trim()) fence = null;
      continue;
    }
    if (mark) { fence = mark[1]; continue; } // a fence of any kind, `ui` too, and one still open, to the end
    lines.push(line);
  }
  const out = [];
  for (const raw of lines) {
    let line = raw;
    if (/^\s*\[\[/.test(line)) continue; // a marker line, and the beginning of one
    if (/^\s*\|/.test(line) || /^\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line)) continue; // a table
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) continue; // a rule
    let heading = false;
    line = line.replace(/^\s*#{1,6}\s+/, () => { heading = true; return ''; }).replace(/^\s*>+\s?/, '');
    let item = false;
    line = line.replace(/^\s*(?:[-*+•]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, () => { item = true; return ''; });
    line = line
      .replace(/\[\[\s*(?:choices|ask|draft)\b[^\]]*\]\]/gi, ' ').replace(/\[\[.*$/, ' ') // a marker inside a line, or one begun
      .replace(/<br\s*\/?>/gi, ' ').replace(/<\/?[a-z][^>]*>/gi, ' ') // tags and autolinks
      .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, '$1') // an image: its words
      .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1') // a link: its words
      .replace(/\[([^\]\n]*)\]\[[^\]\n]*\]/g, '$1')
      .replace(/\[([^\]\n]*)\]\([^)\n]*$/, '$1') // a link still being written
      .replace(/\[(?=[^\]]*$)/, '') // a lone [
      .replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ') // a web address
      .replace(/`+([^`\n]*)`+/g, '$1').replace(/`/g, '')
      .replace(/~~/g, '').replace(/\*\*+|__+/g, '')
      .replace(/(^|[\s(])[*_]+(?=\S)/g, '$1').replace(/(?<=\S)[*_]+(?=[\s).,;:!?]|$)/g, '')
      .replace(/[\p{Extended_Pictographic}️‍]/gu, '')
      .replace(/\s+/g, ' ').trim();
    if (!line || !/[\p{L}\p{N}]/u.test(line)) continue;
    if ((heading || item) && /[\p{L}\p{N}]$/u.test(line)) line += '.';
    out.push(line);
  }
  return out.join('\n');
}

// ---------- the pieces ----------

// Where the first complete sentence of `s` ends (the index after its stop and closing marks), or -1 while it may still
// go on: a stop counts once more text follows it; `final` makes the end of the text one.
function boundary(s, final) {
  const nl = s.search(/\n\s*\S/);
  const stop = /([.!?…]+)(["'”’)\]»]*)(\s+)(?=\S)/gu;
  let m;
  while ((m = stop.exec(s))) {
    if (nl >= 0 && m.index > nl) break;
    const end = m.index + m[1].length + m[2].length;
    if (m[1].includes('!') || m[1].includes('?') || m[1] === '…') return end;
    // A single stop: not after an abbreviation or an initial, and not before a lower case letter ("etc. and", "godz. dziesiąta").
    const word = (/([\p{L}\p{N}.'’-]+)$/u.exec(s.slice(0, m.index)) || [])[1] || '';
    const bare = word.replace(/^[-'’]+/, '').toLowerCase();
    const next = s[m.index + m[0].length];
    if (ABBREVIATIONS.has(bare) || /^\p{Lu}$/u.test(word) || /^(\p{L}\.)+\p{L}$/u.test(word) || /^\p{Ll}/u.test(next)) continue;
    return end;
  }
  if (nl >= 0) return nl;
  return final && s.trim() ? s.length : -1;
}

// `s` cut at the last clause (after a comma, semicolon or colon, or at a dash) or else the last space within `limit`
// characters; the index after the piece, with its mark.
function cutAt(s, limit) {
  const win = s.slice(0, limit + 1);
  let at = -1;
  for (const m of win.matchAll(/[,;:](?=\s)|\s[–—-](?=\s)/g)) { const end = m.index + m[0].length; if (end <= limit && end >= MIN_CUT) at = end; }
  if (at < 0) { const space = win.lastIndexOf(' '); at = space >= MIN_CUT ? space : limit; }
  return at;
}

// A complete sentence as its pieces: whole when it fits the first limit, else cut at clauses.
function split(sentence, limit) {
  const out = [];
  let s = sentence.trim();
  let max = limit;
  while ([...s].length > max) {
    const at = cutAt(s, max);
    out.push(s.slice(0, at).trim());
    s = s.slice(at).trim();
    max = LATER_MAX;
  }
  if (s) out.push(s);
  return out;
}

// The complete pieces of a speakable text, and the rest that may still grow. lead: the first piece is the reply's first
// (at most FIRST_MAX characters). final: the text is whole, so its last words are a piece too.
function pieces(text, { lead = false, final = false } = {}) {
  const out = [];
  let s = String(text ?? '');
  for (;;) {
    s = s.replace(/^\s+/, '');
    if (!s) break;
    const limit = !out.length && lead ? FIRST_MAX : LATER_MAX;
    const end = boundary(s, final);
    if (end >= 0) { out.push(...split(s.slice(0, end), limit)); s = s.slice(end); continue; }
    if ([...s].length > limit) { const at = cutAt(s, limit); out.push(s.slice(0, at).trim()); s = s.slice(at); continue; } // no stop yet, and long enough to be said
    break;
  }
  return { pieces: out.filter(Boolean), rest: s.trim() };
}

// What to say as a reply's draft grows. A draft is the whole text of the message being written since its last tool call
// (ADR 042), so the planner counts the pieces it has given: a longer draft gives the new ones, a shorter one (a held
// line comes back) none, and a cleared one ('') starts the next message's text again from its first piece. end(reply)
// gives what is left of the reply the run ended with. Each piece is given once.
function planner() {
  let said = 0; // pieces of the text being written that were given
  let lead = true; // the next first piece is the reply's first
  let dropping = false; // the owner spoke over it: the rest of the message being written is not said
  let last = null; // the text taken last, to say what of it has not been given
  const take = (text, final) => {
    const clean = speakable(text);
    last = clean ? { clean, lead, final } : null;
    if (!clean) { if (!final && (said || dropping)) { lead = false; said = 0; dropping = false; } return []; } // cleared: what follows is a new message
    const all = pieces(clean, { lead, final }).pieces;
    const fresh = all.slice(said);
    said = Math.max(said, all.length);
    return dropping ? [] : fresh;
  };
  // The words of the message being written that were not given as pieces yet (a sentence that may still grow, held back);
  // none once the owner spoke over it, whose growing text is not theirs to have cut off again.
  const held = () => { if (!last || dropping) return ''; const got = pieces(last.clean, last); return [...got.pieces.slice(said), got.rest].filter(Boolean).join(' '); };
  return { draft: (text) => take(text, false), end: (reply) => take(reply, true), drop() { dropping = true; }, held };
}

// ---------- speaking over the voice ----------

const words = (t) => String(t ?? '').toLowerCase().match(/\p{L}+/gu) || [];
// A partial transcript of at least 3 letters that are not words of what is being said is the owner speaking, not the
// voice heard again through their microphone.
function isInterruption(heard, saying) {
  const known = new Set(words(saying));
  return words(heard).filter((w) => !known.has(w)).join('').length >= 3;
}

const api = { FIRST_MAX, LATER_MAX, speakable, pieces, planner, isInterruption };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.SpeechText = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
