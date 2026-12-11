// A stand-in for `agy acp --login`, which needs a real Google account to finish: it prints what the real 1.5.29 prints (the link, then
// the request for the code, as `agy` does when `SSH_CONNECTION` is set), reads one line, and writes the credential files only for the
// code "GOOD-CODE-1234" (alone or as the page's address). Anything else is the real binary's answer to a code Google refuses.
// Everything else `agy` does in the tests is the real binary, against the fake Gemini server (test/fixtures/agy-binary.js).
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const dir = process.argv.find((arg) => arg.startsWith('--gemini-dir='))?.slice('--gemini-dir='.length);
if (!dir) { console.error('no --gemini-dir'); process.exit(2); }
if (!process.env.SSH_CONNECTION) { console.log('Opening a browser...'); setInterval(() => {}, 1000); return; }
const state = Math.random().toString(36).slice(2);
process.stdout.write(`Open this link in a browser to log in with Google:\n\n  https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=fixture&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=${state}\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:\n`);
readline.createInterface({ input: process.stdin }).once('line', (line) => {
  const code = /^https?:/.test(line) ? new URL(line).searchParams.get('code') : line;
  if (code !== 'GOOD-CODE-1234') { process.stdout.write('\ncouldn\'t log in: token exchange failed: oauth2: "invalid_grant" "Bad Request"\n'); process.exit(1); }
  const app = path.join(dir, 'antigravity-cli');
  fs.mkdirSync(path.join(app, 'cache'), { recursive: true });
  fs.writeFileSync(path.join(app, 'antigravity-oauth-token'), JSON.stringify({ refresh_token: 'FIXTURE_REFRESH_TOKEN', access_token: `FIXTURE_ACCESS_${state}` }));
  fs.writeFileSync(path.join(app, 'installation_id'), 'fixture-installation');
  fs.writeFileSync(path.join(app, 'cache', 'acp-auth-state.json'), '{"method":"oauth-personal"}');
  process.stdout.write('\nLogged in.\n');
  process.exit(0);
});
