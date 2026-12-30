// Starts an app's scripts as the test's own user, for the tests of what the check says of them (lib/app-builds.js check). botdot
// itself has the privilege broker start them (lib/privilege-broker.js tryApp); test/app-try.test.js tries that.
const { execFile } = require('node:child_process');
const path = require('node:path');

const SCRIPT = path.join(__dirname, '..', '..', 'lib', 'app-smoke.js');
const startApp = (scripts) => new Promise((resolve) => {
  const child = execFile(process.execPath, ['--permission', `--allow-fs-read=${SCRIPT}`, SCRIPT], { env: {}, cwd: '/', timeout: 3000, killSignal: 'SIGKILL' }, (err, stdout) => {
    resolve(err?.killed ? [{ where: 'when it started', message: 'it never settled: it ran for too long' }] : JSON.parse(stdout).problems);
  });
  child.stdin.end(JSON.stringify({ scripts }));
});
module.exports = { startApp };
