#!/usr/bin/env node
// npm test: the tests, then a check that they left no stand-in Claude (fixtures/fake-claude.js) of this
// checkout running. One that outlives its test server goes on for hours, and they add up run after run.
// Those already there before the tests began (an earlier run's) are not counted. Arguments go to node --test: options before the files, files after them.
// The installer's test files (test/installer*.test.js, two thirds of the time of all the tests) are left out unless
// BOT_DOT_INSTALLER_TESTS asks for them: =1 adds them to the rest, =only runs just them (`make installer-test`).
// tests.yml sets =1 on a pull request that changes what the installer reads and on every run that is not a pull request
// (docs/decisions/2026-12-12-installer-tests-have-their-own-target.md).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FAKE_CLAUDE = path.join(__dirname, 'fixtures', 'fake-claude.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The stand-in Claudes of this checkout that are running now: [{ pid, command }].
function fakes() {
  const out = execFileSync('ps', ['-A', '-ww', '-o', 'pid=', '-o', 'command='], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return out.split('\n').map((line) => line.match(/^\s*(\d+)\s+(.*)$/)).filter((m) => m && m[2].includes(FAKE_CLAUDE))
    .map((m) => ({ pid: Number(m[1]), command: m[2] }));
}

// Test servers' scratch folders (test/helpers.js) that a killed test process left: those older than STALE_MS, so a
// run of another checkout at the same time keeps its own. A folder's age is its own mtime, set when its server first
// starts: no test file runs for hours (docs/decisions/2026-11-15-stale-test-scratch.md). → how many were removed.
const SCRATCH_PREFIX = 'botdot-test-';
const STALE_MS = 6 * 60 * 60 * 1000;
function sweepScratch(root = os.tmpdir(), now = Date.now()) {
  let removed = 0;
  let names = [];
  try { names = fs.readdirSync(root); } catch { return 0; }
  for (const name of names) {
    if (!name.startsWith(SCRATCH_PREFIX)) continue;
    const dir = path.join(root, name);
    try {
      const st = fs.lstatSync(dir);
      if (!st.isDirectory() || now - st.mtimeMs < STALE_MS) continue;
      fs.rmSync(dir, { recursive: true, force: true });
      removed++;
    } catch { /* gone already, or not ours to remove */ }
  }
  return removed;
}

// The installer's test files (install.sh on a stand-in machine): what is left out unless BOT_DOT_INSTALLER_TESTS asks.
const INSTALLER_TEST = /^installer[^/]*\.test\.js$/;
// What BOT_DOT_INSTALLER_TESTS asks for: 'left' (unset, empty or 0: the default), 'all' (1: with the rest) or 'only'.
function installerMode(env = process.env) {
  const v = String(env.BOT_DOT_INSTALLER_TESTS || '').trim().toLowerCase();
  if (v === 'only') return 'only';
  return v && v !== '0' ? 'all' : 'left';
}

// The files node --test is given for the two folders of tests: by default the files of both folders without the
// installer's; with BOT_DOT_INSTALLER_TESTS=1 the globs themselves; with =only the installer's alone.
// → { files, left, only } (left: how many installer files are left out; only: true when they alone run).
function testFiles(env = process.env, root = ROOT) {
  const mode = installerMode(env);
  if (mode === 'all') return { files: ['test/*.test.js', 'tests/*.test.js'], left: 0, only: false };
  const files = [];
  let left = 0;
  for (const dir of ['test', 'tests']) {
    for (const name of fs.readdirSync(path.join(root, dir)).sort()) {
      if (!name.endsWith('.test.js')) continue;
      const installer = dir === 'test' && INSTALLER_TEST.test(name);
      if (mode === 'only' ? installer : !installer) files.push(`${dir}/${name}`);
      else if (installer) left++;
    }
  }
  return { files, left, only: mode === 'only' };
}

async function main() {
  sweepScratch();
  let before;
  try { before = new Set(fakes().map((f) => f.pid)); } catch (e) { console.error(`No check for leftover stand-in Claudes: ps did not run (${e.message})`); }
  // Two test files per core: most of a test's time is spent waiting on its server, not computing.
  const concurrency = Math.max(4, os.availableParallelism() * 2);
  // Options go before the files: node --test reads one after them (--test-shard=1/2) as a file.
  const args = process.argv.slice(2);
  const options = args.filter((a) => a.startsWith('-'));
  const files = args.filter((a) => !a.startsWith('-'));
  const own = testFiles();
  if (own.left) console.log(`The installer tests (${own.left} files, test/installer*.test.js) are left out: run them with \`make installer-test\`, or with the rest as BOT_DOT_INSTALLER_TESTS=1 npm test.`);
  const tests = spawn(process.execPath, ['--test', `--test-concurrency=${concurrency}`, ...options, ...own.files, ...files], { cwd: ROOT, stdio: 'inherit' });
  const code = await new Promise((resolve) => { tests.on('error', () => resolve(1)); tests.on('exit', (c) => resolve(c ?? 1)); });
  if (!before) process.exit(code);
  // One whose server has just gone ends within a moment by itself; what is still there after that was left.
  let left = [];
  for (const end = Date.now() + 5000; ;) {
    left = fakes().filter((f) => !before.has(f.pid));
    if (!left.length || Date.now() > end) break;
    await sleep(200);
  }
  if (left.length) {
    console.error(`\nThe tests left ${left.length} stand-in Claude${left.length === 1 ? '' : 's'} running (test/fixtures/fake-claude.js):`);
    for (const f of left) console.error(`  ${f.pid}  ${f.command.slice(0, 200)}`);
    console.error(`A test ended, or lost its server, with a run still going. Stop them with: kill ${left.map((f) => f.pid).join(' ')}`);
    process.exit(code || 1);
  }
  process.exit(code);
}

module.exports = { fakes, sweepScratch, testFiles, installerMode, STALE_MS, SCRATCH_PREFIX };
if (require.main === module) main();
