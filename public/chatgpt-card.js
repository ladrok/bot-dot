// The same ChatGPT controls appear in Setup and Settings. The one-use browser link, and the address pasted back
// where the browser is not on botdot's computer (`pasteBack`), stay in memory.
let chatgptLaunch = '';
let chatgptPasted = '';
let chatgptTimer;
let chatgptError = '';
let chatgptNote = '';
let chatgptManual = false;
let chatgptRestart = false;
// What the last sign-in began with (a saved connection, the owner's consent): "Start again" begins the same.
let chatgptLastStart = { id: '', consent: false };

// What OpenAI sends the browser to where it is not on botdot's computer (the server's PASTE_PORT): the one address
// that finishes a sign-in by itself when it is pasted (ADR 346).
function chatgptCallback(text) {
  try {
    const url = new URL(String(text).trim());
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname) && url.port === '41735'
      && url.pathname === '/auth/callback' && url.searchParams.has('state')
      && (url.searchParams.has('code') || url.searchParams.has('error'));
  } catch { return false; }
}

// Back on this tab after ChatGPT: the field is the next thing the owner needs.
function chatgptFocusField() {
  if (typeof document === 'undefined' || document.hidden) return;
  document.querySelector('[data-plan-paste]')?.focus();
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('focus', chatgptFocusField);
  document.addEventListener('visibilitychange', chatgptFocusField);
}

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
  const pasting = plan.signingIn && plan.pasteBack;
  const waitingForApp = pasting && plan.catching && !chatgptManual;
  const open = chatgptLaunch
    ? `<a class="btn" href="${esc(chatgptLaunch)}" target="_blank" rel="noopener noreferrer">${pasting ? tr('Open ChatGPT in a new tab') : tr('Open the sign-in page')}</a>`
    : '';
  const pending = chatgptLaunch && !waitingForApp
    ? `${open} ${button(tr('Cancel'), 'cancel', '', 'link-btn')}`
    : `${open}<span role="status">${tr('Waiting for ChatGPT sign-in')}</span> ${button(tr('Cancel'), 'cancel', '', 'link-btn')}`;
  // Where the owner's browser is not on botdot's computer, the page it is left on does not load. Said before ChatGPT opens,
  // so that the page is expected, and the address on it is what comes back here.
  const steps = pasting && !waitingForApp
    ? `<ol class="chatgpt-steps"><li>${tr('Approve botdot in ChatGPT.')}</li>
    <li>${tr('Your browser then shows a page that says “This site can’t be reached”, or a similar error. That is expected.')}</li>
    <li>${tr('Copy that page’s address, come back here and paste it.')}</li></ol>` : '';
  const manual = waitingForApp ? `<p>${button(tr('Paste the address instead'), 'manual', '', 'link-btn')}</p>` : '';
  const paste = pasting && !waitingForApp
    ? `<div class="setup-actions"><label>${tr("Paste the address from your browser's address bar")}
    <input type="text" inputmode="url" autocomplete="off" spellcheck="false" data-plan-paste value="${esc(chatgptPasted)}"></label>
    ${typeof navigator !== 'undefined' && navigator.clipboard?.readText ? button(tr('Paste from clipboard'), 'clipboard', '', 'btn sm') : ''}
    ${button(tr('Finish sign-in'), 'paste')}</div>
    ${chatgptNote ? `<p class="muted" role="status">${esc(chatgptNote)}</p>` : ''}` : '';
  const error = chatgptError || (['failed', 'denied'].includes(plan.signInResult) ? tr('ChatGPT sign-in did not finish.') : '');
  const again = error && chatgptRestart ? button(tr('Start again'), 'restart', '', 'btn sm') : '';
  const picker = inSetup && models.length ? `<div class="setup-actions"><label>${tr('Model')}
    <select data-plan-model>${models.map(([id, name]) => `<option value="${esc(id)}"${state.setup.chatgptModel === id ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select>
    </label> ${button(tr('Use this model'), 'select')}</div>` : '';
  return `${list}${picker}<div class="setup-actions">${plan.signingIn ? pending
    : again ? '' : button(tr('Continue with ChatGPT'), 'login', '', plan.connections.length ? 'btn sm' : 'btn')}</div>${steps}${manual}${paste}${error ? `<p role="status">${esc(error)}</p>` : ''}${again ? `<div class="setup-actions">${again}</div>` : ''}`;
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
    if (!state.setup.chatgpt.signingIn) { chatgptLaunch = ''; chatgptPasted = ''; chatgptManual = false; chatgptNote = ''; }
    if (hard || (plan.signingIn && !state.setup.chatgpt.signingIn)) {
      const cfg = await api('/settings');
      Object.assign(state, { settings: cfg.settings, models: cfg.models, efforts: cfg.efforts, catalog: cfg.catalog, providers: cfg.providers });
      if (!inSetup) redrawDefaultModel($('#view-settings'));
    }
    drawChatgptCard(root, inSetup);
  };
  const poll = () => { chatgptTimer = setTimeout(() => refresh(false, true).catch(poll), 1500); };
  if (plan.signingIn) poll();
  // The address the owner pastes is sent as it lands: no second click for the one address that finishes the sign-in.
  root.oninput = (e) => {
    if (!e.target.matches('[data-plan-paste]')) return;
    chatgptPasted = e.target.value;
    if (/^insertFrom(Paste|Drop)/.test(e.inputType || '') && chatgptCallback(chatgptPasted)) $('[data-plan-action="paste"]', root)?.click();
  };
  root.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('[data-plan-paste]')) $('[data-plan-action="paste"]', root)?.click(); };
  root.onchange = async (e) => {
    const id = e.target.dataset.planBackground;
    if (!id) return;
    chatgptRestart = false;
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
    chatgptNote = '';
    if (!['paste', 'clipboard'].includes(action)) chatgptRestart = false;
    try {
      if (action === 'login' || action === 'consent' || action === 'restart') {
        if (action === 'restart') await api('/setup/chatgpt/login', { method: 'DELETE' });
        else chatgptLastStart = { id: id || '', consent: action === 'consent' };
        const start = chatgptLastStart;
        const { url } = await api('/setup/chatgpt/login', { method: 'POST', body: { ...(start.id ? { connection: start.id } : {}), consent: start.consent } });
        chatgptLaunch = url;
        chatgptPasted = '';
        chatgptManual = false;
        chatgptRestart = false;
      } else if (action === 'manual') {
        chatgptManual = true;
      } else if (action === 'clipboard') {
        // The browser may refuse to hand over the clipboard: the field is where the owner pastes by hand.
        let text = '';
        try { text = (await navigator.clipboard.readText()).trim(); } catch { chatgptNote = tr('Your browser did not give botdot the clipboard. Paste the address into the field.'); }
        if (text) chatgptPasted = text;
        if (text && !chatgptCallback(text)) chatgptNote = tr('That is not the address of the page that did not load. Copy the address from that page’s address bar.');
        if (text && chatgptCallback(text)) {
          chatgptRestart = true;
          await api('/setup/chatgpt/login/paste', { method: 'POST', body: { address: text } });
        } else {
          await refresh().catch(() => {});
          chatgptFocusField();
          return;
        }
      } else if (action === 'paste') {
        chatgptRestart = true;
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
