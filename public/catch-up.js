// The catch-up line on the web page (ADR 299, docs/api.md "The catch-up line"). The server writes one line for the Chief's row (`catchUp` of
// GET /api/chief: { key, text, target }); this page decides when to show it. It remembers when it was last in front, and when it comes back after
// 4 hours or more it shows the line on the Chief's row. The line stays until the owner opens what it points to or the Chief's chat, and does not
// come back for the same thing (its `key`). It is botdot's state line, not a message: in no chat, no dot, no sound.
// What is kept is { front: when the page was last in front (ms), on: the line is to be shown, done: the key of the line last opened }.
// The line belongs to the return: the first read of the Chief after coming back that has no line turns it off, so a card that arrives later in the
// visit is no catch-up (settled, keeper.settle).
// A plain <script>, as window.CatchUp; the tests load it the same way.

(function (root) {

const AWAY_MS = 4 * 60 * 60 * 1000;
const TICK_MS = 60 * 1000; // while in front, the time it was last there is kept this often
const KEY = 'botdot.catchUp';

// The page comes to the front (it starts, or is shown again): away for AWAY_MS or more turns the line on. Never been in front before: not away.
const came = (s, now) => ({ ...s, front: now, ...(Number.isFinite(s.front) && now - s.front >= AWAY_MS ? { on: true } : {}) });
// The page is in front, or leaves it: when it was last there.
const seen = (s, now) => ({ ...s, front: now });
// The line to draw: the server's, while it is on and is not what the owner opened already. null for none.
const shown = (s, line) => (s.on && line?.key && line.text && line.key !== s.done ? line : null);
// The first read of the Chief after the return had no line: nothing waited then, so the line is off for the rest of the visit.
const settled = (s, line) => (s.on && !(line?.key && line.text) ? { ...s, on: false } : s);
// The owner opened what the line points to, or the Chief's chat: it goes, and does not come back for that. `line`: what was drawn.
const opened = (s, line) => ({ ...s, on: false, ...(shown(s, line) ? { done: line.key } : {}) });
// Whether opening `view` is opening what the line points to: Needs you or a bot's chat. (The Chief's chat ends any line: keeper.open.)
const opens = (line, view, id) => !!line && ((line.target?.kind === 'needs' && view === 'needs') || (line.target?.kind === 'bot' && view === 'bot' && line.target.id === id));

// The state kept in `storage` (localStorage): a store whose reads and writes never throw, and that is only as good as the browser lets it be.
// Other tabs of the page share it, so this one never works from a copy it read earlier: every decision reads what is kept now (`load`), changes only
// its own part of that and writes it (`change`), so a tab that was hidden for hours writes nothing old over what another tab did since (the time it was
// last in front, the key of the line opened). When nothing can be read, what this tab last knew is what it goes on with.
function keeper(storage, clock = Date.now) {
  let s = {};
  const load = () => {
    try { const v = JSON.parse(storage.getItem(KEY)); if (v && typeof v === 'object') s = { front: Number(v.front), on: v.on === true, done: typeof v.done === 'string' ? v.done : '' }; } catch { /* the last known */ }
    return s;
  };
  load();
  const set = (next) => { s = next; try { storage.setItem(KEY, JSON.stringify(s)); } catch { /* not kept */ } return s; };
  const change = (fn) => set(fn(load()));
  let since = null; // when the page came back and turned the line on, until the first read after that has been looked at (this tab's own, not kept: a reload reads again)
  return {
    came() { const now = clock(); const was = load().on; change((k) => came(k, now)); if (!was && s.on) since = now; return s; },
    // A read of the Chief that began at `startedAt` came back with `line` (or none). The first that began after the return settles the line: true when
    // that turned it off. An earlier read (in flight when the owner came back) says nothing about now.
    settle(line, startedAt) {
      if (since === null || !(startedAt >= since) || !load().on) return false;
      since = null;
      const next = settled(s, line);
      if (next === s) return false;
      set(next);
      return true;
    },
    seen: () => change((k) => seen(k, clock())),
    shown: (line) => shown(load(), line),
    // The owner opened `view` (and `id`, a bot's): true when that ended the line, so the page draws again.
    open(line, view, id) { if (!load().on || !(view === 'chief' || opens(line, view, id))) return false; change((k) => opened(k, line)); return true; },
    state: () => load(),
  };
}

// The line as the list draws it: a button under the Chief's row, its words as the server wrote them (text, never markup).
const html = (line, esc) => (line ? `<button type="button" class="catch-up" data-catch-up title="${esc(line.text)}"><span>${esc(line.text)}</span></button>` : '');

const api = { AWAY_MS, TICK_MS, KEY, came, seen, shown, settled, opened, opens, keeper, html };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.CatchUp = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
