// Loaded into the test server only (NODE_OPTIONS). The clock of a run (ADR 043, bots.js runClock) goes when the test says so:
// RUN_CLOCK_ON_SIGNAL is "<length>:<step>", and each SIGUSR2 lets <step> ms go by for the timers of exactly <length> ms, the
// 4 hours of RUN_LIMIT_MS, the 20 minutes of RUN_IDLE_MS or the 5 of a look (chief.js LOOK_TIMEOUT_MS) (timers-by-hand.js). It says so in the log once it is done.
const path = require('node:path');
if (path.basename(process.argv[1] || '') === 'server.js') {
  const [length, step] = process.env.RUN_CLOCK_ON_SIGNAL.split(':').map(Number);
  const timers = require('./timers-by-hand').takeOver([length]);
  process.on('SIGUSR2', () => {
    if (!timers.pass(step)) console.error(`run-limit-on-signal: nothing here ends after ${length} ms; is that still the limit in the code?`);
    // The line that fifteenMinutesPass (run-limit-helpers.js) waits for.
    console.log(`run-limit-on-signal: ${step} ms went by`);
  });
}
