// The local review gate (scripts/review-gate.js): a `git commit` by a Claude Code agent is blocked until the staged change
// was approved, and an edit after the approval blocks it again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { commits } = require('../scripts/review-gate');

const GATE = path.join(__dirname, '..', 'scripts', 'review-gate.js');
// A hook, "git rebase --exec" and the like export these, and every git below would then write into the caller's repository.
const CLEAN = { ...process.env };
for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES']) delete CLEAN[name];

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, env: CLEAN, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};

// A repository with one commit, removed when the test ends.
function repo(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'review-gate-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  git(dir, 'add', 'a.txt');
  git(dir, 'commit', '-q', '-m', 'first');
  return dir;
}
const stage = (dir, text, file = 'a.txt') => { fs.writeFileSync(path.join(dir, file), text); git(dir, 'add', file); };
// What Claude Code sends the hook for a Bash command run in cwd.
const hook = (cwd, command) => spawnSync(process.execPath, [GATE], {
  cwd: os.tmpdir(), env: CLEAN, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd }),
});
const approve = (cwd) => spawnSync(process.execPath, [GATE, '--approve'], { cwd, env: CLEAN, encoding: 'utf8' });

test('a command that is no commit passes, in a repository with an unreviewed staged change', (t) => {
  const dir = repo(t);
  stage(dir, 'two\n');
  for (const command of ['git status', 'git add -A && git diff --cached', 'git commit-tree HEAD^{tree} -m x', 'echo commit', 'git log --grep "git commit"', 'npm test']) {
    const r = hook(dir, command);
    assert.equal(r.status, 0, `${command}: ${r.stderr}`);
  }
});

test('an unreviewed commit is blocked with exit 2 and says how to get it through', (t) => {
  const dir = repo(t);
  stage(dir, 'two\n');
  const r = hook(dir, 'git commit -m "two"');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /\/code-review/);
  assert.match(r.stderr, /node scripts\/review-gate\.js --approve/);
});

test('an approved commit passes; an edit after the approval blocks it again', (t) => {
  const dir = repo(t);
  stage(dir, 'two\n');
  const a = approve(dir);
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stdout, /approved the staged change/);
  assert.match(a.stdout, /a\.txt/);
  assert.equal(hook(dir, 'git commit -m "two"').status, 0);
  // Edited in the working tree and staged again: another change, another hash.
  stage(dir, 'three\n');
  assert.equal(hook(dir, 'git commit -m "three"').status, 2);
  // Only the working tree edited, not staged: the staged change is the approved one still.
  assert.equal(approve(dir).status, 0);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'four\n');
  assert.equal(hook(dir, 'git commit -m "three"').status, 0);
  // The approval belongs to the change: after the commit nothing is left to ride on it.
  git(dir, 'commit', '-q', '-m', 'three');
  stage(dir, 'five\n');
  assert.equal(hook(dir, 'git commit -m "five"').status, 2);
});

test('a commit with nothing staged passes: a message changed with --amend', (t) => {
  const dir = repo(t);
  assert.equal(hook(dir, 'git commit --amend -m "better"').status, 0);
  assert.equal(hook(dir, 'git commit --allow-empty -m "empty"').status, 0);
  assert.equal(approve(dir).status, 1, 'nothing staged, nothing to approve');
});

test('the commit is found in a compound command, behind -C, cd, env, bash -c and a here-document', (t) => {
  const dir = repo(t);
  const other = repo(t);
  stage(dir, 'two\n');
  assert.equal(approve(dir).status, 0);
  stage(other, 'unreviewed\n');
  for (const command of [
    `git add a.txt && git -C ${other} commit -m x`,
    `git -C ${other} commit -m x`,
    `git -c core.editor=true -C ${other} commit -m x`,
    `cd ${other} && git commit -m x`,
    `FOO=1 git -C ${other} commit -m x`,
    `bash -c 'git -C ${other} commit -m x'`,
    `git -C ${other} commit -F - <<'EOF'\nmessage\nEOF`,
    `git -C ${other} commit -q -S -m "a; b"`,
  ]) {
    // The hook's own directory is the reviewed repository: the other one is only found by following the command.
    const r = hook(dir, command);
    assert.equal(r.status, 2, command);
  }
  assert.equal(hook(dir, 'git add a.txt && git commit -m "x; y" -q').status, 0, 'a `;` inside quotes splits nothing');
  assert.equal(hook(other, `cd ${dir} && git commit -m x`).status, 0, 'cd moves to the reviewed repository');
  assert.equal(hook(other, 'cd $SOMEWHERE_ELSE && git commit -m x').status, 2, 'a directory the gate cannot follow is the hook\'s own');
});

test('a commit that does not take its content from the index is blocked, even with nothing staged', (t) => {
  const dir = repo(t);
  stage(dir, 'two\n');
  assert.equal(approve(dir).status, 0);
  for (const command of ['git commit -a -m x', 'git commit -am x', 'git commit --all -m x', 'git commit -i a.txt -m x', 'git commit -m x a.txt', 'git commit -m x -- a.txt', 'git commit --only a.txt -m x', 'git commit -p']) {
    const r = hook(dir, command);
    assert.equal(r.status, 2, command);
    assert.match(r.stderr, /git add/, command);
  }
  // `-m`'s own text is no option: "a" and "-a" there are a message.
  assert.equal(hook(dir, 'git commit -m a').status, 0);
  assert.equal(hook(dir, 'git commit -m "-a"').status, 0);
  assert.equal(hook(dir, 'git commit -ma').status, 0);
  git(dir, 'commit', '-q', '-m', 'two');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'dirty\n');
  assert.equal(hook(dir, 'git commit -a -m x').status, 2, 'nothing staged, but -a would commit the working tree');
});

test('a worktree has an approval of its own', (t) => {
  const dir = repo(t);
  const tree = path.join(path.dirname(dir), `${path.basename(dir)}-tree`);
  t.after(() => fs.rmSync(tree, { recursive: true, force: true }));
  git(dir, 'worktree', 'add', '-q', '-b', 'side', tree);
  stage(dir, 'same\n');
  stage(tree, 'same\n');
  assert.equal(approve(dir).status, 0);
  assert.equal(hook(dir, 'git commit -m x').status, 0);
  assert.equal(hook(tree, 'git commit -m x').status, 2, 'the other worktree has its own marker');
  assert.equal(fs.existsSync(path.join(dir, '.git', 'claude-review-ok')), true, 'the marker is inside the git directory, never tracked');
});

test('what the gate cannot read passes: not a repository, a hook input that is no JSON, no command', (t) => {
  const plain = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'review-gate-plain-')));
  t.after(() => fs.rmSync(plain, { recursive: true, force: true }));
  assert.equal(hook(plain, 'git commit -m x').status, 0);
  assert.equal(spawnSync(process.execPath, [GATE], { input: 'not json', encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync(process.execPath, [GATE], { input: '{"tool_input":{"file_path":"x"}}', encoding: 'utf8' }).status, 0);
  assert.equal(approve(plain).status, 1);
});

test('commits() reads git commit out of the words of a command', () => {
  const cwd = '/work';
  assert.deepEqual(commits('git commit -m x', cwd), [{ dir: cwd, fromWorktree: '' }]);
  // A here-string is no here-document: the line after it is read.
  assert.equal(commits('git commit -F - <<< "x"\ngit commit -a -m y', cwd).length, 2);
  assert.deepEqual(commits('git commit \\\n  -m msg \\\n  --no-verify', cwd), [{ dir: cwd, fromWorktree: '' }], 'a continued line is one line');
  assert.equal(commits('pushd sub && git commit', cwd)[0].dir, '/work/sub');
  // Wrappers, abbreviated options, comments, `~`.
  assert.equal(commits('env -i FOO=1 git commit -a', cwd)[0].fromWorktree, '-a');
  assert.equal(commits('sudo -u me git commit -a', cwd)[0].fromWorktree, '-a');
  assert.equal(commits('git commit --al', cwd)[0].fromWorktree, '--al');
  assert.equal(commits('git commit --pathspec-from-file=f', cwd)[0].fromWorktree, '--pathspec-from-file');
  assert.equal(commits('git commit --mess hi', cwd)[0].fromWorktree, '', 'an abbreviated --message takes its value');
  assert.deepEqual(commits('echo hi # ; git commit -a', cwd), []);
  assert.equal(commits('cd ~/repo && git commit', cwd)[0].dir, path.join(os.homedir(), 'repo'));
  assert.deepEqual(commits('git -C /elsewhere commit', cwd), [{ dir: '/elsewhere', fromWorktree: '' }]);
  assert.deepEqual(commits('cd sub && git commit -a', cwd), [{ dir: '/work/sub', fromWorktree: '-a' }]);
  assert.deepEqual(commits('git commit -m x; git commit --amend', cwd).length, 2);
  // The body of a here-document is text, not a command; what follows its end is read again.
  assert.deepEqual(commits("cat > f <<'EOF'\ngit commit -a\nEOF\nls", cwd), []);
  assert.deepEqual(commits("cat <<A <<-B\ngit commit\nA\n\tgit commit\n\tB\ngit commit -m x", cwd), [{ dir: cwd, fromWorktree: '' }]);
  assert.deepEqual(commits('git commit -F - <<EOF\nmessage\nEOF', cwd), [{ dir: cwd, fromWorktree: '' }]);
  for (const none of ['git commit-tree x', 'git log', 'echo git commit', 'gitk commit', 'git commit-graph write', 'ls | grep commit']) assert.deepEqual(commits(none, cwd), [], none);
});

test('.claude/settings.json registers the gate as a Bash PreToolUse hook', () => {
  const settings = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.claude', 'settings.json'), 'utf8'));
  assert.deepEqual(settings.hooks.PreToolUse, [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR"/scripts/review-gate.js' }] }]);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'scripts', 'review-gate.js')));
});
