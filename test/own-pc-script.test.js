// The script of the line (deploy/own-pc/connect.sh, ADR 331), run by sh with stand-ins for the commands it asks of the
// system (uname, id, df, curl, systemctl) and a folder of its own for /etc and /opt: it refuses a system that isn't
// Ubuntu 24.04 on x86_64 or arm64 with systemd, root, 4 GB and 20 GB free, before it changes anything; installs the
// connector and its unit; trades the code once for the key and keeps it readable by root alone; starts the connector and
// waits until it says it is connected; names the step that failed; and run again on a linked PC keeps its key.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const ownPc = require('../lib/own-pc');

const KEY = 'K'.repeat(43);
const OS_RELEASE = (id = 'ubuntu', version = '24.04') => `NAME="Ubuntu"\nID=${id}\nVERSION_ID="${version}"\nPRETTY_NAME="${id === 'ubuntu' ? 'Ubuntu' : 'Debian GNU/Linux'} ${version} LTS"\n`;

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-script-'));
  const bin = path.join(dir, 'bin');
  const root = path.join(dir, 'root');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(root, 'run', 'systemd', 'system'), { recursive: true });
  const log = path.join(dir, 'log');
  const stand = (name, body) => { fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 }); };
  stand('uname', 'echo "${FAKE_ARCH:-x86_64}"');
  stand('id', 'echo "${FAKE_UID:-0}"');
  stand('df', 'echo "Filesystem 1024-blocks Used Available Capacity Mounted on"; echo "/dev/sda1 100000000 1 ${FAKE_FREE_KB:-50000000} 1% /"');
  stand('journalctl', 'echo "journal: the connector said nothing good"');
  stand('systemctl', `echo "systemctl $*" >> "${log}"
if [ "$1" = restart ] && [ -z "$FAKE_NO_CONNECT" ]; then echo "connected $(date +%s)" > "$BOTDOT_PREFIX/run/botdot-connector.state"; fi`);
  stand('curl', `echo "curl $*" >> "${log}"
out=''; url=''; hdr=''
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift;; -X) shift;; -H) hdr="$2"; shift;; --retry) shift;; -*) ;; *) url="$1";; esac; shift; done
case "$url" in
  */connector.py) [ -n "$FAKE_NO_CONNECTOR" ] && exit 22; cp "${path.join(__dirname, '..', 'deploy', 'own-pc', 'connector.py')}" "$out" ;;
  */trade) [ -n "$FAKE_TRADE_FAIL" ] && exit 22; echo "trade header: $hdr" >> "${log}"; if [ -n "$FAKE_KEPT" ]; then printf kept; else printf '%s' "${KEY}"; fi ;;
  *) exit 22 ;;
esac`);
  fs.writeFileSync(path.join(dir, 'os-release'), OS_RELEASE());
  fs.writeFileSync(path.join(dir, 'meminfo'), 'MemTotal:        8000000 kB\nMemFree: 1 kB\n');
  return { dir, bin, root, log, file: path.join(dir, 'connect.sh') };
}
function scriptOf(dir) {
  const pc = ownPc.create(dir);
  const s = pc.script(pc.makeLine().code, { origin: 'https://hq.example', account: 'ann' });
  pc.close();
  return s;
}
function run(sb, env = {}) {
  fs.writeFileSync(sb.file, scriptOf(sb.dir));
  const r = spawnSync('/bin/sh', [sb.file], {
    encoding: 'utf8',
    env: { PATH: `${sb.bin}:${process.env.PATH}`, BOTDOT_PREFIX: sb.root, BOTDOT_OS_RELEASE: path.join(sb.dir, 'os-release'), BOTDOT_MEMINFO: path.join(sb.dir, 'meminfo'), BOTDOT_WAIT: '2', TMPDIR: sb.dir, ...env },
    timeout: 30_000,
  });
  const calls = fs.existsSync(sb.log) ? fs.readFileSync(sb.log, 'utf8') : '';
  return { ...r, calls, out: `${r.stdout}${r.stderr}` };
}
const untouched = (sb) => !fs.existsSync(path.join(sb.root, 'etc')) && !fs.existsSync(path.join(sb.root, 'opt')) && !fs.existsSync(sb.log);

test('the script names this botdot\'s address and the code, and nothing of the template is left', () => {
  const sb = sandbox();
  try {
    const s = scriptOf(sb.dir);
    assert.match(s, /^BASE='https:\/\/hq\.example\/connect\/ann\/[A-Za-z0-9_-]{32}'$/m);
    assert.match(s, /^LINK='wss:\/\/hq\.example\/link\/ann'$/m);
    assert.ok(!/__[A-Z]+__/.test(s));
  } finally { fs.rmSync(sb.dir, { recursive: true, force: true }); }
});

test('on a supported PC it installs the connector and its unit, keeps the key readable by root alone, starts it and says each step', () => {
  const sb = sandbox();
  try {
    const r = run(sb);
    assert.equal(r.status, 0, r.out);
    for (const n of ['1/5', '2/5', '3/5', '4/5', '5/5']) assert.match(r.out, new RegExp(`==> ${n} `));
    assert.match(r.out, /Done: this PC is linked/);
    assert.ok(fs.existsSync(path.join(sb.root, 'opt/botdot/connector.py')));
    assert.equal(fs.statSync(path.join(sb.root, 'opt/botdot/connector.py')).mode & 0o777, 0o755);
    const env = path.join(sb.root, 'etc/botdot/connector.env');
    assert.equal(fs.readFileSync(env, 'utf8'), `BOTDOT_LINK=wss://hq.example/link/ann\nBOTDOT_KEY=${KEY}\n`);
    assert.equal(fs.statSync(env).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.join(sb.root, 'etc/botdot')).mode & 0o777, 0o700);
    const unit = fs.readFileSync(path.join(sb.root, 'etc/systemd/system/botdot-connector.service'), 'utf8');
    assert.match(unit, /EnvironmentFile=\/etc\/botdot\/connector\.env/);
    assert.match(unit, /ExecStart=\/usr\/bin\/python3 -I \/opt\/botdot\/connector\.py/);
    assert.match(unit, /Restart=on-failure/);
    assert.match(unit, /KillMode=process/);
    assert.match(r.calls, /systemctl daemon-reload\n[\s\S]*systemctl enable botdot-connector\.service\nsystemctl restart botdot-connector\.service/);
    assert.ok(!r.out.includes(KEY), 'the key is never printed');
  } finally { fs.rmSync(sb.dir, { recursive: true, force: true }); }
});

for (const [what, setup] of [
  ['Debian', (sb) => fs.writeFileSync(path.join(sb.dir, 'os-release'), OS_RELEASE('debian', '12'))],
  ['Ubuntu 22.04', (sb) => fs.writeFileSync(path.join(sb.dir, 'os-release'), OS_RELEASE('ubuntu', '22.04'))],
  ['a system that can not be read', (sb) => fs.rmSync(path.join(sb.dir, 'os-release'))],
  ['a 32-bit ARM', (sb) => { sb.env = { FAKE_ARCH: 'armv7l' }; }],
  ['no systemd', (sb) => fs.rmSync(path.join(sb.root, 'run'), { recursive: true })],
  ['not root', (sb) => { sb.env = { FAKE_UID: '1000' }; }],
  ['2 GB of memory', (sb) => fs.writeFileSync(path.join(sb.dir, 'meminfo'), 'MemTotal:        2000000 kB\n')],
  ['10 GB free', (sb) => { sb.env = { FAKE_FREE_KB: String(10 * 1024 * 1024) }; }],
]) {
  test(`${what}: the script refuses before it changes anything`, () => {
    const sb = sandbox();
    try {
      setup(sb);
      const r = run(sb, sb.env);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /Nothing was changed on this PC\./);
      assert.match(r.out, /failed at: 1\/5 Checking this PC/);
      assert.ok(untouched(sb), `it touched something: ${r.calls}`);
    } finally { fs.rmSync(sb.dir, { recursive: true, force: true }); }
  });
}

test('every check that fails is said at once, not one at a time', () => {
  const sb = sandbox();
  try {
    fs.writeFileSync(path.join(sb.dir, 'os-release'), OS_RELEASE('debian', '12'));
    fs.writeFileSync(path.join(sb.dir, 'meminfo'), 'MemTotal: 1000000 kB\n');
    const r = run(sb, { FAKE_UID: '1000' });
    assert.equal(r.status, 1);
    assert.match(r.out, /Ubuntu 24\.04 Server/);
    assert.match(r.out, /run this as root/);
    assert.match(r.out, /at least 4 GB/);
  } finally { fs.rmSync(sb.dir, { recursive: true, force: true }); }
});

test('a line that the server refuses says so and names the step, and links nothing', () => {
  const sb = sandbox();
  try {
    const r = run(sb, { FAKE_TRADE_FAIL: '1' });
    assert.equal(r.status, 1);
    assert.match(r.out, /make a new one in botdot's Settings/);
    assert.match(r.out, /failed at: 4\/5 Linking this PC to your botdot/);
    assert.ok(!fs.existsSync(path.join(sb.root, 'etc/botdot/connector.env')), 'no key');
    assert.ok(!/systemctl (enable|restart)/.test(r.calls), 'the connector was not started');
    const fetch = run(sandbox(), { FAKE_NO_CONNECTOR: '1' });
    assert.match(fetch.out, /failed at: 2\/5 Fetching the connector/);
  } finally { fs.rmSync(sb.dir, { recursive: true, force: true }); }
});

test('a connector that never connects is named, with what it said, after the wait', () => {
  const sb = sandbox();
  try {
    const r = run(sb, { FAKE_NO_CONNECT: '1' });
    assert.equal(r.status, 1);
    assert.match(r.out, /did not connect to your botdot in 2 seconds/);
    assert.match(r.out, /journal: the connector said nothing good/);
    assert.match(r.out, /failed at: 5\/5 Starting the connector/);
  } finally { fs.rmSync(sb.dir, { recursive: true, force: true }); }
});

test('run again on a linked PC it keeps its key, sends it to the server, and updates the connector', () => {
  const sb = sandbox();
  try {
    assert.equal(run(sb).status, 0);
    fs.writeFileSync(path.join(sb.root, 'opt/botdot/connector.py'), '# an old connector\n');
    fs.rmSync(sb.log);
    const r = run(sb, { FAKE_KEPT: '1' });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /this PC was linked already: its key stays/);
    assert.match(r.calls, new RegExp(`trade header: X-Botdot-Key: ${KEY}`));
    assert.equal(fs.readFileSync(path.join(sb.root, 'etc/botdot/connector.env'), 'utf8'), `BOTDOT_LINK=wss://hq.example/link/ann\nBOTDOT_KEY=${KEY}\n`);
    assert.ok(fs.readFileSync(path.join(sb.root, 'opt/botdot/connector.py'), 'utf8').includes('botdot'), 'the connector was updated');
    assert.ok(!fs.readFileSync(path.join(sb.root, 'opt/botdot/connector.py'), 'utf8').includes('an old connector'));
    assert.match(r.calls, /systemctl restart botdot-connector\.service/);
  } finally { fs.rmSync(sb.dir, { recursive: true, force: true }); }
});

test('the script is plain POSIX sh: it has no bashism', { skip: spawnSync('sh', ['-n', '-c', ':']).error ? 'no sh' : false }, () => {
  const sb = sandbox();
  try {
    fs.writeFileSync(sb.file, scriptOf(sb.dir));
    assert.equal(spawnSync('/bin/sh', ['-n', sb.file], { encoding: 'utf8' }).status, 0);
    assert.ok(!/\[\[ |\bfunction\b|\blocal\b|<<<|\$\{[^}]*\/\/|\bsource\b/.test(fs.readFileSync(sb.file, 'utf8').replace(/^#.*$/gm, '')));
    const dash = spawnSync('sh', ['-c', 'command -v dash'], { encoding: 'utf8' }).stdout.trim();
    if (dash) assert.equal(spawnSync(dash, ['-n', sb.file], { encoding: 'utf8' }).status, 0);
  } finally { fs.rmSync(sb.dir, { recursive: true, force: true }); }
});
