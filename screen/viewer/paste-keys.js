// The keys the computer is sent to paste (ADR 279, #1746), as plain steps `[keysym, code, down]` (`down` left out is a
// press and a release), so that what the computer sees can be read and tested without a connection. The page holds
// the owner's paste chord back and sends the computer its own Ctrl+V, and the keys the owner holds meanwhile (Ctrl, ⌘)
// are already down on the computer, put there by noVNC's keyboard.
//
// Those held keys must not end up as a lone tap. A GTK Firefox (Camoufox) takes Alt pressed and let go, with no other
// key between, as "show the menu bar", and the next keys go to the menu bar, not to the page: on a Mac the owner's ⌘
// is Alt_L there (noVNC's change, core/input/keyboard.js), and ⌘+V from the owner's keyboard is Alt down, Alt up, then
// Ctrl+V into the menu bar, which pastes nothing. So Ctrl goes down before a ⌘ is let go of, and before the owner
// lets go of it, and a ⌘ pressed again after the paste gets a key after it too.

const isControl = (code) => code.startsWith('Control');

// The owner's paste chord went down: the computer has Ctrl before the owner can let go of ⌘ (unless the owner holds
// Ctrl, which is down there already).
export function armSteps({ keys, control }) {
  return keys.some(isControl) ? [] : [[control, 'ControlLeft', true]];
}

// Ctrl+V on the computer, whatever the owner holds. `command` is what a held ⌘ is on the computer, as [keysym, DOM
// code] for the left and the right one; `keys` is what the owner holds (DOM codes), read when the V goes.
export function pasteSteps({ keys, command, control, v }) {
  const ctrlHeld = keys.some(isControl);
  const steps = [];
  // Ctrl first, before a ⌘ is let go of: the computer is to see Ctrl+V with nothing else held, and no Alt let go of alone.
  steps.push([control, 'ControlLeft', true]);
  // A ⌘ the owner holds is released: it would make Alt+Ctrl+V, or Super+Ctrl+V.
  for (const [keysym, code] of command) steps.push([keysym, code, false]);
  steps.push([v, 'KeyV']);
  // The computer's own Ctrl stays down when the owner holds it, and the owner's letting go reaches it through noVNC.
  if (!ctrlHeld) steps.push([control, 'ControlLeft', false]);
  // Back what the owner still holds, because noVNC's keyboard has it down and sends no second down: the next key
  // (S, A, Z) must still reach the computer with ⌘ held. A key goes after it, so that its release is no lone tap.
  const again = command.filter(([, code]) => keys.includes(code));
  for (const [keysym, code] of again) steps.push([keysym, code, true]);
  if (again.length && !ctrlHeld) steps.push([control, 'ControlLeft', true], [control, 'ControlLeft', false]);
  return steps;
}
