// The screen kit of an own PC (#2124, ADR 332): deploy/desktop/botdot-own-kit, built from the desktop image's own files.
// It runs on a PC as root and installs gigabytes, so it is not run here (that is checked once by hand on a VM, and the
// pull request says so); what is checked is what can drift: its pins against the Dockerfile's, the repo files it makes
// loopback-only, the files it needs, its syntax, and that its version is a hash of its files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const ownPcKit = require('../lib/own-pc-kit');

const DESKTOP = path.join(__dirname, '..', 'deploy', 'desktop');
const read = (name) => fs.readFileSync(path.join(DESKTOP, name), 'utf8');
const kit = read('botdot-own-kit');

test("the kit installs the versions the desktop image pins, and fetches the image's Camoufox", () => {
  const image = read('Dockerfile');
  const pins = (text) => [...text.matchAll(/'([A-Za-z][\w.[\]-]*==[\w.]+)'/g)].map((x) => x[1]);
  const imagePins = pins(image).filter((x) => !x.startsWith('proxy-addr') && !x.startsWith('cross-spawn'));
  assert.ok(imagePins.some((x) => x.startsWith('cua-computer-server==')), 'the image pins computer-server');
  assert.ok(imagePins.includes('fastapi==0.144.0'), 'FastAPI is pinned: computer-server 0.3.46 ends at its start on 0.145 or newer (#601)');
  // The kit's pins are in variables: each pin of the image is one of their words, and no other pinned word is.
  const words = (name) => kit.match(new RegExp(`^${name}='([^']*)'`, 'm'))[1].split(' ');
  const mine = [...words('CS_PINS'), words('PIP_PIN')[0], ...words('CAMOUFOX_PINS'), words('WEBSOCKIFY_PIN')[0]];
  for (const pin of imagePins) assert.ok(mine.includes(pin), `the kit installs ${pin}, as the image does`);
  const browser = kit.match(/camoufox\[geoip\]==[\d.]+/)[0];
  assert.ok(image.includes(browser), "the kit's Camoufox launcher is the image's, which pairs with exactly one browser build");
  assert.ok(kit.includes('python -m camoufox fetch'), 'it fetches the browser the launcher pairs with');
  assert.ok(image.includes('certifi==2026.10.23') && words('CAMOUFOX_PINS').includes('certifi==2026.10.23'));
});

test("the kit's loopback change applies to the repo's own files as they are: a change there that it misses stops it, and a test here", () => {
  // patched SRC DST 'old' 'new': every old string must be in its source file.
  const patches = [...kit.matchAll(/^patched "\$(?:FROM|TMP)\/([\w.-]+)" "[^"]+" '([^']+)' '([^']+)'$/gm)];
  assert.ok(patches.length >= 3, 'VNC, computer-server and websockify');
  const sources = { 'botdot-desktop': read('botdot-desktop'), 'botdot-screen.conf': read('botdot-screen.conf') };
  let conf = sources['botdot-screen.conf'];
  for (const [, file, old, fresh] of patches) {
    const isConf = file === 'botdot-screen.conf' || file === 'screen1.conf'; // the second change is made on the first's result
    const text = isConf ? conf : sources[file];
    assert.ok(text.includes(old), `${file} still says ${old}`);
    if (isConf) conf = text.replace(old, fresh);
  }
  assert.match(sources['botdot-desktop'].replace('-localhost no', '-localhost yes'), /-localhost yes/);
  assert.match(conf, /--host 127\.0\.0\.1/);
  assert.match(conf, /websockify --web \/opt\/noVNC 127\.0\.0\.1:%\(ENV_NOVNC_PORT\)s/);
  assert.doesNotMatch(conf, /0\.0\.0\.0/, 'no screen service listens on every address');
});

test('the files the kit installs from are the repo\'s, all there, and they are the files botdot puts on the PC', () => {
  assert.deepEqual(ownPcKit.FILES.filter((f) => !fs.existsSync(path.join(DESKTOP, f))), []);
  const named = kit.match(/^KIT_FILES="([^"]+)"/m)[1].split(' ');
  assert.deepEqual([...named, 'botdot-own-kit'].sort(), [...ownPcKit.FILES].sort(), 'botdot puts exactly what the kit looks for');
  for (const f of named) assert.ok(kit.includes(`"$FROM/${f}"`) || f === 'botdot-xstartup' && kit.includes('$FROM/botdot-xstartup'), `${f} is used`);
});

test('the kit is valid shell, and says its end in the two files botdot reads', () => {
  execFileSync('sh', ['-n', path.join(DESKTOP, 'botdot-own-kit')]);
  assert.match(kit, /printf '%s \(exit %s\)\\n' "\$STEP" "\$s" >"\$OPT\/kit-failed"/, 'the step that failed');
  assert.match(kit, /printf '%s\\n' "\$VERSION" >"\$OPT\/kit-version"/, 'its version at its end');
  assert.match(kit, /^step "[^"]+"/m);
});

// The kit is started with call 2, which sends its stderr to the journal or nowhere (#2124 review): its own reasons (the wrong
// OS, a library Camoufox lacks, a fetch that failed, a patch that no longer applies) reach /opt/botdot/kit.log only when the
// script sends its stderr there itself, and kit-failed holds the last reason beside the step.
test('the kit sends its own stderr to its log right after it opens it, and keeps its last reason beside the failed step', () => {
  const at = (re) => { const m = re.exec(kit); assert.ok(m, String(re)); return m.index; };
  assert.ok(at(/^exec 2>>"\$LOG"$/m) > at(/^LOG="\$OPT\/kit\.log"$/m), 'stderr goes to the log it just named');
  // Nothing the kit says on stderr comes before it, except the three usage and precondition lines at the top (run as root, arguments).
  const first = at(/^exec 2>>"\$LOG"$/m);
  const early = [...kit.matchAll(/>&2/g)].filter((m) => m.index < first).length;
  assert.equal(early, 1, 'only "needs root" before the log is open: the arguments are checked by the shell itself');
  assert.match(kit, /^die\(\) \{ REASON="\$\*"; echo "\$\*" >&2; exit 1; \}$/m, 'a failed step says its reason on stderr and keeps it');
  assert.match(kit, /\[ -z "\$REASON" \] \|\| printf '%s\\n' "\$REASON" >>"\$OPT\/kit-failed"/, 'the reason is in kit-failed beside the step');
  // Every reason the kit gives is said through die, so it is in the log and in kit-failed; the patch that no longer applies too.
  for (const re of [/is for Ubuntu 24\.04"$/m, /only amd64 and arm64/, /systemd does not run here/, /camoufox fetch failed four times/, /libraries this machine lacks/, /camoufox-bin is not under/, /loopback change of .* no longer applies/]) {
    const line = kit.split('\n').find((l) => re.test(l));
    assert.ok(line && /\bdie "/.test(line), `${re}: said with die`);
  }
  assert.deepEqual(kit.slice(first).split('\n').filter((l) => />&2/.test(l) && !/^die\(\)/.test(l)), [], 'no reason bypasses die after the log is open');
});

test('the kit keeps the bridge and the screens off the network and the machine\'s own files alone', () => {
  // It sets up users, folders and /opt only; it never touches sshd, a firewall or the machine's own desktop.
  for (const word of ['sshd_config', 'ufw ', 'iptables', 'nftables', 'passwd box', 'authorized_keys']) assert.ok(!kit.includes(word), word);
  assert.match(kit, /\[ "\$OS_ID" = ubuntu \] && \[ "\$OS_VERSION_ID" = 24\.04 \]/, 'only Ubuntu 24.04');
});

test('its version is a hash of its files: the same files, the same version; any file changed, another', () => {
  const files = new Map(ownPcKit.FILES.map((f) => [f, Buffer.from(`file ${f}`)]));
  const v = ownPcKit.versionOf((name) => files.get(name));
  assert.match(v, /^[0-9a-f]{16}$/);
  assert.equal(ownPcKit.versionOf((name) => files.get(name)), v);
  for (const f of ownPcKit.FILES) {
    const changed = new Map(files);
    changed.set(f, Buffer.from('another'));
    assert.notEqual(ownPcKit.versionOf((name) => changed.get(name)), v, `${f} changes it`);
  }
  assert.match(ownPcKit.versionOf(), /^[0-9a-f]{16}$/, "and the repo's own files have one");
});

test("the kit reads /etc/os-release only in a subshell, so Ubuntu's VERSION never takes the place of the kit's own", () => {
  const sourced = kit.split('\n').filter((l) => /(^|[;&|]\s*)\.\s+\/etc\/os-release/.test(l) && !/\$\(/.test(l));
  assert.deepEqual(sourced, [], 'sourced in the kit\'s own shell');
  // Played: the kit's machine check with an os-release that sets VERSION leaves the kit's version as it was.
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'own-kit-os-'));
  const rel = path.join(dir, 'os-release');
  fs.writeFileSync(rel, 'NAME="Ubuntu"\nVERSION="24.04.5 LTS (Noble Numbat)"\nID=ubuntu\nVERSION_ID="24.04"\nPRETTY_NAME="Ubuntu 24.04.5 LTS"\n');
  const lines = kit.split('\n').filter((l) => l.includes('/etc/os-release')).map((l) => l.replaceAll('/etc/os-release', rel)).join('\n');
  const out = execFileSync('sh', ['-c', `VERSION=kit-hash\n${lines.replace(/^say .*$/m, '')}\necho "$VERSION"`]).toString().trim().split('\n').pop();
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(out, 'kit-hash');
});
