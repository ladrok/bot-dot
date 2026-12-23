// The two limits of a run's clock (ADR 043), over when a test says so (fixtures/run-limit-on-signal.js): startServer's `env`
// with one of these, then its function, for every run and turn that goes on now on that server and for none that starts later.
// LIMIT_ON_SIGNAL: the 4 hours after which botdot ends a run, all at once with fourHoursPass(srv).
// SILENCE_ON_SIGNAL: the 20 minutes of silence, 15 at a time with await fifteenMinutesPass(srv), done when it resolves.
const path = require('path');
const { waitFor } = require('./helpers');

const MINUTE = 60_000;
const onSignal = (length, step) => ({ RUN_CLOCK_ON_SIGNAL: `${length}:${step}`, NODE_OPTIONS: `--require=${JSON.stringify(path.join(__dirname, 'fixtures', 'run-limit-on-signal.js'))}` });
const LIMIT_ON_SIGNAL = onSignal(240 * MINUTE, 240 * MINUTE);
const SILENCE_ON_SIGNAL = onSignal(20 * MINUTE, 15 * MINUTE);

const fourHoursPass = (server) => process.kill(server.pid, 'SIGUSR2');
async function fifteenMinutesPass(server) {
  const passed = () => server.log.join('').split('ms went by').length;
  const before = passed();
  process.kill(server.pid, 'SIGUSR2');
  await waitFor(() => passed() > before, { what: 'the 15 minutes to pass' });
}

module.exports = { LIMIT_ON_SIGNAL, SILENCE_ON_SIGNAL, fourHoursPass, fifteenMinutesPass };
