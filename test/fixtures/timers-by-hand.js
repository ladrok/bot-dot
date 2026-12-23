// Timers whose time passes when a test says so, not by the clock (run-limit-on-signal.js, app-build-clock.test.js). With a
// limit of a second instead, a run on a busy machine was ended before its stand-in had started, which the tests wait for.
// takeOver(lengths) keeps every setTimeout of exactly one of those lengths (ms) from then on; pass(ms) lets that much time
// go by for those set by then, and fires the ones that are due, the first due first. Returns how many there were.
function takeOver(lengths) {
  const waiting = new Map(); // timer -> { left, fire }
  const { setTimeout: set, clearTimeout: clear } = global;
  global.setTimeout = Object.assign((fn, ms, ...args) => {
    const timer = set(fn, ms, ...args);
    if (lengths.includes(ms)) waiting.set(timer, { left: ms, fire: () => { clear(timer); fn(...args); } });
    return timer;
  }, set);
  global.clearTimeout = (timer) => { waiting.delete(timer); clear(timer); };
  return {
    pass(ms) {
      const were = [...waiting].sort(([, a], [, b]) => a.left - b.left);
      for (const [, w] of were) w.left -= ms;
      for (const [timer, w] of were) if (w.left <= 0 && waiting.delete(timer)) w.fire(); // not one that an earlier one cleared
      return were.length;
    },
  };
}

module.exports = { takeOver };
