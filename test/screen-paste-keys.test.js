// The keys a paste sends to a bot's computer (screen/viewer/paste-keys.js, ADR 279, #1746). On a Mac the owner's ⌘ is Alt_L
// on the computer (noVNC's change of it), so the owner's ⌘+V reaches a GTK Firefox (Camoufox) as Alt down, Alt up, and
// Ctrl+V after it: Alt pressed and let go with no other key between is "show the menu bar", and Ctrl+V then goes to the
// menu bar and pastes nothing (the owner's report: ⌘V pasted nothing into the bot's computer). This reads the keys the
// computer is sent, as that Firefox does. The same paste in a real browser is checked by test/browser/screen-clipboard.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const CTRL = 0xffe3, ALT = 0xffe9, SUPER_L = 0xffeb, SUPER_R = 0xffec, V = 0x76, S = 0x73;
// The modifiers a lone tap of does something on the computer (Alt: the menu bar; Super: a desktop's menu). Ctrl does nothing.
const TAPPED = new Set([ALT, SUPER_L, SUPER_R]);
// A Mac's ⌘ on the computer (transport-rfb.js heldCommand): the left one is Alt_L, the right one Super_L.
const MAC_COMMAND = [[ALT, 'MetaLeft'], [SUPER_L, 'MetaRight']];

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'screen', 'viewer', 'paste-keys.js')).href);

// What the computer sees: the keys down, the keys that were a lone tap of a modifier (pressed and let go with no other
// key pressed between: a Firefox shows its menu bar on a lone Alt), and what was held when each V went down.
function computer() {
  const down = new Map(); // keysym -> whether another key went down since
  const lone = [];
  const atV = [];
  const log = [];
  const apply = (keysym, isDown) => {
    log.push(`${isDown ? 'down' : 'up'} ${keysym.toString(16)}`);
    if (isDown) {
      if (down.has(keysym)) return; // pressed again: nothing new
      for (const k of down.keys()) down.set(k, true);
      down.set(keysym, false);
      if (keysym === V) atV.push([...down.keys()].filter((k) => k !== V).sort());
    } else {
      if (down.get(keysym) === false && TAPPED.has(keysym)) lone.push(keysym);
      down.delete(keysym);
    }
  };
  return {
    down: (k) => apply(k, true),
    up: (k) => apply(k, false),
    steps: (steps) => { for (const [keysym, , isDown] of steps) { if (isDown === undefined) { apply(keysym, true); apply(keysym, false); } else apply(keysym, isDown); } },
    held: () => [...down.keys()].sort(),
    lone, atV, log,
  };
}
const opts = { control: CTRL, v: V };

test('a Mac owner taps ⌘+V: the computer gets Ctrl+V with nothing else held and no Alt tapped alone', async () => {
  const { armSteps, pasteSteps } = await load();
  for (const [code, held] of [['MetaLeft', ALT], ['MetaRight', SUPER_L]]) {
    const pc = computer();
    let keys = [code];
    const holding = () => keys;
    pc.down(held); // ⌘ down: noVNC sends it
    pc.steps(armSteps({ keys: holding(), ...opts })); // V down: held back, the paste chord
    pc.up(held); // ⌘ up, before the paste goes: noVNC sends it
    keys = [];
    pc.steps(pasteSteps({ keys: holding(), command: MAC_COMMAND, ...opts })); // the paste, a moment later
    assert.deepEqual(pc.lone, [], `${code}: no modifier let go of alone: ${pc.log.join(', ')}`);
    assert.deepEqual(pc.atV, [[CTRL]], `${code}: only Ctrl is held when V goes down: ${pc.log.join(', ')}`);
    assert.deepEqual(pc.held(), [], `${code}: nothing is left held: ${pc.log.join(', ')}`);
  }
});

test('a Mac owner holds ⌘ through the paste: ⌘ is down again for the next key, and its release is no lone tap', async () => {
  const { armSteps, pasteSteps } = await load();
  for (const [code, held] of [['MetaLeft', ALT], ['MetaRight', SUPER_L]]) {
    const pc = computer();
    const holding = () => [code];
    pc.down(held);
    pc.steps(armSteps({ keys: holding(), ...opts }));
    pc.steps(pasteSteps({ keys: holding(), command: MAC_COMMAND, ...opts }));
    assert.deepEqual(pc.lone, [], `${code}: no modifier let go of alone during the paste: ${pc.log.join(', ')}`);
    assert.deepEqual(pc.atV, [[CTRL]], `${code}: only Ctrl is held when V goes down: ${pc.log.join(', ')}`);
    assert.deepEqual(pc.held(), [held], `${code}: ⌘ is down on the computer, as the owner holds it: ${pc.log.join(', ')}`);
    pc.steps([[S, 'KeyS']]); // the owner presses S with ⌘ still held (noVNC sends S down and up)
    pc.up(held); // and lets go of ⌘
    assert.deepEqual(pc.lone, [], `${code}: letting go of ⌘ after the paste is no lone tap: ${pc.log.join(', ')}`);
    assert.deepEqual(pc.held(), [], `${code}: nothing is left held: ${pc.log.join(', ')}`);
  }
});

test('Ctrl+V on Linux or Windows: the owner holds Ctrl, the paste leaves it held and adds no key of its own', async () => {
  const { armSteps, pasteSteps } = await load();
  const pc = computer();
  const holding = () => ['ControlLeft'];
  pc.down(CTRL); // noVNC sends the owner's Ctrl
  assert.deepEqual(armSteps({ keys: holding(), ...opts }), [], 'the computer has Ctrl already');
  pc.steps(pasteSteps({ keys: holding(), command: [[SUPER_L, 'MetaLeft'], [SUPER_R, 'MetaRight']], ...opts }));
  assert.deepEqual(pc.atV, [[CTRL]]);
  assert.deepEqual(pc.held(), [CTRL], 'Ctrl is still down: the owner holds it');
  pc.up(CTRL);
  assert.deepEqual(pc.held(), []);
});

test('a paste with nothing held (no text to send, or the wait ran out) is Ctrl+V and nothing else', async () => {
  const { pasteSteps } = await load();
  const pc = computer();
  pc.steps(pasteSteps({ keys: [], command: MAC_COMMAND, ...opts }));
  assert.deepEqual(pc.atV, [[CTRL]]);
  assert.deepEqual(pc.held(), []);
});

test('the model catches the keys that were sent before: ⌘ down, ⌘ up, then Ctrl+V is a lone Alt tap', () => {
  const pc = computer();
  pc.down(ALT);
  pc.up(ALT);
  pc.steps([[ALT, 'MetaLeft', false], [SUPER_L, 'MetaRight', false], [CTRL, 'ControlLeft', true], [V, 'KeyV'], [CTRL, 'ControlLeft', false]]);
  assert.deepEqual(pc.lone, [ALT]);
});
