// The same ChatGPT controls appear in Setup and Settings. The one-use browser link, and the address pasted back
// where the browser is not on botdot's computer (`pasteBack`), stay in memory.
let chatgptLaunch = '';
let chatgptPasted = '';
let chatgptTimer;
let chatgptError = '';

function chatgptStatus(status) {
  switch (status) {
    case 'ready': return tr('Connected');
    case 'signed_out': return tr('Signed out');
    case 'reconnect': return tr('Sign in again');
    case 'held': return tr('ChatGPT has paused requests. Check the connection to try again.');
    case 'ineligible': return tr('This account or workspace cannot use a ChatGPT plan in botdot.');
    case 'consent_required': return tr('ChatGPT plan access needs your consent.');
    default: return tr('Connection needs a check');
  }
}

function chatgptMarkup(plan, inSetup) {
  const button = (label, action, id = '', classes = 'btn sm') => {
    const signIn = action === 'login' || action === 'consent';
    return `<button type="button" class="${classes}" data-plan-action="${action}" data-plan-id="${esc(id)}"${signIn ? ' data-oai-siwc-button' : ''}>${signIn ? '<span class="chatgpt-sign-in-mark" aria-hidden="true"></span>' : ''}${label}</button>`;
  };
  const models = plan.connections.flatMap((c) => c.status === 'ready'
    ? c.models.map((m) => [`chatgpt:${c.id}:${m.id}`, c.email ? `${m.name} (${c.label || c.email})` : m.name]) : []);
  const list = plan.connections.map((c) => {
    const status = chatgptStatus(c.status);
    const actions = ['ready', 'held', 'ineligible', 'unverified'].includes(c.status)
      ? button(tr('Check connection'), 'check', c.id)
      : button(tr('Continue with ChatGPT'), c.status === 'consent_required' ? 'consent' : 'login', c.id);
    return `<div class="setup-actions"><b class="chatgpt-account">${esc(c.label || c.email || 'ChatGPT')}</b> <span class="muted">${status}</span>
      ${c.status === 'held' ? `<a href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener noreferrer">${tr('ChatGPT Settings')}</a>` : ''}
      ${plan.signingIn ? '' : actions}
      ${c.status !== 'signed_out' && c.status !== 'reconnect' ? button(tr('Sign out'), 'out', c.id, 'link-btn') : ''}
      ${!inSetup && (c.status === 'ready' || c.background) ? `<label><input type="checkbox" data-plan-background="${esc(c.id)}"${c.background ? ' checked' : ''}> ${tr('Allow background work')}</label>` : ''}
    </div>`;
  }).join('');
  const pending = chatgptLaunch
    ? `<a class="btn" href="${esc(chatgptLaunch)}" target="_blank" rel="noopener noreferrer">${tr('Open the sign-in page')}</a> ${button(tr('Cancel'), 'cancel', '', 'link-btn')}`
    : `<span role="status">${tr('Waiting for ChatGPT sign-in')}</span> ${button(tr('Cancel'), 'cancel', '', 'link-btn')}`;
  const paste = plan.signingIn && plan.pasteBack
    ? `<p class="muted">${tr('After you approve, your browser shows a page that does not load. Copy its address and paste it here.')}</p>
    <div class="setup-actions"><label>${tr("Paste the address from your browser's address bar")}
    <input type="text" inputmode="url" autocomplete="off" spellcheck="false" data-plan-paste value="${esc(chatgptPasted)}"></label>
    ${button(tr('Finish sign-in'), 'paste')}</div>` : '';
  const error = chatgptError || (['failed', 'denied'].includes(plan.signInResult) ? tr('ChatGPT sign-in did not finish.') : '');
  const picker = inSetup && models.length ? `<div class="setup-actions"><label>${tr('Model')}
    <select data-plan-model>${models.map(([id, name]) => `<option value="${esc(id)}"${state.setup.chatgptModel === id ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select>
    </label> ${button(tr('Use this model'), 'select')}</div>` : '';
  return `${list}${picker}<div class="setup-actions">${plan.signingIn ? pending
    : button(tr('Continue with ChatGPT'), 'login', '', plan.connections.length ? 'btn sm' : 'btn')}</div>${paste}${error ? `<p role="status">${esc(error)}</p>` : ''}`;
}

async function refreshChatgptStatus(inSetup) {
  if (inSetup) {
    state.setup = await api('/setup');
    const finish = $('#setup-done');
    if (finish) finish.disabled = !setupModelReady(state.setup);
  } else {
    state.setup.chatgpt = await api('/setup/chatgpt');
  }
}

function drawChatgptCard(root, inSetup = false) {
  if (!root || !state.setup?.chatgpt) return;
  const plan = state.setup.chatgpt;
  const connected = plan.connections.some((c) => c.status === 'ready');
  const status = connected ? tr('Connected') : plan.connections.length ? '' : tr('Not connected');
  root.innerHTML = inSetup
    ? `<section class="card setup-item"><div class="setup-body"><h3>ChatGPT</h3>${chatgptMarkup(plan, true)}</div></section>`
    : `<div class="bs-row"><b>${tr('Subscription')}</b><span class="bs-val">${status}</span></div>${chatgptMarkup(plan, false)}`;
  clearTimeout(chatgptTimer);
  const refresh = async (hard = false, polling = false) => {
    if (!root.isConnected) return;
    await refreshChatgptStatus(inSetup);
    if (polling && JSON.stringify(plan) === JSON.stringify(state.setup.chatgpt)) { poll(); return; }
    if (!state.setup.chatgpt.signingIn) { chatgptLaunch = ''; chatgptPasted = ''; }
    if (hard || (plan.signingIn && !state.setup.chatgpt.signingIn)) {
      const cfg = await api('/settings');
      Object.assign(state, { settings: cfg.settings, models: cfg.models, efforts: cfg.efforts, catalog: cfg.catalog, providers: cfg.providers });
      if (!inSetup) redrawDefaultModel($('#view-settings'));
    }
    drawChatgptCard(root, inSetup);
  };
  const poll = () => { chatgptTimer = setTimeout(() => refresh(false, true).catch(poll), 1500); };
  if (plan.signingIn) poll();
  root.oninput = (e) => { if (e.target.matches('[data-plan-paste]')) chatgptPasted = e.target.value; };
  root.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('[data-plan-paste]')) $('[data-plan-action="paste"]', root)?.click(); };
  root.onchange = async (e) => {
    const id = e.target.dataset.planBackground;
    if (!id) return;
    try {
      await api('/setup/chatgpt/' + id, { method: 'PUT', body: { background: e.target.checked } });
      await refresh();
    } catch (error) { chatgptError = error.message; await refresh().catch(() => {}); }
  };
  root.onclick = async (e) => {
    const button = e.target.closest('button[data-plan-action]');
    if (!button) return;
    const { planAction: action, planId: id } = button.dataset;
    button.disabled = true;
    chatgptError = '';
    try {
      if (action === 'login' || action === 'consent') {
        const { url } = await api('/setup/chatgpt/login', { method: 'POST', body: { ...(id ? { connection: id } : {}), consent: action === 'consent' } });
        chatgptLaunch = url;
      } else if (action === 'paste') {
        await api('/setup/chatgpt/login/paste', { method: 'POST', body: { address: chatgptPasted } });
      } else if (action === 'cancel') {
        await api('/setup/chatgpt/login', { method: 'DELETE' });
      } else if (action === 'check') {
        await api('/setup/chatgpt/' + id + '/check', { method: 'POST' });
      } else if (action === 'out') {
        const { revoked } = await api('/setup/chatgpt/' + id, { method: 'DELETE' });
        if (!revoked) chatgptError = tr('Disconnect botdot in ChatGPT Settings to finish signing out.');
      } else if (action === 'select') {
        const name = $('#chief-name')?.value;
        await api('/setup', { method: 'PUT', body: { chatgptModel: $('[data-plan-model]', root).value } });
        await renderSetup(true);
        if (name !== undefined && $('#chief-name')) $('#chief-name').value = name;
        return;
      }
    } catch (error) { chatgptError = error.message; }
    await refresh(action === 'check' || action === 'out').catch(() => { button.disabled = false; });
  };
}

async function chatgptChanged() {
  const setup = $('#chatgpt-setup');
  const settings = $('#chatgpt-settings');
  if ((!setup && !settings) || !state.setup?.chatgpt || state.setup.chatgpt.signingIn) return;
  const inSetup = state.view === 'setup';
  const [, cfg] = await Promise.all([refreshChatgptStatus(inSetup), api('/settings')]);
  Object.assign(state, { settings: cfg.settings, models: cfg.models, efforts: cfg.efforts, catalog: cfg.catalog, providers: cfg.providers });
  if (inSetup) drawChatgptCard(setup, true);
  else if (settings) { redrawDefaultModel($('#view-settings')); chatgptInSettings(); }
}

async function loadChatgptSettings() {
  try {
    if (!state.setup?.chatgpt) state.setup = await api('/setup');
    chatgptInSettings();
  } catch (error) {
    const card = $('#chatgpt-settings');
    if (!card) return;
    card.closest('#chatgpt-connections').hidden = card.hidden = false;
    card.innerHTML = `<div class="bs-row"><b>${tr('Subscription')}</b></div><p role="status">${esc(error.message)}</p>`;
  }
}

function chatgptInSettings() {
  const root = $('#view-settings');
  if (!state.setup?.chatgpt || !root) return;
  const card = $('#chatgpt-settings', root);
  if (!card) return;
  card.closest('#chatgpt-connections').hidden = card.hidden = false;
  drawChatgptCard(card);
}
