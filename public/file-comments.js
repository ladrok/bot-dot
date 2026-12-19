// Comments on a bot's file (ADR 329, #2109; docs/api.md, "Comments on a bot's file"): in the viewer's Rendered view of a
// Markdown file a bot made, the owner selects a passage, a Comment button appears beside it, and the comment is a card
// beside the highlighted passage (a rail on a wide viewer, under its paragraph on a narrow one). A saved comment is a draft
// ("Not sent") to edit or delete; a bar at the top says how many are not sent, and Send puts them all in the bot's chat as
// one message. The bot answers under each comment and edits the file; botdot tells the page on the live feed.
// What the owner wrote and what the bot answers is plain text: it is escaped, never drawn as markup (ADR 004).
// viewer.js draws the viewer and calls this at its three points: the body (`body`), once drawn (`paint`), and the feed
// (`changed`). The state of a file's comments is `c.fc` on the viewer's current file.

const FileComments = (() => {
  const PEOPLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/></svg>';
  const BUBBLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>';
  const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true" style="width:12px;height:12px"><path d="M5 12l5 5 9-10"/></svg>';
  const AROUND = 60; // the words kept before and after a passage, as the server keeps them
  const WIDE = 780; // the viewer's body is this wide or wider: the comments stand in a rail beside the file

  // ---- Finding a passage in the text of the page (pure: tested without a browser) ----
  // parts: [{ text, block }], the text nodes of the article in order, `block` naming the block each is in. The text as one
  // line (runs of space as one, a space where a block ends) and, for each of its characters, which part and where in it.
  function textMap(parts) {
    let norm = '';
    const at = [];
    let lastBlock = null;
    parts.forEach((p, n) => {
      if (lastBlock !== null && p.block !== lastBlock && norm && !norm.endsWith(' ')) { norm += ' '; at.push(null); }
      lastBlock = p.block;
      for (let o = 0; o < p.text.length; o++) {
        const ch = /\s/.test(p.text[o]) ? ' ' : p.text[o];
        if (ch === ' ' && (!norm || norm.endsWith(' '))) continue;
        norm += ch;
        at.push({ n, o });
      }
    });
    return { norm, at };
  }
  const sameTail = (a, b) => { let k = 0; while (k < a.length && k < b.length && a[a.length - 1 - k] === b[b.length - 1 - k]) k++; return k; };
  const sameHead = (a, b) => { let k = 0; while (k < a.length && k < b.length && a[k] === b[k]) k++; return k; };
  // Where a passage stands in the text: its index, or -1. Of several, the one whose words around it are the most like
  // what was kept (the first of equals).
  function locate(norm, quote, before = '', after = '') {
    const q = String(quote || '').replace(/\s+/g, ' ').trim();
    if (!q) return -1;
    let best = -1, score = -1;
    for (let i = norm.indexOf(q); i >= 0; i = norm.indexOf(q, i + 1)) {
      const s = sameTail(norm.slice(Math.max(0, i - AROUND), i).trimEnd(), before) + sameHead(norm.slice(i + q.length, i + q.length + AROUND).trimStart(), after);
      if (s > score) { score = s; best = i; }
    }
    return best;
  }
  // The pieces of parts a passage is made of: [{ n, from, to }], one per part it touches.
  function pieces(map, start, length) {
    const out = [];
    for (let i = start; i < start + length; i++) {
      const a = map.at[i];
      if (!a) continue;
      const last = out[out.length - 1];
      if (last && last.n === a.n && last.to === a.o) last.to = a.o + 1;
      else out.push({ n: a.n, from: a.o, to: a.o + 1 });
    }
    return out;
  }
  // The passage a selection is: { quote, before, after }, from the first and last part it touches and where in them.
  // sel: { first: { n, o }, last: { n, o } }, the characters of the first and last parts where it begins and ends (end excluded).
  function passage(map, sel) {
    const inside = map.at.map((a, i) => (a && ((a.n > sel.first.n || (a.n === sel.first.n && a.o >= sel.first.o)) && (a.n < sel.last.n || (a.n === sel.last.n && a.o < sel.last.o))) ? i : -1)).filter((i) => i >= 0);
    if (!inside.length) return null;
    const s = inside[0], e = inside.at(-1) + 1;
    const quote = map.norm.slice(s, e).trim();
    if (!quote) return null;
    return { quote, before: map.norm.slice(Math.max(0, s - AROUND), s).trim(), after: map.norm.slice(e, e + AROUND).trim() };
  }

  // ---- What a file's address says ----
  // The place a viewed file is, or null: { botId, root: "server" | "project", project, path }, as the server keeps comments
  // (ADR 329, #2117), the same however the file was opened. These addresses name a file of a bot's own folder or of a
  // project the bot is in, as a Markdown file shown rendered, from a server that has comments:
  //   /bots/<id>/path?path=…  a path in a reply: where it really is is the view's `place`, which the server hands out;
  //   /bots/<id>/workspace/file?root=server&path=…  a chip in the bot's chat or its Files panel, in the bot's folder;
  //   /bots/<id>/workspace/file?root=project&project=…&path=…  the same, in a project's folder.
  //   /projects/<name>/workspace/file?…  the project's Files: the view names the Project Manager bot.
  // A file on the account's computer (root=computer, an absolute path, a place of `computer`) takes none.
  const BOT_PATH = /^\/bots\/([^/?#]+)\/path\?path=([^&#]+)(?:&view=1)?$/;
  const PROJECT_FILE = /^\/projects\/[^/?#]+\/workspace\/file\?/;
  const WORKSPACE_FILE = /^\/bots\/([^/?#]+)\/workspace\/file\?([^#]+)$/;
  const clean = (p) => String(p).replace(/^(\.\/)+/, '');
  const inFolder = (p) => !!p && !/^(\/|~\/)/.test(p);
  function target(c) {
    if (!c?.view || c.page || c.view.parts || c.view.kind !== 'markdown' || c.mode !== 'rendered') return null;
    const features = state.features || [];
    if (!features.includes('file-comments')) return null;
    const src = c.src || '';
    const place = c.view.place;
    let t = null;
    try {
      const m = BOT_PATH.exec(src);
      if (m) {
        // A server that says where the file is (file-comments-places) has the last word: a project's file, or one on the computer. An older one says nothing: the bot's folder.
        if (!place) t = { botId: decodeURIComponent(m[1]), root: 'server', project: '', path: decodeURIComponent(m[2]) };
        else if (place.root === 'server') t = { botId: decodeURIComponent(m[1]), root: 'server', project: '', path: place.path };
        else if (place.root === 'project') t = { botId: decodeURIComponent(m[1]), root: 'project', project: place.project, path: place.path };
      } else if (features.includes('project-file-comments') && PROJECT_FILE.test(src) && place?.root === 'project' && place.project && place.commentBot) {
        t = { botId: place.commentBot, root: 'project', project: place.project, path: place.path, projectFiles: true };
      } else if (features.includes('file-comments-places')) {
        const w = WORKSPACE_FILE.exec(src);
        const q = w && new URLSearchParams(w[2]);
        const root = q?.get('root') || 'server';
        if (q && (root === 'server' || (root === 'project' && q.get('project')))) t = { botId: decodeURIComponent(w[1]), root, project: root === 'project' ? q.get('project') : '', path: q.get('path') || '' };
      }
    } catch { return null; }
    return t && inFolder(t.path) ? { ...t, path: clean(t.path) } : null; // a file on the account's computer takes none
  }
  // Whether an event of the feed ({ botId, file, root?, project? }) names the file of `fc` (a state, or a target).
  const isFile = (fc, d) => !!fc && !!d && d.botId === fc.botId && (!d.file || (d.file === fc.path && (d.root || 'server') === fc.root && (d.project || '') === (fc.project || '')));
  // How a place is named in a request: the path, and for a project's file its root and name.
  const placeQuery = (t) => `path=${encodeURIComponent(t.path)}${t.root === 'project' ? `&root=project&project=${encodeURIComponent(t.project)}` : ''}`;
  const placeBody = (t) => ({ path: t.path, ...(t.root === 'project' ? { root: 'project', project: t.project } : {}) });
  const apiPath = (t, tail = '') => `/bots/${encodeURIComponent(t.botId)}/file-comments${tail}`;
  const botOf = (t) => (state.bots || []).find((b) => b.id === t.botId) || { name: '', color: '' };

  // ---- The state ----
  // c.fc: { botId, root, project, path, comments, editing: { id|null, quote, before, after, text } | null, focus, sending }
  function ensure(c) {
    const t = target(c);
    if (!t) return null;
    if (!c.fc || c.fc.botId !== t.botId || c.fc.path !== t.path || c.fc.root !== t.root || c.fc.project !== t.project) c.fc = { ...t, comments: [], editing: null, focus: null, sending: false, pending: null };
    return c.fc;
  }
  // The file's comments read from botdot, into c.fc. Never rejects: a file without any shows without.
  async function read(c) {
    const fc = ensure(c);
    if (!fc) return;
    try {
      const r = await api(apiPath(fc, `?${placeQuery(fc)}`));
      fc.comments = Array.isArray(r?.comments) ? r.comments : [];
    } catch { /* it shows without */ }
  }
  const drafts = (fc) => fc.comments.filter((x) => x.state === 'draft');

  // ---- Drawing ----
  const bar = (c) => {
    const fc = c.fc;
    const n = drafts(fc).length;
    if (!n) return '';
    const name = botOf(fc).name;
    const count = trn(n, '{n} comment not sent yet', '{n} comments not sent yet');
    return `<div class="dv-review" role="region" aria-label="${esc(count)}">
      <span class="dv-rc">${esc(count)}</span>
      <button type="button" class="btn sm ghost" data-fc="discard"${fc.sending ? ' disabled' : ''}>${esc(tr('Discard'))}</button>
      <button type="button" class="btn sm primary" data-fc="send"${fc.sending ? ' disabled' : ''}>${esc(n === 1 ? tr('Send to {name}', { name }) : tr('Send {n} to {name}', { n, name }))}</button>
    </div>`;
  };
  // The body of a Markdown file drawn rendered, with its room for comments, when it can have them; else null.
  function body(c, article) {
    if (!ensure(c)) return null;
    return `${bar(c)}<div class="dv-cbody">${article}<aside class="dv-rail" aria-label="${esc(tr('Comments'))}"></aside></div><button type="button" class="dv-pop" data-fc="pop">${BUBBLE}${esc(tr('Comment'))}</button>`;
  }

  // The cards: the saved comments, and the one being written.
  const items = (fc) => {
    const list = fc.comments.map((x) => (fc.editing?.id === x.id ? { ...x, state: 'editing', text: fc.editing.text } : x));
    if (fc.editing && !fc.editing.id) list.push({ id: '', quote: fc.editing.quote, before: fc.editing.before, after: fc.editing.after, text: fc.editing.text, state: 'editing' });
    return list;
  };
  const who = (name, state, inner = '') => `<div class="dv-who">${inner}${esc(name)}${state}</div>`;
  const meAv = `<span class="dv-av" aria-hidden="true">${PEOPLE}</span>`;
  function threadHTML(c, k) {
    const bot = botOf(c.fc);
    const botAv = `<span class="dv-av bot" style="--bc:${esc(/^#[0-9a-f]{3,8}$/i.test(bot.color || '') ? bot.color : '')}" aria-hidden="true">${esc([...(bot.name || '?')][0] || '?')}</span>`;
    const quote = `<div class="dv-q ref-row">${Quote.preview(c.fc.path?.split('/').pop() || tr('File'), k.quote)}</div>`;
    if (k.state === 'editing') {
      return `${quote}<textarea aria-label="${esc(tr('Comment'))}" placeholder="${esc(tr('Comment for {name}', { name: bot.name }))}">${esc(k.text)}</textarea>
        <div class="dv-tacts"><button type="button" class="btn sm ghost" data-fc="cancel">${esc(tr('Cancel'))}</button><button type="button" class="btn sm primary" data-fc="save">${esc(tr('Comment'))}</button></div>`;
    }
    const mark = k.state === 'draft' ? `<span class="dv-st">${esc(tr('Not sent'))}</span>` : k.state === 'done' ? `<span class="dv-st ok">${CHECK}${esc(tr('Done'))}</span>` : `<span class="dv-st">${esc(tr('Sent'))}</span>`;
    let h = `${quote}${who(tr('You'), mark, meAv)}<p>${esc(k.text)}</p>`;
    if (k.state === 'sent') h += `<div class="dv-reply">${who(bot.name, '', botAv)}<span class="dv-typing" role="img" aria-label="${esc(tr('Writing'))}"><i></i><i></i><i></i></span></div>`;
    if (k.reply) h += `<div class="dv-reply">${who(bot.name, `<span class="dv-st">${esc(typeof msgTime === 'function' && k.repliedAt ? msgTime(k.repliedAt) : '')}</span>`, botAv)}<p>${esc(k.reply)}</p></div>`;
    const acts = k.state === 'draft' ? ['delete', 'edit'] : ['delete'];
    return `${h}<div class="dv-tacts">${acts.map((a) => `<button type="button" class="btn sm ghost" data-fc="${a}">${esc(a === 'edit' ? tr('Edit') : tr('Delete'))}</button>`).join('')}</div>`;
  }
  const threadEl = (c, k) => {
    const t = document.createElement('div');
    t.className = `dv-thread${k.state === 'done' ? ' done' : ''}${c.fc.focus === k.id ? ' on' : ''}`;
    t.dataset.cid = k.id;
    t.innerHTML = threadHTML(c, k);
    return t;
  };

  // The article's text nodes (not those of a card standing in it), as parts, with the nodes themselves.
  const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th, div';
  function textNodes(article) {
    const nodes = [];
    const walk = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!n.parentElement?.closest('.dv-cthreads, script, style')) nodes.push(n);
    return nodes;
  }
  const partsOf = (nodes, article) => { const ids = new Map(); return nodes.map((n) => { const b = n.parentElement?.closest(BLOCK) || article; if (!ids.has(b)) ids.set(b, ids.size); return { text: n.nodeValue, block: ids.get(b) }; }); };
  function unmark(article) {
    article.querySelectorAll('mark.dv-mark').forEach((m) => m.replaceWith(...m.childNodes));
    article.querySelectorAll('.dv-cthreads').forEach((x) => x.remove());
    article.normalize();
  }
  // The passage highlighted in the article: true when it was found.
  function mark(article, k) {
    const nodes = textNodes(article);
    const map = textMap(partsOf(nodes, article));
    const i = locate(map.norm, k.quote, k.before, k.after);
    if (i < 0) return false;
    const segs = pieces(map, i, k.quote.replace(/\s+/g, ' ').trim().length);
    for (const s of segs.reverse()) {
      const r = document.createRange();
      r.setStart(nodes[s.n], s.from);
      r.setEnd(nodes[s.n], s.to);
      const m = document.createElement('mark');
      m.className = 'dv-mark';
      m.dataset.cid = k.id;
      r.surroundContents(m);
    }
    return true;
  }
  const marksOf = (el, id) => [...el.querySelectorAll('mark.dv-mark')].filter((m) => m.dataset.cid === id);

  // Everything drawn again from the state: the highlights, the cards and where they stand. The box (#doc-viewer) holds the
  // body drawn by `body`. The text being written is kept, with the focus.
  function paint(c, el) {
    const fc = ensure(c);
    const cbody = el?.querySelector?.('.dv-cbody');
    const article = cbody?.querySelector('.dv-md');
    if (!fc || !article) return;
    const typed = el.querySelector('.dv-thread textarea');
    const hadFocus = typed && document.activeElement === typed;
    unmark(article);
    const rail = cbody.querySelector('.dv-rail');
    rail.innerHTML = '';
    cbody.querySelectorAll('.dv-lost').forEach((x) => x.remove());
    const wide = (el.querySelector('.dv-body')?.clientWidth || 0) >= WIDE;
    cbody.classList.toggle('rail-on', wide);
    const lost = [];
    const boxes = new Map();
    for (const k of items(fc)) {
      const found = mark(article, k);
      const t = threadEl(c, k);
      if (!found) { lost.push(t); continue; }
      marksOf(article, k.id).forEach((m) => { m.classList.toggle('done', k.state === 'done'); m.classList.toggle('on', fc.focus === k.id); });
      if (wide) { rail.appendChild(t); continue; }
      const m = marksOf(article, k.id)[0];
      const block = m.closest('li, p, h1, h2, h3, h4, h5, h6, blockquote, pre, table') || article;
      let box = boxes.get(block);
      if (!box) {
        box = document.createElement('div');
        box.className = 'dv-cthreads';
        if (block.tagName === 'LI' || block === article) block.appendChild(box); else block.after(box);
        boxes.set(block, box);
      }
      box.appendChild(t);
    }
    if (lost.length) {
      const sec = document.createElement('section');
      sec.className = 'dv-lost';
      sec.innerHTML = `<b>${esc(tr("These passages aren't in this version of the file"))}</b>`;
      lost.forEach((t) => sec.appendChild(t));
      article.after(sec);
    }
    if (wide) place(rail, article);
    if (fc.editing) {
      const ta = el.querySelector('.dv-thread textarea');
      if (ta && (hadFocus || fc.editing.fresh)) { ta.focus(); ta.setSelectionRange?.(ta.value.length, ta.value.length); }
      fc.editing.fresh = false;
    }
  }
  // Each card beside its highlight; a card that would cover the one above goes under it.
  function place(rail, article) {
    let floor = 0;
    const top0 = rail.getBoundingClientRect().top;
    [...rail.children].map((t) => {
      const m = marksOf(article, t.dataset.cid)[0];
      return { t, want: m ? m.getBoundingClientRect().top - top0 - 12 : 0 };
    }).sort((a, b) => a.want - b.want).forEach(({ t, want }) => {
      const top = Math.max(want, floor, 0);
      t.style.top = `${top}px`;
      floor = top + t.offsetHeight + 12;
    });
    rail.style.minHeight = `${floor}px`;
  }

  // ---- A selection ----
  // The passage the page's selection is, in the article of the open file, or null.
  function selected(article) {
    const sel = globalThis.getSelection?.();
    if (!sel?.rangeCount || sel.isCollapsed || !article) return null;
    const r = sel.getRangeAt(0);
    if (!article.contains(r.commonAncestorContainer) || r.commonAncestorContainer.parentElement?.closest?.('.dv-cthreads')) return null;
    const nodes = textNodes(article);
    const map = textMap(partsOf(nodes, article));
    const touched = nodes.map((n, i) => ({ n: i, node: n })).filter(({ node }) => r.intersectsNode(node));
    if (!touched.length) return null;
    const f = touched[0], l = touched.at(-1);
    const p = passage(map, {
      first: { n: f.n, o: f.node === r.startContainer ? r.startOffset : 0 },
      last: { n: l.n, o: l.node === r.endContainer ? r.endOffset : l.node.nodeValue.length },
    });
    return p ? { ...p, rect: r.getBoundingClientRect() } : null;
  }

  // ---- Doing ----
  const failed = (e) => { if (typeof toast === 'function') toast(e?.message || String(e), true); };
  // The button a click was on, and what it does (viewer.js sends the clicks of the box here). `redraw`: the viewer's own
  // draw, for what changes more than the cards.
  async function act(c, btn, el) {
    const fc = c.fc;
    if (!fc) return;
    const what = btn.dataset.fc;
    const cid = btn.closest?.('.dv-thread')?.dataset.cid ?? '';
    const again = () => paint(c, el);
    if (what === 'pop') {
      const p = fc.pending;
      if (!p) return;
      fc.editing = { id: null, quote: p.quote, before: p.before, after: p.after, text: '', fresh: true };
      fc.focus = '';
      fc.pending = null;
      globalThis.getSelection?.()?.removeAllRanges();
      el.querySelector('.dv-pop')?.classList.remove('on');
      return again();
    }
    if (what === 'cancel') { fc.editing = null; return again(); }
    if (what === 'edit') {
      const k = fc.comments.find((x) => x.id === cid);
      if (k?.state === 'draft') { fc.editing = { id: k.id, quote: k.quote, before: k.before, after: k.after, text: k.text, fresh: true }; again(); }
      return;
    }
    if (what === 'save') {
      const e = fc.editing;
      const text = (el.querySelector('.dv-thread textarea')?.value ?? e?.text ?? '').trim();
      if (!e || !text) return;
      try {
        if (e.id) {
          const r = await api(apiPath(fc, `/${encodeURIComponent(e.id)}`), { method: 'PATCH', body: { text } });
          fc.comments = fc.comments.map((x) => (x.id === r.id ? r : x));
        } else {
          const r = await api(apiPath(fc), { method: 'POST', body: { ...placeBody(fc), quote: e.quote, before: e.before, after: e.after, text } });
          fc.comments = [...fc.comments, r];
        }
        fc.editing = null;
      } catch (err) { return failed(err); }
      return redrawAll(c, el);
    }
    if (what === 'delete') {
      if (!cid) return;
      try { await api(apiPath(fc, `/${encodeURIComponent(cid)}`), { method: 'DELETE' }); } catch (err) { return failed(err); }
      fc.comments = fc.comments.filter((x) => x.id !== cid);
      return redrawAll(c, el);
    }
    if (what === 'discard') {
      try { await api(apiPath(fc, '/discard'), { method: 'POST', body: placeBody(fc) }); } catch (err) { return failed(err); }
      fc.comments = fc.comments.filter((x) => x.state !== 'draft');
      return redrawAll(c, el);
    }
    if (what === 'send') {
      fc.sending = true;
      redrawAll(c, el);
      try {
        const r = await api(apiPath(fc, '/send'), { method: 'POST', body: { ...placeBody(fc), ...(fc.projectFiles ? { projectFiles: true } : {}) } });
        if (Array.isArray(r?.comments)) fc.comments = r.comments;
        if (typeof refresh === 'function') refresh(); // the message is in the bot's chat now
      } catch (err) { failed(err); }
      fc.sending = false;
      return redrawAll(c, el);
    }
  }
  // The review bar and the cards again (the count changed).
  function redrawAll(c, el) {
    if (!target(c)) return; // Source view, or a file that takes no comments: no bar and no cards
    const old = el.querySelector('.dv-review');
    const fresh = document.createElement('div');
    fresh.innerHTML = bar(c);
    if (old) old.replaceWith(...fresh.childNodes); else if (fresh.firstChild) el.querySelector('.dv-body')?.prepend(...fresh.childNodes);
    paint(c, el);
  }
  // A click on a highlight or a card: the card in front.
  function focusOn(c, el, cid) {
    if (!c.fc) return;
    c.fc.focus = cid;
    el.querySelectorAll('.dv-thread').forEach((t) => t.classList.toggle('on', t.dataset.cid === cid));
    el.querySelectorAll('mark.dv-mark').forEach((m) => m.classList.toggle('on', m.dataset.cid === cid));
    const t = [...el.querySelectorAll('.dv-thread')].find((x) => x.dataset.cid === cid);
    t?.scrollIntoView?.({ block: 'nearest' });
  }
  // The selection moved: the Comment button stands by it when it holds a passage of the file.
  function selecting(c, el) {
    const pop = el?.querySelector?.('.dv-pop');
    if (!pop) return;
    const article = el.querySelector('.dv-cbody .dv-md');
    const p = c?.fc ? selected(article) : null;
    if (!p) { if (c?.fc) c.fc.pending = null; pop.classList.remove('on'); return; }
    c.fc.pending = { quote: p.quote, before: p.before, after: p.after };
    const body = el.querySelector('.dv-body');
    const b = body.getBoundingClientRect();
    pop.classList.add('on');
    pop.style.left = `${Math.max(8, Math.min(p.rect.right - b.left + body.scrollLeft - 40, body.clientWidth - (pop.offsetWidth || 112) - 8))}px`;
    pop.style.top = `${p.rect.bottom - b.top + body.scrollTop + 8}px`;
  }
  // A key in a card's box: Cmd or Ctrl and Enter saves, Esc cancels. True when it was one of them.
  function key(e, el) {
    if (!e.target?.matches?.('.dv-thread textarea')) return false;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { el.querySelector('.dv-thread [data-fc="save"]')?.click(); return true; }
    if (e.key === 'Escape') { el.querySelector('.dv-thread [data-fc="cancel"]')?.click(); return true; }
    return false;
  }
  // What the owner types is kept in the state, so a card drawn again by an answer does not lose it.
  function typing(c, ta) {
    if (c?.fc?.editing) c.fc.editing.text = ta.value;
  }
  // The word of the file's meta when the bot edited the file for a comment.
  const edited = (c) => (c?.fc?.comments?.some((x) => x.state === 'done' && x.changed) ? tr('Edited after your comments') : '');

  return { textMap, locate, pieces, passage, target, isFile, ensure, read, body, paint, act, redraw: redrawAll, focusOn, selecting, key, typing, edited, threadHTML, bar, drafts, apiPath };
})();
