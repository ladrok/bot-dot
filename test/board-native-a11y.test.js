// The cards of the project board on the phones read to a screen reader as the web's do (#1888). The Compose and Swift
// code is not run here (android/app/src/test/.../ProjectCardsA11yTest.kt runs the Android side); these keep the pieces a
// slip would undo: the buttons named after their card, the words from the shared rule, and no spin on an idle card.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const KT = read('android/app/src/main/java/dev/botdot/app/ui/ProjectCardsRow.kt');
const SWIFT = read('ios/BotDot/ProjectBoardView.swift');

test('Android: a card names its Refresh and More buttons after itself', () => {
  assert.match(KT, /CardIcon\(Icons\.Filled\.Refresh, tr\("Refresh \{name\}", "name" to k\.name\)\)/);
  assert.match(KT, /CardIcon\(Icons\.Filled\.MoreHoriz, tr\("More for \{name\}", "name" to k\.name\)\)/);
  assert.doesNotMatch(KT, /CardIcon\([^)]*tr\("(Refresh|More)"\)/);
});

test('Android: the refresh spin is made only while the card builds, so an idle card does not animate', () => {
  const at = KT.indexOf('rememberInfiniteTransition(label = "refresh")');
  assert.ok(at > 0, 'the spin is still there');
  assert.equal(KT.split('label = "refresh"').length - 1, 1, 'one refresh transition in the file');
  assert.match(KT.slice(Math.max(0, at - 120), at), /if \(k\.building\)/, 'inside the building branch');
});

test('Android: the spark and the bars say their values from the shared rule, and the last bar takes the card\'s tone', () => {
  assert.match(KT, /ProjectCards\.sparkSummary\(b\.points\)/);
  assert.match(KT, /ProjectCards\.barLabel\(bar\)/);
  assert.match(KT, /ProjectCards\.lastBarTone\(b\.tone\)/);
  assert.doesNotMatch(KT, /if \(i == b\.bars\.lastIndex\) p\.ok/, 'the last bar is not always green');
});

test('Android: a card on the canvas that hides lines says how many ("{n} more"), as the overview tiles do', () => {
  assert.match(KT, /tr\("\{n\} more", "n" to /);
  assert.match(KT, /Overviews\.fit\(/);
  assert.match(KT, /clearAndSetSemantics/, 'the lines measured to find out are probes, no nodes for TalkBack');
});

test('iOS: the same buttons, spark and bars as Android, in the shared words', () => {
  assert.match(SWIFT, /accessibilityLabel\(tr\("Refresh \{name\}", \["name": card\.name\]\)\)/);
  assert.match(SWIFT, /accessibilityLabel\(tr\("More for \{name\}", \["name": card\.name\]\)\)/);
  assert.match(SWIFT, /ProjectCards\.shared\.sparkSummary\(points: body\.points\)/);
  assert.match(SWIFT, /ProjectCards\.shared\.barLabel\(b: b\)/);
  assert.match(SWIFT, /ProjectCards\.shared\.lastBarTone\(tone: body\.tone\)/);
});
