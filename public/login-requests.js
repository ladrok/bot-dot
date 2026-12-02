// ---------- login requests (in the asking bot's chat, a dialog only where no chat shows them) ----------

const loginReq = { pending: [], shown: null, snoozed: new Set(), saving: new Set() };

async function pollLoginRequests() {
  loginReq.polledAt = Date.now();
  let list;
  try { list = await api('/vault/requests'); } catch { return; }
  loginReq.read = true; // the requests have been read: a project update's row can tell a request that is gone from one not yet read
  // Ones being saved in the background are as good as answered.
  loginReq.pending = list.filter((r) => !loginReq.saving.has(r.id));
  showNeeds();
  // It opens by itself in its card at the end of the chat that is on screen, never as a dialog over the page: a
  // request elsewhere waits in Needs you, the banner and its notification, unless the owner put it aside.
  const next = loginReq.pending.find((r) => !loginReq.snoozed.has(r.id) && shownCardOf(r));
  if (next && !loginReq.shown && !$('#modal').open) openLoginRequest(next, shownCardOf(next));
  const gone = loginReq.shown && !list.some((r) => r.id === loginReq.shown);
  if (gone && $('#modal').open && $('#modal').dataset.request === loginReq.shown) $('#modal').close(); // answered elsewhere (e.g. on the phone) or expired
  if (gone) $$(`.need-inline[data-request="${CSS.escape(loginReq.shown)}"]`).forEach((p) => p.close());
}

// The card of a login or payment request in the chat that is on screen, where its form opens in place of a dialog.
const shownCardOf = (r) => $$(`.chat-needs .need-card[data-need="${CSS.escape(`req:${r.id}`)}"]`).find((el) => el.offsetParent) || null;

// A list of other logins longer than this gets a search field and scrolls inside the dialog.
const LOGIN_SEARCH_ABOVE = 6;

// Whether a login of another website stays in the list for what was typed: every typed word is in its name,
// username or website, whatever the case. Nothing typed keeps every login.
function loginRequestMatches(e, q) {
  const hay = [e.name, e.username, e.site].map((v) => String(v ?? '').toLowerCase());
  return String(q ?? '').toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.some((h) => h.includes(w)));
}

// "Use another saved login": the line that opens the saved logins of other websites (r.others, docs/api.md),
// and their list, with a search field when it is long. Nothing when there are none, so the dialog is as it was.
function loginRequestOthers(r) {
  const others = r.others || [];
  if (!others.length) return '';
  const long = others.length > LOGIN_SEARCH_ABOVE;
  return `<div class="req-others">
          <button type="button" class="link-btn" id="req-others-open" aria-expanded="false" aria-controls="req-others-list">${tr('Use another saved login')}</button>
          <fieldset id="req-others-list" hidden><legend>${tr('Saved for another website')}</legend>
            ${long ? `<input type="search" id="req-others-search" placeholder="${tr('Search')}" aria-label="${tr('Search the saved logins')}" autocomplete="off" autocapitalize="off" spellcheck="false">` : ''}
            <div class="req-others-rows${long ? ' long' : ''}">
            ${others.map((e) => `<div class="req-existing"><span>🔑 <b>${esc(e.name)}</b>${e.username ? ` · ${esc(e.username)}` : ''}<span class="req-other-site">${esc(e.site)}</span></span><button type="button" class="btn sm" data-other="${esc(e.id)}">${tr('Use it')}</button></div>`).join('')}
            </div>
            ${long ? `<div class="req-others-none faint" hidden>${tr('No saved login matches.')}</div>` : ''}
          </fieldset>
        </div>`;
}

// The second question, before a login saved for another website is used on the requested one: it names the
// login, its website and the requested host. Only its button sends the answer.
function loginRequestConfirm(r, e) {
  return `<div class="req-confirm" id="req-confirm">
          <div class="req-site">
            <div class="muted" style="font-size:12.5px">${tr('Use the login')}</div>
            <div class="site">${esc(e.name)}</div>
            <div class="muted" style="font-size:12.5px">${e.site ? tr('saved for <b>{site}</b>', { site: esc(e.site) }) : tr('saved without a website')}</div>
            <div class="muted" style="font-size:12.5px;margin-top:8px">${tr('on')}</div>
            <div class="site">${esc(r.site)}</div>
          </div>
          <div class="req-note req-warn">⚠️ ${tr('Its password will also be used on <b>{site}</b>, by {bot}. Only continue if {site} really takes this login: web pages can try to trick bots into asking.', { site: esc(r.site), bot: esc(r.bot.name) })}</div>
          <div class="req-error" role="alert" hidden></div>
          <div class="req-confirm-actions">
            <button type="button" class="btn" data-back>${tr('Back')}</button>
            <button type="button" class="btn primary" id="req-confirm-yes">${tr('Use it on {site}', { site: esc(r.site) })}</button>
          </div>
        </div>`;
}

// What a save of the request puts in the fields (#1818): when it replaces a login already shared with the bot
// (`replaces`, docs/api.md), that login's name, username and type, so the save, which sends its id, updates it in
// place and keeps its id and its bots. Otherwise what the request says, and so after a failed save, which opens it
// again (`typed`) with the type and username the owner chose.
function loginRequestAsking(r) {
  const e = r.typed ? null : r.replaces;
  return e ? { ...r, name: e.name, username: e.username || '', type: e.type || r.type } : r;
}

// Whether the save, as it will be sent (`body`: vaultTypeBody(form)), is of the login the request replaces: the
// username, without regard to case, and the type are the entry's own (a type with no username field sends none, which
// is an entry with none). Then the save names the entry by its id (`replaces`) and the server updates that one; the
// line says so only then, and with another username or type the save is an ordinary one, which the server matches on
// site and username as it always did.
function loginRequestLands(r, body) {
  const e = r.replaces;
  if (!e) return false;
  return String(body.username ?? '').toLowerCase() === String(e.username || '').toLowerCase()
    && (body.type === undefined || body.type === (e.type || 'login'));
}

// The name a save sends. "Save as" starts from the replaced login's name, which the save keeps by sending it. A save
// that is not of that login (loginRequestLands) with that name left as it was is a new item, named as the request says
// (`askedName` after a failed save, which opens it again with what was sent), not a second item of the replaced one's
// name that api_request and the Chief could not tell apart. A name the owner typed is sent as typed.
function loginRequestNameSent(r, typedName, lands) {
  const e = r.replaces;
  if (!e || lands || typedName !== e.name) return typedName;
  return r.askedName ?? r.name;
}

// The line that says which login a save replaces; nothing when it replaces none.
function loginRequestReplaces(r) {
  const e = r.replaces;
  if (!e) return '';
  return `<div class="req-note req-replaces">🔁 ${tr('Saving replaces the secret of {name}, which {bot} already uses. Its bots and its name stay.', { name: `<b>${esc(e.name)}</b>`, bot: esc(r.bot.name) })}</div>`;
}

// host: the request's card, where the form opens in place of a dialog (openInline).
function openLoginRequest(r, host = null) {
  if (r.kind === 'card') return openCardApproval(r, host);
  loginReq.shown = r.id;
  const reusable = r.existing.filter((e) => !e.allowed);
  const ask = loginRequestAsking(r);
  const m = (host ? (html) => openInline(host, html) : openModal)(`
    <form id="login-request" autocomplete="off">
      <div class="modal-head"><h2>🔐 ${tr('{bot} needs a login', { bot: botLabel(r.bot) })}</h2><button type="button" class="btn ghost" data-dismiss>✕</button></div>
      <div class="modal-body">
        <div class="req-site">
          <div class="muted" style="font-size:12.5px">${tr('Website')}</div>
          <div class="site">${esc(r.site)}</div>
          <div class="muted" style="font-size:12.5px">${tr('It will only ever be used with this address, and only by {bot}.', { bot: esc(r.bot.name) })}</div>
        </div>
        ${r.reason ? `<div class="req-reason"><span class="muted">${r.from === 'chief' ? tr('The Chief says:') : tr('The bot says:')}</span> “${esc(r.reason)}”</div>` : ''}
        ${reusable.length ? `
          <fieldset><legend>${tr('Already in your Passwords')}</legend>
            ${reusable.map((e) => `<div class="req-existing"><span>🔑 <b>${esc(e.name)}</b> ${e.username ? `· ${esc(e.username)}` : ''}</span><button type="button" class="btn sm" data-allow="${esc(e.id)}">${tr('Let {bot} use it', { bot: esc(r.bot.name) })}</button></div>`).join('')}
          </fieldset>` : ''}
        ${loginRequestReplaces(r)}
        ${loginRequestOthers(r)}
        ${reusable.length || (r.others || []).length ? `<div class="faint" style="font-size:12px;text-align:center">${tr('or save a new one:')}</div>` : ''}
        ${state.bw?.configured && state.bw.unlocked ? `<div class="req-note bw-hint">${tr('Already in your Bitwarden? Move it into the <b>bot-dot</b> folder there (edit the item → Folder), then {check}.', { check: `<button type="button" class="link-btn" id="req-recheck">${tr('check Bitwarden again')}</button>` })}</div>` : ''}
        ${vaultTypeControl(ask.type)}
        ${vaultTypeFields(ask.type, { username: ask.username })}
        <label class="field">${tr('Save as')}<input type="text" name="name" value="${esc(ask.name)}"></label>
        ${state.bw?.configured && !state.bw.unlocked ? `<label class="field">${tr('Bitwarden master password')} <span class="hint">${tr('Bitwarden is locked; this unlocks it so the login is saved there')}</span><input type="password" name="unlockPassword" autocomplete="current-password" required></label>` : ''}
        <div class="req-note">🛡 ${state.bw?.configured ? tr("Goes straight into your Bitwarden (bot-dot folder). The AI never sees it, and it isn't written to the chat or logs.") : tr("Goes straight into your encrypted Passwords. The AI never sees it, and it isn't written to the chat or logs.")}
          ${tr('Only continue if you expected this request: web pages can try to trick bots into asking.')}</div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn danger left" id="req-decline">${tr('Decline')}</button>
        <button type="button" class="btn" id="req-later">${tr('Later')}</button>
        <button class="btn primary" type="submit">${tr('Save and continue')}</button>
      </div>
    </form>`);
  m.dataset.request = r.id;
  const form = $('#login-request', m);
  wireVaultType(form, { username: ask.username });
  // The line says the save replaces a login only while the save, as it will be sent, lands on it.
  const replacesNote = $('.req-replaces', m);
  if (replacesNote) {
    const sync = () => { replacesNote.hidden = !loginRequestLands(r, vaultTypeBody(form)); };
    form.addEventListener('input', sync);
    form.addEventListener('change', sync);
    sync(); // once now: a request opened again after a failed save has the username the owner sent, which may not be the entry's
  }
  setTimeout(() => (ask.username || !form.username ? form.password : form.username).focus(), 50);
  const answer = async (body, msg) => {
    try {
      await api(`/vault/requests/${r.id}`, { method: 'POST', body });
      form.password.value = '';
      m.close();
      toast(msg);
      pollLoginRequests();
    } catch (e) { toast(e.message, true); }
  };
  $$('[data-allow]', m).forEach((b) => (b.onclick = () => whileBusy(b, tr('Allowing…'), () => answer({ action: 'allow', loginId: b.dataset.allow }, tr('{bot} can now use it and will continue', { bot: r.bot.name })))));
  // A login of another website: its list opens from one line, and a pick is asked a second time in the dialog.
  const othersOpen = $('#req-others-open', m);
  if (othersOpen) othersOpen.onclick = () => {
    const list = $('#req-others-list', m);
    list.hidden = !list.hidden;
    othersOpen.setAttribute('aria-expanded', String(!list.hidden));
    if (!list.hidden) $('#req-others-search', m)?.focus();
  };
  // The search of a long list: the page filters the rows itself, each found by the login its button names.
  const othersSearch = $('#req-others-search', m);
  if (othersSearch) {
    othersSearch.oninput = () => {
      let left = 0;
      $$('#req-others-list .req-existing', m).forEach((row) => {
        const e = r.others.find((x) => x.id === $('[data-other]', row).dataset.other);
        row.hidden = !e || !loginRequestMatches(e, othersSearch.value);
        if (!row.hidden) left++;
      });
      $('.req-others-none', m).hidden = left > 0;
    };
    // Enter here searches; it must not save a new login.
    othersSearch.onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); };
  }
  $$('[data-other]', m).forEach((b) => (b.onclick = () => {
    const e = r.others.find((x) => x.id === b.dataset.other);
    if (!e) return;
    $('.modal-body', m).insertAdjacentHTML('beforeend', loginRequestConfirm(r, e));
    form.classList.add('confirming');
    const c = $('#req-confirm', m);
    const yes = $('#req-confirm-yes', c);
    $('[data-back]', c).onclick = () => { c.remove(); form.classList.remove('confirming'); };
    $('[data-back]', c).focus();
    yes.onclick = () => whileBusy(yes, tr('Allowing…'), async () => {
      try {
        await api(`/vault/requests/${r.id}`, { method: 'POST', body: { action: 'allow', loginId: e.id } });
        m.close();
        toast(tr('{bot} can now use it on {site} and will continue', { bot: r.bot.name, site: r.site }));
        pollLoginRequests();
      } catch (err) {
        // The server's sentence (the login has 20 additional hosts already, say); the request stays open.
        const box = $('.req-error', c);
        box.textContent = err.message;
        box.hidden = false;
      }
    });
  }));
  $('#req-decline', m).onclick = () => whileBusy($('#req-decline', m), tr('Declining…'), () => answer({ action: 'decline' }, tr('Declined')));
  const recheck = $('#req-recheck', m);
  if (recheck) recheck.onclick = async () => {
    recheck.disabled = true; recheck.textContent = tr('checking…');
    try {
      await api('/vault/bitwarden/sync', { method: 'POST' });
      const fresh = (await api('/vault/requests')).find((x) => x.id === r.id);
      const found = fresh ? fresh.existing.filter((e) => !e.allowed).length : 0;
      m.close(); // the regular check reopens it with what's in Bitwarden now
      if (fresh) toast(found ? tr('Found it. Choose it to let the bot use it.') : tr("Nothing for {site} in the bot-dot folder yet. Check the item's website address in Bitwarden too.", { site: fresh.site }), !found);
    } catch (e) { toast(e.message, true); recheck.disabled = false; recheck.textContent = tr('check Bitwarden again'); }
  };
  $('#req-later', m).onclick = () => { loginReq.snoozed.add(r.id); m.close(); };
  $('[data-dismiss]', m).onclick = () => { loginReq.snoozed.add(r.id); m.close(); };
  form.onsubmit = (e) => {
    e.preventDefault();
    const typed = vaultTypeBody(form);
    const lands = loginRequestLands(r, typed);
    // The entry's id when the save is of the login the line named: the server updates that item, not whichever matches.
    const body = { action: 'save', name: loginRequestNameSent(r, form.name.value.trim(), lands), ...typed, password: form.password.value, ...(lands ? { replaces: r.replaces.id } : {}) };
    if (form.unlockPassword) { body.unlockPassword = form.unlockPassword.value; form.unlockPassword.value = ''; }
    loginReq.saving.add(r.id);
    m.close();
    saveLoginInBackground(r, body);
  };
  m.addEventListener('close', () => { loginReq.shown = null; delete m.dataset.request; form.password.value = ''; pollLoginRequests(); }, { once: true });
}

// Saving to Bitwarden (and unlocking it first, if it's locked) takes a few seconds: like unlocking,
// it runs in the background with the pill in the corner, and the bot continues once it's saved.
async function saveLoginInBackground(r, body) {
  unlockPill('busy', tr('Saving login…'));
  try {
    await api(`/vault/requests/${r.id}`, { method: 'POST', body });
    unlockPill('ok', tr('Saved. {bot} will continue.', { bot: r.bot.name }));
    if (body.unlockPassword) pollBitwarden();
  } catch (err) {
    // Opened again with the type the owner chose and the username and name they typed, so the next try saves what they meant.
    const again = () => { const x = loginReq.pending.find((y) => y.id === r.id); if (x && !$('#modal').open) openLoginRequest({ ...x, type: body.type, username: body.username ?? x.username, name: body.name ?? x.name, askedName: x.name, typed: true }, shownCardOf(x)); };
    unlockPill('err', /not right/i.test(err.message) ? tr('Wrong master password, login not saved') : tr('Login not saved: {error}', { error: err.message }), again);
    loginReq.snoozed.add(r.id); // reopened from the pill, not popped up again by itself
  } finally {
    body.password = body.unlockPassword = null;
    loginReq.saving.delete(r.id);
    pollLoginRequests();
  }
}
