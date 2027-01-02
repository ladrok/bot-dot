// ---------- learning ----------

const LEARN_ICON = { 'memory-pending': '⏳', 'skill-pending': '⏳', instructions: '✏️', skill: '✦', 'skill-updated': '✦', job: '⏰', connector: '🔌' };
// What a chip opens: a job the bot's jobs, a change to its task, its rules, a skill or a connected app its
// settings. Memory has no screen: a chip about a note opens nothing.
const learnedOpens = (kind) => (kind === 'job' ? 'botjobs' : kind === 'instructions' || kind === 'connector' || String(kind).startsWith('skill') ? 'botsettings' : '');

// What a run learned, a chip each under its reply. The line is the server's (docs/api.md, "What a run learned"):
// `chip`, whole, and the page adds no word to it. An item without one, a kind that has no chip (a job, a connected
// app), is drawn from its `text`. A memory change that is done is never sent (ADR 024).
function learnedChips(r) {
  const items = (r.learned || []).map((x) => ({ kind: x.kind, line: said(x.chip) || said(x.text), skill: said(x.skill) })).filter((x) => x.line);
  if (!items.length) return '';
  return `<div class="actions">${items.map((x) => {
    const line = `${LEARN_ICON[x.kind] || '🧠'} ${esc(x.line)}`;
    return learnedOpens(x.kind) ? `<button class="action-chip" data-learned="${esc(x.kind)}"${x.skill ? ` data-skill="${esc(x.skill)}"` : ''}>${line}</button>` : `<span class="action-chip said">${line}</span>`;
  }).join('')}</div>`;
}
// A tap on a chip of botId's: a skill's opens its settings on that skill (renderBotSettings), the others what learnedOpens says.
function openLearned(el, botId) {
  const view = learnedOpens(el.dataset.learned);
  if (!view) return;
  if (String(el.dataset.learned).startsWith('skill')) state.openSkill = { bot: botId, name: el.dataset.skill || '' };
  setView(view, botId);
}

// ---------- model & reasoning ----------

// A model the list does not have: a provider's that is not connected any more is no choice (the run falls back to the
// default), any other name (a saved Claude ID) stays selectable.
function shownModel(id = '') {
  if (state.models?.some((model) => model.id === id)) return id;
  return id?.startsWith('provider:') ? '' : id;
}
// A model's name, with its provider's first when it is not Claude's: "DeepSeek · DeepSeek V4 Pro". A row cuts a long
// line at its end, and the provider is what tells two sources of one model apart (docs/api.md, models[].provider).
const projectKeyModel = (id) => id?.startsWith('codex:project-key:');
const isVibePlan = id => id === 'vibe:plan:default';
const mistralKeyModel = (id) => id?.startsWith('vibe:mistral:');
const googleModel = (id) => id?.startsWith('agy:google:');
// A model the Antigravity CLI runs: the account's Google connection's, or the operator pilot's (`agy:…`, ADR 352).
const agyModel = (id) => String(id || '').startsWith('agy:');
const customResponsesModel = (id) => /^codex:custom-responses-[0-9a-f]{16}:(.+)$/.exec(id || '')?.[1];
const modelLabel = (id = '') => {
  const shown = shownModel(id);
  if (isVibePlan(shown)) return 'Mistral Vibe';
  const info = state.models?.find((x) => x.id === shown);
  if (info) return info.provider ? `${info.group} · ${info.label}` : info.label;
  const custom = customResponsesModel(shown);
  if (custom) return custom;
  if (mistralKeyModel(shown)) return `Mistral · ${shown.slice('vibe:mistral:'.length)}`;
  if (googleModel(shown)) return `Google · ${shown.slice('agy:google:'.length)}`;
  return projectKeyModel(shown) ? `OpenAI · ${shown.slice('codex:project-key:'.length)}` : shown || tr("Claude Code's default");
};
const effortLabel = (id) => (!id ? tr("Claude Code's default") : state.efforts?.find((x) => x.id === id)?.label || id);
const modelInfo = (id) => state.models?.find((x) => x.id === shownModel(id));
// Whether a model takes a reasoning level: a provider's model has levels of its own (`efforts`), a Claude one comes
// from Anthropic's model list; unknown names are assumed to.
const takesEffort = (id = '') => {
  const m = modelInfo(id);
  return m ? m.effort !== false : !projectKeyModel(id) && !isVibePlan(id) && !mistralKeyModel(id) && !googleModel(id) && !customResponsesModel(id) && !/haiku/i.test(id);
};
function llmSummary(model, effort) {
  if (!model && !effort) return tr("Claude Code's choice");
  const info = modelInfo(model);
  const chosenLevel = effort && takesEffort(model) && (!info?.efforts || info.efforts.includes(effort));
  return chosenLevel ? `${modelLabel(model)} · ${effortLabel(effort)}` : modelLabel(model);
}
// A bot can override just one of the two. Show the model and compatible level it gets (lib/settings.js pick).
function botModelSummary(bot) {
  const { defaultModel, defaultEffort } = state.settings;
  const model = shownModel(bot.model) || shownModel(defaultModel);
  const levels = modelInfo(model)?.efforts;
  const effort = bot.effort && (!levels || levels.includes(bot.effort)) ? bot.effort : defaultEffort;
  return llmSummary(model, effort);
}
// The value of a Model row of the Chief or a bot, which nothing set follows the default.
function llmValue(model, effort) {
  const shown = shownModel(model);
  if (!shown && !effort) return tr('Default');
  return llmSummary(shown, effort);
}

// The "use the default" choice of a bot's or the Chief's Model select: the account default's model.
function modelInherit() {
  const fallback = state.settings?.defaultModel;
  return shownModel(fallback) ? tr('Default ({model})', { model: modelLabel(fallback) }) : tr("Claude Code's default");
}
// The "use the default" choice of a Reasoning select, for `model` (a bot's or the Chief's, '' = the account default's):
// what a blank level comes to, as lib/settings.js pick decides it. A provider's model takes the account default's level
// only when it offers it, else it runs on its own (no level is sent); Claude's takes the level the account has, if any.
// The account's blank level is the selected provider's default.
function effortInherit(prefix, model = '') {
  if (prefix === 'default') return modelInfo(model)?.provider ? tr('Default') : tr("Claude Code's default");
  const level = state.settings?.defaultEffort || '';
  const info = modelInfo(model || state.settings?.defaultModel);
  if (info?.provider && !(level && info.efforts?.includes(level))) return tr("{provider}'s own", { provider: info.group });
  return level ? tr('Default ({level})', { level: effortLabel(level) }) : tr("Claude Code's default");
}

// The account's two model lists share the server's groups. A saved name outside the catalog stays selectable.
function modelOptionsHTML(models, model, first) {
  const groups = new Map();
  for (const choice of models) {
    const group = choice.provider || choice.group;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(choice);
  }
  return [
    `<option value="" ${!model ? 'selected' : ''}>${esc(first)}</option>`,
    ...Array.from(groups.values(), (choices) => `<optgroup label="${esc(choices[0].group)}">${choices.map((x) => `<option value="${esc(x.id)}" ${x.id === model ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</optgroup>`),
    model && !models.some((x) => x.id === model) ? `<option value="${esc(model)}" selected>${esc(modelLabel(model))}</option>` : '',
  ].join('');
}

// The native select remains the form value. Long lists open a searchable choice in place, like Android's ModelPick.
function accountModelHTML(name, label, select, count, tip = '') {
  if (count < 12) return `<label class="model-row"${tip}><span>${label}</span>${select}</label>`;
  return `<div class="model-row"${tip}>
    <label id="${name}-label" for="${name}-pick">${label}</label>
    ${select}
    <button id="${name}-pick" type="button" class="model-pick" aria-expanded="false" aria-controls="${name}-choices" aria-labelledby="${name}-label ${name}-value">
      <span id="${name}-value"></span><span class="bs-chev" aria-hidden="true">›</span>
    </button>
    <div id="${name}-choices" class="model-choices" role="group" aria-labelledby="${name}-label" hidden>
      <input class="pick-search" type="search" data-model-search placeholder="${esc(tr('Search models'))}" aria-label="${esc(tr('Search models'))}">
      <div class="provider-choices"></div>
      <div role="status" class="muted"></div>
    </div>
  </div>`;
}

function wireAccountModel(select) {
  const row = select.closest('.model-row');
  const pick = $('.model-pick', row);
  if (!pick) {
    // A native select hides the optgroup once closed. Keep identical names from different providers distinct.
    for (const option of select.options) if (modelInfo(option.value)?.provider) option.label = modelLabel(option.value);
    return;
  }
  select.hidden = true;
  const choices = $('.model-choices', row);
  const search = $('input', choices);
  const list = $('.provider-choices', choices);
  const status = $('[role=status]', choices);
  const display = () => {
    $('span', pick).textContent = select.value ? modelLabel(select.value) : select.options[0].textContent;
    pick.title = select.title || row.title;
    pick.setAttribute('aria-description', pick.title);
  };
  function filter() {
    // Keep dotted version numbers together so a search for 5.4 doesn't include 4.5.
    const terms = search.value.toLowerCase().split(/[\s_:/-]+/).filter(Boolean);
    let group;
    const results = [];
    for (const option of select.options) {
      const provider = option.parentElement.label || '';
      const words = `${provider} ${option.textContent} ${option.value}`.toLowerCase();
      if (!terms.every((word) => words.includes(word))) continue;
      if (provider && provider !== group) results.push(`<div class="model-group">${esc(provider)}</div>`);
      group = provider;
      results.push(`<button type="button" class="provider-option" tabindex="-1" data-index="${option.index}" aria-current="${option.selected}"${provider ? ` aria-label="${esc(provider + ' ' + option.textContent)}"` : ''}>${esc(option.textContent)}${option.selected ? ICON.copied : ''}</button>`);
    }
    list.innerHTML = results.join('');
    const first = $('button', list);
    if (first) first.tabIndex = 0;
    list.scrollTop = 0;
    status.textContent = results.length ? '' : tr('No models match your search.');
  }
  function close() {
    pick.setAttribute('aria-expanded', 'false');
    choices.hidden = true;
    list.replaceChildren();
    pick.focus();
  }
  pick.onclick = () => {
    if (!choices.hidden) return close();
    // At most one search open, even on a touch device that doesn't move focus to a tapped button.
    $('.model-pick[aria-expanded=true]', select.form)?.click();
    pick.setAttribute('aria-expanded', 'true');
    choices.hidden = false;
    search.value = '';
    filter();
    search.focus();
  };
  search.oninput = filter;
  list.onclick = (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    select.selectedIndex = Number(button.dataset.index);
    close();
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  choices.onkeydown = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    const buttons = [...list.querySelectorAll('button')];
    if (event.key === 'Enter') {
      if (event.target === search) { event.preventDefault(); if (buttons.length === 1) buttons[0].click(); }
      return;
    }
    event.preventDefault();
    const index = buttons.indexOf(event.target);
    if (event.key === 'ArrowDown') buttons[index + 1]?.focus();
    else (index < 0 ? buttons.at(-1) : buttons[index - 1] || search)?.focus();
  };
  list.addEventListener('focusin', (event) => {
    $('button[tabindex="0"]', list).tabIndex = -1;
    event.target.tabIndex = 0;
  });
  select.addEventListener('change', display);
  display();
}

function llmFieldsHTML(prefix, { model = '', effort = '' }) {
  const savedModel = model;
  model = shownModel(model);
  const models = state.models || [];
  const modelOpts = modelOptionsHTML(models, model, prefix === 'default' ? modelLabel() : modelInherit());
  const select = `<select name="${prefix}Model" data-saved-model="${esc(savedModel)}" data-shown-model="${esc(model)}">${modelOpts}</select>`;
  const effortOpts = [`<option value="" ${!effort ? 'selected' : ''}>${esc(effortInherit(prefix, model))}</option>`, ...(state.efforts || []).map((x) => `<option value="${esc(x.id)}" ${x.id === effort ? 'selected' : ''}>${esc(x.label)}</option>`)].join('');
  const effortSelect = `<select name="${prefix}Effort">${effortOpts}</select>`;
  if (prefix === 'default') return `
    <div data-llm="default">
      ${accountModelHTML('defaultModel', tr('Default model'), select, models.length)}
      <label class="model-row"><span>${tr('Reasoning level')}</span>${effortSelect}</label>
    </div>`;
  return `
    <div class="llm-fields" data-llm="${prefix}">
      <input class="pick-search" type="search" data-model-search placeholder="${esc(tr('Search models'))}" aria-label="${esc(tr('Search models'))}"${models.length < 12 ? ' hidden' : ''}>
      <div class="row">
        <label class="field">${tr('Model')}${select}</label>
        <label class="field">${tr('Reasoning level')}${effortSelect}</label>
      </div>
    </div>`;
}

// What a model and a reasoning level are like is no line under them (#635): it is each select's tooltip, and its
// description for a screen reader.
function wireLlmFields(form, prefix) {
  const m = form[`${prefix}Model`];
  const e = form[`${prefix}Effort`];
  const search = form.querySelector(`[data-llm="${prefix}"] [data-model-search]`);
  const describe = (el, text) => { el.title = text; el.setAttribute('aria-description', text); };
  // Every word of the search is in an option's name, its ID or its provider's name.
  const filter = () => {
    const terms = (search?.value || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    for (const option of m.options) {
      const words = `${option.textContent} ${option.value} ${option.parentElement?.label || ''}`.toLowerCase();
      option.hidden = !option.selected && !!option.value && !terms.every((term) => words.includes(term));
    }
    for (const group of m.querySelectorAll('optgroup')) group.hidden = ![...group.children].some((option) => !option.hidden);
  };
  const update = () => {
    const id = m.value;
    const info = state.models?.find((x) => x.id === id);
    // The model whose levels apply: the chosen one, or the one a bot and the Chief follow, the account default.
    const effective = id || (prefix !== 'default' ? state.settings?.defaultModel : '');
    const noEffort = !!effective && !takesEffort(effective);
    e.disabled = noEffort;
    const levels = projectKeyModel(effective) || isVibePlan(effective) || mistralKeyModel(effective) || googleModel(effective) || customResponsesModel(effective) ? [] : modelInfo(effective)?.efforts; // a provider's model: its own levels only
    e.closest('label').classList.toggle('hidden', noEffort && (prefix === 'default' || !!levels));
    for (const option of e.options) {
      option.disabled = option.hidden = !!levels && !!option.value && !levels.includes(option.value);
      if (option.disabled && option.selected) e.value = '';
    }
    e.options[0].textContent = effortInherit(prefix, id);
    const effort = state.efforts?.find((x) => x.id === e.value);
    describe(m, info?.note || '');
    describe(e, noEffort ? tr("{model} doesn't use reasoning levels.", { model: info?.label || id }) : effort?.note ? `${effort.label}: ${effort.note}` : '');
  };
  m.onchange = () => {
    delete m.dataset.shownModel;
    update();
  };
  e.onchange = update;
  update();
  if (prefix === 'default') {
    wireAccountModel(m);
    if (form.backgroundModel) wireAccountModel(form.backgroundModel);
  } else if (search) {
    search.oninput = filter;
    filter();
  }
}

function readLlmFields(form, prefix) {
  const select = form[`${prefix}Model`];
  const m = select.value;
  const model = m === select.dataset?.shownModel ? select.dataset.savedModel : m;
  return { model, effort: form[`${prefix}Effort`].disabled ? '' : form[`${prefix}Effort`].value };
}

// ---------- the rows of a settings screen ----------

// Every settings screen is one flat list of rows (#635): a label left, its value right and muted, a › where the row
// opens something, a switch where it is on or off. A blank gap parts two lists. What a row is about, when its label
// alone may not say it, is its tooltip and its description for a screen reader, never a line under it.
const CHEV = '<span class="bs-chev" aria-hidden="true">›</span>';
const tipAttrs = (tip) => (tip ? ` title="${esc(tip)}" aria-description="${esc(tip)}"` : '');

// A change on a settings screen saves by itself: "Saved" stands at the screen's top right for two seconds after it,
// in the panel's head for a chat's settings and its jobs, beside the title on Settings. A status, so a screen
// reader says it too. root: the screen's section.
function flashSaved(root) {
  const head = root.closest('#panel') ? $('#panel .panel-head') : $('.set-title', root);
  if (!head) return;
  let note = $('.saved-note', head);
  if (!note) {
    note = document.createElement('span');
    note.className = 'saved-note';
    note.setAttribute('role', 'status');
    head.insertBefore(note, $('.panel-close', head)); // left of the panel's close; at the end of Settings' title
  }
  note.textContent = tr('Saved');
  note.classList.add('on');
  clearTimeout(flashSaved.timer);
  flashSaved.timer = setTimeout(() => note.classList.remove('on'), 2000);
}

// ---------- settings ----------

// Under the model list's "Check for new models": only a check that failed says so. Where the list comes from is
// the button's tooltip.
function catalogLine() {
  const c = state.catalog || {};
  if (c.error) return `<span class="warn-text">${esc(c.error)}</span>`;
  return '';
}
function catalogTip() {
  const c = state.catalog || {};
  return c.source === 'docs' ? tr("Model list from Anthropic's docs, checked {ago}. Reasoning levels from your Claude Code.", { ago: ago(c.checkedAt) }) : tr('Built-in model list, not checked online yet.');
}

// The Chief's settings (its figure and name in its chat): its name, its model and reasoning, your rules for it, its
// previous chats. Its instructions and tools are botdot's.
function renderChiefSettings() {
  const root = $('#view-chiefsettings');
  if (root.dataset.ready) renderChatList();
  if (root.dataset.ready && !root.dataset.always) loadChiefAlways(root);
  if (!state.settings || root.dataset.ready) return;
  root.dataset.ready = '1';
  const s = state.settings;
  // One form for what PUT /settings takes (its fields are named chief…): the rules at the top, the model in its row.
  root.innerHTML = `
    <form id="chief-form" autocomplete="off">
      <div class="set-head">
        ${chiefFigure('lg')}
        <div class="set-name">${state.features.includes('chief-name')
          ? `<input type="text" id="chief-rename" maxlength="40" placeholder="${esc(tr('Chief of Staff'))}" autocomplete="off" aria-label="${esc(tr('Name'))}" value="${esc(chiefName() === CHIEF_ROLE ? '' : chiefName())}">`
          : `<b>${esc(chiefTitle())}</b>`}</div>
      </div>
      <label class="field">${tr('Your rules for it')}<textarea name="chiefRules" rows="4" maxlength="4000" placeholder="${esc(tr('e.g. Always ask me before creating a bot. Talk to me like a colleague: short and direct.'))}">${esc(s.chiefRules || '')}</textarea></label>
      <div class="set-list">
        <details class="bs-row bs-more" id="chief-model"${advanced() ? '' : ' hidden'}>
          <summary${tipAttrs(tr('What the Chief uses to plan, create and manage your bots.'))}><b>${tr('Model')}</b><span class="bs-val" data-llm-val>${esc(llmValue(s.chiefModel, s.chiefEffort))}</span>${CHEV}</summary>
          <div class="bs-body">${llmFieldsHTML('chief', { model: s.chiefModel, effort: s.chiefEffort })}</div>
        </details>
        <div class="bs-row" id="chief-skills"${tipAttrs(tr('From your library, beside its own. Only you change them.'))}>
          <div class="grow"><b>${tr('Skills')}</b><div id="chief-skill-picks"><span class="faint">${tr('Loading…')}</span></div></div>${CHEV}
        </div>
        <div class="bs-row hidden" id="chief-always"${tipAttrs(tr('What you said to always allow on its cards. Revoke one and it asks you again.'))}>
          <div class="grow"><b>${tr('Always approved')}</b><div id="chief-always-picks"></div></div>${CHEV}
        </div>${state.features.includes('chief-jobs') ? `
        <details class="bs-row bs-more" id="chief-jobs">
          <summary${tipAttrs(tr('It looks things up on a schedule and tells you here; it changes nothing. Easiest: ask it, e.g. "every weekday at 8 tell me what\'s new on Hacker News".'))}><b>${tr('Jobs')}</b><span class="bs-val" id="chief-jobs-val"></span>${CHEV}</summary>
          <div class="bs-body" id="chief-job-list"><span class="faint">${tr('Loading…')}</span></div>
        </details>` : ''}${typeof Pages !== 'undefined' && Pages.showsChief() ? `
        <details class="bs-row bs-more" id="chief-pages">
          <summary${tipAttrs(tr('Reports, memos and overviews it made for you. Open one to keep it up to date.'))}><b>${tr('Pages')}</b><span class="bs-val" id="chief-pages-val"></span>${CHEV}</summary>
          <div class="bs-body pg-list" id="chief-page-list"><span class="faint">${tr('Loading…')}</span></div>
        </details>` : ''}${state.features.includes('chief-files') ? `
        <button type="button" class="bs-row bs-link" id="chief-files" data-chief-files><b>${tr('Files')}</b>${CHEV}</button>` : ''}
        <details class="bs-row bs-more" id="chief-chats-row">
          <summary><b>${tr('Previous chats')}</b>${CHEV}</summary>
          <div class="bs-body settings-links" id="chief-chats"></div>
        </details>
      </div>
    </form>`;
  renderChatList();
  drawChiefSkills(root);
  loadChiefAlways(root);
  if ($('#chief-page-list', root)) Pages.drawList({ id: Pages.CHIEF, name: chiefTitle() }, $('#chief-page-list', root), $('#chief-pages-val', root)); // public/pages.js (#384)
  drawChiefFiles(root);
  drawChiefJobs();
  const rename = $('#chief-rename', root);
  if (rename) rename.onchange = () => renameChief(rename);
  const form = $('#chief-form', root);
  wireLlmFields(form, 'chief');
  form.onsubmit = (e) => e.preventDefault();
  // Only the fields PUT /settings takes: the switches and picks in the rows save on their own.
  form.onchange = async (e) => {
    if (!String(e.target.name || '').startsWith('chief')) return;
    const c = readLlmFields(form, 'chief');
    try {
      const r = await api('/settings', { method: 'PUT', body: { chiefModel: c.model, chiefEffort: c.effort, chiefRules: form.chiefRules.value } });
      state.settings = r.settings;
      $('[data-llm-val]', root).textContent = llmValue(r.settings.chiefModel, r.settings.chiefEffort);
      flashSaved(root);
    } catch (err) { toast(err.message, true); }
  };
}

// The Chief's lasting grants, "Always allow" on its cards (#381): the actions in connected apps (ADR 047) and the
// types of change after the web (ADR 055), from a server that has each. Asked again each time its settings open
// (the Chief may have removed one by chat, a card may have added one); hidden while there is none. app.js
// clears root.dataset.always while they are closed.
const CHIEF_ALWAYS = [
  { feature: 'chief-connectors', path: '/chief/connector-actions', key: 'action', desc: tr('In a connected app, with any details.'),
    list: (r) => (r.grants || (r.actions || []).map((action) => ({ action, label: action }))).map((g) => ({ id: g.action, label: g.label })) },
  { feature: 'more-always', path: '/chief/after-web', key: 'type', desc: tr('Also after it read the web in a chat.'),
    list: (r) => (r.types || []).map((t) => ({ id: t.type, label: I18n.upper(t.label[0]) + t.label.slice(1) })) },
];
async function loadChiefAlways(root) {
  root.dataset.always = '1';
  const row = $('#chief-always', root);
  const kinds = CHIEF_ALWAYS.filter((k) => state.features.includes(k.feature));
  const lists = await Promise.all(kinds.map((k) => api(k.path).then(k.list).catch(() => [])));
  const items = kinds.flatMap((k, i) => lists[i].map((x) => ({ ...x, id: `${k.path} ${x.id}`, desc: k.desc })));
  row.classList.toggle('hidden', !items.length);
  if (!items.length) return;
  const on = new Set(items.map((x) => x.id));
  foldPicker($('#chief-always-picks', root), items, on, () => {}, {
    action: { label: tr('Revoke'), run: async (id) => {
      const k = CHIEF_ALWAYS.find((x) => id.startsWith(`${x.path} `));
      try { await api(k.path, { method: 'DELETE', body: { [k.key]: id.slice(k.path.length + 1) } }); } catch (e) { toast(e.message, true); return false; }
      toast(tr('Revoked: it asks you again'));
      if (on.size <= 1) row.classList.add('hidden');
      return true;
    } },
  });
}

// Its files and workspace (#383): the Files view (#603, files.js), as a bot's.
const chiefAsBot = () => ({ id: '_chief', name: chiefTitle(), base: '/chief', computer: 'none' });
function drawChiefFiles(root) {
  const link = $('[data-chief-files]', root);
  if (link) link.onclick = () => Files.open(chiefAsBot());
}

// Renames the Chief from its settings, as a bot is renamed (#379): empty gives back the role's own name. The feed's
// chief_name redraws the other places too; a refused name (a bot's, too long) puts the field back.
async function renameChief(field) {
  try {
    const { name } = await api('/settings/chief-name', { method: 'PUT', body: { name: field.value.trim() } });
    if (takeChiefName(name)) { renderContacts(); drawChiefName(); drawPanelHead(); }
    field.value = chiefName() === CHIEF_ROLE ? '' : chiefName();
    flashSaved($('#view-chiefsettings'));
  } catch (err) {
    field.value = chiefName() === CHIEF_ROLE ? '' : chiefName();
    toast(err.message, true);
  }
}

// Its own jobs (#408): each with when it runs, a switch and Remove. Drawn again from the feed's chief_jobs, which
// carries the whole list, or read from the server.
async function drawChiefJobs(jobs = null) {
  const box = $('#chief-job-list');
  if (!box) return;
  try { jobs ||= (await api('/chief/jobs')).jobs; } catch { box.innerHTML = `<span class="faint">${tr("Couldn't load its jobs.")}</span>`; return; }
  box.innerHTML = jobs.length ? jobs.map((j) => `
      <div class="bs-row" data-chief-job="${esc(j.id)}">
        <div class="grow"><b>${esc(j.name)}</b><span class="bs-val">${esc(j.when)}${j.on ? '' : ` · ${tr('paused')}`}</span>${j.last?.text ? `<div class="faint">${esc(j.last.text)}</div>` : ''}<div class="faint">${esc(j.task.length > 160 ? `${j.task.slice(0, 160)}…` : j.task)}</div>
          <button type="button" class="link-btn danger-text" data-chief-job-remove>${tr('Remove')}</button></div>
        <label class="switch"><input type="checkbox" data-chief-job-on ${j.on ? 'checked' : ''} aria-label="${esc(tr('{name} on', { name: j.name }))}"><span></span></label>
      </div>`).join('') : `<div class="faint">${tr('None yet.')}</div>`;
  const count = $('#chief-jobs-val');
  if (count) count.textContent = jobs.length ? String(jobs.length) : '';
  $$('[data-chief-job]', box).forEach((row) => {
    const id = row.dataset.chiefJob;
    $('[data-chief-job-on]', row).onchange = (e) => api(`/chief/jobs/${encodeURIComponent(id)}`, { method: 'PUT', body: { on: e.target.checked } })
      .then(() => flashSaved($('#view-chiefsettings'))).catch((err) => { toast(err.message, true); drawChiefJobs(); });
    $('[data-chief-job-remove]', row).onclick = () => api(`/chief/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' })
      .then(() => { toast(tr('Removed.')); drawChiefJobs(); }).catch((err) => toast(err.message, true));
  });
}

// The library skills you gave the Chief (settings.chiefSkills): ticked as a bot's are in its settings, saved at once.
function drawChiefSkills(root) {
  const box = $('#chief-skill-picks', root);
  api('/skills').then(({ library }) => {
    const has = new Set(state.settings.chiefSkills || []);
    const items = [...library.filter((k) => has.has(k.name)), ...library.filter((k) => !has.has(k.name))]
      .map((k) => ({ id: k.name, label: k.name, desc: k.description, more: skillMoreHTML(k) }));
    foldPicker(box, items, has, async () => {
      try {
        const r = await api('/settings', { method: 'PUT', body: { chiefSkills: [...has] } });
        state.settings = r.settings;
        flashSaved($('#view-chiefsettings'));
      } catch (err) { toast(err.message, true); }
    }, { empty: tr('No skills in your library yet.') });
  }).catch(() => { box.innerHTML = `<span class="faint">${tr("Couldn't load skills.")}</span>`; });
}

// The pages that open from Settings. They are its first rows; Pages is every bot's pages (#361); Storage what the
// account's files take on the disk (storage.js).
const SETTINGS_PAGES = [['runs', tr('Activity')], ['skills', tr('Skills')], ['pages', tr('Pages')], ['connectors', tr('Apps')], ['vault', tr('Passwords')], ['storage', tr('Storage')]];

// The rows to the pages above. Drawn again on every refresh, also while the rows below keep their edits, so that
// Activity always shows the tasks running now.
function drawSettingsLinks(root) {
  const box = $('#settings-links', root);
  if (!box) return;
  const running = runningTasks();
  box.innerHTML = SETTINGS_PAGES.filter(([view]) => (view !== 'pages' || (typeof Pages !== 'undefined' && Pages.showsAll())) && (view !== 'storage' || (state.features || []).includes('storage'))).map(([view, label]) => `
      <button type="button" class="bs-row bs-link" data-go="${view}"><b>${label}</b>${view === 'runs' && running ? `<span class="bs-val">${trn(running, '{n} running', '{n} running')}</span>` : ''}${CHEV}</button>`).join('');
  $$('[data-go]', box).forEach((b) => (b.onclick = () => setView(b.dataset.go)));
}

// The background model (ADR 357): the model of botdot's short background calls, the one asked when Jev isn't chosen
// or doesn't answer. Every model the pickers offer but Google's (a short call never runs on the Antigravity CLI);
// "Automatic choice" first, what the server did before. A server without `background-model` gets no row.
function backgroundModelHTML() {
  if (!(state.features || []).includes('background-model')) return '';
  const chosen = shownModel(state.settings?.backgroundModel || '');
  const models = (state.models || []).filter((x) => x.provider !== 'agy-google' && !agyModel(x.id));
  const options = modelOptionsHTML(models, chosen, tr('Automatic choice'));
  const tip = tipAttrs(tr("The model of botdot's short background calls, such as who answers in a group. Used when Jev isn't chosen or doesn't answer."));
  return `<div data-background-model>${accountModelHTML('backgroundModel', tr('Background model'), `<select name="backgroundModel">${options}</select>`, models.length, tip)}</div>`;
}

function redrawDefaultModel(root) {
  const form = $('#settings-form', root);
  if (!form) return;
  // Opening Models can start discovery. Keep a search the owner started while the list was in flight.
  const active = $('.model-choices:focus-within', form);
  const { defaultModel: model, defaultEffort: effort } = state.settings;
  $('[data-llm="default"]', form).outerHTML = llmFieldsHTML('default', { model, effort });
  $('[data-llm-val]', root).textContent = llmSummary(model, effort);
  const helper = $('[data-background-model]', form);
  if (helper) helper.outerHTML = backgroundModelHTML();
  wireLlmFields(form, 'default');
  if (active) {
    const pick = $(`[aria-controls="${active.id}"]`, form);
    if (pick) {
      pick.click();
      const search = $(`#${active.id} input`, form);
      search.value = $('input', active).value;
      search.dispatchEvent(new Event('input'));
    }
  }
  updateBotModels(root);
}

function updateBotModels(root) {
  const box = $('#model-bots', root);
  if (!box) return;
  const custom = state.bots.filter((b) => b.model || b.effort);
  const title = tr('Bots with their own model or level');
  const rows = custom.map((b) => `<button type="button" class="settings-bot" data-edit-bot="${esc(b.id)}"><span>${botLabel(b)}</span><span class="muted">${esc(botModelSummary(b))}</span>${CHEV}</button>`).join('');
  if (box.dataset.rows === rows) return;
  const open = $('details', box)?.open;
  box.dataset.rows = rows;
  box.innerHTML = custom.length ? `<details class="bs-row bs-more">
    <summary><b>${title}</b><span class="bs-val">${custom.length}</span>${CHEV}</summary>
    <div class="bs-body">${rows}</div>
  </details>` : `<div class="bs-row"${tipAttrs(tr('Every bot uses the default. Change a bot in its settings.'))}><b>${title}</b><span class="bs-val">${tr('None')}</span></div>`;
  if (open && custom.length) $('details', box).open = true;
  $$('[data-edit-bot]', box).forEach((b) => (b.onclick = () => setView('botsettings', b.dataset.editBot)));
}

// Settings: the pages it opens, then the account's own settings, a row each; a row with more to it opens under it.
function renderSettings() {
  const root = $('#view-settings');
  if (!state.settings) { root.innerHTML = `<div class="empty">${tr('Loading…')}</div>`; return; }
  const showModel = advanced() || state.openProviderSettings;
  const existing = $('#settings-model', root);
  if (existing && showModel === !!$('#settings-form', existing)) {
    updateBotModels(root);
    return drawSettingsLinks(root); // don't wipe unsaved edits on refresh
  }
  const s = state.settings;
  const discovers = state.features.includes('provider-model-catalog');
  const chatgpt = state.features.includes('chatgpt-plan');
  const project = state.features.includes('openai-project-key');
  root.innerHTML = `
    <div class="section-head set-title">${BACK_BTN}<h1>${tr('Settings')}</h1><span class="saved-note" role="status"></span></div>
    <div class="set-list" id="settings-links"></div>
    <div class="set-list">
      <details class="bs-row bs-more" id="settings-model"${state.openProviderSettings ? ' open' : ''}>
        <summary${tipAttrs(tr('The model and reasoning level of every bot without a choice of its own.'))}><b>${tr('Models')}</b><span class="bs-val" data-llm-val>${showModel ? esc(llmSummary(s.defaultModel, s.defaultEffort)) : ''}</span>${CHEV}</summary>
        <div class="bs-body model-settings">
          ${showModel ? `<form id="settings-form" autocomplete="off" aria-labelledby="selected-models">
            <div class="model-heading">
              <h2 id="selected-models">${tr('Selected models')}</h2>
              <button type="button" class="link-btn" id="refresh-models">${ICON.refresh}${discovers ? tr('Refresh model list') : tr('Refresh reasoning levels')}</button>
            </div>
            <span data-model-status role="status">${catalogLine()}</span>
            ${llmFieldsHTML('default', { model: s.defaultModel, effort: s.defaultEffort })}
            ${backgroundModelHTML()}
          </form>
          <div id="model-bots"></div>` : ''}
          <section class="model-accounts" aria-labelledby="model-accounts">
            <h2 id="model-accounts"${showModel ? '' : ' hidden'}>${tr('Accounts and keys')}</h2>
            <details class="bs-row bs-more" id="claude-card">
              <summary><b>Claude</b>${CHEV}</summary><div class="bs-body connection-settings" data-claude-connection role="status">${tr('Checking…')}</div>
            </details>
            ${chatgpt || project ? `<details class="bs-row bs-more" id="chatgpt-connections"${project ? '' : ' hidden'}>
              <summary><b>ChatGPT</b>${CHEV}</summary>
              <div class="bs-body connection-settings">
                ${chatgpt ? '<div id="chatgpt-settings" hidden></div>' : ''}
                ${project ? `<details class="bs-row bs-more" id="openai-project-key"><summary><b>${tr('OpenAI project key')}</b><span class="bs-val">${tr('Checking…')}</span>${CHEV}</summary><div class="bs-body" data-openai-project-key></div></details>` : ''}
              </div>
            </details>` : ''}
            ${state.features.includes('vibe-plan') ? `<details class="bs-row bs-more" id="vibe-plan"><summary><b>Mistral Vibe</b><span class="bs-val">${tr('Checking…')}</span>${CHEV}</summary><div class="bs-body" data-vibe-plan></div></details>` : ''}
            ${state.features.includes('mistral-api-key') ? `<details class="bs-row bs-more" id="mistral-api-key"><summary><b>Mistral</b><span class="bs-val">${tr('Checking…')}</span>${CHEV}</summary><div class="bs-body" data-mistral-api-key></div></details>` : ''}
            ${state.features.includes('agy-google') ? `<details class="bs-row bs-more" id="google-sign-in"><summary><b>Google</b><span class="bs-val">${tr('Checking…')}</span>${CHEV}</summary><div class="bs-body" data-google-sign-in></div></details>` : ''}
            <details class="bs-row bs-more" id="model-providers" hidden${state.openProviderSettings ? ' open' : ''}>
              <summary><b>${tr('Providers')}</b><span class="bs-val"></span>${CHEV}</summary><div class="bs-body"></div>
            </details>
            ${state.features.includes('custom-responses') ? `<details class="bs-row bs-more" id="custom-responses"><summary><b>${customConnectionsTitle()}</b>${CHEV}</summary><div class="bs-body" data-custom-responses role="status">${tr('Checking…')}</div></details>` : ''}
            ${state.features.includes('voice-conversation') ? `<details class="bs-row bs-more" id="voice-card"><summary><b>${tr('Voice conversation')}</b><span class="bs-val"></span>${CHEV}</summary><div class="bs-body" data-voice-settings role="status">${tr('Checking…')}</div></details>` : ''}
          </section>
        </div>
      </details>
      ${advanced() && typeof Proxies !== 'undefined' ? Proxies.rowHTML() : ''}
      ${computerRowHTML()}
      ${state.features.includes('token-usage') ? '<details class="bs-row bs-more" id="usage-card"></details>' : ''}
      <label class="bs-row"><b>${tr('Appearance')}</b><select id="settings-theme" aria-label="${esc(tr('Appearance'))}">${themeChoices().map(([id, name]) => `<option value="${id}"${id === Theme.choice ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select></label>
      <label class="bs-row"><b>${tr('Language')}</b><select id="settings-language" aria-label="${esc(tr('Language'))}">${languageChoices(state.languages).map(([id, name]) => `<option value="${esc(id)}"${id === (s.language || 'en') ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select></label>
      ${pushCardHTML()}
      <div class="bs-group" id="install-card" hidden></div>
      <details class="bs-row bs-more" id="backups-card">
        <summary><b>${tr('Backups')}</b><span class="bs-val">${tr('Checking…')}</span>${CHEV}</summary>
      </details>
      <details class="bs-row bs-more" id="update-card" hidden></details>
      ${state.features.includes('advanced') ? `<label class="bs-row"><b>${tr('Advanced')}</b><span class="switch"><input type="checkbox" id="settings-advanced"${advanced() ? ' checked' : ''} aria-label="${esc(tr('Advanced'))}"><span></span></span></label>` : ''}
      ${versionRowHTML()}
      ${subscriptionRowHTML()}
      ${feedbackAnswerRowHTML()}
      ${signOutCardHTML()}
      ${deleteCardHTML()}
    </div>`;
  const planSettings = $('#chatgpt-settings', root);
  loadClaudeCard().then(() => { if (planSettings?.isConnected) loadChatgptSettings(); });
  if ($('#voice-card', root)) loadVoiceCard();
  wireAdvanced(root);
  async function reloadModelChoices() {
    const cfg = await api('/settings').catch(() => null);
    if (!cfg) return;
    Object.assign(state, { settings: cfg.settings, models: cfg.models, efforts: cfg.efforts, providers: cfg.providers, catalog: cfg.catalog });
    redrawDefaultModel(root);
  }
  const responses = $('#custom-responses', root);
  if (responses) responses.addEventListener('toggle', async () => {
    const area = $('[data-custom-responses]', responses);
    if (!responses.open || $('form', area)) return;
    try {
      const { connections } = await api(CUSTOM_RESPONSES_PATH);
      if (!responses.open || $('form', area)) return;
      area.removeAttribute('role');
      wireCustomResponses(area, connections, reloadModelChoices);
    } catch (error) { area.textContent = error.message; }
  });
  const projectKey = $('#openai-project-key', root);
  if (projectKey) {
    const label = $('.bs-val', projectKey);
    api(PROJECT_KEY_PATH).then((status) => {
      label.textContent = projectKeyLine(status);
      wireOpenAIProjectKey(projectKey, status, async (changed) => {
        label.textContent = projectKeyLine(changed);
        await reloadModelChoices();
      });
    }).catch((e) => { label.textContent = e.message; });
  }
  const googleCard = $('#google-sign-in', root);
  if (googleCard) {
    const label = $('.bs-val', googleCard);
    api(GOOGLE_PATH).then((status) => {
      label.textContent = googleLine(status);
      wireGoogleSignIn($('[data-google-sign-in]', googleCard), status, async (changed) => {
        label.textContent = googleLine(changed);
        await reloadModelChoices();
      });
    }).catch((error) => { label.textContent = error.message; });
  }
  const vibeCard = $('#vibe-plan', root);
  if (vibeCard) {
    const label = $('.bs-val', vibeCard);
    api(VIBE_PLAN_PATH).then(status => {
      label.textContent = vibeLine(status);
      wireVibePlan($('[data-vibe-plan]', vibeCard), status, async changed => {
        label.textContent = vibeLine(changed);
        await reloadModelChoices();
      });
    }).catch(error => { label.textContent = error.message; });
  }
  const mistralKey = $('#mistral-api-key', root);
  if (mistralKey) {
    const label = $('.bs-val', mistralKey);
    api(MISTRAL_KEY_PATH).then(status => {
      label.textContent = projectKeyLine(status);
      wireMistralKey(mistralKey, status, async (changed) => {
        label.textContent = projectKeyLine(changed);
        await reloadModelChoices();
      });
    }).catch(error => { label.textContent = error.message; });
  }
  drawInstallCard();
  loadUpdateCard();
  wirePushCard(root);
  const signOutHereButton = $('#sign-out-here', root);
  if (signOutHereButton) signOutHereButton.onclick = signOutHere;
  const signOut = $('#sign-out-everywhere', root);
  if (signOut) signOut.onclick = signOutEverywhere;
  loadDeleteCard(root);
  drawSettingsLinks(root);
  loadBackupsCard();
  loadComputerPlace(root);
  loadComputerCard(root);
  if (typeof Proxies !== 'undefined') Proxies.wireSettings(root); // public/proxies.js (ADR 171)
  if ($('#usage-card', root) && typeof Usage !== 'undefined') Usage.open($('#usage-card', root)); // public/usage.js (#301)
  wireLanguage(root);
  wireTheme(root);
  const form = $('#settings-form', root);
  if (!form) return;
  const section = $('#settings-model', root);
  const refresh = $('#refresh-models', form);
  const status = $('[data-model-status]', form);
  wireLlmFields(form, 'default');
  // The lists of Claude and of every connected provider, read again: the server asks each, and one that fails keeps its last.
  async function refreshModels() {
    if (refresh.disabled) return;
    refresh.disabled = true;
    status.textContent = tr('Loading models…');
    try {
      const r = await api(`/settings/refresh-models${discovers ? '?catalog' : ''}`, { method: 'POST' });
      if (!form.isConnected) return;
      Object.assign(state, { models: r.models, efforts: r.efforts, catalog: r.catalog, providers: r.providers });
      redrawDefaultModel(root);
      status.textContent = r.catalog?.error || '';
    } catch (err) { status.textContent = err.message; }
    finally { refresh.disabled = false; }
  }
  if (refresh) refresh.onclick = refreshModels;
  if (discovers && (state.providers?.length || state.catalog?.source === 'anthropic-key') && refresh) {
    section.addEventListener('toggle', () => { if (section.open) refreshModels(); });
    if (section.open) refreshModels();
  }
  updateBotModels(root);
  // Saves by itself, like a bot's settings.
  form.onsubmit = (e) => e.preventDefault();
  form.onchange = async (event) => {
    if (event.target.matches?.('[data-model-search]')) return;
    if (event.target.name === 'backgroundModel') {
      try {
        state.settings = (await api('/settings', { method: 'PUT', body: { backgroundModel: event.target.value } })).settings;
        flashSaved(root);
      } catch (err) { toast(err.message, true); redrawDefaultModel(root); }
      return;
    }
    const d = readLlmFields(form, 'default');
    try {
      const r = await api('/settings', { method: 'PUT', body: { defaultModel: d.model, defaultEffort: d.effort } });
      state.settings = r.settings;
      $('[data-llm-val]', root).textContent = llmSummary(r.settings.defaultModel, r.settings.defaultEffort);
      updateBotModels(root);
      flashSaved(root);
    } catch (err) { toast(err.message, true); redrawDefaultModel(root); }
  };
}

// Advanced (ADR 205): saved by itself; every screen draws again with the technical rows shown or hidden.
function wireAdvanced(root) {
  const sw = $('#settings-advanced', root);
  if (!sw) return;
  sw.onchange = async () => {
    sw.disabled = true;
    try {
      state.settings = (await api('/settings', { method: 'PUT', body: { advanced: sw.checked } })).settings;
      root.innerHTML = '';
      renderSettings();
      flashSaved(root);
      render();
    } catch (err) { toast(err.message, true); sw.checked = advanced(); sw.disabled = false; }
  };
}

// The page's look on this device (#1867, theme.js): System, Light or Dark. Kept in this browser alone, so it is no setting
// of the account and needs no server feature; the page changes at once, with no reload.
function themeChoices() {
  return [['system', tr('System')], ['light', tr('Light')], ['dark', tr('Dark')]];
}
function wireTheme(root) {
  const pick = $('#settings-theme', root);
  if (!pick) return;
  pick.onchange = () => {
    Theme.set(pick.value);
    pick.value = Theme.choice;
    flashSaved(root);
  };
}

// The interface's language (#645, ADR 108): saved by itself; the page then loads again in it. A language's own name
// is never translated. The languages are the server's (ADR 280): `languages` of GET /api/settings, else the ones
// kept with the dictionary; the page's own is always among them.
function languageChoices(fromServer) {
  const list = (Array.isArray(fromServer) && fromServer.length ? fromServer : I18n.languages).filter((l) => l && typeof l.code === 'string');
  const out = list.map((l) => [l.code, typeof l.name === 'string' && l.name ? l.name : l.code]);
  return out.some(([id]) => id === I18n.language) ? out : [...out, [I18n.language, I18n.language]];
}
function wireLanguage(root) {
  const pick = $('#settings-language', root);
  if (!pick) return;
  if (!state.features.includes('language')) { pick.closest('.bs-row').hidden = true; return; }
  pick.onchange = async () => {
    const to = pick.value;
    pick.disabled = true;
    try {
      state.settings = (await api('/settings', { method: 'PUT', body: { language: to } })).settings;
      flashSaved(root);
      await I18n.sync(api, state.features);
    } catch (err) { toast(err.message, true); pick.value = state.settings.language || 'en'; }
    pick.disabled = false;
  };
}

// Where the account's computer is (#579) and, on its Boat PC on boat.dev, its size: the admin chooses both,
// on the admin page (ADR 146, ADR 163), so here they are a row's value, shown only while the computer is there. With
// Advanced on, a server that knows the account's own boat.dev key (`boat-own-key`, ADR 263) draws a Computer section
// instead, where the key is added, replaced or removed and, while the account pays with it, the owner chooses both.
const ownKeyShown = () => state.features.includes('boat-own-key') && advanced();
const ownPcShown = () => state.features.includes('own-pc') && advanced();
const computerRowHTML = () => (ownKeyShown() || ownPcShown()
  ? `<details class="bs-row bs-more" id="computer-card"><summary><b>${tr('Computer')}</b><span class="bs-val" id="computer-place-val"></span>${CHEV}</summary><div class="bs-body" id="computer-body"><div id="computer-keys">${ownKeyShown() ? `<span class="faint">${tr('Loading…')}</span>` : ''}</div><div id="own-pc"></div></div></details>`
  : state.features.includes('boat-size') && state.status?.boat ? `<div class="bs-row" id="boat-size-card" hidden><b>${tr('Computer')}</b><span class="bs-val" id="computer-place-val"></span></div>` : '');
const boatSizeLabel = (id) => id.charAt(0).toUpperCase() + id.slice(1);
const COMPUTER_PLACES = { linux: tr('This machine'), boat: tr('Boat PC'), own: tr('Own PC') };
// What boat.dev said of the account's key, in a few words.
const KEY_STATE = {
  ok: tr('Works'),
  refused: tr('boat.dev refuses it'),
  billing: tr('boat.dev wants a plan or a payment method first'),
  unreachable: tr("boat.dev can't be reached"),
};
// A size as the owner reads it: its CPUs and memory, never a price (AGENTS.md rule 5).
const sizeName = (z) => `${boatSizeLabel(z.id)} · ${tr('{cpus} CPUs · {memory} GB', { cpus: z.cpus, memory: z.memoryGB })}`;
async function loadComputerCard(root) {
  const card = $('#computer-card', root);
  if (!card) return;
  const body = $('#computer-keys', root);
  const val = $('#computer-place-val', root);
  if (ownPcShown()) ownPcSection(root);
  if (!ownKeyShown()) return;
  const paint = async () => {
    let key;
    try { key = await api('/settings/boat-key'); } catch (e) { body.textContent = e.message; return; }
    let where = null;
    let sizes = null;
    if (state.status?.boat && state.features.includes('account-computer')) {
      try { where = await api('/settings/computer'); } catch { /* the key row alone */ }
      if (where?.ownKey && where.place === 'boat') { try { sizes = await api('/settings/boat-size'); } catch { /* no size */ } }
    }
    val.textContent = where?.place ? [COMPUTER_PLACES[where.place], sizes ? boatSizeLabel(sizes.size) : ''].filter(Boolean).join(' · ') : '';
    body.innerHTML = `
      <div class="bs-row"><b>${tr('boat.dev key')}</b><span class="bs-val${key.set && key.check && key.check !== 'ok' ? ' bs-warn' : ''}" id="bk-state">${key.set ? esc([tr('Set'), KEY_STATE[key.check]].filter(Boolean).join(' · ')) : tr('Not set')}</span></div>
      <form id="bk-form" class="bs-row key-row" autocomplete="off"><input type="password" name="key" placeholder="${esc(key.set ? tr('New boat.dev key') : tr('boat.dev key'))}" aria-label="${esc(tr('boat.dev key'))}" spellcheck="false" required><button class="btn primary">${tr('Save')}</button>${key.set ? `<button type="button" class="btn sm danger" id="bk-remove">${tr('Remove')}</button>` : ''}</form>
      <p class="faint" id="bk-note" role="status">${key.set ? '' : tr('With your own key boat.dev bills you directly for the Boat PC, and you choose where the account\'s computer is.')}</p>
      ${key.set && where && !where.ownPc ? `<label class="bs-row"><b>${tr('Where')}</b><select id="cp-place" aria-label="${esc(tr('Where'))}">${Object.entries(COMPUTER_PLACES).filter(([v]) => v !== 'own').map(([v, n]) => `<option value="${v}"${v === where.place ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : ''}
      ${sizes ? `<label class="bs-row"><b>${tr('Size')}</b><select id="cp-size" aria-label="${esc(tr('Size'))}">${sizes.sizes.filter((z) => z.available || z.id === sizes.size).map((z) => `<option value="${z.id}"${z.id === sizes.size ? ' selected' : ''}>${esc(sizeName(z))}</option>`).join('')}</select></label>` : ''}`;
    const note = (text, bad = false) => { const n = $('#bk-note', root); n.textContent = text; n.classList.toggle('danger-text', bad); };
    $('#bk-form', root).onsubmit = async (e) => {
      e.preventDefault();
      const input = e.target.key;
      const go = e.target.querySelector('.btn.primary');
      go.disabled = true;
      try { await api('/settings/boat-key', { method: 'PUT', body: { key: input.value } }); input.value = ''; toast(tr('Saved')); state.status = { ...state.status, boat: true }; await paint(); refresh(); } catch (err) { note(err.message, true); } finally { go.disabled = false; }
    };
    const remove = $('#bk-remove', root);
    if (remove) remove.onclick = async () => {
      // What it made at boat.dev goes first, or stays there (ADR 263): the owner says which.
      let how = null;
      if (key.machines) {
        const text = key.machineKey
          ? tr("Remove your boat.dev key? Your bots then go on with the admin's key on the Boat PC.\n\nIt made {n} on boat.dev: they can be deleted with their files, or kept there.", { n: trn(key.machines, '{n} machine', '{n} machines') })
          : tr('Remove your boat.dev key? Your bots then work on this machine.\n\nIt made {n} on boat.dev: they can be deleted with their files, or kept there.', { n: trn(key.machines, '{n} machine', '{n} machines') });
        const a = await askWhich(text, tr('Delete its machines on boat.dev'), tr('Keep them'));
        if (!a) return;
        how = a === 'yes' ? 'delete' : 'keep';
      } else if (!(await askFirst(key.machineKey ? tr("Remove your boat.dev key? Your bots then go on with the admin's key on the Boat PC.") : tr('Remove your boat.dev key? Your bots then work on this machine.'), tr('Remove')))) return;
      remove.disabled = true;
      try { await api(`/settings/boat-key${how ? `?machines=${how}` : ''}`, { method: 'DELETE' }); toast(tr('Removed')); await paint(); refresh(); } catch (err) { note(err.message, true); remove.disabled = false; }
    };
    const place = $('#cp-place', root);
    if (place) place.onchange = async () => {
      const to = place.value;
      place.value = where.place;
      let moveFiles = false;
      if (state.bots.some((b) => b.computer === 'linux' || b.computer === 'boat')) {
        const copy = await askMovePlace(to);
        if (copy === null) return;
        moveFiles = copy;
      }
      place.disabled = true;
      try { await api('/settings/computer', { method: 'PUT', body: { place: to, moveFiles } }); toast(tr('Saved')); await paint(); refresh(); } catch (err) { toast(err.message, true); place.disabled = false; }
    };
    const size = $('#cp-size', root);
    if (size) size.onchange = async () => {
      size.disabled = true;
      try { await api('/settings/boat-size', { method: 'PUT', body: { size: size.value } }); toast(tr('Saved')); } catch (err) { toast(err.message, true); size.value = sizes.size; }
      size.disabled = false;
    };
  };
  card.addEventListener('toggle', () => { if (card.open && !card.dataset.drawn) { card.dataset.drawn = '1'; paint(); } });
  // The row's value is known without opening it.
  api('/settings/computer').then((w) => { if (w?.place && state.status?.boat) val.textContent = COMPUTER_PLACES[w.place] || ''; }, () => {});
}
// ---------- the account's own PC (#2122, ADR 330) ----------

// Under Computer with Advanced on: a PC of the owner's, linked with one pasted line. "Use another PC" first says what it
// means (the bots will be root there), then shows the line with its copy button, the script to read and its ten minutes,
// and waits: the section turns to Connected with the PC's name, CPUs and memory by itself, and stays as Connected, or Away
// since a time, with Remove. A botdot that only this computer reaches shows no line, as the phone's upload has none (ADR 165).
const OWN_PC_POLL_MS = 3000;
function ownPcSection(root) {
  const box = $('#own-pc', root);
  if (!box) return;
  let step = 'idle'; // idle, explain (what it means), line (the line, waiting for the PC)
  let line = null; // { line, scriptUrl, expires }
  let drawn = '';
  let pc = null;
  let where = null; // where the account's computer is, once a PC is linked: { place, ownKey, ownPc }
  const left = () => (line ? Math.max(0, Date.parse(line.expires) - Date.now()) : 0);
  const clock = () => {
    const el = $('#opc-left', box);
    if (!el) return;
    const s = Math.ceil(left() / 1000);
    el.textContent = s > 0 ? tr('Expires in {time}', { time: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }) : tr('This line has expired.');
  };
  const facts = (p) => [p.name, p.cpus && p.memory ? tr('{cpus} CPUs · {memory} GB', { cpus: p.cpus, memory: Math.max(1, Math.round(p.memory / 1024 ** 3)) }) : ''].filter(Boolean).join(' · ');
  const note = (text, bad = false) => { const n = $('#opc-note', box); if (n) { n.textContent = text; n.classList.toggle('danger-text', bad); } };
  const row = (label, value, extra = '') => `<div class="bs-row"><b>${label}</b><span class="bs-val${extra}">${value}</span></div>`;

  function html() {
    const word = tr('Own PC');
    if (pc.linked && pc.connected) return `${row(word, esc(tr('Connected')))}${pc.name ? `<div class="bs-row"><span class="faint">${esc(facts(pc))}</span></div>` : ''}${pc.screens?.text ? `<div class="bs-row"><span class="faint${pc.screens.state === 'failed' ? ' danger-text' : ''}">${esc(pc.screens.text)}</span></div>` : ''}${removeHTML()}`;
    if (pc.linked) {
      const where = pc.awaySince ? esc(tr('Away since {when}', { when: fmtTime(pc.awaySince) })) : esc(tr('Waiting for your PC…'));
      return `${row(word, where, pc.awaySince ? ' bs-warn' : '')}${pc.name ? `<div class="bs-row"><span class="faint">${esc(facts(pc))}</span></div>` : ''}${removeHTML()}`;
    }
    if (!pc.reachable) return row(word, esc(tr("A PC can't reach your botdot yet.")));
    if (step === 'idle') return `<div class="bs-row"><b>${word}</b><button type="button" class="btn sm" id="opc-add">${esc(tr('Use another PC'))}</button></div>`;
    if (step === 'explain') {
      return `<div class="bs-row"><b>${word}</b></div><p>${esc(tr('The bots will be root on this PC. Use a machine for the bots alone, one you would reinstall: Ubuntu 24.04 Server with 4 GB of memory and 20 GB of disk or more.'))}</p>
        <div class="bs-row"><button type="button" class="btn primary sm" id="opc-show">${esc(tr('Show the line'))}</button><button type="button" class="btn sm" id="opc-cancel">${esc(tr('Cancel'))}</button></div>`;
    }
    return `<div class="bs-row"><b>${word}</b><span class="bs-val">${esc(tr('Waiting for your PC…'))}</span></div>
      <p>${esc(tr('Paste this line in a terminal on that PC:'))}</p>
      <div class="bs-row key-row"><code class="own-pc-line" id="opc-line">${esc(line?.line || '')}</code><button type="button" class="btn sm" data-copy="${esc(line?.line || '')}">${esc(tr('Copy'))}</button></div>
      <div class="bs-row"><a href="${esc(line?.scriptUrl || '#')}" download="botdot-connect.sh" target="_blank" rel="noopener">${esc(tr('Download the script'))}</a><span class="faint" id="opc-left"></span><button type="button" class="btn sm" id="opc-new">${esc(tr('New line'))}</button></div>`;
  }
  // Where the account's computer is, once the PC is linked: this machine or the PC (and boat.dev from here only with the account's own key).
  // The owner alone moves it, and is asked whether the bots' files go along, as for the other places (ADR 091, ADR 333).
  const placeHTML = () => {
    if (!where?.ownPc) return '';
    const names = { linux: COMPUTER_PLACES.linux, own: COMPUTER_PLACES.own, ...(where.ownKey || where.place === 'boat' ? { boat: COMPUTER_PLACES.boat } : {}) };
    return `<label class="bs-row"><b>${esc(tr('Where'))}</b><select id="opc-place" aria-label="${esc(tr('Where'))}">${Object.entries(names).map(([v, n]) => `<option value="${v}"${v === where.place ? ' selected' : ''}${v === 'boat' && !where.ownKey ? ' disabled' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
  };
  const removeHTML = () => `${placeHTML()}<div class="bs-row"><button type="button" class="btn sm danger" id="opc-remove">${esc(tr('Remove'))}</button></div>`;

  function wire() {
    const on = (id, fn) => { const b = $(id, box); if (b) b.onclick = fn; };
    on('#opc-add', () => { step = 'explain'; draw(true); });
    on('#opc-cancel', () => { step = 'idle'; draw(true); });
    on('#opc-show', makeLine);
    on('#opc-new', makeLine);
    const place = $('#opc-place', box);
    if (place) place.onchange = async () => {
      const to = place.value;
      place.value = where.place;
      let moveFiles = false;
      if (state.bots.some((b) => b.computer === 'linux' || b.computer === 'boat' || b.computer === 'own')) {
        // Their files are copied or not, as between this machine and boat.dev (ADR 091); a copy that fails waits with "Try again".
        const copy = await askMovePlace(to);
        if (copy === null) return;
        moveFiles = copy;
      }
      place.disabled = true;
      try { await api('/settings/computer', { method: 'PUT', body: { place: to, moveFiles } }); toast(tr('Saved')); await refresh(true); window.refresh?.(); } catch (err) { toast(err.message, true); place.disabled = false; }
    };
    on('#opc-remove', async () => {
      // The bots that work there go back to the account's place with empty folders, and the owner is told how many first.
      const back = where?.place === 'own' ? COMPUTER_PLACES.linux : COMPUTER_PLACES[where?.place] || COMPUTER_PLACES.linux;
      const text = pc.bots > 0
        ? trn(pc.bots, "Remove this PC? {n} bot will move to the account's computer ({place}), starting with empty folders; its files stay on your PC. The connector stops and disables itself, and nothing else is deleted from the PC.",
          "Remove this PC? {n} bots will move to the account's computer ({place}), starting with empty folders; their files stay on your PC. The connector stops and disables itself, and nothing else is deleted from the PC.", { place: back })
        : tr('Remove this PC? Its connector stops and disables itself, and your bots can no longer reach it. Nothing else is deleted from it.');
      if (!(await askFirst(text, tr('Remove')))) return;
      try { await api('/settings/own-pc', { method: 'DELETE' }); toast(tr('Removed')); step = 'idle'; line = null; await refresh(true); note(''); } catch (err) { toast(err.message, true); }
    });
  }
  async function makeLine() {
    try { line = await api('/settings/own-pc/line', { method: 'POST' }); step = 'line'; draw(true); } catch (err) { toast(err.message, true); }
  }
  function draw(force = false) {
    if (!pc) return;
    const sig = JSON.stringify([pc, step, line?.line, where]);
    if (!force && sig === drawn) return;
    drawn = sig;
    box.innerHTML = `${html()}<p class="faint" id="opc-note" role="status"></p>`;
    wire();
    clock();
  }
  async function refresh(force = false) {
    try { pc = await api('/settings/own-pc'); } catch (err) { if (!pc) box.textContent = err.message; return; }
    if (pc.linked && state.features.includes('account-computer')) { try { where = await api('/settings/computer'); } catch { where = null; } } else where = null;
    const val = $('#computer-place-val');
    if (val && where?.place) val.textContent = COMPUTER_PLACES[where.place] || '';
    if (pc.linked && step !== 'idle') { step = 'idle'; line = null; } // it linked: the line is done with
    draw(force);
  }
  // While this section is on the page: the countdown every second, the state every few seconds, only while the card is open.
  const card = $('#computer-card', root);
  let last = 0;
  const timer = setInterval(() => {
    if (!box.isConnected) return clearInterval(timer);
    if (card && !card.open) return;
    clock();
    if (Date.now() - last >= OWN_PC_POLL_MS) { last = Date.now(); refresh(); }
  }, 1000);
  refresh(true);
}
// The account's bots with a computer move along with its place: their files copied or not (#556, ADR 091, ADR 333).
function askMovePlace(to) {
  const heads = { boat: tr("Copy the bots' files to the Boat PC?"), own: tr("Copy the bots' files to your own PC?"), linux: tr("Copy the bots' files to this machine?") };
  return askWhich(heads[to] || heads.linux, tr('Copy files'), tr('Start empty')).then((a) => (a === 'yes' ? true : a === 'other' ? false : null));
}
async function loadComputerPlace(root) {
  const row = $('#boat-size-card', root);
  if (!row) return;
  let place = 'boat';
  if (state.features.includes('account-computer')) { try { ({ place } = await api('/settings/computer')); } catch { return; } }
  if (place !== 'boat') return;
  let size = '';
  try { size = boatSizeLabel((await api('/settings/boat-size')).size); } catch { /* the place alone */ }
  $('#computer-place-val', root).textContent = [tr('Boat PC'), size].filter(Boolean).join(' · ');
  row.hidden = false;
}

// ---------- installing the app ----------

// Settings → "Install app" (issue #163, install.js): the browser's own install dialog where it offers one (Chrome,
// Edge), the way to do it in Safari, and nothing once botdot is installed or opened as the app.
const INSTALL_HINTS = {
  ios: tr('Tap Share, then “Add to Home Screen”.'),
  'mac-safari': tr('In Safari’s menu: File, then “Add to Dock”.'),
};
function drawInstallCard() {
  const card = $('#install-card');
  if (!card) return;
  const how = Install.state(window);
  card.hidden = !how;
  if (!how) { card.innerHTML = ''; return; }
  // The way in Safari is what the row opens: without it the row can't be followed.
  card.innerHTML = how === 'button' ? `
      <div class="bs-row"${tipAttrs(tr('botdot in its own window, with its own icon.'))}><b>${tr('Install app')}</b><button type="button" class="btn sm" id="install-app">${tr('Install')}</button></div>` : `
      <details class="bs-row bs-more"><summary><b>${tr('Install app')}</b>${CHEV}</summary><div class="bs-body">${esc(INSTALL_HINTS[how])}</div></details>`;
  const button = $('#install-app', card);
  if (button) button.onclick = () => Install.install(window).catch(() => false);
}
Install.onChange(window, drawInstallCard);

// ---------- notifications on this device ----------

// Settings → "Notifications on this device" (issue #87, push.js): botdot sends this browser what the phone app shows.
// The browser's permission is asked when the switch is turned on, never on load. In Safari on an iPhone or iPad the
// switch is replaced by the way there: Web Push comes only to botdot added to the Home Screen.
function pushCardHTML() {
  if (!state.features.includes('web-push')) return '';
  // The switch is for this device only: its label says "Notifications", its name for a screen reader says the rest.
  if (Push.needsHomeScreen(navigator)) {
    return `<details class="bs-row bs-more" id="push-card"><summary><b>${tr('Notifications')}</b><span class="bs-val">${tr('Home Screen first')}</span>${CHEV}</summary>
      <div class="bs-body">${tr('Tap Share, then “Add to Home Screen”, and open botdot from there. Then turn this on in its Settings.')}</div></details>`;
  }
  if (!Push.supported(window)) {
    return `<div class="bs-row" id="push-card"${tipAttrs(tr("This browser can't show botdot's notifications."))}><b>${tr('Notifications')}</b><span class="bs-val">${tr('Not in this browser')}</span></div>`;
  }
  return `<label class="bs-row" id="push-card" title="${esc(tr('On this device'))}"><b>${tr('Notifications')}</b>
      <span class="switch"><input type="checkbox" id="push-on" disabled aria-label="${esc(tr('Notifications on this device'))}"><span></span></span></label>`;
}

function wirePushCard(root) {
  const box = $('#push-on', root);
  if (!box) return;
  Push.isOn(window, api).catch(() => false).then((on) => { box.checked = on; box.disabled = false; });
  box.onchange = async () => {
    const on = box.checked;
    box.disabled = true;
    try {
      await (on ? Push.turnOn(window, api) : Push.turnOff(window, api));
      flashSaved($('#view-settings'));
    } catch (err) {
      toast(err.message || tr("Couldn't change notifications."), true);
    }
    box.checked = await Push.isOn(window, api).catch(() => false);
    box.disabled = false;
  };
}

// A tap on a notification of this browser (sw.js): the chat or the card it is about.
function openTarget(target) {
  const to = Push.viewOf(target);
  if (!to) return;
  if (to.view === 'chief') openChiefChat(to.id || state.chatId || null);
  else setView(to.view, to.id || undefined);
}

// ---------- when this account switches to a new version ----------

// Settings → "Updates" (#259, ADR 053): when this account switches to a new version, and "Update now" for a version
// that waits. Both are the front door's own routes, never botdot's, and only where the front door says this account
// chooses (its session's `updates`): wherever it plans the switches, a machine of one account included, and nowhere on a
// managed one. While a version waits, its What's new under them (#303): the notes the front door says it brings, kept
// for the card's next drawings.
let updateNotes = [];
async function loadUpdateCard() {
  if (!state.features.includes('accounts')) return;
  let u = null;
  try {
    const session = await fetch('/front-door/session').then((r) => (r.ok ? r.json() : null));
    if (session?.updates === true) u = await fetch('/front-door/update').then((r) => (r.ok ? r.json() : null));
    // An older front door has no such route: no notes.
    const notes = u?.ready ? await fetch('/front-door/update/notes').then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
    updateNotes = Array.isArray(notes?.entries) ? notes.entries.filter((e) => e && typeof e.title === 'string' && Array.isArray(e.points)) : [];
  } catch { /* nothing to show */ }
  drawUpdateCard(u);
}

function updateNotesHTML(u) {
  if (!u.ready || !updateNotes.length) return '';
  return `<div class="whats-new update-notes"><h3 class="page-sub">${tr("What's new")}</h3>${whatsNewNotesHTML(updateNotes)}</div>`;
}

// The owner's "when" (ADR 271), in the words of its three names: only an answer that has `when` draws the choice.
const updateWhens = () => [['ready', tr("As soon as it's ready")], ['night', tr('At night, when idle')], ['manual', tr('When I say')]];
const updateWhenName = (when) => (updateWhens().find(([id]) => id === when) || [])[1] || '';

function updateCardText(u) {
  const day = (iso) => new Date(iso).toLocaleDateString(I18n.locale, { weekday: 'long', month: 'short', day: 'numeric' });
  if (u.asked || u.last?.state === 'switching') return tr('Moving to the new version. Your bots restart in a minute or two.');
  // What moves it is the owner's `when` (ADR 271), and "Tonight" (`plan`) for this version; an older front door has neither: the deadline's sentence.
  const version = u.ready?.version ? ` (${u.ready.version})` : '';
  if (u.ready && u.when === 'ready') return tr('A new version{version} is ready. Your account moves to it as soon as your bots are idle.', { version });
  if (u.ready && (u.when === 'night' || (u.plan === 'night' && u.when === 'manual'))) return tr('A new version{version} is ready. Your account moves to it at night, when your bots are idle.', { version });
  if (u.ready && u.when === 'manual') return tr('A new version{version} is ready. Your account moves to it when you say, or by itself from {day}.', { version, day: day(u.ready.deadline) });
  if (u.ready) return tr('A new version{version} is ready. Your account moves to it by itself on {day}, or now if you choose.', { version, day: day(u.ready.deadline) });
  if (u.last && (u.last.state === 'kept' || u.last.state === 'failed')) return tr("The last move to a new version didn't happen: {why}.", { why: u.last.error || tr("no reason was saved") });
  return '';
}

function drawUpdateCard(u) {
  const card = $('#update-card');
  if (!card) return;
  card.hidden = !u;
  if (!u) { card.innerHTML = ''; return; }
  // What the switch's two ways mean is its tooltip; what is happening now (a version waits, a move failed) is said.
  // An answer with `when` has the three-way choice (ADR 271); one without it, from an older front door, the switch.
  const chooses = typeof u.when === 'string' && !!updateWhenName(u.when);
  card.innerHTML = `
      <summary><b>${tr('Updates')}</b><span class="bs-val">${u.ready ? tr('New version') : chooses ? esc(updateWhenName(u.when)) : u.autoUpdate ? tr('Automatic') : ''}</span>${CHEV}</summary>
      <div class="bs-body">
        ${chooses ? `<label class="bs-row"><b>${tr('When')}</b><select id="update-when" aria-label="${esc(tr('When'))}">${updateWhens().map(([id, name]) => `<option value="${id}"${id === u.when ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select></label>` : `<label class="bs-row"><b>${tr('Update automatically')}</b>
          <span class="switch"><input type="checkbox" id="auto-update" aria-label="${esc(tr('Update automatically'))}"${u.autoUpdate ? ' checked' : ''}><span></span></span></label>`}
        ${updateCardText(u) ? `<p class="muted" id="update-said">${esc(updateCardText(u))}</p>` : ''}
        ${u.canUpdate ? `<div><button type="button" class="btn" id="update-now">${tr('Update now')}</button></div>` : ''}
        ${updateNotesHTML(u)}
      </div>`;
  const box = $('#auto-update', card);
  if (box) box.onchange = async () => {
    box.disabled = true;
    try { drawUpdateCard(await frontDoorPost('/front-door/update', { autoUpdate: box.checked })); flashSaved($('#view-settings')); } catch (err) {
      toast(err.message, true);
      box.checked = !box.checked;
      box.disabled = false;
    }
  };
  const pick = $('#update-when', card);
  if (pick) pick.onchange = async () => {
    const to = pick.value;
    pick.disabled = true;
    try { drawUpdateCard(await frontDoorPost('/front-door/update', { when: to })); flashSaved($('#view-settings')); } catch (err) {
      toast(err.message, true);
      pick.value = u.when;
      pick.disabled = false;
    }
  };
  const now = $('#update-now', card);
  // "Now" means now: the warning that work stops is for an account the front door says is busy. An answer that doesn't
  // say (no `busy`) keeps today's warning.
  const warns = !chooses || u.busy !== false;
  if (now) now.onclick = async () => {
    if (!(await askFirst(warns ? tr('Update now? Your account moves to the new version: your bots restart, and work still running stops.') : tr('Update now? Your account moves to the new version.'), tr('Update now'), { danger: false }))) return;
    now.disabled = true;
    try { drawUpdateCard(await frontDoorPost('/front-door/update/now', {})); } catch (err) { toast(err.message, true); now.disabled = false; }
  };
  // While it moves, the card follows it.
  clearTimeout(drawUpdateCard.next);
  if (u.asked || u.last?.state === 'switching') drawUpdateCard.next = setTimeout(loadUpdateCard, 10_000);
}

// A POST to one of the front door's own routes: its answer, or throws its sentence.
async function frontDoorPost(path, body) {
  let res;
  try { res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1' }, body: JSON.stringify(body) }); } catch { throw new Error(tr("Can't reach botdot.")); }
  const data = await res.json().catch(() => ({}));
  // A session that ended signs in again, as every other call does.
  if (res.status === 401) { location.assign('/sign-in'); throw new Error(tr('Sign in first.')); }
  if (!res.ok) throw new Error(typeof data.error === 'string' && data.error.trim() ? data.error : statusWords(res.status));
  return data;
}

// Settings → "Version" (#1610), while Advanced is on: the botdot server's version and short revision, read-only and
// selectable. A server without `short` gives the version alone; without both there is no row.
const versionLine = (v) => (v?.version ? (v.short ? `${v.version} (${v.short})` : String(v.version)) : '');
const versionRowHTML = () => (advanced() && versionLine(state.version) ? `<div class="bs-row" id="settings-version"><b>${tr('Version')}</b><span class="bs-val bs-copy">${esc(versionLine(state.version))}</span></div>` : '');

// ---------- signing out everywhere ----------

// Settings → "Sign-ins" (ADR 028), behind a front door (`accounts` in features): "Sign out of this device" ends only
// this session (this browser, or the desktop app, which forgets its cookie when the page opens `/sign-in`), and
// "Sign out everywhere" ends every session of the account, in every browser and app, this one too (#1591).
const signOutCardHTML = () => (state.features.includes('accounts') ? `
    <details class="bs-row bs-more" id="sign-out-card">
      <summary><b>${tr('Sign-ins')}</b>${CHEV}</summary>
      <div class="bs-body"><div><button type="button" class="btn primary" id="sign-out-here">${tr('Sign out of this device')}</button> <button type="button" class="btn" id="sign-out-everywhere">${tr('Sign out everywhere')}</button></div></div>
    </details>` : '');

async function signOutEverywhere() {
  if (!(await askFirst(tr('Sign out everywhere? Every browser and app signed in to your account, this one too, signs in again with your passkey.'), tr('Sign out everywhere')))) return;
  await signOutVia('/sign-out-everywhere');
}

// Only this session ends; the account's other browsers and apps stay signed in. Nothing is lost, the passkey signs in.
async function signOutHere() {
  if (!(await askFirst(tr('Sign out of this device? Your other browsers and apps stay signed in.'), tr('Sign out'), { danger: false }))) return;
  await signOutVia('/sign-out');
}

async function signOutVia(route) {
  let res;
  // The front door's own route, not botdot's: no botdot server, and so no Chief or bot, reaches a session.
  try { res = await fetch(route, { method: 'POST', headers: { 'X-Bot-Dot': '1' } }); } catch { toast(tr("Can't reach botdot."), true); return; }
  if (res.ok || res.status === 401) {
    if (typeof Push !== 'undefined') Push.disconnect(window);
    feedbackDraft = null; // the browser's Back can bring this page back as it was
    location.assign('/sign-in');
    return;
  }
  const data = await res.json().catch(() => ({}));
  toast(typeof data.error === 'string' && data.error.trim() ? data.error : tr("Couldn't sign out ({status}).", { status: res.status }), true);
}

// ---------- the subscription ----------

// Settings → "Subscription" (ADR 234): a managed machine's billing page, which the fleet console names; the front
// door's session carries it for this account (`subscriptionPage`). It opens in a new tab, and the desktop app hands a
// new tab to the default browser. Elsewhere, and from an older front door, the row isn't there.
const subscriptionRowHTML = () => (state.features.includes('accounts') ? '<div id="subscription-row" hidden></div>' : '');

function subscriptionRowInner(session) {
  const page = subscriptionPage(session);
  return page ? `<a class="bs-row bs-link" id="subscription" href="${esc(page)}" target="_blank" rel="noopener noreferrer"><b>${tr('Subscription')}</b>${CHEV}</a>` : '';
}

function subscriptionPage(session) {
  const page = session?.subscriptionPage;
  if (typeof page !== 'string') return null;
  try { const u = new URL(page); return u.protocol === 'https:' && u.hostname ? page : null; } catch { return null; }
}

function drawSubscriptionRow(root, session) {
  const slot = $('#subscription-row', root);
  if (!slot) return;
  slot.innerHTML = subscriptionRowInner(session);
  slot.hidden = !slot.innerHTML;
}

// ---------- Feedback to the developers, on a managed machine ----------

// Settings → "Feedback to the developers" (#1571, ADR 259): on a managed machine each owner answers for their own account,
// first at sign-in and then here. The front door's session says so by `feedbackAsk` (a boolean there, left out elsewhere:
// then there is no row); `feedbackTo` says the current answer. The icon beside Settings follows it at once.
const feedbackAnswerRowHTML = () => (state.features.includes('accounts') ? '<div id="feedback-answer-row" hidden></div>' : '');

function drawFeedbackAnswerRow(root, session) {
  const slot = $('#feedback-answer-row', root);
  if (!slot) return;
  const managed = typeof session?.feedbackAsk === 'boolean';
  slot.hidden = !managed;
  if (!managed) { slot.innerHTML = ''; return; }
  const on = session.feedbackTo === 'developers';
  slot.innerHTML = `<label class="bs-row"><b>${tr('Feedback to the developers')}</b>
    <span class="switch"><input type="checkbox" id="feedback-answer" aria-label="${esc(tr('Feedback to the developers'))}"${on ? ' checked' : ''}><span></span></span></label>
    <p class="muted">${tr("Your reports go to botdot's developers. Their text may be published without personal details; screenshots never are.")}</p>`;
  const box = $('#feedback-answer', slot);
  box.onchange = async () => {
    box.disabled = true;
    try {
      const { on: now } = await frontDoorPost('/front-door/feedback-to-developers', { on: box.checked });
      $('#feedback-btn')?.classList.toggle('hidden', now !== true);
      feedbackDevelopers = now === true;
      feedbackShots = now === true; // the front door takes screenshots wherever Feedback goes (`feedbackScreenshots`)
      flashSaved($('#view-settings'));
    } catch (err) { toast(err.message, true); box.checked = !box.checked; }
    box.disabled = false;
  };
}

// ---------- deleting the account ----------

// Settings → "Delete account" (#1307): the owner deletes their own account, as the admin does on the admin page. Only
// where the front door says so (its session's `deleteAccount`): an older front door leaves it out and shows nothing.
// The admin's own account is never offered it: Settings says the machine is removed by its admin instead.
const deleteCardHTML = () => (state.features.includes('accounts') ? '<div id="delete-account-card"></div>' : '');

function deleteCardInner(session) {
  const card = (body) => `
    <details class="bs-row bs-more">
      <summary><b>${tr('Delete account')}</b>${CHEV}</summary>
      <div class="bs-body">${body}</div>
    </details>`;
  if (session?.deleteAccount === true) return card(`<div><button type="button" class="btn red" id="delete-account">${tr('Delete account…')}</button></div>`);
  // A managed machine (#1312): the account is the machine, so the page of botdot.app the front door names says how.
  const page = deletePage(session);
  if (page) return card(`<p class="muted">${tr('Your account is deleted on botdot.app: the page says how.')}</p><div><a class="btn red" id="delete-account-page" href="${esc(page)}" target="_blank" rel="noopener noreferrer">${tr('Delete account…')}</a></div>`);
  if (session?.admin === true && session.deleteAccount === false) return card(`<p class="muted">${tr("This is the admin's account of this machine, so it can't be deleted here. The machine is removed by its admin instead.")}</p>`);
  return '';
}

// The page a managed machine's front door names for deleting its account, only an https address; else null.
function deletePage(session) {
  const page = session?.deleteAccountPage;
  if (typeof page !== 'string') return null;
  try { return new URL(page).protocol === 'https:' ? page : null; } catch { return null; }
}

async function loadDeleteCard(root) {
  const slot = $('#delete-account-card', root);
  if (!slot) return;
  let session = null;
  try { session = await fetch('/front-door/session').then((r) => (r.ok ? r.json() : null)); } catch { /* nothing to show */ }
  drawSubscriptionRow(root, session); // the same session says where the subscription is managed
  drawFeedbackAnswerRow(root, session); // and, on a managed machine, whether Feedback goes to the developers
  slot.innerHTML = deleteCardInner(session);
  const btn = $('#delete-account', slot);
  if (btn) btn.onclick = () => openDeleteAccount(session.account, session.deletionRequest === true);
}

// The confirmation: what is lost, the 14 days of off-site backups, and the account's name typed before Delete works.
// `request` (#1313): a managed machine, where the account is paused at once and erased by botdot, its subscription
// cancelled.
function openDeleteAccount(account, request = false) {
  const what = request
    ? `<p>${tr("Your account is paused and you are signed out at once. Your subscription is cancelled, and the account, its bots, chats, files, notes and Board are erased within 7 days. This can't be undone.")}</p>`
    : `<p>${tr('This deletes at once, for good: the account, its bots, chats, files, notes, Board, containers, passkeys, sessions and feedback.')}</p>`;
  const m = openModal(`
    <form id="delete-account-form" autocomplete="off">
      <div class="modal-head"><h2>${tr('Delete your account?')}</h2><button type="button" class="btn ghost" data-dismiss>✕</button></div>
      <div class="modal-body">
        ${what}
        <p>${tr('Off-site backups of the account are kept for 14 days, then removed.')}</p>
        <label class="field">${tr('Type your account name, {name}, to confirm', { name: esc(account) })}<input name="name" autocapitalize="none" spellcheck="false" autocomplete="off"></label>
        <p class="req-note hidden" id="delete-account-said" role="alert"></p>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn" data-dismiss>${tr('Cancel')}</button>
        <button class="btn red" id="delete-account-go" disabled>${tr('Delete account')}</button>
      </div>
    </form>`);
  const field = $('input[name="name"]', m), go = $('#delete-account-go', m);
  field.oninput = () => { go.disabled = m._deleting === true || field.value !== account; };
  $('#delete-account-form', m).onsubmit = (e) => { e.preventDefault(); if (field.value === account && !m._deleting) deleteAccount(m, account); };
  return m;
}

async function deleteAccount(m, account) {
  const go = $('#delete-account-go', m), said = $('#delete-account-said', m);
  m._deleting = true; // one request at a time: typing the name again doesn't send a second
  go.disabled = true;
  let done;
  try {
    done = await frontDoorPost('/front-door/delete-account', { name: account });
  } catch (e) {
    said.textContent = e.message;
    said.classList.remove('hidden');
    m._deleting = false;
    go.disabled = false;
    return;
  }
  // The review demo is kept: the form says so, in the page's own words, and OK leaves the account signed in.
  if (done.demo === true) {
    said.textContent = tr('This is a demo account: it is not deleted.');
    said.classList.remove('hidden');
    go.textContent = tr('OK');
    go.classList.remove('red');
    go.disabled = false;
    $('#delete-account-form', m).onsubmit = (e) => { e.preventDefault(); location.assign('/'); };
    return;
  }
  const next = typeof done.deleted === 'string' && done.deleted.startsWith('/') ? done.deleted : '/sign-in';
  // The account is gone, but not all its machines on boat.dev: said before the page leaves, with no second delete.
  if (typeof done.boat === 'string' && done.boat.trim()) {
    said.textContent = tr('Your account is deleted, but not all its machines on boat.dev were ({why}). Tell the admin of this machine.', { why: done.boat.trim() });
    said.classList.remove('hidden');
    go.textContent = tr('OK');
    go.classList.remove('red');
    go.disabled = false;
    $('#delete-account-form', m).onsubmit = (e) => { e.preventDefault(); location.assign(next); };
    return;
  }
  location.assign(next);
}

// ---------- the way to the admin page ----------

// The icon carries a dot while the machine is behind the newest release (#2668), and its name says so too.
function drawAdminLink(session) {
  const link = $('#admin-link');
  const update = session?.admin === true && session.updateAvailable === true;
  link.classList.toggle('hidden', session?.admin !== true);
  link.classList.toggle('has-update', update);
  link.title = update ? tr('Admin: update available') : tr('Admin');
  link.setAttribute('aria-label', link.title);
}
// Back on a page left open: the dot as it is now. Only the admin's page asks; no answer changes nothing.
async function lookAgainAtAdminLink() {
  if ($('#admin-link').classList.contains('hidden')) return;
  try {
    const res = await fetch('/front-door/session');
    if (res.ok) drawAdminLink(await res.json());
  } catch { /* as it was */ }
}
// Beside Settings, for the admin's session only (ADR 028): an icon that opens the front door's admin page, /admin,
// which is drawn on the web only. The front door says whose session this is; anything else (no front door, another
// account, no answer) shows nothing. It also says whether Feedback goes anywhere (#216): then its icon shows too.
async function showAdminLink() {
  if (!state.features.includes('accounts')) return;
  let session = null;
  try {
    const res = await fetch('/front-door/session');
    if (res.ok) session = await res.json();
  } catch { /* nothing to show */ }
  drawAdminLink(session);
  state.adminSetup = session?.admin === true && session.adminSetup === true;
  // The session and Setup load in parallel. Update just the links if the form is already in use.
  const setup = $('#setup-admin');
  if (setup && state.adminSetup !== !!setup.firstElementChild) setup.innerHTML = setupAdminLinks();
  $('#feedback-btn')?.classList.toggle('hidden', session?.feedback !== true);
  feedbackShots = session?.feedbackScreenshots === true;
  feedbackDevelopers = session?.feedbackTo === 'developers';
  feedbackReports = session?.feedbackReports === true;
  if (feedbackReports) showFixedNotice(); // a report fixed in the version this account runs: said once (#1569)
  if (typeof setRoomsOn === 'function') setRoomsOn(session?.rooms === true, session?.account, session?.roomLinks === true, session?.roomUnread === true, session?.roomMembers === true); // shared rooms (rooms.js, ADR 060; links ADR 068; unread #2292; removing ADR 365)
}

// ---------- feedback ----------

// Beside Settings (#216, ADR 048): a bug or a feature request for the admin of this machine, who reads it on the admin
// page. It goes to the front door, never to botdot, with what is typed and added here: since #223 (ADR 048)
// up to three screenshots, when the front door says it takes them. The front door adds the rest, which the form names.
// A failed send keeps the text and the screenshots.
const FEEDBACK_KINDS = [['bug', tr('Bug')], ['feature', tr('Feature request')]];
const FEEDBACK_SHOTS = { max: 3, bytes: 5 * 1024 * 1024, types: ['image/png', 'image/jpeg', 'image/webp'] };
let feedbackDevelopers = false; // whether it goes to botdot's developers (its session's feedbackTo, ADR 259, #1566)
let feedbackShots = false; // whether the front door takes screenshots (its session's feedbackScreenshots)
let feedbackReports = false; // whether it lists the owner's reports, My reports (its session's feedbackReports, #1568)
// The report the owner left unsent: at My reports, at the question about a new reader, or after a Send that did not go,
// or not yet. The form comes back with it. It carries the reader it was written for (`to`), and a form asks whenever
// that isn't the reader now, whatever happened in between (feedbackAsks).
let feedbackDraft = null;
const feedbackGoesTo = () => (feedbackDevelopers ? 'developers' : 'admin');
// Who reads it, as the form says it.
const feedbackReader = () => (feedbackDevelopers ? tr("botdot's developers read it. Its text may be published without personal details; screenshots never are. Also sent: which app you use, botdot's version and a random id. A self-hosted machine adds its own random token, a managed one your account's name and the time.")
  : feedbackShots ? tr("The admin of this machine reads it and sees each screenshot whole, as it is. Also sent: your account's name, the time, which app you use and botdot's version.")
  : tr("The admin of this machine reads it. Also sent: your account's name, the time, which app you use and botdot's version."));
function openFeedback() {
  const report = feedbackDraft || { to: feedbackGoesTo(), kind: FEEDBACK_KINDS[0][0], text: '', files: [], tried: false, sending: false, sent: false };
  feedbackDraft = null;
  const m = openModal(`
    <form id="feedback-form" autocomplete="off">
      <div class="modal-head"><h2>${tr('Feedback')}</h2><button type="button" class="btn ghost" data-dismiss>✕</button></div>
      <div class="modal-body">
        <p class="muted" id="feedback-to">${feedbackReader()}</p>
        <div class="req-note req-warn feedback-moved hidden" id="feedback-moved" role="group" tabindex="-1" aria-labelledby="feedback-moved-said" aria-describedby="feedback-to">
          <p id="feedback-moved-said"></p>
          <label><input type="checkbox" id="feedback-yes"> <span id="feedback-yes-said"></span></label>
        </div>
        <div class="feedback-kinds">${FEEDBACK_KINDS.map(([v, label], i) => `<label><input type="radio" name="kind" value="${v}"${i ? '' : ' checked'}> ${label}</label>`).join('')}</div>
        <label class="field">${tr('What happened, or what you would like')}<textarea name="text" rows="6" required></textarea></label>
        ${feedbackShots ? `<div class="feedback-shots hidden" id="feedback-shots"></div>
        <div><button type="button" class="btn sm" id="feedback-add">${tr('Add screenshot')}</button><input type="file" id="feedback-file" accept="${FEEDBACK_SHOTS.types.join(',')}" multiple hidden></div>` : ''}
        <p class="req-note hidden" id="feedback-said" role="alert"></p>
      </div>
      <div class="modal-foot">
        ${feedbackReports ? `<button type="button" class="btn ghost left" id="feedback-mine">${tr('My reports')}</button>` : ''}
        <button type="button" class="btn" data-dismiss>${tr('Cancel')}</button>
        <button class="btn primary" id="feedback-send">${tr('Send')}</button>
      </div>
    </form>`);
  const shots = m._shots = feedbackShots ? report.files.map((file) => ({ file, url: URL.createObjectURL(file) })) : [];
  m._feedbackReport = report;
  m._feedbackTo = feedbackGoesTo(); // the reader this form names, sent with the report
  const f = $('#feedback-form', m);
  if (report.text) f.text.value = report.text;
  for (const r of $$('input[name="kind"]', m)) r.checked = r.value === report.kind;
  const moved = $('#feedback-moved', m);
  const mine = $('#feedback-mine', m);
  let left = false; // for My reports, which kept it already
  const keep = () => { if (!report.sent) feedbackDraft = Object.assign(report, { kind: f.kind.value, text: f.text.value, files: shots.map((s) => s.file) }); };
  if (mine) mine.onclick = () => { keep(); left = true; m.close(); openMyReports(); };
  f.onsubmit = (e) => { e.preventDefault(); sendFeedback(m); };
  $('#feedback-yes', m).onchange = () => drawFeedbackState(m);
  const add = $('#feedback-add', m), input = $('#feedback-file', m);
  if (add && input) {
    add.onclick = () => input.click();
    input.onchange = () => { addFeedbackShots(m, [...input.files]); input.value = ''; };
  }
  if (report.to !== m._feedbackTo) feedbackAsks(m);
  drawFeedbackState(m);
  // The previews' addresses are let go with the form. Closed at the question (a no, maybe) or after a Send that did
  // not go, or not yet, it keeps what was typed. A browser tells of a close a moment later: that of the dialog before this form is not
  // this form's.
  const closed = () => {
    if (m.open && $('#feedback-form', m) === f) return;
    m.removeEventListener('close', closed);
    if (!left && (report.tried || !moved.classList.contains('hidden'))) keep();
    for (const s of shots) URL.revokeObjectURL(s.url);
  };
  m.addEventListener('close', closed);
}

// Screenshots chosen for the form: each a PNG, JPEG or WebP of at most 5 MB, at most three. One that isn't is refused
// in a sentence, and the others stay. The front door checks each again, by its bytes.
function addFeedbackShots(m, files) {
  const refused = [];
  for (const file of files) {
    if (m._shots.length >= FEEDBACK_SHOTS.max) { refused.push(trn(FEEDBACK_SHOTS.max, 'At most {n} screenshot goes in one report.', 'At most {n} screenshots go in one report.')); break; }
    if (!FEEDBACK_SHOTS.types.includes(file.type)) refused.push(tr("{name} isn't a PNG, JPEG or WebP picture.", { name: file.name }));
    else if (file.size > FEEDBACK_SHOTS.bytes) refused.push(tr('{name} is {size} MB: each screenshot can be at most 5 MB.', { name: file.name, size: (file.size / 1024 / 1024).toLocaleString(I18n.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }));
    else m._shots.push({ file, url: URL.createObjectURL(file) });
  }
  drawFeedbackShots(m);
  const said = $('#feedback-said', m);
  said.textContent = refused.join(' ');
  said.classList.toggle('hidden', !refused.length);
}

function drawFeedbackShots(m) {
  const box = $('#feedback-shots', m);
  if (!box) return;
  box.classList.toggle('hidden', !m._shots.length);
  box.innerHTML = m._shots.map((s, i) => `<span class="feedback-shot"><img src="${esc(s.url)}" alt="${esc(tr('Screenshot {n}', { n: i + 1 }))}"><button type="button" data-unshot="${i}" aria-label="${esc(tr('Remove screenshot {n}', { n: i + 1 }))}" title="${esc(tr('Remove'))}">×</button></span>`).join('');
  const { sending } = m._feedbackReport;
  $$('[data-unshot]', box).forEach((b) => { b.disabled = sending; b.onclick = () => {
    const [gone] = m._shots.splice(Number(b.dataset.unshot), 1);
    if (gone) URL.revokeObjectURL(gone.url);
    $('#feedback-said', m)?.classList.add('hidden');
    drawFeedbackShots(m);
  }; });
  const add = $('#feedback-add', m);
  if (add) add.disabled = sending || m._shots.length >= FEEDBACK_SHOTS.max;
}

// ---------- My reports ----------

// Settings → Feedback → My reports (#1568, ADR 259): what the owner sent to the developers and where each report stands,
// as the relay last said it: Sent, Seen, Fixed or Won't fix, a Fixed one with the public issue as a link and the
// developers' one line. Everything the relay said is drawn as text; the link is made only for the one address shape the
// front door keeps, and opens in a tab of its own.
const REPORT_ISSUE = /^https:\/\/github\.com\/(?:Kordal|ladrok)\/bot-dot\/issues\/([1-9]\d{0,8})$/;
const reportStatus = (status) => ({ sent: tr('Sent'), seen: tr('Seen'), fixed: tr('Fixed'), wontfix: tr("Won't fix") })[status] || tr('Sent');
function reportRow(r) {
  const issue = typeof r.issue === 'string' ? r.issue.match(REPORT_ISSUE) : null;
  const when = new Date(r.created).toLocaleDateString(I18n.locale, { day: 'numeric', month: 'short' });
  return `<li class="my-report" data-status="${esc(r.status)}">
    <div class="my-report-head"><b class="my-report-status">${esc(reportStatus(r.status))}</b><span class="muted">${esc(r.kind === 'feature' ? tr('Feature request') : tr('Bug'))} · ${esc(when)}</span></div>
    <p class="my-report-text">${esc(r.text)}</p>
    ${typeof r.note === 'string' && r.note ? `<p class="my-report-note muted">${esc(r.note)}</p>` : ''}
    ${issue ? `<p><a href="${esc(r.issue)}" target="_blank" rel="noopener noreferrer">${esc(tr('Public issue #{n}', { n: issue[1] }))}</a></p>` : ''}
  </li>`;
}
async function openMyReports() {
  const m = openModal(`
    <div class="modal-head"><h2>${tr('My reports')}</h2><button type="button" class="btn ghost" data-dismiss>✕</button></div>
    <div class="modal-body"><ul class="my-reports" id="my-reports"><li class="muted">${tr('Loading…')}</li></ul></div>
    <div class="modal-foot">
      <button type="button" class="btn left" id="my-reports-new">${tr('Send feedback')}</button>
      <button type="button" class="btn primary" data-dismiss>${tr('Close')}</button>
    </div>`);
  $('#my-reports-new', m).onclick = () => { m.close(); openFeedback(); };
  const list = $('#my-reports', m);
  const shown = () => $('#my-reports', m) === list;
  const say = (text) => { if (shown()) list.innerHTML = `<li class="muted">${esc(text)}</li>`; };
  let res;
  try { res = await fetch('/front-door/feedback'); } catch { return say(tr("Couldn't load your reports: can't reach botdot.")); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return say(typeof data.error === 'string' && data.error.trim() ? data.error : tr("Couldn't load your reports ({status}).", { status: res.status }));
  const reports = Array.isArray(data.reports) ? data.reports : [];
  if (shown()) list.innerHTML = reports.length ? reports.map(reportRow).join('') : `<li class="muted">${tr('You have not sent any report yet.')}</li>`;
}

// ---------- the Fixed notice ----------

// Once the account runs the update that fixed a report (#1569, ADR 259), the page says so, once per report, as What's new
// does: "Fixed: your report from 3 Nov" and the first words of what the owner wrote. The front door decides when (`fixed:
// true` on the report only once the account's botdot server ships the fix) and keeps which notices were closed
// (`fixedSeen`), so closing one here closes it in every app of the account. It waits while another dialog is open.
const FIXED_WAIT_MS = 2000;
const FIXED_WORDS = 80;
const fixedAsked = new Set(); // reports whose notice this page took in hand: never twice
// The report's text as its first words: one line, cut at a word, "…" when there is more.
function firstWords(text) {
  const one = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (one.length <= FIXED_WORDS) return one;
  const cut = one.slice(0, FIXED_WORDS);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 1)).trimEnd()}…`;
}
async function showFixedNotice() {
  let res;
  try { res = await fetch('/front-door/feedback'); } catch { return; }
  if (!res.ok) return;
  const data = await res.json().catch(() => ({}));
  const due = (Array.isArray(data.reports) ? data.reports : []).filter((r) => r && r.fixed === true && r.fixedSeen !== true && /^[0-9a-f]{32}$/.test(r.id) && !fixedAsked.has(r.id));
  due.forEach((r) => fixedAsked.add(r.id));
  if (due.length) openFixedNotice(due);
}
function openFixedNotice(reports) {
  if ($('#modal').open) { setTimeout(() => openFixedNotice(reports), FIXED_WAIT_MS); return null; }
  const day = (r) => new Date(r.created).toLocaleDateString(I18n.locale, { day: 'numeric', month: 'short' });
  const m = openModal(`
    <div class="modal-head"><h2>${tr('Fixed')}</h2><button type="button" class="btn ghost" data-dismiss>✕</button></div>
    <div class="modal-body whats-new">${reports.map((r) => `
      <section><h3>${esc(tr('Fixed: your report from {date}', { date: day(r) }))}</h3><p>${esc(firstWords(r.text))}</p></section>`).join('')}
    </div>
    <div class="modal-foot"><button type="button" class="btn primary" data-dismiss>${tr('Got it')}</button></div>`);
  // Closed any way (the button, ✕, Escape) counts as seen, here and in the Android app.
  m.addEventListener('close', () => {
    for (const r of reports) fetch(`/front-door/feedback/${r.id}/fixed-seen`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1' }, body: '{}' }).catch(() => {});
  }, { once: true });
  return m;
}

// A file's bytes as base64, as the front door takes a screenshot.
async function fileBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function sendFeedback(m) {
  if ($('#feedback-send', m).disabled) return; // it is being sent, or waits for the yes to a new reader
  const f = $('#feedback-form', m);
  const report = m._feedbackReport;
  const kept = m._shots.length;
  // The answer belongs to the report: it goes to the form that shows it by then, which may be one opened since. With
  // none (the form was closed, and maybe another dialog opened in its place), it is a toast.
  const shown = () => m.open && m._feedbackReport === report && !!$('#feedback-form', m);
  const fail = (text) => {
    if (!shown()) return toast(text, true);
    const said = $('#feedback-said', m);
    said.textContent = text;
    said.classList.remove('hidden');
  };
  report.tried = report.sending = true;
  report.to = m._feedbackTo; // named in the form, and said yes to if it was a new one
  drawFeedbackState(m);
  $('#feedback-said', m).classList.add('hidden');
  try {
    const body = { kind: f.kind.value, text: f.text.value, feedbackTo: report.to };
    if (kept) {
      try { body.screenshots = await Promise.all(m._shots.map(async (s) => ({ data: await fileBase64(s.file) }))); } catch { return fail(tr("Couldn't read a screenshot. Remove it and add it again.")); }
    }
    let res;
    try {
      res = await fetch('/front-door/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1' }, body: JSON.stringify(body) });
    } catch { return fail(kept ? tr("Couldn't send: can't reach botdot. Your text and screenshots are still here.") : tr("Couldn't send: can't reach botdot. Your text is still here.")); }
    if (res.ok) {
      report.sent = true;
      if (feedbackDraft === report) feedbackDraft = null;
      if (shown()) m.close();
      toast(tr('Sent'));
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 409 && ['developers', 'admin'].includes(data.feedbackTo)) {
      feedbackDevelopers = data.feedbackTo === 'developers';
      if (shown()) feedbackAsks(m); else toast(feedbackNotice(), true); // asked when the form comes back
      return;
    }
    fail(typeof data.error === 'string' && data.error.trim() ? data.error : kept ? tr("Couldn't send ({status}). Your text and screenshots are still here.", { status: res.status }) : tr("Couldn't send ({status}). Your text is still here.", { status: res.status }));
  } finally {
    report.sending = false;
    if (shown()) drawFeedbackState(m);
  }
}

// Send works once: not while the report is on its way, nor before the yes to a new reader. Nothing else in the form
// changes on the way either: it would not go.
function drawFeedbackState(m) {
  const { sending } = m._feedbackReport;
  const yes = $('#feedback-yes', m);
  $('#feedback-form', m).text.readOnly = sending;
  yes.disabled = sending;
  for (const el of $$('input[name="kind"]', m)) el.disabled = sending;
  drawFeedbackShots(m);
  $('#feedback-send', m).disabled = sending || (!$('#feedback-moved', m).classList.contains('hidden') && !yes.checked);
}

const feedbackNotice = () => (feedbackDevelopers ? tr("Not sent yet: Feedback now goes to botdot's developers, and they may publish its text.") : tr('Not sent yet: Feedback now goes to the admin of this machine.'));

// Feedback goes to another reader than the report was written for, and it was not sent. The form names the new one, and
// Send waits for a yes of its own, so that pressing it twice never sends to someone the owner has not seen named.
// The question is scrolled into view, and has focus, so a screen reader reads it.
function feedbackAsks(m) {
  m._feedbackTo = feedbackGoesTo();
  $('#feedback-to', m).textContent = feedbackReader();
  $('#feedback-moved-said', m).textContent = feedbackNotice();
  $('#feedback-yes-said', m).textContent = feedbackDevelopers ? tr("Yes, send it to botdot's developers") : tr('Yes, send it to the admin of this machine');
  $('#feedback-yes', m).checked = false;
  const box = $('#feedback-moved', m);
  box.classList.remove('hidden');
  box.focus({ preventScroll: true });
  box.scrollIntoView({ block: 'start' }); // the sentence and its box, also above a phone's keyboard
}

// ---------- backups ----------

// Settings → Backups (lib/backup.js, ADR 158): when this account's data last went off-site, and a download of it made
// now, encrypted with a passphrase chosen for it.
async function loadBackupsCard() {
  const card = $('#backups-card');
  if (!card) return;
  let b;
  try { b = await api('/backups'); } catch (e) { card.querySelector('.bs-val').textContent = e.message; return; }
  // The server's shortest passphrase (12 before it said so).
  const min = b.minPassphrase || 12;
  const o = b.offsite;
  const value = !o || o.state === 'off' ? tr('Off')
    : o.state === 'backing-up' ? tr('Backing up…')
    : o.state === 'failed' ? tr('Failed')
    : o.lastSuccess ? ago(o.lastSuccess) : tr('No backup yet');
  card.innerHTML = `<summary><b>${tr('Backups')}</b><span class="bs-val${o?.late ? ' bs-late' : ''}">${esc(value)}</span>${CHEV}</summary>
    <div class="bs-body">
    ${o && o.state === 'failed' && o.lastSuccess ? `<p class="muted">${esc(tr('Last backup {ago}', { ago: ago(o.lastSuccess) }))}</p>` : ''}
    <form id="backup-download" class="backup-pass" autocomplete="off">
      <input type="password" name="p1" placeholder="${esc(tr('Passphrase'))}" minlength="${min}" required autocomplete="new-password">
      <input type="password" name="p2" placeholder="${esc(tr('Again'))}" minlength="${min}" required autocomplete="new-password">
      <button class="btn sm" ${b.preparing ? 'disabled' : ''}>${b.preparing ? tr('Preparing…') : tr('Download')}</button>
    </form>
    </div>`;
  $('#backup-download', card).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.p1.value !== f.p2.value) return toast(tr("The two don't match"), true);
    const go = f.querySelector('button');
    go.disabled = true;
    go.textContent = tr('Preparing…');
    try {
      const r = await api('/backups/download', { method: 'POST', body: { passphrase: f.p1.value } });
      f.reset();
      // Fetched once, by the browser's own download: the file is made as it comes.
      const a = document.createElement('a');
      a.href = r.url;
      a.download = r.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast(tr('Downloading'));
    } catch (err) { toast(err.message, true); }
    go.disabled = false;
    go.textContent = tr('Download');
  };
}

// Setup → Restore a backup: upload it, check the passphrase, and botdot restarts with it.
function openRestoreDialog() {
  const m = openModal(`
    <form id="restore-form" autocomplete="off">
      <div class="modal-head"><h2>${tr('Restore a backup')}</h2><button type="button" class="btn ghost" data-dismiss>✕</button></div>
      <div class="modal-body">
        <p class="muted" style="margin:0">${tr("Your bots, chats, memory, vault and settings come back. Afterwards, sign in to Claude (and Bitwarden) again. What's here now is kept aside, not deleted.")}</p>
        <label class="field">${tr('Backup file')}<input type="file" name="file" accept=".bdb" required></label>
        <label class="field">${tr('Its passphrase')}<input type="password" name="passphrase" required autocomplete="off"></label>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn" data-dismiss>${tr('Cancel')}</button>
        <button class="btn primary" id="restore-go">${tr('Restore')}</button>
      </div>
    </form>`);
  $('#restore-form', m).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const go = $('#restore-go', m);
    go.disabled = true;
    try {
      go.textContent = tr('Uploading…');
      const up = await fetch('/api/backups/upload', { method: 'POST', headers: { 'X-Bot-Dot': '1', 'Content-Type': 'application/octet-stream' }, body: f.file.files[0] }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || tr('Upload failed')); return d; });
      go.textContent = tr('Checking…');
      const r = await api('/backups/restore', { method: 'POST', body: { file: up.file, passphrase: f.passphrase.value } });
      f.passphrase.value = '';
      go.textContent = tr('Restarting…');
      toast(trn(r.bots, 'Restoring {n} bot from {date}. botdot restarts.', 'Restoring {n} bots from {date}. botdot restarts.', { date: new Date(r.createdAt).toLocaleString(I18n.locale) }));
      // Back up again: reload then (to the setup page, to sign in to Claude).
      const wait = setInterval(async () => { try { await api('/version'); clearInterval(wait); location.reload(); } catch { /* still restarting */ } }, 2000);
    } catch (err) { toast(err.message, true); go.disabled = false; go.textContent = tr('Restore'); }
  };
}
