// Keep the owner's words first so commands work. A passage follows in a readable Markdown block
// even on older apps. Its label is display text, never an address or authority.
(function (root) {

// The quote of the selected text: '' when there is nothing to quote.
function block(selected) {
  const lines = String(selected ?? '').replace(/\r\n?/g, '\n').replace(/ /g, ' ').split('\n').map((l) => l.replace(/\s+$/, ''));
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines.at(-1)) lines.pop();
  const kept = lines.filter((l, i) => l || lines[i - 1]); // several blank lines in a row are one
  return kept.map((l) => (l ? `> ${l}` : '>')).join('\n');
}

// The text of a selection in a message (a range's cloneContents()), as the owner saw it: a list keeps its "- " or
// "1. ", paragraphs keep a blank line between them, a line break is one, a bot named in the owner's message is its
// "@" mention. pre: the message keeps its spaces and line breaks (the owner's own, drawn as written).
const SKIP = new Set(['SVG', 'BUTTON', 'IMG', 'SCRIPT', 'STYLE']);
const PARAS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE', 'TABLE', 'HR']);
function read(root, pre = false) {
  let out = '';
  const breaks = (n) => {
    if (!out) return;
    const have = out.length - out.replace(/\n+$/, '').length;
    if (have < n) out += '\n'.repeat(n - have);
  };
  const bullets = [];
  const walk = (node, keep, depth) => {
    if (node.nodeType === 3) {
      let t = String(node.nodeValue ?? '');
      if (!keep) {
        t = t.replace(/[ \t\r\n\f]+/g, ' ');
        if (!out || out.endsWith('\n')) t = t.replace(/^ /, '');
      }
      out += t;
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 11) return; // an element, or the fragment itself
    const tag = String(node.nodeName || '').toUpperCase();
    const cls = node.classList;
    if (SKIP.has(tag) || cls?.contains('bubble-files')) return;
    if (tag === 'BR') { out += '\n'; return; }
    if (cls?.contains('mention') && node.getAttribute?.('title')) { out += node.getAttribute('title'); return; }
    const kids = () => { for (const c of node.childNodes || []) walk(c, keep || tag === 'PRE', depth); };
    if (tag === 'LI') {
      breaks(1);
      const list = node.parentNode, ordered = String(list?.nodeName || '').toUpperCase() === 'OL';
      const items = [...(list?.childNodes || [])].filter((c) => String(c.nodeName).toUpperCase() === 'LI');
      const n = (Number(list?.getAttribute?.('start')) || 1) + Math.max(0, items.indexOf(node));
      const start = out.length;
      const marker = '  '.repeat(depth) + (ordered ? `${n}. ` : '- ');
      out += marker;
      for (const c of node.childNodes || []) walk(c, keep, depth + 1);
      // A range ending at the next item can contain its empty shell.
      if (!out.slice(start + marker.length).trim()) out = out.slice(0, start);
      else bullets.push({ start, marker });
      breaks(1);
      return;
    }
    if (tag === 'UL' || tag === 'OL') {
      const inner = depth > 0; // a list inside an item
      breaks(inner ? 1 : 2);
      for (const c of node.childNodes || []) walk(c, keep, inner ? depth : 0);
      breaks(inner ? 1 : 2);
      return;
    }
    if (tag === 'TD' || tag === 'TH') {
      if (!out.endsWith('\n') && out) out += ' | ';
      kids();
      return;
    }
    const lines = PARAS.has(tag) ? 2 : tag === 'TR' || tag === 'DIV' ? 1 : 0;
    breaks(lines);
    kids();
    breaks(lines);
  };
  walk(root, pre, 0);
  if (bullets.length === 1 && out.trimStart().startsWith(bullets[0].marker) && !out.slice(0, bullets[0].start).trim()) {
    return out.slice(bullets[0].start + bullets[0].marker.length);
  }
  return out;
}

function passage(source, selection) {
  const name = String(source || '').replace(/\s+/g, ' ').trim();
  const lines = block(selection);
  return name && lines ? { source: name, text: lines.replace(/^> ?/gm, '') } : null;
}

const header = '> ↩ ';
function message(text, refs) {
  return [text, ...refs.map(q => header + q.source + '\n' + block(q.text))].filter(Boolean).join('\n\n');
}

function split(raw) {
  const text = String(raw ?? '');
  const refs = [];
  if (!text.includes(header)) return { text, refs };
  const parts = text.split(/\n\n(?=> ↩ )/);
  while (parts.length) {
    const [head, ...lines] = parts.at(-1).split('\n');
    if (!head.startsWith(header) || !head.slice(header.length).trim() || !lines.length || !lines.every(l => l === '>' || l.startsWith('> '))) break;
    refs.push({ source: head.slice(header.length), text: lines.map(l => l.slice(2)).join('\n') });
    parts.pop();
  }
  return { text: parts.join('\n\n'), refs: refs.reverse() };
}

// The same two-line preview in the box, over the owner's words and in a file comment.
function preview(source, text, remove = '') {
  const arrow = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 6 6v5"/></svg>';
  return '<button type="button" class="ref-body" aria-expanded="false"><span class="ref-source">' + arrow + esc(source) +
    '</span><span class="ref-text">' + esc(text) + '</span></button>' +
    (remove ? '<button type="button" class="ref-remove" aria-label="' + esc(remove) + '"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' : '');
}

function sent(source, text, run = '') {
  const jump = run ? ' data-answer-of="' + esc(run) + '"' : '';
  return '<div class="ref-row ref-sent"' + jump + '>' + preview(source, text) + '</div>';
}

function waiting(runId, botId) {
  const target = state.runs.find(r => r.id === runId && r.botId === botId);
  return target ? sent(botById(botId)?.name || tr('Reply'), target.result || target.prompt || tr('this task')) : '';
}

function history(raw) {
  return split(raw).refs.map(q => sent(q.source, q.text)).join('');
}

const api = { block, read, passage, message, split, preview, sent, history, waiting };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.Quote = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
