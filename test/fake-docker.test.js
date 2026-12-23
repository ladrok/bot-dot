// The stand-in docker has two halves: fixtures/fake-docker.js knows every answer, and fixtures/fake-docker.sh writes
// down the calls that have none without starting Node (#1728). Here each call goes to the shell half: one it ends must
// say, end and leave exactly what fake-docker.js does from the same files, and one it passes on must be left untouched.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { fakeDocker } = require('./helpers');

const NODE_HALF = path.join(__dirname, 'fixtures', 'fake-docker.js');
const source = fs.readFileSync(NODE_HALF, 'utf8');

const ID = `sha256:${'1'.repeat(64)}`;
const HOST = { images: [{ Id: ID, RepoTags: ['a:1'], RepoDigests: [`a@${ID}`], Labels: {}, Size: 5 }], containers: [{ Id: 'c1', Image: ID }], late: [{ Id: 'c2', Image: ID }] };
// Every file that steers the stand-in, with something in it that changes an answer.
const STEER = {
  down: '', private: '', 'good-token': 'good', 'logged-in': '', missing: 'a:1', 'labels.txt': '2|2\n',
  'host.json': JSON.stringify(HOST), 'signed.json': JSON.stringify({ 'a:1': 'it has no signature' }), release: '3', revision: 'e'.repeat(40),
  'exec-when.json': JSON.stringify([{ has: 'ls', text: 'listed\n' }]), 'exec.txt': 'ran\n', 'inspect.json': '[{"a":1}]\n', 'image.json': '[{"b":2}]\n',
};
// Calls of every verb either half names, and of one neither does.
const CALLS = [
  [], ['--version'], ['version', '--format', '{{.Server.Version}}'], ['info'], ['info', '--format', '{{.Driver}}'],
  ['compose', 'version'], ['compose', '--project-directory', '/a b', 'up', '-d'], ['pull', 'a:1'], ['pull', '-q', 'a:1'],
  ['login', 'ghcr.io', '--password-stdin'], ['tag', 'a:1', 'b:1'], ['load'], ['save', 'a:1'], ['volume', 'inspect', 'v'], ['network', 'ls'],
  ['create', 'a:1'], ['start', 'c1'], ['stop', 'c1'], ['restart', 'c1'], ['rm', '-f', 'c1'], ['cp', 'c1:/a', '/b'], ['logs', 'c1'], ['system', 'df'],
  ['ps', '-aq'], ['image', 'ls', '-q'], ['image', 'inspect', 'a:1'], ['image', 'inspect', '--format', '{{.Id}}', 'a:1'], ['image', 'rm', 'a:1'], ['image', 'prune'],
  ['inspect', 'c1'], ['inspect', '--type', 'container', 'c1'], ['inspect', '--format', '{{index .Config.Labels "botdot.network-version"}}', 'c1'],
  ['exec', 'c1', 'ls'], ['run', '--rm', 'a:1', 'true'], ['run', '--rm', '-i', 'a:1', 'node', '/check/lib/signed-image.js', 'a:1', 'server', '--release'],
  ['run', '--rm', '-i', 'a:1', 'node', '/check/lib/signed-image.js', 'a:1', 'server', '--revision'], ['image', 'ls', '--digests'], ['image', 'ls', '-a'],
  ['a-new-verb'],
];
// Arguments JSON writes in more than one way, and ones a shell could change.
const TEXTS = ['', ' ', 'say "hi"', 'back\\slash', '\\n', 'two\nlines', 'a\ttab', '\u0001', '\u007f', 'zażółć 🎩', '%s %d', '$HOME `id` $(id)', "it's", '*', '-n', 'x'.repeat(990), 'x'.repeat(5000)];

const INPUT = 'good\n';
const run = (command, args) => {
  const done = spawnSync(command, args, { input: INPUT, encoding: 'utf8' });
  return { status: done.status, stdout: done.stdout, stderr: done.stderr };
};
const contents = (dir) => Object.fromEntries(fs.readdirSync(dir).sort().map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));

// fake-docker.js run here, in this process: a Node for each of these hundreds of calls would cost what #1728 saves.
const body = new Function('require', 'process', source.replace(/^#!.*/, ''));
function nodeHalf(dir, args) {
  const said = { status: 0, stdout: '', stderr: '' };
  const ended = new Error('process.exit');
  const itsProcess = {
    argv: ['node', NODE_HALF, ...args], env: { FAKE_DOCKER_OUT: dir }, exit: (status) => { said.status = status; throw ended; },
    stdout: { write: (text) => { said.stdout += text; } }, stderr: { write: (text) => { said.stderr += text; } },
  };
  const fsWithInput = { ...fs, readFileSync: (f, ...rest) => (f === 0 ? INPUT : fs.readFileSync(f, ...rest)) };
  try { body((name) => (name === 'fs' ? fsWithInput : require(name)), itsProcess); } catch (e) { if (e !== ended) throw e; }
  return { ...said, status: said.status || itsProcess.exitCode || 0 };
}

// The stand-in with this in place of Node: a call that is passed on ends with PASSED_ON.
const PASSED_ON = 97;
function shellHalf(t) {
  const docker = fakeDocker();
  t.after(() => docker.remove());
  const wrapper = path.join(docker.bin, 'docker');
  const text = fs.readFileSync(wrapper, 'utf8');
  assert.ok(text.includes(`exec "${process.execPath}"`), text);
  fs.writeFileSync(wrapper, text.replace(/^exec .*$/m, `exit ${PASSED_ON}`));
  return { docker, wrapper, out: path.join(docker.dir, 'out') };
}

// Every call in turn, each from the same start, to both halves. → the calls the shell ended by itself.
function compare(t, files, calls) {
  const { docker, wrapper, out } = shellHalf(t);
  const alone = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-docker-node-'));
  t.after(() => fs.rmSync(alone, { recursive: true, force: true }));
  const ended = [];
  for (const args of calls) {
    for (const dir of [out, alone]) {
      for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
      for (const f of files) fs.writeFileSync(path.join(dir, f), STEER[f]);
    }
    const what = `docker ${JSON.stringify(args).slice(0, 200)} with ${files.join(', ') || 'no files'}`;
    const before = contents(out);
    const shell = run(wrapper, args);
    if (shell.status === PASSED_ON) {
      assert.deepEqual(shell, { status: PASSED_ON, stdout: '', stderr: '' }, what);
      assert.deepEqual(contents(out), before, `${what}: passed on, and not written down twice`);
      continue;
    }
    ended.push(args);
    assert.deepEqual(shell, nodeHalf(alone, args), what);
    assert.deepEqual(contents(out), contents(alone), `${what}: what it leaves`);
    assert.deepEqual(docker.calls(), [{ args }], `${what}: the call is written down once`);
  }
  return ended;
}

test('a call without an answer ends in the shell, as fake-docker.js would end it', (t) => {
  const ended = compare(t, [], CALLS).map((args) => args[0]);
  for (const verb of ['--version', 'version', 'info', 'compose', 'pull', 'image', 'run', 'save', 'volume']) assert.ok(ended.includes(verb), `${verb} starts no Node`);
  for (const verb of ['login', 'a-new-verb']) assert.ok(!ended.includes(verb), `${verb} goes on to fake-docker.js`);
});
for (const f of Object.keys(STEER)) test(`the two halves of the stand-in docker agree with ${f} there`, (t) => { compare(t, [f], CALLS); });
test('the two halves of the stand-in docker write down any argument the same', (t) => {
  const ended = compare(t, [], TEXTS.flatMap((text) => [['save', text], ['run', text, 'after']])).map((args) => args[1]);
  assert.ok(ended.includes('zażółć 🎩') && ended.includes('$HOME `id` $(id)') && !ended.includes('two\nlines'));
});

test('a call passed on reaches fake-docker.js whole, and its answer comes back', (t) => {
  const docker = fakeDocker();
  t.after(() => docker.remove());
  const wrapper = path.join(docker.bin, 'docker');
  const asked = ['tag', ...TEXTS];
  assert.deepEqual(run(wrapper, asked), { status: 0, stdout: '', stderr: '' });
  docker.answer('good-token', 'good');
  assert.deepEqual(run(wrapper, ['login']), { status: 0, stdout: 'Login Succeeded\n', stderr: '' });
  docker.answer('down', '');
  assert.equal(run(wrapper, ['info']).status, 1);
  assert.deepEqual(docker.calls(), [{ args: asked }, { args: ['login'] }, { args: ['info'] }]);
});

// What fake-docker.js looks at, read from its code, so that an answer added there can't be hidden by the shell half.
test('every steering file, verb and argument fake-docker.js looks at is compared here, and none is of a verb the shell always ends', () => {
  const code = source.split('\n').map((line) => line.replace(/(^|\s)\/\/ .*$/, '')).join('\n');
  const quoted = (text) => [...text.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const files = new Set([...code.matchAll(/(?:has\(|path\.join\(OUT, )'([^']+)'/g), ...code.matchAll(/'([\w-]+\.(?:json|txt))'/g)].map((m) => m[1]));
  files.delete('calls.jsonl');
  assert.deepEqual([...files].sort(), Object.keys(STEER).sort());

  // args[n] === 'x' and ['x', 'y'].includes(args[n])
  const at = (n) => [...code.matchAll(new RegExp(`args\\[${n}\\] [!=]== ('[^']+')|(\\[[^\\]]*\\])\\.includes\\(args\\[${n}\\]\\)`, 'g'))].flatMap((m) => quoted(m[1] || m[2]));
  const verbs = new Set(at(0));
  assert.ok(['ps', 'info', 'run', 'login'].every((v) => verbs.has(v)), [...verbs].join(', '));
  for (const n of [0, 1]) for (const word of at(n)) assert.ok(CALLS.some((c) => c[n] === word), `no call compares args[${n}] ${word}`);
  for (const m of code.matchAll(/args\.includes\('([^']+)'\)/g)) assert.ok(CALLS.some((c) => c.includes(m[1])), `no call compares ${m[1]}`);

  const quick = fs.readFileSync(path.join(__dirname, 'fixtures', 'fake-docker.sh'), 'utf8');
  const lists = [...quick.matchAll(/^ {4}([a-z-]+(?:\|[a-z-]+)*)\)(.*)$/gm)].map((m) => ({ words: m[1].split('|'), always: m[2].trim() === ';;' }));
  const always = lists.filter((l) => l.always).flatMap((l) => l.words);
  assert.ok(always.includes('compose') && lists.some((l) => l.words.includes('run') && !l.always), JSON.stringify(lists));
  for (const v of lists.flatMap((l) => l.words)) assert.ok(CALLS.some((c) => c[0] === v), `no call compares ${v}, which fake-docker.sh lists`);
  for (const v of always) assert.ok(!verbs.has(v), `fake-docker.js answers ${v}, which fake-docker.sh always ends without an answer`);
});
