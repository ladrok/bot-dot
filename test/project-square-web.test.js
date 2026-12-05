// A project's square counts what its page lists under Needs you (ADR 132, #1826): its team bots' and its own bots'
// asks, a team chat's cards and questions, and the Chief chat's cards. The rule is Keypad.projectWaits (test/keypad.test.js);
// here the rail and the title's sheet use it, as Android's rail and sheet use Spaces.projectWaits.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('the rail square and the title sheet count a project by the one rule', () => {
  const company = read('public/company.js');
  assert.match(company, /const asksIn = \(p\) => \(Company\.waitsIn \? Company\.waitsIn\(p\) : 0\)/);
  assert.equal(company.split('asksIn(p)').length - 1, 2, 'the square and the sheet');
  const home = read('public/company-home.js');
  assert.match(home, /Company\.waitsIn = \(p\) => Keypad\.projectWaits\(p, needs\(\), state\.groups, state\.bots\.filter\(question\)/);
});

test('Android\'s rail and sheet count a project by the same rule, from the team chats and the cards it already has', () => {
  const spaces = read('android/shared/src/commonMain/kotlin/dev/botdot/app/data/Spaces.kt');
  assert.match(spaces, /fun projectWaits\(/);
  assert.match(spaces, /Spaces\.projectWaits|projectWaits\(c, bots, waiting, groups, needs\)/);
  const desk = read('android/shared/src/commonMain/kotlin/dev/botdot/app/data/ProjectDesk.kt');
  assert.match(desk, /Spaces\.list\(projects, bots, waiting, groups, needs\)/);
  assert.match(read('android/app/src/main/java/dev/botdot/app/MainActivity.kt'), /Spaces\.list\(projects, botsNow\.orEmpty\(\), waitingNow, groupsNow\.orEmpty\(\), needsHeld\)/);
});
