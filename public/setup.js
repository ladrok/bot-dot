// ---------- setup ----------

// The account's first model connection, name, computers, phone, time zone and optional extras.
// The owner can choose a ChatGPT plan model for Setup, or connect it in Settings, on every install.
const deviceTimezone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };

// The six lines a bot's key can say, in the order a new owner meets them (#1699): its example bot (a colour of
// BOT_COLORS and an icon of the figure definition's kit), the tile's state, what Keypad.status is told, and what the
// line means. Drawn only: nothing here is a real bot, and nothing in the card is clickable.
const SETUP_STATES = () => [
  { color: 1, icon: 'mail', face: 'working', status: { running: true }, live: tr('Checking your inbox'), meaning: tr('Working on a task. The line says what it does right now.') },
  { color: 0, icon: 'plane', face: 'needs_you', status: { needs: true }, meaning: tr('It asks you something or waits for your OK. Open its chat to answer.') },
  { color: 2, icon: 'news', face: 'idle', status: { unread: 2 }, meaning: tr("New replies you haven't read yet.") },
  { color: 5, icon: 'receipt', face: 'idle', status: { last: 'success' }, meaning: tr('Finished. Its chat has the result.') },
  { color: 4, icon: 'globe', face: 'failed', status: { last: 'error' }, meaning: tr('The last task stopped. Its chat says why.') },
  { color: 6, icon: 'tag', face: 'idle', status: { watching: true, lastTime: '07:12' }, meaning: tr('Nothing to do now. Its job runs again on schedule.') },
];
// The card on the Setup page: a row for each, the tile, the line as Home draws it (keyState) and its meaning.
function botStatesCard() {
  const row = (x) => `<li>${botFigure(BOT_COLORS[x.color][0], x.face, '', { icon: x.icon })}${keyState(Keypad.status(x.status), x.live || '')}<span class="state-meaning">${esc(x.meaning)}</span></li>`;
  return `<section class="card bot-states" aria-labelledby="bot-states-title"><h3 id="bot-states-title">${tr("How a bot shows what it's doing")}</h3><ul>${SETUP_STATES().map(row).join('')}</ul></section>`;
}

async function renderSetup(fresh = false) {
  const root = $('#view-setup');
  if (root.dataset.ready && !fresh) return;
  const opening = !root.dataset.ready || !state.setup;
  root.dataset.ready = '1';
  if (!state.setup || fresh) {
    if (!state.setup) root.innerHTML = `${PAGE_BACK}<div class="empty">${tr('Checking…')}</div>`;
    const setup = await api(`/setup${fresh ? '?fresh' : ''}`).catch(() => null);
    if (state.view !== 'setup') return;
    if (typeof setup?.done !== 'boolean') {
      // A refresh can fail after a connection change. Keep the last form and its inputs.
      if (!$('h1', root)) root.innerHTML = `${PAGE_BACK}<div class="section-head"><div><h1>${tr('Setup')}</h1></div></div>`;
      $('#setup-read-error', root)?.remove();
      $('h1', root).insertAdjacentHTML('afterend', `<div class="setup-actions" id="setup-read-error">
        <span role="alert" id="setup-read-message">${tr("Couldn't load Setup.")}</span>
        <button class="btn" id="setup-retry" aria-describedby="setup-read-message">${tr('Try again')}</button></div>`);
      const retry = $('#setup-retry', root);
      retry.onclick = () => { retry.disabled = true; renderSetup(true); };
      if (!document.activeElement?.matches('input, textarea, select')) retry.focus();
      return;
    }
    state.setup = setup;
  }
  // A lost save reply can leave us here while the feed already lists the first chat.
  // Remember across retries and refreshes that this visit started with no chats.
  if (opening) state.setupOpensFirstChat = !state.setup.done && state.chats.length === 0;
  drawSetup();
}

function setupItem({ state: st, icon, title, body, action = '' }) {
  const mark = st === 'ok' ? '✓' : st === 'todo' ? '!' : st === 'off' ? '–' : '·';
  return `<div class="card setup-item ${st}">
    <div class="setup-mark">${mark}</div>
    <div class="setup-body"><h3>${icon} ${title}</h3><div class="muted">${body}</div>${action ? `<div class="setup-actions">${action}</div>` : ''}</div>
  </div>`;
}

// The setup checklist's `claude` when the server could not ask Claude Code or could not read its answer: its
// `error`, a sentence. The sign-in is unknown then, never "not signed in" (docs/api.md, GET /api/setup).
const claudeUnknown = (c) => (c && c.error ? String(c.error) : '');
// Claude on an Anthropic API key as well as the subscription (#35; docs/api.md, Setup and updates). `using` says
// which one bots run on; a server that does not say has no key, and nothing of one is drawn.
const claudeHasKeys = (c) => !!c && c.installed !== false && (c.using === 'api-key' || c.using === 'subscription' || c.using === 'provider');
// Which of the two Claude connections the Claude models run on, whatever the account default runs on (ADR 267); a
// server from before it says it in `using`.
const claudeConnection = (c) => c.connection || (c.using === 'api-key' ? 'api-key' : 'subscription');
// The providers connected beside Claude (ADR 255, 267): all of them, or the one a server from before them says.
const claudeProviders = (c) => c.providers || (c.provider ? [c.provider] : []);
// Claude on the key: the sentence that says so, and names a subscription that is signed in too as not used.
const claudeOnKey = (c) => `${tr('Claude runs on your Anthropic API key {key}.', { key: `<b>${esc(c.apiKey || '')}</b>` })}${c.subscription === true ? ` ${c.email ? tr("Your Claude subscription ({email}) is signed in too; bots don't use it.", { email: `<b>${esc(c.email)}</b>` }) : tr("Your Claude subscription is signed in too; bots don't use it.")}` : ''}`;
// Claude on the subscription: a saved key, named as not used.
const claudeKeyNote = (c) => (claudeHasKeys(c) && c.apiKey && claudeConnection(c) !== 'api-key' ? ` ${tr("An Anthropic API key ({key}) is saved too; bots don't use it.", { key: `<b>${esc(c.apiKey)}</b>` })}` : '');
// The providers connected, named.
const claudeProviderNote = (c) => (claudeProviders(c).length ? ` ${tr('Connected: {names}.', { names: claudeProviders(c).map((p) => `<b>${esc(p.name)}</b>`).join(', ') })}` : '');
// What is said of Claude's own connection when it is the API key, or null for the subscription.
const claudeOnOwn = (c) => (claudeConnection(c) === 'api-key' ? claudeOnKey(c) : null);
// Whether the Claude models cannot run: the subscription is the connection, and the check says it is signed out (a server from before says only `loggedIn`).
const claudeOut = (c) => claudeConnection(c) === 'subscription' && (c.subscription === false || (c.subscription == null && c.loggedIn === false));
// The subscription is signed out while bots run on a provider's model (`loggedIn` follows the account default): the
// providers connected come first and Claude's sign-in is offered as an extra, never a bare "Not signed in" (#2107).
const claudeOutOnProvider = (c) => claudeOut(c) && c.loggedIn === true && claudeProviders(c).length > 0;
const claudeOutOnProviderSays = (c) => `${claudeProviderNote(c).trim()} ${tr("Claude isn't signed in; sign in to use its models too.")}${claudeKeyNote(c)}`;
// The key's links, none while signing in or while the key box is open (busy).
function claudeKeyActions(c, busy) {
  const here = typeof state === 'undefined' ? {} : state; // the page's state, where the page has one
  if (busy || here.setupProvider || !claudeHasKeys(c)) return [];
  const link = (id, text) => `<button class="link-btn" id="${id}">${text}</button>`;
  const key = claudeConnection(c) === 'api-key';
  const sub = c.subscription === true ? [link('claude-use-sub', tr('Use the subscription instead'))]
    : c.subscription === false && key ? [link('claude-login', tr('Sign in to Claude'))] : [];
  if (key) return [...sub, link('claude-key-remove', tr('Remove the key')), ...claudeProviderLinks(c)];
  return [c.apiKey ? link('claude-use-key', tr('Use the API key instead')) : link('claude-key-new', tr('Use an API key instead')), ...claudeProviderLinks(c)];
}
// The providers connected, each with its way to remove it, and the way to connect another: nothing while the form is open.
function claudeProviderLinks(c) {
  const here = typeof state === 'undefined' ? {} : state;
  if (here.setupProvider || !(here.setup?.providers?.length || claudeProviders(c).length)) return [];
  const link = (id, text, attrs = '') => `<button class="link-btn" id="${id}"${attrs}>${text}</button>`;
  return [
    ...claudeProviders(c).map((p) => link(`claude-provider-remove-${esc(p.preset)}`, tr('Remove {name}', { name: esc(p.name) }), ` data-remove-provider="${esc(p.preset)}"`)),
    link('claude-provider-new', claudeProviders(c).length ? tr('Connect another provider') : tr('Connect a provider')),
  ];
}
// Where the key is pasted: a password field, so it is never shown. inCard: in Settings → Models → Claude.
const claudeKeyBox = (inCard) => `<div class="${inCard ? 'setup-login" style="padding:0;margin:12px 0 0' : 'card setup-login'}">
      <form id="claude-key-form" class="setup-code"><input type="password" name="key" placeholder="sk-ant-…" autocomplete="off" autocapitalize="off" spellcheck="false" required><button class="btn primary" type="submit">${tr('Save')}</button></form>
      <p class="muted settings-hint">${tr('Make one in the Claude Console (console.anthropic.com → API keys). botdot checks it with Anthropic, keeps it encrypted and never shows it again.')}</p>
      <button class="link-btn muted" id="claude-key-cancel">${tr('Cancel')}</button>
    </div>`;
// The same provider form in Setup and Settings → Models → Providers.
const claudeProviderBox = (inCard) => {
  const presets = state.setup?.providers || [];
  // The first one not connected yet; a connected one saved again replaces it.
  const connected = claudeProviders(state.setup?.claude || {}).map((p) => p.preset);
  const saved = (presets.find((p) => !connected.includes(p.id)) || presets[0])?.id;
  const id = inCard ? 'settings-provider' : 'setup-provider';
  return `<div class="${inCard ? 'setup-login' : 'card setup-login'}">
      <form id="claude-provider-form" class="setup-provider">
        <div class="field"><label for="${id}-preset">${tr('Provider')}</label><select name="preset" id="${id}-preset">${presets.map((p) => `<option value="${esc(p.id)}"${p.id === saved ? ' selected' : ''}>${esc(p.id === 'custom' ? tr('Other') : p.name)}</option>`).join('')}</select></div>
        <label class="field" data-provider-address hidden><span>${tr('Server address')}</span><input type="url" name="url" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <label class="field" data-provider-key><span>${tr('API key')}</span><input type="password" name="key" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <div class="provider-roles" hidden>
          <div class="field"><span id="${id}-main">${tr('Main model')}</span>
            <button class="btn provider-main" type="button" data-model-role="main" aria-labelledby="${id}-main ${id}-value" aria-expanded="false" aria-controls="${id}-menu"><span id="${id}-value" data-main-name></span><span class="provider-chevron" aria-hidden="true"></span></button>
          </div>
          <div class="provider-helper">
            <div class="field"><span>${tr('Helper model')}</span><span data-helper-name></span></div>
            <button class="link-btn" type="button" data-model-role="helper" aria-label="${tr('Change helper model')}" aria-expanded="false" aria-controls="${id}-menu">${tr('Change')}</button>
          </div>
          <div class="provider-catalog" id="${id}-menu" hidden>
            <input type="search" role="combobox" aria-label="${tr('Search models')}" placeholder="${tr('Search models')}" aria-autocomplete="list" aria-controls="${id}-choices" aria-expanded="true" autocomplete="off">
            <div class="provider-choices" id="${id}-choices" role="listbox"></div>
            <p class="muted" data-model-empty role="status" hidden>${tr('No models match your search.')}</p>
          </div>
        </div>
        <p class="muted" data-provider-status role="status" hidden></p>
        <div class="provider-actions">
          <button class="link-btn muted" type="button" id="claude-provider-cancel">${tr('Cancel')}</button>
          <button class="btn primary" type="submit" data-provider-submit>${tr('Load models')}</button>
        </div>
      </form>
    </div>`;
};

function wireProviderForm(form, claude, save) {
  const presets = state.setup.providers;
  const address = $('[data-provider-address]', form);
  const key = $('[data-provider-key]', form);
  const roles = $('.provider-roles', form);
  const menu = $('.provider-catalog', form);
  const search = $('input', menu);
  const list = $('[role=listbox]', menu);
  const empty = $('[data-model-empty]', menu);
  const status = $('[data-provider-status]', form);
  const submit = $('[data-provider-submit]', form);
  const buttons = [...form.querySelectorAll('[data-model-role]')];
  $('.provider-chevron', form).innerHTML = ICON.back;
  const selectedPreset = () => presets.find((item) => item.id === form.preset.value);
  const supportsCatalog = state.features?.includes('provider-model-catalog');
  // The saved connection of the preset chosen, to replace: its key and models are reused only at the same address.
  const savedOf = () => claudeProviders(claude).find((item) => item.preset === form.preset.value);
  const reusesKey = () => { const saved = savedOf(); return supportsCatalog && !form.key.value.trim() && saved?.key
    && (!selectedPreset().askUrl || form.url.value.trim().replace(/\/+$/, '') === saved.url); };
  let catalog = null;
  let models = { main: '', helper: '' };
  let role = '';
  let visible = [];
  let active = -1;
  let pending = false;
  let saving = false;
  let revision = 0;

  const name = (id) => catalog?.models.find((item) => item.id === id)?.label || id;
  const ready = () => !!catalog?.models.length;
  function sync() {
    const p = selectedPreset();
    roles.hidden = !ready();
    $('[data-main-name]', form).textContent = name(models.main) || tr('Choose a model');
    $('[data-helper-name]', form).textContent = name(models.helper) || tr('Same as main model');
    const use = p.custom ? tr('Use this provider') : tr('Use {name}', { name: p.name });
    submit.textContent = saving ? tr('Checking…') : ready() ? use : tr('Load models');
    form.key.placeholder = reusesKey() ? tr('Saved key {key}', { key: savedOf().key }) : '';
    $('#claude-provider-cancel', form).disabled = saving;
    submit.disabled = pending || saving || (ready() ? !models.main
      : (!p.keyless && !form.key.value.trim() && !reusesKey()) || (p.askUrl && !form.url.value.trim()));
  }
  function say(message = '') {
    status.textContent = message;
    status.hidden = !message;
  }
  function dismiss(focus = false) {
    const current = buttons.find((button) => button.dataset.modelRole === role);
    current?.setAttribute('aria-expanded', 'false');
    menu.hidden = true;
    role = '';
    if (focus) current?.focus();
  }
  function filter() {
    const words = search.value.toLowerCase().trim().split(/[\s._:/-]+/).filter(Boolean);
    const choices = role === 'helper' ? [{ id: '', label: tr('Same as main model') }, ...catalog.models] : catalog.models;
    visible = choices.filter(({ id, label }) => words.every((word) => (label + ' ' + id).toLowerCase().includes(word)));
    active = -1;
    search.removeAttribute('aria-activedescendant');
    list.setAttribute('aria-label', role === 'main' ? tr('Main model') : tr('Helper model'));
    list.innerHTML = visible.map(({ id, label }, index) => `<div class="provider-option" id="${list.id}-${index}" role="option" data-index="${index}" aria-selected="${id === models[role]}"><span>${esc(label)}</span>${id === models[role] ? `<span aria-hidden="true">${ICON.copied}</span>` : ''}</div>`).join('');
    list.scrollTop = 0;
    empty.hidden = visible.length > 0;
  }
  function choose(index) {
    if (!visible[index]) return;
    models[role] = visible[index].id;
    dismiss(true);
    sync();
  }
  buttons.forEach((button) => {
    button.onclick = () => {
      if (saving) return;
      const next = button.dataset.modelRole;
      const wasOpen = role === next;
      dismiss();
      if (wasOpen) return;
      role = next;
      button.setAttribute('aria-expanded', 'true');
      button.parentElement.after(menu);
      menu.hidden = false;
      search.value = '';
      filter();
      search.focus();
    };
  });
  search.oninput = filter;
  search.onkeydown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); dismiss(true); }
    if (e.key === 'Enter') { e.preventDefault(); if (active >= 0 || visible.length === 1) choose(Math.max(0, active)); }
    if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    if (!visible.length) return;
    const step = e.key === 'ArrowDown' ? 1 : -1;
    list.children[active]?.classList.remove('active');
    active = active < 0 ? (step > 0 ? 0 : visible.length - 1) : (active + step + visible.length) % visible.length;
    const option = list.children[active];
    option.classList.add('active');
    search.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  };
  list.onclick = (event) => {
    const option = event.target.closest('[data-index]');
    if (option) choose(Number(option.dataset.index));
  };
  function reset() {
    revision++;
    pending = false;
    catalog = null;
    dismiss();
    say();
    sync();
  }
  function fit() {
    const p = selectedPreset();
    address.hidden = !p.askUrl;
    form.url.required = !!p.askUrl;
    form.url.placeholder = p.url || 'https://…';
    key.hidden = !!p.keyless;
    form.key.required = !p.keyless && !supportsCatalog;
    if (p.askUrl && savedOf()?.url) form.url.value = savedOf().url;
    reset();
  }
  form.preset.onchange = () => { form.url.value = ''; form.key.value = ''; fit(); };
  form.url.oninput = form.key.oninput = reset;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const p = selectedPreset();
    const body = { preset: p.id, key: form.key.value };
    if (p.askUrl) body.url = form.url.value;
    if (reusesKey()) body.reuseKey = true;
    if (ready()) {
      saving = true;
      form.preset.disabled = form.key.disabled = form.url.disabled = true;
      sync();
      await save({ ...body, big: models.main, small: models.helper || models.main });
      if (!form.isConnected) return;
      form.preset.disabled = form.key.disabled = form.url.disabled = false;
      saving = false;
      sync();
      return;
    }
    const request = ++revision;
    pending = true;
    say(tr('Loading models…'));
    sync();
    try {
      let result;
      if (supportsCatalog) result = await api('/setup/claude/provider/models', { method: 'POST', body });
      else {
        const was = savedOf();
        const previous = was && (!was.url || was.url === form.url.value.trim().replace(/\/+$/, '')) ? was : null;
        result = { main: previous?.big || p.big, helper: previous?.small || p.small,
          models: [...new Set([previous?.big, previous?.small, p.big, p.small].filter(Boolean))].map((id) => ({ id, label: id })) };
      }
      if (request !== revision || !form.isConnected) return;
      catalog = result;
      models = { main: result.main || '', helper: result.helper || '' };
      say(result.limited ? tr('Model list unavailable. Showing known models.')
        : ready() ? '' : tr('No models available from this provider.'));
    } catch (error) {
      if (request === revision && form.isConnected) say(error.message);
    } finally {
      if (request === revision && form.isConnected) {
        pending = false;
        sync();
        if (ready()) {
          if (!models.main) buttons[0].click();
          else buttons[0].focus();
        }
      }
    }
  };
  fit();
}

// The key's links and box in root, for Setup and Settings → Models → Claude; redraw draws root again from state.setup.
function wireClaudeKey(root, c, redraw, changed = redraw) {
  const on = (sel, fn) => { const el = $(sel, root); if (el) el.onclick = fn; };
  const ask = async (call, said, keepOpen = false) => {
    try {
      const r = await call();
      state.setupKey = false;
      state.setupProvider = false;
      state.setup.claude = r.claude;
      if (state.features?.includes('llm-provider')) { // the models of a connected or removed provider come and go
        const cfg = await api('/settings').catch(() => null);
        if (cfg) {
          Object.assign(state, { settings: cfg.settings, models: cfg.models, efforts: cfg.efforts, catalog: cfg.catalog, providers: cfg.providers });
          const settings = $('#view-settings');
          if (settings) redrawDefaultModel(settings);
        }
      }
      toastClaude(r.claude, said);
    } catch (err) { toast(err.message, true); if (!keepOpen) redraw(); return; }
    changed();
  };
  on('#claude-key-new', () => { state.setupKey = true; state.setupProvider = false; redraw(); });
  on('#claude-key-cancel', () => { state.setupKey = false; redraw(); });
  on('#claude-provider-new', () => { state.setupProvider = true; state.setupKey = false; redraw(); });
  on('#claude-provider-cancel', () => { state.setupProvider = false; redraw(); });
  // Each connected provider can be taken away: a model of it then runs as the default model does (ADR 267).
  $$('[data-remove-provider]', root).forEach((button) => {
    button.onclick = async () => {
      const preset = button.dataset.removeProvider;
      const name = claudeProviders(c).find((p) => p.preset === preset)?.name || preset;
      if (!(await askFirst(tr('Remove {name}? Bots on its models will run on the default model instead.', { name }), tr('Remove')))) return;
      ask(() => api(`/setup/claude/provider/${encodeURIComponent(preset)}`, { method: 'DELETE' }), tr('Provider removed'));
    };
  });
  on('#claude-use-key', () => ask(() => api('/setup/claude/use', { method: 'PUT', body: { use: 'api-key' } }), tr('Bots now run on your API key')));
  on('#claude-use-sub', () => ask(() => api('/setup/claude/use', { method: 'PUT', body: { use: 'subscription' } }), tr('Bots now run on your Claude subscription')));
  on('#claude-key-remove', async () => {
    if (!(await askFirst(c.subscription === true ? tr('Remove the API key? Bots will run on your Claude subscription.') : tr("Remove the API key? Bots can't run until you sign in to Claude or save a key again."), tr('Remove')))) return;
    ask(() => api('/setup/claude/key', { method: 'DELETE' }), tr('API key removed'));
  });
  const pform = $('#claude-provider-form', root);
  // Saving adds the provider and the server decides what runs (ADR 267): the answer already says it, the page only redraws.
  if (pform) wireProviderForm(pform, c, (body) => ask(() => api('/setup/claude/provider', { method: 'PUT', body }), tr('Connected. Its models are in the Model list.'), true));
  const form = $('#claude-key-form', root);
  if (form) {
    form.key.focus();
    form.onsubmit = (e) => {
      e.preventDefault();
      const btn = form.querySelector('button');
      btn.disabled = true;
      btn.textContent = tr('Checking…');
      ask(() => api('/setup/claude/key', { method: 'PUT', body: { key: form.key.value } }), tr('Saved. Bots now run on your API key'));
    };
  }
}
// First start, or Claude is known to be signed out and there is no other model connection.
// A selected plan is managed in Settings.
const setupModelReady = (s) => s.modelReady ?? !!(s.chatgptReady || (s.claude?.loggedIn && !claudeUnknown(s.claude)));
const opensSetup = (s) => !!s && (!s.done || (!s.chatgptModel && !claudeUnknown(s.claude) && !setupModelReady(s)));

const PROJECT_KEY_PATH = '/setup/openai-project-key';
const MISTRAL_KEY_PATH = '/setup/mistral-api-key';
const CUSTOM_RESPONSES_PATH = '/setup/custom-responses';
const customChatCompletions = () => state.features?.includes('custom-chat-completions');
const customConnectionsTitle = () => customChatCompletions() ? tr('Custom model connections') : tr('Custom Responses');
const customProtocolLabel = (protocol) => protocol === 'chat-completions' ? tr('Chat Completions') : tr('Responses');

function wireCustomResponses(area, connections, onChanged) {
  let editing = null;
  const allowsChat = customChatCompletions();
  const formHTML = (entry) => `<form class="setup-provider" autocomplete="off">
    <label class="field">${tr('Name')}<input type="text" name="name" value="${esc(entry.name || '')}" maxlength="60" required></label>
    <label class="field">${tr('Base URL')}<input type="url" name="baseUrl" value="${esc(entry.baseUrl || '')}" maxlength="2000" autocapitalize="off" spellcheck="false" required></label>
    ${allowsChat ? `<label class="field">${tr('API type')}<select name="protocol">
      ${['responses', 'chat-completions'].map((protocol) => `<option value="${protocol}"${entry.protocol === protocol ? ' selected' : ''}>${customProtocolLabel(protocol)}</option>`).join('')}
    </select></label>` : ''}
    <label class="field">${tr('API key (optional)')}<input type="password" name="key" autocomplete="off" maxlength="4096" autocapitalize="off" spellcheck="false"></label>
    ${entry.hasKey ? `<label class="toggle"><input type="checkbox" name="clearKey"> ${tr('Remove key')}</label>` : ''}
    <label class="field">${tr('Model ID')}<input type="text" name="model" value="${esc(entry.model || '')}" maxlength="256" autocapitalize="off" spellcheck="false" required></label>
    <button class="link-btn" type="button" data-load-models>${tr('Load models')}</button>
    <select aria-label="${esc(tr('Choose a model'))}" data-discovered-models hidden></select>
    <div class="provider-actions">
      <button class="link-btn" type="button" data-cancel-response>${tr('Cancel')}</button>
      <button class="btn primary" type="submit">${tr('Verify and save')}</button>
    </div>
  </form>`;
  const line = (entry) => entry.status === 'ready' ? '' : entry.status === 'limited' ? tr('On hold') : tr('Not connected');
  const apiLine = (entry) => {
    const api = customProtocolLabel(entry.protocol);
    return entry.status !== 'invalid' && entry.capabilities?.streamingText && entry.capabilities?.functionTools
      ? tr('{api} verified for streamed text and function tools', { api }) : api;
  };
  function draw(focus) {
    area.innerHTML = `${connections.map((entry) => `<div data-response-connection="${esc(entry.id)}">
      <div><b>${esc(entry.name)}</b>${line(entry) ? ` <span class="muted">${line(entry)}</span>` : ''}</div>
      <div class="muted">${esc(entry.model)}</div>
      ${allowsChat && editing?.id !== entry.id ? `<div class="muted">${esc(apiLine(entry))}</div>` : ''}
      ${editing?.id === entry.id ? formHTML(editing) : `<div class="setup-actions">
        <button type="button" class="link-btn" data-edit-response>${entry.status === 'invalid' ? tr('Reconnect') : tr('Edit')}</button>
        <button type="button" class="link-btn" data-remove-response>${tr('Remove')}</button>
      </div>`}
    </div>`).join('')}
    ${editing && !editing.id ? formHTML(editing) : `<button type="button" class="btn sm" data-add-response>${tr('Add connection')}</button>`}
    <p role="status" hidden></p>`;
    const form = $('form', area);
    if (form) wireForm(form);
    $('[data-add-response]', area)?.addEventListener('click', () => { editing = {}; draw('input'); });
    for (const [index, row] of $$('[data-response-connection]', area).entries()) {
      const entry = connections[index];
      $('[data-edit-response]', row)?.addEventListener('click', () => { editing = entry; draw('input'); });
      $('[data-remove-response]', row)?.addEventListener('click', async () => {
        if (await askFirst(tr('Work on this connection will wait until you choose another model.'), tr('Remove'))) {
          perform(() => api(`${CUSTOM_RESPONSES_PATH}/${entry.id}`, { method: 'DELETE' }), apply);
        }
      });
    }
    if (focus) $(focus, area)?.focus();
  }
  function wireForm(form) {
    const fields = form.elements;
    const found = $('[data-discovered-models]', form);
    const keyValue = () => fields.clearKey?.checked ? { key: '' } : fields.key.value ? { key: fields.key.value } : {};
    const protocolValue = () => allowsChat ? { protocol: fields.protocol.value } : {};
    for (const field of [fields.baseUrl, fields.key, fields.clearKey]) field?.addEventListener('input', () => { found.hidden = true; });
    fields.clearKey?.addEventListener('change', () => {
      fields.key.disabled = fields.clearKey.checked;
      if (fields.clearKey.checked) fields.key.value = '';
    });
    found.onchange = () => {
      if (!found.value) return;
      fields.model.value = found.value;
      found.hidden = true;
      fields.model.focus();
    };
    $('[data-cancel-response]', form).onclick = () => {
      const focus = editing.id ? `[data-response-connection="${editing.id}"] [data-edit-response]` : '[data-add-response]';
      editing = null;
      draw(focus);
    };
    $('[data-load-models]', form).onclick = () => {
      if (!fields.baseUrl.reportValidity()) return;
      perform(() => api(`${CUSTOM_RESPONSES_PATH}/models`, { method: 'POST', body: { id: editing.id, baseUrl: fields.baseUrl.value, ...protocolValue(), ...keyValue() } }),
        ({ models }) => {
          found.hidden = !models.length;
          if (!models.length) { say(tr('No model list. Enter a model ID.'), true); return; }
          found.innerHTML = `<option value="">${tr('Choose a model')}</option>${models.map((model) => `<option>${esc(model)}</option>`).join('')}`;
          if (models.includes(fields.model.value)) found.value = fields.model.value;
          found.disabled = false;
          found.focus();
        }, tr('Loading models…'));
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      const { id } = editing;
      const body = { name: fields.name.value, baseUrl: fields.baseUrl.value, model: fields.model.value, ...protocolValue(), ...keyValue() };
      fields.key.value = '';
      perform(() => api(id ? `${CUSTOM_RESPONSES_PATH}/${id}` : CUSTOM_RESPONSES_PATH, { method: id ? 'PUT' : 'POST', body }), apply);
    };
  }
  function say(text, error = false) {
    const status = $('[role="status"]', area);
    status.hidden = !text;
    status.classList.toggle('warn-text', error);
    status.textContent = text;
  }
  async function perform(action, done, status = tr('Checking…')) {
    const controls = $$('button, input, select', area).filter((control) => !control.disabled);
    controls.forEach((control) => { control.disabled = true; });
    say(status);
    try {
      const result = await action();
      if (area.isConnected) { say(''); await done(result); }
    } catch (error) { say(error.message, true); }
    finally { controls.forEach((control) => { control.disabled = false; }); }
  }
  async function apply(data) {
    connections = data.connections;
    editing = null;
    draw('[data-add-response]');
    await onChanged(connections);
  }
  draw();
}

function projectKeyLine(connection) {
  const { status, key } = connection;
  if (status === 'ready') return tr('Connected ({key})', { key });
  if (status === 'invalid') return tr('Key rejected ({key})', { key });
  if (status === 'limited') return tr('Temporarily on hold ({key})', { key });
  return tr('Not connected');
}

function wireModelKey(area, connection, { path, connect }, changed) {
  if (!area || !connection) return;
  let editing = false;
  function draw(error = '') {
    area.innerHTML = `${editing ? `<form class="setup-provider">
        <label class="field"><span>${tr('API key')}</span><input type="password" name="key" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="4096" required></label>
        <div class="provider-actions"><button type="button" class="link-btn muted" data-key-cancel>${tr('Cancel')}</button><button type="submit" class="btn primary">${tr('Verify and save')}</button></div>
      </form>` : `<div class="setup-actions">
        <button type="button" class="btn sm" data-key-edit>${connection.key ? tr('Replace key') : connect}</button>
        ${connection.key ? `<button type="button" class="link-btn" data-key-check>${tr('Verify key')}</button><button type="button" class="link-btn" data-key-remove>${tr('Remove key')}</button>` : ''}
      </div>`}<p class="muted" role="status" ${error ? '' : 'hidden'}>${esc(error)}</p>`;
    const form = $('form', area);
    if (form) {
      form.onsubmit = (event) => {
        event.preventDefault();
        const input = $('input', form);
        const key = input.value;
        input.value = '';
        mutate('PUT', { key });
      };
      $('[data-key-cancel]', area).onclick = () => { editing = false; draw(); $('[data-key-edit]', area)?.focus(); };
    } else {
      $('[data-key-edit]', area).onclick = () => { editing = true; draw(); $('input', area)?.focus(); };
      if (connection.key) {
        $('[data-key-check]', area).onclick = () => mutate('POST');
        $('[data-key-remove]', area).onclick = async () => {
          if (await askFirst(tr('Work on this key will wait until you connect a key or choose another model.'), tr('Remove key'))) mutate('DELETE');
        };
      }
    }
  }
  async function mutate(method, body) {
    const buttons = $$('button', area);
    buttons.forEach((button) => { button.disabled = true; });
    const message = $('[role="status"]', area);
    message.hidden = false;
    message.textContent = tr('Checking…');
    let error = '';
    try { connection = await api(path, { method, body }); editing = false; }
    catch (e) {
      error = e.message;
      if (method === 'POST') connection = await api(path).catch(() => connection);
    }
    if (area.isConnected) {
      await changed(connection, error);
      if (area.isConnected) draw(error);
    }
  }
  draw();
}
function wireOpenAIProjectKey(root, connection, changed) {
  wireModelKey($('[data-openai-project-key]', root), connection, { path: PROJECT_KEY_PATH, connect: tr('Connect OpenAI') }, changed);
}

const VIBE_PLAN_PATH = '/setup/vibe-plan';
function vibeLine(plan) {
  return plan.login ? tr('Waiting for sign-in') : plan.status === 'ready' ? tr('Connected') : tr('Not connected');
}

function wireVibePlan(area, plan, changed) {
  if (!area || !plan) return;
  let timer, revision = 0;
  function draw(error = '') {
    clearTimeout(timer);
    const { login } = plan;
    const ready = plan.status === 'ready';
    const action = login
      ? `${login.checking ? tr('Checking…') : `<a class="btn sm" href="${esc(login.url)}" target="_blank" rel="noopener noreferrer">${tr('Open the sign-in page')}</a>
          <strong>${esc(login.code)}</strong> <span class="muted">${tr('Waiting for sign-in')}</span>`}
        <button type="button" class="link-btn" data-cancel>${tr('Cancel')}</button>`
      : `<button type="button" class="btn sm" data-start>${ready ? tr('Sign in again') : tr('Sign in with Mistral')}</button>
        ${ready ? `<button type="button" class="link-btn" data-out>${tr('Sign out')}</button>` : ''}`;
    area.innerHTML = `<div class="setup-actions">${action}</div><p role="status" class="muted">${esc(error || plan.error || '')}</p>`;
    if (login) {
      $('[data-cancel]', area).onclick = () => update('DELETE', '/login');
      timer = setTimeout(() => update('GET', ''), 1500);
    } else {
      $('[data-start]', area).onclick = () => update('POST', '/login');
      if (ready) $('[data-out]', area).onclick = async () => {
        if (await askFirst(tr('Work on Mistral Vibe will wait until you sign in again or choose another model.'), tr('Sign out'))) update('DELETE', '');
      };
    }
  }
  async function update(method, suffix) {
    if (!area.isConnected) return;
    clearTimeout(timer);
    const mine = ++revision;
    const tab = method === 'POST' ? window.open('about:blank', '_blank') : null;
    if (tab) tab.opener = null;
    if (method !== 'GET') {
      $$('button', area).forEach(button => { button.disabled = true; });
      $('[role="status"]', area).textContent = tr('Checking…');
    }
    try {
      const next = await api(VIBE_PLAN_PATH + suffix, { method });
      if (mine !== revision || !area.isConnected) { tab?.close(); return; }
      if (tab && next.login?.url) tab.location.replace(next.login.url);
      else tab?.close();
      const redraw = plan.login?.checking !== next.login?.checking || method !== 'GET' || !next.login;
      plan = next;
      if (!plan.login) await changed(plan);
      if (!area.isConnected) return;
      if (redraw) draw();
      else timer = setTimeout(() => update('GET', ''), 1500);
    } catch (e) {
      tab?.close();
      if (mine === revision && area.isConnected) draw(e.message);
    }
  }
  draw();
}

function wireMistralKey(root, connection, changed) {
  wireModelKey($('[data-mistral-api-key]', root), connection, { path: MISTRAL_KEY_PATH, connect: tr('Connect {app}', { app: 'Mistral' }) }, changed);
}

// Setup's Claude item: signed in, a check that could not tell (its sentence, and the way to sign in stays), or the step to do.
// keyOpen: the API key's box is open.
function claudeSetupItem(c, signingIn, keyOpen = false, hasAlternatives = false) {
  const signIn = c.installed === false || signingIn ? '' : `<button class="btn${hasAlternatives ? '' : ' primary'}" id="claude-login">${tr('Sign in to Claude')}</button>`;
  const keys = claudeKeyActions(c, signingIn || keyOpen);
  const links = (list) => list.join(' ');
  if (claudeUnknown(c)) return setupItem({ state: 'todo', icon: '✳︎', title: 'Claude', body: esc(claudeUnknown(c)), action: [signIn, links(keys)].filter(Boolean).join(' ') });
  if (hasAlternatives && !c.loggedIn) return setupItem({
    state: 'off', icon: '✳︎', title: 'Claude',
    body: c.installed === false ? tr("Claude Code isn't installed on this machine.") : claudeProviderNote(c) + claudeKeyNote(c),
    action: [signIn, links(keys)].filter(Boolean).join(' '),
  });
  if (claudeOnOwn(c)) return setupItem({ state: 'ok', icon: '✳︎', title: 'Claude', body: claudeOnOwn(c) + claudeProviderNote(c), action: links(keys) });
  return c.loggedIn
    ? setupItem({
      state: 'ok', icon: '✳︎', title: 'Claude',
      body: claudeOutOnProvider(c) ? claudeOutOnProviderSays(c) : (claudeOut(c) ? tr("Not signed in, so Claude's models can't run.") : c.fromEnv ? tr("Signed in with a token from the server's settings.") : c.email ? tr('Signed in with {email}.', { email: `<b>${esc(c.email)}</b>` }) : tr('Signed in.')) + claudeKeyNote(c) + claudeProviderNote(c),
      // The subscription is signed out and bots run on a provider: Sign in, as in Settings → Models → Claude, never a Sign out of a session that isn't there.
      action: claudeOut(c) ? [signIn, links(keys)].filter(Boolean).join(' ')
        : links([...(c.fromEnv ? [] : [`<button class="link-btn" id="claude-switch">${tr('Use another account')}</button>`, `<button class="link-btn" id="claude-logout">${tr('Sign out')}</button>`]), ...keys]),
    })
    : setupItem({
      state: 'todo', icon: '✳︎', title: tr('Sign in to Claude'),
      body: c.installed === false ? tr("Claude Code isn't installed on this machine, so bots can't run.") : `${tr('Your bots run on your Claude subscription. Sign in once; it stays signed in.')}${claudeHasKeys(c) ? ` ${tr('Or run them on an Anthropic API key.')}` : ''}${claudeKeyNote(c)}${claudeProviderNote(c)}`,
      action: [signIn, links(keys)].filter(Boolean).join(' '),
    });
}
// What the page says after a sign-in or a sign-out, from the status the server answered: its own sentence when
// that check could not tell.
function toastClaude(c, said) {
  if (claudeUnknown(c)) toast(claudeUnknown(c), true); else toast(said);
}

// Keep Setup open with its unsaved name and model choices while the admin edits the machine.
function setupAdminLinks() {
  if (!state.adminSetup) return '';
  const link = (section, label) => `<a href="/admin#${section}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  return `<details class="setup-fold"><summary>${tr('Optional admin settings')}</summary>
    ${link('composio', tr('Connect apps with Composio'))}
    ${link('boat', tr('Boat PC on boat.dev'))}
    ${link('group-router', tr('Jev via OpenRouter'))}
    ${link('feedback', tr('Feedback to the developers'))}
  </details>`;
}

function drawSetup() {
  const root = $('#view-setup');
  const s = state.setup;
  const c = s.claude || {};
  const a = s.access || {};
  const dev = deviceTimezone();
  const now = new Date().toLocaleTimeString(I18n.locale, { timeZone: s.timezone, hour: '2-digit', minute: '2-digit' });
  const signingIn = !!state.setupLogin;

  const ready = setupModelReady(s);
  const justConnected = ready && !s.done && $('#setup-done', root)?.disabled;
  function connectionItem(title, connection, line, controls) {
    const { status } = connection;
    return setupItem({
      state: status === 'ready' ? 'ok' : ['invalid', 'limited'].includes(status) ? 'todo' : 'off',
      icon: '', title, body: (status === 'disconnected' ? '' : esc(line(connection))) + controls,
    });
  }
  const projectKey = s.openaiProjectKey;
  const project = state.features?.includes('openai-project-key') && projectKey
    ? connectionItem(tr('OpenAI project key'), projectKey, projectKeyLine, '<div data-openai-project-key></div>') : '';
  const vibe = state.features?.includes('vibe-plan') && s.vibePlan
    ? connectionItem('Mistral Vibe', s.vibePlan, vibeLine, '<div data-vibe-plan></div>') : '';
  const mistralKey = s.mistralApiKey;
  const mistral = state.features?.includes('mistral-api-key') && mistralKey
    ? connectionItem('Mistral', mistralKey, projectKeyLine, '<div data-mistral-api-key></div>') : '';
  const googleSignIn = s.agyGoogle;
  const google = state.features?.includes('agy-google') && googleSignIn
    ? connectionItem('Google', googleSignIn, googleLine, '<div data-google-sign-in></div>') : '';
  const responses = state.features?.includes('custom-responses') && Array.isArray(s.customResponses) ? setupItem({
    state: s.customResponses.some(({ status }) => status !== 'ready') ? 'todo' : s.customResponses.length ? 'ok' : 'off', icon: '', title: customConnectionsTitle(),
    body: '<div data-custom-responses></div>',
  }) : '';
  const keyOpen = !!state.setupKey && !signingIn;
  const alternatives = !!(s.chatgpt || project || vibe || mistral || (google && googleSignIn.status !== 'unavailable') || responses);
  const claude = claudeSetupItem(c, signingIn, keyOpen, alternatives)
    + (keyOpen ? claudeKeyBox(false) : '') + (state.setupProvider && !signingIn ? claudeProviderBox(false) : '');
  const loginBox = signingIn ? `<div class="card setup-login">
      <ol>
        <li><a class="btn primary" href="${esc(state.setupLogin.url)}" target="_blank" rel="noopener">${tr('Open the sign-in page')}</a><span class="muted">${tr('Sign in, allow access, and copy the code it shows.')}</span></li>
        <li><form id="claude-code-form" class="setup-code"><input type="text" name="code" placeholder="${tr('Paste the code here')}" autocomplete="off" autocapitalize="off" spellcheck="false" required><button class="btn primary" type="submit">${tr('Sign in')}</button></form></li>
      </ol>
      <button class="link-btn muted" id="claude-cancel">${tr('Cancel')}</button>
    </div>` : '';

  // Keep saved connections, failed checks and unfinished sign-ins in view, even when another model is ready.
  const main = [], other = [], unavailable = [];
  function choice(html, unused, missing = false) {
    if (!html) return;
    if (missing) unavailable.push(html);
    else if (ready && unused) other.push(html);
    else main.push(html);
  }
  if (s.chatgpt) choice('<div id="chatgpt-setup"></div>', !s.chatgpt.connections.length && !s.chatgpt.signingIn && !['failed', 'denied'].includes(s.chatgpt.signInResult));
  choice(claude + loginBox, !c.loggedIn && !c.error && !c.apiKey && !claudeProviders(c).length && !signingIn && !keyOpen && !state.setupProvider, c.installed === false);
  choice(project, projectKey?.status === 'disconnected');
  choice(vibe, s.vibePlan?.status === 'disconnected' && !s.vibePlan.login && !s.vibePlan.error);
  choice(mistral, mistralKey?.status === 'disconnected');
  choice(google, googleSignIn?.status === 'disconnected' && !googleSignIn.signIn, googleSignIn?.status === 'unavailable');
  choice(responses, !s.customResponses?.length);
  const fold = (label, items) => items.length ? `<details class="setup-fold"><summary>${label}</summary>${items.join('')}</details>` : '';
  const finishBlock = `<div class="setup-next">
    ${chiefNameSetupItem(s, $('#chief-name', root)?.value)}
    ${s.done ? '' : `<div id="setup-admin">${setupAdminLinks()}</div>`}
    <span class="req-error" role="alert" id="setup-save-error" hidden></span>
    <button class="btn primary" id="setup-done" ${ready ? '' : 'disabled'}>${s.done ? tr('Back to your bots') : tr('Meet your Chief of Staff')}</button>
  </div>`;

  const computers = !s.docker?.ok
    ? setupItem({ state: 'off', icon: '🖥', title: tr('Bot computers'), body: tr("{why}, so bots can't have their own desktop. Everything else works.", { why: esc(s.docker?.error || tr('Docker is not available')) }) })
    : setupItem({ state: 'ok', icon: '🖥', title: tr('Bot computers'), body: s.docker.image ? tr('Ready. Any bot can get its own desktop with a browser (turn it on in the bot’s settings).') : tr('Ready. The desktop downloads the first time a bot needs one, which takes a few minutes once.') });

  // Without Advanced (ADR 205): the phone is a QR code to scan, and nothing about Tailscale, Docker or the extras.
  const adv = advanced();
  const scan = a.qr ? `<div class="setup-qr">${a.qr}</div>` : '';
  let phone;
  if (!adv && a.qr) {
    phone = setupItem({ state: 'ok', icon: '📱', title: tr('Your phone'), body: `${tr('Scan this with your phone, open it, and choose <b>Add to Home Screen</b>.')}${scan}` });
  } else if (!adv) {
    phone = setupItem({ state: 'off', icon: '📱', title: tr('Your phone'), body: tr('botdot opens only on this computer for now. Whoever set up botdot can make it reach your phone.') });
  } else if (a.tailnet) {
    phone = setupItem({
      state: 'ok', icon: '📱', title: tr('Your phone'),
      body: tr('Private on your tailnet at {address}, and only your passkey signs in to your account.<br>On your phone, open it and choose <b>Add to Home Screen</b> to use it like an app.', { address: `<b>https://${esc(a.host)}</b>` }),
    });
  } else if (a.public) {
    phone = setupItem({ state: 'ok', icon: '📱', title: tr('Your phone'), body: tr('Open {address} on your phone and choose <b>Add to Home Screen</b>.', { address: `<b>https://${esc(a.public)}</b>` }) });
  } else if (a.tailnetHost) {
    phone = setupItem({ state: 'ok', icon: '📱', title: tr('Your phone'), body: tr('Also private on your tailnet at {address}. Open it on your phone and choose <b>Add to Home Screen</b>.', { address: `<b>https://${esc(a.tailnetHost)}</b>` }) });
  } else {
    phone = setupItem({
      state: 'off', icon: '📱', title: tr('Your phone'),
      body: a.docker ? tr('botdot only opens on this machine for now. To use it from your phone, privately, run the installer again: it sets up Tailscale for you.')
        : tr('botdot only opens on this machine for now. To use it from your phone, privately, install {tailscale}, then run {command} and add the address it shows to {setting}.', { tailscale: '<a href="https://tailscale.com/download" target="_blank" rel="noopener">Tailscale</a>', command: `<span class="mono">tailscale serve --bg ${esc(a.port)}</span>`, setting: '<span class="mono">BOT_DOT_ALLOWED_HOSTS</span>' }),
    });
  }

  const tz = setupItem({
    state: 'ok', icon: '🕒', title: tr('Time zone'),
    body: `${tr("Schedules run on {zone} time (it's {time} there).", { zone: `<b>${esc(s.timezone)}</b>`, time: esc(now) })}${dev && dev !== s.timezone ? ` ${tr('Your device is on {zone}.', { zone: esc(dev) })}` : ''}`,
    action: dev && dev !== s.timezone ? `<button class="btn sm" id="tz-use">${tr('Use {zone}', { zone: esc(dev) })}</button>` : '',
  });

  const bw = s.bitwarden || {};
  const extras = [
    setupItem({ state: bw.configured ? 'ok' : 'off', icon: '🛡', title: 'Bitwarden', body: bw.configured ? (bw.unlocked ? tr('Connected. Bots use its logins and cards without seeing them.') : tr('Connected, locked: unlock it when botdot asks. Bots use its logins and cards without seeing them.')) : tr('Let bots use your logins, cards and identities without ever seeing them.'), action: `<button class="btn sm" data-setup-go="vault">${bw.configured ? tr('Open') : tr('Set up')}</button>` }),
  ];

  root.innerHTML = `
    ${PAGE_BACK}
    <div class="section-head"><div><h1>${tr('Setup')}</h1></div></div>
    <div class="setup-connections">
      <h2 class="page-sub">${ready ? tr('Model connected') : tr('Choose one model connection')}</h2>
      ${ready ? finishBlock : ''}
      ${main.join('')}
      ${ready ? '' : finishBlock}
      ${fold(tr('Other connections'), other)}
      ${fold(tr('Unavailable connections'), unavailable)}
      <details class="setup-fold">
        <summary>${tr('More options')}</summary>
        ${adv ? computers : ''}${phone}${tz}
        ${adv ? `<h3 class="page-sub">${tr('Extras')}</h3>
        ${extras.join('')}` : ''}
      </details>
    </div>
    ${botStatesCard()}
    ${state.bots.length ? '' : `<p class="muted settings-hint">${tr('Moving from another botdot?')} <button type="button" class="link-btn" id="restore-open">${tr('Restore a backup')}</button></p>`}`;

  if (justConnected) {
    root.scrollTop = 0;
    $('#setup-done', root).focus({ preventScroll: true });
  }
  const redraw = () => drawSetup();
  const onClick = (sel, fn) => { const el = $(sel, root); if (el) el.onclick = fn; };
  // Only GET /setup knows whether a change made this account ready.
  const reload = () => renderSetup(true);
  wireClaudeKey(root, c, redraw, reload);
  if (s.chatgpt) drawChatgptCard($('#chatgpt-setup', root), true);
  const customArea = $('[data-custom-responses]', root);
  if (customArea) wireCustomResponses(customArea, s.customResponses, reload);
  // A refused new key leaves the editor and its error in place. A failed check can also invalidate a saved
  // connection, in which case refresh the account readiness and keep the error beside the updated controls.
  const afterConnectionChange = (before, selector) => async (status, error) => {
    if (!error) return reload();
    if (status.status === before.status) return;
    await reload();
    const message = $(selector + ' [role="status"]', root);
    if (message) { message.textContent = error; message.hidden = false; }
  };
  wireOpenAIProjectKey(root, projectKey, afterConnectionChange(projectKey, '[data-openai-project-key]'));
  wireVibePlan($('[data-vibe-plan]', root), s.vibePlan, reload);
  wireMistralKey(root, mistralKey, afterConnectionChange(mistralKey, '[data-mistral-api-key]'));
  wireGoogleSignIn($('[data-google-sign-in]', root), googleSignIn, afterConnectionChange(googleSignIn, '[data-google-sign-in]'), true);
  onClick('#restore-open', openRestoreDialog);
  onClick('#setup-admin', (event) => {
    // The recipient in the Feedback form can change in the other tab.
    if (event.target.closest('a')) window.addEventListener('focus', showAdminLink, { once: true });
  });
  onClick('#claude-login', async (e) => {
    e.target.disabled = true;
    e.target.textContent = tr('Starting…');
    try { state.setupLogin = await api('/setup/claude/login', { method: 'POST' }); } catch (err) { toast(err.message, true); }
    redraw();
  });
  onClick('#claude-switch', async () => {
    try { state.setupLogin = await api('/setup/claude/login', { method: 'POST' }); state.setup.claude = { ...c, loggedIn: false }; } catch (err) { toast(err.message, true); }
    redraw();
  });
  onClick('#claude-logout', async () => {
    // Ask with a fresh count of what's running, since signing out stops it.
    let running = 0;
    try { running = (await api('/setup')).running || 0; } catch { /* ask anyway */ }
    const stops = running ? `\n\n${trn(running, 'A bot is working right now; it will be stopped.', '{n} bots are working right now; they will be stopped.')}` : '';
    if (!(await askFirst(`${tr("Sign out of Claude? Bots can't run until you sign in again.")}${stops}`, tr('Sign out')))) return;
    try {
      const r = await api('/setup/claude', { method: 'DELETE' });
      state.setup.claude = r.claude;
      toastClaude(r.claude, tr('Signed out of Claude'));
    } catch (err) { toast(err.message, true); }
    renderSetup(true);
  });
  onClick('#claude-cancel', async () => {
    state.setupLogin = null;
    api('/setup/claude/login', { method: 'DELETE' }).catch(() => {});
    renderSetup(true);
  });
  const form = $('#claude-code-form', root);
  if (form) {
    form.code.focus();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button');
      btn.disabled = true;
      btn.textContent = tr('Signing in…');
      try {
        const r = await api('/setup/claude/code', { method: 'POST', body: { code: form.code.value } });
        state.setupLogin = null;
        state.setup.claude = r.claude;
        toastClaude(r.claude, r.claude.email ? tr('Signed in to Claude as {email}', { email: r.claude.email }) : tr('Signed in to Claude'));
      } catch (err) {
        state.setupLogin = null; // a code works once: start over
        toast(err.message, true);
      }
      renderSetup(true);
    };
  }
  onClick('#tz-use', async () => {
    try { await api('/setup', { method: 'PUT', body: { timezone: dev } }); toast(tr('Schedules now run on {zone} time', { zone: dev })); } catch (err) { toast(err.message, true); }
    renderSetup(true);
  });
  $$('[data-setup-go]', root).forEach((b) => (b.onclick = () => setView(b.dataset.setupGo)));
  onClick('#setup-done', async ({ currentTarget: button }) => {
    if (button.ariaDisabled === 'true') return;
    button.ariaDisabled = 'true'; // keep the action focused while saving
    const field = $('#chief-name', root);
    if (field) field.readOnly = true;
    const error = $('#setup-save-error', root);
    error.hidden = true;
    error.textContent = '';
    try { await finishSetup(); } finally {
      button.ariaDisabled = null;
      if (field) field.readOnly = false;
    }
  });
}

// The question for the Chief's name in the first-run setup (#41), until setup is done. Its value is the name the
// Chief has, empty for "Chief of Staff"; Done sends it. Later the owner asks the Chief for another name.
function chiefNameSetupItem(s, draft) {
  if (s.done) return '';
  const name = draft ?? (s.chiefName && s.chiefName !== 'Chief of Staff' ? s.chiefName : '');
  return `<label class="field">${tr('Chief of Staff name (optional)')}
    <input type="text" id="chief-name" class="setup-name" maxlength="40" placeholder="${tr('Chief of Staff')}" autocomplete="off" value="${esc(name)}">
  </label>`;
}
// A first visit waits for confirmation. Someone returning to Setup can still leave during an outage.
async function finishSetup() {
  const field = $('#chief-name');
  const alreadyDone = state.setup.done;
  let saved;
  try {
    saved = await api('/setup', { method: 'PUT', body: { done: true, ...(field ? { chiefName: field.value } : {}) } });
  } catch (err) {
    if (err.status === 400) {
      toast(err.message, true);
      field?.focus();
      return;
    }
  }
  // A dropped reply (even an empty 200) can hide a completed save and its first question.
  if (!alreadyDone && saved?.done !== true) {
    saved = await api('/setup').catch(() => null);
    if (saved?.done !== true) {
      const error = $('#setup-save-error');
      error.hidden = false;
      error.textContent = tr("Couldn't confirm that Setup was saved.");
      $('#setup-done').textContent = tr('Try again');
      return;
    }
  }
  state.setup = { ...state.setup, ...saved };
  if (state.setup.vibePlan?.status === 'ready' || state.setup.openaiProjectKey?.status === 'ready' || state.setup.mistralApiKey?.status === 'ready' || state.setup.agyGoogle?.status === 'ready' || state.setup.customResponses?.length) refresh();
  if (state.setupOpensFirstChat) {
    await loadChief();
    if (state.view !== 'setup') return;
    if (state.chats.length === 1 && !state.chatNew && !$('#view-chief form.composer textarea')?.value) {
      openChiefChat(state.chats[0].id);
      return;
    }
  }
  setView('chief');
}
// ---------- end of the setup question
