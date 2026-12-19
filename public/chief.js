// ---------- chief of staff ----------

// A shared composer: textarea that grows, Enter sends, Shift+Enter adds a line.
function composerHTML(placeholder, ctx = '') {
  return `
    <form class="composer" autocomplete="off">
      <div class="composer-wrap">
        <div class="plan-slot"></div>
        <div class="away-line${away.shown ? '' : ' hidden'}" role="status">${tr("Can't reach botdot. Trying again…")}</div>
        <div class="claude-line${(signedOut.on || signedOut.backAt || signedOut.held.length) && !away.shown ? '' : ' hidden'}" role="status">${signedOutHTML()}</div>
        ${ctx ? `<div class="ctx">${ctx}</div>` : ''}
        <div class="send-note hidden" role="status"></div>
        <div class="attach-list hidden"></div>
        <div class="composer-box">
          <div class="ref-list"><div class="quote-list"></div></div>
          <button class="attach-btn" type="button" aria-label="${tr('Attach files')}" title="${tr('Attach files (or drop them here)')}">${ICON.clip}</button>
          <input type="file" name="files" multiple hidden>
          <div class="ta-wrap"><div class="ta-mark" aria-hidden="true"></div><textarea name="text" rows="1" placeholder="${esc(boxWords(placeholder))}" data-placeholder="${esc(placeholder)}"></textarea></div>
          <button class="send-btn" type="submit" aria-label="${tr('Send')}">${ICON.send}</button>
        </div>
      </div>
    </form>`;
}
// The words in an empty message box (#635): "Message <whom>", and on a phone, where the head names the chat, "Message".
const PHONE_WIDTH = '(max-width: 479px)';
const boxWords = (placeholder) => (placeholder && globalThis.matchMedia?.(PHONE_WIDTH).matches ? tr('Message') : placeholder);
globalThis.matchMedia?.(PHONE_WIDTH).addEventListener?.('change', () => {
  for (const ta of document.querySelectorAll('textarea[data-placeholder]')) ta.placeholder = ta.dataset.workPlaceholder || boxWords(ta.dataset.placeholder);
});

// Files attached in a composer: uploaded right away into the bot's (or the Chief's) workspace, and
// sent with the message. uploadTo() says where: 'bot:<id>' or 'chief'.
const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
const fileIcon = (name) => ({ xlsx: '📊', xls: '📊', xlsm: '📊', csv: '📊', ods: '📊', tsv: '📊', pdf: '📕', docx: '📝', doc: '📝', odt: '📝', md: '📝', txt: '📝', pptx: '📽', odp: '📽', png: '🖼', jpg: '🖼', jpeg: '🖼', gif: '🖼', webp: '🖼', json: '🧾' }[String(name).split('.').pop().toLowerCase()] || '📄');
const fileChipHTML = (f, removable) => `<span class="file-chip ${f.status || ''}" title="${esc(f.name)}${f.size ? ` · ${fmtSize(f.size)}` : ''}">${fileIcon(f.name)} <span class="fname">${esc(f.name)}</span>${f.status === 'uploading' ? ` <i>${tr('uploading…')}</i>` : f.status === 'failed' ? ` <i>${tr('failed')}</i>` : ''}${removable ? `<button type="button" data-unattach="${esc(f.key)}" aria-label="${tr('Remove')}">×</button>` : ''}</span>`;
// The owner's files on a message, by the chat they were sent in ('bot:<id>', 'chief:<id>' or 'group:<id>'): each
// opens in the viewer (#251, viewer.js), else downloads. A bot's are read from its folder (document-viewer), a Chief
// chat's and a group's from botdot's own copy, which serves only a file a message there lists (#268). Without a chat,
// or for a file still uploading or failed, a plain chip.
const ownFileSrc = (f, chat) => {
  const at = String(chat || '').indexOf(':');
  const [kind, id] = [String(chat || '').slice(0, at), String(chat || '').slice(at + 1)];
  if (!f.file || !id || (f.status && f.status !== 'ready')) return null;
  if (kind === 'bot') return state.features.includes('document-viewer') ? `/bots/${encodeURIComponent(id)}/path?path=${encodeURIComponent(f.file)}` : null;
  const name = /^uploads\/[^/]+$/.test(f.file) && state.features.includes('chat-attachments') ? encodeURIComponent(f.file.slice('uploads/'.length)) : null;
  if (!name) return null;
  return kind === 'chief' ? `/chief/chats/${encodeURIComponent(id)}/uploads/${name}` : kind === 'group' ? `/group-chats/${encodeURIComponent(id)}/uploads/${name}` : null;
};
const filesHTML = (list, chat = null) => (list?.length ? `<div class="bubble-files">${list.map((f) => { const src = ownFileSrc(f, chat); return src ? ownFileHTML(f, src, chat) : fileChipHTML(f, false); }).join('')}</div>` : '');
const ownFileHTML = (f, src, chat) => {
  const bot = chat.startsWith('bot:') ? ` data-view-bot="${esc(chat.slice(4))}"` : '';
  const view = state.features.includes('document-viewer') ? ` data-view="${esc(src)}" data-view-name="${esc(f.name)}"${bot}` : '';
  return `<a class="file-chip link" href="/api${esc(src)}" download="${esc(f.name)}"${view} title="${esc(f.name)}${f.size ? ` · ${fmtSize(f.size)}` : ''}">${fileIcon(f.name)} <span class="fname">${esc(f.name)}</span></a>`;
};
// Files a bot attached to its reply: tap to open (a PDF) or download.
const fileHref = (f) => `/api/files/${String(f.file).split('/').map(encodeURIComponent).join('/')}`;
const isImage = (f) => /\.(png|jpe?g|gif|webp)$/i.test(f.name);
// Pictures show as themselves (a QR code to scan can't wait for a download); tap for full size. Never lazy: one below
// the visible part of the chat's own scroll is never loaded, and a picture that is not loaded has no height (#1647).
// data-view: the viewer opens it, where the server has one (#251, viewer.js); else the link downloads it as before.
const viewData = (f) => (state.features.includes('document-viewer') ? ` data-view="${esc(fileHref(f).slice(4))}" data-view-name="${esc(f.name)}"` : '');
const botFileChipHTML = (f) => `<a class="file-chip link" href="${esc(fileHref(f))}" ${/\.pdf$/i.test(f.name) ? 'target="_blank" rel="noopener"' : `download="${esc(f.name)}"`}${viewData(f)} title="${esc(f.name)}${f.size ? ` · ${fmtSize(f.size)}` : ''}">${fileIcon(f.name)} <span class="fname">${esc(f.name)}</span></a>`;
const botFilesHTML = (list) => (list?.length ? `<div class="bubble-files">${list.map((f) => isImage(f) ? `<a class="file-image" href="${esc(fileHref(f))}" target="_blank" rel="noopener" title="${esc(f.name)}"${viewData(f)}><img src="${esc(fileHref(f))}" alt="${esc(f.name)}"></a>` : botFileChipHTML(f)).join('')}</div>` : '');

// Files botdot already has (those of a message taken back), as the list of a message box holds them: ready to send.
const readyFiles = (list) => (Array.isArray(list) ? list : []).filter((f) => f && typeof f.file === 'string')
  .map(({ name, file, size, readable }) => ({ key: Math.random().toString(36).slice(2), name: String(name ?? file), file, size, readable, status: 'ready' }));

function wireAttachments(form, uploadTo) {
  const list = $('.attach-list', form);
  const input = form.files;
  form._files = [];
  const draw = () => {
    // A bot's box may have been rebuilt during the upload.
    for (const f of form._files) if (f.status === 'uploading') f.redraw = draw;
    list.classList.toggle('hidden', !form._files.length);
    list.innerHTML = form._files.map((f) => fileChipHTML(f, true)).join('');
    $$('[data-unattach]', list).forEach((b) => (b.onclick = () => { form._files = form._files.filter((f) => f.key !== b.dataset.unattach); draw(); }));
  };
  const add = (files) => {
    for (const file of files) {
      if (form._files.length >= 10) { toast(tr('Attach at most 10 files at a time.'), true); break; }
      const f = { key: Math.random().toString(36).slice(2), name: file.name, size: file.size, status: 'uploading' };
      form._files.push(f);
      fetch(`/api/uploads?to=${encodeURIComponent(uploadTo())}`, {
        method: 'POST',
        headers: { 'X-Bot-Dot': '1', 'X-File-Name': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' },
        body: file,
      }).then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || statusWords(r.status));
        Object.assign(f, d, { name: file.name, status: 'ready' });
      }).catch((e) => { f.status = 'failed'; toast(`${file.name}: ${e.message}`, true); }).finally(() => { f.redraw?.(); delete f.redraw; });
    }
    draw();
  };
  // On a wide screen the paperclip also offers the phone's files (phone-drop.js): they arrive in this list, ready to send.
  const fromPhone = (saved, f) => {
    if (form._files.length >= 10) return toast(tr('Attach at most 10 files at a time.'), true);
    form._files.push({ ...saved, key: Math.random().toString(36).slice(2), name: f.name, status: 'ready' });
    draw();
  };
  $('.attach-btn', form).onclick = (e) => (PhoneDrop.can()
    ? PhoneDrop.attachMenu(e.currentTarget, () => input.click(), () => PhoneDrop.open($('.composer-wrap', form), { to: `/api/uploads?to=${encodeURIComponent(uploadTo())}`, place: (card) => list.before(card), onFile: fromPhone }))
    : input.click());
  input.onchange = () => { add([...input.files]); input.value = ''; };
  form.text.addEventListener('paste', (e) => { if (e.clipboardData?.files?.length) { e.preventDefault(); add([...e.clipboardData.files]); } });
  // Drop files anywhere on the chat.
  const zone = form.closest('.view') || form;
  zone.ondragover = (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); zone.classList.add('dropping'); } };
  zone.ondragleave = (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('dropping'); };
  zone.ondrop = (e) => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); zone.classList.remove('dropping'); add([...e.dataTransfer.files]); };
  return {
    replace: list => { form._files = list; draw(); },
    busy: () => form._files.some((f) => f.status === 'uploading'),
    // What take() is about to send, and those files back in the list, in front of any attached since: for a send that failed.
    held: () => form._files.filter((f) => f.status === 'ready'),
    put: (held) => { form._files = [...held, ...form._files]; draw(); },
    // A file whose upload failed stays in the box after Send (#1074): the message never drops it unseen.
    take: () => { const ready = form._files.filter((f) => f.status === 'ready').map(({ name, file, size, readable }) => ({ name, file, size, readable })); form._files = form._files.filter((f) => f.status !== 'ready'); draw(); return ready; },
    count: () => form._files.filter((f) => f.status === 'ready').length,
  };
}

// "@" suggestions above the message box (mentions.js): bots, then jobs, then skills, a few rows, no headings. In a
// bot's own chat, "/" at the start lists its skills to run, each with its description (#237).
// ↑/↓ move, Enter or Tab picks, Esc closes; a tap or click picks too. chat is the Chief's id or a bot id.
function wireMentions(form, chat, grow) {
  const ta = form.text;
  const list = document.createElement('div');
  list.className = 'mention-list hidden';
  list.setAttribute('role', 'listbox');
  $('.composer-wrap', form).append(list);
  let rows = [], sel = 0, picked = -1; // picked: where a bot mention just put in (and its new space) ends
  // Files (#604): file-mentions.js finds them; its rows come first, and a folder opened has a header.
  const files = FileMentions.picker(chat, () => { if (document.activeElement === ta) update(); });
  let dir = null;
  const label = (r) => {
    if (r.kind === 'file') return FileMentions.rowHTML(r);
    const bot = r.bot && mentionCtx(chat).bots.find((b) => b.id === r.bot);
    if (r.kind === 'bot') return botLabel(bot);
    if (r.kind === 'job') return `${botLabel(bot)} · ${esc(bot.jobs.find((j) => j.id === r.job)?.name || '')}`;
    if (r.kind === 'page') { // #473: its bot's head and the page's title
      const title = (mentionCtx(chat).pages || []).find((p) => p.bot === r.bot && p.slug === r.page)?.title || r.label;
      return bot ? `${botLabel(bot)} · ${esc(title)}` : esc(title);
    }
    if (r.kind === 'project') { const p = (mentionCtx(chat).projects || []).find((x) => x.id === r.project); if (p) return projectChip(p, r.text); } // #700
    if (r.kind === 'command') return `/${esc(r.label)}${r.about ? ` <span class="about">${esc(r.about)}</span>` : ''}`; // a skill to run (#237)
    return esc(r.label);
  };
  const draw = () => {
    list.classList.toggle('hidden', !rows.length && !dir);
    list.classList.toggle('files', rows.some((r) => r.kind === 'file') || !!dir);
    list.innerHTML = (dir ? `<div class="fm-head">${FileMentions.headerHTML(dir)}</div>` : '')
      + rows.map((r, i) => `<button type="button" role="option" class="${r.kind === 'file' ? 'fm-row' : ''}" aria-selected="${i === sel}" data-i="${i}">${label(r)}</button>`).join('');
  };
  const close = () => { files.reset(); if (rows.length || dir) { rows = []; dir = null; draw(); } };
  const update = () => {
    const typed = ta.selectionStart === ta.selectionEnd ? ta.value.slice(0, ta.selectionStart) : null;
    const was = rows;
    rows = typed != null ? Mentions.suggest(typed, mentionCtx(chat)) : [];
    if (!state.features.includes('skill-commands')) rows = rows.filter((r) => r.kind !== 'command'); // a botdot that runs no "/" (#237)
    const found = typed != null ? files.look(typed) : { rows: [], dir: null };
    dir = found.dir;
    rows = dir ? found.rows : [...found.rows, ...rows].slice(0, Math.max(Mentions.MAX_ROWS, found.rows.length));
    if (rows.length !== was.length || rows.some((r, i) => r.text !== was[i]?.text)) sel = 0;
    draw();
  };
  // A file mention's own steps: a folder opens, the header goes back up or mentions the folder opened.
  const apply = (done) => { if (!done) return; ta.value = done.text; ta.setSelectionRange(done.cursor, done.cursor); grow(); update(); };
  const pick = (r, { asMention = false } = {}) => {
    if (r.kind === 'file' && r.type === 'folder' && !asMention) return apply(files.enter(ta.value, ta.selectionStart, r));
    const done = r.kind === 'file' ? files.put(ta.value, ta.selectionStart, r) : Mentions.pick(ta.value, ta.selectionStart, r);
    if (!done) return close();
    ta.value = done.text;
    ta.setSelectionRange(done.cursor, done.cursor);
    picked = done.jobsNext ? done.cursor : -1;
    close();
    grow();
  };
  list.onmousedown = (e) => e.preventDefault(); // keep the cursor (and a phone's keyboard) in the box
  list.onclick = (e) => {
    const f = e.target.closest('[data-fm]');
    if (f) {
      if (f.dataset.fm === 'back') apply(files.back(ta.value, ta.selectionStart));
      else if (files.self()) pick(files.self(), { asMention: true });
      ta.focus();
      return;
    }
    const b = e.target.closest('[data-i]');
    if (b) { pick(rows[+b.dataset.i]); ta.focus(); }
  };
  ta.addEventListener('input', () => { picked = -1; update(); });
  ta.addEventListener('click', update);
  ta.addEventListener('keyup', (e) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) update(); });
  ta.addEventListener('blur', close);
  return {
    close,
    // A key the list handles, or false.
    key(e) {
      // "/" right after a picked bot: its jobs (the space the pick added goes).
      if (e.key === '/' && picked >= 0 && ta.selectionStart === picked && ta.selectionEnd === picked) {
        e.preventDefault();
        ta.setRangeText('/', picked - 1, picked, 'end');
        picked = -1;
        update();
        return true;
      }
      if ((!rows.length && !dir) || e.isComposing) return false;
      if (!rows.length && e.key !== 'Escape') return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { sel = (sel + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length; draw(); list.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }); }
      else if (e.key === 'Enter' && !e.shiftKey) pick(rows[sel]);
      else if (e.key === 'Tab') pick(rows[sel], { asMention: true }); // a folder too: mentioned, not opened
      else if (e.key === 'Escape') { close(); e.stopPropagation(); }
      else return false;
      e.preventDefault();
      return true;
    },
  };
}

// The line above the message box after a send that failed: why, and that nothing is lost. A request that
// got no answer, a refusal with the server's sentence, and an answer nobody can read the outcome from.
function sendNoteText(err) {
  const kept = tr('Your message is still here.');
  if (err?.unsure) return tr('It may have been sent: check the chat. {kept}', { kept });
  if (err?.unreached || !err?.message) return tr("Not sent: can't reach botdot. {kept}", { kept });
  const said = String(err.message).trim();
  return tr('Not sent: {reason} {kept}', { reason: `${said}${/[.!?…]$/.test(said) ? '' : '.'}`, kept });
}
// The line above the message box: one sentence of the page's, or none.
function showBoxNote(form, text) {
  const note = form?.querySelector('.send-note');
  if (!note) return;
  note.textContent = text || '';
  note.classList.toggle('hidden', !text);
}
// err: why the send failed; nothing takes the line away.
function showSendNote(form, err) {
  showBoxNote(form, err ? sendNoteText(err) : '');
}
// The chats with a send under way, by their form: one message goes at a time, from the message box or from
// outside it. A second Send or tap meanwhile sends nothing, and loses nothing.
const sendingIn = new WeakSet();
// A send from outside the message box (a quick answer, a question card, a starter): whether it went. When
// it did not, the line above the box of that chat says why, and what was tapped stays.
async function sendFrom(form, send) {
  if (sendingIn.has(form)) return false;
  sendingIn.add(form);
  showSendNote(form, null);
  try { await send(); return true; } catch (e) { showSendNote(form, e); return false; } finally { sendingIn.delete(form); }
}
// One key for every send of what a button sends, for as long as the button is drawn (a starter, the plan's Approve).
const withKey = (send) => { const key = messageKey(); return () => send(key); };
// A failed message back in the box, in front of what was typed since.
const withFailed = (failed, typedSince) => (failed && typedSince.trim() ? `${failed}\n${typedSince}` : failed || typedSince);

// A message whose send failed after its chat was left (a bot's message box is built again for each bot): kept
// by chat, 'chief' or 'bot:<id>', and put into that chat's box when it is built again.
const MAX_BOX_TEXT = 200; // px: the message box stops growing here and scrolls (style.css: .composer textarea max-height)
const failedSends = new Map(); // chat → { text, held, err, sent }

// onSend(text, attachments, key) sends: a promise that rejects when the message did not go. The box empties at
// once, so the next message can be typed, and gets the text and the files back when the send failed. The
// message keeps its key (messageKey) until it went or is changed: sent again as it is, botdot takes it once.
function wireComposer(form, onSend, uploadTo, chat, reference = () => null) {
  const ta = form.text;
  const btn = form.querySelector('.send-btn');
  const files = uploadTo ? wireAttachments(form, uploadTo) : null;
  if (!uploadTo) $('.attach-btn', form)?.remove();
  // The chip of what the message invokes (markOf) is drawn behind its text, in a copy of the box's first characters.
  const under = $('.ta-mark', form);
  const paint = () => {
    // A file mention (#604) and "@all" (#2027) are tinted behind their text the same way.
    const marks = chat ? boxMarks(ta.value, chat) : [];
    let at = 0, html = '';
    for (const x of marks) { html += `${esc(ta.value.slice(at, x.start))}${markHTML(x)}`; at = x.end; }
    if (under) under.innerHTML = html;
    if (under) under.style.transform = `translateY(${-ta.scrollTop}px)`;
    // A scrollbar that takes room from the text takes it from the copy too, so the chip stays under its words.
    if (under) under.style.right = `${(ta.offsetWidth - ta.clientWidth) || 0}px`;
  };
  ta.addEventListener('scroll', paint);
  // The box is as tall as its text up to MAX_BOX_TEXT, and scrolls beyond. A box of one line is a pill; of more, a
  // rounded rectangle (`tall`): the curve of a pill would cut into several lines. Every change of the text goes
  // through here: typing, a send, a failed send's text coming back, a quote, a suggestion.
  const box = $('.composer-box', form);
  const grow = () => {
    const m = fitHeight(ta, MAX_BOX_TEXT);
    box?.classList.toggle('tall', m.text > m.row + 1); // row: rows="1" with no height of its own, one line and its padding
    paint();
  };
  const mentions = chat ? wireMentions(form, chat, grow) : null;
  // The message that failed last, as it was sent: { text, files, context, key }. An edit to any of them makes a new one.
  let failed = null;
  const same = (a, b) => a.length === b.length && a.every((f, i) => f === b[i]);
  ta.oninput = () => { grow(); showSendNote(form, null); failed = null; }; // edited: the line goes, and its key
  const list = $('.quote-list', form);
  let refs = [];
  const expanded = new WeakSet();
  const drawRefs = () => {
    if (!list) return;
    list.innerHTML = refs.map(q => '<div class="ref-row">' + Quote.preview(q.source, q.text, tr('Remove {name} from this message', { name: q.source })) + '</div>').join('');
    $$('.ref-body', list).forEach((button, i) => {
      const ref = refs[i];
      if (expanded.has(ref)) button.setAttribute('aria-expanded', 'true');
      button.onclick = () => { if (expanded.has(ref)) expanded.delete(ref); else expanded.add(ref); };
    });
    $$('.ref-remove', list).forEach((button, i) => (button.onclick = () => {
      refs.splice(i, 1);
      drawRefs();
      ta.oninput();
      ta.focus();
    }));
  };
  form._quote = (source, selection) => {
    const ref = Quote.passage(source, selection);
    if (!ref) return;
    refs.push(ref);
    drawRefs();
    if (list) list.parentElement.scrollTop = list.parentElement.scrollHeight;
    ta.oninput();
  };
  const giveBack = ({ text, held, err, sent }) => {
    if (typeof Quote !== 'undefined') {
      const prior = Quote.split(text);
      refs = prior.refs.concat(refs);
      text = prior.text;
      drawRefs();
    }
    ta.value = withFailed(text, ta.value);
    grow();
    files?.put(held);
    showSendNote(form, err);
    failed = sent || null;
  };
  // Keep the actual file objects: an upload can finish while its chat is away.
  let key = uploadTo?.() ?? chat; // shared rooms have a chat but no file uploads
  form._draft = () => ({ text: ta.value, refs: refs.slice(), files: form._files || [], failed, note: form.querySelector('.send-note')?.textContent });
  form._restore = draft => {
    refs = refs.concat(draft?.refs || []);
    drawRefs();
    ta.value = withFailed(ta.value, draft?.text || '');
    files?.put(draft?.files || []);
    if (!failed) { failed = draft?.failed || null; showBoxNote(form, draft?.note); }
    grow();
  };
  if (key === 'chief') {
    const drafts = new Map();
    key = 'chief:';
    // Keep an unfinished first answer across a reload of this tab. The question's own random
    // answer key binds it to the message, even if another account opens in this tab.
    let firstAnswer = null;
    const slot = 'botdot.firstAnswer';
    globalThis.addEventListener?.('pagehide', () => {
      if (!firstAnswer) return;
      try {
        sessionStorage.removeItem(slot);
        if (state.questionChat?.id !== firstAnswer.id) return;
        const draft = key === firstAnswer.key ? form._draft() : drafts.get(firstAnswer.key);
        const files = draft?.files.filter((f) => f.status === 'ready') || [];
        if (draft?.text || draft?.refs.length || files.length) sessionStorage.setItem(slot, JSON.stringify({ answer: firstAnswer.answer, text: draft.text, refs: draft.refs, files }));
      } catch { /* storage unavailable */ }
    });
    form._switchChat = (id, answer) => {
      const next = 'chief:' + (id || '');
      if (answer && !firstAnswer) {
        firstAnswer = { id, key: next, answer };
        try {
          const saved = JSON.parse(sessionStorage.getItem(slot));
          sessionStorage.removeItem(slot);
          if (saved?.answer === answer && typeof saved.text === 'string') drafts.set(next, { text: saved.text, refs: Array.isArray(saved.refs) ? saved.refs.map(q => Quote.passage(q?.source, q?.text)).filter(Boolean) : [], files: readyFiles(saved.files) });
        } catch { /* storage unavailable */ }
      }
      if (key === next) return;
      const old = form._draft();
      if (old.text || old.refs.length || old.files.length || old.note) drafts.set(key, old);
      key = next;
      refs = [];
      mentions?.close();
      ta.value = '';
      files?.replace([]);
      failed = null;
      form._restore(drafts.get(key));
      drafts.delete(key);
      if (failedSends.has(key)) { giveBack(failedSends.get(key)); failedSends.delete(key); }
    };
    form._createdChat = id => { key = 'chief:' + id; };
  }
  if (failedSends.has(key)) { giveBack(failedSends.get(key)); failedSends.delete(key); }
  // A waiting message the owner took back (takeBack): its text in front of what was typed since, its files
  // ready to send. It is a new message: it has no key yet.
  form._takeBack = (text, attachments) => giveBack({ text, held: readyFiles(attachments), err: null, sent: null });
  // The chip of a tile of the board the owner pointed at (board-edit.js) stands in the box of the project's chat only.
  Promise.resolve().then(() => globalThis.BoardEdit?.sync());
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => globalThis.BoardEdit?.sync());
  ta.onkeydown = (e) => {
    if (mentions?.key(e)) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); form.requestSubmit(); }
  };
  const outgoing = () => refs.length ? Quote.message(ta.value.trim(), refs) : ta.value.trim();
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (form.inert || btn.classList.contains('stop') || sendingIn.has(form)) return; // one message at a time: a second Send waits for the first
    const text = outgoing();
    if (files?.busy()) return toast(tr('Wait a moment: the files are still uploading.'));
    if (!ta.value.trim() && !files?.count()) return;
    const destination = key;
    if (looksLikeSecret(text) && !(await askFirst(tr('This looks like it contains a password.\n\nMessages are sent to the AI and saved on disk. Let the bot ask for it instead: it opens a secure box that goes straight into your Passwords.\n\nSend anyway?'), tr('Send')))) return;
    if (destination !== key || text !== outgoing()) return;
    const held = files ? files.held() : [];
    const ref = reference();
    const context = JSON.stringify([ref?.project, ref?.card, ref?.label, form.dataset?.reply]);
    const sent = failed && failed.text === text && same(failed.files, held) && failed.context === context ? failed : { text, files: held, context, key: messageKey() };
    failed = null;
    refs = [];
    drawRefs();
    ta.value = '';
    grow();
    mentions?.close();
    showSendNote(form, null);
    sendingIn.add(form);
    btn.disabled = true;
    try {
      await onSend(text, files ? files.take() : [], sent.key, ref);
    } catch (err) {
      const origin = err?.chatKey || destination;
      if (form.isConnected === false || origin !== key) {
        // This box is gone: the owner opened another bot meanwhile. Said now, and back in the box with that chat.
        // Two messages that wait there together are one new message.
        const waiting = failedSends.get(origin);
        failedSends.set(origin, { text: withFailed(text, waiting?.text || ''), held: [...held, ...(waiting?.held || [])], err, sent: waiting ? null : sent });
        toast(sendNoteText(err), true);
      } else giveBack({ text, held, err, sent });
    } finally {
      sendingIn.delete(form);
      btn.disabled = false;
    }
  };
}

// Quote (#97, quote.js): text selected in one message of a chat (the Chief's, a bot's, a group's) shows a Quote button
// by it. Add the passage to that chat's references without moving or editing the owner's words.
// Nothing for a selection in the message box, over two messages, or of spaces only. Above the selection with a mouse
// (the browser's own buttons sit at its end); below it on a touch screen, where the phone's menu is above.
function initQuote() {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'quote-btn hidden';
  btn.textContent = tr('Quote');
  document.body.append(btn);
  document.addEventListener('click', e => {
    const ref = e.target.closest?.('.ref-body');
    if (!ref) return;
    ref.setAttribute('aria-expanded', String(ref.getAttribute('aria-expanded') !== 'true'));
    if (!ref.closest('.ref-sent') || ref.closest('[data-answer-of]')) return;
    const thread = ref.closest('.chat-thread');
    if (!thread) return;
    const words = ref.querySelector('.ref-text').textContent;
    const norm = s => s.replace(/^[ \t]*(?:- |\d+\. )/gm, '').replace(/\s+/g, ' ').trim();
    const matches = $$('.bubble', thread).filter(b => (b.compareDocumentPosition(ref) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      norm(b.innerText).includes(norm(words)));
    // A name or excerpt is never a route. Only jump to an unambiguous earlier message in this chat.
    if (matches.length !== 1) return;
    const original = matches[0];
    original.querySelector('.clamp')?.classList.remove('clamp');
    const folded = original.querySelector('.md.long:not(.more)');
    if (folded) {
      folded.classList.add('more');
      if (folded.nextElementSibling?.matches('.reply-more')) folded.nextElementSibling.remove();
    }
    original.scrollIntoView({ block: 'center' });
    original.classList.add('ref-found');
    setTimeout(() => original.classList.remove('ref-found'), 1800);
  });
  // picked: { form, text, range } of the selection shown; held: that one as the button was pressed (a tap may clear
  // the selection before its click); down: a pointer still selecting.
  let picked = null, held = null, down = false;
  const elementOf = (n) => (n?.nodeType === 1 ? n : n?.parentElement);
  const pick = () => {
    const sel = getSelection();
    if (down || !sel || sel.isCollapsed || !sel.rangeCount) return null;
    const bubble = elementOf(sel.anchorNode)?.closest('.bubble');
    if (!bubble || bubble !== elementOf(sel.focusNode)?.closest('.bubble') || !bubble.closest('.chat-thread')) return null;
    const form = $('form.composer', bubble.closest('.view') || document);
    if (!form) return null;
    const range = sel.getRangeAt(0);
    const text = Quote.read(range.cloneContents(), getComputedStyle(bubble).whiteSpace.startsWith('pre'));
    const source = bubble.classList.contains('from-me') ? tr('You') :
      bubble.closest('.stack')?.querySelector('.g-name, .bot-msg-label')?.textContent ||
      $('.chat-head h2', bubble.closest('.view'))?.textContent || tr('Quote');
    return Quote.block(text) ? { form, text, range, source } : null;
  };
  const place = () => {
    picked = pick();
    btn.classList.toggle('hidden', !picked);
    if (!picked) return;
    const r = picked.range.getBoundingClientRect(), w = btn.offsetWidth, h = btn.offsetHeight;
    const above = r.top - h - 8, below = r.bottom + 8;
    let top = matchMedia('(pointer: coarse)').matches ? below : above;
    if (top < 8) top = below;
    if (top + h > innerHeight - 8) top = Math.max(8, above);
    btn.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
    btn.style.top = `${top}px`;
  };
  const later = () => requestAnimationFrame(place);
  document.addEventListener('selectionchange', later);
  document.addEventListener('pointerdown', (e) => { if (e.target !== btn) { down = true; later(); } });
  document.addEventListener('pointerup', (e) => { down = false; if (e.target !== btn) later(); });
  document.addEventListener('pointercancel', () => { down = false; later(); });
  document.addEventListener('scroll', () => { if (picked) place(); }, true);
  btn.onpointerdown = (e) => { e.preventDefault(); held = picked; };
  btn.onmousedown = (e) => e.preventDefault(); // the selection stays until the click
  btn.onclick = () => {
    const was = held || picked;
    picked = held = null;
    btn.classList.add('hidden');
    getSelection().removeAllRanges();
    const ta = was?.form.text;
    if (!ta || !was.form.isConnected || was.range.startContainer?.isConnected === false) return;
    was.form._quote(was.source, was.text);
    ta.focus();
  };
}

// Send stays (docs/api.md, "A message that waits"): a message to a working bot or a replying Chief waits its
// turn on the botdot server, and Stop is the word at the end of the working line (placeStatusLines).
const sendStays = () => state.features.includes('message-waits');
// The box of a server from before that: the Chief's shows Stop while it replies, and sends nothing meanwhile.
function setSendBusy(form, busy, onStop) {
  const btn = form?.querySelector('.send-btn');
  if (!btn) return;
  busy = !!busy && !sendStays();
  btn.classList.toggle('stop', busy);
  btn.innerHTML = busy ? ICON.stop : ICON.send;
  btn.type = busy ? 'button' : 'submit';
  btn.setAttribute('aria-label', busy ? tr('Stop') : tr('Send'));
  btn.onclick = busy ? onStop : null;
}

function renderChief() {
  const root = $('#view-chief');
  if (!root.querySelector('#chat-thread')) {
    root.innerHTML = `
      <div class="chat-head">
        ${BACK_BTN}
        <button class="chat-title" id="chief-settings" title="${tr('Its settings')}">
          <div id="chief-avatar">${chiefFigure('sm')}</div>
          <div class="grow"><h2>${esc(chiefTitle())}</h2></div>
        </button>
        <div class="actions-right">
          ${state.features.includes('files-explorer') && state.features.includes('chief-files') ? `<button class="icon-btn" id="chief-files-btn" title="${tr('Files')}" aria-label="${tr('Files')}">${ICON.folder}</button>` : ''}
          <button class="icon-btn" id="chief-new" title="${tr('New chat')}">${ICON.compose}</button>
        </div>
      </div>
      <nav class="chief-recent" id="chief-recent" aria-label="${tr('Previous chats')}" hidden></nav>
      <div class="chat-thread" id="chat-thread"></div>
      <div class="chief-watches" id="chief-watch-chips"></div>
      ${composerHTML(messageChief())}
      <div class="job-chips" id="chief-job-chips"></div>`;
    wireComposer($('form.composer', root), (text, attachments, key, card) => sendToChiefAbout(text, attachments, key, card), () => 'chief', CHIEF_BOT.id, () => globalThis.BoardEdit?.cardFor('chief', state.chatId));
    holdChatEnd($('#chat-thread', root), () => chiefFigure());
    $('#chat-thread', root).addEventListener('scroll', (e) => { if (e.target.scrollTop < 400) loadOlder(e.target); }, { passive: true });
    $('#chief-new').onclick = () => { state.chatNew = true; showChat(null); };
    if ($('#chief-files-btn')) $('#chief-files-btn').onclick = () => Files.open(chiefAsBot()); // files.js (#603)
    $('#chief-settings').onclick = () => setPanel('toggle');
    // Messenger feel: open the latest conversation unless a new one was asked for.
    if (!state.chatId && !state.chatNew && state.chats.length) state.chatId = state.chats[0].id;
    showChat(state.chatId);
    drawChiefWatches();
  }
  if (state.chatId) updateChatNeeds($('#chat-thread'), 'chief');
  // Mentions in your messages follow renamed bots, jobs and skills (the bot thread does the same).
  const drawn = $('#chat-thread').dataset.mentions;
  if (state.chatId && drawn && drawn !== mentionSig()) showChat(state.chatId);
  if (typeof Voice === 'object') Voice.attachChief($('form.composer', root)); // the voice button, with a key saved (voice.js, ADR 328)
  renderChatList();
  renderRecentChats();
}

// What the Chief waits for (ADR 248), and the answer botdot watches for to a mail the owner sent with a tap (ADR 311): one chip each at the end of its chat, with what, until when,
// and a button that stops it. From the feed's watches (the Chief's have no bot), or read from the server.
async function drawChiefWatches() {
  const box = $('#chief-watch-chips');
  if (!box || !state.features.includes('watches')) return;
  let list;
  try { list = await api('/chief/watches'); } catch { return; } // no chips is all a failed read costs
  list = Array.isArray(list) ? list : [];
  const drawn = JSON.stringify(list.map((w) => [w.id, w.name, w.until, w.state, w.error || '']));
  if (box.dataset.drawn === drawn) return;
  box.dataset.drawn = drawn;
  box.innerHTML = list.map((w) => `<div class="watch-row">${watchChipHTML(w, 'chief')}</div>`).join('');
  $$('[data-stop-watch]', box).forEach((el) => (el.onclick = async () => {
    el.disabled = true;
    try { await api(`/chief/watches/${encodeURIComponent(el.dataset.stopWatch)}`, { method: 'DELETE' }); } catch (e) { toast(e.message, true); el.disabled = false; return; }
    drawChiefWatches();
  }));
}

// A new chat (#727): the Chief's own jobs (#408) under its message box, each a chip; a tap runs one now. From the feed's
// chief_jobs, which carries the whole list, or read from the server.
async function drawChiefJobChips(jobs = null) {
  const box = $('#chief-job-chips');
  if (!box || !state.features.includes('chief-jobs')) return;
  try { jobs ||= (await api('/chief/jobs')).jobs; } catch { return; } // no chips is all a failed read costs
  drawJobChips(box, jobs.filter((j) => j.on !== false), async (id) => {
    try { await api(`/chief/jobs/${encodeURIComponent(id)}/run`, { method: 'POST' }); toast(tr('Started')); } catch (e) { toast(e.message, true); }
  });
}

// The Chief's previous chats, in its settings. Picking one shows it: a panel that covers the chat makes way.
function renderChatList() {
  const el = $('#chief-chats');
  if (!el) return;
  el.innerHTML = state.chats.length
    ? state.chats.map((c) => `
      <button type="button" class="settings-link ${c.id === state.chatId ? 'active' : ''}" data-chat="${esc(c.id)}">
        <span class="grow">${esc(c.title)}</span><span class="faint">${esc(shortTime(c.updatedAt))}</span>
      </button>`).join('')
    : `<div class="faint" style="padding:11px 0;font-size:12.5px">${tr('No previous chats')}</div>`;
  $$('[data-chat]', el).forEach((b) => (b.onclick = () => { openChiefChat(b.dataset.chat); }));
}

// Under the Chief's header, the three latest chats other than the open one, each a chip: its title and short time, a
// round dot before the title while it has new replies. A tap opens it. No chat to show, no row. Drawn again from the
// feed's refresh (render) and from showChat, so a new chat, an opened one and a new reply all change it; left alone
// when nothing in it changed, so that a row scrolled sideways stays where it is.
const RECENT_CHATS = 3;
function renderRecentChats() {
  const el = $('#chief-recent');
  if (!el) return;
  const rows = (state.chats || []).filter((c) => c.id !== state.chatId).slice(0, RECENT_CHATS);
  const html = rows.map((c) => `
    <button type="button" class="chief-recent-chip" data-recent="${esc(c.id)}" title="${esc(c.title)}">${Unread.count(c) ? `<i class="chief-recent-dot" role="img" aria-label="${tr('New reply')}"></i>` : ''}<span class="chief-recent-title">${esc(c.title)}</span><span class="chief-recent-when">${esc(shortTime(c.updatedAt))}</span></button>`).join('');
  el.hidden = !rows.length;
  if (el.dataset.drawn === html) return;
  el.dataset.drawn = html;
  el.innerHTML = html;
  $$('[data-recent]', el).forEach((b) => (b.onclick = () => { showChat(b.dataset.recent); renderChatList(); }));
}

function actionBot(a) {
  const botId = a.botId || state.runs.find((r) => r.id === a.runId)?.botId;
  return state.bots.find((b) => b.id === botId);
}

function actionChip(a) {
  // from: a late result, a short turn of the Chief for what a bot found: "↩ From Web Surfer" opens that bot's chat.
  const icon = { created: '✨', updated: '✏️', run: '→', deleted: '🗑', stopped: '■', skill: '✦', job: '⏰', from: '↩' }[a.kind] || '';
  const screen = a.kind === 'run' && actionBot(a)?.computer === 'linux';
  // waits: what still waits for the owner's OK, in the server's words ("web access waits for your OK").
  const waits = typeof a.waits === 'string' && a.waits.trim() ? ` · <span class="waits">${esc(a.waits.trim())}</span>` : '';
  return `<button class="action-chip" data-kind="${esc(a.kind)}" ${a.botId ? `data-bot="${esc(a.botId)}"` : ''} ${a.runId ? `data-run-id="${esc(a.runId)}"` : ''}>${icon} ${esc(a.text)}${waits}${screen ? ` · ${tr('View live screen')}` : ''}</button>`;
}

// A mail draft (docs/api.md, "A mail draft", #415): one card with its header, its state, its text, Send now and
// Not now, and the bot whose run wrote it in its footer. A version the Chief wrote again later folds to one line, a
// sent one to its header; a tap opens them.
// A look's draft (#422, `unsaved`) is in no mailbox yet: "Not sent" alone.
const MAIL_STATE = { draft: tr('In Drafts · not sent'), kept: tr('Kept in Drafts · not sent'), unsaved: tr('Not sent'), unknown: tr('Maybe sent') };
// The card's buttons: what each sends (the Chief knows these words), and its label.
const MAIL_ACTIONS = { 'Send now': tr('Send now'), 'Not now': tr('Not now') };
// The run chips the card's footer takes the place of.
const mailChip = (m, a) => !!m.draft?.botId && (a.kind === 'run' || a.kind === 'from') && a.botId === m.draft.botId;
// The files the mail carries, as chips: the owner's upload opens as it does in their message, a bot's file as under
// its reply, a file the chat has none of is its name alone.
const mailFileHTML = (f) => {
  const chat = `chief:${state.chatId}`;
  const own = f.file ? ownFileSrc(f, chat) : null;
  if (own) return ownFileHTML(f, own, chat);
  return f.file && !String(f.file).startsWith('uploads/') ? botFileChipHTML(f) : fileChipHTML(f, false);
};
// The card's tap, where the server keeps the action (`prepared`, ADR 291): the card's own route, no message to the
// Chief. `p`: the message's prepared action when this server has them and its kind is one the page draws (the mail),
// and `index` its place in the chat; otherwise the card is as it was, its buttons the Chief's words.
const preparedMail = (m, index) => (state.features.includes('prepared-actions') && m.prepared?.kind === 'mail' && Number.isInteger(index) ? m.prepared : null);
function mailCardHTML(d, p = null, index = null) {
  const sent = d.state === 'sent';
  const away = p?.state === 'declined'; // Not now: put away, folded like a sent one
  const folded = sent || away;
  const bot = d.botId ? state.bots.find((b) => b.id === d.botId) : null;
  const name = d.bot || bot?.name || '';
  const waits = p ? ['ready', 'failed'].includes(p.state) : true; // sending, sent, put away, handed to the Chief: no buttons
  const actions = !waits || sent || d.earlier ? [] : d.state === 'kept' ? ['Send now'] : ['Send now', 'Not now'];
  const from = typeof p?.from === 'string' ? p.from.trim() : ''; // the Gmail account that sends it, said by the server while the owner has two or more
  const line = sent ? tr('Sent {time}', { time: esc(msgTime(d.sentAt)) }) : p?.state === 'sending' ? tr('Sending…') : p?.state === 'unknown' ? MAIL_STATE.unknown : away || d.unsaved ? MAIL_STATE.unsaved : MAIL_STATE[d.state] || MAIL_STATE.draft;
  const button = (c, i) => (p
    ? `<button type="button" class="btn${i ? '' : ' primary'}" data-prepared="${c === 'Send now' ? 'yes' : 'no'}" data-index="${index}">${esc(MAIL_ACTIONS[c] || c)}</button>`
    : `<button type="button" class="btn${i ? '' : ' primary'}" data-choice="${esc(c)}">${esc(MAIL_ACTIONS[c] || c)}</button>`);
  const card = `
    <section class="mail-card" aria-label="${tr('Mail draft')}"${d.earlier ? ' hidden' : ''}>
      <dl class="mail-head">${from ? `<dt>${tr('From')}</dt><dd class="mail-from">${esc(from)}</dd>` : ''}<dt>${tr('To')}</dt><dd>${esc(d.to)}</dd><dt>${tr('Subject')}</dt><dd class="mail-subject">${esc(d.subject)}</dd></dl>
      <div class="mail-state${sent ? ' sent' : ''}"><i></i>${line}</div>
      ${['failed', 'unknown'].includes(p?.state) && p.error ? `<div class="mail-error" role="alert">${esc(p.error)}</div>` : ''}
      ${d.text ? `<div class="mail-text"${folded ? ' hidden' : ''}>${esc(d.text)}</div>` : ''}
      ${d.attachments?.length ? `<div class="bubble-files mail-files"${folded && d.text ? ' hidden' : ''}>${d.attachments.map(mailFileHTML).join('')}</div>` : ''}
      ${actions.length ? `<div class="choices mail-actions">${actions.map(button).join('')}</div>` : ''}
      ${name ? `<div class="mail-foot"><button type="button" class="mail-link" data-mail-bot="${esc(d.botId)}">${esc(name)}</button>${bot?.computer === 'linux' ? ` · <button type="button" class="mail-link" data-mail-screen="${esc(d.botId)}">${tr('Screen')}</button>` : ''}</div>` : ''}
    </section>`;
  if (d.earlier) return `<button type="button" class="mail-old" data-mail-open>${tr('Earlier version · show')}</button>${card}`;
  return folded && d.text ? `${card}<button type="button" class="mail-link mail-show" data-mail-text>${tr('Show the text')}</button>` : card;
}
// A prepared action's card the server hands out as data (`prepared.card`, ADR 308, docs/api.md "A prepared action's card"): the
// answer to an invitation. The server says everything the card shows, in the account's language: its lines (the first is
// its title), its state line and its buttons, so this draws a kind it has never seen. Its buttons tap the same route as a mail's.
function preparedCardHTML(m, index) {
  const p = m.prepared;
  const c = p?.card;
  if (!state.features.includes('prepared-cards') || !c || !Array.isArray(p.lines) || !Number.isInteger(index)) return '';
  const lines = c.folded ? p.lines.slice(0, 1) : p.lines; // put away: folded to its header, as a mail is
  const buttons = Array.isArray(c.buttons) ? c.buttons : [];
  const error = ['failed', 'unknown'].includes(p.state) && p.error ? `<div class="mail-error" role="alert">${esc(p.error)}</div>` : '';
  return `
    <section class="mail-card" aria-label="${esc(c.title)}">
      <div class="mail-lines">${lines.map((l, i) => `<div${i ? '' : ' class="mail-subject"'}>${esc(l)}</div>`).join('')}</div>
      <div class="mail-state${p.state === 'sent' ? ' sent' : ''}"><i></i>${esc(c.status)}</div>
      ${error}
      ${buttons.length ? `<div class="choices mail-actions">${buttons.map((b) => `<button type="button" class="btn${b.primary ? ' primary' : ''}" data-prepared="${esc(b.answer)}" data-index="${index}">${esc(b.label)}</button>`).join('')}</div>` : ''}
    </section>`;
}
function wireMail(root) {
  $$('[data-mail-open]', root).forEach((b) => (b.onclick = () => { b.nextElementSibling.hidden = false; b.remove(); }));
  $$('[data-mail-text]', root).forEach((b) => (b.onclick = () => { $$('.mail-text, .mail-files', b.previousElementSibling).forEach((t) => (t.hidden = false)); b.remove(); }));
  // The tap on a card the server keeps the action of: yes sends that mail, no puts the card away. The chat is read
  // again from what the server answers, which says how it ended (the feed says it to the other apps).
  $$('[data-prepared]', root).forEach((b) => (b.onclick = async () => {
    const chat = state.chatId;
    $$('button', b.closest('.mail-actions')).forEach((x) => { x.disabled = true; });
    try {
      await api(`/chief/chats/${encodeURIComponent(chat)}/messages/${b.dataset.index}/prepared`, { method: 'POST', body: { answer: b.dataset.prepared } });
    } catch (e) { toast(e.message, true); }
    if (state.chatId === chat) showChat(chat);
  }));
  $$('[data-mail-bot]', root).forEach((b) => (b.onclick = () => setView('bot', b.dataset.mailBot)));
  $$('[data-mail-screen]', root).forEach((b) => (b.onclick = () => { setView('bot', b.dataset.mailScreen); openScreen(b.dataset.mailScreen); }));
}

// The "Remember these" card (docs/api.md, "The Remember these card", ADR 290): the facts the meet look read from the
// owner's mail, each a line they can strike out, with Remember these and Not now. The tap goes to a route of its own and
// the server saves the lines kept as notes, with no model; the card then says how many were saved, and Not now takes it
// away. Under it, the message's own answer buttons stay. The lines struck are kept here, by message, so that a redraw
// while the owner decides leaves them struck. A server without `facts-card` sends no `facts`.
const factsStruck = new Map(); // `chief:<chat>:<index>` → the places of the lines struck out
const factsKey = (chatId, index) => `chief:${chatId}:${index}`;
function factsCardHTML(f, index) {
  if (!state.features?.includes('facts-card') || !Array.isArray(f?.lines) || !f.lines.length || !Number.isInteger(index) || f.state === 'dismissed') return '';
  const label = tr('From your mail');
  if (f.state === 'saved') {
    return `<section class="facts-card" aria-label="${label}"><div class="facts-head">${label}</div><div class="facts-state"><i></i>${f.saved > 0 ? trn(f.saved, 'Remembered {n} note', 'Remembered {n} notes') : tr('These were notes already')}</div></section>`;
  }
  const struck = factsStruck.get(factsKey(state.chatId, index)) || new Set();
  const kept = f.lines.filter((_, i) => !struck.has(i)).length;
  return `
    <section class="facts-card" aria-label="${label}" data-facts="${index}">
      <div class="facts-head">${label}</div>
      <ul class="facts-list">${f.lines.map((l, i) => `<li><label class="facts-line${struck.has(i) ? ' struck' : ''}"><input type="checkbox" data-fact="${i}"${struck.has(i) ? '' : ' checked'}><span>${esc(l)}</span></label></li>`).join('')}</ul>
      <div class="facts-hint">${tr('Tap a line to strike it out.')}</div>
      <div class="choices facts-actions"><button type="button" class="btn primary" data-facts-remember${kept ? '' : ' disabled'}>${tr('Remember these')}</button><button type="button" class="btn" data-facts-away>${tr('Not now')}</button></div>
    </section>`;
}
function wireFacts(root) {
  $$('.facts-card[data-facts]', root).forEach((card) => {
    if (!/^\d+$/.test(card.dataset?.facts || '')) return;
    const index = Number(card.dataset.facts);
    const chatId = state.chatId;
    const boxes = $$('input[data-fact]', card);
    const remember = $('[data-facts-remember]', card);
    boxes.forEach((box) => (box.onchange = () => {
      factsStruck.set(factsKey(chatId, index), new Set(boxes.filter((b) => !b.checked).map((b) => Number(b.dataset.fact))));
      box.closest('.facts-line').classList.toggle('struck', !box.checked);
      remember.disabled = boxes.every((b) => !b.checked);
    }));
    const answer = async (body) => {
      $$('button', card).forEach((b) => (b.disabled = true));
      try {
        await api(`/chief/chats/${encodeURIComponent(chatId)}/messages/${index}/facts`, { method: 'POST', body });
        factsStruck.delete(factsKey(chatId, index));
        if (state.chatId === chatId) showChat(chatId); // the card as the server has it now: saved, or gone
      } catch (e) {
        toast(e.message, true);
        if (e.status === 409 && state.chatId === chatId) showChat(chatId); // another app put the card away: draw it as the server has it
        $$('button', card).forEach((b) => (b.disabled = false));
        remember.disabled = boxes.every((b) => !b.checked);
      }
    };
    remember.onclick = () => answer({ action: 'remember', keep: boxes.filter((b) => b.checked).map((b) => Number(b.dataset.fact)) });
    $('[data-facts-away]', card).onclick = () => answer({ action: 'dismiss' });
  });
}

// What the Chief is doing in a reply it is still writing, in words: its activity as the server says it
// (`{ tool, text }`, in the chat's pending reply and on its stream), '' when it said none. The words are the
// server's, the same as a bot's line for the same step (docs/api.md, "The working line"): the page has none of
// its own for a tool. A server from before it had words for every tool names the tool alone: "Working".
const chiefActivity = (a) => (a ? OpeningLine.text(a.text) || OpeningLine.NO_WORDS : '');
// The Chief's replies that are going on, by chat: what it is doing, '' until it says ("Thinking" on the line).
// The working line of the Chief's chat is drawn from it (placeStatusLines): a replying Chief is that line, with Stop.
const chiefTurns = new Map();
// The owner's messages that wait for the Chief, by chat, as the server lists them (a chat's `queued`).
const chiefQueued = new Map();

// index: the message's place in the whole chat (the server's), where it has one: an unasked message gets 👍 and 👎.
// A reply that failed or was stopped has `error`: alone it is the problem bubble, after text it is a block
// of its own under the text: the server's sentence, which names the runs that were stopped with it. A reply with
// neither has no bubble: the page writes no words of its own. A reply that is still being written (`pending`) has
// none either, only its chips so far: the working line under the chat says what the Chief is doing.
// A reply about a bot's result carries that run's `files` (docs/api.md, A late result): they are drawn in the
// bubble as under a bot's own message, under the text and above the problem, and alone when the reply has no words.
function chiefBubble(m, last = false, index = null) {
  // Its card stands under the newest reply only: an older reply's questions are part of its text (replyText).
  // A mail draft's card takes the card's place, but the reply is still the newest: its questions stay off its text, as on the phone.
  const newest = last && !m.pending;
  const open = newest && !m.draft && !m.answered; // an unasked message that was answered has no buttons (ADR 300)
  if (!newest && m.questions?.length) m = { ...m, text: replyText({ result: m.text, questions: m.questions }, false) };
  const files = !m.pending && Array.isArray(m.files) && m.files.length ? botFilesHTML(m.files) : '';
  // The pages it saved in this reply (#384, public/pages.js), as under a bot's reply, then those its bots saved for it.
  const pages = !m.pending && typeof Pages !== 'undefined' ? Pages.chipsHTML({ botId: 'chief', pages: [...(m.pages || []), ...(m.botPages || [])] }) : '';
  const update = !m.pending && m.projectUpdate && typeof ProjectUpdate === 'object' ? ProjectUpdate.of(m) : null; // a project update with its data: one card of the block kit; an older server's has only its text
  const version = !m.pending && !update && typeof VersionUpdate === 'object' ? VersionUpdate.of(m) : null; // the note of a new version with its data: one card; an older server's has only its text
  const body = update ? ProjectUpdate.html(update, m.projectUpdate) : version ? VersionUpdate.html(version) : m.pending
    ? '' // its draft, from a server that has drafts, is drawn in its place as it grows (followChief)
    : m.error && !m.text
      ? `<div class="md">${md(m.error)}</div>${files}`
      : m.text
        ? `<div class="md">${md(m.text, undefined, !m.error)}</div>${index != null && !m.error ? globalThis.docButton?.({ chat: state.chatId, at: index }, m.text) || '' : ''}${files}${pages}${m.error ? `<div class="problem-line"><div class="md">${md(m.error)}</div></div>` : ''}`
        : files + pages;
  // Its plan, folded under the reply (plan.js); a stopped or failed reply's stands above the message box instead.
  const plan = !m.pending && globalThis.Plan && m.plan && !(last && chiefStopped(m)) ? Plan.replyHTML(m.plan) : '';
  const mail = !m.pending && m.draft ? mailCardHTML(m.draft, preparedMail(m, index), index) : !m.pending && m.prepared?.card ? preparedCardHTML(m, index) : '';
  const facts = !m.pending && m.facts ? factsCardHTML(m.facts, index) : ''; // under the reply, above its answer buttons
  return `
    <div class="bubble-row from-bot"${m.pending ? ' data-pending' : ''}>
      <div class="stack">
        ${m.pending ? '' : globalThis.aboutHTML?.(m) || ''}
        ${body ? `<div class="bubble from-bot ${m.error && !m.text ? 'problem' : ''}${update || version ? ' pu' : ''}">${body}${plan}</div>` : m.pending ? draftHTML(replyDrafts.of(`chief:${state.chatId}`)) : ''}
        ${mail}
        ${facts}
        ${m.pending || m.error ? '' : globalThis.inlineCardsHTML?.(m) || ''}
        <div class="actions">${(m.actions || []).filter((a) => !mailChip(m, a)).map(actionChip).join('')}</div>
        ${!m.pending && (m.text || m.error) ? `<div class="bubble-meta${Ratings.shows(m, state.features, index) ? '' : ' on-hover'}">${esc(msgTime(m.endedAt || m.at))}${copyBtn(m.text || m.error)}${Ratings.shows(m, state.features, index) ? Ratings.html(m.rating, index, CHIEF_COLOR) : ''}</div>` : ''}
        ${open ? choicesHTML(m.choices, m.yes, CHIEF_COLOR, '', Number.isInteger(index) ? { key: `chief:${state.chatId}:${index}`, url: `/chief/chats/${encodeURIComponent(state.chatId)}/messages/${index}/choices-dismissed`, dismissed: m.choicesDismissed } : null, m.answerKey) + questionsHTML(m.questions, m.questionChoices, `chief:${state.chatId}:${m.at ?? index}`, !!m.appAsk) : ''}
      </div>
    </div>`;
}

// The Chief's plan (plan.js; docs/api.md, "The plan"): what its reply is about, by the chat. An id for a reply's
// plan, for Dismiss: the chat and the time the reply began.
const chiefPlanId = (chatId, m) => `chief:${chatId}:${m?.at || ''}`;
const chiefStopped = (m) => !!m && !m.pending && !!m.error && Plan.has(m.plan) && !Plan.finished(m.plan) && !Plan.dismissed(chiefPlanId(state.chatId, m));
// view: the pending reply's plan, live; else the last reply's, when it was stopped or failed before it was done.
function drawChiefPlan(chatId, last) {
  const slot = $('#view-chief .plan-slot');
  if (!slot || !globalThis.Plan) return;
  slot.style.setProperty('--c', CHIEF_COLOR);
  const view = !chatId || !last ? null
    : last.pending ? (last.plan ? { kind: 'live', plan: last.plan, id: chiefPlanId(chatId, last), who: chiefTitle() } : null)
    : chiefStopped(last) ? { kind: 'stopped', plan: last.plan, id: chiefPlanId(chatId, last), who: chiefTitle() } : null;
  Plan.draw(slot, `chief:${chatId || ''}`, view, () => { if (state.chatId === chatId) showChat(chatId); });
}

// What Approve sends to answer a bot's plan for the Chief (the server knows it).
const PLAN_APPROVAL = 'Approved. Go ahead.';
// A bot's suggestion for the Chief: nothing happens until you answer it.
const suggestionBubble = (m) => `
  <div class="bubble-row from-me"><div class="stack from-bot-msg">
    <div class="bot-msg-label">${tr('Suggestion from {name}', { name: m.from ? botLabel(m.from) : tr('a bot') })}</div>
    <div class="bubble from-other-bot suggestion-msg" data-expand><div class="md clamp">${md(m.text, undefined, true)}</div></div>
    <div class="bubble-meta on-hover">${copyBtn(m.text)}</div>
    ${m.status === 'pending' ? `<div class="suggestion-actions"><button class="btn" data-sug-dismiss>${tr('Decline')}</button><button class="btn primary" data-sug-build>${tr('Approve')}</button></div>` : m.status === 'dismissed' ? `<div class="bot-msg-label">${tr('You declined it')}</div>` : ''}
  </div></div>`;

// A bot the Chief handed a task, with its final reply once the teammates it asked had answered.
const reportBubble = (m, at = null) => `
  <div class="bubble-row from-me"><div class="stack from-bot-msg">
    ${globalThis.aboutHTML?.(m) || ''}
    <div class="bot-msg-label">${tr('Message from {name}', { name: m.from ? botLabel(m.from) : tr('a bot') })}</div>
    ${m.text ? `<div class="bubble from-other-bot report-msg"><div class="md">${md(m.text, undefined, !m.error)}</div>${at != null ? globalThis.docButton?.({ chat: state.chatId, at }, m.text) || '' : ''}${botFilesHTML(m.files)}</div>
    <div class="bubble-meta on-hover">${copyBtn(m.text)}</div>` : `<div class="bubble from-other-bot report-msg">${botFilesHTML(m.files)}</div>`}
    ${m.error ? '' : globalThis.inlineCardsHTML?.(m) || ''}
  </div></div>`;

// at: the message's place in the whole chat (the chat may have come in part, from `offset` on).
// What a message is about (ADR 223): its team, in the team's colour, and the project before it where the server
// names one (a chat that is not the project's own). A tap opens the team's chat. With a project and no team (ADR 260)
// the project's own name, in its colour, and a tap opens the project.
function aboutHTML(m) {
  const t = m?.about?.team;
  const only = m?.about?.project;
  if (!t?.name && only?.name) return `<button class="about" data-about-project="${esc(only.id || '')}" style="--c:${esc(aboutColor(only.color))}"><span class="about-sq"></span><span class="about-team">${esc(only.name)}</span></button>`;
  if (!t?.name) return '';
  const p = m.about.project?.name;
  return `<button class="about" data-about-team="${esc(t.id || '')}" style="--c:${esc(aboutColor(t.color))}"><span class="about-sq"></span>${p ? `<span class="about-project">${esc(p)}</span><span class="about-sep">›</span>` : ''}<span class="about-team">${esc(t.name)}</span></button>`;
}
const aboutColor = (c) => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : 'var(--muted)');
const messageHTML = (m, i, all, at = i) => (m.role === 'user' ? userBubble(m) : m.role === 'suggestion' ? suggestionBubble(m) : m.role === 'report' ? reportBubble(m, at) : steeredBubbles(m.steered) + chiefBubble(m, !m.projectUpdate && all.slice(i + 1).every((x) => x.projectUpdate), at));
// What the owner steered into a reply while the Chief worked (ADR 040): their messages, before that reply, without buttons.
const steeredBubbles = (list) => (Array.isArray(list) ? list : []).map((x) => `<div class="bubble-row from-me" data-steered><div class="stack mine">${globalThis.Quote?.history(String(x.text || '')) || ''}<div class="bubble from-me" data-text="${esc(String(x.text || ''))}">${escMentions(String(x.text || ''), CHIEF_BOT.id)}${filesHTML(Array.isArray(x.attachments) ? x.attachments : [], `chief:${state.chatId}`)}</div><div class="bubble-meta on-hover"><span>${tr('Steered · {time}', { time: esc(msgTime(x.at)) })}</span>${copyBtn(String(x.text || ''))}</div></div></div>`).join('');

const userBubble = (m) => `<div class="bubble-row from-me"><div class="stack mine">${globalThis.aboutHTML?.(m) || ''}${globalThis.BoardEdit?.aboutHTML(m.card) || ''}${globalThis.Quote?.history(m.text) || ''}<div class="bubble from-me" data-text="${esc(m.text)}">${escMentions(m.text, CHIEF_BOT.id)}${filesHTML(m.attachments, `chief:${state.chatId}`)}</div>${m.text ? `<div class="bubble-meta on-hover">${copyBtn(m.text)}</div>` : ''}</div></div>`;

function wireActions(root) {
  wireMail(root);
  wireFacts(root);
  if (typeof ProjectUpdate === 'object') ProjectUpdate.wire(root);
  if (typeof VersionUpdate === 'object') VersionUpdate.wire(root);
  $$('.action-chip', root).forEach((b) => {
    b.onclick = async () => {
      if (b.dataset.kind === 'skill') return setView('skills');
      const a = { botId: b.dataset.bot, runId: b.dataset.runId };
      let bot = actionBot(a);
      try {
        // Older chats only stored a run ID, which may be outside the recent-run list.
        if (!bot && a.runId) {
          const run = await api(`/runs/${encodeURIComponent(a.runId)}`);
          bot = state.bots.find((x) => x.id === run.botId);
        }
        if (bot) {
          setView('bot', bot.id);
          if (b.dataset.kind === 'run' && bot.computer === 'linux') openScreen(bot.id);
        } else if (a.runId) openRun(a.runId);
      } catch (e) { toast(e.message, true); }
    };
  });
}

// Open the Chief on this chat (null: a new one), whether or not its page is built yet.
function openChiefChat(id) {
  const built = !!$('#chat-thread');
  if (!built) state.chatId = id;
  state.chatNew = !id;
  setView('chief');
  if (built) {
    delete $('#chat-thread')._opening;
    showChat(id);
  }
}

// The owner reads at the end of the Chief's chat, not back up: what arrives then scrolls it.
const nearEnd = (thread) => thread.scrollHeight - thread.scrollTop - thread.clientHeight < 160;

async function showChat(id) {
  const thread = $('#chat-thread');
  const form = $('#view-chief form.composer');
  if (!thread) return;
  const previous = state.chatId;
  // A feed refresh of the visible chat must not cancel a switch the owner just requested.
  if (id && id === previous && thread._opening && thread._opening.id !== id) {
    thread._opening.refresh = true;
    return;
  }
  const request = thread._opening = { id };
  // No visible conversation yet on a direct link. Keep the box out of use until its chat is drawn.
  if (form) form.inert = !!id && !thread.dataset.chat && !thread.querySelector('.chief-empty');
  let chat;
  if (id) {
    try { chat = await api(`/chief/chats/${id}${chatPart(thread, id)}`); } catch (e) {
      if (thread._opening !== request || state.chatId !== previous) return;
      delete thread._opening;
      if (form) form.inert = false;
      toast(e.message, true);
      state.chatId = thread.dataset.chat || null;
      if (state.view === 'chief') writeHash();
      sayPresent();
      syncRead();
      if (request.refresh && state.chatId) return showChat(state.chatId);
      return;
    }
    if (thread._opening !== request || state.chatId !== previous) return;
  }
  if (state.chatStream) { state.chatStream.close(); state.chatStream = null; }
  delete thread._opening;
  if (form) form.inert = false;
  state.chatReload = false;
  form?._switchChat?.(id, id && state.questionChat?.id === id ? chat?.messages.at(-1)?.answerKey : null);
  state.chatId = id;
  if (id) state.chatNew = false;
  if (state.view === 'chief') writeHash();
  globalThis.renderRecentChats?.();
  globalThis.renderChatList?.();
  if (!id) {
    delete thread.dataset.mentions;
    delete thread.dataset.chat;
    sayPresent();
    syncRead();
    // A new chat is the Chief's head and the message box (#635): no tagline, no example requests.
    thread.innerHTML = `<div class="chief-empty">${chiefFigure('lg')}<h3>${esc(chiefTitle())}</h3></div>`;
    drawChiefJobChips();
    setSendBusy(form, false);
    globalThis.drawChiefPlan?.(null, null);
    placeStatusLines(); // a line of the chat that was here goes
    if (!matchMedia('(pointer: coarse)').matches) form.text.focus();
    return;
  }
  // The same chat drawn again (a bot's report, a /btw answer, a reply that ended with the chat read again): an owner
  // reading back up stays where they are (#1073). Another chat opens at its end.
  const stays = thread.dataset.chat === id && !nearEnd(thread);
  const at = thread.scrollTop;
  drawChatRows(thread, id, chat);
  if (chat.busy) openingLines.say(`chief:${id}`, chat.openingLine); else openingLines.end(`chief:${id}`);
  // Its reply that is going on, and what waits for it: both as the server has them now.
  if (chat.busy) chiefTurns.set(id, chiefActivity(chat.messages.filter((m) => m.pending).pop()?.activity)); else chiefTurns.delete(id);
  chiefQueued.set(id, queuedList(chat.queued));
  thread._last = chat.messages.filter((m) => m.role === 'chief' && !m.projectUpdate).pop() || null; // the reply whose plan shows above the box
  globalThis.drawChiefPlan?.(id, thread._last);
  placeStatusLines();
  updateChatNeeds(thread, 'chief');
  thread.scrollTop = stays ? at : thread.scrollHeight;
  sayPresent();
  syncRead();
  placeChiefLine(); // the "New" line, when this chat was opened with new replies
  markSearch(); // what you searched for, marked in the chat
  if (state.jump?.chatId === id) jumpTo($(`[data-msg="${state.jump.index}"]`, thread)); // from a search match
  setSendBusy(form, chat.busy, stopChief);
  if (chat.busy) followChief(id, chat.messages.filter((m) => m.pending).pop()?.at);
}

// A long Chief chat is read in parts (#1104): its last CHAT_PAGE messages when it opens, older ones as the owner
// scrolls up (loadOlder). Drawn again, the same chat is read from the first message on screen, or from further back
// when the "New" line or a search match is there.
const CHAT_PAGE = 100;
function chatPart(thread, id) {
  const from = [];
  if (thread.dataset.chat === id && Number.isInteger(thread._from)) from.push(thread._from);
  if (state.jump?.chatId === id && Number.isInteger(state.jump.index)) from.push(state.jump.index);
  const line = newLine.first(`chief:${id}`) ?? state.chats?.find(c => c.id === id)?.firstUnread;
  if (Number.isInteger(line)) from.push(line);
  return from.length ? `?offset=${Math.max(0, Math.min(...from))}` : `?limit=${CHAT_PAGE}`;
}

// The rows of a chat's messages (a part of it: chat.offset is the place of its first), each with its place in the
// whole chat (data-msg), wired.
function drawChatRows(thread, id, chat) {
  const from = chat.offset || 0;
  const form = $('#view-chief form.composer');
  thread.innerHTML = chat.messages.map((m, i, all) => messageHTML(m, i, all, from + i).replace('class="bubble-row', `data-msg="${from + i}" class="bubble-row`)).join('');
  thread.dataset.mentions = mentionSig(); // what its mentions were matched against (see renderChief)
  thread.dataset.chat = id; // whose messages these are (see placeChiefLine)
  thread._messages = chat.messages; // the part on screen, for older ones to go before (loadOlder)
  thread._rows = $$(':scope > .bubble-row', thread).length; // and its rows: one the page adds itself is not among them
  thread._mine = chat.messages.filter((m) => m.role === 'user'); // what the owner wrote in it, as botdot has it (see ownWords)
  thread._from = from; // the place of its first row in the whole chat (see chiefArrives)
  wireActions(thread);
  wireChoices(thread, (t, key) => sendFrom(form, () => sendToChief(t, [], key)));
  $$('[data-expand]', thread).forEach((el) => (el.onclick = (e) => { if (!e.target.closest('a') && getSelection().isCollapsed) el.firstElementChild.classList.toggle('clamp'); })); // a click that ends a selection (to quote it) folds nothing
  $$('[data-about-team]', thread).forEach((b) => (b.onclick = () => openTeamChat(b.dataset.aboutTeam)));
  $$('[data-about-project]', thread).forEach((b) => (b.onclick = () => { if (b.dataset.aboutProject) Company.enter(b.dataset.aboutProject); }));
  const build = $('[data-sug-build]', thread);
  if (build) build.onclick = withKey(async (key) => { if (await sendFrom(form, () => sendToChief(PLAN_APPROVAL, [], key))) build.closest('.suggestion-actions')?.remove(); });
  const dismiss = $('[data-sug-dismiss]', thread);
  if (dismiss) dismiss.onclick = () => api(`/chief/chats/${id}/dismiss`, { method: 'POST' }).then(() => showChat(id)).catch((e) => toast(e.message, true));
}

// The owner scrolled up to the first message on screen: the CHAT_PAGE before it go above, and what was in view stays
// where it was. One read at a time; nothing while a reply is drawn from its stream (its rows have no place yet).
async function loadOlder(thread) {
  const id = thread.dataset.chat;
  const from = thread._from;
  if (!id || !(from > 0) || thread._older || state.chatStream || !thread._messages) return;
  // Rows this page added itself (a message sent, its reply) are not among them: the chat is read again first.
  if ($$(':scope > .bubble-row', thread).length !== thread._rows) { showChat(id); return; }
  thread._older = true;
  try {
    const off = Math.max(0, from - CHAT_PAGE);
    const part = await api(`/chief/chats/${id}?offset=${off}&limit=${from - off}`);
    if (thread.dataset.chat !== id || thread._from !== from || state.chatStream) return;
    const below = thread.scrollHeight - thread.scrollTop;
    drawChatRows(thread, id, { messages: [...part.messages, ...thread._messages], offset: part.offset });
    updateChatNeeds(thread, 'chief');
    placeStatusLines();
    thread.scrollTop = thread.scrollHeight - below;
    placeChiefLine();
    markSearch();
  } catch (e) {
    console.warn(e.message);
  } finally {
    thread._older = false;
  }
}

// Stop the Chief's reply in a chat: the open one, from the box of a server that has no Send while it replies.
// Stop on the Chief's reply, as a bot run's Stop (stopRun): it says it is stopping, or why it could not (#1070).
async function stopChief(id = state.chatId) {
  try { await api(`/chief/chats/${encodeURIComponent(typeof id === 'string' ? id : state.chatId)}/stop`, { method: 'POST' }); toast(tr('Stopping…')); }
  catch (e) { toast(e.message, true); }
}

// Rejects when the message did not go, with nothing added to the chat: the caller keeps what was typed or
// tapped and says why (wireComposer, sendFrom). key: the message's (messageKey), the same when it is sent again.
// From Send until botdot answers the message stands in the chat as the page's own bubble (sentAtOnce), with
// "Working" under it; the answer puts botdot's version in its place, and a send that failed takes it away.
async function sendToChief(text, attachments = [], key = messageKey()) { return sendToChiefAbout(text, attachments, key, null); }
// What the owner said in a voice conversation with the Chief (voice.js), sent as their message and marked as spoken
// (docs/api.md, `voice`): to the chat that is open, a new one when none is.
globalThis.sendVoiceMessageToChief = (text, unsaid = '') => sendToChiefAbout(text, [], messageKey(), null, true, unsaid);
// The message box's send: the same, with the board tile the owner pointed at (board-edit.js), if any.
async function sendToChiefAbout(text, attachments, key, card, voice = false, unsaid = '') {
  let id = state.chatId;
  const fresh = !id;
  let at = `chief:${id || ''}`; // the chat the bubble stands in: the new one has no id until it is made
  sentAtOnce(at, { key, text, attachments, card });
  showSent($('#chat-thread'));
  let took;
  try {
    if (fresh) {
      // No message was sent yet: whatever failed here, it was not sent.
      const chat = await api('/chief/chats', { method: 'POST' }).catch((e) => { throw Object.assign(e, { unsure: false }); });
      id = chat.id;
      if (!state.chatId) {
        state.chatId = id;
        state.chatNew = false;
        $('#view-chief form.composer')?._createdChat?.(id);
      }
      sentMoved(at, at = `chief:${id}`);
    }
    took = await api(`/chief/chats/${id}/messages`, { method: 'POST', body: { text, attachments, key, ...(card ? { card: card.card, project: card.project } : {}), ...(voice ? { voice: true, ...(unsaid ? { unsaid } : {}) } : {}) } });
  } catch (e) {
    if (fresh && id) e.chatKey = at;
    sentOver(at, key, false); // it did not go: nothing of it stays in the chat
    placeStatusLines();
    throw e;
  }
  // The message went. Nothing from here on may reject: the caller would put a sent message back into the box.
  globalThis.BoardEdit?.sent(card); // the chip and the ring of the tile it was about are done
  try {
    // botdot had it already, from a send whose answer was lost: the chat as botdot has it, with the message once.
    if (state.chatId !== id) { sentOver(at, key); loadChief().then(markMore); return; }
    if (took?.again) { await showChat(id); loadChief().then(markMore); return; }
    // The Chief is replying: the message waits its turn on the botdot server (the chat's `queued`). It is drawn
    // from that list, faded, and the page adds no bubble of its own. The reply that is going on is followed
    // already; a second stream is opened only when this page follows none.
    const queued = queuedList(took?.queued);
    if (queued.length) {
      if (state.chatId !== id) return;
      if (!state.chatStream || $('#chat-thread').dataset.chat !== id) { await showChat(id); return; }
      chiefQueued.set(id, queued);
      placeStatusLines();
      const t = $('#chat-thread');
      t.scrollTop = t.scrollHeight;
      return;
    }
    const thread = $('#chat-thread');
    // The page still follows a reply here, and botdot took this message at once: that reply ended a moment ago,
    // and its end has not reached the page. The chat as botdot has it shows both, and follows the new reply.
    if (state.chatStream && thread.dataset.chat === id) { await showChat(id); loadChief().then(markMore); return; }
    if (fresh || !thread.dataset.chat) {
      thread.innerHTML = ''; // the empty chat's greeting is gone, now that the message went
      thread.dataset.chat = id;
      thread._mine = [];
      thread._messages = [];
      thread._rows = 0;
      thread._from = 0;
      syncRead(); // the new chat is on screen: its reply is read as it arrives
    }
    // An open card's questions become part of its reply's text: the chat as botdot has it, drawn when the reply comes.
    if ($('.ask-card', thread)) state.chatReload = true;
    $$('.choices, .choices-undo, .ask-card', thread).forEach((c) => c.remove()); // answered
    sentOver(at, key); // the message as botdot took it stands where the page's own stood
    thread.insertAdjacentHTML('beforeend', userBubble({ text: text || 'Have a look at the attached files.', attachments }) + chiefBubble({ pending: true }));
    thread._last = { pending: true }; // a new reply: a stopped plan above the box goes
    globalThis.drawChiefPlan?.(id, thread._last);
    (thread._mine ||= []).push({ text, attachments });
    updateChatNeeds(thread, 'chief'); // the cards stay last
    chiefTurns.set(id, ''); // its reply began: the working line says so, with Stop
    placeStatusLines();
    thread.scrollTop = thread.scrollHeight;
    setSendBusy($('#view-chief form.composer'), true, stopChief);
    writeHash(); // state.chatId is this chat
    followChief(id, (took?.messages || []).filter((m) => m.pending).pop()?.at); // the reply as botdot began it
    loadChief().then(markMore);
  } catch (e) { console.error(e); } finally {
    // Whichever way the chat was drawn from the answer: the page's own bubble is over.
    sentOver(at, key);
    placeStatusLines();
  }
}

// The Chief's reply in a chat as it happens: what it is doing goes to the working line, a chip under the reply's
// row, and the reply in that row's place when it is done. One stream at a time: the one before is closed.
// at: its message's, from botdot: how a voice conversation knows this reply from the one before it (voice.js).
function followChief(id, at) {
  const thread = $('#chat-thread');
  const rows = $$('[data-pending]', thread);
  const row = rows[rows.length - 1]; // the reply being written; none when this page did not draw it
  if (state.chatStream) state.chatStream.close();
  const es = new EventSource(`/api/chief/chats/${id}/stream`);
  state.chatStream = es;
  if (typeof Voice === 'object') Voice.chiefStarted(id, at); // a voice conversation times its turns from it (voice.js)
  es.onmessage = (msg) => {
    if (state.chatId !== id) return es.close();
    const ev = JSON.parse(msg.data);
    if (ev.type === 'activity') {
      if (chiefTurns.get(id) !== chiefActivity(ev)) { chiefTurns.set(id, chiefActivity(ev)); placeStatusLines(); }
      if (typeof Voice === 'object') Voice.chiefLine(id, ev.text, ev.spoken, at); // what it is doing, said when the wait is long (voice.js)
    } else if (ev.type === 'opening_line') {
      if (openingLines.say(`chief:${id}`, ev.text)) placeStatusLines();
    } else if (ev.type === 'plan') {
      const pending = { ...(thread._last?.pending ? thread._last : { pending: true, at: '' }), plan: ev.plan || undefined };
      thread._last = pending;
      globalThis.drawChiefPlan?.(id, pending);
    } else if (ev.type === 'reply_draft') {
      // The reply as it is written, in the row of the reply (the last one: the chat may have been drawn again).
      if (showsDrafts()) replyDrafts.say(`chief:${id}`, String(ev.text ?? ''), () => [$$('[data-pending]', thread).pop(), thread]);
      if (typeof Voice === 'object') Voice.chiefDraft(id, String(ev.text ?? ''), at); // spoken a sentence at a time, in a voice conversation (voice.js)
    } else if (ev.type === 'action') {
      row?.querySelector('.actions')?.insertAdjacentHTML('beforeend', actionChip(ev.action));
      wireActions(row);
      refresh();
    } else if (ev.type === 'steered') {
      // The reply read a steered message: the owner's messages it read stand before it, in place of what was there.
      if (row?.isConnected) {
        while (row.previousElementSibling?.matches('[data-steered]')) row.previousElementSibling.remove();
        row.insertAdjacentHTML('beforebegin', steeredBubbles(ev.steered));
      } else state.chatReload = true;
    } else if (ev.type === 'file') {
      row?.insertAdjacentHTML('beforebegin', reportBubble(ev.message)); // a bot's file, while the Chief still waits for it
      placeStatusLines(); // it arrives (chiefArrives)
    } else if (ev.type === 'done') {
      if (typeof Voice === 'object') Voice.chiefEnded(id, ev.message, at); // what remains of the reply is said, in a voice conversation (voice.js)
      const near = nearEnd(thread); // read before the reply takes its place: it moves only an owner at the end (#1073)
      es.close();
      if (state.chatStream === es) state.chatStream = null;
      openingLines.end(`chief:${id}`);
      chiefTurns.delete(id);
      placeStatusLines(); // the reply is here, or it couldn't finish: the line goes
      replyDrafts.end(`chief:${id}`); // and its draft: the reply takes its place
      // A bot's reply that came in meanwhile, or the next turn that began (see followFeed): show the whole chat again.
      // A reply about a mail draft changes the cards before it too (one folds, one is kept): the chat as botdot has it.
      if ($('.mail-card', thread) || ev.message?.draft) state.chatReload = true;
      // A reply with quick answers is drawn from the chat as botdot has it: its place in the chat is what the small × saves by.
      if (ev.message?.choices?.length && state.features?.includes('choices-dismiss')) state.chatReload = true;
      if (state.chatReload) { state.chatReload = false; return showChat(id); }
      thread._last = ev.message || null;
      globalThis.drawChiefPlan?.(id, thread._last); // its plan goes under the reply, or stands as stopped
      if (ev.message) {
        // In the place of the row this page drew for it; a reply it drew none for goes to the end.
        if (row && row.isConnected !== false) { row.outerHTML = chiefBubble(ev.message, true); placeStatusLines(); } // the reply arrives (chiefArrives)
        else { thread.insertAdjacentHTML('beforeend', chiefBubble(ev.message, true)); updateChatNeeds(thread, 'chief'); placeStatusLines(); }
        wireActions(thread);
        wireChoices(thread, (t, key) => sendFrom($('#view-chief form.composer'), () => sendToChief(t, [], key)));
      }
      if (near) thread.scrollTop = thread.scrollHeight;
      setSendBusy($('#view-chief form.composer'), false);
      refresh();
    }
    if (nearEnd(thread)) thread.scrollTop = thread.scrollHeight;
  };
  // EventSource reconnects after transport errors; the server replays current activity.
  es.onerror = () => { if (state.chatId !== id) es.close(); };
}
