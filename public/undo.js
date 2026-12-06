// The hold behind every "· Undo" line of the page (#1882): something is done on the page at once, what it sends waits a
// few seconds, and Undo before then sends nothing at all. The chat's "Answers hidden · Undo" (app.js), a to-do's
// "Deleted · Undo" and "Done · Undo" (company-home.js) and a card's "Removed · Undo" (project-cards.js) each hold their
// keys in one of these, so the time and the putting back are written once.
//   h.start(key, run)  waits `ms`, then runs run({ leaving }); a key started again waits its time again.
//   h.cancel(key)      Undo: true when it was still waiting (nothing was sent), false when it was too late.
//   h.has(key)         still waiting: the Undo line stands.   h.busy(key): waiting, or sent and not answered yet.
//   h.flush()          the page is being left: everything waiting runs now with { leaving: true } (a send then asks
//                      the browser to keep the request going, fetch's `keepalive`).
// A plain <script>, as window.Undo; the tests load it with require.

(function (root) {

// The few seconds every Undo line stands.
const MS = 5000;

function holds({ ms = MS, timers = { set: (fn, t) => setTimeout(fn, t), clear: (id) => clearTimeout(id) } } = {}) {
  const waiting = new Map(); // key → { id, run }
  const flying = new Set(); // keys run and not answered
  function go(key, leaving) {
    const w = waiting.get(key);
    if (!w) return Promise.resolve();
    timers.clear(w.id);
    waiting.delete(key);
    flying.add(key);
    const done = () => { if (!waiting.has(key)) flying.delete(key); };
    let out;
    try { out = Promise.resolve(w.run({ leaving })); } catch { done(); return Promise.resolve(); } // what a send says on failure is its own
    return out.catch(() => {}).then(done);
  }
  return {
    start(key, run) {
      const was = waiting.get(key);
      if (was) timers.clear(was.id);
      waiting.set(key, { id: timers.set(() => { go(key, false); }, ms), run });
    },
    cancel(key) {
      const w = waiting.get(key);
      if (!w) return false;
      timers.clear(w.id);
      waiting.delete(key);
      return true;
    },
    has: (key) => waiting.has(key),
    busy: (key) => waiting.has(key) || flying.has(key),
    keys: () => [...waiting.keys()],
    flush: () => Promise.all([...waiting.keys()].map((k) => go(k, true))).then(() => {}),
  };
}

const api = { holds, MS };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.Undo = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
