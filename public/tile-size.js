// A tile's size, on Home and on the Board's page (ADR 323). A tile has one of four sizes (lib/tile-blocks.js SIZES): small,
// wide (two across), big (two across, two high) and row (the whole width). The server holds one per tile, so both pages
// draw the same. The owner sets it by dragging the tile's right edge, bottom edge or corner (it snaps to the nearest of
// the four as it goes), with Shift and the arrows on the focused tile, or with the choice in the change pop (board.js,
// openAsk); each ends in PUT /api/dashboard/tiles/:id/size (board.js, setTileSize).
//
// What is here has no page of its own: the sizes and their words, the pure steps (how many columns and rows a size takes,
// which size a drag has reached, the next size for a key), and the drag, which works on the size class of the tile's
// element (`size-wide`) and hands the end of it to the page's own save.

const TILE_SIZES = ['small', 'wide', 'big', 'row'];
// The words of the choice in the change pop. A function, so that they follow the language.
const tileSizeWords = () => ({ small: tr('Small'), wide: tr('Wide'), big: tr('Big'), row: tr('Full width') });
const canSize = () => (state.features || []).includes('tile-size');
const sizeOfTile = (t) => t.size || (t.wide ? 'wide' : 'small');

// The three handles of a tile: its right edge, its bottom edge and its corner. Nothing on a server without `tile-size`.
const tileHandlesHTML = () => (canSize()
  ? ['e', 's', 'se'].map((h) => `<span class="tile-rz ${h}" data-rz="${h}" aria-hidden="true"></span>`).join('')
  : '');

// [columns, rows] a size takes in a grid of `cols` columns. A grid of one column draws every size one wide.
function tileSpan(size, cols) {
  const two = Math.min(2, cols);
  return { small: [1, 1], wide: [two, 1], big: [two, 2], row: [cols, 1] }[size] || [1, 1];
}

// The size a drag has reached: the nearest of the four to where the tile's edge is, `dCols` columns and `dRows` rows
// beyond where it started (fractions: the pointer is between two). Where two are as near, the tile keeps its own.
function snapTileSize(from, cols, dCols, dRows) {
  const [c0, r0] = tileSpan(from, cols);
  const c = c0 + dCols, r = r0 + dRows;
  const away = (s) => { const [sc, sr] = tileSpan(s, cols); return (sc - c) ** 2 + (sr - r) ** 2; };
  let best = from, bestAway = away(from);
  for (const s of TILE_SIZES) if (away(s) < bestAway - 1e-9) { best = s; bestAway = away(s); }
  return best;
}

// Shift and an arrow on a focused tile: right and down make it larger, left and up smaller, one size a step, and it
// stops at the first and the last. Returns the size, or null when the key is not a step (or there is no step to take).
const SIZE_KEYS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
function tileSizeKey(e, size) {
  const by = SIZE_KEYS[e.key];
  if (!by || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return null;
  const to = TILE_SIZES[Math.max(0, Math.min(TILE_SIZES.length - 1, TILE_SIZES.indexOf(size) + by))];
  return to === size ? null : to;
}

// The release of a drag is not a tap: the click that follows it, on the tile or on what it was let go over, is dropped
// (a pointercancel, a touch taken over by a scroll, is followed by no click; the next press drops this too).
function dropNextClick() {
  const drop = () => { removeEventListener('click', swallow, true); removeEventListener('pointerdown', drop, true); };
  const swallow = (c) => { c.stopPropagation(); c.preventDefault(); drop(); };
  addEventListener('click', swallow, true);
  addEventListener('pointerdown', drop, true);
}

// The drag. `sel` finds the element that carries the size class from a handle (the Board's tile, Home's tile with its
// button), `idOf` its tile's id, `save(id, size)` is what letting go does. One listener on the page's root, once.
let resizing = null; // { el, id, from, size, cols, ... } while a handle is held
const tileResizing = () => !!resizing;
const sizeClass = (el, size) => { el.classList.remove(...TILE_SIZES.map((s) => `size-${s}`)); el.classList.add(`size-${size}`); };
function wireTileResize(root, { sel, idOf, save, redraw }) {
  if (root.dataset.edgesWired) return; // not data-rz: that is the handles' own attribute
  root.dataset.edgesWired = '1';
  root.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest?.('[data-rz]');
    const el = handle?.closest(sel);
    if (!handle || !el || e.button || resizing) return;
    const grid = el.parentElement;
    const css = getComputedStyle(grid);
    const tracks = css.gridTemplateColumns.split(' ').filter((x) => parseFloat(x) > 0); // a column with nothing in it has no width
    const cols = tracks.length;
    if (cols < 2) return; // one column: every size is one wide
    const colGap = parseFloat(css.columnGap) || 0, rowGap = parseFloat(css.rowGap) || 0;
    const from = TILE_SIZES.find((s) => el.classList.contains(`size-${s}`)) || 'small';
    const rows = tileSpan(from, cols)[1];
    const rowH = (el.getBoundingClientRect().height - (rows - 1) * rowGap) / rows;
    e.preventDefault(); // no text selection, and no drag of the tile itself
    const wasDraggable = el.draggable;
    el.draggable = false;
    resizing = { el, id: idOf(el), from, size: from, x: e.clientX, y: e.clientY, cols, cell: (parseFloat(tracks[0]) || 1) + colGap, line: rowH + rowGap, edge: handle.dataset.rz };
    el.classList.add('rz-live');
    const move = (ev) => {
      const r = resizing;
      if (!r) return;
      const size = snapTileSize(r.from, r.cols, r.edge.includes('e') ? (ev.clientX - r.x) / r.cell : 0, r.edge.includes('s') ? (ev.clientY - r.y) / r.line : 0);
      if (size === r.size) return;
      r.size = size;
      sizeClass(r.el, size);
    };
    const escape = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); end({ type: 'cancel' }); } }; // Esc drops it
    const end = (ev) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      removeEventListener('keydown', escape, true);
      const r = resizing;
      resizing = null;
      if (!r) return;
      r.el.classList.remove('rz-live');
      r.el.draggable = wasDraggable;
      const keep = ev.type === 'pointerup' && r.size !== r.from;
      if (!keep) sizeClass(r.el, r.from); // cancelled, or let go where it began
      if (keep) save(r.id, r.size);
      else redraw();
      if (ev.type !== 'pointercancel') dropNextClick();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
    addEventListener('keydown', escape, true); // first: the list's Esc (the Chief) sees it handled
  });
}
