// The limits of a run's clock (ADR 043) and of some others, over when a test says so (fixtures/run-limit-on-signal.js): startServer's `env`
// with one of these, then its function, for every run and turn that goes on now on that server and for none that starts later.
// LIMIT_ON_SIGNAL: the 4 hours after which botdot ends a run, all at once with fourHoursPass(srv).
// LOOK_ON_SIGNAL: the 5 minutes after which it ends a look, a page's run or a card's run (chief.js), all at once with lookLimitPasses(srv).
// ROUTER_ON_SIGNAL: the time the group router's answer may take (group-router.js), a minute here, all at once with routerTimePasses(srv).
// VAULT_ON_SIGNAL: the 45 seconds a request waits for Bitwarden (routes/http.js inTime), all at once with vaultWaitPasses(srv).
// SILENCE_ON_SIGNAL: the 20 minutes of silence, 15 at a time with await fifteenMinutesPass(srv), done when it resolves.
const path = require('path');
const { waitFor } = require('./helpers');

const MINUTE = 60_000;
const onSignal = (length, step) => ({ RUN_CLOCK_ON_SIGNAL: `${length}:${step}`, NODE_OPTIONS: `--require=${JSON.stringify(path.join(__dirname, 'fixtures', 'run-limit-on-signal.js'))}` });
const LIMIT_ON_SIGNAL = onSignal(240 * MINUTE, 240 * MINUTE);
const LOOK_ON_SIGNAL = onSignal(5 * MINUTE, 5 * MINUTE);
const ROUTER_MS = MINUTE + 1; // no other timer's length
const ROUTER_ON_SIGNAL = { ...onSignal(ROUTER_MS, ROUTER_MS), BOT_DOT_GROUP_ROUTER_MS: String(ROUTER_MS) };
const VAULT_ON_SIGNAL = onSignal(45_000, 45_000);
const SILENCE_ON_SIGNAL = onSignal(20 * MINUTE, 15 * MINUTE);

// The signal is the same for each: what passes is what the server's `env` says.
const timePasses = (server) => process.kill(server.pid, 'SIGUSR2');
const fourHoursPass = timePasses;
const lookLimitPasses = timePasses;
const routerTimePasses = timePasses;
const vaultWaitPasses = timePasses;
async function fifteenMinutesPass(server) {
  const passed = () => server.log.join('').split('ms went by').length;
  const before = passed();
  process.kill(server.pid, 'SIGUSR2');
  await waitFor(() => passed() > before, { what: 'the 15 minutes to pass' });
}

module.exports = { LIMIT_ON_SIGNAL, LOOK_ON_SIGNAL, ROUTER_ON_SIGNAL, VAULT_ON_SIGNAL, SILENCE_ON_SIGNAL, fourHoursPass, lookLimitPasses, routerTimePasses, vaultWaitPasses, fifteenMinutesPass };
