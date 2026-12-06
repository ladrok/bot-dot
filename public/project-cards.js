// Cards made by Claude on a project's board (#775, ADR 123), at the top of the floor. A dashed "New card" turns in
// place into the ask field; the Chief's questions follow in the same place (dashes for how far, earlier answers as
// chips, ready answers and an Other field); while a run builds the card it shows the card's title, a shimmer, one live
// line and a bar; a card built a moment ago has a green outline. Each card: refresh, and a menu Change, Refresh,
// Remove. Everything on a card is the Chief's or the owner's text, drawn as text. company-home.js puts the row on the
// floor (Company.cards.html) and wires it (Company.cards.wire).
(() => {
  const ICON = {
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    go: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
    more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg>',
    pen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  };
  // The ask field that is open: 'new', a card's id (Change), or null. The card whose menu is open.
  let open = null;
  let menu = null;
  // Cards seen building, and those built a moment ago (a green outline for a few seconds).
  const wasBuilding = new Set();
  const fresh = new Set();
  const FRESH_MS = 4000;
  // Cards the owner closed (X on the questions) or removed, until the server answers: gone from the row at once, a
  // closed Change back as the card it was. A refusal puts them back. A removed card stands as "Removed · Undo" in its
  // place for a few seconds (`removeHolds`, public/undo.js), and its DELETE is sent after them (#1882).
  const closing = new Set();
  const removing = new Set();
  const removeHolds = Undo.holds();

  const on = () => (state.features || []).includes('project-cards');
  const tone = (t) => (t === 'ok' || t === 'bad' || t === 'muted' ? ` ${t}` : '');
  // A card with larger text takes the row's whole width, so its number still fits.
  const wide = (c) => (c.state === 'asking' || c.body?.show === 'table' || c.textSize > 1 ? ' wide' : c.body?.show === 'list' ? ' tall' : '');

  // ---------- a card ----------
  function bars(list) {
    const hi = Math.max(...list.map((b) => b.value), 1);
    return `<div class="pc-bars">${list.map((b, i) => `<span class="pc-bar${i === list.length - 1 ? ' last' : ''}"><i style="height:${Math.max(4, Math.round((b.value / hi) * 100))}%"></i><small>${esc(b.label)}</small></span>`).join('')}</div>`;
  }
  // The row of cards shows the first FLOW items or rows; a card on an arranged board as many as its height holds (fit).
  const FLOW = { list: 5, rows: 6 };
  const more = (i, n) => (i >= n ? ' class="pc-more"' : '');
  function list(items) {
    return `<ul class="pc-list pc-fit">${items.map((x, i) => {
      const inner = `${x.ref ? `<span class="pc-ref">${esc(x.ref)}</span>` : ''}<span class="pc-text">${esc(x.text)}</span>${x.tag ? `<span class="kit-pill ${x.level ? kitLevel(x.level) : 'info'}">${esc(x.tag)}</span>` : ''}`;
      return `<li${more(i, FLOW.list)}>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${inner}</a>` : inner}</li>`;
    }).join('')}</ul>`;
  }
  function table(rows) {
    return `<table class="pc-table"><tbody class="pc-fit">${rows.map((r, i) => `<tr${more(i, FLOW.rows)}><td>${esc(r.label)}</td><td class="num">${esc(r.value)}</td><td class="num pc-sub${tone(r.tone)}">${r.change ? esc(r.change) : ''}</td></tr>`).join('')}</tbody></table>`;
  }
  function bodyHTML(b) {
    const big = `<div class="pc-big"><b>${esc(b.value)}</b>${b.sub ? `<span class="pc-sub${tone(b.tone)}">${esc(b.sub)}</span>` : ''}</div>`;
    const more = b.show === 'spark' ? kitSpark(b.points, b.tone === 'bad' ? 'var(--err)' : 'var(--ok)')
      : b.show === 'bars' ? bars(b.bars) : b.show === 'list' ? list(b.list) : b.show === 'table' ? table(b.rows) : '';
    return big + more;
  }
  const stepText = (s) => (!s ? tr('Starting') : s.kind === 'search' ? (s.what ? tr('Searching {what}', { what: s.what }) : tr('Searching the web')) : s.what ? tr('Reading {what}', { what: s.what }) : tr('Reading'));
  // How large a card's text is drawn (card-text-size): its normal size times one of these, from the card's menu.
  const SIZES = [1, 1.25, 1.5, 2];
  const sizeOf = (c) => (SIZES.includes(c.textSize) ? c.textSize : 1);
  const sizing = () => (state.features || []).includes('card-text-size');
  let sizeSent = 0;
  function sizeHTML(c) {
    const at = SIZES.indexOf(sizeOf(c));
    return `<div class="pc-size" role="group">
      <button type="button" role="menuitem" data-pc-size="${esc(c.id)}" data-pc-step="-1" aria-label="${tr('Smaller text')}" title="${tr('Smaller text')}"${at <= 0 ? ' disabled' : ''}>A</button>
      <button type="button" role="menuitem" data-pc-size="${esc(c.id)}" data-pc-step="1" aria-label="${tr('Larger text')}" title="${tr('Larger text')}"${at >= SIZES.length - 1 ? ' disabled' : ''}>A</button>
    </div>`;
  }
  // How often a card is read again (#1886, `every`, with card-cadence): said as text on its menu, never a picker. A server
  // that does not send it says nothing.
  const everyText = (c) => (c.every === 'day' ? tr('Updates daily') : c.every === 'week' ? tr('Updates weekly') : c.every === 'month' ? tr('Updates monthly') : c.every === 'manual' ? tr('Updates only when you refresh it') : '');
  function menuHTML(c) {
    const every = everyText(c);
    return `<div class="pc-menu" role="menu">${sizing() ? sizeHTML(c) : ''}
      <button type="button" role="menuitem" data-pc-change="${esc(c.id)}">${ICON.pen}${tr('Change')}</button>
      <button type="button" role="menuitem" data-pc-refresh="${esc(c.id)}"${c.state === 'building' || waits(c) ? ' disabled' : ''}>${ICON.refresh}${tr('Refresh')}</button>
      <button type="button" role="menuitem" class="danger" data-pc-remove="${esc(c.id)}">${ICON.trash}${tr('Remove')}</button>
      ${every ? `<div class="pc-every">${esc(every)}</div>` : ''}
    </div>`;
  }
  // How fresh a card's value is (#1881, docs/api.md): `readAt` is its last try that drew a body, `triedAt` its last try.
  // Stale: the last refresh failed over the body it keeps. The line is muted, under the body; tick() moves its age on.
  const stale = (c) => c.state === 'failed' && !!c.body && Date.parse(c.triedAt) > Date.parse(c.readAt);
  const ageText = (at, isStale) => (isStale ? tr("Couldn't refresh · from {when}", { when: ago(at) }) : tr('Updated {when}', { when: ago(at) }));
  function ageHTML(c, said) {
    if (!c.body || c.state === 'asking') return '';
    if (c.state === 'building') return c.readAt ? `<div class="pc-age">${tr('Updating…')}</div>` : '';
    if (c.state !== 'failed' && !c.readAt) return '';
    if (!stale(c)) return c.state === 'failed' ? `<div class="pc-age stale" title="${esc(said)}">${esc(said)}</div>` : `<div class="pc-age" data-pc-at="${esc(c.readAt)}">${esc(ageText(c.readAt, false))}</div>`;
    return `<div class="pc-age stale" data-pc-at="${esc(c.readAt)}" data-pc-stale title="${esc(said)}">${esc(ageText(c.readAt, true))}</div>`;
  }
  // A card in the line of builds, one at a time (#1880, `queued`: how many builds are before it, 0 starts next): it says so.
  const waits = (c) => Number.isInteger(c.queued);
  const queuedHTML = (c) => `<div class="pc-queued">${c.queued <= 0 ? tr('Starts next') : tr('Waiting its turn · {n} ahead', { n: c.queued })}</div>`;
  function cardHTML(c) {
    const busy = c.state === 'building';
    const head = `<div class="pc-head"><span class="pc-title">${esc(c.title || c.ask)}</span>
      <button type="button" class="icon-btn pc-icon${busy ? ' spin' : ''}" data-pc-refresh="${esc(c.id)}" aria-label="${tr('Refresh')}" title="${tr('Refresh')}"${busy || waits(c) ? ' disabled' : ''}>${ICON.refresh}</button>
      <button type="button" class="icon-btn pc-icon" data-pc-menu="${esc(c.id)}" aria-label="${tr('More')}" aria-expanded="${menu === c.id}">${ICON.more}</button>
      ${menu === c.id ? menuHTML(c) : ''}</div>`;
    if (busy && !c.body) {
      const width = Math.min(92, 12 + (c.steps || 0) * 14);
      return `<div class="pc-card building" data-pc-card="${esc(c.id)}">${head}
        <div class="pc-shimmer"><i class="w1"></i><i class="w2"></i><i class="w3"></i></div>
        <div class="pc-step">${chiefFigure('sm')}<span>${esc(stepText(c.step))}</span></div>
        <div class="pc-progress"><i style="width:${width}%"></i></div></div>`;
    }
    // A card that needs one of the owner's servers no login of the project reaches (#804): which, and Add login.
    const login = c.state === 'failed' && c.needsLogin && (state.features || []).includes('project-logins');
    const said = login ? tr('No login for {host}', { host: c.needsLogin }) : c.error || tr('Could not build it');
    // A failed card with a body says it in its age line, with why in the title; the whole error is for one with none.
    const failed = c.state === 'failed' ? `${c.body ? '' : `<div class="pc-failed" title="${esc(said)}">${esc(said)}</div>`}${login ? `<button type="button" class="btn sm pc-login" data-pc-login>${tr('Add login')}</button>` : ''}` : '';
    const size = sizeOf(c) !== 1 ? ` style="--pc-text:${sizeOf(c)}"` : '';
    return `<div class="pc-card${wide(c)}${fresh.has(c.id) ? ' fresh' : ''}${c.state === 'failed' ? ' failed' : ''}" data-pc-card="${esc(c.id)}"${size}>${head}${c.body ? bodyHTML(c.body) : ''}${ageHTML(c, said)}${failed}${waits(c) ? queuedHTML(c) : ''}</div>`;
  }

  // A removed card's place for a few seconds: "Removed · Undo". It keeps the card's id, so on an arranged board it stands in the card's tile.
  const undoHTML = (cid) => `<div class="pc-card pc-undo" data-pc-card="${esc(cid)}"><span>${tr('Removed')} · <button type="button" data-pc-undo="${esc(cid)}">${tr('Undo')}</button></span></div>`;

  // ---------- the ask and the questions ----------
  function askHTML(value, cid = '') {
    return `<form class="pc-ask wide" id="pc-ask" data-pc-for="${esc(cid)}">${chiefFigure()}
      <input name="ask" autocomplete="off" maxlength="200" value="${esc(value)}" aria-label="${tr('New card')}" />
      <button type="submit" class="pc-go" aria-label="${tr('Send')}">${ICON.go}</button>
      <button type="button" class="icon-btn" data-pc-close aria-label="${tr('Close')}">${ICON.x}</button></form>`;
  }
  function questionsHTML(c) {
    const qs = c.questions || [];
    const q = qs[c.answers.length];
    const dashes = qs.length > 1 ? `<span class="pc-dashes">${qs.map((_, i) => `<i class="${i < c.answers.length ? 'done' : i === c.answers.length ? 'now' : ''}"></i>`).join('')}</span>` : '';
    // The ask stands in the head until the Chief names the card: not twice.
    const said = [...(c.title && c.title !== c.ask ? [`<span class="pc-said"><span class="co-chip on">${esc(c.ask)}</span></span>`] : []), ...c.answers.map((a) => `<span class="pc-said">${esc(a.q)}<span class="co-chip on">${esc(a.a)}</span></span>`)].join('');
    // Every question answered: the card waits for its build (`queued`), or the Chief still thinks of its questions.
    const now = !q ? (c.questions && waits(c) ? queuedHTML(c) : `<div class="pc-wait" role="img" aria-label="${tr('Thinking of questions…')}"><i></i><i></i><i></i></div>`)
      : `<div class="pc-q">${esc(q.q)}</div>
        <div class="pc-choices">${q.choices.map((x) => `<button type="button" class="co-chip" data-pc-pick="${esc(x)}">${esc(x)}</button>`).join('')}</div>
        <form class="pc-other" data-pc-other="${esc(c.id)}"><input name="other" autocomplete="off" maxlength="120" placeholder="${tr('Other')}" aria-label="${tr('Other')}" /><button type="submit" class="pc-go" aria-label="${tr('Send')}">${ICON.go}</button></form>`;
    return `<div class="pc-questions wide" data-pc-asking="${esc(c.id)}">
      <div class="pc-qhead">${chiefFigure('sm')}<b>${esc(c.title || c.ask)}</b>${dashes}<button type="button" class="icon-btn" data-pc-cancel="${esc(c.id)}" aria-label="${tr('Close')}">${ICON.x}</button></div>
      <div class="pc-saids">${said}</div>${now}</div>`;
  }

  // The pieces of the board the owner can add (#780), as picks under the ask of a new card.
  function picksHTML(c) {
    const left = Company.missing(c);
    return left.length ? `<div class="pc-picks wide">${left.map((k) => `<button type="button" class="co-chip" data-pc-piece="${k}">${ICON.plus}${esc(Company.pieceLabel(k))}</button>`).join('')}</div>` : '';
  }

  // ---------- the row ----------
  // The project the row was drawn for, so a pick adds to its board.
  let shown = null;
  function html(c) {
    if (!on() || c.phase !== 'running') return '';
    shown = c;
    const cards = c.cards || [];
    for (const k of cards) {
      if (k.state === 'building') wasBuilding.add(k.id);
      else if (wasBuilding.delete(k.id) && k.state === 'ready') { fresh.add(k.id); setTimeout(() => { fresh.delete(k.id); Company.redraw(); }, FRESH_MS); }
    }
    if (menu && !cards.some((k) => k.id === menu)) menu = null;
    if (open && open !== 'new' && !cards.some((k) => k.id === open)) open = null;
    const items = cards.filter((k) => !(removing.has(k.id) && !removeHolds.has(k.id)) && !(closing.has(k.id) && k.state === 'asking' && !k.changing))
      .map((k) => (removing.has(k.id) ? undoHTML(k.id) : open === k.id ? askHTML(k.title || k.ask, k.id) : closing.has(k.id) && k.state === 'asking' ? cardHTML({ ...k, state: 'ready' }) : k.state === 'asking' ? questionsHTML(k) : cardHTML(k)));
    const full = cards.length >= 12;
    const tail = open === 'new' ? askHTML('') + picksHTML(c) : full ? '' : `<button type="button" class="pc-new" data-pc-new>${ICON.plus}${tr('New card')}</button>`;
    return `<div class="pc-row">${items.join('')}${tail}</div>`;
  }

  // A change to a card: the answer is the project as it is now. What the server refuses is said in its words.
  async function send(path, method, body) {
    try { Company.changed({ company: await api(Company.at(path), { method, body }) }); return true; } catch (e) { toast(e.message, true); Company.redraw(); return false; }
  }
  const at = (cid, tail = '') => `/company/cards/${encodeURIComponent(cid)}${tail}`;
  function close() { open = null; Company.redraw(); }
  // Off the row now, sent after: the server's answer, or its refusal, draws the row again.
  function leave(set, cid, path, method) {
    set.add(cid);
    Company.redraw();
    send(path, method, {}).finally(() => { set.delete(cid); Company.redraw(); });
  }
  // Remove: the card stands as "Removed · Undo" for a few seconds (the focus on Undo), then the DELETE goes, or as the
  // page is left; Undo sends nothing, so the card comes back as it was. The address is made now, for this project.
  function removeCard(cid) {
    const url = Company.at(at(cid));
    removing.add(cid);
    removeHolds.start(cid, async ({ leaving }) => {
      Company.redraw(); // its line goes
      try { Company.changed({ company: await api(url, { method: 'DELETE', body: {}, ...(leaving ? { keepalive: true } : {}) }) }); } catch (e) { toast(e.message, true); }
      removing.delete(cid);
      Company.redraw();
    });
    Company.redraw();
    document.querySelector(`[data-pc-undo="${CSS.escape(cid)}"]`)?.focus();
  }
  addEventListener('pagehide', () => { removeHolds.flush(); });

  function wire(root) {
    // On an arranged board the cards stand in the canvas's tiles, out of their row (board-canvas-view.js).
    if (!$('.pc-row, [data-pc-new], [data-pc-card], [data-pc-asking], #pc-ask', root)) return;
    $('[data-pc-new]', root)?.addEventListener('click', () => { open = 'new'; menu = null; Company.redraw(); $('#pc-ask input')?.focus(); });
    $('[data-pc-close]', root)?.addEventListener('click', close);
    const ask = $('#pc-ask', root);
    if (ask) {
      ask.ask.onkeydown = (e) => { if (e.key === 'Escape') close(); };
      ask.onsubmit = async (e) => {
        e.preventDefault();
        const text = ask.ask.value.trim();
        const button = ask.querySelector('.pc-go');
        if (!text || button.disabled) return;
        button.disabled = true;
        const cid = ask.dataset.pcFor;
        const was = open;
        open = null;
        if (!(await send(cid ? at(cid) : '/company/cards', cid ? 'PUT' : 'POST', { ask: text }))) { open = was; Company.redraw(); const now = $('#pc-ask input'); if (now) now.value = text; }
      };
    }
    $$('[data-pc-piece]', root).forEach((b) => (b.onclick = () => {
      b.disabled = true;
      open = null;
      send('/company', 'PATCH', { board: [...(shown?.board || []), b.dataset.pcPiece] });
    }));
    const answer = (cid, text) => send(at(cid, '/answer'), 'POST', { text });
    $$('[data-pc-pick]', root).forEach((b) => (b.onclick = () => { b.disabled = true; answer(b.closest('[data-pc-asking]').dataset.pcAsking, b.dataset.pcPick); }));
    // Every asking card has its own Other field: each form sends its own card's answer.
    $$('[data-pc-other]', root).forEach((f) => (f.onsubmit = (e) => {
      e.preventDefault();
      const text = f.other.value.trim();
      if (!text) return;
      f.other.value = '';
      answer(f.dataset.pcOther, text);
    }));
    $$('[data-pc-cancel]', root).forEach((b) => (b.onclick = () => leave(closing, b.dataset.pcCancel, at(b.dataset.pcCancel, '/cancel'), 'POST')));
    $$('[data-pc-menu]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); menu = menu === b.dataset.pcMenu ? null : b.dataset.pcMenu; Company.redraw(); }));
    $$('[data-pc-refresh]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); menu = null; b.disabled = true; send(at(b.dataset.pcRefresh, '/refresh'), 'POST', {}); }));
    $$('[data-pc-change]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); menu = null; open = b.dataset.pcChange; Company.redraw(); const input = $('#pc-ask input'); if (input) { input.focus(); input.select(); } }));
    $$('[data-pc-login]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); Company.openSettings('logins'); }));
    // Text size: drawn at once, the menu stays open for the next step; botdot's answer draws it again.
    $$('[data-pc-size]', root).forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      const k = (shown?.cards || []).find((x) => x.id === b.dataset.pcSize);
      const to = k && SIZES[SIZES.indexOf(sizeOf(k)) + Number(b.dataset.pcStep)];
      if (!to) return;
      const was = k.textSize;
      const step = b.dataset.pcStep;
      const mine = ++sizeSent;
      k.textSize = to;
      Company.redraw();
      // The focus stays on the A pressed (or the other, at the end), for a keyboard's next step.
      const again = (sel) => $(`[data-pc-size="${CSS.escape(k.id)}"]${sel}:not(:disabled)`);
      (again(`[data-pc-step="${step}"]`) || again(''))?.focus();
      // Only the last step's refusal puts a size back: an earlier one is already overtaken.
      send(at(k.id), 'PUT', { textSize: to }).then((ok) => { if (!ok && mine === sizeSent) { k.textSize = was; Company.redraw(); } });
    }));
    $$('[data-pc-remove]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); menu = null; removeCard(b.dataset.pcRemove); }));
    $$('[data-pc-undo]', root).forEach((b) => (b.onclick = () => {
      const cid = b.dataset.pcUndo;
      if (!removeHolds.cancel(cid)) return;
      removing.delete(cid);
      Company.redraw();
      document.querySelector(`[data-pc-menu="${CSS.escape(cid)}"]`)?.focus();
    }));
    if (menu) document.addEventListener('click', () => { if (menu) { menu = null; Company.redraw(); } }, { once: true });
  }

  // A card on an arranged board (board-canvas-view.js) shows as many whole items or rows as its height holds, one at
  // least: resized taller, it shows more of what it read.
  function fit(root) {
    for (const card of $$('.pc-card', root)) {
      const rows = $$('.pc-fit > *', card);
      if (!rows.length) continue;
      for (const r of rows) r.style.display = '';
      for (let n = rows.length - 1; n > 0 && card.scrollHeight > card.clientHeight; n--) rows[n].style.display = 'none';
    }
  }

  // The ages move on every half minute, in place: no redraw, so a typed word and the focus stay where they are.
  function tick() { for (const el of $$('[data-pc-at]')) el.textContent = ageText(el.dataset.pcAt, 'pcStale' in el.dataset); }
  setInterval(() => { if (!document.hidden) tick(); }, 30_000);

  // The fields the floor keeps when it is drawn again: the ask, and the Other field of each card that asks, by its id.
  const fields = () => ['#pc-ask input', ...(shown?.cards || []).filter((k) => k.state === 'asking').map((k) => `[data-pc-other="${CSS.escape(k.id)}"] input`)];
  window.ProjectCards = { html, wire, fit, tick, get FIELDS() { return fields(); }, FLOW };
})();
