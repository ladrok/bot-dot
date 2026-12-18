// The iOS app's permission texts (#2414): what iOS shows when it asks for the microphone and the like is read by iOS
// itself from <code>.lproj/InfoPlist.strings, in the phone's language, before botdot's dictionary is there. Each
// language the interface offers has its file, with every usage text project.yml gives, and English says what
// project.yml says.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const i18n = require('../lib/i18n');

const IOS = path.join(__dirname, '..', 'ios');
const yml = fs.readFileSync(path.join(IOS, 'project.yml'), 'utf8');
const usages = Object.fromEntries([...yml.matchAll(/^\s+(NS\w+UsageDescription): (.+)$/gm)].map((m) => [m[1], m[2].trim()]));
const strings = (code) => {
  const file = path.join(IOS, 'BotDot', `${code}.lproj`, 'InfoPlist.strings');
  assert.ok(fs.existsSync(file), `${code} has ios/BotDot/${code}.lproj/InfoPlist.strings`);
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() && !/^\/\*.*\*\/$/.test(l.trim()));
  const pairs = lines.map((l) => l.match(/^"(\w+)" = "((?:[^"\\]|\\.)*)";$/));
  assert.ok(pairs.every(Boolean), `${code}'s InfoPlist.strings is one "key" = "text"; per line`);
  const out = Object.fromEntries(pairs.map((m) => [m[1], m[2]]));
  assert.equal(Object.keys(out).length, pairs.length, `${code} says each key once`);
  return out;
};

test('project.yml asks for at least the microphone', () => {
  assert.ok(usages.NSMicrophoneUsageDescription);
});

test('every offered language has each permission text, English as project.yml has it', () => {
  for (const code of i18n.offered()) {
    const s = strings(code);
    for (const key of Object.keys(usages)) assert.ok(s[key]?.trim(), `${code} says ${key}`);
    assert.deepEqual(Object.keys(s).sort(), Object.keys(usages).sort(), `${code} has no text project.yml lacks`);
    if (code !== 'en') for (const key of Object.keys(usages)) assert.notEqual(s[key], usages[key], `${code}'s ${key} is translated`);
  }
  assert.deepEqual(strings('en'), usages);
  const folders = fs.readdirSync(path.join(IOS, 'BotDot')).filter((f) => f.endsWith('.lproj')).map((f) => f.replace(/\.lproj$/, '')).sort();
  assert.deepEqual(folders, [...i18n.offered()].sort(), 'an .lproj folder for each offered language and no other');
});
