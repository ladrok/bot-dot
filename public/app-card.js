// An app card on the Board (ADR 353, #2225): the page tile of an interactive page, drawn as the page itself in a frame,
// sized to its content, with a small "App" badge and a menu: Open full screen, Change it…, Versions, Reset its data and
// Remove from Board. The frame is the one of the viewer (sandbox="allow-scripts" and nothing more, on the sandbox's
// own address): what it saves and how high it is arrive through app-frame.js. A machine without that address, or a
// server without `app-tiles`, sends no `app` on the tile, and the tile is drawn as it was.
const AppCard = (() => {
  const heights = new Map(); // tile id -> the height its frame last said it has, kept while the Board is drawn again
  let menuFor = null; // the tile whose menu is open

  const can = () => (state.features || []).includes('app-tiles');
  const isApp = (t) => can() && t.kind === 'page' && t.page?.kind === 'interactive' && !!t.app?.frame && AppFrame.isFrame(t.app.frame);
  const sizeOf = (t) => (typeof sizeOfTile === 'function' ? sizeOfTile(t) : 'wide');

  const MORE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg>';
  const ICON = {
    full: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
    pen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/></svg>',
    versions: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v5l3 2"/><circle cx="12" cy="12" r="8"/></svg>',
    reset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v4.5h-4.5"/></svg>',
    remove: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13"/></svg>',
  };

  // The card: its head (the page mark, the title, the badge, the menu) and the frame, as high as it last said it is.
  function html(t) {
    const h = heights.get(t.id) || AppFrame.HEIGHT.first;
    const title = esc(t.title);
    return `<div class="tile kind-page kind-app size-${esc(sizeOf(t))}" data-tile="${esc(t.id)}" data-app-tile role="group" aria-label="${title}">
    <div class="tile-head app-head"><span class="tile-page">${PAGE_ICON}</span><span class="tile-title">${title}</span><span class="app-badge">${tr('App')}</span>
      <button type="button" class="tile-edit app-menu-btn" data-app-menu aria-haspopup="menu" aria-expanded="false" aria-label="${tr('More')}" title="${tr('More')}">${MORE}</button></div>
    <div class="app-wrap" style="height:${h}px"><iframe class="app-frame" sandbox="allow-scripts" src="${esc(t.app.frame)}" referrerpolicy="no-referrer" title="${title}" allow="fullscreen 'none'"></iframe></div>
  </div>`;
  }

  const menuOpen = () => !!document.querySelector('.app-menu');
  function closeMenu({ focus = false } = {}) {
    const was = menuFor;
    menuFor = null;
    document.querySelectorAll('.app-menu').forEach((m) => m.remove());
    document.querySelectorAll('[data-app-menu]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    if (focus && was) document.querySelector(`[data-tile="${CSS.escape(was)}"] [data-app-menu]`)?.focus();
  }
  // Escape and a click beside close it, as the other menus of the Board (board-menu.js).
  let owner = null;
  const menuOwner = () => (owner ||= window.BoardMenu?.register({
    isOpen: menuOpen,
    contains: (el) => !!el?.closest?.('.app-menu, [data-app-menu]'),
    close: closeMenu,
  }));

  const pageOf = (t) => ({ botId: t.page.bot, slug: t.page.slug, title: t.title, bot: t.page.bot === Pages.CHIEF ? chiefTitle() : botById(t.page.bot)?.name || '' });
  const routeOf = (t) => `/bots/${encodeURIComponent(t.page.bot)}/pages/${encodeURIComponent(t.page.slug)}`;

  // "Change it…": the Chief's chat, its message box started with the page mentioned, for the owner to finish.
  function change(t) {
    const bot = t.page.bot === Pages.CHIEF ? '' : botById(t.page.bot)?.name || '';
    const mention = `@${bot ? `${Mentions.shortName(bot)}/` : ''}${Mentions.shortName(t.title)} `;
    openChiefChat(null);
    const box = $('#view-chief form.composer')?.text;
    if (!box) return;
    box.value = mention;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }
  function fullScreen(t) {
    const p = pageOf(t);
    if (p.botId === Pages.CHIEF) setView('chief'); else setView('bot', p.botId);
    DocViewer.open({ src: `/bots/${encodeURIComponent(p.botId)}/pages/${encodeURIComponent(p.slug)}`, name: p.title, from: p.bot, page: { botId: p.botId, slug: p.slug }, full: true });
  }
  async function versions(t) {
    let v;
    try { v = await api(`${routeOf(t)}?view=1`); } catch (e) { return toast(e.message, true); }
    if (!v?.interactive) return;
    const r = await Pages.openVersions(t.page.bot, v.page, v.interactive);
    if (r?.current) loadDash(true);
    else if (r?.show) {
      const p = pageOf(t);
      setView(p.botId === Pages.CHIEF ? 'chief' : 'bot', p.botId);
      DocViewer.open({ src: `${routeOf(t)}?version=${r.show}`, name: p.title, from: p.bot, page: { botId: p.botId, slug: p.slug } });
    }
  }
  // Reset: what the app saved is erased, on every device; the app starts empty. Asked first.
  async function reset(t) {
    if (!(await askFirst(`${tr('Reset the data of “{title}”?', { title: t.title })}\n\n${tr('Everything the app saved is erased, on all your devices, and the app starts empty.')}`, tr('Reset')))) return;
    try { await api(`${routeOf(t)}/data?source=${encodeURIComponent(AppFrame.me)}`, { method: 'DELETE' }); } catch (e) { return toast(e.message, true); }
    AppFrame.forget(t.page.bot, t.page.slug);
    document.querySelectorAll(`[data-tile="${CSS.escape(t.id)}"] .app-frame`).forEach((f) => { f.src = f.src; }); // it loads again, with nothing saved
    toast(tr('The data of the app was reset'));
  }
  async function remove(t) {
    try { await api(`${routeOf(t)}/board`, { method: 'PUT', body: { on: false } }); } catch (e) { return toast(e.message, true); }
    loadDash(true);
  }

  function openMenu(t, btn) {
    closeMenu();
    menuFor = t.id;
    btn.setAttribute('aria-expanded', 'true');
    const item = (what, icon, label, cls = '') => `<button type="button" role="menuitem" class="${cls}" data-app-do="${what}">${icon}${label}</button>`;
    btn.closest('.tile-head').insertAdjacentHTML('beforeend', `<div class="pc-menu app-menu" role="menu" aria-label="${esc(t.title)}">
      ${item('full', ICON.full, tr('Open full screen'))}${canAsk() ? item('change', ICON.pen, tr('Change it…')) : ''}${item('versions', ICON.versions, tr('Versions'))}${item('reset', ICON.reset, tr('Reset its data…'))}${item('remove', ICON.remove, tr('Remove from Board'), 'danger')}</div>`);
    const menu = $('.app-menu', btn.closest('.tile-head'));
    const o = menuOwner();
    if (o) menu.onkeydown = (e) => window.BoardMenu.keys(e, menu, o);
    const act = { full: fullScreen, change, versions, reset, remove };
    $$('[data-app-do]', menu).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); closeMenu({ focus: true }); act[b.dataset.appDo](t); }));
    window.BoardMenu?.focusFirst(menu);
  }

  // After the Board is drawn: each card's frame is held (it is handed its data when it loads, and says how high it is),
  // and its menu button opens the menu. A card drawn again with the same frame loads it again with the data kept.
  function wire(root, tiles) {
    $$('[data-app-tile]', root).forEach((el) => {
      const t = tiles.find((x) => x.id === el.dataset.tile);
      if (!t) return;
      const wrap = $('.app-wrap', el);
      AppFrame.hold($('.app-frame', el), {
        botId: t.page.bot, slug: t.page.slug, rev: t.app.rev,
        onHeight: (h) => { heights.set(t.id, h); wrap.style.height = `${h}px`; },
      });
      const btn = $('[data-app-menu]', el);
      btn.onpointerdown = (e) => e.stopPropagation();
      btn.onclick = (e) => { e.stopPropagation(); if (menuFor === t.id) closeMenu({ focus: true }); else openMenu(t, btn); };
    });
  }

  // Whether the owner is working in an app now: a frame has the focus. The Board is not drawn again under their hands
  // (a drawing loads each frame again); it is drawn when they leave it.
  const inside = () => !!document.activeElement?.classList?.contains('app-frame');
  // What the Board's drawn-again check goes by: whether a tile is drawn as a card, not its signed address or its data's
  // revision, which change with each read of the Board and each save, and would load every frame again for nothing.
  const looks = (tiles) => tiles.map((t) => (t.app ? { ...t, app: { card: isApp(t) } } : t));

  // The Board waits to be drawn until they leave the app: when the window has the focus again, or a moment after the focus left the frame.
  let waiting = false;
  function later() {
    if (waiting) return;
    waiting = true;
    const poll = setInterval(() => {
      if (inside()) return;
      clearInterval(poll);
      waiting = false;
      if (state.view === 'dashboard') renderDashboard();
    }, 700);
  }

  return { isApp, html, wire, inside, later, looks, closeMenu };
})();
