// The Company's Team and Start steps (#671; docs/api.md, "The Company"): the Chief's proposed bots as cards the
// owner edits (rename, remove, Routines, Asks first, Connect), "Add a bot" (one of the account's bots as it is, ADR 244,
// or a new one through the Chief), "Add existing bot" (Duplicate), "Change the team…" with
// Undo, the starter board's objectives and cards to untick (#810), and "Create N bots"; then the Start step while the bots are made. Drawn into Company.steps.team and .start.
(() => {
  const I = {
    pen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z M14 6l4 4"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14 M10 7V4h4v3 M7 7l1 13h8l1-13"/></svg>',
    lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 11h12v9H6z M9 11V8a3 3 0 0 1 6 0v3"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
    screen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H4z M9 20h6 M12 16v4"/></svg>',
    goal: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg>',
    tile: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4z M8 15v-3 M12 15V9 M16 15v-5"/></svg>',
    key: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 10a4 4 0 1 0-3.5 4H12v2h2v2h3v-3l-3.2-3.2A4 4 0 0 0 14 10z"/></svg>',
  };
  const ASKS = [['rules', () => tr('Project rules')], ['every', () => tr('Every action')], ['never', () => tr('Never')]];
  const APP_NAMES = { gmail: 'Gmail', googlecalendar: 'Google Calendar', github: 'GitHub', slack: 'Slack', notion: 'Notion', googledocs: 'Google Docs', googlesheets: 'Google Sheets', linkedin: 'LinkedIn', hubspot: 'HubSpot', stripe: 'Stripe' };
  const appName = (slug) => APP_NAMES[slug] || slug.charAt(0).toUpperCase() + slug.slice(1);
  // What this page holds beside the company: the Chief at work, the open parts and a half-typed line.
  // reach: the gap whose menu is open ("key|kind|need"); vault: the Vault's entries for it, read when it opens.
  // askedAt: when the proposal was asked for, so a long wait can say so.
  const ui = { asking: false, askedAt: 0, failed: '', sending: false, adding: false, renaming: null, draft: '', creating: false, apps: null, reach: null, vault: null };

  async function loadApps() {
    if (ui.apps) return;
    ui.apps = new Set();
    try { for (const c of (await api('/connectors')).connections || []) if (c.status === 'ACTIVE') ui.apps.add(c.toolkit); } catch { /* none connected */ }
    Company.redraw();
  }
  const took = (c) => { Company.put(c); Company.redraw(); };
  // An edit of the setup, sent in its turn (Company.save); the first step can't be approved until it is saved.
  const send = (edit, how) => { if (state.company?.conversation) $('[data-create]')?.setAttribute('disabled', ''); return Company.save(edit, how); };
  // One call that changes the proposal, in its turn after the edits before it.
  const call = (path, body) => { const url = Company.at(path); return send(() => ({}), () => api(url, { method: 'POST', ...(body ? { body } : {}) })); };
  // The Chief proposes the team: one call of up to two minutes (lib/company-team.js), so the page shows it at work.
  // A 409 "busy" is the same proposal asked before (the page was reloaded meanwhile): it waits and reads the project
  // again until the proposal is there.
  const LONG = 30_000;
  async function propose() {
    ui.asking = true; ui.failed = '';
    if (!ui.askedAt) ui.askedAt = Date.now();
    const id = state.company?.id;
    const long = setTimeout(() => { if (ui.asking && state.company?.id === id) Company.redraw(); }, LONG);
    const url = Company.at('/company/proposal');
    await Company.settled(); // the team is proposed from the answers, the last one too
    try { took(await api(url, { method: 'POST' })); ui.askedAt = 0; } catch (e) {
      if (e.state === 'busy') { await new Promise((r) => setTimeout(r, 4000)); await Company.load(); } else { ui.failed = e.message; ui.askedAt = 0; }
    } finally { clearTimeout(long); }
    ui.asking = false;
    Company.redraw();
  }
  // `change` is (proposed bots) => as they are now; `edit` changes one bot's card.
  const save = (change) => send(({ proposal }) => ({ proposal: change(proposal || []) }));
  const edit = (key, change) => save((list) => list.map((p) => (p.key === key ? { ...p, ...(typeof change === 'function' ? change(p) : change) } : p)));

  const named = (name) => `<b>${esc(name)}</b><button type="button" class="icon-btn sm" data-rename aria-label="${tr('Rename')}">${I.pen}</button>`;

  // ---------- Team ----------
  function team(root, c) {
    if (!c.proposal) {
      if (!ui.asking && !ui.failed) propose();
      const long = ui.askedAt && Date.now() - ui.askedAt >= LONG;
      // data-state: what the step is doing, for a test or an agent reading the page.
      root.innerHTML = ui.failed
        ? `<div class="co-start co-wait" data-state="failed" role="alert">${botFigure(CHIEF_COLOR, 'idle', 'lg', Figure.CHIEF)}<p class="co-wait-line">${esc(ui.failed)}</p><button type="button" class="co-go" data-again>${tr('Try again')}</button></div>`
        : `<div class="co-start co-wait" data-state="proposing" aria-busy="true" role="status">${botFigure(CHIEF_COLOR, 'working', 'lg', Figure.CHIEF)}<p class="co-wait-line">${long ? tr('Almost there…') : tr('Putting your team together…')}</p><div class="co-reading" aria-hidden="true"><span></span><span></span><span></span></div></div>`;
      const again = $('[data-again]', root);
      if (again) again.onclick = () => { ui.failed = ''; propose(); };
      return;
    }
    loadApps();
    const n = c.proposal.length;
    root.innerHTML = `<div class="co-team">
      <div class="co-cards">${c.conversation ? `<section class="co-panel"><h2>${tr('First step')}</h2><p>${esc(c.firstStep)}</p></section>` : ''}${c.proposal.map((p) => (p.existing ? joined(p) : card(c, p))).join('')}
        <button type="button" class="btn co-addbot" data-add-bot>${Company.ICON.plus}${tr('Add a bot')}</button>
      </div>
      <aside class="co-aside">
        <section class="co-panel">
          ${c.conversation ? '' : `<button type="button" class="btn co-existing" data-existing aria-expanded="${ui.adding}">${Company.ICON.plus}${tr('Add existing bot')}</button>`}
          ${ui.adding ? existing(c) : ''}
          ${c.teamChat?.length ? `<div class="co-chat">${c.teamChat.map((m) => (m.who === 'you' ? `<div class="co-said">${esc(m.text)}</div>` : `<div class="co-reply">${chiefFigure('sm')}<span>${esc(m.text)}</span>${m.undo && c.canUndo ? `<button type="button" class="co-undo" data-undo>${tr('Undo')}</button>` : ''}</div>`)).join('')}</div>` : ''}
          <form class="co-ask small" id="co-change"><input name="text" autocomplete="off" maxlength="300" placeholder="${tr('Change the team…')}" aria-label="${tr('Change the team…')}" ${ui.sending ? 'disabled' : ''} /><button type="submit" class="co-go${ui.sending ? ' spin' : ''}" aria-label="${tr('Send')}" ${ui.sending ? 'disabled' : ''}>${Company.ICON.go}</button></form>
        </section>
        ${starterHTML(c)}
        ${c.never.length ? `<section class="co-panel"><h2>${tr('Never without asking')}</h2><ul class="co-never">${c.never.map((t, i) => `<li>${I.lock}<span>${esc(t)}</span><button type="button" class="icon-btn sm" data-unnever="${i}" aria-label="${tr('Remove')}">${Company.ICON.x}</button></li>`).join('')}</ul></section>` : ''}
        <section class="co-panel"><h2>${tr('Project memory')}</h2><div class="co-facts">${I.check}${trn(c.facts || 0, '{n} fact', '{n} facts')}</div></section>
      </aside>
    </div>
    <div class="co-foot"><button type="button" class="btn ghost" data-back>${I.back}${tr('Back')}</button><button type="button" class="co-go" data-create ${n && (!c.conversation || (!Company.saving() && !ui.sending)) ? '' : 'disabled'}>${c.conversation ? tr('Approve first step') : trn(n, 'Create {n} bot', 'Create {n} bots')}</button></div>`;
    wire(root, c);
  }

  // The starter board (#810): the objectives and cards Create puts on the board, each ticked until the owner unticks it.
  function starterHTML(c) {
    const s = c.starter;
    if (!s || !(state.features || []).includes('project-starter')) return '';
    const row = (kind, x, icon, text) => `<li>${icon}<span>${esc(text)}</span><span class="switch"><input type="checkbox" data-starter="${kind}" data-starter-key="${esc(x.key)}" ${x.on ? 'checked' : ''} aria-label="${esc(text)}"><span></span></span></li>`;
    return `<section class="co-panel"><h2>${tr('Board')}</h2><ul class="co-starter">${[
      ...s.goals.map((g) => row('goals', g, I.goal, g.target > 0 ? `${g.name} · ${g.target}` : g.name)),
      ...s.cards.map((x) => row('cards', x, I.tile, x.ask)),
    ].join('')}</ul></section>`;
  }

  // What it must reach (#808): the account's computer, and each Vault login and SSH key; one with no entry is a gap.
  const KINDS = { logins: { icon: () => I.key, fix: (need) => tr('Login for {need}', { need }), add: () => tr('New login…'), is: (e) => (e.kind || 'login') === 'login' },
    ssh: { icon: () => I.key, fix: (need) => tr('SSH key for {need}', { need }), add: () => tr('New SSH key…'), is: (e) => e.kind === 'ssh-key' } };
  const gaps = (p) => Object.keys(KINDS).flatMap((kind) => (p[kind] || []).filter((n) => !n.id).map((n) => ({ kind, need: n.need })));
  function reachHTML(p) {
    if (!(state.features || []).includes('team-reaches')) return '';
    const chips = [
      ...(p.computer ? [`<span class="co-tag-chip">${I.screen}${tr('Computer')}</span>`] : []),
      ...Object.keys(KINDS).flatMap((kind) => (p[kind] || []).map((n) => `<span class="co-tag-chip${n.id ? '' : ' off'}" title="${esc(n.need)}">${KINDS[kind].icon()}${esc(n.name || n.need)}</span>`)),
    ];
    return chips.length ? `<span class="co-k">${tr('Access')}</span><div class="co-v">${chips.join('')}</div>` : '';
  }
  function gapHTML(p) {
    if (!(state.features || []).includes('team-reaches')) return '';
    return gaps(p).map(({ kind, need }) => {
      const at = `${p.key}|${kind}|${need}`;
      const open = ui.reach === at;
      const menu = open ? `<div class="pc-menu ps-login-menu" role="menu">${(ui.vault || []).filter(KINDS[kind].is).map((e) => `<button type="button" role="menuitem" data-reach-pick="${esc(e.id)}">${esc(e.name)}</button>`).join('')}<button type="button" role="menuitem" class="ps-login-new" data-reach-new>${KINDS[kind].add()}</button></div>` : '';
      return `<div class="ps-login-add"><button type="button" class="btn sm" data-reach="${esc(kind)}" data-need="${esc(need)}" aria-expanded="${open}">${KINDS[kind].fix(esc(need))}</button>${menu}</div>`;
    }).join('');
  }

  function card(c, p) {
    const missing = p.connects.filter((a) => ui.apps && !ui.apps.has(a));
    const fix = gapHTML(p);
    const chips = (list, icon) => (list.length ? list.map((x) => `<span class="co-tag-chip">${icon}${esc(x)}</span>`).join('') : `<span class="co-none">${tr('None')}</span>`);
    const name = ui.renaming === p.key
      ? `<form class="co-rename" data-rename-form><input name="name" value="${esc(p.name)}" maxlength="60" aria-label="${tr('Name')}" /></form>`
      : named(p.name);
    return `<article class="co-card" data-key="${esc(p.key)}">
      <div class="co-card-head">${botFigure(p.color, 'idle')}<div class="co-card-title"><div class="co-card-name">${name}</div>${p.description ? `<div class="co-card-job">${esc(p.description)}</div>` : ''}</div><button type="button" class="icon-btn" data-remove aria-label="${tr('Remove')}">${I.trash}</button></div>
      <div class="co-rows">
        ${c.conversation ? `<span class="co-k">${tr('Main assignment')}</span><div class="co-v">${esc(p.prompt || p.description)}</div><span class="co-k">${tr('Allowed tools')}</span><div class="co-v">${chips(p.tools || [], '')}</div>${p.cron ? `<span class="co-k">${tr('Schedule')}</span><div class="co-v">${esc(p.schedule || tr('Custom schedule'))} · ${esc(c.creationZone || '')}</div>` : ''}` : ''}
        <span class="co-k">${tr('Owns')}</span><div class="co-v">${chips(p.owns, Company.ICON.file)}</div>
        <span class="co-k">${tr('Connects')}</span><div class="co-v">${p.connects.length ? p.connects.map((a) => `<span class="co-tag-chip${missing.includes(a) ? ' off' : ''}">${Company.ICON.link}${esc(appName(a))}</span>`).join('') : `<span class="co-none">${tr('None')}</span>`}</div>
        <span class="co-k">${tr('Routines')}</span><div class="co-v">${p.routines ? `<label class="co-routine"><span class="switch"><input type="checkbox" data-routine ${p.routinesOn ? 'checked' : ''} aria-label="${esc(p.routines)}"><span></span></span>${esc(p.routines)}</label>` : `<span class="co-none">${tr('None')}</span>`}</div>
        ${reachHTML(p)}
        ${p.from ? '' : `<span class="co-k">${tr('Asks first')}</span><div class="co-v"><select class="co-asks" data-asks aria-label="${tr('Asks first')}">${ASKS.map(([k, label]) => `<option value="${k}" ${p.asksFirst === k ? 'selected' : ''}>${label()}</option>`).join('')}</select></div>`}
      </div>
      ${p.preview || missing.length || fix ? `<div class="co-preview"><span class="co-when">${c.kind === 'site' ? tr('Yesterday') : tr('Week one')}</span><span class="co-preview-text">${esc(p.preview || '—')}</span>${missing.map((a) => `<button type="button" class="btn sm" data-connect-app="${esc(a)}">${tr('Connect {app}', { app: esc(appName(a)) })}</button>`).join('')}${fix}</div>` : ''}
    </article>`;
  }

  // One of the owner's bots that joins as it is (ADR 244): its own head, name and description, and Remove; nothing to set.
  function joined(p) {
    const b = (state.bots || []).find((x) => x.id === p.bot);
    return `<article class="co-card co-joined" data-key="${esc(p.key)}" data-existing-bot="${esc(p.bot)}">
      <div class="co-card-head">${botFigure(b?.color || p.color, 'idle', '', b?.outfit || null, p.bot)}<div class="co-card-title"><div class="co-card-name"><b>${esc(b?.name || p.name)}</b></div>${(b?.description ?? p.description) ? `<div class="co-card-job">${esc(b?.description ?? p.description)}</div>` : ''}</div><button type="button" class="icon-btn" data-remove aria-label="${tr('Remove')}">${I.trash}</button></div>
    </article>`;
  }

  // "Add a bot" in the conversational setup: the account's bots not in the proposal, to tick, each joining as it is;
  // "New bot" asks the Chief for one, in "Change the team…". With no bot to offer (or in the older setup, which has
  // "Add existing bot") it goes there straight away.
  function addBot(c) {
    const askChief = () => { ui.draft = tr('Add a bot that '); const input = $('#co-change input'); if (input) { input.value = ui.draft; input.focus(); } };
    const bots = c.conversation ? (state.bots || []).filter((b) => !c.proposal.some((p) => p.bot === b.id)) : [];
    if (!bots.length) return askChief();
    const team = c.proposal.find((p) => p.team)?.team || '';
    openBotPicker({
      title: tr('Add a bot'),
      bots,
      max: 10,
      action: tr('Add'),
      hint: () => '',
      more: { label: tr('New bot'), run: askChief },
      done: async (picked) => {
        if (state.company?.id !== c.id) return; // another project is shown meanwhile
        const add = picked.map((id) => state.bots.find((b) => b.id === id)).filter(Boolean)
          .map((b) => ({ existing: true, bot: b.id, name: b.name, description: b.description || '', team }));
        // Drawn once botdot answers: it gives each its key.
        const url = Company.at('/company');
        await send(() => ({}), ({ proposal: list }) => api(url, { method: 'PATCH', body: { proposal: [...list, ...add.filter((b) => !list.some((p) => p.bot === b.bot))] } }));
      },
    });
  }

  // The account's bots, each with Duplicate, or Added when its copy is in the team.
  function existing(c) {
    const list = (state.bots || []).filter((b) => !c.proposal.some((p) => p.bot === b.id));
    if (!list.length) return '';
    return `<ul class="co-existing-list">${list.map((b) => {
      const added = c.proposal.some((p) => p.from === b.id);
      return `<li>${botFigure(b.color, 'idle', 'sm', b.outfit, b.id)}<div><b>${esc(b.name)}</b>${b.description ? `<span>${esc(b.description)}</span>` : ''}</div><button type="button" class="btn sm" data-duplicate="${esc(b.id)}" ${added ? 'disabled' : ''}>${added ? tr('Added') : tr('Duplicate')}</button></li>`;
    }).join('')}</ul>`;
  }

  function wire(root, c) {
    const form = $('#co-change', root);
    form.text.value = ui.draft;
    form.text.oninput = () => { ui.draft = form.text.value; };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const text = form.text.value.trim();
      if (!text || ui.sending) return;
      ui.sending = true;
      Company.redraw();
      if (await call('/company/proposal/chat', { text })) ui.draft = '';
      ui.sending = false;
      Company.redraw();
      $('#co-change input')?.focus();
    };
    $('[data-add-bot]', root).onclick = () => addBot(c);
    $('[data-existing]', root)?.addEventListener('click', () => { ui.adding = !ui.adding; Company.redraw(); });
    $$('[data-duplicate]', root).forEach((b) => (b.onclick = () => { b.disabled = true; call('/company/proposal/duplicate', { bot: b.dataset.duplicate }); }));
    $$('[data-undo]', root).forEach((b) => (b.onclick = () => call('/company/proposal/undo')));
    $$('[data-starter]', root).forEach((b) => (b.onchange = () => {
      const { starter: kind, starterKey: key } = b.dataset;
      const on = b.checked;
      send(({ starter }) => (starter ? { starter: { ...starter, [kind]: starter[kind].map((x) => (x.key === key ? { ...x, on } : x)) } } : {}));
    }));
    $$('[data-unnever]', root).forEach((b) => (b.onclick = () => { const line = c.never[Number(b.dataset.unnever)]; send(({ never }) => ({ never: never.filter((t) => t !== line) })); Company.redraw(); }));
    $('[data-back]', root).onclick = () => Company.go(c.conversation ? 'conversation' : 'about');
    $('[data-create]', root).onclick = () => create(c.creationReview);
    $$('.co-card', root).forEach((el) => {
      const key = el.dataset.key;
      const p = c.proposal.find((x) => x.key === key);
      $('[data-remove]', el).onclick = () => { save((list) => list.filter((x) => x.key !== key)); Company.redraw(); };
      const wireRename = () => { const rename = $('[data-rename]', el); if (rename) rename.onclick = () => { ui.renaming = key; Company.redraw(); $(`.co-card[data-key="${CSS.escape(key)}"] input`)?.select(); }; };
      wireRename();
      const rf = $('[data-rename-form]', el);
      if (rf) {
        const done = (keep) => { ui.renaming = null; const v = rf.name.value.trim(); const name = keep && v ? v : p.name; if (name !== p.name) edit(key, { name }); return name; };
        rf.onsubmit = (e) => { e.preventDefault(); done(true); Company.redraw(); };
        rf.name.onkeydown = (e) => { if (e.key === 'Escape') { done(false); Company.redraw(); } };
        // Only the name is drawn: a press on a button takes the focus, and its click is lost once the button is drawn again.
        rf.name.onblur = () => { if (ui.renaming === key) { rf.outerHTML = named(done(true)); wireRename(); } };
      }
      const routine = $('[data-routine]', el);
      if (routine) routine.onchange = () => { const routinesOn = routine.checked; edit(key, { routinesOn }); };
      const asks = $('[data-asks]', el);
      if (asks) asks.onchange = () => { const asksFirst = asks.value; edit(key, { asksFirst }); };
      $$('[data-connect-app]', el).forEach((b) => (b.onclick = () => connectApp(b.dataset.connectApp, () => { ui.apps.add(b.dataset.connectApp); Company.redraw(); })));
      // A gap (#808): its menu lists the Vault's entries of its kind, and New adds one in the Vault's own editor.
      $$('[data-reach]', el).forEach((b) => (b.onclick = async (e) => {
        e.stopPropagation();
        const { reach: kind, need } = b.dataset;
        const at = `${key}|${kind}|${need}`;
        ui.reach = ui.reach === at ? null : at;
        if (ui.reach) { try { ui.vault = await api('/vault'); } catch (err) { toast(err.message, true); ui.reach = null; } }
        Company.redraw();
        if (ui.reach) document.addEventListener('click', () => { if (ui.reach) { ui.reach = null; Company.redraw(); } }, { once: true });
      }));
      // The open menu's entries: wired at every draw, since the page may be drawn again while it is open.
      const gap = $('[data-reach][aria-expanded="true"]', el);
      if (gap) {
        const { reach: kind, need } = gap.dataset;
        const pick = (id) => { ui.reach = null; if (state.company?.id === c.id) edit(key, (now) => ({ [kind]: now[kind].map((n) => (n.need === need ? { need, id } : n)) })); Company.redraw(); };
        $$('[data-reach-pick]', el).forEach((x) => (x.onclick = () => pick(x.dataset.reachPick)));
        const fresh = $('[data-reach-new]', el);
        if (fresh) fresh.onclick = () => { ui.reach = null; Company.redraw(); (kind === 'ssh' ? openSshKeyEditor : openLoginEditor)(...(kind === 'ssh' ? [{ onSaved: (k) => pick(k.id) }] : [null, { onSaved: (l) => pick(l.id) }])); };
      }
    });
  }

  // ---------- Start ----------
  async function create(shownReview) {
    if (ui.creating || (state.company?.conversation && (Company.saving() || ui.sending))) return;
    ui.creating = true;
    const review = state.company?.conversation ? shownReview : null;
    const url = Company.at('/company/start');
    const { id } = state.company;
    const refused = () => { ui.creating = false; if (state.company?.id === id) Company.go('team'); }; // another project opened meanwhile keeps its step
    Company.go('start');
    // Made as the cards show: once their edits are saved, and not when one was refused (said).
    if (!(await Company.settled())) return refused();
    try { const next = await api(url, { method: 'POST', ...(review ? { body: { review } } : {}) }); Company.put(next); if (next.conversation && next.phase === 'running') { Company.go(null); Dock.openDefault(); } } catch (e) { toast(e.message, true); return refused(); }
    ui.creating = false;
    Company.redraw();
  }
  function start(root, c) {
    const running = c.phase === 'running';
    // A made bot as the list has it, else as it was proposed (the list hears of it a moment later).
    const botOf = (id) => { const b = (state.bots || []).find((x) => x.id === id); const p = (c.proposal || []).find((x) => x.bot === id); return { name: b?.name || p?.name || '', color: b?.color || p?.color, outfit: b?.outfit || null }; };
    const rows = running
      ? c.teams.map((t) => `<li class="co-made-team"><span class="co-dot" style="background:${esc(t.color)}"></span><b>${esc(t.name)}</b></li>${t.bots.map((id) => { const b = botOf(id); return `<li>${botFigure(b.color, 'idle', 'sm', b.outfit, id)}<span>${esc(b.name)}</span>${id === t.lead && t.bots.length > 1 ? `<span class="co-lead">${tr('Lead')}</span>` : ''}${I.check}</li>`; }).join('')}`).join('')
      : (c.proposal || []).map((p) => `<li>${botFigure(p.color, 'working', 'sm')}<span>${esc(p.name)}</span></li>`).join('');
    root.innerHTML = `<div class="co-start co-made"><h1>${running ? tr('Team ready') : tr('Creating your team')}</h1><ul class="co-made-list">${rows}</ul>
      ${running && Company.steps.home ? `<div><button type="button" class="co-go" data-home>${tr('Open')} ${Company.ICON.go}</button></div>` : ''}</div>`;
    const home = $('[data-home]', root);
    if (home) home.onclick = () => Company.go(null);
  }
  Company.steps.team = team;
  Company.steps.start = start;
})();
