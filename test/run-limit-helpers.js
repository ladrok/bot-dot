// The 4 hours after which botdot ends a run, over when a test says so (fixtures/run-limit-on-signal.js): startServer's `env`
// with ON_SIGNAL, then fourHoursPass(srv), for every run and turn that goes on now on that server and for none that starts later.
const path = require('path');

const ON_SIGNAL = { NODE_OPTIONS: `--require=${JSON.stringify(path.join(__dirname, 'fixtures', 'run-limit-on-signal.js'))}` };
const fourHoursPass = (server) => process.kill(server.pid, 'SIGUSR2');

module.exports = { ON_SIGNAL, fourHoursPass };
