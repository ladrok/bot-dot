// What the tests of a rollback cut off share (#2629): a machine whose account bob goes back to its snapshot, and a stop
// of the installer at any step of it, as a restart or a power cut would.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SIGNED, installer, withBob, status } = require('./installer-helpers');

const NAMED = `sha256:${'e'.repeat(64)}`;
const FILES = ['note', 'chats/one', 'chats/two', 'backups/last'];

// The version a machine's bob runs before (test/installer-helpers.js), and one after it.
const OLD = SIGNED.slice(1), NEW = NAMED;

// What bob's Docker does: `up` starts a server that answers, unless `broken` lists its version (as its .env names it):
// that one writes in the data and never answers. `stop` ends its server.
const servers = (first, broken) => [
  `if [ "\${DOCKER_HOST:-}" = "unix://${first.run}/bob/docker.sock" ] && [ "$1" = compose ]; then
    sock="$(sed -n 's/^BOT_DOT_FRONT_DOOR_FOLDER=//p' "$3/.env")/botdot.sock"
    case "$4 $(sed -n 's/^BOT_DOT_IMAGE=.*@//p' "$3/.env")" in
      stop*) rm -f "$sock"; exit 0 ;;
      ${broken.map((v) => `'up ${v}'`).join(' | ') || 'none'}) rm -f "$sock"; mkdir -p "$3/data"; echo changed > "$3/data/changed-by-up"; exit 0 ;;
    esac
  fi`,
];

const write = (folder, said) => {
  for (const f of FILES) {
    fs.mkdirSync(path.dirname(path.join(folder, f)), { recursive: true });
    fs.writeFileSync(path.join(folder, f), `${said} ${f}`);
  }
};
// A data folder whose files `write` gave this text, every one, and that no broken server wrote in (unless `changed`).
const holds = (folder, said, { changed = false } = {}) => (changed || !fs.existsSync(path.join(folder, 'changed-by-up'))) && FILES.every((f) => { try { return fs.readFileSync(path.join(folder, f), 'utf8') === `${said} ${f}`; } catch { return false; } });

// A machine whose bob runs the version before, with data. keep(): the machine's folders kept as they are now, and back()
// puts them back. version(): the one bob's .env names. left(): what is there of a snapshot or of data set aside.
function machine(t) {
  const bob = withBob(t);
  const { first, home } = bob;
  fs.rmSync(path.join(home, 'data'), { recursive: true, force: true });
  write(path.join(home, 'data'), 'before');
  const kept = `${first.top}-kept`;
  t.after(() => fs.rmSync(kept, { recursive: true, force: true }));
  const cpA = (from, to) => { fs.rmSync(to, { recursive: true, force: true }); assert.equal(require('node:child_process').spawnSync('cp', ['-a', from, to]).status, 0); };
  const run = (args, options = {}) => installer(t, { again: first, dotenv: '', script: path.join(first.dir, 'bin', 'install.sh'), args, ...options });
  return {
    ...bob,
    keep: () => cpA(first.top, kept),
    back: () => cpA(kept, first.top),
    ask: (request, body = '') => fs.writeFileSync(path.join(first.dir, 'front-door', 'requests', request), body),
    run,
    requested: (broken, options = {}) => run(['--requested'], { dockerFirst: servers(first, broken), ...options }),
    log: () => fs.readFileSync(path.join(first.dir, 'update.log'), 'utf8'),
    at: (...p) => path.join(home, ...p),
    version: () => fs.readFileSync(path.join(home, '.env'), 'utf8').match(/^BOT_DOT_IMAGE=.*@(.*)$/m)?.[1],
    left: () => fs.readdirSync(home).filter((f) => /^(snapshot|data\.)/.test(f)),
    // bob's server answers. Its socket, to delete when it doesn't any more.
    listen: () => {
      const socket = path.join(fs.readFileSync(path.join(home, '.env'), 'utf8').match(/^BOT_DOT_FRONT_DOOR_FOLDER=(.*)$/m)[1], 'botdot.sock');
      require('node:child_process').spawnSync(process.execPath, ['-e', "require('net').createServer().listen(process.argv[1], () => process.exit(0))", socket]);
      assert.ok(fs.existsSync(socket));
      return socket;
    },
    status: () => status({ dir: first.dir }, 'account-bob.json'),
  };
}

// Stand-ins that end the installer, with everything it started, at the `n`th step it takes on bob's files once the
// rollback began: the count (`steps`) starts at the first call that `from` matches. A delete is
// ended halfway: one file of it is gone. `steps` is the count, to know when `n` was past the last one.
const TOOLS = ['mv', 'cp', 'rm', 'sync', 'rsync', 'mkdir'];
function cutAt(m, n, { from }) {
  const count = path.join(m.first.top, 'steps');
  fs.rmSync(count, { force: true });
  const real = (name) => ['/usr/bin', '/bin'].map((d) => path.join(d, name)).find((f) => fs.existsSync(f));
  const body = (name) => `#!/bin/sh
case "$*" in *"${m.home}"*)
  if [ -e "${count}" ] || { ${from}; }; then
    i=$(( $(cat "${count}" 2>/dev/null || echo 0) + 1 )); echo "$i" > "${count}"
    if [ "$i" = ${n} ]; then
      ${name === 'rm' ? `for a; do case "$a" in -*) ;; *) find "$a" -type f 2>/dev/null | head -n 1 | while IFS= read -r f; do ${real('rm')} -f "$f"; done ;; esac; done` : ':'}
      kill -9 0
    fi
  fi ;;
esac
exec ${real(name)} "$@"
`;
  // rsync only where the machine has it: the installer copies without it too.
  return { bins: Object.fromEntries(TOOLS.filter(real).map((name) => [name, body(name)])), steps: () => Number(fs.existsSync(count) ? fs.readFileSync(count, 'utf8') : 0) };
}
// The machine's own tools again, for the run after the stop.
const uncut = (m) => { for (const name of TOOLS) fs.rmSync(path.join(m.first.top, 'bin', name), { force: true }); };

// A server that doesn't answer is waited for once only.
const QUICK = { given: { BOT_DOT_ANSWER_TRIES: '1' } };

// A run stopped while a server is waited for, once `when` (a file) is there.
function stoppedWaiting(m, broken, when) {
  const sleep = path.join(m.first.top, 'bin', 'sleep');
  const done = m.requested(broken, { bins: { sleep: `#!/bin/sh\n[ -e "${when}" ] && kill -9 0\nexit 0\n` } });
  assert.notEqual(done.status, 0, 'the run is stopped');
  fs.writeFileSync(sleep, '#!/bin/sh\nexit 0\n');
}

// bob's server came up by itself, was used until its data is `said`, and the minute's load run saw it. It is down after.
function upFor(m, said) {
  fs.rmSync(m.at('data'), { recursive: true });
  write(m.at('data'), said);
  const socket = m.listen();
  assert.equal(m.run(['--load']).status, 0);
  fs.rmSync(socket);
}

// Runs `start`, cut at its step `first`, then `by` steps later, and so on until one isn't cut any more, each on the same
// machine; after each, `then(n)`. Fails when it took fewer than `least` steps.
function atEveryStep(m, { from, least, first = 1, by = 1 }, start, then) {
  m.keep();
  for (let n = first; ; n += by) {
    m.back();
    const cut = cutAt(m, n, { from });
    const done = start({ bins: cut.bins });
    uncut(m);
    if (cut.steps() < n) {
      assert.ok(done.status === 0, done.stderr);
      assert.ok(cut.steps() >= least, `it took only ${cut.steps()} steps`);
      return;
    }
    assert.notEqual(done.status, 0, `the run is ended at step ${n}`);
    then(n);
  }
}

// A switch whose new server doesn't answer, stopped at every second step from `first`, and then started again.
function failedSwitch(t, first) {
  const m = machine(t);
  m.ask('UPDATE', NAMED);
  atEveryStep(m, { from: 'case "$*" in *snapshot.new*) true ;; *) false ;; esac', least: 16, first, by: 2 },
    (options) => m.requested([NEW], options),
    (n) => {
      assert.ok(holds(m.at('data'), 'before') || holds(m.at('snapshot', 'data'), 'before'), `step ${n}: the whole data is on the disk`);
      m.ask('bob');
      const done = m.requested([NEW]);
      assert.equal(done.status, 0, done.stderr);
      const said = `step ${n}:\n${done.said}\n${done.stderr}`;
      assert.ok(holds(m.at('data'), 'before'), `every file is back, ${said}`);
      assert.equal(m.version(), OLD, `its version is back, ${said}`);
      assert.deepEqual(m.left(), [], `nothing of it is left, ${said}`);
    });
}

module.exports = { NAMED, OLD, NEW, QUICK, stoppedWaiting, upFor, write, holds, machine, atEveryStep, failedSwitch };
