#!/usr/bin/env node
// The local review gate (docs/decisions/2026-12-11-claude-reviews-locally-before-every-commit.md): a commit made by a
// Claude Code agent waits until the staged change has been reviewed with /code-review and its valid findings fixed.
//
//   node scripts/review-gate.js             a Claude Code PreToolUse hook (.claude/settings.json): reads the hook's JSON from
//                                           stdin and exits 2, with the reason on stderr, for a `git commit` whose staged change
//                                           was not approved; every other command passes with exit 0
//   node scripts/review-gate.js --approve   approves the staged change of the current directory: run it when /code-review
//                                           has no valid finding left
//
// An approval is the SHA-256 of the staged diff (`git diff --cached --binary`) in the file `claude-review-ok` of the
// repository's own git directory (`git rev-parse --git-path`: one per worktree, never tracked). Any edit of the staged
// change changes the hash and closes the gate again.
//
// A commit that takes its content from anywhere but the index is blocked, because what was reviewed would not be what is
// committed: `-a`/`--all`, `-i`/`--include`, `-o`/`--only`, `-p`/`--patch`, `--interactive` and paths after the message.
// Stage with `git add`, then run a plain `git commit`. A commit whose staged diff is empty (a changed message with
// `--amend`, `--allow-empty`) passes.
//
// This is a guard for an agent that forgets, not a lock: whoever runs `--approve` says the review was done. It looks at
// the command's `git commit` words (`-C <dir>` and a `cd` before it, `&&`, `;`, `|`, `bash -c '…'`), not at what a shell
// would expand (not `$VARIABLE`s, not what `timeout`, `nice`, `xargs` or `env -C` run or enter, not a `cd` that a `( … )`
// ends), and it lets a command pass whose git call fails (not a repository, an input it can't read) instead of
// blocking work for a fault of its own.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const MARKER = 'claude-review-ok';

// The words of a shell command as [segment, ...] of [word, ...]: split at ; & | and newlines outside quotes, quotes and
// backslashes removed, the bodies of here-documents left out. Not a shell (no expansion), enough to see which program a
// segment runs and with what words.
function segments(command) {
  const out = [];
  let words = [];
  let word = null;
  let quote = null;
  const endWord = () => { if (word !== null) words.push(word); word = null; };
  const endSegment = () => { endWord(); if (words.length) out.push(words); words = []; };
  const heredocs = []; // the delimiters whose bodies start after the line's end
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (!quote && c === '\n' && heredocs.length) {
      endSegment();
      for (const delimiter of heredocs.splice(0)) {
        for (i++; i < command.length; i++) {
          const end = command.indexOf('\n', i);
          const line = command.slice(i, end === -1 ? command.length : end);
          i = end === -1 ? command.length : end;
          if (line.trim() === delimiter) break;
        }
      }
    } else if (!quote && c === '<' && command[i + 1] === '<' && command[i + 2] !== '<' && command[i - 1] !== '<') {
      const m = /^<<-?[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([^\s;&|<>()]+))/.exec(command.slice(i));
      if (m) { heredocs.push(m[1] ?? m[2] ?? m[3]); i += m[0].length - 1; endWord(); } else word = (word ?? '') + c;
    } else if (!quote && c === '#' && word === null) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++; // a comment
    } else if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < command.length) word += command[++i];
      else word += c;
    } else if (c === '"' || c === "'") { quote = c; word ??= ''; }
    else if (c === '\\' && command[i + 1] === '\n') i++; // a line continued
    else if (c === '\\' && i + 1 < command.length) { word = (word ?? '') + command[++i]; }
    else if (/\s/.test(c) && c !== '\n') endWord();
    else if (';&|\n()`'.includes(c)) endSegment();
    else word = (word ?? '') + c;
  }
  endSegment();
  return out;
}

const WRAPPERS = new Set(['command', 'exec', 'time', 'nohup', 'builtin']);
// programs that run the words after their own options and assignments, and the options of theirs that take a value
const RUNNERS = new Set(['env', 'sudo', 'doas']);
const RUNNER_WITH_VALUE = new Set(['-u', '-g', '-C', '-h', '-p', '-U', '-D', '-R', '-T', '-r', '-t']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// git's global options that take their value as the next word
const GLOBAL_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env']);
// `git commit`'s options that take their value as the next word (the short ones also as the rest of their own word)
const COMMIT_SHORT_VALUE = 'mFCctuS'; // -u and -S take their value only attached
const COMMIT_SHORT_VALUE_NEXT = 'mFCct';
// the short options after which the commit is not what the index holds: -a, -i, -o, -p
const FROM_WORKTREE_SHORT = 'aiop';
const COMMIT_LONG_VALUE = new Set(['--message', '--file', '--author', '--date', '--reuse-message', '--reedit-message', '--fixup',
  '--squash', '--template', '--cleanup', '--trailer']);
// the options after which the commit is not what the index holds
const FROM_WORKTREE = new Set(['--all', '--include', '--only', '--patch', '--interactive', '--pathspec-from-file']);
// git takes any unique start of a long option (`--al`, `--mess`), so a start of one of these is read as that option
const abbreviates = (name, options) => name.length >= 3 && [...options].some((o) => o.startsWith(name));

// Why the commit is not what the index holds ('' when it is), from the words after `commit`.
function commitWords(words) {
  let fromWorktree = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === '--') { if (i + 1 < words.length) fromWorktree = 'paths after `--`'; break; }
    if (/^\d*[<>]/.test(w)) { if (/^\d*[<>]+$/.test(w)) i++; continue; } // a redirection or a here-document: not a path
    if (w.startsWith('--')) {
      const name = w.split('=')[0];
      if (abbreviates(name, FROM_WORKTREE)) fromWorktree = name;
      else if (abbreviates(name, COMMIT_LONG_VALUE) && !w.includes('=')) i++;
    } else if (/^-[A-Za-z]/.test(w)) {
      for (let k = 1; k < w.length; k++) {
        const flag = w[k];
        if (FROM_WORKTREE_SHORT.includes(flag)) fromWorktree = `-${flag}`;
        if (COMMIT_SHORT_VALUE.includes(flag)) { if (k === w.length - 1 && COMMIT_SHORT_VALUE_NEXT.includes(flag)) i++; break; }
      }
    } else fromWorktree ||= `a path (${w})`;
  }
  return fromWorktree;
}

const resolve = (from, to) => path.resolve(from, to.replace(/^~(?=\/|$)/, os.homedir()));

// Every `git commit` a command runs: [{ dir, fromWorktree }], dir being where git runs it (the hook's directory, moved by
// `cd` and by git's `-C`; `~` is the home directory, a `$VARIABLE` is not looked up). `bash -c '…'` and `sh -c '…'` are read inside.
function commits(command, cwd) {
  const found = [];
  let here = cwd;
  for (let words of segments(command)) {
    for (;;) {
      if (WRAPPERS.has(words[0]) || ASSIGNMENT.test(words[0] ?? '')) words = words.slice(1);
      else if (RUNNERS.has(words[0])) {
        words = words.slice(1);
        while (words.length && (words[0].startsWith('-') || ASSIGNMENT.test(words[0]))) words = words.slice(RUNNER_WITH_VALUE.has(words[0]) ? 2 : 1);
      } else break;
    }
    const [program, ...rest] = words;
    if (!program) continue;
    if ((program === 'cd' || program === 'pushd') && rest[0]) { here = resolve(here, rest[rest.length - 1]); continue; }
    const base = path.basename(program);
    if (/^(ba|z|da)?sh$/.test(base)) {
      const c = rest.findIndex((w) => /^-[A-Za-z]*c$/.test(w));
      if (c !== -1 && rest[c + 1] !== undefined) found.push(...commits(rest[c + 1], here));
      continue;
    }
    if (base !== 'git') continue;
    let dir = here;
    let i = 0;
    for (; i < rest.length && rest[i].startsWith('-'); i++) {
      if (rest[i] === '-C' && rest[i + 1] !== undefined) dir = resolve(dir, rest[++i]);
      else if (GLOBAL_WITH_VALUE.has(rest[i])) i++;
    }
    if (rest[i] === 'commit') found.push({ dir, fromWorktree: commitWords(rest.slice(i + 1)) });
  }
  return found;
}

const git = (dir, args) => spawnSync('git', args, { cwd: dir, maxBuffer: 1 << 30 });

// The staged change in dir: { hash, markerPath } (hash '' when nothing is staged), or null when git can't say.
function staged(dir) {
  const diff = git(dir, ['diff', '--cached', '--binary', '--no-ext-diff', '--no-textconv', '--no-color']);
  const marker = git(dir, ['rev-parse', '--git-path', MARKER]);
  if (diff.status !== 0 || marker.status !== 0) return null;
  return {
    hash: diff.stdout.length ? crypto.createHash('sha256').update(diff.stdout).digest('hex') : '',
    markerPath: path.resolve(dir, marker.stdout.toString().trim()),
  };
}

const approved = (markerPath) => { try { return fs.readFileSync(markerPath, 'utf8').trim(); } catch { return ''; } };

const BLOCKED = (hash) => `The commit is blocked: its staged change (${hash.slice(0, 12)}) was not reviewed locally.
Review it with /code-review (the staged change against HEAD), fix every valid finding, then run
  node scripts/review-gate.js --approve
on the same staged change and commit again. An edit after the approval needs a new review.`;
const FROM_INDEX = (why) => `The commit is blocked: it takes its content from more than the index (${why}), so the reviewed change would not be the committed one.
Stage what the commit holds with \`git add\`, then run a plain \`git commit -m "…"\`.`;

// The hook: the exit code and what to say on stderr for the hook input on stdin.
function hook(input) {
  let event;
  try { event = JSON.parse(input); } catch { return { code: 0 }; }
  const command = event?.tool_input?.command;
  if (typeof command !== 'string') return { code: 0 };
  const cwd = event.cwd || process.cwd();
  for (const { dir, fromWorktree } of commits(command, cwd)) {
    // A directory that isn't there (a `cd $VARIABLE` the gate can't expand) is read as the hook's own.
    const change = staged(fs.existsSync(dir) ? dir : cwd);
    if (!change) continue;
    if (fromWorktree) return { code: 2, message: FROM_INDEX(fromWorktree) };
    if (!change.hash) continue;
    if (approved(change.markerPath) !== change.hash) return { code: 2, message: BLOCKED(change.hash) };
  }
  return { code: 0 };
}

// --approve: writes the hash of the staged change of dir; { code, message }.
function approve(dir) {
  const change = staged(dir);
  if (!change) return { code: 1, message: 'review-gate: not in a git repository' };
  if (!change.hash) return { code: 1, message: 'review-gate: nothing is staged, so there is nothing to approve' };
  fs.writeFileSync(change.markerPath, `${change.hash}\n`);
  const stat = git(dir, ['diff', '--cached', '--stat', '--no-color']).stdout.toString().trimEnd();
  return { code: 0, message: `review-gate: approved the staged change ${change.hash.slice(0, 12)}\n${stat}` };
}

function main() {
  if (process.argv.includes('--approve')) {
    const { code, message } = approve(process.cwd());
    (code ? console.error : console.log)(message);
    process.exit(code);
  }
  const { code, message } = hook(fs.readFileSync(0, 'utf8'));
  if (message) console.error(message);
  process.exit(code);
}

if (require.main === module) main();
module.exports = { commits, hook, approve };
