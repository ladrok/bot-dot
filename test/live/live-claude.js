// What the live suites that start a botdot server on the real Claude CLI share (ui-eval.test.js and chief-bot-eval.test.js
// have their own copies of the same lines): which Claude to start, whether one is signed in, and what a scratch server
// is given so that it starts it. Nothing here runs a Claude except `claude auth status`.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

function realClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  for (const p of [path.join(os.homedir(), '.local', 'bin', 'claude'), path.join(os.homedir(), '.claude', 'local', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude']) if (fs.existsSync(p)) return p;
  return 'claude';
}

// Why a suite cannot run now, or null. flag: the suite's own switch (not the memory suite's BOT_DOT_TEST_LIVE_CLAUDE:
// `npm run test:live` with that one must not run every suite), command: how to run it.
function whyNot(flag, command) {
  if (process.env[flag] !== '1') return `it spends real model usage: run it with ${command}`;
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN || process.env.ANTHROPIC_API_KEY) return null;
  try {
    const out = execFileSync(realClaude(), ['auth', 'status'], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] });
    return JSON.parse(out).loggedIn === true ? null : 'no Claude login: `claude auth status` says it is not signed in (run `claude auth login`)';
  } catch (e) {
    return `no Claude login: could not read \`claude auth status\` (${String(e.message).split('\n')[0]})`;
  }
}

// The environment of a scratch server that runs the real Claude with your own sign-in. USER too: on a Mac Claude Code
// finds its sign-in in the Keychain by it, and a server's own environment has none.
const liveEnv = (extra = {}) => ({
  CLAUDE_BIN: realClaude(),
  HOME: os.homedir(),
  USER: process.env.USER || os.userInfo().username,
  ...Object.fromEntries(['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'].filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
  ...extra,
});

// Claude CLIs starting at once can trip over refreshing the same sign-in ("Not logged in"): that is not a bot's doing,
// so what ran into it is run again.
const signInRace = (text) => /not logged in|please run \/login/i.test(String(text || ''));

module.exports = { realClaude, whyNot, liveEnv, signInRace };
