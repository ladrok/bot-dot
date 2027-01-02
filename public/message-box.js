// The message box of a chat (the Chief's, a bot's, a group's, a shared room's): the text being typed, its files, the
// passages quoted in it, the "@" and "/" suggestions, one send at a time, and what comes back when a send failed. It
// keeps all of that by chat; a caller says which chat a box is for and how a message is sent, and nothing about the
// box is kept on the form (docs/decisions/2026-12-21-the-web-pages-message-box-is-one-module.md).
//
// A chat is named 'chief' (the box of all the Chief's chats, see openChat), 'bot:<id>', 'group:<id>' or 'room:<id>'.
// form is the box's `form.composer`, as composerHTML draws it. On a form with no box, or null, leave, openChat, chatMade and quote do nothing.
//
//   wire(form, chat, send)     Makes the form that chat's box. What the chat kept comes back into it: a message whose send
//                              failed after its chat was left, then what was typed and not sent.
//                              send({ text, files, key, card }) sends: a promise that rejects when the message did not go,
//                              with the server's sentence as its error. card: the Board tile the owner pointed at, or
//                              null. A rejection may carry `chatKey`: the chat the message was for, when it was made meanwhile
//                              (one of the Chief's by its id: 'chief:<id>').
//   leave(form)                Its view is about to show another chat: what was typed and not sent waits for this one.
//   openChat(form, id, answer) The Chief's box shows chat id (null: a new one). answer: the key of the setup question it asks.
//   chatMade(form, id)         The new Chief chat it stands in got its id.
//   quote(form, source, text)  Adds a passage to the message.
//   takeBack(form, chat, { text, attachments })  A waiting message the owner took back: into this box, or kept for that
//                              chat's when form is null; one of the Chief's chats is 'chief:<id>' here.
//   sendFrom(form, send)       A send from outside the box (a quick answer, a question card, a starter): whether it went.
//   sending(form)              Whether a send of this chat is under way.

// The line above the message box: one sentence of the page's, or none.
function showBoxNote(form, text) {
  const note = form?.querySelector('.send-note');
  if (!note) return;
  note.textContent = text || '';
  note.classList.toggle('hidden', !text);
}

const MessageBox = (() => {
  const MAX_BOX_TEXT = 200; // px: the message box stops growing here and scrolls (style.css: .composer textarea max-height)
  const boxes = new WeakMap(); // form → its box
  // The chats with a send under way, by their form: one message goes at a time, from the message box or from
  // outside it. A second Send or tap meanwhile sends nothing, and loses nothing.
  const sendingIn = new WeakSet();
  // What waits for a chat until its box shows it again, by chat; a Chief's chat is 'chief:<id>', a new one 'chief:'.
  const drafts = new Map(); // typed and not sent: { text, refs, files, failed, note }
  const givenBack = new Map(); // a send that failed after its chat was left, or a message taken back: { text, held, err, sent }

  // Where a chat's files go: the bot's, the group's or the Chief's workspace. A shared room takes none.
  const uploadsOf = (chat) => (chat.startsWith('room:') ? null : chat);
  // The chat its mentions are matched for (mentionCtx).
  const mentionsOf = (chat) => (chat === 'chief' ? CHIEF_BOT.id : chat.startsWith('bot:') ? chat.slice(4) : chat);
  // The tile of the Board a message is about (board-edit.js), in the Chief's and a bot's chat.
  const cardOf = (chat) => (chat === 'chief' ? globalThis.BoardEdit?.cardFor('chief', state.chatId)
    : chat.startsWith('bot:') ? globalThis.BoardEdit?.cardFor('bot', chat.slice(4)) : null);

  // The line above the message box after a send that failed: why, and that nothing is lost. A request that
  // got no answer, a refusal with the server's sentence, and an answer nobody can read the outcome from.
  function sendNoteText(err) {
    const kept = tr('Your message is still here.');
    if (err?.unsure) return tr('It may have been sent: check the chat. {kept}', { kept });
    if (err?.unreached || !err?.message) return tr("Not sent: can't reach botdot. {kept}", { kept });
    const said = String(err.message).trim();
    return tr('Not sent: {reason} {kept}', { reason: `${said}${/[.!?…]$/.test(said) ? '' : '.'}`, kept });
  }
  // err: why the send failed; nothing takes the line away.
  const showSendNote = (form, err) => showBoxNote(form, err ? sendNoteText(err) : '');
  // A failed message back in the box, in front of what was typed since.
  const withFailed = (failed, typedSince) => (failed && typedSince.trim() ? `${failed}\n${typedSince}` : failed || typedSince);
  // Files botdot already has (those of a message taken back), as a message box holds them: ready to send.
  const readyFiles = (list) => (Array.isArray(list) ? list : []).filter((f) => f && typeof f.file === 'string')
    .map(({ name, file, size, readable }) => ({ key: Math.random().toString(36).slice(2), name: String(name ?? file), file, size, readable, status: 'ready' }));
  // A message kept for its chat's box. Two that wait there together are one new message, with no key yet.
  function keep(chat, { text, held, err, sent }) {
    const was = givenBack.get(chat);
    givenBack.set(chat, { text: withFailed(text, was?.text || ''), held: [...held, ...(was?.held || [])], err: err || was?.err || null, sent: was ? null : sent });
  }
  // What waited for a chat, taken once.
  const taken = (map, chat) => { const v = map.get(chat); map.delete(chat); return v; };

  // Files attached in a message box: uploaded right away into the chat's workspace (`to`), and sent with the message.
  function wireAttachments(form, to) {
    const list = $('.attach-list', form);
    const input = form.files;
    let held = [];
    const ready = () => held.filter((f) => f.status === 'ready');
    // Uploads one; one the AI notice held back keeps its bytes (`waits`), for again().
    const upload = (f, file) => sendBytes(`/api/uploads?to=${encodeURIComponent(to)}`, file).then((d) => {
      Object.assign(f, d, { name: file.name, status: 'ready' });
    }).catch((e) => { f.status = 'failed'; if (e.refused) f.waits = file; toast(`${file.name}: ${e.message}`, true); }).finally(() => { f.redraw?.(); delete f.redraw; });
    const draw = () => {
      // A bot's box may have been rebuilt during the upload.
      for (const f of held) if (f.status === 'uploading') f.redraw = draw;
      list.classList.toggle('hidden', !held.length);
      list.innerHTML = held.map((f) => fileChipHTML(f, true)).join('');
      $$('[data-unattach]', list).forEach((b) => (b.onclick = () => { held = held.filter((f) => f.key !== b.dataset.unattach); draw(); }));
    };
    const add = (picked) => {
      for (const file of picked) {
        if (held.length >= 10) { toast(tr('Attach at most 10 files at a time.'), true); break; }
        const f = { key: Math.random().toString(36).slice(2), name: file.name, size: file.size, status: 'uploading' };
        held.push(f);
        upload(f, file);
      }
      draw();
    };
    // On a wide screen the paperclip also offers the phone's files (phone-drop.js): they arrive in this list, ready to send.
    const fromPhone = (saved, f) => {
      if (held.length >= 10) return toast(tr('Attach at most 10 files at a time.'), true);
      held.push({ ...saved, key: Math.random().toString(36).slice(2), name: f.name, status: 'ready' });
      draw();
    };
    $('.attach-btn', form).onclick = (e) => (PhoneDrop.can()
      ? PhoneDrop.attachMenu(e.currentTarget, () => input.click(), () => PhoneDrop.open($('.composer-wrap', form), { to: `/api/uploads?to=${encodeURIComponent(to)}`, place: (card) => list.before(card), onFile: fromPhone }))
      : input.click());
    input.onchange = () => { add([...input.files]); input.value = ''; };
    form.text.addEventListener('paste', (e) => { if (e.clipboardData?.files?.length) { e.preventDefault(); add([...e.clipboardData.files]); } });
    // Drop files anywhere on the chat.
    const zone = form.closest('.view') || form;
    zone.ondragover = (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); zone.classList.add('dropping'); } };
    zone.ondragleave = (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('dropping'); };
    zone.ondrop = (e) => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); zone.classList.remove('dropping'); add([...e.dataTransfer.files]); };
    return {
      busy: () => held.some((f) => f.status === 'uploading'),
      count: () => ready().length,
      waiting: () => held.some((f) => f.waits),
      // The files the AI notice held back, uploaded now (which shows it again until it is accepted): whether all of them went.
      again: async () => {
        const list = held.filter((f) => f.waits);
        const going = list.map((f) => { const file = f.waits; delete f.waits; f.status = 'uploading'; return upload(f, file); });
        draw();
        await Promise.all(going);
        return list.every((f) => f.status === 'ready');
      },
      all: () => held,
      ready, // what take() is about to send
      // Files back in the list, in front of any attached since: for a send that failed.
      put: (files) => { held = [...files, ...held]; draw(); },
      clear: () => { held = []; draw(); },
      // A file whose upload failed stays in the box after Send (#1074): the message never drops it unseen.
      take: () => { const sent = ready().map(({ name, file, size, readable }) => ({ name, file, size, readable })); held = held.filter((f) => f.status !== 'ready'); draw(); return sent; },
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

  // The box empties at once on Send, so the next message can be typed, and gets the text, the files and the quotes back
  // when the send failed. The message keeps its key (messageKey) until it went or is changed: sent again as it is, botdot
  // takes it once.
  function wire(form, chat, send) {
    const ta = form.text;
    const btn = form.querySelector('.send-btn');
    const files = uploadsOf(chat) ? wireAttachments(form, uploadsOf(chat)) : null;
    if (!files) $('.attach-btn', form)?.remove();
    // The chip of what the message invokes (markOf) is drawn behind its text, in a copy of the box's first characters.
    const under = $('.ta-mark', form);
    const paint = () => {
      // A file mention (#604) and "@all" (#2027) are tinted behind their text the same way.
      const marks = boxMarks(ta.value, mentionsOf(chat));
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
    const mentions = wireMentions(form, mentionsOf(chat), grow);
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
    const quote = (source, selection) => {
      const ref = Quote.passage(source, selection);
      if (!ref) return;
      refs.push(ref);
      drawRefs();
      if (list) list.parentElement.scrollTop = list.parentElement.scrollHeight;
      ta.oninput();
    };
    const giveBack = ({ text, held, err, sent }) => {
      const prior = Quote.split(text);
      refs = prior.refs.concat(refs);
      drawRefs();
      ta.value = withFailed(prior.text, ta.value);
      grow();
      files?.put(held);
      showSendNote(form, err);
      failed = sent || null;
    };
    // The chat the box stands in: the Chief's box names each of its chats, 'chief:' a new one with no id yet.
    let key = chat === 'chief' ? 'chief:' : chat;
    // Keep the actual file objects: an upload can finish while its chat is away.
    const draft = () => ({ text: ta.value, refs: refs.slice(), files: files?.all() || [], failed, note: form.querySelector('.send-note')?.textContent });
    const setAside = () => {
      const d = draft();
      if (d.text.trim() || d.refs.length || d.files.length || d.note) drafts.set(key, d);
    };
    // What waited for the chat the box shows now, into the empty box: its draft, then a message given back in front of it.
    const bringBack = () => {
      const d = taken(drafts, key);
      if (d) {
        refs = d.refs;
        drawRefs();
        ta.value = d.text;
        files?.put(d.files);
        failed = d.failed;
        showBoxNote(form, d.note);
        grow();
      }
      if (!givenBack.has(key)) return;
      const back = taken(givenBack, key);
      giveBack(back);
      if (!back.err && d?.note) showBoxNote(form, d.note); // a message taken back has no line: the draft's still holds
    };
    // Keep an unfinished first answer across a reload of this tab. The question's own random
    // answer key binds it to the message, even if another account opens in this tab.
    let firstAnswer = null;
    const slot = 'botdot.firstAnswer';
    if (chat === 'chief') globalThis.addEventListener?.('pagehide', () => {
      if (!firstAnswer) return;
      try {
        sessionStorage.removeItem(slot);
        if (state.questionChat?.id !== firstAnswer.id) return;
        const d = key === firstAnswer.key ? draft() : drafts.get(firstAnswer.key);
        const ready = d?.files.filter((f) => f.status === 'ready') || [];
        if (d?.text || d?.refs.length || ready.length) sessionStorage.setItem(slot, JSON.stringify({ answer: firstAnswer.answer, text: d.text, refs: d.refs, files: ready }));
      } catch { /* storage unavailable */ }
    });
    const openChat = (id, answer) => {
      const next = `chief:${id || ''}`;
      if (answer && !firstAnswer) {
        firstAnswer = { id, key: next, answer };
        try {
          const saved = JSON.parse(sessionStorage.getItem(slot));
          sessionStorage.removeItem(slot);
          if (saved?.answer === answer && typeof saved.text === 'string') drafts.set(next, { text: saved.text, refs: Array.isArray(saved.refs) ? saved.refs.map((q) => Quote.passage(q?.source, q?.text)).filter(Boolean) : [], files: readyFiles(saved.files), failed: null });
        } catch { /* storage unavailable */ }
      }
      if (key === next) return;
      setAside();
      key = next;
      refs = [];
      drawRefs();
      mentions.close();
      ta.value = '';
      files.clear();
      failed = null;
      showSendNote(form, null);
      grow();
      bringBack();
    };
    boxes.set(form, { quote, giveBack, setAside, openChat, chatMade: (id) => { key = `chief:${id}`; } });
    bringBack();
    // The chip of a tile of the board the owner pointed at (board-edit.js) stands in the box of the project's chat only.
    Promise.resolve().then(() => globalThis.BoardEdit?.sync());
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => globalThis.BoardEdit?.sync());
    ta.onkeydown = (e) => {
      if (mentions.key(e)) return;
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); form.requestSubmit(); }
    };
    const outgoing = () => refs.length ? Quote.message(ta.value.trim(), refs) : ta.value.trim();
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (form.inert || btn.classList.contains('stop') || sendingIn.has(form)) return; // one message at a time: a second Send waits for the first
      if (files?.waiting()) { // the message never goes without a file the AI notice held back
        const here = key;
        if (!(await files.again()) || here !== key || form.isConnected === false) return;
      }
      const text = outgoing();
      if (files?.busy()) return toast(tr('Wait a moment: the files are still uploading.'));
      if (!ta.value.trim() && !files?.count()) return;
      const destination = key;
      if (looksLikeSecret(text) && !(await askFirst(tr('This looks like it contains a password.\n\nMessages are sent to the AI and saved on disk. Let the bot ask for it instead: it opens a secure box that goes straight into your Passwords.\n\nSend anyway?'), tr('Send')))) return;
      if (destination !== key || text !== outgoing()) return;
      const held = files ? files.ready() : [];
      const card = cardOf(chat) || null;
      const context = JSON.stringify([card?.project, card?.card, card?.label, form.dataset?.reply]);
      const sent = failed && failed.text === text && same(failed.files, held) && failed.context === context ? failed : { text, files: held, context, key: messageKey() };
      failed = null;
      refs = [];
      drawRefs();
      ta.value = '';
      grow();
      mentions.close();
      showSendNote(form, null);
      sendingIn.add(form);
      btn.disabled = true;
      try {
        await send({ text, files: files ? files.take() : [], key: sent.key, card });
      } catch (err) {
        const origin = err?.chatKey || destination;
        if (form.isConnected === false || origin !== key) {
          // This box is gone: the owner opened another bot meanwhile. Said now, and back in the box with that chat.
          keep(origin, { text, held, err, sent });
          toast(sendNoteText(err), true);
        } else giveBack({ text, held, err, sent });
      } finally {
        sendingIn.delete(form);
        btn.disabled = false;
      }
    };
  }

  // A send from outside the message box (a quick answer, a question card, a starter): whether it went. When
  // it did not, the line above the box of that chat says why, and what was tapped stays.
  async function sendFrom(form, send) {
    if (sendingIn.has(form)) return false;
    sendingIn.add(form);
    showSendNote(form, null);
    try { await send(); return true; } catch (e) { showSendNote(form, e); return false; } finally { sendingIn.delete(form); }
  }

  // A waiting message back: its text in front of what was typed since, its files ready to send. It is a new message: it
  // has no key yet.
  function takeBack(form, chat, back) {
    const message = { text: typeof back?.text === 'string' ? back.text : '', held: readyFiles(back?.attachments), err: null, sent: null };
    const box = boxes.get(form);
    if (box) box.giveBack(message); else keep(chat, message);
  }

  return {
    wire, sendFrom, takeBack,
    leave: (form) => boxes.get(form)?.setAside(),
    openChat: (form, id, answer) => boxes.get(form)?.openChat(id, answer),
    chatMade: (form, id) => boxes.get(form)?.chatMade(id),
    quote: (form, source, text) => boxes.get(form)?.quote(source, text),
    sending: (form) => sendingIn.has(form),
  };
})();
