// The Antigravity CLI as the tests of the account's Google connection run it (ADR 356, ADR 357): the real pinned binary, with `--login`
// answered by a stand-in (the real Google login needs a real account) and the tokens renewed while a `renew` file exists.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const BROKER = process.env.BOT_DOT_TEST_AGY_BROKER === '1';

// `agy` as the tests run it: the real binary, with `--login` answered by the stand-in, and the tokens renewed while a `renew` file exists.
function wrapper(t, real) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agy-wrap-'));
  if (BROKER) fs.chmodSync(dir, 0o755); // the server's user and the bots' users run it, not the test's
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'antigravity');
  fs.writeFileSync(bin, `#!/bin/sh
for a in "$@"; do
  [ "$a" = "--login" ] && exec "${process.execPath}" "${path.join(__dirname, 'fake-agy-login.js')}" "$@"
  case "$a" in --gemini-dir=*) gem="\${a#--gemini-dir=}";; esac
done
if [ -f "${dir}/renew" ] && [ -n "$gem" ] && [ -f "$gem/antigravity-cli/antigravity-oauth-token" ]; then
  printf '%s' "{\\"renewed\\":\\"$$\\"}" > "$gem/antigravity-cli/antigravity-oauth-token"
fi
exec "${real}" "$@"
`, { mode: 0o755 });
  return { bin, renew: () => fs.writeFileSync(path.join(dir, 'renew'), '') };
}


module.exports = { wrapper };
