// Finds tags in XML and HTML in one pass, for the readers of files and pages botdot was given (lib/office-text.js,
// lib/web-text.js).

// Every tag that begins with `open` ("<row", "<c ", or a whole "<si>"), as { at, end }: `end` is its ">". least:
// the fewest characters between `open` and that ">". The next is looked for after `end`, or from a place passed to next().
function* tags(s, open, least = 0) {
  const complete = open.endsWith('>');
  let end = -1;
  let at = s.indexOf(open);
  while (at >= 0) {
    const from = at + open.length;
    if (complete) end = from - 1; else if (end < from) end = s.indexOf('>', from);
    if (end < 0) return;
    const next = !complete && end - from < least ? at + 1 : (yield { at, end }) ?? end + 1;
    at = s.indexOf(open, next);
  }
}

// Every element from its opening tag to the first `close` after it, whole.
function elements(s, open, close) {
  const out = [];
  const found = tags(s, open);
  for (let t = found.next(); !t.done;) {
    const to = s.indexOf(close, t.value.end + 1);
    if (to < 0) break;
    out.push(s.slice(t.value.at, to + close.length));
    t = found.next(to + close.length);
  }
  return out;
}

// The same for an element that may close itself ("<row/>"). selfFirst: one that does ends there; else only when no
// `close` follows it.
function elementsOrEmpty(s, open, close, { selfFirst }) {
  const out = [];
  let closes = true; // whether a `close` can still follow
  const found = tags(s, open);
  for (let t = found.next(); !t.done;) {
    const { at, end } = t.value;
    const empty = s[end - 1] === '/' && end - 1 >= at + open.length;
    let to = -1;
    if (!(empty && selfFirst) && closes) {
      to = s.indexOf(close, end + 1);
      if (to < 0) closes = false; else to += close.length;
    }
    if (to < 0 && empty) to = end + 1;
    if (to >= 0) out.push(s.slice(at, to));
    t = found.next(to < 0 ? at + 1 : to);
  }
  return out;
}

// What stands between the first `open` and the first `close` after it, or undefined.
function between(s, open, close) {
  const at = s.indexOf(open);
  const to = at < 0 ? -1 : s.indexOf(close, at + open.length);
  return to < 0 ? undefined : s.slice(at + open.length, to);
}

// The text with `by` in place of each tag.
function withoutTags(s, by = '') {
  let out = '';
  let from = 0;
  const found = tags(s, '<', 1);
  for (let t = found.next(); !t.done; t = found.next()) {
    out += s.slice(from, t.value.at) + by;
    from = t.value.end + 1;
  }
  return out + s.slice(from);
}

module.exports = { tags, elements, elementsOrEmpty, between, withoutTags };
