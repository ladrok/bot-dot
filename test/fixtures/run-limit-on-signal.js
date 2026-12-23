// Loaded into the test server only (NODE_OPTIONS). The 4 hours after which botdot ends a run (ADR 043, bots.js RUN_LIMIT_MS)
// pass when the test says so: a timer of exactly that long is kept, and each SIGUSR2 fires those that were set by then. With
// a limit of a second instead, a run on a busy machine was ended before its stand-in had started, which the tests wait for.
const path = require('node:path');
const LIMIT_MS = 4 * 60 * 60_000;
if (path.basename(process.argv[1] || '') === 'server.js') {
  const waiting = new Set();
  const { setTimeout: set, clearTimeout: clear } = global;
  global.setTimeout = Object.assign((fn, ms, ...args) => {
    const timer = set(fn, ms, ...args);
    if (ms === LIMIT_MS) { timer.fire = () => { clear(timer); fn(...args); }; waiting.add(timer); }
    return timer;
  }, set);
  global.clearTimeout = (timer) => { waiting.delete(timer); clear(timer); };
  process.on('SIGUSR2', () => {
    if (!waiting.size) console.error(`run-limit-on-signal: nothing here ends after ${LIMIT_MS} ms; is RUN_LIMIT_MS still that?`);
    for (const timer of [...waiting]) { waiting.delete(timer); timer.fire(); }
  });
}
