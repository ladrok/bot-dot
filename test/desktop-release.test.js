// The desktop app's builds, releases and updates (#883): what desktop.yml builds, desktop-release.yml signs and
// publishes, desktop/manifest.js lists for the updater, and tauri.conf.json makes the app read.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseYaml, readWorkflows, triggersOf } = require('./workflow-runners');
const { manifest, PLATFORMS } = require('../desktop/manifest');
const { notes, macSigned, MAC_BUILDS } = require('../desktop/notes');

const ROOT = path.join(__dirname, '..');
const WORKFLOWS = path.join(ROOT, '.github', 'workflows');
const workflow = (name) => parseYaml(fs.readFileSync(path.join(WORKFLOWS, name), 'utf8'));
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'desktop', 'src-tauri', 'tauri.conf.json'), 'utf8'));

function builds(version, files = Object.values(PLATFORMS), sigs = files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-release-'));
  for (const suffix of files) fs.writeFileSync(path.join(dir, `botdot-${version}-${suffix}`), 'build');
  for (const suffix of sigs) fs.writeFileSync(path.join(dir, `botdot-${version}-${suffix}.sig`), `sig of ${suffix}\n`);
  return dir;
}

test('the manifest names each system’s build in its versioned release, with its signature', () => {
  const date = new Date('2026-11-02T18:00:00Z');
  const got = manifest({ version: '0.1.7', repository: 'ladrok/bot-dot', dir: builds('0.1.7'), date });
  assert.equal(got.version, '0.1.7');
  assert.equal(got.pub_date, '2026-11-02T18:00:00.000Z');
  assert.deepEqual(Object.keys(got.platforms).sort(), [
    'darwin-aarch64', 'darwin-x86_64',
    'linux-aarch64-appimage', 'linux-aarch64-deb', 'linux-aarch64-rpm', 'linux-x86_64-appimage', 'linux-x86_64-deb', 'linux-x86_64-rpm',
    'windows-aarch64', 'windows-x86_64',
  ]);
  assert.deepEqual(got.platforms['darwin-aarch64'], {
    signature: 'sig of mac-apple-silicon.app.tar.gz',
    url: 'https://github.com/ladrok/bot-dot/releases/download/desktop-v0.1.7/botdot-0.1.7-mac-apple-silicon.app.tar.gz',
  });
  assert.equal(got.platforms['windows-aarch64'].url, 'https://github.com/ladrok/bot-dot/releases/download/desktop-v0.1.7/botdot-0.1.7-windows-arm64-setup.exe');
  // Linux: the updater asks for the kind installed, and never another (ADR 170).
  assert.equal(got.platforms['linux-x86_64-appimage'].url, 'https://github.com/ladrok/bot-dot/releases/download/desktop-v0.1.7/botdot-0.1.7-linux-x64.AppImage');
  assert.equal(got.platforms['linux-aarch64-deb'].url, 'https://github.com/ladrok/bot-dot/releases/download/desktop-v0.1.7/botdot-0.1.7-linux-arm64.deb');
  assert.equal(got.platforms['linux-x86_64-rpm'].signature, 'sig of linux-x64.rpm');
  assert.ok(!('linux-x86_64' in got.platforms), 'no build for a kind it does not know');
});

test('no manifest without every build, its signature and a plain version', () => {
  const all = Object.values(PLATFORMS);
  assert.throws(() => manifest({ version: '0.1.7', repository: 'a/b', dir: builds('0.1.7', all.slice(1)) }), /Missing botdot-0\.1\.7-mac-apple-silicon/);
  assert.throws(() => manifest({ version: '0.1.7', repository: 'a/b', dir: builds('0.1.7', all, all.slice(0, 3)) }), /Missing the signature of botdot-0\.1\.7-windows-arm64-setup\.exe/);
  assert.throws(() => manifest({ version: '0.1.7', repository: 'a/b', dir: builds('0.1.7', all, all.slice(0, -1)) }), /Missing the signature of botdot-0\.1\.7-linux-arm64\.rpm/);
  for (const version of ['0.1', 'v0.1.7', '0.1.07', '0.1.7-beta', '0.1.7\n']) {
    assert.throws(() => manifest({ version, repository: 'a/b', dir: builds('0.1.7') }), /Not a version/, JSON.stringify(version));
  }
  assert.throws(() => manifest({ version: '0.1.7', repository: 'a/b/c', dir: builds('0.1.7') }), /Not a repository/);
});

test('the app reads the manifest the release workflow publishes, checked by a real update key', () => {
  const updater = config.plugins.updater;
  assert.deepEqual(updater.endpoints, ['https://github.com/ladrok/bot-dot/releases/download/desktop-latest/latest.json']);
  // A minisign public key, base64 of its two text lines.
  const pub = Buffer.from(updater.pubkey, 'base64').toString('utf8');
  assert.match(pub, /^untrusted comment: minisign public key: [0-9A-F]{16}\n[A-Za-z0-9+/=]{56}\n?$/);
  assert.equal(updater.windows.installMode, 'passive');
  // Every Mac build is signed ad hoc; a release on main signs it again with the Developer ID (#1365, #2447).
  assert.equal(config.bundle.macOS.signingIdentity, '-');
  assert.equal(config.bundle.macOS.hardenedRuntime, true, 'notarization needs the hardened runtime');
  const release = fs.readFileSync(path.join(WORKFLOWS, 'desktop-release.yml'), 'utf8');
  assert.match(release, /gh release upload desktop-latest --clobber latest\.json/);
  assert.match(release, /node \.\.\/desktop\/manifest\.js /);
});

test('desktop.yml builds Windows x64 and arm64, the Mac for Apple silicon and Intel, and Linux x64 and arm64, as the manifest names them', () => {
  const build = workflow('desktop.yml').jobs.build;
  const rows = build.strategy.matrix.include;
  assert.deepEqual(rows.map((r) => [r.name, r.runner, r.target]), [
    ['windows-x64', 'windows-latest', 'x86_64-pc-windows-msvc'],
    ['windows-arm64', 'windows-latest', 'aarch64-pc-windows-msvc'],
    ['mac-apple-silicon', 'macos-latest', 'aarch64-apple-darwin'],
    ['mac-intel', 'macos-latest', 'x86_64-apple-darwin'],
    ['linux-x64', 'ubuntu-22.04', 'x86_64-unknown-linux-gnu'],
    ['linux-arm64', 'ubuntu-22.04-arm', 'aarch64-unknown-linux-gnu'],
  ]);
  for (const suffix of Object.values(PLATFORMS)) assert.ok(rows.some((r) => suffix.startsWith(`${r.name}.`) || suffix.startsWith(`${r.name}-`)), suffix);
  // Lint and the unit tests, once per system, where the build runs on the machine it is built for; no Docker.
  assert.deepEqual(rows.filter((r) => r.check).map((r) => r.name), ['windows-x64', 'mac-apple-silicon', 'linux-x64']);
  for (const row of rows.filter((r) => r.name.startsWith('linux-'))) assert.equal(row.bundles, 'appimage,deb,rpm', row.name);
  const runs = build.steps.map((st) => st.run || '').join('\n');
  assert.match(runs, /cargo clippy --locked --all-targets -- -D warnings/);
  assert.match(runs, /cargo test --locked/);
  assert.doesNotMatch(runs, /docker/i);
  // The cached target/ holds an earlier version's bundles: they are cleared, and only this version's collected.
  assert.match(runs, /rm -rf target\/\$\{\{ matrix\.target \}\}\/release\/bundle\n/);
  assert.match(runs, /nsis\/botdot_"\$VERSION"_\*-setup\.exe/);
  assert.match(runs, /dmg\/botdot_"\$VERSION"_\*\.dmg/);
  assert.match(runs, /appimage\/botdot_"\$VERSION"_\*\.AppImage/);
  assert.match(runs, /libwebkit2gtk-4\.1-dev libayatana-appindicator3-dev/, 'what the Linux builds link');
  for (const kind of ['appimage', 'deb', 'rpm']) assert.ok(config.bundle.targets.includes(kind), kind);
  const release = fs.readFileSync(path.join(WORKFLOWS, 'desktop-release.yml'), 'utf8');
  assert.match(release, /for FILE in \*\.app\.tar\.gz \*-setup\.exe \*\.AppImage \*\.deb \*\.rpm; do/, 'every build the updater installs is signed');
});

test('a pull request that changes the app builds it; a release is nightly, by hand or by tag, and only its publish job holds the key', () => {
  const workflows = readWorkflows(WORKFLOWS);
  const desktop = workflow('desktop.yml');
  assert.deepEqual(desktop.on.pull_request.paths, ['desktop/**', '.github/workflows/desktop.yml', '.github/workflows/desktop-release.yml']);
  // No build holds a secret or an environment, a release's neither: the Developer ID is mac-sign's (#2447).
  assert.doesNotMatch(fs.readFileSync(path.join(WORKFLOWS, 'desktop.yml'), 'utf8'), /\bsecrets\.|^\s+environment:/m);
  assert.deepEqual(Object.keys(desktop.on.workflow_call.inputs), ['version']);

  const release = workflow('desktop-release.yml');
  assert.deepEqual(Object.keys(release.on).sort(), ['push', 'schedule', 'workflow_dispatch']);
  assert.deepEqual(release.on.push, { tags: ['desktop-v*'] });
  assert.equal(release.on.schedule.length, 1);
  assert.deepEqual(triggersOf(workflows, 'desktop-release.yml').map((t) => t.event).sort(), ['push', 'schedule', 'workflow_dispatch']);
  const jobs = release.jobs;
  assert.equal(jobs.build.uses, './.github/workflows/desktop.yml');
  assert.equal(jobs.build.if, "needs.plan.outputs.release == 'true'");
  // The builds get no secret: no `secrets:`, least of all `secrets: inherit`, which would hand them the update key.
  assert.deepEqual(jobs.build.with, { version: '${{ needs.plan.outputs.version }}' });
  assert.equal(jobs.build.secrets, undefined);
  assert.deepEqual(jobs.publish.needs, ['plan', 'build', 'mac-sign']);
  // A tag's release skips mac-sign and still publishes; a failed mac-sign publishes nothing.
  assert.equal(jobs.publish.if, "always() && needs.build.result == 'success' && (needs.mac-sign.result == 'success' || needs.mac-sign.result == 'skipped')");
  const secretsOf = (job) => [...new Set([...JSON.stringify(job).matchAll(/secrets\.([A-Z_0-9]+)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(Object.keys(jobs).filter((id) => secretsOf(jobs[id]).length), ['mac-sign', 'publish']);
  assert.deepEqual(secretsOf(jobs.publish), ['TAURI_SIGNING_PRIVATE_KEY', 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD']);
  assert.ok(!secretsOf(jobs['mac-sign']).some((name) => /TAURI|BOTDOT|KEYSTORE/.test(name)), 'mac-sign never holds the update or release keys');
  const plan = jobs.plan.steps.map((st) => st.run || '').join('\n');
  assert.match(plan, /refs\/heads\/main\) ;;/, 'a run on another branch releases nothing');
  assert.match(plan, /git merge-base --is-ancestor HEAD origin\/main/, 'a tag must be on main');
  assert.match(plan, /git diff --name-only "\$SHA" HEAD -- desktop /, 'a nightly run releases only what changed');
  assert.match(plan, /is not newer than/, 'never a version the apps would not take');
  // The desktop app is not in the server image: a change to it builds no image.
  assert.match(workflow('images.yml').jobs.plan.steps.map((st) => st.run || '').join('\n'), /':!desktop\/'/);
});

// The Mac app signed with the Developer ID and notarized (#1365, #2447, docs/release-signing.md): by desktop-release.yml's
// mac-sign job, in the release environment, only on main and only the Mac builds; with a secret missing it fails and
// nothing is published.
test('a release on main signs the Mac builds with the Developer ID and has Apple notarize the .app and the .dmg', () => {
  const release = workflow('desktop-release.yml');
  const job = release.jobs['mac-sign'];
  assert.deepEqual(job.needs, ['plan', 'build']);
  assert.equal(job.if, "github.ref == 'refs/heads/main'");
  assert.equal(job.environment, 'release');
  assert.equal(job['runs-on'], 'macos-latest');
  assert.deepEqual(job.strategy.matrix.build, MAC_BUILDS);
  const step = (name) => job.steps.find((st) => st.name === name);
  const download = job.steps.find((st) => /download-artifact/.test(st.uses || ''));
  assert.equal(download.with.name, 'desktop-${{ matrix.build }}-${{ github.run_id }}-${{ github.run_attempt }}', 'desktop.yml’s ad hoc build');

  const id = step('Developer ID');
  assert.deepEqual(Object.values(id.env).sort(), [
    '${{ secrets.APPLE_TEAM_ID }}', '${{ secrets.APP_STORE_CONNECT_ISSUER_ID }}', '${{ secrets.APP_STORE_CONNECT_KEY }}',
    '${{ secrets.APP_STORE_CONNECT_KEY_ID }}', '${{ secrets.MAC_DEVELOPER_ID_P12 }}', '${{ secrets.MAC_DEVELOPER_ID_P12_PASSWORD }}',
  ]);
  // Every secret, the certificate's included, or the job fails: a release from main is never shipped ad hoc.
  const named = [...id.run.matchAll(/\b([A-Z_0-9]+)=([A-Z_0-9]+)\b/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(named.map(([, secret]) => `\${{ secrets.${secret} }}`).sort(), Object.values(id.env).sort(), 'every secret checked, by its own name');
  for (const [name, secret] of named) assert.equal(id.env[name], `\${{ secrets.${secret} }}`, name);
  assert.match(id.run, /\[ -n "\$\{!NAME\}" \] \|\| MISSING="\$MISSING \$\{PAIR#\*=\}"/);
  assert.match(id.run, /echo "::error::The release environment lacks\$MISSING[^\n]*"\n\s*exit 1\n/);
  assert.doesNotMatch(id.run, /exit 0|::warning::/, 'no way out but signed');
  assert.match(id.run, /security create-keychain -p "\$KEYCHAIN_PASSWORD" "\$KEYCHAIN"/, 'a keychain of this run only');
  assert.match(id.run, /Developer ID Application: \.\* \(\$TEAM_ID\)/, 'the team’s Developer ID Application identity');
  assert.match(id.run, /\(umask 077 && printf '%s\\n' "\$KEY" > "\$KEY_PATH"\)/, 'the .p8 in a mode-0600 file');
  assert.match(id.run, /echo "Signing with \\"\$IDENTITY\\" and notarizing\."/, 'what the run logs');
  assert.match(id.run, /echo "signed=true" >> "\$GITHUB_OUTPUT"/);
  assert.equal(job.outputs.signed, '${{ steps.developer-id.outputs.signed }}');

  const sign = step('Sign and notarize');
  assert.equal(sign.if, undefined, 'no secret, no release: never skipped');
  const run = sign.run;
  const at = (re) => { const m = re.exec(run); assert.ok(m, String(re)); return m.index; };
  // Inside out: every other Mach-O file (Lima's limactl) keeping its entitlements, then the app with Entitlements.plist.
  const inner = at(/codesign --force --options runtime --timestamp \$\{ENTITLEMENTS:\+--entitlements "\$ENTITLEMENTS"\} --sign "\$IDENTITY" "\$FILE"/);
  const app = at(/codesign --force --options runtime --timestamp --entitlements desktop\/src-tauri\/Entitlements\.plist --sign "\$IDENTITY" "\$APP"/);
  const appNotarized = at(/notarize "\$RUNNER_TEMP\/botdot\.zip" \.app/);
  const appStapled = at(/xcrun stapler staple "\$APP"/);
  const dmgMade = at(/hdiutil create -volname "\$VOLUME" -srcfolder "\$STAGE"/);
  const dmgSigned = at(/codesign --force --timestamp --sign "\$IDENTITY" "\$DMG"/);
  const dmgNotarized = at(/notarize "\$DMG" \.dmg/);
  const dmgStapled = at(/xcrun stapler staple "\$DMG"/);
  const tarball = at(/tar -czf "\$OUT\/botdot-\$VERSION-\$BUILD\.app\.tar\.gz" -C "\$WORK" botdot\.app/);
  const order = [inner, app, appNotarized, appStapled, dmgMade, dmgSigned, dmgNotarized, dmgStapled, tarball];
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'signed inside out, stapled before the .dmg and the .app.tar.gz are made from it');
  assert.match(run, /codesign --display --entitlements - --xml "\$FILE"/, 'each binary keeps its own entitlements');
  assert.match(run, /xcrun notarytool submit "\$1" [^\n]*--wait [^\n]*--output-format json/);
  assert.match(run, /if \[ "\$STATUS" != Accepted \]; then/, 'only Accepted passes');
  assert.match(run, /echo "notarytool: the \$2 is \$\{STATUS:-not submitted\}"/, 'what the run logs');
  assert.match(run, /touch "\$OUT\/\$BUILD\.signed"/, 'the publish job learns it');
  assert.equal(step('Forget the Developer ID').if, "always() && env.DEVELOPER_ID_KEYCHAIN != ''");

  // What ships is checked as it is uploaded: the .dmg, and the .app inside it and inside the .app.tar.gz.
  const check = step('Check what ships');
  const names = job.steps.map((st) => st.name || st.uses);
  assert.ok(names.indexOf('Sign and notarize') < names.indexOf('Check what ships'));
  assert.ok(names.indexOf('Check what ships') < names.findIndex((n) => /upload-artifact/.test(n)), 'checked before it is uploaded');
  assert.equal(check.if, undefined);
  assert.equal(check.env, undefined, 'no secret');
  for (const re of [
    /codesign --verify --strict --verbose=2 "\$DMG"/,
    /xcrun stapler validate "\$DMG"/,
    /gatekeeper --type open --context context:primary-signature "\$DMG"/,
    /codesign --verify --deep --strict --verbose=2 "\$1"/,
    /\^Authority=Developer ID Application: /,
    /grep -q '\^CodeDirectory \.\*flags=\.\*\(runtime\)'/,
    /xcrun stapler validate "\$1"/,
    /gatekeeper --type execute "\$1"/,
    /grep -q 'source=Notarized Developer ID'/,
    /app "\$MOUNT\/botdot\.app"/,
    /tar -xzf "signed\/botdot-\$VERSION-\$BUILD\.app\.tar\.gz" -C "\$UPDATE"\n\s*app "\$UPDATE\/botdot\.app"/,
  ]) assert.match(check.run, re);
  const upload = job.steps.find((st) => /upload-artifact/.test(st.uses || ''));
  assert.equal(upload.if, undefined);
  assert.equal(upload.with.name, 'signed-${{ matrix.build }}-${{ github.run_id }}-${{ github.run_attempt }}');

  // publish takes the signed builds in place of the ad hoc ones, before the update key signs the .app.tar.gz.
  const publish = release.jobs.publish.steps;
  const take = publish.findIndex((st) => st.name === 'Take the signed Mac builds');
  assert.equal(publish[take].if, "needs.mac-sign.outputs.signed == 'true'");
  assert.match(publish[take].run, new RegExp(`for BUILD in ${MAC_BUILDS.join(' ')}; do`), 'every Mac build mac-sign signs');
  assert.equal(publish[take - 1].with.pattern, 'signed-mac-*-${{ github.run_id }}-${{ github.run_attempt }}');
  assert.ok(take < publish.findIndex((st) => st.name === 'Sign the updates'));
  // The builds' pattern does not take the signed ones too.
  assert.equal(publish.find((st) => st.with?.pattern?.startsWith('desktop-')).with.pattern, 'desktop-*-${{ github.run_id }}-${{ github.run_attempt }}');

  // Lima's limactl stays as its release signed it in the build; mac-sign signs it again.
  const lima = fs.readFileSync(path.join(ROOT, 'desktop', 'lima.sh'), 'utf8');
  assert.doesNotMatch(lima, /codesign/);
  // The app's entitlements under the hardened runtime: the microphone, and no exception (WKWebView needs none).
  const entitlements = fs.readFileSync(path.join(ROOT, 'desktop', 'src-tauri', 'Entitlements.plist'), 'utf8');
  assert.deepEqual([...entitlements.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]), ['com.apple.security.device.audio-input']);
});

test('the release notes tell Mac users to Open Anyway only when the Mac builds are not signed', () => {
  const rows = workflow('desktop.yml').jobs.build.strategy.matrix.include;
  assert.deepEqual(MAC_BUILDS, rows.filter((r) => r.name.startsWith('mac-')).map((r) => r.name));
  const sha = '0123456789abcdef0123456789abcdef01234567';
  const unsigned = notes({ sha, signed: false });
  assert.match(unsigned, /^Built from 0123456\. /);
  assert.match(unsigned, /Mac: open the app once, then System Settings → Privacy & Security → Open Anyway\./);
  assert.match(unsigned, /SmartScreen/);
  const signed = notes({ sha, signed: true });
  assert.doesNotMatch(signed, /Open Anyway|Privacy & Security/);
  assert.match(signed, /Mac: signed and notarized by Apple/);
  assert.match(signed, /SmartScreen/, 'Windows is not signed yet');
  assert.match(signed, /chmod \+x/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-notes-'));
  assert.equal(macSigned(dir), false);
  fs.writeFileSync(path.join(dir, 'mac-apple-silicon.signed'), '');
  assert.equal(macSigned(dir), false, 'both Mac builds, or the notes say neither is');
  fs.writeFileSync(path.join(dir, 'mac-intel.signed'), '');
  assert.equal(macSigned(dir), true);

  const publish = workflow('desktop-release.yml').jobs.publish.steps.find((st) => st.name === 'Publish');
  assert.match(publish.run, /NOTES="\$\(node \.\.\/desktop\/notes\.js "\$GITHUB_SHA"\)"/);
  assert.doesNotMatch(publish.run, /Open Anyway/);
});
