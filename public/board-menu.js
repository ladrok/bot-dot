// The keyboard of the project board's menus (#1888): a card's More menu (project-cards.js), the To-do's Who and When
// pickers and a goal's Show-as menu (company-home.js). Each owns what it draws and says when it is open; here are the
// keys of an open menu and the two document listeners that close whichever is open, once for all of them (a menu drawn
// again never adds another). An owner is { isOpen(), contains(target), close({ focus }) }: close(focus: true) draws the
// board again and puts the focus on the button that opened the menu.
//   Escape closes the menu that is open and gives the focus back to its button, and is the page's no more (list.js:
//   Esc opens the Chief); a click outside closes it and leaves the focus where the click put it. A click, not a
//   pointerdown: closing draws the board again, and an element pressed and then replaced takes no click. A click on a
//   form's submit button (Enter in its field is one too) closes it only after the form is sent: a form replaced during
//   the click is not sent at all.
//   Arrow keys, Home and End move through the enabled items; Tab closes and puts the focus on the button, so the
//   key goes on to the next stop after it.
(() => {
  const ITEMS = '[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled)';
  const owners = new Set();

  const items = (menu) => [...menu.querySelectorAll(ITEMS)];
  function focusFirst(menu) {
    const first = menu && items(menu)[0];
    first?.focus();
    return !!first;
  }

  // The keys of an open menu, from its keydown: true when it was one of these.
  function keys(e, menu, owner) {
    if (e.key === 'Tab') { owner.close({ focus: true }); return true; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return false;
    const all = items(menu);
    if (!all.length) return false;
    e.preventDefault();
    const at = all.indexOf(document.activeElement);
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : e.key === 'ArrowDown' ? (at + 1) % all.length : (at <= 0 ? all.length : at) - 1;
    all[to].focus();
    return true;
  }

  const register = (owner) => { owners.add(owner); return owner; };

  // Capture, so the page's own Escape sees it prevented.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const open = [...owners].filter((o) => o.isOpen());
    if (!open.length) return;
    e.preventDefault();
    for (const o of open) o.close({ focus: true });
  }, true);
  document.addEventListener('click', (e) => {
    const open = [...owners].filter((o) => o.isOpen() && !o.contains(e.target));
    if (!open.length) return;
    // Those open at the click, even one the form has since put away: closing is also what takes it off the page.
    const close = () => open.forEach((o) => o.close({ focus: false }));
    const button = e.target?.closest?.('button');
    if (button?.type === 'submit' && button.form) setTimeout(close); else close();
  });

  window.BoardMenu = { register, keys, focusFirst, items };
})();
