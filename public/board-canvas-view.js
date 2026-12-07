// A project's board as a free canvas (#783, ADR 124), drawn: the home (company-home.js) draws its tiles as always,
// and here they are taken out of that flow and stood where the project's `layout` puts them, on a canvas
// BoardCanvas.W wide scaled to the window's width. A project never arranged keeps the flow until its first drop.
// There is no Arrange mode (#821, ADR 130): with a mouse a tile drags by its body once the pointer has moved a few
// pixels (a click without a move still clicks) and resizes from its edges and corners; on a touch screen a long press
// picks it up, then it drags; the focused tile moves with the arrows and resizes with Shift and the arrows. A tile it
// would cover slides down. Each drop is saved at once; the first starts from where the tiles stood in the flow.
// Where the canvas would be drawn under BoardCanvas.MIN_SCALE (a phone, or a window with the chat open; ADR 147, ADR 273)
// the tiles stand in one column in the canvas's reading order, at their own height, and are not moved there.
(() => {
  const B = window.BoardCanvas;
  const STEP = 8;
  const SLOP = 6; // pixels a mouse moves before a press is a drag, not a click
  const TOUCH_SLOP = 10; // pixels a finger moves before the long press is a scroll instead
  const HOLD = 450; // ms of a long press
  const EDGE = { mouse: 10, touch: 24 }; // pixels from a tile's side that resize it
  const CURSOR = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };
  // What a press inside never drags: the fields keep their own selecting and typing.
  const FIELD = 'input, textarea, select, option, [contenteditable=""], [contenteditable="true"]';
  // The To-do's list scrolls inside its tile (#2044): a press that moves in it scrolls it, and the tile is picked up by its head and edges.
  const SCROLLING_LIST = '.cf-todo-list';
  // The press now, before it is a drag: { id, x, y, edge, c, home, el, touch, held, timer }; the drag: { ...press, from }.
  let press = null;
  let drag = null;
  let shown = null;
  let saving = null;
  let observer = null;
  let swallow = false;

  const on = () => (state.features || []).includes('project-layout');
  const HINT = 'bc-hint';

  // What a screen reader calls a tile: a translated name for every kind, a goal, team or card by its own title. board-edit.js
  // names the tile its pencil points at with it too.
  function tileName(id, els = []) {
    const word = (sel) => els[0]?.querySelector?.(sel)?.textContent?.trim() || '';
    switch (B.kindOf(id)) {
      case 'days': return state.company?.day ? tr('Day {n} of 90', { n: state.company.day }) : tr('Days');
      case 'goal': return word('h2') || tr('Goal');
      case 'room': return word('.cf-room-head, h2') || tr('Team');
      case 'chief': return typeof chiefTitle === 'function' ? chiefTitle() : tr('Chief of Staff');
      case 'bot': return word('b') || tr('Bots');
      case 'suggest': return word('.cf-suggest-text b') || tr('Team');
      case 'new-team': return tr('New team');
      case 'new-card': return tr('New card');
      case 'calendar': return tr('Calendar');
      case 'todo': return tr('To-do');
      case 'files': return tr('Files');
      case 'needs': return tr('Needs you');
      case 'work': return tr('Current work');
      case 'blockers': return tr('Blockers');
      case 'replies': return tr('Latest replies');
      case 'card': return word('.pc-title, .pc-qhead b') || tr('Card');
      default: return '';
    }
  }

  // Each tile of the drawn home and its elements, by tile id.
  const TILES = [
    ['.cf-home > .cf-line, .cf-home > .cf-checkin', () => 'days'],
    ['[data-cf-goal].cf-goal', (el) => `goal:${el.dataset.cfGoal}`],
    ['.cf-room[data-cf-team]', (el) => `room:${el.dataset.cfTeam}`],
    ['.cf-chief', () => 'chief'],
    ['.cf-suggest', () => 'suggest'],
    ['.cf-new', () => 'new-team'],
    ['.cf-cal', () => 'calendar'],
    ['.cf-panel', () => 'todo'],
    ['.cf-files', () => 'files'],
    ['[data-cf-ov]', (el) => el.dataset.cfOv],
    ['[data-pc-card], [data-pc-asking]', (el) => `card:${el.dataset.pcCard || el.dataset.pcAsking}`],
    ['form.pc-ask', (el) => (el.dataset.pcFor ? `card:${el.dataset.pcFor}` : 'new-card')],
    ['.pc-new, .pc-picks', () => 'new-card'],
  ];
  // The order tiles are listed in, which is the order a tile with no place yet takes its free spot (BoardCanvas.complete):
  // that of the phones' BoardCanvas.tiles (android/shared), so a board never arranged fills in the same way on every app,
  // the web's own team rooms and Chief after the goals. Within a kind, the page's order.
  const RANK = ['needs', 'work', 'blockers', 'days', 'goal', 'room', 'chief', 'card', 'new-card', 'suggest', 'new-team', 'calendar', 'todo', 'files', 'replies'];
  const rankOf = (id) => { const i = RANK.indexOf(id === 'new-card' ? id : B.kindOf(id)); return i < 0 ? RANK.length : i; };
  function tiles(home) {
    const out = new Map();
    for (const [sel, idOf] of TILES) {
      for (const el of $$(sel, home)) {
        const id = idOf(el);
        if (!B.kindOf(id)) continue;
        if (!out.has(id)) out.set(id, []);
        out.get(id).push(el);
      }
    }
    // Array.prototype.sort is stable: the tiles of one rank stay in the page's order.
    return new Map([...out].sort((a, b) => rankOf(a[0]) - rankOf(b[0])));
  }

  // Where each tile stands in the flow, in pixels from the top left of the first.
  function rects(groups, home) {
    const box = home.getBoundingClientRect();
    const all = {};
    for (const [id, els] of groups) {
      const rs = els.map((el) => el.getBoundingClientRect()).filter((r) => r.width || r.height);
      if (!rs.length) continue;
      const l = Math.min(...rs.map((r) => r.left)); const t = Math.min(...rs.map((r) => r.top));
      all[id] = [l - box.left, t, Math.max(...rs.map((r) => r.right)) - l, Math.max(...rs.map((r) => r.bottom)) - t];
    }
    const top = Math.min(...Object.values(all).map((r) => r[1]));
    for (const r of Object.values(all)) r[1] -= top;
    return all;
  }

  // The tiles of the drawn home stood on the canvas when the project has a layout; either way they can be picked up.
  function apply(root, c) {
    const home = $('.cf-home', root);
    if (!on() || !home) return;
    // A burst of arrow keys is in flight (not saved until it settles): the canvas drawn anew keeps what it did so far.
    const kept = moving && shown && moving.c.id === c.id ? shown.layout : null;
    shown = null;
    if (c.layout || kept) build(home, c, B.complete(kept || c.layout, [...tiles(home).keys()]));
    home.onpointerdown = (e) => down(e, home, c);
    home.onpointermove = (e) => hover(e, home);
    home.addEventListener('touchstart', (e) => touchDown(e, home, c), { passive: true });
    home.addEventListener('touchmove', touchMove, { passive: false });
    home.addEventListener('touchend', touchUp, { passive: false });
    home.addEventListener('touchcancel', touchUp);
    home.oncontextmenu = (e) => { if (press?.held || drag) e.preventDefault(); };
    home.ondragstart = (e) => { if (tileAt(e.target, home)) e.preventDefault(); };
  }

  // The canvas built from the home's tiles, in `layout`.
  function build(home, c, layout) {
    const groups = tiles(home);
    shown = { id: c.id, layout };
    const wrap = document.createElement('div');
    wrap.className = 'bc-wrap';
    const canvas = document.createElement('div');
    canvas.className = 'bc-canvas';
    canvas.style.width = `${B.W}px`;
    // One hint for every tile, said after its name: what the arrow keys do (ADR 130).
    const hint = document.createElement('p');
    hint.className = 'bc-hint sr-only';
    hint.setAttribute('id', HINT);
    hint.textContent = tr('Arrow keys move it, Shift and arrow keys resize it');
    wrap.append(hint, canvas);
    // In the order the canvas reads them, not the table's: Tab and a screen reader follow what is seen (WCAG 1.3.2, 2.4.3).
    const at = new Map(B.order(layout).map((id, i) => [id, i]));
    for (const [id, els] of [...groups].sort((a, b) => (at.get(a[0]) ?? at.size) - (at.get(b[0]) ?? at.size))) {
      const t = document.createElement('div');
      t.className = 'bc-tile';
      t.dataset.tile = id;
      t.setAttribute('role', 'group');
      t.setAttribute('aria-label', tileName(id, els));
      t.append(...els);
      t.onkeydown = (e) => key(e, t, c);
      canvas.append(t);
    }
    // The header, the project's Needs you (ADR 252) and its team rows (#838) stay above the canvas (#1188): the bots first.
    for (const ch of [...home.children]) if (!ch.matches('.cf-top, .cf-teamchips, .sp-needs, .cf-needs, .sp-teams')) ch.remove();
    home.append(wrap);
    place(wrap);
    observer?.disconnect();
    observer = new ResizeObserver(() => place(wrap));
    observer.observe(wrap);
    return wrap;
  }

  const scaleOf = (wrap) => wrap.clientWidth / B.W;
  // A width the canvas would be drawn too small at (ADR 147, ADR 273): the tiles one under another, full width, in the
  // canvas's reading order.
  const narrow = (el) => B.column(el.clientWidth);
  function place(wrap, layout = shown?.layout) {
    if (!layout) return;
    const canvas = $('.bc-canvas', wrap);
    const column = narrow(wrap);
    wrap.classList.toggle('bc-column', column);
    if (column) {
      canvas.style.transform = '';
      canvas.style.width = '';
      wrap.style.height = '';
      reorder(canvas, layout); // the DOM is the reading order: no CSS `order`
      for (const t of $$('.bc-tile', canvas)) {
        Object.assign(t.style, { left: '', top: '', width: '', height: '' });
        // Nothing moves in the column (ADR 273): its tiles are no stops and have no hint of arrow keys.
        t.removeAttribute('tabindex');
        t.removeAttribute('aria-describedby');
        // With no tile stop, the Files and Calendar sections are the stops again (Enter on a section opens it).
        for (const section of $$('[data-cf-files], [data-cf-cal]', t)) section.tabIndex = 0;
      }
      if (typeof ProjectOverview === 'object') ProjectOverview.fit(canvas, false);
      window.ProjectCards?.fit(canvas, false); // rows hidden to fit a tile are shown again, and their "more" line goes
      return;
    }
    const s = scaleOf(wrap);
    canvas.style.width = `${B.W}px`;
    canvas.style.transform = `scale(${s})`;
    layout = opened(canvas, layout);
    wrap.style.height = `${B.height(layout) * s}px`;
    for (const t of $$('.bc-tile', canvas)) {
      const r = layout[t.dataset.tile];
      if (!r) continue;
      Object.assign(t.style, { left: `${r[0]}px`, top: `${r[1]}px`, width: `${r[2]}px`, height: `${r[3]}px` });
    }
    for (const t of $$('.bc-tile', canvas)) {
      t.tabIndex = 0;
      t.setAttribute('aria-describedby', HINT);
      // In a tile the tile is the stop, and Enter on it opens the Files and Calendar sections.
      for (const section of $$('[data-cf-files], [data-cf-cal]', t)) section.removeAttribute('tabindex');
    }
    window.ProjectCards?.fit(canvas);
    if (typeof ProjectOverview === 'object') ProjectOverview.fit(canvas);
  }

  // New card opened into its ask field: its tile at least a card's width and the ask's own height, what is under it
  // moved down while it is open. Drawn only: the layout kept is the one with the button (BoardCanvas.grown).
  function opened(canvas, layout) {
    const t = $('.bc-tile[data-tile="new-card"]', canvas);
    const r = layout['new-card'];
    if (!t || !r || !$('form.pc-ask', t)) return layout;
    const w = Math.max(r[2], B.KINDS.card.size[0]);
    Object.assign(t.style, { width: `${w}px`, height: 'auto' });
    return B.grown(layout, 'new-card', w, t.offsetHeight);
  }

  // The tile a press at `target` picks up, and its element on the canvas or in the flow; none in a field or the title.
  // `at` is where the press is ({ x, y, near }): in a scrolling list it picks the tile up only at its edge, to resize it.
  function tileAt(target, home, at) {
    if (!(target instanceof Element) || target.closest(FIELD) || target.closest('.cf-top, .cf-teamchips, .sp-needs, .cf-needs, .sp-teams')) return null;
    // On a phone's width the board is a column to read: its tiles are arranged on a wider screen.
    if (narrow(home)) return null;
    const t = target.closest('.bc-tile');
    if (t && target.closest(SCROLLING_LIST) && !(at && edgeAt(t, at.x, at.y, at.near))) return null; // in the flow (no tile yet) a press in the list picks the panel up as before
    if (t && home.contains(t)) return { id: t.dataset.tile, el: t };
    if (shown) return null;
    for (const [id, els] of tiles(home)) { const el = els.find((x) => x.contains(target)); if (el) return { id, el }; }
    return null;
  }
  // The side a point is near, on the canvas only: 'se' for the bottom right corner, null in the body.
  function edgeAt(el, x, y, near) {
    if (!el.classList.contains('bc-tile')) return null;
    const r = el.getBoundingClientRect();
    let edge = '';
    // A button (New card, New team) keeps its height: no top or bottom edge, or most of it would resize to nothing.
    if (B.resizesTall(el.dataset.tile, near)) { if (y < r.top + near) edge += 'n'; else if (y > r.bottom - near) edge += 's'; }
    if (x < r.left + near) edge += 'w'; else if (x > r.right - near) edge += 'e';
    return edge || null;
  }

  // ---------- a mouse or a pen ----------
  function down(e, home, c) {
    if (e.pointerType === 'touch' || e.button !== 0 || drag) return;
    const hit = tileAt(e.target, home, { x: e.clientX, y: e.clientY, near: EDGE.mouse });
    if (!hit) return;
    // A press on a tile's own scrollbar scrolls it.
    if (e.target === hit.el && (e.offsetX > hit.el.clientWidth || e.offsetY > hit.el.clientHeight)) return;
    press = { ...hit, x: e.clientX, y: e.clientY, edge: edgeAt(hit.el, e.clientX, e.clientY, EDGE.mouse), c, home };
  }
  function hover(e, home) {
    if (e.pointerType === 'touch' || e.buttons || drag) return;
    const t = e.target instanceof Element && e.target.closest('.bc-tile');
    for (const x of $$('.bc-tile[style*="cursor"]', home)) if (x !== t) x.style.cursor = '';
    if (t) t.style.cursor = CURSOR[edgeAt(t, e.clientX, e.clientY, EDGE.mouse)] || '';
  }
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    if (press && !drag && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) begin();
    if (drag) move(e.clientX, e.clientY);
  });
  window.addEventListener('pointerup', (e) => { if (e.pointerType !== 'touch') end(); });
  window.addEventListener('pointercancel', (e) => { if (e.pointerType !== 'touch') end(); });
  // The click that ends a drag clicks nothing.
  window.addEventListener('click', (e) => { if (swallow) { e.preventDefault(); e.stopPropagation(); swallow = false; } }, true);

  // ---------- a finger: a long press, then a drag ----------
  function touchDown(e, home, c) {
    if (e.touches.length !== 1 || drag) { cancelPress(); return; }
    const p = e.touches[0];
    const hit = tileAt(e.target, home, { x: p.clientX, y: p.clientY, near: EDGE.touch });
    if (!hit) return;
    press = { ...hit, x: p.clientX, y: p.clientY, edge: edgeAt(hit.el, p.clientX, p.clientY, EDGE.touch), c, home, touch: true };
    press.timer = setTimeout(() => {
      if (!press) return;
      press.held = true;
      press.el.classList.add('bc-held');
      navigator.vibrate?.(10);
    }, HOLD);
  }
  function touchMove(e) {
    if (!press?.touch) return;
    const p = e.touches[0];
    if (!press.held) {
      if (e.touches.length > 1 || Math.hypot(p.clientX - press.x, p.clientY - press.y) > TOUCH_SLOP) cancelPress();
      return;
    }
    e.preventDefault(); // held: the finger moves the tile, not the page
    if (!drag) begin();
    move(p.clientX, p.clientY);
  }
  function touchUp(e) {
    if (!press?.touch) return;
    if (press.held && e.cancelable) e.preventDefault(); // a long press opens nothing
    end();
  }
  function cancelPress() {
    if (!press) return;
    clearTimeout(press.timer);
    press.el?.classList.remove('bc-held');
    press = null;
  }

  // ---------- the drag ----------
  function begin() {
    const p = press;
    // The first drag of a project never arranged: the canvas starts from where the tiles stand in the flow.
    if (!shown) {
      const groups = tiles(p.home);
      const wrap = build(p.home, p.c, B.complete(B.measured(rects(groups, p.home), p.home.clientWidth), [...groups.keys()]));
      p.el = $(`.bc-tile[data-tile="${CSS.escape(p.id)}"]`, wrap) || p.el;
    }
    drag = { ...p, from: shown.layout };
    p.el.classList.remove('bc-held');
    p.el.classList.add('moving');
    document.body.classList.add('bc-dragging');
    window.getSelection?.()?.removeAllRanges();
  }
  function move(x, y) {
    const wrap = drag.el.closest('.bc-wrap');
    if (!wrap) return;
    const s = scaleOf(wrap);
    shown.layout = B.drag(drag.from, drag.id, drag.edge, (x - drag.x) / s, (y - drag.y) / s);
    place(wrap);
  }
  function end() {
    cancelPress();
    if (!drag) return;
    const d = drag;
    drag = null;
    d.el.classList.remove('moving');
    document.body.classList.remove('bc-dragging');
    swallow = !d.touch;
    setTimeout(() => { swallow = false; });
    const wrap = d.el.closest('.bc-wrap');
    if (wrap) reorder($('.bc-canvas', wrap), shown.layout); // dropped: the DOM follows what is seen
    if (shown.layout !== d.from || !d.c.layout) save(d.c, shown.layout);
  }

  // The tiles of `canvas` put in the order `layout` reads them, from the first that is out of place. Element.moveBefore keeps
  // a moved tile's focus and scroll; without it a tile is re-appended, which blurs the one that had the focus, so it is given
  // back. Done once a move settles, never on each arrow press. → whether anything moved.
  function reorder(canvas, layout) {
    const at = new Map(B.order(layout).map((id, i) => [id, i]));
    const have = $$('.bc-tile', canvas);
    const want = [...have].sort((a, b) => (at.get(a.dataset.tile) ?? at.size) - (at.get(b.dataset.tile) ?? at.size));
    const from = want.findIndex((t, i) => t !== have[i]);
    if (from < 0) return false;
    const was = document.activeElement;
    for (const t of want.slice(from)) { if (canvas.moveBefore) canvas.moveBefore(t, null); else canvas.append(t); }
    if (!canvas.moveBefore && was && was !== document.activeElement && canvas.contains(was)) was.focus({ preventScroll: true });
    return true;
  }
  // The tiles a move or a resize pushed down: those whose top grew, in the order the canvas reads them.
  function pushed(before, after, id) {
    const down = Object.keys(after).filter((k) => k !== id && before[k] && after[k][1] > before[k][1]);
    const at = new Map(B.order(after).map((k, i) => [k, i]));
    return down.sort((a, b) => at.get(a) - at.get(b));
  }

  // The keys of a focused tile: Enter or Space opens what its section does (Files, Calendar); the arrows move it and Shift and the
  // arrows resize it. A burst of arrows settles after 400 ms: the tiles are put in reading order in the DOM, the result is said
  // once through the page's own say() (#say), and the layout is saved.
  let moving = null; // { id, from, resized, c, wrap }: the burst now, from the layout before its first key
  function key(e, t, c) {
    if (e.target === t && (e.key === 'Enter' || e.key === ' ')) {
      const section = $('[data-cf-files], [data-cf-cal]', t);
      if (section) { e.preventDefault(); section.click(); }
      return;
    }
    const d = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[e.key];
    if (!d || e.target !== t || t.closest('.bc-column')) return;
    e.preventDefault();
    const id = t.dataset.tile;
    // The canvas this key is on, which a redraw may have built anew since the burst began: a burst does not go on across two.
    const wrap = t.closest('.bc-wrap');
    if (moving && (moving.id !== id || moving.wrap !== wrap)) settle();
    moving ||= { id, from: shown.layout, resized: false, c, wrap };
    moving.resized ||= e.shiftKey;
    shown.layout = B.drag(shown.layout, id, e.shiftKey ? 'se' : null, d[0], d[1]);
    place(wrap);
    clearTimeout(saving);
    saving = setTimeout(settle, 400);
  }
  function settle() {
    clearTimeout(saving);
    const m = moving;
    moving = null;
    // Another project is drawn now (the owner left this one): its layout is not this burst's to save.
    if (!m || !shown || shown.id !== m.c.id) return;
    // Never the canvas a redraw replaced: the one on screen, the same project's.
    const canvas = $('.bc-canvas', m.wrap.isConnected ? m.wrap : $('.bc-wrap'));
    if (canvas) { reorder(canvas, shown.layout); announce(m, canvas); }
    save(m.c, shown.layout);
  }
  // "Moved Calendar", or "Resized Calendar", and the tiles it pushed down: nothing when the key moved nothing (an edge).
  function announce(m, canvas) {
    const names = new Map($$('.bc-tile', canvas).map((t) => [t.dataset.tile, t.getAttribute('aria-label')]));
    const down = pushed(m.from, shown.layout, m.id).map((id) => names.get(id)).filter(Boolean);
    if (String(m.from[m.id]) === String(shown.layout[m.id]) && !down.length) return;
    const name = names.get(m.id) || '';
    const said = [m.resized ? tr('Resized {name}', { name }) : tr('Moved {name}', { name })];
    if (down.length) said.push(tr('{names} moved down', { names: down.join(', ') }));
    if (typeof say === 'function') say(said.join('. '));
  }

  // The layout kept on the project at once (the page draws it as it is), then sent; botdot's answer is drawn. The project is
  // the one the page holds now: the feed may have changed it since the drag began (#1884). A save botdot refuses puts it back
  // as it was and reads botdot's board again, so the refused arrangement does not stay on screen.
  async function save(c, layout) {
    clearTimeout(saving);
    const before = state.company?.id === c.id ? state.company : c;
    Company.put({ ...before, layout });
    try { Company.changed({ company: await api(Company.at('/company/layout'), { method: 'PUT', body: { layout } }) }); } catch (e) {
      toast(e.message, true);
      Company.put(before);
      await Company.load();
      Company.redraw();
    }
  }

  // While a tile is dragged the home is not drawn again: that would drop it.
  const busy = () => !!drag;

  // The board as the owner sees it now, for Tidy up (board-tidy): the canvas drawn, or the flow measured as the first
  // drag would; null without tiles.
  function seen(c) {
    if (shown && shown.id === c?.id) return shown.layout;
    const home = $('.cf-home');
    if (!home) return null;
    const groups = tiles(home);
    return groups.size ? B.complete(B.measured(rects(groups, home), home.clientWidth), [...groups.keys()]) : null;
  }

  window.BoardView = { apply, busy, seen, save, tiles, tileName, reorder, pushed, sig: () => [on()] };
})();
