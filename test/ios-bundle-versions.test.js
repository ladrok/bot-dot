// The iOS app's versions (#2456): scripts/ios-archive.sh sets MARKETING_VERSION and CURRENT_PROJECT_VERSION from
// IOS_VERSION and IOS_BUILD, and they reach a bundle only through its Info.plist. XcodeGen's own Info.plist says 1.0 (1),
// so a target that does not take both from the build settings uploads build 1 every time, which App Store Connect
// refuses after the first, and an extension whose versions differ from the app's is refused as well.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const IOS = path.join(__dirname, '..', 'ios');
const yml = fs.readFileSync(path.join(IOS, 'project.yml'), 'utf8');
const between = (text, start, end) => {
  const from = text.indexOf(start);
  assert.ok(from >= 0, `project.yml has ${start.trim()}`);
  const to = text.indexOf(end, from + start.length);
  return text.slice(from, to < 0 ? undefined : to);
};
// Each target's block: from its name, indented two spaces, to the next one.
const targets = [...between(yml, '\ntargets:\n', '\nschemes:\n').matchAll(/^ {2}(\w+):\n([\s\S]*?)(?=^ {2}\w+:\n|(?![\s\S]))/gm)]
  .map((m) => ({ name: m[1], body: m[2] }));
const bundles = targets.filter((t) => /^ {4}type: (application|app-extension)$/m.test(t.body))
  .map((t) => {
    // The target's info: block, which XcodeGen writes into its Info.plist, up to its next key (settings:, entitlements:).
    const from = t.body.indexOf('\n    info:\n');
    assert.ok(from >= 0, `${t.name} has an info: block`);
    const rest = t.body.slice(from + 1);
    const next = rest.search(/\n {4}\S/);
    const info = next < 0 ? rest : rest.slice(0, next);
    return { ...t, info, plist: info.match(/^ {6}path: (\S+Info\.plist)$/m)?.[1] };
  });

test('project.yml has the app and its extensions, each with its Info.plist', () => {
  assert.ok(bundles.some((t) => t.name === 'BotDot'));
  assert.ok(bundles.length > 1);
  for (const { name, plist } of bundles) assert.ok(plist, `${name} names its Info.plist`);
});

test('the app and every extension take their versions from the build settings', () => {
  for (const { name, info } of bundles) {
    assert.match(info, /^ {8}CFBundleShortVersionString: \$\(MARKETING_VERSION\)$/m, `${name}'s Info.plist takes $(MARKETING_VERSION)`);
    assert.match(info, /^ {8}CFBundleVersion: \$\(CURRENT_PROJECT_VERSION\)$/m, `${name}'s Info.plist takes $(CURRENT_PROJECT_VERSION)`);
  }
});

test('an Info.plist kept in git names no versions of its own', () => {
  const tracked = new Set(execFileSync('git', ['ls-files'], { cwd: IOS, encoding: 'utf8' }).split('\n'));
  for (const { name, plist } of bundles.filter((t) => tracked.has(t.plist))) {
    const text = fs.readFileSync(path.join(IOS, plist), 'utf8');
    assert.match(text, /<key>CFBundleShortVersionString<\/key>\s*<string>\$\(MARKETING_VERSION\)<\/string>/, `${name}'s Info.plist`);
    assert.match(text, /<key>CFBundleVersion<\/key>\s*<string>\$\(CURRENT_PROJECT_VERSION\)<\/string>/, `${name}'s Info.plist`);
  }
});
