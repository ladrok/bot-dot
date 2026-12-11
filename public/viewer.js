// The document viewer (#251; docs/api.md, "The document viewer"): a file a bot attached, one of a bot's files, the
// owner's own file sent to a bot, or a file a path in a bot's reply names, opened on this page instead of downloaded.
// Beside the chat in a wide window, over it in a narrow one. botdot sends the file's start as JSON (?view=1) and this
// page draws it: Markdown with the chat's own md(), whose input is escaped first, so HTML in a file stays text;
// text and code with line numbers; a CSV as a table. Every link that opens it carries data-view (its API path), and
// downloads as before where the server has no `document-viewer` in its features. A bot's page (#346, public/pages.js)
// opens here too, with who made it and when it was updated in its header, and its "Keep up to date" in its bar. A
// page with blocks (#395, from a server with `page-blocks`) comes with its `parts`: its Markdown and its blocks, which
// the block kit draws (blocks.js); those bound to the Board's tiles are drawn again when a tile they read changes.

const DocViewer = (() => {
  let cur = null; // { src, name, from, bot, page, view, error, mode, sort, find, full }

  const withQuery = (src, q) => `${src}${src.includes('?') ? '&' : '?'}${q}`;
  const KB = (n) => (typeof fmtSize === 'function' ? fmtSize(n) : `${n} B`);

  // A CSV's rows, each a list of cells: quoted cells may hold the separator, "" and line breaks. tsv: tabs.
  function csvRows(text, sep = ',') {
    const rows = []; let row = []; let cell = ''; let quoted = false;
    const s = String(text || '').replace(/^\uFEFF/, '');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"' && cell === '') quoted = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && s[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  const isNum = (v) => v.trim() !== '' && !Number.isNaN(Number(v.replace(/,/g, '')));
  // The table as shown: its header, then the rows that hold the words found, sorted by a column when asked.
  // text: the CSV, or its rows already read (csvRows), so a keystroke in Find does not read it again.
  function tableOf(text, sep, { sort = null, find = '' } = {}) {
    const [head = [], ...rows] = Array.isArray(text) ? text : csvRows(text, sep);
    const cols = Math.max(head.length, ...rows.map((r) => r.length), 0);
    let shown = rows.map((cells, i) => ({ n: i + 1, cells }));
    const q = find.trim().toLowerCase();
    if (q) shown = shown.filter((r) => r.cells.some((c) => c.toLowerCase().includes(q)));
    if (sort) {
      const { col, dir } = sort;
      const nums = shown.every((r) => !r.cells[col] || isNum(r.cells[col]));
      shown = [...shown].sort((a, b) => {
        const x = a.cells[col] ?? '', y = b.cells[col] ?? '';
        return dir * (nums ? Number(x.replace(/,/g, '')) - Number(y.replace(/,/g, '')) : x.localeCompare(y));
      });
    }
    return { head, rows: shown, total: rows.length, cols };
  }

  const ICON = {
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
    full: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6 M20 4l-7 7 M10 20H4v-6 M4 20l7-7"/></svg>',
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11 M7 10l5 5 5-5 M5 20h14"/></svg>',
  };
  // A PDF is drawn by the browser's own viewer in a frame, from its raw address (Content-Disposition inline, no
  // sandbox: lib/routes/files.js), which streams it, so a large scan doesn't hold up the page. Where the browser has
  // no viewer (a phone's), its Download opens it in a tab, which hands it to the phone.
  const pdfShown = () => globalThis.navigator?.pdfViewerEnabled !== false;
  const isPdf = (v) => v?.type === 'application/pdf' && v.downloadable !== false && !v.interactive && pdfShown();
  const downloadHTML = (c, primary = false) => (c.view?.downloadable === false ? '' : `<a class="btn sm${primary ? ' primary' : ''}" href="/api${esc(c.src)}" ${/\.pdf$/i.test(c.name) && !isPdf(c.view) ? 'target="_blank" rel="noopener"' : `download="${esc(c.view?.interactive ? c.view.name : c.name)}"`}>${ICON.down}${tr('Download')}</a>`);
  const stateHTML = (title, text, acts) => `<div class="dv-state"><h3>${esc(title)}</h3><p class="muted">${esc(text)}</p><div class="dv-acts">${acts}</div></div>`;

  function headHTML(c) {
    const v = c.view;
    const sub = c.page ? Pages.subtitle(c.from, v?.page) : [c.from ? tr('From {name}', { name: c.from }) : '', v ? KB(v.size) : '', v?.at ? msgTime(v.at) : '', typeof FileComments !== 'undefined' ? FileComments.edited(c) : ''].filter(Boolean).join(' · ');
    return `<div class="dv-head">
      <button type="button" class="icon-btn dv-back" data-dv="close" aria-label="${tr('Back to the chat')}">${ICON.back}</button>
      <div class="dv-title"><b>${esc(c.name)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>
      <button type="button" class="icon-btn dv-full" data-dv="full" aria-label="${c.full ? tr('Back beside the chat') : tr('Open in full window')}" title="${c.full ? tr('Back beside the chat') : tr('Open in full window')}">${ICON.full}</button>
      <button type="button" class="icon-btn dv-close" data-dv="close" aria-label="${tr('Close')}" title="${tr('Close')}">${ICON.close}</button>
    </div>`;
  }
  const seg = (c, modes) => `<div class="dv-seg" role="group" aria-label="${tr('View')}">${modes.map(([m, label]) => `<button type="button" data-dv="mode" data-mode="${m}" class="${c.mode === m ? 'on' : ''}" aria-pressed="${c.mode === m}">${label}</button>`).join('')}</div>`;
  function barHTML(c) {
    const v = c.view;
    const text = ['markdown', 'text', 'csv'].includes(v.kind);
    const table = v.kind === 'csv' && c.mode === 'table' ? tableOf(rowsOf(c), null, c) : null;
    return `<div class="dv-bar">
      ${c.page && v.page ? Pages.barHTML(v.page) : ''}
      ${v.kind === 'markdown' || htmlFrame(c) ? seg(c, [['rendered', tr('Rendered')], ['source', tr('Source code')]]) : v.kind === 'csv' ? seg(c, [['table', tr('Table')], ['source', tr('Source code')]]) : ''}
      ${table ? `<input class="dv-find" type="search" placeholder="${tr('Find in table')}" aria-label="${tr('Find in table')}" value="${esc(c.find)}"><span class="dv-count faint">${trn(table.total, '{n} row', '{n} rows')} · ${trn(table.cols, '{n} column', '{n} columns')}</span>` : ''}
      ${htmlFrame(c) && c.mode === 'rendered' ? `<span class="dv-count faint">${c.view.preview.bundle ? tr('The files beside it load, nothing from the internet') : tr('Only what is in this file loads')}</span>` : ''}
      <span class="dv-sp"></span>
      ${text ? `<button type="button" class="btn sm" data-dv="copy">${ICON.copy}${tr('Copy')}</button>` : ''}
      ${v.kind === 'markdown' && globalThis.DocPage && state.features.includes('document-export') ? `<a class="btn sm" href="/${esc(DocPage.address({ file: c.src }))}" target="_blank" rel="noopener">${tr('Open as document')}</a>` : ''}
      ${downloadHTML(c)}
    </div>`;
  }
  // An HTML file shown rendered (ADR 281): its frame, on the sandbox's own address, for an .html or .htm file whose view
  // carries one, from a server with `html-preview`. Never anything but an address of that shape: no script, data or
  // relative address is ever framed, so a view that says otherwise is the file's source. It ends in index.html, or, for
  // a file beside an index.html of its own (ADR 282, `html-preview-bundle`), in the file's own plain name.
  const FRAME = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?\/[a-z][a-z0-9-]{1,23}\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/[A-Za-z0-9_@+-][A-Za-z0-9._@+-]{0,99}\.[hH][tT][mM][lL]?$/;
  const htmlFrame = (c) => (c.view?.kind === 'text' && /\.html?$/i.test(c.name) && state.features.includes('html-preview') && FRAME.test(c.view.preview?.frame || '') ? c.view.preview.frame : null);
  // The frame's address has run out (an open page loads nothing more, but a new frame needs a new one).
  const frameStale = (c) => !!c.view?.preview?.expires && Date.parse(c.view.preview.expires) < Date.now();
  const sepOf = (name) => (/\.tsv$/i.test(name) ? '\t' : ',');
  const rowsOf = (c) => (c.rows ||= csvRows(c.view.text, sepOf(c.name)));
  const linesHTML = (text) => `<ol class="dv-lines">${String(text).replace(/\n$/, '').split('\n').map((l) => `<li>${esc(l) || ' '}</li>`).join('')}</ol>`;
  function tableHTML(c) {
    const t = tableOf(rowsOf(c), null, c);
    const arrow = (i) => (c.sort?.col === i ? (c.sort.dir > 0 ? ' ▲' : ' ▼') : '');
    return `<div class="dv-table"><table><thead><tr><th class="dv-n"></th>${Array.from({ length: t.cols }, (_, i) => `<th><button type="button" data-dv="sort" data-col="${i}">${esc(t.head[i] ?? '')}${arrow(i)}</button></th>`).join('')}</tr></thead>
      <tbody>${t.rows.map((r) => `<tr><td class="dv-n">${r.n}</td>${Array.from({ length: t.cols }, (_, i) => `<td${isNum(r.cells[i] ?? '') ? ' class="num"' : ''}>${esc(r.cells[i] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>
      ${t.rows.length ? '' : `<p class="faint">${tr('Nothing found.')}</p>`}</div>`;
  }
  // A file of a bot's folder takes comments (file-comments.js): the owner selects a passage and writes to the bot.
  function markdownHTML(c) {
    const article = `<article class="md dv-md">${md(c.view.text)}</article>`;
    return (typeof FileComments !== 'undefined' && FileComments.body(c, article)) || article;
  }

  function bodyHTML(c) {
    const v = c.view;
    if (v.kind === 'image') return `<div class="dv-image"><img src="/api${esc(c.src)}" alt="${esc(c.name)}"></div>`;
    if (v.kind === 'markdown' && c.mode === 'rendered') return v.parts && typeof pageHTML === 'function' ? `<article class="md dv-md dv-page">${pageHTML(v.parts, c.src)}</article>` : markdownHTML(c);
    if (v.kind === 'csv' && c.mode === 'table') return tableHTML(c);
    return linesHTML(v.text);
  }

  // The whole viewer for where it stands: loading, a state (gone, the computer off, no preview) or the file.
  function html(c) {
    if (!c.view && !c.error) return `${headHTML(c)}<div class="dv-body dv-loading" aria-label="${tr('Loading')}">${[60, 92, 84, 70, 88].map((w) => `<div class="dv-sk" style="width:${w}%"></div>`).join('')}</div>`;
    if (c.error) {
      const e = c.error;
      const back = `<button type="button" class="btn sm" data-dv="close">${tr('Back to the chat')}</button>`;
      const body = e.status === 404 ? stateHTML(tr('File not found'), tr('Nothing is at this path. It may not be made yet, or it was moved or deleted.'), back)
        : e.state === 'computer-off' ? stateHTML(tr('The computer is off'), tr("This file is on the account's computer, which is stopped. Start it to open the file."), `${c.bot ? `<button type="button" class="btn sm primary" data-dv="start">${tr('Start the computer')}</button>` : ''}<button type="button" class="btn sm" data-dv="close">${tr('Not now')}</button>`)
          : e.state === 'pc-away' ? stateHTML(tr('Your own PC is away'), e.message || '', back)
            : stateHTML(tr("Couldn't open it"), e.message || '', back);
      return `${headHTML(c)}<div class="dv-body">${body}</div>`;
    }
    const v = c.view;
    if (v.downloadable === false) return `${headHTML(c)}<div class="dv-body">${stateHTML(tr('Too large to bring out of the computer'), tr('Files on the computer open here up to 1 MB. Ask the bot to put it in its folder or to make it smaller.'), `<button type="button" class="btn sm" data-dv="close">${tr('Back to the chat')}</button>`)}</div>`;
    // A bot's interactive page (#399): its frame on the sandbox's own address.
    if (v.interactive && c.page) return `${headHTML(c)}${Pages.siteBarHTML(c, downloadHTML(c))}<div class="dv-body dv-site-body">${Pages.siteBodyHTML(c, downloadHTML(c, true))}</div>`;
    if (isPdf(v)) return `${headHTML(c)}${barHTML(c)}<div class="dv-body dv-frame-body"><iframe class="dv-pdf" src="/api${esc(c.src)}" title="${esc(c.name)}"></iframe></div>`;
    if (v.kind === 'none') return `${headHTML(c)}<div class="dv-body">${stateHTML(tr('No preview for this kind of file'), tr('The app shows Markdown, text, code, CSV and pictures. Open this one on your device.'), downloadHTML(c, true))}</div>`;
    // An HTML file rendered: a frame with scripts on and nothing more (no same origin, no forms, no popups), on the
    // sandbox's own address, where every answer carries `sandbox allow-scripts` as well. Its source is the other mode.
    if (htmlFrame(c) && c.mode === 'rendered') return `${headHTML(c)}${barHTML(c)}<div class="dv-body dv-frame-body"><iframe class="dv-html" sandbox="allow-scripts" src="${esc(htmlFrame(c))}" referrerpolicy="no-referrer" title="${esc(c.name)}" allow="fullscreen 'none'"></iframe></div>`;
    const cut = v.truncated ? `<div class="dv-cut"><b>${tr('Too large to show whole.')}</b> ${tr('Showing its start (up to 1 MB or 1,000 lines).')} ${v.downloadable === false ? '' : tr('Download it to see everything.')}</div>` : '';
    return `${headHTML(c)}${barHTML(c)}${cut}<div class="dv-body">${bodyHTML(c)}</div>`;
  }

  const box = () => $('#doc-viewer');
  // Where the viewer stands: beside the chat in its row, or, on a wide window's project page, where the board is, so
  // the chat column stays beside it (#825's column is too narrow to hold both). Placed again when the page changes.
  const onBoard = () => !!$('#app.place-company.proj-chat') && !!globalThis.matchMedia?.('(min-width: 1001px)').matches;
  // The settings panel asked for after the file was opened is in front of it (app.js show()); opening a file puts the
  // file in front again. In the chat's row they take one place, so the one behind waits; on the board both show.
  let panelFront = false;
  // The file waits behind the panel, hidden, in the chat's row.
  const waiting = () => !!cur && panelFront && !onBoard();
  function place(el = box()) {
    const host = onBoard() ? $('.main') : $('#chat-row');
    if (el?.parentElement && host?.appendChild && el.parentElement !== host) host.appendChild(el);
    const inRow = !(el?.parentElement && el.parentElement !== $('#chat-row'));
    const waits = waiting();
    // In the chat's row it takes the settings panel's place; on the board the panel stays beside the chat.
    $('#chat-row')?.classList.toggle('with-viewer', !!cur && inRow && !waits);
    $('#chat-row')?.classList.toggle('viewer-full', !!cur?.full && !waits);
    el?.classList.toggle('hidden', !cur || waits);
    $('.main')?.classList.toggle('viewing', !!cur && !waits);
  }
  if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
    const app = $('#app');
    if (app) new MutationObserver(() => { if (cur) place(); }).observe(app, { attributes: true, attributeFilter: ['class'] });
    if (globalThis.matchMedia) matchMedia('(min-width: 1001px)').addEventListener?.('change', () => { if (cur) place(); });
  });
  function draw() {
    const el = box();
    if (!el) return;
    place(el);
    el.classList.toggle('full', !!cur?.full);
    el.innerHTML = cur ? html(cur) : '';
    if (cur && typeof FileComments !== 'undefined') FileComments.paint(cur, el);
    if (cur?.view?.parts && typeof wireCharts === 'function') { wireCharts(el); wireTables(el); }
    const site = $('iframe.dv-site', el);
    if (site) {
      const c = cur;
      site.onload = () => handValues(c);
      // The page as an app (ADR 353): it is handed the data kept for it, and what it saves is kept (app-frame.js).
      if (c.page && typeof AppFrame !== 'undefined') AppFrame.hold(site, { botId: c.page.botId, slug: c.page.slug, app: state.features.includes('app-tiles') && c.page.botId !== Pages.CHIEF && c.view.interactive.shown === c.view.interactive.current }); // an older version shown is not the app: it keeps nothing
    }
  }

  // An interactive page in full screen or back (#399): everything but its frame is drawn again, so the page keeps
  // what the owner did in it; an address that ran out is signed anew, which loads it again.
  // A PDF or an HTML file keeps its frame the same way, and with it the page it is on.
  function around(c) {
    const el = box();
    const i = c.view.interactive;
    if (!i) { if (!el || !$('iframe.dv-pdf, iframe.dv-html', el)) return draw(); }
    else if (!el || !$('iframe.dv-site', el) || (i.expires && Date.parse(i.expires) < Date.now())) return load(c, true);
    const t = document.createElement('div');
    t.innerHTML = html(c);
    const fresh = [...t.children];
    const old = [...el.children];
    if (fresh.length !== old.length) return draw();
    el.classList.toggle('full', !!c.full);
    place(el);
    old.forEach((n, j) => { if (!n.classList.contains('dv-site-body') && !n.classList.contains('dv-frame-body')) n.replaceWith(fresh[j]); });
  }

  // An interactive page's live values (#399): the values of the tiles it reads, handed to its frame when it has loaded
  // and again when one changes. Its origin is opaque, so the message names none ('*'); only that frame gets it.
  function handValues(c, values = c.view?.interactive?.values) {
    const f = $('iframe.dv-site', box());
    if (cur !== c || !f?.contentWindow || !values || !Object.keys(values).length) return;
    f.contentWindow.postMessage({ botdot: 'values', values }, '*');
  }
  async function revalue(c) {
    let r;
    try { r = await api(withQuery(c.src, 'values=1')); } catch { return; }
    if (cur !== c || !c.view?.interactive || !r?.values) return;
    c.view.interactive = { ...c.view.interactive, values: r.values, tiles: r.tiles || [] };
    handValues(c, r.values);
  }
  // What a frame may say, a link out (#399) and, as an app, the data it saves (ADR 353), is read in app-frame.js.
  // Only the table, so the box keeps its words and the focus while they are typed.
  function drawTable() {
    const body = $('.dv-body', box());
    if (body && cur?.view) body.innerHTML = bodyHTML(cur);
  }

  // again: a page read anew after its bot saved it, or after its job changed, keeps the way it is shown and where
  // it is scrolled to.
  async function load(c, again = false) {
    c.rows = null;
    try { c.view = await api(withQuery(c.src, 'view=1')); c.error = null; } catch (e) { c.view = null; c.error = e; }
    if (c.view && !again) c.mode = c.view.kind === 'markdown' || htmlFrame(c) ? 'rendered' : c.view.kind === 'csv' ? 'table' : 'source';
    if (c.view && typeof FileComments !== 'undefined') await FileComments.read(c); // a bot's file brings the comments on it
    if (cur !== c) return;
    const top = again ? $('.dv-body', box())?.scrollTop : 0;
    draw();
    if (top) $('.dv-body', box()).scrollTop = top;
  }
  // Opens a file: src is its API path (no /api), as data-view says it.
  // page: { botId, slug } for a bot's page (#346); its src is then the page's own address.
  function open({ src, name, from = '', bot = '', page = null, full = false }) {
    cur = { src, name, from, bot, page, view: null, error: null, mode: 'source', sort: null, find: '', full };
    panelFront = false; // the file just asked for is the one in front
    draw();
    return load(cur);
  }
  function close() { cur = null; panelFront = false; draw(); }
  // The settings panel is asked for (true) or closed (false): in the chat's row an open file gives the panel its place
  // and waits, and comes back when the panel is closed.
  function inFront(panel) {
    if (panelFront === panel) return;
    panelFront = panel;
    if (cur) place();
  }
  // The file is in front of the panel in the chat's row: an open panel is out of sight.
  const coversPanel = () => !!cur && !panelFront && !onBoard();

  // A page's blocks filled in anew (#395): when a tile they read has a new value (the live feed's `dashboard`; no id:
  // the Board changed), and each minute while the page is open, which reads its tiles that are due. Only the blocks
  // are drawn again, so the page keeps where it is scrolled to.
  let soon = null;
  async function reblock(c) {
    let r;
    try { r = await api(withQuery(c.src, 'blocks=1')); } catch { return; }
    if (cur !== c || !c.view?.parts || !Array.isArray(r?.parts)) return;
    const same = r.parts.length === c.view.parts.length && r.parts.every((p, i) => (p.md != null) === (c.view.parts[i].md != null));
    c.view = { ...c.view, parts: r.parts, tiles: r.tiles || [], ...(r.plain ? { plain: r.plain } : {}) };
    if (c.mode !== 'rendered') return;
    if (!same) return draw();
    r.parts.forEach((p, i) => {
      const el = $(`.dv-page [data-pb="${i}"]`, box());
      if (!el || p.md != null) return;
      el.innerHTML = pageBlockHTML(p.block, `${c.src}#${i}`);
      wireCharts(el);
      wireTables(el);
    });
  }
  function tileChanged(id) {
    const c = cur;
    if (c?.view?.interactive) {
      if (!c.view.interactive.tiles?.length || (id && !c.view.interactive.tiles.includes(id))) return;
      clearTimeout(soon);
      soon = setTimeout(() => revalue(c), 400);
      return;
    }
    if (!c?.view?.parts || !c.view.tiles?.length || (id && !c.view.tiles.includes(id))) return;
    clearTimeout(soon);
    soon = setTimeout(() => reblock(c), 400);
  }
  if (typeof setInterval === 'function') setInterval(() => {
    if (document.hidden || !cur?.view) return;
    if (cur.view.interactive?.tiles?.length) revalue(cur); else if (cur.view.tiles?.length) reblock(cur);
  }, 60_000);
  // A bot saved a page, or its job changed (the live feed's `page`): the page on screen is read again.
  function pageChanged(botId, slug) {
    if (cur?.page && cur.page.botId === botId && (!slug || cur.page.slug === slug)) {
      if (cur.view?.interactive) cur.src = cur.src.replace(/\?version=\d+$/, ''); // a new version shows the page as it is now
      return load(cur, true);
    }
    return null;
  }

  // The live feed's `file_comments`: a comment on a file of this bot changed (the bot answered, another window wrote).
  // The comments are read again and drawn; a comment the bot has answered since means it edited the file, which is read again.
  async function commentsChanged(d) {
    const c = cur;
    const fc = c?.fc;
    if (!fc || typeof FileComments === 'undefined' || !FileComments.isFile(fc, d)) return;
    const was = new Map(fc.comments.map((x) => [x.id, x.state]));
    await FileComments.read(c);
    if (cur !== c) return;
    if (fc.comments.some((x) => x.state === 'done' && was.get(x.id) !== 'done')) return load(c, true);
    FileComments.redraw(c, box());
  }

  async function act(btn) {
    const what = btn.dataset.dv;
    if (what === 'close') return close();
    if (what === 'full') {
      cur.full = !cur.full;
      if (htmlFrame(cur) && cur.mode === 'rendered') return frameStale(cur) ? load(cur, true) : around(cur);
      return cur.view?.interactive || isPdf(cur.view) ? around(cur) : draw();
    }
    if (what === 'mode') {
      cur.mode = btn.dataset.mode;
      // Rendered again after its address ran out: signed anew, which loads the page again.
      return cur.mode === 'rendered' && htmlFrame(cur) && frameStale(cur) ? load(cur, true) : draw();
    }
    // A page with blocks copies what it shows, its blocks as text and tables; its Source, the Markdown.
    if (what === 'copy') { if (await copyText((cur.mode === 'rendered' && cur.view?.plain) || cur.view?.text || '')) toast(tr('Copied')); return; }
    if (what === 'sort') {
      const col = Number(btn.dataset.col);
      cur.sort = cur.sort?.col === col ? (cur.sort.dir > 0 ? { col, dir: -1 } : null) : { col, dir: 1 };
      return drawTable();
    }
    // An interactive page's versions (#399): one shown, or the page set back to one.
    if (cur.page && cur.view?.interactive && ['versions', 'version', 'rollback'].includes(what)) {
      const c = cur;
      const show = (n) => { c.src = withQuery(c.src.replace(/\?version=\d+$/, ''), `version=${n}`); return load(c, true); };
      if (what === 'version') return show(Number(btn.dataset.version));
      if (what === 'rollback') { if (await Pages.rollBack(c.page.botId, c.view.page, Number(btn.dataset.version)) && cur === c) load(c, true); return; }
      const r = await Pages.openVersions(c.page.botId, c.view.page, c.view.interactive);
      if (r?.show && cur === c) return show(r.show);
      if (r?.current && cur === c) return show(r.current);
      return;
    }
    if (cur.page && what === 'board') return Pages.toggleBoard(cur.page.botId, cur.view?.page, btn); // on the Board, or off it (#451)
    if (cur.page && ['keep', 'refresh', 'stop'].includes(what)) {
      const c = cur;
      if (await Pages.act(what, c.page.botId, c.view?.page, c.from) && cur === c) load(c, true);
      return;
    }
    if (what === 'start') {
      const c = cur;
      btn.disabled = true;
      try { await api(`/bots/${encodeURIComponent(c.bot)}/computer`, { method: 'POST', body: { action: 'start' } }); } catch (e) { toast(e.message, true); }
      if (cur !== c) return; // closed, or another file opened, while it started
      c.error = null; draw();
      return load(c);
    }
  }

  // Who a file is from, for its header: the chip's own word, else the bot whose chat or path it is.
  const botName = (id) => (state.bots || []).find((b) => b.id === id)?.name || '';
  function fromOf(el) {
    return el.dataset.viewFrom || botName(el.dataset.viewBot || (state.view === 'bot' ? state.botId : ''));
  }

  function wire(doc) {
    // A click on a file opens it here, before the page's own handlers (a picture's big view, a download).
    doc.addEventListener('click', (e) => {
      const el = e.target.closest?.('[data-view]');
      if (!el || !state.features.includes('document-viewer') || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      // data-view-page: "<botId>/<slug>" of a bot's page (#346).
      const [pageBot, slug] = (el.dataset.viewPage || '').split('/');
      open({ src: el.dataset.view, name: el.dataset.viewName || el.dataset.view.split('/').pop(), from: fromOf(el), bot: el.dataset.viewBot || '', page: slug ? { botId: pageBot, slug } : null });
    }, true);
    doc.addEventListener('click', (e) => {
      const btn = e.target.closest?.('#doc-viewer [data-dv]');
      if (btn && cur) act(btn);
    });
    // Comments on a bot's file (file-comments.js): its buttons, a highlighted passage, and the words typed in a card.
    doc.addEventListener('click', (e) => {
      if (!cur?.fc || typeof FileComments === 'undefined') return;
      const btn = e.target.closest?.('#doc-viewer [data-fc]');
      if (btn) { FileComments.act(cur, btn, box()); return; }
      const m = e.target.closest?.('#doc-viewer mark.dv-mark');
      const t = e.target.closest?.('#doc-viewer .dv-thread');
      if (m || t) FileComments.focusOn(cur, box(), (m || t).dataset.cid);
    });
    doc.addEventListener('mousedown', (e) => { if (e.target.closest?.('#doc-viewer .dv-pop')) e.preventDefault(); }); // the selection stays while the button is pressed
    doc.addEventListener('selectionchange', () => { if (cur?.fc && typeof FileComments !== 'undefined') FileComments.selecting(cur, box()); });
    if (typeof window !== 'undefined' && window.addEventListener) {
      let again = 0;
      window.addEventListener('resize', () => { clearTimeout(again); again = setTimeout(() => { if (cur?.fc?.comments.length || cur?.fc?.editing) FileComments.paint(cur, box()); }, 150); });
    }
    doc.addEventListener('input', (e) => {
      if (e.target.matches?.('#doc-viewer .dv-thread textarea') && cur?.fc) { FileComments.typing(cur, e.target); return; }
      if (!e.target.matches?.('#doc-viewer .dv-find') || !cur) return;
      cur.find = e.target.value;
      drawTable();
    });
    // Esc closes the viewer only: the keypad's own Esc (list.js) skips a key already used.
    doc.addEventListener('keydown', (e) => {
      // Cmd or Ctrl and Enter saves a comment, Esc in its box cancels it: the viewer stays open (file-comments.js).
      if (cur?.fc && typeof FileComments !== 'undefined' && FileComments.key(e, box())) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      if (e.key === 'Escape' && cur && !waiting() && !$('#modal')?.open) { e.preventDefault(); close(); }
    });
    // A path's tip says its size once it is known: "Open report.md · 12 KB".
    doc.addEventListener('mouseover', (e) => {
      const a = e.target.closest?.('a.file-path');
      if (!a || a.dataset.tipped) return;
      a.dataset.tipped = '1';
      api(withQuery(a.dataset.view, 'stat=1')).then((v) => { a.title = tr('Open {name} · {size}', { name: v.name, size: KB(v.size) }); }, () => {});
    });
  }

  return { open, close, inFront, coversPanel, html, csvRows, tableOf, isPdf, wire, pageChanged, tileChanged, commentsChanged, now: () => cur };
})();

if (typeof document !== 'undefined' && document.addEventListener) DocViewer.wire(document);
