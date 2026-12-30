// Every job runs on GitHub's own throwaway machines (#528): the repository is public, and a fork's pull request
// can change a workflow, so a runner of the owner's would run anyone's code (audit S1). The image carries the
// Android app and no native Mac app (ADR 142).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseYaml, evaluate, readWorkflows, selfHostedJobs, triggersOf, ANY, FALSY } = require('./workflow-runners');

const WORKFLOWS = path.join(__dirname, '..', '.github', 'workflows');
const PULL_REQUEST = ['pull_request', 'pull_request_target'];
const reach = (files) => selfHostedJobs(Object.fromEntries(Object.entries(files).map(([name, src]) => [name, parseYaml(src)])));
const brief = (rows) => rows.map((r) => `${r.workflow} ${r.job} on ${r.event}`).sort();

test('the YAML the workflows use reads as GitHub reads it', () => {
  const doc = parseYaml([
    'on:',
    '  push:',
    "    branches: [main] # only main",
    "    paths-ignore: ['**.md', \"docs/**\"]",
    'jobs:',
    '  a:',
    "    runs-on: ${{ github.event_name == 'push' && 'ubuntu-latest' || fromJSON('[\"self-hosted\",\"x\"]') }}",
    '    with: { server: false, name: "a, b" }',
    '    steps:',
    '      - uses: actions/checkout@v4 # v4',
    '      - run: |',
    '          echo "# kept" # and this too',
    '',
    '          echo two',
    '        env: { A: 1 }',
    '      - plain item',
  ].join('\n'));
  assert.deepEqual(doc.on, { push: { branches: ['main'], 'paths-ignore': ['**.md', 'docs/**'] } });
  assert.equal(doc.jobs.a['runs-on'], "${{ github.event_name == 'push' && 'ubuntu-latest' || fromJSON('[\"self-hosted\",\"x\"]') }}");
  assert.deepEqual(doc.jobs.a.with, { server: false, name: 'a, b' });
  assert.deepEqual(doc.jobs.a.steps, [
    { uses: 'actions/checkout@v4' },
    { run: 'echo "# kept" # and this too\n\necho two', env: { A: 1 } },
    'plain item',
  ]);
});

test('an expression has every value it may take when only the event is known', () => {
  const pr = { github: { event_name: 'pull_request' } };
  assert.deepEqual(evaluate("github.event_name == 'pull_request' && 'ubuntu-latest' || 'self'", pr), ['ubuntu-latest']);
  assert.deepEqual(evaluate("github.event_name == 'PUSH' && 'ubuntu-latest' || 'self'", { github: { event_name: 'push' } }), ['ubuntu-latest']);
  // Whether the pull request comes from a fork is not known: both runners are possible.
  const fromFork = "github.event.pull_request.head.repo.full_name != github.repository && 'ubuntu-latest' || 'self'";
  assert.deepEqual(new Set(evaluate(fromFork, pr)), new Set(['ubuntu-latest', 'self']));
  const fork = { github: { event_name: 'pull_request', repository: 'a/b', event: { pull_request: { head: { repo: { full_name: 'c/b' } } } } } };
  assert.deepEqual(evaluate(fromFork, fork), ['ubuntu-latest']);
  assert.deepEqual(evaluate("fromJSON('[\"self-hosted\",\"a\"]')", pr), [['self-hosted', 'a']]);
  assert.deepEqual(evaluate('inputs.runner', pr), [ANY]);
  assert.deepEqual(evaluate("inputs.big && 'ubuntu-latest'", pr), [FALSY, 'ubuntu-latest']);
});

test("a job that may run on a machine other than GitHub's is found, however it gets there", () => {
  // GitHub's machines for a fork, the owner's for everything else: found.
  assert.deepEqual(brief(reach({ 'a.yml': [
    'on: [pull_request]',
    'jobs:',
    '  t:',
    "    runs-on: ${{ github.event.pull_request.head.repo.full_name != github.repository && 'ubuntu-latest' || fromJSON('[\"self-hosted\",\"botdot-mac\"]') }}",
  ].join('\n') })), ['a.yml t on pull_request']);

  // For an event that only a trusted run has.
  assert.deepEqual(brief(reach({ 'a.yml': "on:\n  schedule:\n    - cron: '0 3 * * *'\njobs:\n  t:\n    runs-on: [self-hosted, x]\n" })), ['a.yml t on schedule']);

  // From a matrix.
  assert.deepEqual(brief(reach({ 'a.yml': [
    'on:',
    '  pull_request_target:',
    'jobs:',
    '  t:',
    '    runs-on: ${{ matrix.runner }}',
    '    strategy:',
    '      matrix:',
    '        os: [one, two]',
    '        include:',
    '          - os: one',
    '            runner: ubuntu-latest',
    '          - os: two',
    '            runner: [self-hosted, botdot-linux]',
  ].join('\n') })), ['a.yml t on pull_request_target']);

  // Through a reusable workflow, for the events of the workflows that call it.
  assert.deepEqual(brief(reach({
    'pr.yml': 'on: pull_request\njobs:\n  call:\n    uses: ./.github/workflows/checks.yml\n',
    'checks.yml': 'on:\n  workflow_call:\njobs:\n  t:\n    runs-on: [self-hosted, botdot-linux]\n',
  })), ['checks.yml t on pull_request']);

  // A runner it cannot tell, a runner group, or another repository's reusable workflow; GitHub's own are fine.
  assert.deepEqual(brief(reach({ 'a.yml': [
    'on: pull_request',
    'jobs:',
    '  input:',
    '    runs-on: ${{ inputs.runner }}',
    '  part:',
    '    runs-on: ubuntu-${{ inputs.version }}',
    '  group:',
    '    runs-on: { group: botdot }',
    '  remote:',
    '    uses: someone/else/.github/workflows/x.yml@v1',
    '  fine:',
    '    runs-on: ubuntu-24.04',
    '  arm:',
    '    runs-on: ubuntu-24.04-arm',
    '  mac:',
    '    runs-on: macos-15',
    '  xcode:',
    '    runs-on: xcode-27',
    '  xcodebox:',
    '    runs-on: xcode-box',
  ].join('\n') })), ['a.yml group on pull_request', 'a.yml input on pull_request', 'a.yml part on pull_request', 'a.yml remote on pull_request', 'a.yml xcodebox on pull_request']);
});

// The repository is public (#528): a fork's pull request can change a workflow, so any runner but GitHub's own
// throwaway machines could run anyone's code. No workflow names one.
test('no workflow uses a self-hosted runner', () => {
  const rows = selfHostedJobs(readWorkflows(WORKFLOWS));
  assert.deepEqual(rows.map((r) => `${r.workflow} ${r.job} on ${r.event} (via ${r.via}): ${r.runner}`), []);
  for (const name of fs.readdirSync(WORKFLOWS)) {
    assert.doesNotMatch(fs.readFileSync(path.join(WORKFLOWS, name), 'utf8'), /self-hosted|botdot-mac|botdot-linux/i, name);
  }
});

test('no job a pull request starts holds a secret or the release environment', () => {
  const workflows = readWorkflows(WORKFLOWS);
  const found = [];
  for (const [name, wf] of Object.entries(workflows)) {
    if (!triggersOf(workflows, name).some((t) => PULL_REQUEST.includes(t.event))) continue;
    for (const [id, job] of Object.entries(wf.jobs || {})) {
      const held = /\$\{\{[^}]*\bsecrets\./.test(JSON.stringify(job)) || job.environment;
      if (held) found.push(`${name} ${id}`);
    }
  }
  assert.deepEqual(found, []);
  // Signing and publishing are in jobs that only a nightly run or a run by hand starts.
  for (const [name, job] of [['images.yml', 'publish'], ['android.yml', 'build'], ['android.yml', 'publish'], ['android.yml', 'play']]) {
    assert.equal(workflows[name].jobs[job].environment, 'release', `${name} ${job}`);
    assert.deepEqual(triggersOf(workflows, name).map((t) => t.event).sort(), ['schedule', 'workflow_dispatch'], name);
  }
});

// Releases (#512): once a night or by hand, never on a merge; tests first; one image build for a new Android app.
const workflow = (name) => parseYaml(fs.readFileSync(path.join(WORKFLOWS, name), 'utf8'));

test('the images and the Android app are released nightly or by hand, never on a merge to main', () => {
  for (const name of ['images.yml', 'android.yml']) {
    const on = workflow(name).on;
    assert.deepEqual(Object.keys(on).sort(), ['schedule', 'workflow_dispatch'], name);
    assert.equal(on.schedule.length, 1, `${name}: once a night`);
  }
  const hour = (name) => Number(workflow(name).on.schedule[0].cron.split(' ')[1]);
  assert.ok(hour('android.yml') < hour('images.yml'), 'the Android release runs before the image build that carries it');
});

test('a nightly run that has nothing new does nothing; a run by hand always does', () => {
  for (const [name, gate] of [['images.yml', 'build'], ['android.yml', 'release']]) {
    const jobs = workflow(name).jobs;
    const plan = jobs.plan.steps.map((st) => st.run || '').join('\n');
    assert.match(plan, /\[ "\$EVENT" = schedule \] \|\| /, `${name}: only a nightly run may skip`);
    for (const [job, def] of Object.entries(jobs)) {
      if (job === 'plan') continue;
      const needs = [].concat(def.needs || []);
      // Every job hangs on the plan, directly or through a job that does.
      assert.ok(needs.length, `${name} ${job} needs a job`);
      if (needs.includes('plan')) assert.equal(def.if, `needs.plan.outputs.${gate} == 'true'`, `${name} ${job}`);
    }
  }
  const images = workflow('images.yml').jobs.plan.steps.map((st) => st.run || '').join('\n');
  assert.match(images, /--workflow images\.yml --branch main --status success/, 'since the last image published');
  assert.equal(workflow('images.yml').permissions.actions, 'read', 'which it may read in a private repository');
  assert.match(images, /':!android\/'/, 'an Android change counts once it is released');
  assert.match(images, /startswith\(\\"android-v\\"\)\) \| select\(\.createdAt > /, 'or a newer Android release');
});

// The tests and the builds run side by side (a build pushes only its own platform tags, which nothing installs);
// what is signed and published waits for both.
test('the image build tests the commit it builds; a failure publishes nothing', () => {
  const jobs = workflow('images.yml').jobs;
  assert.equal(jobs.test.uses, './.github/workflows/tests.yml');
  assert.deepEqual(jobs.test.with, { android: false });
  assert.ok(![].concat(jobs.build.needs).includes('test'), 'the build does not wait for the tests');
  assert.deepEqual([].concat(jobs.evidence.needs).sort(), ['build', 'test']);
  assert.equal(jobs.publish.needs, 'evidence');
  assert.doesNotMatch(jobs.evidence.if, /always\(\)|failure\(\)|cancelled\(\)/, 'a failed test stops the evidence');
  const tags = jobs.build.steps.find((st) => st.id === 'build').with.tags;
  assert.equal(tags, '${{ env.IMAGE }}:sha-${{ github.sha }}-${{ matrix.arch }}', 'the build pushes only its platform tag');
});

test('the Android release tests the commit it builds; a failure publishes nothing', () => {
  const jobs = workflow('android.yml').jobs;
  assert.deepEqual(jobs.test.with, { server: false });
  assert.ok(![].concat(jobs.build.needs).includes('test'), 'the build does not wait for the tests');
  assert.deepEqual([].concat(jobs.publish.needs).sort(), ['build', 'test']);
  assert.equal(jobs.publish.if, undefined, 'a failed test stops the release');
  assert.ok(!jobs.build.steps.some((st) => /gh release/.test(st.run || '')), 'only the publish job releases');
});

// A release is approved once: the approve job, on the release-approval environment, is the only gate; the release
// environment holds the secrets and has no reviewer, so no job that uses it waits again.
test('a release is approved once, in an approve job on release-approval, and no other job asks', () => {
  const jobs = workflow('android.yml').jobs;
  assert.equal(jobs.approve.environment, 'release-approval');
  assert.equal(jobs.approve.needs, 'plan');
  assert.equal(jobs.approve.if, jobs.test.if, 'approved only when the run releases');
  assert.deepEqual(JSON.stringify(jobs.approve).match(/secrets\./g), null, 'the approval holds no secret');
  assert.deepEqual([].concat(jobs.build.needs).sort(), ['approve', 'plan']);
  assert.ok(![].concat(jobs.test.needs).includes('approve'), 'the tests start at once, beside the approval');
  for (const [name, wf] of [['android.yml', workflow('android.yml')], ['ios-release.yml', workflow('ios-release.yml')], ['images.yml', workflow('images.yml')]]) {
    const gated = Object.entries(wf.jobs).filter(([, job]) => job.environment === 'release-approval').map(([id]) => id);
    assert.deepEqual(gated, name === 'images.yml' ? [] : ['approve'], name);
  }
});

// Image publishes are unattended by the owner's choice (nightly, by hand, or started by android.yml): the release
// environment has no reviewer and images.yml has no approve job, so only its main-only branch policy guards the key.
test('an image publish asks for no approval: it uses release and images.yml has no release-approval job', () => {
  const images = workflow('images.yml');
  assert.equal(images.jobs.publish.environment, 'release');
  assert.equal(JSON.stringify(images).includes('release-approval'), false);
  assert.equal(images.jobs.approve, undefined);
});

// Google Play (ADR 173): the same run builds the Play bundle and checks it; it goes to Play only after the tests.
test('the Android release builds the Play bundle and sends it to Play only after the tests', () => {
  const jobs = workflow('android.yml').jobs;
  const build = jobs.build.steps.map((st) => st.run || '').join('\n');
  assert.match(build, /\.\/gradlew assembleRelease bundlePlay /);
  assert.match(build, /REQUEST_INSTALL_PACKAGES REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/, 'the bundle asks for no permission Play restricts');
  assert.match(build, /keytool -printcert -jarfile "\$AAB"[^\n]*cc05ce8b/, 'signed with the release key, which Play knows as the upload key');
  assert.deepEqual([].concat(jobs.play.needs).sort(), ['build', 'test']);
  assert.equal(jobs.play.if, undefined, 'a failed test sends nothing to Play');
  const upload = jobs.play.steps.find((st) => /play-upload\.js/.test(st.run || ''));
  assert.match(upload.run, /\[ -z "\$PLAY_SERVICE_ACCOUNT_JSON" \]/, 'without the secret the bundle stays an artifact');
  assert.match(upload.run, / internal$/m, 'only the internal track: promoting stays a step in Play Console');
});

// "Re-run failed jobs" re-runs publish or play and not build: they take what the first attempt's build left, so
// the artifacts are named for the run, not the attempt; a build run again replaces them.
test('an Android run whose publish failed can be re-run from its failed jobs', () => {
  const jobs = workflow('android.yml').jobs;
  const uploads = jobs.build.steps.filter((st) => /^actions\/upload-artifact@/.test(st.uses || ''));
  const downloads = [...jobs.publish.steps, ...jobs.play.steps].filter((st) => /^actions\/download-artifact@/.test(st.uses || ''));
  for (const st of [...uploads, ...downloads]) assert.doesNotMatch(st.with.name, /run_attempt/, st.with.name);
  for (const st of uploads) assert.equal(st.with.overwrite, true, `${st.with.name}: a build run again replaces it`);
  assert.deepEqual(downloads.map((st) => st.with.name).sort(), uploads.map((st) => st.with.name).sort());
});

test('a nightly Android release starts no image build of its own; a run by hand starts one', () => {
  const step = workflow('android.yml').jobs.publish.steps.find((st) => /gh workflow run images\.yml/.test(st.run || ''));
  assert.equal(step.if, "github.event_name == 'workflow_dispatch'");
});

test('the image carries the Android app and no Mac app', () => {
  const images = parseYaml(fs.readFileSync(path.join(WORKFLOWS, 'images.yml'), 'utf8'));
  const runs = images.jobs.build.steps.map((s) => s.run || '').join('\n');
  assert.match(runs, /^fetch android-v android-app '\*\.apk'$/m);
  assert.doesNotMatch(runs, /mac-v|mac-app/);
});

// The Releases page of a public repository: its Latest is the newest desktop release, and the evidence of an image
// build is kept for the newest ten only.
test('the newest desktop release is the one marked Latest; no Android, updater or evidence release is', () => {
  const run = (name, job) => workflow(name).jobs[job].steps.map((st) => st.run || '').join('\n');
  const android = run('android.yml', 'publish');
  assert.match(android, /gh release create "android-v\$VERSION"/);
  assert.match(android, /--target "\$GITHUB_SHA" --latest=false$/m);
  assert.doesNotMatch(android, /--latest(?!=false)/);
  const desktop = run('desktop-release.yml', 'publish');
  assert.match(desktop, /gh release create "\$TAG"[^\n]*\\\n[^\n]*--target "\$GITHUB_SHA" --latest$/m, 'the versioned desktop release is Latest');
  assert.match(desktop, /gh release create desktop-latest [^\n]*--prerelease --latest=false/, 'desktop-latest, which the updater reads, is not');
  assert.doesNotMatch(desktop, /gh release (delete|edit desktop-latest [^\n]*--latest)/);
  const evidence = run('images.yml', 'evidence');
  assert.match(evidence, /gh release create "image-evidence-[^\n]*\\\n[^\n]*--prerelease --latest=false/);
});

test("nothing asks for GitHub's latest release: the image finds the newest android-v* release by its tag", () => {
  for (const name of fs.readdirSync(WORKFLOWS)) {
    const text = fs.readFileSync(path.join(WORKFLOWS, name), 'utf8');
    assert.doesNotMatch(text, /releases\/latest|gh release (view|download)\s+--/, `${name} must name its release`);
    assert.doesNotMatch(text, /gh release download\s+--/, `${name}: gh release download with no tag takes the Latest`);
  }
  const fetchStep = workflow('images.yml').jobs.build.steps.find((st) => /^fetch\(\)/m.test(st.run || '') || /fetch\(\) \{/.test(st.run || ''));
  assert.match(fetchStep.run, /startswith\(\\"\$1\\"\)\)\] \| sort_by\(\.createdAt\) \| last \| \.tagName/);
  assert.match(fetchStep.run, /gh release download "\$TAG"/);
});

test('only the newest ten image-evidence releases stay, pruned after the images are published and never failing the run', () => {
  const jobs = workflow('images.yml').jobs;
  const prune = jobs['prune-evidence'];
  assert.deepEqual([].concat(prune.needs).sort(), ['evidence', 'publish'], 'after the evidence is verified and the images are signed');
  assert.equal(prune.if, undefined, 'the default if: only a run that succeeded so far');
  assert.equal(prune.environment, undefined, 'no secret and no release environment');
  assert.deepEqual(prune.permissions, { contents: 'write' });
  const step = prune.steps.find((st) => /gh release delete/.test(st.run || ''));
  assert.equal(step['continue-on-error'], undefined);
  assert.match(step.run, /node deploy\/prune-releases\.js image-evidence- 10 "\$CURRENT"/);
  assert.match(step.run, /CURRENT="image-evidence-\$GITHUB_RUN_ID-\$GITHUB_RUN_ATTEMPT"/);
  assert.match(step.run, /gh release delete "\$TAG" [^\n]*--cleanup-tag --yes/);
  assert.equal((step.run.match(/gh release delete/g) || []).length, 1, 'one delete, of a tag the script picked');
  assert.match(step.run, /else echo "::warning::Could not delete/, 'a failed delete is logged, not fatal');
  assert.equal(workflow('images.yml').permissions.contents, 'read', 'the write permission is on this job alone');
  for (const [id, job] of Object.entries(jobs)) {
    if (id !== 'evidence' && id !== 'prune-evidence') assert.notEqual((job.permissions || {}).contents, 'write', id);
  }
});

// On GitHub's machines (#528) no disk outlives a job: what one job hands the next goes as a workflow artifact.
test('each image platform builds on its own kind of machine, and its scan evidence goes to the evidence job as an artifact', () => {
  const jobs = workflow('images.yml').jobs;
  const runners = Object.fromEntries(jobs.build.strategy.matrix.include.filter((m) => m.arch).map((m) => [m.arch, m.runner]));
  assert.deepEqual(runners, { amd64: 'ubuntu-latest', arm64: 'ubuntu-24.04-arm' });
  const text = fs.readFileSync(path.join(WORKFLOWS, 'images.yml'), 'utf8');
  assert.doesNotMatch(text, /_share|RUNNER_NAME/);
  const upload = jobs.build.steps.find((st) => /^actions\/upload-artifact@/.test(st.uses || ''));
  assert.ok(upload, 'the build uploads its scans');
  assert.equal(upload.with.name, 'security-${{ matrix.image }}-${{ matrix.arch }}-${{ github.sha }}-${{ github.run_attempt }}');
  const download = jobs.evidence.steps.find((st) => /^actions\/download-artifact@/.test(st.uses || ''));
  assert.ok(download, 'the evidence job downloads them');
  assert.equal(download.with.pattern, 'security-*-${{ github.sha }}-${{ github.run_attempt }}');
  assert.ok(jobs.build.steps.some((st) => /^actions\/cache@/.test(st.uses || '') && /trivy/.test(st.with.path)), "Trivy's database is cached");
});

// #534: a credential added by one layer and deleted by a later one is still in the image anyone can download.
test('every layer of both images is scanned for secrets before evidence, signing or publishing, and a finding stops the run', () => {
  const jobs = workflow('images.yml').jobs;
  assert.deepEqual(jobs.build.strategy.matrix.image, ['app', 'desktop']);
  const steps = jobs.build.steps;
  const scan = steps.find((st) => st.id === 'scan');
  assert.match(scan.run, /^\s*scan --scanners secret --secret-config \/secret\.yaml --exit-code 1 --format json --output \/out\/secrets\.json \|\| PASSED=false$/m);
  assert.match(scan.run, /-v "\$PWD\/deploy\/trivy-secret\.yaml:\/secret\.yaml:ro"/);
  assert.ok(scan.run.indexOf('[ "$PASSED" = true ]') < scan.run.indexOf('release-input.json'), 'no release record after a finding');
  const fixture = steps.findIndex((st) => st.run === 'sh deploy/test-layer-secret-scan.sh');
  assert.ok(fixture >= 0 && fixture < steps.indexOf(scan), 'the scanner is shown to catch a deleted lower layer first');
  const findings = steps.find((st) => /node deploy\/layer-secrets\.js security-artifacts\/secrets\.json/.test(st.run || ''));
  assert.match(findings.if, /always\(\)/, 'the log names the layer and file when the scan fails');
  assert.ok([].concat(jobs.evidence.needs).includes('build'));
});

test('iOS runs automatically on relevant main pushes and on demand, never from a pull request', () => {
  const workflows = readWorkflows(WORKFLOWS);
  const ios = workflows['ios.yml'];
  assert.deepEqual(triggersOf(workflows, 'ios.yml').map(({ event, via }) => [event, via]).sort(), [
    ['push', 'ios.yml'], ['workflow_dispatch', 'ios-release.yml'], ['workflow_dispatch', 'ios.yml'],
  ]);
  assert.deepEqual(ios.on.push.branches, ['main']);
  for (const input of ['ios/**', 'android/shared/**', 'scripts/ios-archive.sh', '.github/workflows/ios.yml']) {
    assert.ok(ios.on.push.paths.includes(input), input);
  }
  // The required changes check still runs on Linux for pull requests.
  assert.ok('pull_request' in workflows['tests.yml'].on);
  assert.equal(workflows['tests.yml'].jobs.changes['runs-on'], 'ubuntu-latest');
});

test('a main push supersedes the same iOS job, leaving other builds and TestFlight alone', () => {
  const ios = workflow('ios.yml');
  assert.equal(ios.concurrency, undefined, 'a simulator-only push must not cancel an archive');
  const groups = new Set();
  for (const job of [ios.jobs.app, ios.jobs.framework, ios.jobs['release-build']]) {
    const { group, 'cancel-in-progress': cancel } = job.concurrency;
    assert.equal(cancel, true);
    const key = (event_name, run_id) => group.replace(/\$\{\{(.*?)\}\}/g, (_, expr) => {
      const [value] = evaluate(expr.trim(), { github: { event_name, run_id } });
      return value;
    });
    const main = key('push', '1');
    assert.equal(key('push', '2'), main);
    groups.add(main);
    // TestFlight calls the workflow from its own manual run.
    groups.add(key('workflow_dispatch', '3'));
    groups.add(key('workflow_dispatch', '4'));
  }
  assert.equal(groups.size, 9, 'each job has its own main group and two independent manual runs');
});

// A Mac runs only the desktop app's Tauri builds and their signing (ADR 137) and the iOS app with the Android app's
// shared data layer (ADR 242), never the stopped native Mac app.
test("the Android release builds on GitHub's machines, and no workflow builds or tests the Mac app (ADR 031)", () => {
  assert.equal(workflow('android.yml').jobs.build['runs-on'], 'ubuntu-latest');
  const tests = workflow('tests.yml').jobs;
  assert.equal(tests.mac, undefined);
  assert.equal(tests.changes.outputs.mac, undefined);
  // The iOS app (ADR 242): the shared data layer tested in the simulator, then the app from ios/ by make ios. Unsigned.
  const ios = workflow('ios.yml').jobs.app;
  const runs = ios.steps.filter((st) => st.run).map((st) => st.run).join('\n');
  assert.match(runs, /\.\/gradlew :shared:compileKotlinIosArm64 :shared:iosSimulatorArm64Test :shared:assembleBotdotSharedDebugXCFramework /);
  assert.match(runs, /^make ios$/m);
  // Speed (2026-11-15, #2666): one Gradle run links the Debug framework make ios uses and runs the shared tests,
  // and only a run on main writes the Kotlin/Native cache.
  const names = ios.steps.map((st) => st.name || st.uses);
  // The simulator boots after them: beside a booting one a shared test ran out of its minute (#2670).
  const order = ['XcodeGen', 'Pick the simulator', 'Shared data layer in the simulator', 'Boot the simulator', 'Build and test the app'];
  assert.deepEqual(names.filter((name) => order.includes(name)), order);
  const boots = ios.steps.filter((st) => /simctl boot /.test(st.run || '')).map((st) => st.name);
  assert.deepEqual(boots, ['Boot the simulator'], 'nothing boots it earlier');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'Makefile'), 'utf8'), /:shared:assembleBotdotSharedDebugXCFramework/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'ios', 'project.yml'), 'utf8'), /XCFrameworks\/debug\/BotdotShared\.xcframework/);
  assert.match(ios.steps.find((st) => st.name === 'Save Kotlin/Native').if, /^github\.event_name == 'push' &&/);
  assert.doesNotMatch(runs, /make mac-|working-directory: macos|codesign|CODE_SIGN_IDENTITY=[^"]/, 'nothing is signed');
  assert.equal(fs.readFileSync(path.join(WORKFLOWS, 'ios.yml'), 'utf8').includes('secrets.'), false, 'no secret');
  for (const name of fs.readdirSync(WORKFLOWS)) {
    if (name === 'ios.yml' || name === 'ios-release.yml') continue;
    const text = fs.readFileSync(path.join(WORKFLOWS, name), 'utf8');
    assert.doesNotMatch(text, /make mac-|xcodebuild|swift (build|test)|working-directory: macos/, name);
    // The desktop app's Mac builds, and the release job that signs them with the Developer ID (#2447).
    if (name !== 'desktop.yml' && name !== 'desktop-release.yml') assert.doesNotMatch(text, /runs-on: macos|\bmacos-(latest|\d)/, name);
  }
});

// App Store Connect takes only builds made with the iOS 27 SDK from April 2027 (#2376): every iOS job on a Mac runs on
// GitHub's image with Xcode 27 and selects its newest Xcode 27+ before anything runs simctl or xcodebuild.
test('the iOS jobs build with the newest Xcode 27 or later, and fail without one', () => {
  const jobs = [['ios.yml', 'app'], ['ios.yml', 'framework'], ['ios.yml', 'release-build'], ['ios-release.yml', 'release']];
  for (const [file, id] of jobs) {
    const job = workflow(file).jobs[id];
    assert.equal(job['runs-on'], 'xcode-27', `${file} ${id}`);
    assert.equal(job.steps[0].uses.split('@')[0], 'actions/checkout', `${file} ${id}`);
    assert.equal(job.steps[1].uses, './.github/actions/xcode27', `${file} ${id}: Xcode is selected first`);
  }
  const action = fs.readFileSync(path.join(__dirname, '..', '.github', 'actions', 'xcode27', 'action.yml'), 'utf8');
  assert.match(action, /-ge 27/);
  assert.match(action, /\*\[Bb\]eta\* \]\] && continue/, 'no beta');
  assert.match(action, /if \[ -z "\$best" \]; then[\s\S]*No Xcode 27 or later[\s\S]*exit 1/);
  assert.match(action, /sudo xcode-select -s "\$best\/Contents\/Developer"/);
  assert.match(action, /^\s*xcodebuild -version$/m);
});

// The selection itself, on a made-up /Applications as the xcode-27 image lays it out (2026-12-16), under the shell
// GitHub runs a step with (bash -eo pipefail): the newest non-beta 27+, through a symlink-free path, else the error.
test('the Xcode step picks the newest Xcode 27 that is no beta, and says so when there is none', { skip: process.platform === 'darwin' ? false : 'macOS only: PlistBuddy reads the version' }, () => {
  const { execFileSync, spawnSync } = require('child_process');
  const os = require('os');
  const action = parseYaml(fs.readFileSync(path.join(__dirname, '..', '.github', 'actions', 'xcode27', 'action.yml'), 'utf8'));
  const step = action.runs.steps[0].run;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xcode27-'));
  const make = (name, version) => {
    fs.mkdirSync(path.join(dir, name, 'Contents'), { recursive: true });
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :CFBundleShortVersionString string ${version}`, path.join(dir, name, 'Contents', 'Info.plist')]);
  };
  // Up to the xcode-select: the rest needs sudo. The selected app is the last line it prints.
  const run = () => spawnSync('bash', ['-eo', 'pipefail', '-c', `${step.split('sudo xcode-select')[0].replaceAll('/Applications/', `${dir}/`)}echo "$best"`], { encoding: 'utf8' });
  try {
    make('Xcode_26.6.app', '26.6');
    let r = run();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /No Xcode 27 or later on this runner image[^\n]*Xcode_26\.6\.app/);
    for (const [name, v] of [['Xcode_27.1.app', '27.1'], ['Xcode_27.2.app', '27.2'], ['Xcode_27.3_Release_Candidate.app', '27.3'], ['Xcode_27.10_beta.app', '27.10'], ['Xcode_27.4_Beta.app', '27.4']]) make(name, v);
    fs.symlinkSync(path.join(dir, 'Xcode_27.1.app'), path.join(dir, 'Xcode.app'));
    fs.symlinkSync(path.join(dir, 'Xcode_27.3_Release_Candidate.app'), path.join(dir, 'Xcode_27.3.app'));
    r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), path.join(dir, 'Xcode_27.3_Release_Candidate.app'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The iOS app to TestFlight (#1365, #1409): only by hand on main, after ios.yml's tests of the commit, and the App Store
// Connect key only in the release environment's job, which archives the Release build that ios.yml checks unsigned.
test('the iOS app is released to TestFlight only by hand, after its tests, with the key only in the release environment', () => {
  const wf = workflow('ios-release.yml');
  assert.deepEqual(Object.keys(wf.on), ['workflow_dispatch']);
  assert.deepEqual(wf.permissions, { contents: 'read' });
  const { plan, test: tests, release } = wf.jobs;
  assert.match(plan.steps.map((st) => st.run || '').join('\n'), /\[ "\$GITHUB_REF" = refs\/heads\/main \]/);
  assert.equal(tests.uses, './.github/workflows/ios.yml');
  assert.deepEqual(tests.with, { archive: 'no' });
  assert.deepEqual([].concat(release.needs).sort(), ['approve', 'plan', 'test']);
  assert.equal(wf.jobs.approve.environment, 'release-approval', 'the one approval of the release');
  assert.equal(release.if, undefined, 'a failed test uploads nothing');
  assert.equal(release.environment, 'release');
  assert.equal(release['runs-on'], 'xcode-27');
  for (const [id, job] of Object.entries(wf.jobs)) {
    if (id !== 'release') assert.doesNotMatch(JSON.stringify(job), /secrets\./, id);
  }
  const archive = release.steps.find((st) => st.id === 'archive');
  assert.match(archive.run, /^\s*scripts\/ios-archive\.sh --upload --prebuilt-framework$/m);
  // Signed by hand (the team has no devices for automatic signing's development profiles): the Apple Distribution
  // certificate in a keychain of the run with a random password, made before the archive and deleted after it.
  const names = release.steps.map((st) => st.name || st.uses);
  const cert = release.steps.find((st) => st.name === 'Distribution certificate');
  assert.ok(names.indexOf('Distribution certificate') < names.indexOf('Archive and upload'));
  assert.equal(cert.env.P12, '${{ secrets.IOS_DISTRIBUTION_P12 }}');
  assert.equal(cert.env.P12_PASSWORD, '${{ secrets.IOS_DISTRIBUTION_P12_PASSWORD }}');
  assert.match(cert.run, /\[ -z "\$APP_STORE_CONNECT_KEY" \][^\n]*exit 0/, 'without the key nothing is signed');
  assert.match(cert.run, /is missing[^\n]*exit 1/, 'the key without the certificate fails');
  assert.match(cert.run, /KEYCHAIN_PASSWORD="\$\(openssl rand -hex 24\)"/);
  assert.match(cert.run, /rm -f "\$RUNNER_TEMP\/ios-distribution\.p12"/);
  assert.match(cert.run, /echo "IOS_KEYCHAIN=\$KEYCHAIN" >> "\$GITHUB_ENV"/);
  const forget = release.steps.find((st) => st.name === 'Forget the distribution certificate');
  assert.ok(names.indexOf('Forget the distribution certificate') > names.indexOf('Archive and upload'));
  assert.equal(forget.if, "always() && env.IOS_KEYCHAIN != ''");
  assert.match(forget.run, /security delete-keychain "\$IOS_KEYCHAIN"/);
  assert.match(archive.run, /\[ -z "\$APP_STORE_CONNECT_KEY" \][\s\S]*scripts\/ios-archive\.sh --unsigned --prebuilt-framework\n[\s\S]*exit 0/, 'without the key nothing is uploaded');
  assert.equal(archive.env.IOS_BUILD, '${{ github.run_number }}', 'a build number that only grows');
  assert.equal(release.steps.find((st) => st.name === 'Tag the commit').if, "steps.archive.outputs.uploaded == 'true'");
  // ios.yml: callable, and its unsigned Release archive holds no secret.
  const ios = workflow('ios.yml');
  assert.deepEqual(ios.on.workflow_call.inputs.archive, { type: 'string', default: 'yes' });
  const build = ios.jobs['release-build'];
  assert.equal(build.if, "needs.changes.outputs.archive == 'true'");
  assert.match(build.steps.map((st) => st.run || '').join('\n'), /scripts\/ios-archive\.sh --unsigned --prebuilt-framework$/m);
  assert.match(ios.jobs.changes.steps.find((st) => st.id === 'which').run, /if \[ "\$ARCHIVE" = no \]; then A=false/);
});

// #2666: the slow Release framework is built beside the tests by a job without secrets, and both jobs that archive take
// it from the same run, so a run of ios.yml on a branch tests the way a release goes.
test('the Release framework is built once beside the tests and handed to the job that archives', () => {
  const ios = workflow('ios.yml').jobs;
  const { framework } = ios;
  assert.deepEqual([].concat(framework.needs), ['changes'], 'beside the tests, not after them');
  assert.equal(framework.if, "needs.changes.outputs.framework == 'true'");
  assert.match(framework.steps.map((st) => st.run || '').join('\n'), /\.\/gradlew :shared:assembleBotdotSharedReleaseXCFramework /);
  const folder = 'android/shared/build/XCFrameworks/release/BotdotShared.xcframework';
  const upload = framework.steps.find((st) => /^actions\/upload-artifact@/.test(st.uses || '')).with;
  assert.equal(upload.path, folder);
  assert.equal(upload['if-no-files-found'], 'error');
  assert.deepEqual([].concat(ios['release-build'].needs).sort(), ['changes', 'framework']);
  for (const job of [ios['release-build'], workflow('ios-release.yml').jobs.release]) {
    const at = job.steps.findIndex((st) => /^actions\/download-artifact@/.test(st.uses || ''));
    assert.deepEqual(job.steps[at].with, { name: upload.name, path: folder }, 'from this run, where the archive links it');
    assert.ok(at < job.steps.findIndex((st) => /ios-archive\.sh/.test(st.run || '')));
    assert.doesNotMatch(JSON.stringify(job.steps), /jdk21|gradle|konan/i, 'no toolchain the archive does not use');
  }
  // The Release framework leaves out the simulator; the Debug one, which make ios links, keeps both.
  const gradle = fs.readFileSync(path.join(__dirname, '..', 'android', 'shared', 'build.gradle.kts'), 'utf8');
  assert.match(gradle, /if \(target == device \|\| buildType == NativeBuildType\.DEBUG\) xcf\.add\(this\)/);
});

// The step itself, in a small repository: which builds want an archive, and which only its framework.
test('ios.yml builds the Release framework for its own archive or its caller\'s, not for a simulator-only push', () => {
  const { execFileSync } = require('child_process');
  const os = require('os');
  const { outputs, steps } = workflow('ios.yml').jobs.changes;
  assert.deepEqual(outputs, { archive: '${{ steps.which.outputs.archive }}', framework: '${{ steps.which.outputs.framework }}' });
  const script = steps.find((st) => st.id === 'which').run;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-changes-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: dir });
  const out = `${dir}.out`;
  const which = (EVENT, ARCHIVE) => {
    fs.writeFileSync(out, '');
    execFileSync('bash', ['-eo', 'pipefail', '-c', script], { cwd: dir, env: { ...process.env, EVENT, ARCHIVE, GITHUB_OUTPUT: out } });
    return fs.readFileSync(out, 'utf8').trim().split('\n');
  };
  const change = (file) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), 'x');
    git('add', '.');
    git('commit', '-qm', file);
  };
  try {
    git('init', '-q');
    change('README.md');
    change('ios/BotDot/App.swift');
    assert.deepEqual(which('push', ''), ['archive=false', 'framework=false'], 'a simulator-only push');
    assert.deepEqual(which('workflow_dispatch', ''), ['archive=true', 'framework=true'], 'by hand');
    assert.deepEqual(which('workflow_dispatch', 'no'), ['archive=false', 'framework=true'], 'called by ios-release.yml');
    change('scripts/ios-archive.sh');
    assert.deepEqual(which('push', ''), ['archive=true', 'framework=true'], 'a push that changes the archive');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(out, { force: true });
  }
});

test('ios-archive.sh archives the Release build with the Release framework, and signs by hand only with --upload or --export', () => {
  const { spawnSync } = require('child_process');
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-archive-'));
  // A copy of the script beside the real project.yml, and stand-ins for Gradle, XcodeGen and xcodebuild that log.
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.mkdirSync(path.join(dir, 'android'));
  fs.mkdirSync(path.join(dir, 'ios'));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.copyFileSync(path.join(__dirname, '..', 'scripts', 'ios-archive.sh'), path.join(dir, 'scripts', 'ios-archive.sh'));
  fs.copyFileSync(path.join(__dirname, '..', 'ios', 'project.yml'), path.join(dir, 'ios', 'project.yml'));
  const log = path.join(dir, 'log');
  for (const tool of ['gradlew', 'xcodegen', 'xcodebuild']) {
    fs.writeFileSync(path.join(dir, 'bin', tool), `#!/usr/bin/env bash\necho "${tool} $*" >> ${JSON.stringify(log)}\n`, { mode: 0o755 });
  }
  // xcodebuild archive leaves the app and its extensions with the versions it was given (#2456), but the widget's
  // build is WIDGET_BUILD when set, as an Info.plist that names its own would; PlistBuddy reads them back.
  fs.appendFileSync(path.join(dir, 'bin', 'xcodebuild'), `[ "$1" = archive ] || exit 0
for a in "$@"; do case "$prev" in -archivePath) ARCHIVE="$a" ;; esac; case "$a" in MARKETING_VERSION=*) V="\${a#*=}" ;; CURRENT_PROJECT_VERSION=*) B="\${a#*=}" ;; esac; prev="$a"; done
APP="$ARCHIVE/Products/Applications/BotDot.app"
for BUNDLE in "$APP" "$APP/PlugIns/BotDotNotify.appex" "$APP/PlugIns/BotDotShare.appex" "$APP/PlugIns/BotDotWidget.appex"; do
  BB="$B"; case "$BUNDLE" in *Widget*) BB="\${WIDGET_BUILD:-$B}" ;; esac
  mkdir -p "$BUNDLE"
  printf '<plist><dict><key>CFBundleShortVersionString</key><string>%s</string><key>CFBundleVersion</key><string>%s</string></dict></plist>\\n' "$V" "$BB" > "$BUNDLE/Info.plist"
done
`);
  fs.writeFileSync(path.join(dir, 'bin', 'PlistBuddy'), `#!/usr/bin/env bash
KEY="\${2#Print :}"
sed -n "s#.*<key>$KEY</key><string>\\([^<]*\\)</string>.*#\\1#p" "$3"
`, { mode: 0o755 });
  // The keychain holds a development identity and this team's distribution one; the profiles come from a stand-in.
  const sha1 = '0123456789ABCDEF0123456789ABCDEF01234567';
  fs.writeFileSync(path.join(dir, 'bin', 'security'), `#!/usr/bin/env bash
echo '  1) FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF "Apple Development: Someone (TEAM123)"'
echo '  2) ${sha1} "Apple Distribution: Some One (TEAM123)"'
echo '     2 valid identities found'
`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'scripts', 'ios-profiles.js'), `require('fs').appendFileSync(${JSON.stringify(log)}, 'ios-profiles ' + process.argv.slice(2).join(' ') + '\\n');
console.log('BotDot app.botdot uuid-app'); console.log('BotDotNotify app.botdot.notify uuid-notify'); console.log('BotDotShare app.botdot.share uuid-share'); console.log('BotDotWidget app.botdot.widget uuid-widget');
`);
  fs.writeFileSync(path.join(dir, 'AuthKey.p8'), 'not a key');
  fs.writeFileSync(path.join(dir, 'dist.keychain-db'), '');
  const script = path.join(dir, 'scripts', 'ios-archive.sh');
  const env = { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, IOS_ARCHIVE_GRADLEW: 'gradlew', IOS_ARCHIVE_PLISTBUDDY: path.join(dir, 'bin', 'PlistBuddy'), IOS_VERSION: '1.0', IOS_BUILD: '7' };
  const run = (args, extra = {}) => { fs.rmSync(log, { force: true }); return spawnSync('bash', [script, ...args], { env: { ...env, ...extra }, encoding: 'utf8' }); };
  const lines = () => fs.readFileSync(log, 'utf8').trim().split('\n');

  let r = run(['--unsigned']);
  assert.equal(r.status, 0, r.stderr);
  let [gradle, gen, archive, ...rest] = lines();
  assert.equal(gradle, 'gradlew :shared:assembleBotdotSharedReleaseXCFramework --console=plain');
  assert.equal(gen, 'xcodegen generate --spec project-release.yml --quiet');
  assert.match(archive, /^xcodebuild archive -project BotDot\.xcodeproj -scheme BotDot -configuration Release -destination generic\/platform=iOS /);
  assert.match(archive, / MARKETING_VERSION=1\.0 CURRENT_PROJECT_VERSION=7 CODE_SIGNING_ALLOWED=NO /);
  assert.doesNotMatch(archive, /-authenticationKey|allowProvisioningUpdates/);
  assert.deepEqual(rest, [], 'nothing exported or uploaded');
  const spec = fs.readFileSync(path.join(dir, 'ios', 'project-release.yml'), 'utf8');
  assert.equal(spec.match(/XCFrameworks\/release\/BotdotShared\.xcframework/g).length, 3, 'the app, the share extension and the widget');
  assert.doesNotMatch(spec, /XCFrameworks\/debug|CODE_SIGNING_ALLOWED\[sdk=iphoneos/);
  // An App Store profile carries the production push service; the simulator's project.yml keeps development.
  assert.match(spec, /^ {8}aps-environment: production$/m);
  assert.doesNotMatch(spec, /aps-environment: development/);
  assert.match(fs.readFileSync(path.join(dir, 'ios', 'project.yml'), 'utf8'), /aps-environment: development/);
  // An extension the archive left at another build stops the script (#2456).
  r = run(['--unsigned'], { WIDGET_BUILD: '1' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /BotDotWidget\.appex is 1\.0 \(1\), not 1\.0 \(7\)/);
  assert.doesNotMatch(r.stderr, /BotDot\.app is|BotDotNotify|BotDotShare/, 'only the one that differs');
  assert.doesNotMatch(r.stdout, /archive is built/);

  // A framework built before (#2666): none is an error before anything runs, and with one Gradle does not run.
  const framework = path.join(dir, 'android', 'shared', 'build', 'XCFrameworks', 'release', 'BotdotShared.xcframework');
  const missing = (file) => {
    r = run(['--unsigned', '--prebuilt-framework']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /No built Release framework: /);
    assert.ok(r.stderr.includes(path.join('BotdotShared.xcframework', file)), r.stderr);
    assert.equal(fs.existsSync(log), false, 'nothing ran');
  };
  missing('Info.plist');
  fs.mkdirSync(path.join(framework, 'ios-arm64', 'BotdotShared.framework'), { recursive: true });
  fs.writeFileSync(path.join(framework, 'Info.plist'), '');
  missing('ios-arm64/BotdotShared.framework/BotdotShared');
  fs.writeFileSync(path.join(framework, 'ios-arm64', 'BotdotShared.framework', 'BotdotShared'), '');
  r = run(['--unsigned', '--prebuilt-framework']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(lines().map((l) => l.split(' ').slice(0, 2).join(' ')), ['xcodegen generate', 'xcodebuild archive']);

  const profilesDir = path.join(dir, 'profiles');
  const signing = { APPLE_TEAM_ID: 'TEAM123', ASC_KEY_ID: 'KEY123', ASC_ISSUER_ID: 'issuer', ASC_KEY_PATH: path.join(dir, 'AuthKey.p8'), IOS_KEYCHAIN: path.join(dir, 'dist.keychain-db'), IOS_PROFILES_DIR: profilesDir };
  for (const [mode, destination] of [['--upload', 'upload'], ['--export', 'export']]) {
    r = run([mode], signing);
    assert.equal(r.status, 0, r.stderr);
    let profiles;
    [, gen, profiles, archive, ...rest] = lines();
    assert.equal(profiles, `ios-profiles profiles ${path.join(dir, 'ios', 'project-release.yml')} ${sha1} ${profilesDir}`, 'the distribution identity\'s certificate');
    assert.doesNotMatch(archive, /-authenticationKey|allowProvisioningUpdates/, 'signed by hand: nothing to fetch');
    assert.match(archive, / CODE_SIGNING_ALLOWED=YES CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM=TEAM123 CODE_SIGN_IDENTITY=0123456789ABCDEF0123456789ABCDEF01234567 OTHER_CODE_SIGN_FLAGS=--keychain \S+dist\.keychain-db /);
    assert.match(archive, / PROVISIONING_PROFILE_SPECIFIER=\$\(BOTDOT_PROFILE_\$\(TARGET_NAME\)\) BOTDOT_PROFILE_BotDot=uuid-app BOTDOT_PROFILE_BotDotNotify=uuid-notify BOTDOT_PROFILE_BotDotShare=uuid-share BOTDOT_PROFILE_BotDotWidget=uuid-widget$/);
    assert.equal(rest.length, 1);
    assert.match(rest[0], /^xcodebuild -exportArchive .* -exportOptionsPlist \S+ExportOptions\.plist .*-authenticationKeyID KEY123/);
    const options = fs.readFileSync(path.join(dir, 'ios', 'build', 'release', 'ExportOptions.plist'), 'utf8');
    assert.match(options, /<key>method<\/key><string>app-store-connect<\/string>/);
    assert.match(options, new RegExp(`<key>destination</key><string>${destination}</string>`));
    assert.match(options, /<key>teamID<\/key><string>TEAM123<\/string>/);
    assert.match(options, /<key>signingStyle<\/key><string>manual<\/string>/);
    assert.match(options, /<key>signingCertificate<\/key><string>0123456789ABCDEF0123456789ABCDEF01234567<\/string>/);
    assert.match(options, /<key>provisioningProfiles<\/key>\s*<dict>\s*<key>app\.botdot<\/key><string>uuid-app<\/string>\s*<key>app\.botdot\.notify<\/key><string>uuid-notify<\/string>\s*<key>app\.botdot\.share<\/key><string>uuid-share<\/string>\s*<key>app\.botdot\.widget<\/key><string>uuid-widget<\/string>\s*<\/dict>/);
  }

  // With --upload too, before anything is exported or uploaded.
  r = run(['--upload'], { ...signing, WIDGET_BUILD: '1' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /BotDotWidget\.appex is 1\.0 \(1\), not 1\.0 \(7\)/);
  assert.ok(lines().some((l) => l.startsWith('xcodebuild archive')));
  assert.ok(!lines().some((l) => l.includes('-exportArchive')), 'nothing exported');

  // A keychain named from the caller's folder reaches codesign, which runs in ios/, as an absolute path.
  fs.rmSync(log, { force: true });
  r = spawnSync('bash', [script, '--export'], { cwd: dir, env: { ...env, ...signing, IOS_KEYCHAIN: 'dist.keychain-db' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const keychain = lines().find((l) => l.startsWith('xcodebuild archive')).match(/ OTHER_CODE_SIGN_FLAGS=--keychain (\S+) /)[1];
  assert.ok(path.isAbsolute(keychain));
  assert.equal(fs.realpathSync(keychain), fs.realpathSync(path.join(dir, 'dist.keychain-db')));

  // What it refuses, before building anything.
  for (const [args, extra, why] of [
    [['--upload'], { ...signing, ASC_KEY_ID: '' }, /ASC_KEY_ID is missing/],
    [['--export'], { ...signing, IOS_KEYCHAIN: '' }, /IOS_KEYCHAIN is missing/],
    [['--export'], { ...signing, IOS_KEYCHAIN: 'no.keychain-db' }, /No keychain at IOS_KEYCHAIN/],
    [['--upload'], { ...signing, ASC_KEY_PATH: path.join(dir, 'none.p8') }, /No key file/],
    [['--upload'], { ...signing, APPLE_TEAM_ID: 'OTHER' }, /no Apple Distribution identity of team OTHER/],
    [['--unsigned'], { IOS_VERSION: 'v1' }, /Not a version/],
    [['--unsigned'], { IOS_BUILD: '0' }, /Not a build number/],
    [[], {}, /usage/],
    [['--unsigned', '--prebuilt'], {}, /usage/],
  ]) {
    r = run(args, extra);
    assert.equal(r.status, 2, String(why));
    assert.match(r.stderr, why);
    assert.equal(fs.existsSync(log), false, 'nothing ran');
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

// #306: Claude Code is bumped by hand in the Dockerfile; no workflow opens bump pull requests.
test('no workflow bumps Claude Code', () => {
  assert.ok(!fs.existsSync(path.join(WORKFLOWS, 'claude-code-bump.yml')));
  for (const name of fs.readdirSync(WORKFLOWS)) {
    assert.doesNotMatch(fs.readFileSync(path.join(WORKFLOWS, name), 'utf8'), /dist-tags\.latest|bump\/claude-code/, name);
  }
});

// Build all: one click starts the four release workflows as runs by hand, so each keeps its version, tests and
// publishing; it holds no secret and never builds anything itself.
test('Build all starts the Android, image, desktop and iOS releases as their own runs and follows them', () => {
  const wf = workflow('build-all.yml');
  assert.deepEqual(Object.keys(wf.on), ['workflow_dispatch']);
  assert.doesNotMatch(JSON.stringify(wf), /secrets\.|environment/);
  const runs = (job) => wf.jobs[job].steps.map((st) => st.run || '').join('\n');
  assert.match(runs('android'), /build-all\.sh start android\.yml/);
  assert.match(runs('desktop'), /build-all\.sh start desktop-release\.yml/);
  assert.match(runs('ios'), /build-all\.sh start ios-release\.yml/);
  assert.equal(wf.jobs.images.needs, 'android', 'the image carries the newest released app');
  assert.match(wf.jobs.images.if, /!cancelled\(\)/, 'the images are built when Android fails');
  assert.match(runs('images'), /build-all\.sh find images\.yml/, 'it follows the build the Android run started');
  assert.equal(wf.jobs.desktop.needs, undefined, 'the desktop app builds beside them');
  assert.equal(wf.jobs.ios.needs, undefined, 'and so does the iOS app');
  // Build all starts each release with no inputs, so every input of one needs a default.
  for (const file of ['android.yml', 'images.yml', 'desktop-release.yml', 'ios-release.yml']) {
    for (const [name, input] of Object.entries(workflow(file).on.workflow_dispatch?.inputs || {})) {
      assert.ok(!input.required || input.default, `${file}: the input ${name} has a default`);
    }
  }
  for (const job of Object.values(wf.jobs)) assert.match(job.if, /github\.ref == 'refs\/heads\/main'/);
  // What it relies on: a run of Android by hand starts the image build itself.
  const step = workflow('android.yml').jobs.publish.steps.find((st) => /gh workflow run images\.yml/.test(st.run || ''));
  assert.equal(step.if, "github.event_name == 'workflow_dispatch'");
});

test('build-all.sh finds the run it started and fails when it failed', () => {
  const { execFileSync, spawnSync } = require('child_process');
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-all-'));
  const log = path.join(dir, 'log');
  // A fake gh: a run list answers the run once it was started; a run view says how it ended.
  fs.writeFileSync(path.join(dir, 'gh'), [
    '#!/usr/bin/env bash',
    `echo "$*" >> ${JSON.stringify(log)}`,
    'case "$1 $2" in',
    `  "workflow run") touch ${JSON.stringify(path.join(dir, 'started'))} ;;`,
    `  "run list") [ -e ${JSON.stringify(path.join(dir, 'started'))} ] && echo 42 ;;`,
    '  "run view") [ "$3" = 42 ] && echo "completed success" || echo "completed failure" ;;',
    'esac',
    'exit 0',
  ].join('\n'), { mode: 0o755 });
  const script = path.join(__dirname, '..', 'deploy', 'build-all.sh');
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', BUILD_ALL_POLL: '0', BUILD_ALL_TRIES: '3', GITHUB_STEP_SUMMARY: path.join(dir, 'summary') };
  assert.equal(execFileSync(script, ['find', 'images.yml', '2026-01-01T00:00:00Z'], { env, encoding: 'utf8' }), '');
  assert.equal(execFileSync(script, ['start', 'android.yml'], { env, encoding: 'utf8' }).trim(), '42');
  assert.match(fs.readFileSync(log, 'utf8'), /^workflow run android\.yml --repo o\/r --ref main$/m);
  execFileSync(script, ['wait', '42', 'Android'], { env, stdio: 'pipe' });
  assert.equal(spawnSync(script, ['wait', '7', 'Images'], { env }).status, 1, 'a failed run fails the job');
  assert.equal(spawnSync(script, ['wait', '', 'Desktop'], { env }).status, 1, 'no run fails the job');
  assert.equal(fs.readFileSync(path.join(dir, 'summary'), 'utf8'),
    '- Android: [success](https://github.com/o/r/actions/runs/42)\n- Images: [failure](https://github.com/o/r/actions/runs/7)\n');
  fs.rmSync(dir, { recursive: true, force: true });
});

// A 502 from GitHub's API after 46 minutes of waiting once ended a whole Build all, though the run it followed was fine.
test('build-all.sh looks again when the GitHub API fails, and gives up only after many failures in a row', () => {
  const { spawnSync } = require('child_process');
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-all-api-'));
  const count = path.join(dir, 'count');
  // A fake gh whose first FAIL_FIRST calls fail like a 502 (all of them when it is "always"), then answers.
  fs.writeFileSync(path.join(dir, 'gh'), [
    '#!/usr/bin/env bash',
    '[ "$1 $2" = "workflow run" ] && exit 0',
    `n=$(( $(cat ${JSON.stringify(count)} 2>/dev/null || echo 0) + 1 )); echo "$n" > ${JSON.stringify(count)}`,
    '{ [ "$FAIL_FIRST" = always ] || [ "$n" -le "${FAIL_FIRST:-0}" ]; } && { echo "failed to get run: HTTP 502: Server Error" >&2; exit 1; }',
    'case "$1 $2" in',
    '  "run list") echo 42 ;;',
    '  "run view") case "$*" in *createdAt*) echo 2026-01-01T00:00:00Z ;; *) echo "completed success" ;; esac ;;',
    'esac',
  ].join('\n'), { mode: 0o755 });
  const script = path.join(__dirname, '..', 'deploy', 'build-all.sh');
  const base = { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', BUILD_ALL_POLL: '0', BUILD_ALL_API_TRIES: '4', GITHUB_STEP_SUMMARY: path.join(dir, 'summary') };
  const calls = () => Number(fs.readFileSync(count, 'utf8'));
  const run = (failFirst, args) => { fs.rmSync(count, { force: true }); return spawnSync(script, args, { env: { ...base, FAIL_FIRST: failFirst }, encoding: 'utf8' }); };

  // Following a run: a few failed looks in a row are told and passed over.
  let r = run('3', ['wait', '42', 'Images']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(calls(), 4);
  assert.match(r.stderr, /looking at run 42 failed \(3 of 4\), trying again/);
  assert.equal(run('4', ['wait', '42', 'Images']).status, 1, 'four failures in a row give up');
  assert.equal(calls(), 4, 'and it stops looking');
  r = run('always', ['wait', '42', 'Images']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /failed 4 times in a row, giving up/);
  assert.equal(calls(), 4);

  // Finding a run: a failed look is "could not look" (exit 3), never "none" (exit 0, empty).
  r = run('2', ['find', 'images.yml', '2026-01-01T00:00:00Z']);
  assert.equal(r.status, 3, r.stderr);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /looking for a run of images\.yml failed/);
  assert.equal(run('0', ['find', 'images.yml', '2026-01-01T00:00:00Z']).stdout.trim(), '42');
  // Starting a run: failed looks for it count as not found yet, and the run is found once the API answers.
  r = run('2', ['start', 'android.yml']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '42');
  r = run('always', ['start', 'android.yml']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /android\.yml was started but no run of it showed up/);

  // The time the Build all run began, for finding the run its Android run started.
  assert.equal(run('2', ['created', '9']).stdout.trim(), '2026-01-01T00:00:00Z');
  assert.equal(run('always', ['created', '9']).status, 1);
  assert.doesNotMatch(runsOf('images'), /gh run view/, 'the workflow asks the script, so a failed look is retried');
  fs.rmSync(dir, { recursive: true, force: true });
  function runsOf(job) { return workflow('build-all.yml').jobs[job].steps.map((st) => st.run || '').join('\n'); }
});

// The Images step starts a second image build only after a look that worked and found none: a failed look may hide the
// build the Android run started, and starting another would release the images twice.
test("Build all's Images step never starts a second build because a look failed", () => {
  const { spawnSync } = require('child_process');
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-all-images-'));
  const log = path.join(dir, 'log');
  const count = path.join(dir, 'count');
  // A fake gh: run list fails the first LIST_FAILS times (all when "always") and every one after the first LIST_OK_FIRST, else answers LIST_ANSWER; a dispatch is logged.
  fs.writeFileSync(path.join(dir, 'gh'), [
    '#!/usr/bin/env bash',
    `echo "$*" >> ${JSON.stringify(log)}`,
    'case "$1 $2" in',
    '  "workflow run") exit 0 ;;',
    '  "run view") case "$*" in *createdAt*) echo 2026-01-01T00:00:00Z ;; *) echo "completed success" ;; esac ;;',
    '  "run list")',
    `    n=$(( $(cat ${JSON.stringify(count)} 2>/dev/null || echo 0) + 1 )); echo "$n" > ${JSON.stringify(count)}`,
    '    if [ "$LIST_FAILS" = always ] || [ "$n" -le "${LIST_FAILS:-0}" ] || [ "$n" -gt "${LIST_OK_FIRST:-999}" ]; then echo "HTTP 502" >&2; exit 1; fi',
    '    echo "$LIST_ANSWER" ;;',
    'esac',
  ].join('\n'), { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'sleep'), '#!/bin/sh\n', { mode: 0o755 });
  const wf = workflow('build-all.yml');
  const script = wf.jobs.images.steps.find((st) => /build-all\.sh find/.test(st.run || '')).run;
  const root = path.join(__dirname, '..');
  const run = (extra) => {
    fs.rmSync(count, { force: true });
    fs.rmSync(log, { force: true });
    const r = spawnSync('bash', ['-e', '-c', script], { cwd: root, encoding: 'utf8', env: {
      ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '1', ANDROID: 'success',
      BUILD_ALL_POLL: '0', BUILD_ALL_API_TRIES: '2', GITHUB_STEP_SUMMARY: path.join(dir, 'summary'), ...extra } });
    return { r, calls: fs.readFileSync(log, 'utf8') };
  };
  const dispatches = (calls) => calls.split('\n').filter((l) => l.startsWith('workflow run')).length;

  // The API fails on every look: the step fails, and starts nothing.
  let { r, calls } = run({ LIST_FAILS: 'always', LIST_ANSWER: '' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /not starting another/);
  assert.equal(dispatches(calls), 0);
  // One look found none, the later ones failed: the last look failed, so still nothing is started.
  ({ r, calls } = run({ LIST_OK_FIRST: '1', LIST_ANSWER: '' }));
  assert.notEqual(r.status, 0);
  assert.equal(dispatches(calls), 0);
  // The build is found after some failed looks: it is followed, nothing is started.
  ({ r, calls } = run({ LIST_FAILS: '3', LIST_ANSWER: '42' }));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(dispatches(calls), 0);
  assert.match(calls, /^run view 42 /m);
  // A look that works and finds none: the build is started, as before.
  ({ r, calls } = run({ LIST_FAILS: '0', LIST_ANSWER: '' }));
  assert.equal(dispatches(calls), 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

// @claude on a pull request is the only Claude job a pull request's comments start (claude.yml).
test('@claude runs only from comments and reviews, never for a fork', () => {
  // @claude (claude.yml) starts only from comments and reviews, never from a pull request event.
  assert.deepEqual(Object.keys(workflow('claude.yml').on).sort(), ['issue_comment', 'pull_request_review', 'pull_request_review_comment']);
  // And never for a fork's pull request: every step after the lookup runs only when it is not one.
  const [lookup, ...rest] = workflow('claude.yml').jobs.mention.steps;
  assert.match(lookup.run, /isCrossRepository/);
  for (const st of rest) assert.equal(st.if, "steps.pr.outputs.fork == 'false'", st.uses);
});

// A failed job stops the rest of its run (docs/decisions/2026-12-08-a-failed-job-stops-its-run.md). The watcher is a
// workflow of its own because tests.yml is called by workflows whose token has less than `actions: write`.
test('a failed job cancels the rest of its run, from a workflow that only that run starts', () => {
  const workflows = readWorkflows(WORKFLOWS);
  const stop = workflows['stop-failed-run.yml'];
  assert.deepEqual(Object.keys(stop.on), ['workflow_run']);
  assert.deepEqual(stop.on.workflow_run.types, ['in_progress']);
  assert.deepEqual(stop.on.workflow_run.workflows, [workflows['tests.yml'].name]);
  assert.deepEqual(stop.permissions, { actions: 'write' });
  // Pull requests only: the Tests run on main keeps its full result.
  assert.equal(stop.jobs.watch.if, "github.event.workflow_run.event == 'pull_request'");
  // The token has 1,000 calls an hour for every workflow: one call a loop (the attempt's jobs), a minute apart, one more
  // once a job failed (the test below), and an end after a few errors in a row instead of a loop that hides them.
  const script = stop.jobs.watch.steps[0].run;
  assert.deepEqual(script.match(/gh api "[^"]*"/g), ['gh api "repos/$GH_REPO/actions/runs/$RUN_ID/attempts/$ATTEMPT/jobs?per_page=100"', 'gh api "repos/$GH_REPO/actions/runs/$RUN_ID"']);
  assert.match(script, /sleep 60\b/);
  assert.match(script, /errors" -ge \d+/);
  assert.doesNotMatch(script, /\|\| true\s*\)/, 'a failed read is not hidden');
  // It runs with a write token for a fork's pull request too: it never checks out or runs the pull request's code.
  assert.doesNotMatch(JSON.stringify(stop), /actions\/checkout|github\.event\.workflow_run\.(head|pull)/);
  // The workflows it watches grant no write access themselves, so a workflow that calls them is never asked for more.
  for (const name of ['tests.yml', 'ios.yml']) assert.deepEqual(workflows[name].permissions, { contents: 'read' }, name);
  for (const name of ['tests.yml', 'ios.yml']) for (const [id, job] of Object.entries(workflows[name].jobs)) assert.equal(job.permissions, undefined, `${name} ${id}`);
  assert.equal(workflows['tests.yml'].jobs['server-tests'].strategy['fail-fast'], "${{ github.event_name == 'pull_request' }}", 'fail-fast only on a pull request: main and release runs keep all six shards');
  // The one check `server` passes only when every job it needs succeeded: a cancelled one is not a pass.
  const aggregate = workflows['tests.yml'].jobs.server;
  assert.match(aggregate.steps[0].run, /\[ "\$TESTS" = success \] && \[ "\$LINT" = success \]/);
});

// The script itself, with a stand-in `gh`: GitHub cancels a run, not one attempt of it, so the watcher of an attempt that is
// over once cancelled the re-run started right after it (#2597).
test('the watcher cancels only while the attempt it was started for goes on', () => {
  const { spawnSync } = require('child_process');
  const os = require('os');
  const script = readWorkflows(WORKFLOWS)['stop-failed-run.yml'].jobs.watch.steps[0].run;
  const FAILED = 'completed\tfailure\tserver-tests (2)\nin_progress\t\tandroid';
  // jobs, runs: what each read of the attempt's jobs and of the run answers, in turn, the last one again and again; null: it fails.
  const watch = ({ jobs, runs = [] }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-failed-run-'));
    try {
      const answers = (name, list) => list.forEach((a, i) => { if (a !== null) fs.writeFileSync(path.join(dir, `${name}-${i + 1}`), a); });
      answers('jobs', jobs);
      answers('run', runs);
      fs.writeFileSync(path.join(dir, 'gh'), `#!/bin/bash
echo "$*" >> "${dir}/calls"
[ "$1 $2" = "run cancel" ] && exit 0
case "$2" in
  */attempts/2/jobs*) name=jobs; last=${jobs.length} ;;
  */runs/77) name=run; last=${runs.length} ;;
  *) exit 9 ;;
esac
n=$(cat "${dir}/$name-n" 2>/dev/null || echo 0)
n=$((n < last ? n + 1 : last))
echo "$n" > "${dir}/$name-n"
cat "${dir}/$name-$n" 2>/dev/null
`, { mode: 0o755 });
      fs.writeFileSync(path.join(dir, 'sleep'), '#!/bin/bash\n', { mode: 0o755 });
      const r = spawnSync('bash', ['-e', '-c', script], { encoding: 'utf8', timeout: 30_000, env: { PATH: `${dir}:${process.env.PATH}`, GH_REPO: 'o/r', RUN_ID: '77', ATTEMPT: '2' } });
      const calls = fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n');
      return { status: r.status, cancelled: calls.filter((c) => c.startsWith('run cancel')), calls: calls.length };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
  const going = 'in_progress\t\tserver-tests (2)';
  assert.deepEqual(watch({ jobs: [FAILED], runs: ['3 in_progress'] }).cancelled, [], 'a re-run has started: it is left alone');
  assert.deepEqual(watch({ jobs: [going, FAILED], runs: ['2 in_progress'] }), { status: 0, cancelled: ['run cancel 77'], calls: 4 }, 'a failure in the attempt that goes on');
  assert.deepEqual(watch({ jobs: [FAILED], runs: ['3 queued'] }).cancelled, [], 'one that waits for a runner too');
  assert.deepEqual(watch({ jobs: [FAILED], runs: ['2 completed'] }), { status: 0, cancelled: [], calls: 2 }, 'the attempt is over: nothing to cancel');
  assert.deepEqual(watch({ jobs: [FAILED], runs: [null, '2 in_progress'] }).cancelled, ['run cancel 77'], 'a run that could not be read is asked again');
  assert.deepEqual(watch({ jobs: [FAILED], runs: [null] }), { status: 1, cancelled: [], calls: 6 }, 'and given up after three times, not cancelled blindly');
  assert.equal(watch({ jobs: [null, null, going, null, null, 'completed\tsuccess\tserver-tests (2)'] }).status, 0, 'only errors in a row count');
  assert.deepEqual(watch({ jobs: [null] }), { status: 1, cancelled: [], calls: 3 }, 'jobs that cannot be read');
  assert.deepEqual(watch({ jobs: [going, 'completed\tsuccess\tserver-tests (2)'] }), { status: 0, cancelled: [], calls: 2 }, 'a run where nothing failed');
});
