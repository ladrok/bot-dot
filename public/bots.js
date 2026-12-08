// ---------- bots ----------

function openModal(html) {
  const m = $('#modal');
  m.innerHTML = html;
  m.showModal();
  $$('[data-dismiss]', m).forEach((b) => (b.onclick = () => m.close()));
  return m;
}

// The same form inside a card that stands in a chat (or on the Needs you page) in place of a dialog: what a dialog
// is asked for (close, open, dataset, its "close" event) the panel answers too, so a form is written once for both.
// One panel per card; it goes when it closes, and the card shows its own buttons again.
function openInline(host, html) {
  $('.need-inline', host)?.close();
  const p = document.createElement('div');
  p.className = 'need-inline';
  p.dataset.need = host.dataset.need || '';
  p.innerHTML = html;
  p.open = true;
  p.close = () => {
    if (!p.open) return;
    p.open = false;
    p.remove();
    host.classList.remove('inline-open');
    p.dispatchEvent(new Event('close'));
  };
  host.append(p);
  host.classList.add('inline-open', 'open');
  $$('[data-dismiss]', p).forEach((b) => (b.onclick = () => p.close()));
  return p;
}

// A bot's computer moves between this machine, boat.dev and the owner's own PC (#556, #2126): its files copied along, or
// not. true, false, or null for neither (the switch is taken back).
const COMPUTER_PLACE = {
  linux: tr('Copy its files to this machine?'),
  boat: tr('Copy its files to the External Virtual PC?'),
  own: tr('Copy its files to your own PC?'),
};
// Its machine on the External Virtual PC (ADR 263): the account's one, or one of its own.
const OWN_MACHINE_COPY = {
  own: tr('Copy its files to its own machine?'),
  shared: tr("Copy its files to the account's machine?"),
};
// One bot's files, when its computer moves.
function askMoveFiles(to, heads = COMPUTER_PLACE) {
  return new Promise((resolve) => {
    const m = openModal(`
      <div class="modal-head"><h2>${heads[to]}</h2><button type="button" class="btn ghost" data-dismiss>✕</button></div>
      <div class="modal-foot">
        <button type="button" class="btn" id="move-empty">${tr('Start empty')}</button>
        <button type="button" class="btn primary" id="move-copy">${tr('Copy files')}</button>
      </div>`);
    let answer = null;
    $('#move-empty', m).onclick = () => { answer = false; m.close(); };
    $('#move-copy', m).onclick = () => { answer = true; m.close(); };
    m.addEventListener('close', () => resolve(answer), { once: true });
  });
}
const isComputerMove = (from, to) => from !== to && !!COMPUTER_PLACE[from] && !!COMPUTER_PLACE[to];
// A bot's place of its own (ADR 261), under Settings → Advanced: where it works, this machine or the External Virtual
// PC or the owner's own PC (ADR 333), or '' for wherever the account has its computer. Offered where boat.dev has a key
// (`state.status.boat`) and, once the server says a PC is linked (/api/settings/computer `ownPc`), the own PC; and for a bot
// that is there already, so it can come back.
const PLACE_NAME = { linux: tr('This machine'), boat: tr('External Virtual PC'), own: tr('Own PC') };
const botPlaceShown = (b) => state.features.includes('bot-computer-place') && !!(state.status?.boat || b.computerPlace === 'boat' || b.computerPlace === 'own' || state.features.includes('bot-own-pc'));
function botPlaceRow(b, docker) {
  const own = b.computerPlace || '';
  const option = (value, label, off = false) => `<option value="${value}" ${own === value ? 'selected' : ''} ${off && own !== value ? 'disabled' : ''}>${esc(label)}</option>`;
  // Only the own PC to offer, and it is not known linked yet: the row waits for the server's answer, and stays hidden without it.
  const waiting = !state.status?.boat && own !== 'boat' && own !== 'own';
  const ownPc = state.features.includes('bot-own-pc') ? option('own', PLACE_NAME.own, true) : '';
  return `<label class="bs-row" id="bs-place"${advanced() && !waiting ? '' : ' hidden'}><b>${tr('Computer')}</b>
          <select name="computerPlace" aria-label="${esc(tr('Computer'))}">${option('', tr("Account's choice"))}${option('linux', PLACE_NAME.linux, !docker)}${option('boat', PLACE_NAME.boat, !state.status?.boat)}${ownPc}</select>${CHEV}
        </label>`;
}
// A bot's machine on the External Virtual PC (ADR 263), under Advanced: shared with the account's other bots (the default,
// ADR 096) or one of its own. Drawn for a bot that works on the External Virtual PC, and shown only while the account pays
// for it with its own boat.dev key (/api/settings/computer says `ownKey`): with the machine's, the admin pays and every
// bot shares the account's machine. A bot that has one of its own keeps the row either way, so it can come back.
const botOwnMachineShown = (b) => state.features.includes('bot-own-machine') && b.computer === 'boat';
function botOwnMachineRow(b) {
  const own = b.boatOwnMachine === true;
  return `<label class="bs-row" id="bs-own-machine" hidden><b>${tr('Machine on the External Virtual PC')}</b>
          <select name="boatOwnMachine" aria-label="${esc(tr('Machine on the External Virtual PC'))}"><option value="shared" ${own ? '' : 'selected'}>${tr("Shared with the account's bots")}</option><option value="own" ${own ? 'selected' : ''}>${tr('Its own machine')}</option></select>${CHEV}
        </label>`;
}
// Its copy's line under Computer: how far it is, or that it failed, with Try again. Why it failed stays in the API
// (`computerMove.error`), for the Chief and the bots: its words are Docker's and the machines' names.
function computerMoveLine(b) {
  const mv = b.computerMove;
  if (!mv) return '';
  if (mv.state === 'copying') return mv.total ? tr('Copying files · {pct}%', { pct: Math.floor((mv.done / mv.total) * 100) }) : tr('Copying files…');
  return `<span class="danger-text">${tr('Files not copied')}</span> <button type="button" class="link-btn" data-bs-move-retry>${tr('Try again')}</button>`;
}

function openRunDialog(botId) {
  const bot = botId && state.bots.find((b) => b.id === botId);
  const m = openModal(`
    <form method="dialog" id="run-form">
      <div class="modal-head"><h2>${bot ? tr('Run {name}', { name: botLabel(bot) }) : tr('Run a bot')}</h2><button type="button" class="btn ghost" data-dismiss>✕</button></div>
      <div class="modal-body">
        ${bot ? '' : `<label class="field">${tr('Bot')}<select name="bot">${state.bots.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}: ${esc(b.description.slice(0, 60))}</option>`).join('')}</select></label>`}
        <label class="field">${tr('Task')} <span class="hint">${tr('Edit it for this run only. {{date}} gets filled in.')}</span>
          <textarea name="prompt" rows="6"></textarea></label>
        <div class="faint" id="run-mode-info" style="font-size:12px"></div>
      </div>
      <div class="modal-foot"><button type="button" class="btn" data-dismiss>${tr('Cancel')}</button><button class="btn primary" type="submit">▶ ${tr('Start run')}</button></div>
    </form>`);
  const form = $('#run-form', m);
  const sync = () => {
    const b = bot || state.bots.find((x) => x.id === form.bot.value);
    form.prompt.value = b.prompt;
    $('#run-mode-info', m).textContent = tr('Permission mode: {mode} ({info}) · Tools: {tools}', { mode: b.permissionMode, info: MODE_INFO[b.permissionMode] || '', tools: b.allowedTools.join(', ') || tr('default') });
  };
  if (form.bot) form.bot.onchange = sync;
  sync();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const id = bot ? bot.id : form.bot.value;
    const b = state.bots.find((x) => x.id === id);
    try {
      await api(`/bots/${id}/run`, { method: 'POST', body: { prompt: form.prompt.value === b.prompt ? undefined : form.prompt.value } });
      m.close();
      toast(tr('{name} started', { name: b.name }));
      await refresh();
      setView('bot', id);
    } catch (err) { toast(err.message, true); }
  };
}

// ---------- a bot's settings (its own page; every change saves by itself) ----------

// A bot's Who may mention it row (#316, ADR 060): on a botdot with `room-settings` that sends the bot's `rooms`, while the
// front door has shared rooms on (rooms.js): only its owner, or anyone in the room. Every bot may be in rooms (ADR 269).
const ROOM_WHO = [['owner', tr('Only you')], ['anyone', tr('Anyone in the room')]];
const showsRoomSettings = (b) => state.features.includes('room-settings') && !!b.rooms && typeof b.rooms === 'object' && typeof rooms !== 'undefined' && rooms.on;

// The page's form, in the shape the API takes. sel: the picked skills, apps and teammates.
function readBotForm(form, sel) {
  return {
    name: form.name.value,
    color: form.color.value,
    description: form.description.value,
    group: form.group.value.trim(),
    prompt: form.prompt.value,
    systemPrompt: form.systemPrompt.value,
    ...(form.computer ? { computer: form.computer.value } : {}), // which one, where a server still has a choice (#541); every bot has one (ADR 192)
    ...(form.computerPlace ? { computerPlace: form.computerPlace.value } : {}), // its place of its own, '' the account's (ADR 261)
    ...(form.boatOwnMachine ? { boatOwnMachine: form.boatOwnMachine.value === 'own' } : {}), // its machine of its own on the External Virtual PC (ADR 263)
    skills: [...sel.skills],
    disabledSkills: readDisabledSkills(form),
    connectors: [...sel.connectors],
    accounts: sel.accounts, // its account of an app with two or more (ADR 174)
    ...(form.proxy ? { proxy: form.proxy.value } : {}), // its proxy (ADR 171), where the row is drawn
    ...(form.roomsWho ? { rooms: { whoMayMention: form.roomsWho.value } } : {}),
    ...(hotkeyChanged(form) ? { hotkey: Number(form.hotkey.value) } : {}),
    ...(form.icon && form.icon.value ? { outfit: { icon: form.icon.value } } : {}), // its icon, once one is picked; its hat stays
    ...readLlmFields(form, 'bot'),
  };
}

// Its icon (ADR 169): every icon of the kit on a tile in its colour, under the colours, opened by a tap on its
// figure. A server whose figure has no tile draws none.
function iconPicks(b) {
  const icons = typeof Figure !== 'undefined' && Figure.icons ? Figure.icons() : [];
  if (!icons.length) return '';
  const now = b.outfit?.icon || '';
  return `<div class="icon-picks hidden" id="bs-icons" role="radiogroup" aria-label="${esc(tr('Icon'))}">${icons.map(({ name, label }) => `<label class="icon-pick" title="${esc(label)}" data-color="${esc(b.color)}"><input type="radio" name="icon" value="${esc(name)}" ${now === name ? 'checked' : ''} aria-label="${esc(label)}">${Figure.small(b.color, { icon: name })}</label>`).join('')}</div>`;
}
// The icons drawn again in the colour picked, and the one the bot has now ticked (the Chief may change it meanwhile).
function drawIconPicks(root, color, icon) {
  for (const pick of $$('.icon-pick', root)) {
    const input = $('input', pick);
    if (icon && input.value === icon) input.checked = true;
    if (pick.dataset.color !== color) { pick.dataset.color = color; $('svg', pick).outerHTML = Figure.small(color, { icon: input.value }); }
  }
}

// The key was chosen on this page (#366): only then is it sent, so a page drawn earlier never takes back a digit the
// Chief has given another bot since.
const hotkeyChanged = (form) => !!form.hotkey && [...form.hotkey.options].find((o) => o.defaultSelected)?.value !== form.hotkey.value;

// Switched-off machine/built-in skills: unticked switches, plus earlier ones that aren't shown right now.
function readDisabledSkills(form) {
  let before = [];
  try { before = JSON.parse(form.dataset.disabled || '[]'); } catch { /* none */ }
  return form._sysOff ? [...form._sysOff] : before; // the Skills list sets it once loaded; until then keep as is
}

// A row that folds open (Skills, Apps, May message): what's picked in one line, and a tap on the row
// shows everything with a checkbox. Ticking saves (onChange). items: [{ id, label, desc }].
// action: { label, run(id) } puts a button on each item instead of a checkbox (e.g. Revoke); it's taken off the list once run() succeeds.
// More about a library skill, for when its name is clicked: where it came from, what it has, who uses it.
function skillMoreHTML(k) {
  const bot = (id) => (isChief({ id }) ? tr('the Chief') : botById(id)?.name || tr('a deleted bot'));
  const from = k.source === 'github' ? tr('Installed by you from {source}', { source: k.sourceUrl || 'GitHub' }) : k.createdBy?.startsWith('bot:') ? tr('Written by {name}', { name: bot(k.createdBy.slice(4)) }) : k.createdBy === 'chief' ? tr('Written by the Chief') : tr('Written by you');
  const lines = [
    from,
    k.fileCount > 1 ? (k.scripts?.length ? trn(k.fileCount, '{n} file, with scripts it can run ({scripts})', '{n} files, with scripts it can run ({scripts})', { scripts: `${k.scripts.slice(0, 3).join(', ')}${k.scripts.length > 3 ? ', …' : ''}` }) : trn(k.fileCount, '{n} file', '{n} files')) : '',
    k.allowedTools?.length ? tr('Tools it uses: {tools}', { tools: k.allowedTools.join(', ') }) : '',
    k.usedBy?.length ? tr('Used by {names}', { names: k.usedBy.map(bot).join(', ') }) : tr('No bot uses it yet'),
  ].filter(Boolean);
  return `${lines.map(esc).join('<br>')}${k.instructions ? `<span class="pick-instructions">${esc(k.instructions.slice(0, 600))}${k.instructions.length > 600 ? '…' : ''}</span>` : ''}`;
}

// What you said to always approve for a bot, in its settings: the jobs, whose later changes need no OK, and the
// actions in connected apps, with any details (`alwaysAllowed`, #474). Revoke one and it asks again.
function drawAlwaysApproved(b, root) {
  const trusted = [
    ...(b.jobs || []).filter((j) => j.alwaysApprove).map((j) => ({ id: `job ${j.id}`, label: j.name, desc: jobLine(j) })),
    ...(b.alwaysAllowed || []).map((g) => ({ id: `app ${g.action}`, label: g.label })),
  ];
  $('#bs-always', root).classList.toggle('hidden', !trusted.length);
  const trustedOn = new Set(trusted.map((x) => x.id));
  if (trusted.length) foldPicker($('#always-picks', root), trusted, trustedOn, () => {}, {
    action: { label: tr('Revoke'), run: async (id) => {
      const [kind, what] = [id.slice(0, id.indexOf(' ')), id.slice(id.indexOf(' ') + 1)];
      try {
        if (kind === 'job') await api(`/bots/${b.id}/jobs/${what}`, { method: 'PUT', body: { alwaysApprove: false } });
        else await api(`/bots/${b.id}/connector-actions`, { method: 'DELETE', body: { action: what } });
      } catch (e) { toast(e.message, true); return false; }
      toast(kind === 'job' ? tr('Revoked: its next change waits for your OK') : tr('Revoked: it asks you again'));
      if (trustedOn.size <= 1) $('#bs-always', root).classList.add('hidden');
      refresh();
      return true;
    } },
  });
}

// exclusive(id): items of one key are picked one at a time (an app's accounts).
function foldPicker(box, items, selected, onChange, { none = tr('None'), empty = tr('Nothing to choose yet.'), action = null, sum = null, exclusive = null } = {}) {
  const row = box.closest('.bs-row');
  const label = (id) => items.find((x) => x.id === id)?.label || id;
  const summary = () => (sum ? sum() : [...selected].map(label).join(', ')) || none;
  let open = row.classList.contains('open');
  const draw = () => {
    row.classList.toggle('open', open);
    row.setAttribute('aria-expanded', open);
    const text = (x) => `<span class="grow"><span class="skill-name">${esc(x.label)}</span>${x.desc ? `<span class="desc">${esc(x.desc)}</span>` : ''}${x.more ? `<span class="pick-more">${x.more}</span>` : ''}</span>`;
    // Items can come in groups (a heading where the group changes), and with more to show when their name is clicked.
    const head = (x, i) => (x.group && x.group !== items[i - 1]?.group ? `<div class="pick-group">${esc(x.group)}</div>` : '');
    box.innerHTML = `<div class="bs-sum">${esc(summary())}</div>${open ? `<div class="pick-list">${items.length ? items.map((x, i) => head(x, i) + (action
      ? `<div class="skill-pick static-row">${text(x)}<button type="button" class="btn sm" data-pick-action="${esc(x.id)}">${esc(action.label)}</button></div>`
      : x.more
        ? `<div class="skill-pick has-more"><input type="checkbox" value="${esc(x.id)}" ${selected.has(x.id) ? 'checked' : ''} aria-label="${esc(x.label)}">${text(x)}</div>`
        : `<label class="skill-pick"><input type="checkbox" value="${esc(x.id)}" ${selected.has(x.id) ? 'checked' : ''}>${text(x)}</label>`)).join('') : `<div class="faint">${esc(empty)}</div>`}</div>` : ''}`;
    $$('.has-more > .grow', box).forEach((t) => (t.onclick = () => t.parentElement.classList.toggle('open')));
    $$('input', box).forEach((c) => (c.onchange = () => {
      if (c.checked && exclusive) for (const o of $$('input', box)) if (o !== c && exclusive(o.value) === exclusive(c.value)) { o.checked = false; selected.delete(o.value); }
      c.checked ? selected.add(c.value) : selected.delete(c.value);
      onChange();
      $('.bs-sum', box).textContent = summary();
    }));
    $$('[data-pick-action]', box).forEach((btn) => (btn.onclick = async () => {
      btn.disabled = true;
      if (await action.run(btn.dataset.pickAction)) { items = items.filter((x) => x.id !== btn.dataset.pickAction); selected.delete(btn.dataset.pickAction); draw(); } else btn.disabled = false;
    }));
  };
  const toggle = () => { open = !open; draw(); };
  row.classList.add('bs-fold');
  box.classList.add('bs-picks'); // its summary right of the label, its list under the row (style.css)
  row.tabIndex = 0;
  row.setAttribute('role', 'button');
  row.onclick = (e) => { if (!e.target.closest('.pick-list')) toggle(); };
  row.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === row) { e.preventDefault(); toggle(); } };
  draw();
}

// Its own key on the keypad (#366): a digit that opens its chat in a wide window, wherever it stands. A digit another
// bot holds says whose it is, and choosing it moves it here.
function hotkeyRow(b) {
  const holder = (d) => state.bots.find((x) => x.id !== b.id && x.hotkey === d);
  const option = (d) => `<option value="${d}" ${(b.hotkey || 0) === d ? 'selected' : ''}>${d}${holder(d) ? ` (${tr('now {name}', { name: esc(holder(d).name) })})` : ''}</option>`;
  return `<label class="bs-row"${tipAttrs(tr('Its digit on the keypad in a wide window, wherever it stands. Without one it gets a free digit by its place.'))}><b>${tr('Key')}</b>
          <select name="hotkey" aria-label="${esc(tr('Key on the keypad'))}"><option value="0" ${b.hotkey ? '' : 'selected'}>${tr('By its place')}</option>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(option).join('')}</select>${CHEV}
        </label>`;
}
function renderBotSettings(force = false) {
  const root = $('#view-botsettings');
  const bot = state.bots.find((b) => b.id === state.botId);
  if (!bot) { if (state.bots.length) leaveBot(); return; }
  // Opened from a skill's chip, or its address: the Skills open on that skill (openSkill below).
  const focus = state.openSkill?.bot === bot.id ? state.openSkill : null;
  if (focus) { delete state.openSkill; force = true; }
  if (!force && root.dataset.bot === bot.id) { drawBotSettingsLive(bot); return; } // don't wipe what's being typed
  root.dataset.bot = bot.id;
  const b = bot;
  const docker = state.status?.docker?.ok;
  // A bot's computer: its screen on the account's computer, or a machine of its own on boat.dev once the admin set
  // a key there (ADR 088).
  const hasComputer = b.computer === 'linux' || b.computer === 'boat';
  // Where it is, this machine or the External Virtual PC, is the account's choice in Settings (#579): here only whether.
  const accountComputer = state.features.includes('account-computer');
  const boatChoice = !accountComputer && state.features.includes('boat-computer') && (state.status?.boat || b.computer === 'boat');
  // Its head (figure, name, what it does), colour, category and main assignment, then its rows in three lists: how it runs, what it uses, who and what it may (#728).
  root.innerHTML = `
    <form id="bot-form" class="bot-settings" autocomplete="off">
      <div class="set-head">
        ${iconPicks(b) ? `<button type="button" id="bs-figure" class="bs-figure" aria-expanded="false" aria-controls="bs-icons" aria-label="${esc(tr('Icon'))}"></button>` : '<span id="bs-figure"></span>'}
        <div class="set-name">
          <input type="text" name="name" value="${esc(b.name)}" required maxlength="60" aria-label="${esc(tr('Name'))}">
          <input type="text" name="description" value="${esc(b.description)}" placeholder="${esc(tr('What it does'))}" aria-label="${esc(tr('What it does'))}"${tipAttrs(tr('One line, shown in the list'))}>
        </div>
      </div>
      <div class="swatches" role="radiogroup" aria-label="${esc(tr('Colour'))}">${BOT_COLORS.map(([c, n]) => `<label class="swatch" title="${n}"><input type="radio" name="color" value="${c}" ${b.color === c ? 'checked' : ''} aria-label="${n}"><i style="--c:${c}"></i></label>`).join('')}</div>
      ${iconPicks(b)}
      <div class="field">
        <div class="group-picker" id="group-picker" role="group" aria-label="${esc(tr('Category'))}"></div>
        <input type="hidden" name="group" value="${esc(b.group || '')}">
      </div>
      <label class="field">${tr('Main assignment')}
        <textarea name="prompt" rows="4" required${tipAttrs(tr('What it does when a job runs it, and its guide for your messages'))}>${esc(b.prompt)}</textarea></label>
      <div id="bs-undo"></div>

      <div class="set-list">
        <label class="bs-row" title="${esc(tr('Pinned below the Chief'))}"><b>${tr('Pinned')}</b>
          <span class="switch"><input type="checkbox" id="bs-pinned" ${b.pinned > 0 ? 'checked' : ''} aria-label="${esc(tr('Pinned below the Chief'))}"><span></span></span></label>
        ${state.features.includes('bot-hotkeys') ? hotkeyRow(b) : ''}
        <details class="bs-row bs-more" id="bs-model"${advanced() ? '' : ' hidden'}>
          <summary><b>${tr('Model')}</b><span class="bs-val" data-llm-val>${esc(llmValue(b.model, b.effort))}</span>${CHEV}</summary>
          <div class="bs-body">${llmFieldsHTML('bot', { model: b.model, effort: b.effort })}</div>
        </details>
        <details class="bs-row bs-more" id="bs-rules">
          <summary><b>${tr('Rules')}</b><span class="bs-val">${esc(b.systemPrompt.split('\n')[0])}</span>${CHEV}</summary>
          <div class="bs-body"><textarea name="systemPrompt" rows="3" aria-label="${esc(tr('Personality and rules'))}">${esc(b.systemPrompt)}</textarea></div>
        </details>
      </div>

      <div class="set-list">
        <div class="bs-row" id="bs-skills">
          <div class="grow"><b>${tr('Skills')}</b>${b.useSkills === false ? `<span class="bs-val">${tr('Off')} <button type="button" class="link-btn" data-skills-on>${tr('Turn on')}</button></span>` : `<div id="skill-picks"><span class="faint">${tr('Loading…')}</span></div>`}</div>
          ${b.useSkills === false ? '' : CHEV}
        </div>
        <div class="bs-row hidden" id="bs-apps">
          <div class="grow"><b>${tr('Apps')}</b><div id="app-picks"></div></div>${CHEV}
        </div>
        <button type="button" class="bs-row bs-link" data-bs-jobs><b>${tr('Jobs')}</b><span class="bs-val" id="bs-jobs"></span>${CHEV}</button>
        ${state.features.includes('bot-files') ? `<button type="button" class="bs-row bs-link" id="bs-files" data-bs-files><b>${tr('Files')}</b>${CHEV}</button>` : ''}
        ${state.features.includes('pages') ? `<details class="bs-row bs-more" id="bs-pages">
          <summary${tipAttrs(tr('Reports, memos and overviews it made for you. Open one to keep it up to date.'))}><b>${tr('Pages')}</b><span class="bs-val" id="bs-pages-val"></span>${CHEV}</summary>
          <div class="bs-body pg-list" id="page-list"><span class="faint">${tr('Loading…')}</span></div>
        </details>` : ''}
        ${boatChoice ? `<label class="bs-row"${advanced() ? '' : ' hidden'}><b>${tr('Computer')}</b>
          <select name="computer" aria-label="${esc(tr('Computer'))}"><option value="linux" ${b.computer === 'linux' ? 'selected' : ''} ${docker || b.computer === 'linux' ? '' : 'disabled'}>${tr('This machine')}</option><option value="boat" ${b.computer === 'boat' ? 'selected' : ''}>${tr('External Virtual PC')}</option></select>${CHEV}
        </label>` : ''}
        ${botPlaceShown(b) ? botPlaceRow(b, docker) : ''}
        ${botOwnMachineShown(b) ? botOwnMachineRow(b) : ''}
        ${b.computer === 'linux' && typeof Proxies !== 'undefined' ? `<div class="bs-slot" id="bs-proxy"${advanced() ? '' : ' hidden'}>${Proxies.botRowHTML(b)}</div>` : ''}
        <div class="bs-row bs-note" id="bs-move">${computerMoveLine(b)}</div>
        ${hasComputer ? `<button type="button" class="bs-row bs-link" data-bs-screen><b>${tr('Its screen')}</b>${CHEV}</button>` : ''}
      </div>

      <div class="set-list">
        ${showsRoomSettings(b) ? `<label class="bs-row" id="bs-rooms"><b>${tr('Who may mention it')}</b>
          <select name="roomsWho" aria-label="${esc(tr('Who may mention it'))}">${ROOM_WHO.map(([v, label]) => `<option value="${v}" ${b.rooms.whoMayMention === v ? 'selected' : ''}>${label}</option>`).join('')}</select>${CHEV}</label>` : ''}
        <div class="bs-row" id="bs-always">
          <div class="grow"><b>${tr('Always approved')}</b><div id="always-picks"></div></div>${CHEV}
        </div>
        <div class="bs-row" id="bs-overrides"${tipAttrs(tr('It may do these though its rules say no. Revoke one and it asks you again.'))}>
          <div class="grow"><b>${tr('Rules you lifted')}</b><div id="override-picks"></div></div>${CHEV}
        </div>
      </div>

      <div class="set-list">
        ${state.features.includes('duplicate-bot') ? `<button type="button" class="bs-row bs-link" id="duplicate-bot"><b>${tr('Duplicate')}</b>${CHEV}</button>` : ''}
        <button type="button" class="bs-row bs-link bs-danger" id="delete-bot" aria-label="${esc(tr('Delete {name}', { name: b.name }))}"><b>${tr('Delete bot')}</b></button>
      </div>
    </form>`;

  const form = $('#bot-form', root);
  const iconBox = $('#bs-icons', root);
  if (iconBox) {
    const fig = $('#bs-figure', root);
    fig.onclick = () => {
      const open = !iconBox.classList.toggle('hidden');
      fig.setAttribute('aria-expanded', String(open));
      if (open) ($('input:checked', iconBox) || $('input', iconBox)).focus({ preventScroll: true });
    };
    form.addEventListener('change', (e) => { if (e.target.name === 'color') drawIconPicks(root, e.target.value); });
  }
  form.dataset.disabled = JSON.stringify(b.disabledSkills || []);
  const sel = { skills: new Set(b.skills || []), connectors: new Set(b.connectors || []), accounts: { ...(b.accounts || {}) } };
  let saved = readBotForm(form, sel);
  let chain = Promise.resolve();
  let timer = null;
  let moveFiles = false; // the owner's "Copy files" for the computer's next save (#556)
  // Send only what changed since the last save, one save at a time.
  const save = () => {
    clearTimeout(timer);
    chain = chain.then(async () => {
      const now = readBotForm(form, sel);
      const changes = Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(saved[k])));
      if (!Object.keys(changes).length) return;
      const copy = ('computer' in changes || 'computerPlace' in changes || 'boatOwnMachine' in changes) && moveFiles; // its files go along (#556)
      moveFiles = false;
      try {
        const updated = await api(`/bots/${b.id}`, { method: 'PUT', body: { ...changes, ...(copy ? { moveFiles: true } : {}) } });
        saved = { ...saved, ...changes };
        const i = state.bots.findIndex((x) => x.id === b.id);
        if (i >= 0) state.bots[i] = { ...state.bots[i], ...updated };
        flashSaved(root);
        if ('computerPlace' in changes) renderBotSettings(true); // its proxy row and its screen follow where it works now
        $('[data-llm-val]', root).textContent = llmValue(saved.model, saved.effort);
        renderContacts();
        drawPanelHead(); // its name is the back button's
        if (state.view === 'bot' && state.botId === b.id) renderBotChat(); // and the chat's, beside the panel
      } catch (e) { toast(e.message, true); }
    });
  };
  const saveSoon = () => { clearTimeout(timer); timer = setTimeout(save, 300); };
  form.addEventListener('change', saveSoon);
  form.onsubmit = (e) => { e.preventDefault(); save(); };
  // A switch between this machine and boat.dev asks first whether its files go along (#556). Until the answer the
  // select is back at the saved computer, so no other field's save carries the new one; ✕ leaves it there.
  if (form.computer) form.computer.addEventListener('change', async (e) => {
    const select = e.target;
    const to = select.value;
    if (!isComputerMove(saved.computer, to)) return;
    e.stopPropagation();
    select.value = saved.computer;
    const copy = await askMoveFiles(to);
    if (copy === null) return;
    select.value = to;
    moveFiles = copy;
    saveSoon();
  });
  // The same for its place of its own (ADR 261): '' is wherever the account has its computer, which is asked for once.
  if (form.computerPlace) {
    let account = null;
    const first = form.computerPlace.options[0];
    api('/settings/computer').then((r) => {
      account = r.place;
      if (PLACE_NAME[account]) first.textContent = tr("Account's ({name})", { name: PLACE_NAME[account] });
      // A PC is linked: it can be chosen, and the row shows where it was waiting for that.
      if (r.ownPc) {
        const o = form.computerPlace.querySelector('option[value="own"]');
        if (o) o.disabled = false;
        const row = $('#bs-place', root);
        if (row) row.hidden = !advanced();
      }
    }, () => {});
    form.computerPlace.addEventListener('change', async (e) => {
      const select = e.target;
      const to = select.value;
      const now = (state.bots.find((x) => x.id === b.id) || b).computer;
      const where = to || account || now;
      if (!isComputerMove(now, where)) return;
      e.stopPropagation();
      select.value = saved.computerPlace;
      const copy = await askMoveFiles(where);
      if (copy === null) return;
      select.value = to;
      moveFiles = copy;
      saveSoon();
    });
  }
  // Its machine of its own (ADR 263): shown only while the account pays with its own boat.dev key (or the bot has one
  // already); a switch asks first whether its files go along, as a move of its computer does.
  if (form.boatOwnMachine) {
    const row = $('#bs-own-machine', root);
    const show = (ownKey) => { row.hidden = !advanced() || !(ownKey || b.boatOwnMachine === true); };
    show(false);
    api('/settings/computer').then((r) => show(r.ownKey === true), () => {});
    form.boatOwnMachine.addEventListener('change', async (e) => {
      const select = e.target;
      const to = select.value;
      e.stopPropagation();
      select.value = saved.boatOwnMachine ? 'own' : 'shared';
      const copy = await askMoveFiles(to, OWN_MACHINE_COPY);
      if (copy === null) return;
      select.value = to;
      moveFiles = copy;
      saveSoon();
    });
  }
  wireMoveRetry(root, b.id);
  if (typeof Proxies !== 'undefined') Proxies.fillBotRow($('#bs-proxy', root), b);

  $('[data-bs-jobs]', root).onclick = () => setView('botjobs', b.id);
  const scr = $('[data-bs-screen]', root);
  if (scr) scr.onclick = () => openScreen(b.id);
  groupPicker($('#group-picker', root), form.group, saveSoon);
  // Saved on its own (not with the form), so a stale form never moves it.
  $('#bs-pinned', root).onchange = async (e) => {
    await pinBot(state.bots.find((x) => x.id === b.id) || b, e.target.checked ? state.bots.filter((x) => x.pinned > 0 && x.id !== b.id).length + 1 : 0);
    flashSaved(root);
  };
  wireLlmFields(form, 'bot');

  const on = $('[data-skills-on]', root);
  if (on) on.onclick = async () => {
    try { await api(`/bots/${b.id}`, { method: 'PUT', body: { useSkills: true } }); await refresh(); renderBotSettings(true); } catch (e) { toast(e.message, true); }
  };

  // Skills from your library: its own chips, and new ones written or imported for it right here.
  let ownSkills = []; // skills this bot wrote, which go with it when it's deleted
  const loadSkills = () => api('/skills').then(({ library, machine, builtin }) => {
    ownSkills = library.filter((k) => k.createdBy === `bot:${b.id}`);
    // One list: your library's skills (which it gets), and the ones from your Claude account and
    // Claude Code that every bot has unless you switch them off here.
    const box = $('#skill-picks', root);
    if (!box) return;
    const off = new Set(b.disabledSkills || []);
    const sys = [...machine.map((k) => ({ ...k, from: 'from your Claude account' })), ...(builtin || []).map((k) => ({ ...k, from: 'built into Claude Code' }))];
    // In each group the ones it has come first (as saved, so rows don't jump while you tick them).
    const has = new Set(b.skills || []);
    const first = (list, active) => [...list.filter(active), ...list.filter((k) => !active(k))];
    const items = [
      ...first(library, (k) => has.has(k.name)).map((k) => ({ id: `lib:${k.name}`, label: k.name, desc: k.description, group: tr('Your skills'), more: skillMoreHTML(k) })),
      ...['from your Claude account', 'built into Claude Code'].flatMap((from) => first(sys.filter((k) => k.from === from), (k) => !off.has(k.name))).map((k) => ({
        id: `sys:${k.name}`, label: k.name, desc: k.description,
        group: k.from === 'built into Claude Code' ? tr('Built into Claude Code') : tr('From your Claude account'),
        more: esc(k.from === 'built into Claude Code' ? tr('Comes with Claude Code. Every bot has it unless you switch it off here.') : tr('Installed in your Claude account. Every bot has it unless you switch it off here.')),
      })),
    ];
    const on = new Set([...[...sel.skills].map((n) => `lib:${n}`), ...sys.filter((k) => !off.has(k.name)).map((k) => `sys:${k.name}`)]);
    form._sysOff = sys.filter((k) => off.has(k.name)).map((k) => k.name);
    const sum = () => {
      const lib = library.filter((k) => on.has(`lib:${k.name}`)).map((k) => k.name);
      const count = (from) => sys.filter((k) => k.from === from && on.has(`sys:${k.name}`)).length;
      const acc = count('from your Claude account'), built = count('built into Claude Code');
      return [...lib, acc ? tr('{n} from your Claude account', { n: acc }) : '', built ? tr('{n} built into Claude Code', { n: built }) : ''].filter(Boolean).join(', ');
    };
    foldPicker(box, items, on, () => {
      sel.skills.clear();
      library.forEach((k) => on.has(`lib:${k.name}`) && sel.skills.add(k.name));
      form._sysOff = sys.filter((k) => !on.has(`sys:${k.name}`)).map((k) => k.name);
      saveSoon();
    }, { empty: tr('No skills yet. Ask the Chief to write one.'), sum });
    if (focus) openSkill(root, focus.name);
  }).catch(() => { const box = $('#skill-picks', root); if (box) box.innerHTML = `<span class="faint">${tr("Couldn't load skills.")}</span>`; });
  if (focus) { $('#bs-skills', root).classList.add('open'); if (b.useSkills === false) openSkill(root, ''); }
  loadSkills();

  // Connected apps (Composio): shown once any are connected, or this bot already has some.
  api('/connectors').then((d) => {
    const active = d.connections.filter((c) => c.status === 'ACTIVE');
    const apps = [...new Map(active.map((c) => [c.toolkit, c.app || { slug: c.toolkit, name: c.toolkit }])).values()];
    for (const s of sel.connectors) if (!apps.some((a) => a.slug === s)) apps.push({ slug: s, name: s }); // e.g. apps without sign-in
    if (!d.configured || !apps.length) return;
    $('#bs-apps', root).classList.remove('hidden');
    // An app with two or more accounts is a row per account, one of them at most (ADR 174): `slug@id`.
    const items = apps.flatMap((a) => {
      const accounts = active.filter((c) => c.toolkit === a.slug);
      return accounts.length > 1 ? accounts.map((c) => ({ id: `${a.slug}@${c.id}`, label: `${a.name} · ${c.label || c.id}` })) : [{ id: a.slug, label: a.name }];
    });
    const picks = new Set();
    for (const slug of sel.connectors) {
      const rows = items.filter((x) => x.id.startsWith(`${slug}@`));
      if (!rows.length) { picks.add(slug); continue; }
      const via = active.find((c) => c.toolkit === slug && c.usedBy.includes(b.id));
      picks.add(via ? `${slug}@${via.id}` : rows.at(-1).id);
    }
    foldPicker($('#app-picks', root), items, picks, () => {
      sel.connectors = new Set([...picks].map((x) => x.split('@')[0]));
      sel.accounts = Object.fromEntries([...picks].filter((x) => x.includes('@')).map((x) => x.split('@')));
      saveSoon();
    }, { exclusive: (id) => id.split('@')[0] });
  }).catch(() => {});

  drawAlwaysApproved(b, root);

  drawBotSettingsLive(b); // and the rules you lifted

  // Its files: the Files view (#603, files.js), over the whole page.
  const files = $('[data-bs-files]', root);
  if (files) files.onclick = () => Files.open(b);
  if ($('#page-list', root) && typeof Pages !== 'undefined') Pages.drawList(b, $('#page-list', root), $('#bs-pages-val', root)); // public/pages.js (#346)

  const dup = $('#duplicate-bot', root);
  if (dup) dup.onclick = () => openDuplicate(b);
  drawUndo(root, b);

  const del = $('#delete-bot', root);
  del.onclick = async () => {
    if (del.disabled) return;
    // Its screen on the account's computer ends and its browser's logins go; the computer, which the other bots use,
    // stays, and so does its folder there (#109).
    const hasComputer = b.computer === 'linux';
    const ownOnly = ownSkills.filter((k) => !k.usedBy.some((x) => x !== b.id)).length;
    const gone = [
      hasComputer ? tr("its screen and its browser's logins on the account's computer") : '',
      tr('its memory'),
      ownOnly ? trn(ownOnly, 'the skill it wrote', 'the {n} skills it wrote') : '',
    ].filter(Boolean);
    const kept = hasComputer ? ` ${tr("Its folder {folder} on the account's computer is kept, and so is the computer, which the other bots use.", { folder: `/workspace/${b.id}` })}` : '';
    const what = gone.length > 1 ? tr('{list} and {last}', { list: gone.slice(0, -1).join(', '), last: gone[gone.length - 1] }) : gone[0];
    const warning = `${tr("Delete {name}?\n\nThis also erases {what}. This can't be undone.\n\nIts run history is kept.", { name: b.name, what })}${kept}`;
    if (!(await askFirst(warning, tr('Delete')))) return;
    // Erasing its screen and logins can take a while: the row says so, and can't be pressed again, until it is gone.
    const label = $('b', del);
    const was = label.textContent;
    const busy = (on) => { del.disabled = on; del.classList.toggle('busy', on); del.toggleAttribute('aria-busy', on); label.textContent = on ? tr('Deleting…') : was; };
    busy(true);
    let r;
    try { r = await api(`/bots/${b.id}`, { method: 'DELETE' }); } catch (err) { busy(false); return toast(err.message, true); }
    // `computer` is about its old computer of its own from before the account's computer (#104), if it still had one.
    toast(r.computer === 'erased' ? tr('Bot and its old computer deleted') : r.computer === 'failed' ? tr("Bot deleted, but its old computer couldn't be erased.") : tr('Bot deleted'), r.computer === 'failed');
    delete root.dataset.bot;
    leaveBot();
    await refresh();
  };
}

// "Duplicate" (#227): the server's list of what the copy gets, a name to change, then the copy, whose chat opens.
async function openDuplicate(b) {
  let plan;
  try { plan = await api(`/bots/${b.id}/duplicate`); } catch (e) { return toast(e.message, true); }
  const m = openModal(`
    <div class="modal-head"><h2>${esc(tr('Duplicate {name}?', { name: b.name }))}</h2><button type="button" class="btn ghost" data-dismiss>✕</button></div>
    <div class="modal-body">
      <label class="field">${tr('Name')}<input id="dup-name" maxlength="60" value="${esc(plan.name)}"></label>
      <p style="margin:12px 0 4px">${tr('The copy gets:')}</p>
      <ul style="margin:0;padding-left:20px">${plan.copies.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>
      <p class="hint" style="margin:12px 0 0">${esc(tr('Not copied: {what}.', { what: plan.notCopied }))}</p>
      ${plan.vaultLocked ? `<p class="hint" style="margin:8px 0 0">${tr('Bitwarden is locked: unlock it first, so the copy can use the same saved passwords.')}</p>` : ''}
    </div>
    <div class="modal-foot">
      <button type="button" class="btn" data-dismiss>${tr('Cancel')}</button>
      <button type="button" class="btn primary" id="dup-go" ${plan.vaultLocked ? 'disabled' : ''}>${tr('Duplicate')}</button>
    </div>`);
  // The dialog goes away at once and the copy is made with the corner pill (#478); refused (a name in use, say), it
  // comes back as it was. The copy's chat opens when the owner is still where they asked for it.
  $('#dup-go', m).onclick = async () => {
    const name = $('#dup-name', m).value;
    const from = [state.view, state.botId].join('/');
    let made;
    if (!(await setAside(m, tr('Duplicating {name}…', { name: b.name }), async () => { made = await api(`/bots/${b.id}/duplicate`, { method: 'POST', body: { name } }); }, { ok: () => tr('{name} made', { name: made.name }) }))) return;
    await refresh();
    if ([state.view, state.botId].join('/') === from && !$('#modal').open) setView('bot', made.id);
  };
}

// The bits of the settings page that follow the bot while it's open: its jobs.
// The rules you lifted for it with "Allow always for this bot" (#253). Revoke takes one back at once. Drawn again
// only when the list changed, e.g. after a yes on a card while the settings are open.
function drawOverrides(root, b) {
  const lifted = b.overrides || [];
  const ids = lifted.map((o) => o.id).join(' ');
  const row = $('#bs-overrides', root);
  if (!row || row.dataset.ids === ids) return;
  row.dataset.ids = ids;
  row.classList.toggle('hidden', !lifted.length);
  const liftedOn = new Set(lifted.map((o) => o.id));
  if (lifted.length) foldPicker($('#override-picks', root), lifted.map((o) => ({ id: o.id, label: o.action, desc: tr('Its rule: {rule}', { rule: o.rule }) })), liftedOn, () => {}, {
    action: { label: tr('Revoke'), run: async (id) => {
      try { await api(`/bots/${b.id}/overrides/${encodeURIComponent(id)}`, { method: 'DELETE' }); } catch (e) { toast(e.message, true); return false; }
      toast(tr('Revoked: it asks you again'));
      if (liftedOn.size <= 1) row.classList.add('hidden');
      refresh();
      return true;
    } },
  });
}

// "Try again" on a copy of its files that failed (#556).
function wireMoveRetry(root, botId) {
  const retry = $('[data-bs-move-retry]', root);
  if (retry) retry.onclick = async () => {
    retry.disabled = true;
    try { await api(`/bots/${botId}/computer/move`, { method: 'POST' }); } catch (e) { retry.disabled = false; toast(e.message, true); }
  };
}
// Undo of the change a card made to its main assignment or rules, while nothing changed them since (`undo`, #596).
function drawUndo(root, bot) {
  const box = $('#bs-undo', root);
  if (!box) return;
  box.innerHTML = bot.undo ? `<button type="button" class="link-btn" data-bs-undo>${tr('Undo last change')}</button>` : '';
  const btn = $('[data-bs-undo]', box);
  if (btn) btn.onclick = async () => {
    btn.disabled = true;
    try { await api(`/bots/${bot.id}/learning/undo`, { method: 'POST', body: { changeId: bot.undo } }); await refresh(); renderBotSettings(true); } catch (e) { btn.disabled = false; toast(e.message, true); }
  };
}

// The Skills of a bot's settings, open, on the skill called name: its row open and in view. A skill it no longer
// has, or none, leaves the Skills in view.
function openSkill(root, name) {
  const row = $('#bs-skills', root);
  const pick = name && $$('#skill-picks .skill-pick', root).find((el) => ['lib:', 'sys:'].some((k) => $('input', el)?.value === k + name));
  if (pick?.classList.contains('has-more')) pick.classList.add('open');
  requestAnimationFrame(() => (pick || row)?.scrollIntoView({ block: pick ? 'center' : 'start' }));
}
function drawBotSettingsLive(bot) {
  const root = $('#view-botsettings');
  const fig = $('#bs-figure', root);
  const look = JSON.stringify([bot.color, bot.state, bot.outfit || null]);
  if (fig && fig.dataset.look !== look) {
    fig.dataset.look = look;
    fig.innerHTML = botFigure(bot.color, bot.state, 'lg', bot.outfit, bot.id);
    drawIconPicks(root, $('#bot-form', root)?.color?.value || bot.color, bot.outfit?.icon);
  }
  drawOverrides(root, bot);
  drawUndo(root, bot);
  const mv = $('#bs-move', root);
  if (mv) { mv.innerHTML = computerMoveLine(bot); wireMoveRetry(root, bot.id); }
  const jobs = bot.jobs || [];
  const waiting = jobs.filter(jobWaits).length;
  const jl = $('#bs-jobs', root);
  if (jl) jl.textContent = !jobs.length ? '' : waiting ? trn(waiting, '{n} waiting for your OK', '{n} waiting for your OK') : bot.nextRunAt ? tr('{n} · next {time}', { n: jobs.length, time: shortTime(bot.nextRunAt) }) : String(jobs.length);
  const row = jl?.closest('.bs-row');
  if (row && !jobs.length) row.title = tr('None yet. Ask it, or the Chief, e.g. "check the news every morning at 8".');
  else if (row) row.removeAttribute('title');
}

// ---------- a bot's scheduled jobs (their own page; each change saves by itself) ----------

function renderBotJobs(force = false) {
  const root = $('#view-botjobs');
  const bot = state.bots.find((b) => b.id === state.botId);
  if (!bot) { if (state.bots.length) leaveBot(); return; }
  if (!force && root.dataset.bot === bot.id) {
    // Don't wipe what's being typed: an open panel takes only what the server now says of each job, its pill and its line.
    for (const card of $$('.job-card', root)) { const j = (bot.jobs || []).find((x) => x.id === card.dataset.job); if (j) drawJobLine(card, j); }
    return;
  }
  root.dataset.bot = bot.id;
  const jobs = bot.jobs || [];
  root.innerHTML = `
    <div class="section-head"><h1${tipAttrs(tr('{name} runs these on its own. Easiest: ask it or the Chief, e.g. "check the news every morning at 8".', { name: bot.name }))}>${tr('Jobs')}</h1></div>
    <div class="job-list" id="job-list">${jobs.map((j) => jobCardHTML(j)).join('') || `<div class="card empty" style="padding:28px 20px" id="jobs-empty">${tr('No jobs yet.')}</div>`}</div>
    <div style="margin-top:12px"><button type="button" class="btn" id="job-add">＋ ${tr('Add job')}</button></div>`;
  $$('.job-card', root).forEach((card) => wireJobCard(card, bot));
  $('#job-add', root).onclick = async () => {
    let job;
    try { job = await api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: '', kind: 'ai', cron: '0 9 * * *', prompt: '' } }); } catch (e) { return toast(e.message, true); }
    $('#jobs-empty', root)?.remove();
    const list = $('#job-list', root);
    list.insertAdjacentHTML('beforeend', jobCardHTML(job, true));
    wireJobCard(list.lastElementChild, bot);
    const name = list.lastElementChild.querySelector('[name=jobName]');
    name.focus();
    name.select();
    refresh();
  };
}
