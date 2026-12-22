// A login request, a card payment and a locked Bitwarden are answered in their card in the chat in the Android app
// too, not by a button that opens Needs you (#1186), as on the web page (#1185). Which cards stand in a chat is decided
// once for Android and iOS (NeedsDesk with its chat, ADR 377; NeedsDeskTest and ChatPlaceTest hold it): here, that
// Android's chat draws all of them and keeps a password out of screenshots. The app's source, read as text: its unit
// tests run in CI only (no Android SDK here).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const android = path.join(__dirname, '..', 'android');
const screen = fs.readFileSync(path.join(android, 'app', 'src', 'main', 'java', 'dev', 'botdot', 'app', 'ui', 'NeedsYouScreen.kt'), 'utf8');
const shared = (name) => fs.readFileSync(path.join(android, 'shared', 'src', 'commonMain', 'kotlin', 'dev', 'botdot', 'app', 'data', name), 'utf8');
const chat = screen.slice(screen.indexOf('// ---------- in the chat ----------'), screen.indexOf('internal fun chatCards('));

test('android: a chat draws every card of its Needs you, with the login and Bitwarden forms, not a button to it', () => {
  assert.ok(chat.length > 0);
  assert.match(chat, /fun ChatNeeds\(needs: NeedsHands\?\)/);
  assert.match(chat, /ChatCards\(cards, needs\)/);
  assert.match(chat, /CardGroup\(group, needs\)/);
  assert.match(screen, /if \(login != null\) return@Card LoginBody\(card, login, needs\)/);
  assert.match(screen, /card\.unlock\?\.let \{ UnlockBody\(it, needs\) \}/);
  assert.doesNotMatch(chat, /tr\("Add it"\)/);
});

test('android: a locked Bitwarden stands in the chat of the bot that waits for it only', () => {
  assert.match(shared('NeedsDesk.kt'), /if \(locked && \(place == null \|\| place\.bitwarden\(bw\)\)\)/);
  assert.match(shared('ChatPlace.kt'), /bw\?\.configured == true && !bw\.unlocked && !chief && group == null && bw\.wantedBy\?\.id == scope/);
});

test('android: while a password can be typed in a chat, the window is out of screenshots, as on Needs you', () => {
  assert.match(chat, /if \(cards\.any \{ it\.secret \}\) Secure\(\)/);
  assert.match(screen, /if \(home == null \|\| state\.cards\.any \{ it\.secret \}\) Secure\(\)/);
  assert.match(shared('NeedsDesk.kt'), /val secret: Boolean get\(\) = keepsSecret \|\| unlock != null \|\| login != null/);
  assert.match(screen, /if \(secureHolds\+\+ == 0\) window\?\.addFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\)/);
  assert.match(screen, /onDispose \{ if \(--secureHolds == 0\) window\?\.clearFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\) \}/);
  assert.equal((screen.match(/addFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\)/g) || []).length, 1, 'one place holds the flag');
});

test('android: an answer in the chat leaves its faded line under the message that named it, and the card goes', () => {
  assert.match(chat, /if \(first\.done\) Text\(/);
  assert.match(shared('NeedsDesk.kt'), /if \(place != null\) record\(key, who, title, done\) else tell\(done\)/);
});
