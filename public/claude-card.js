// Settings → Models: the Claude subscription and Anthropic API key, and the providers connected beside Claude.
async function loadClaudeCard(fresh = true) {
  const card = $('#claude-card');
  if (!card) return;
  const connection = $('[data-claude-connection]', card);
  const providers = $('#model-providers');
  if (fresh || !state.setup) {
    try { state.setup = await api('/setup'); } catch (e) { connection.textContent = e.message; return; }
  }
  if (!card.isConnected) return;
  const c = state.setup.claude || {};
  const signingIn = !!state.setupLogin;
  const keyOpen = !!state.setupKey && !signingIn;
  const keyExpanded = keyOpen || $('#claude-key-card', card)?.open;
  const providerOpen = !!state.setupProvider && !signingIn;
  const unknown = claudeUnknown(c);
  const onKey = claudeConnection(c) === 'api-key';
  const legacySignIn = c.using === 'provider' || onKey ? null : c.loggedIn;
  const signedIn = c.subscription === undefined ? legacySignIn : c.subscription;
  const available = c.installed !== false;
  const showProviders = available && (state.setup.providers?.length || claudeProviders(c).length);
  const projectReady = state.setup.vibePlan?.status === 'ready' || ['ready', 'limited'].includes(state.setup.openaiProjectKey?.status) ||
    ['ready', 'limited'].includes(state.setup.mistralApiKey?.status) || ['ready', 'limited'].includes(state.setup.agyGoogle?.status) || state.setup.customResponses?.some((entry) => entry.status !== 'invalid');
  const otherConnection = state.setup.chatgpt || projectReady || claudeProviders(c).length;
  const status = !available ? (otherConnection ? tr("Claude Code isn't installed on this machine.") : tr("Claude Code isn't installed on this machine, so bots can't run."))
    : unknown ? esc(unknown)
    : signedIn ? (c.fromEnv ? tr("Signed in with a token from the server's settings.")
      : c.email ? tr('Signed in with {email}.', { email: `<b>${esc(c.email)}</b>` }) : '')
    : signedIn == null ? tr('Connection needs a check')
    : claudeOutOnProvider(c) ? tr("Claude isn't signed in; sign in to use its models too.")
    : onKey ? '' : (otherConnection ? tr("Not signed in, so Claude's models can't run.") : tr("Not signed in, so bots can't run."));
  const link = (id, label) => `<button type="button" class="link-btn" id="${id}">${label}</button>`;
  const subscriptionAction = signingIn || !available ? ''
    : unknown || signedIn === false ? `<button type="button" class="btn primary" id="claude-login">${tr('Sign in to Claude')}</button>`
    : signedIn == null ? ''
    : onKey ? link('claude-use-sub', tr('Use the subscription instead'))
    : c.fromEnv ? '' : link('claude-switch', tr('Use another account')) + link('claude-logout', tr('Sign out'));
  const keyAction = signingIn || keyOpen || providerOpen ? '' : onKey ? link('claude-key-remove', tr('Remove the key'))
    : c.apiKey ? link('claude-use-key', tr('Use the API key instead')) : link('claude-key-new', tr('Use an API key instead'));
  const steps = signingIn ? `<div class="setup-login" style="padding:0;margin:12px 0 0">
      <ol>
        <li><a class="btn primary" href="${esc(state.setupLogin.url)}" target="_blank" rel="noopener">${tr('Open the sign-in page')}</a><span class="muted">${tr('Sign in, allow access, and copy the code it shows.')}</span></li>
        <li><form id="claude-code-form" class="setup-code"><input type="text" name="code" placeholder="${tr('Paste the code here')}" autocomplete="off" autocapitalize="off" spellcheck="false" required><button class="btn primary" type="submit">${tr('Sign in')}</button></form></li>
      </ol>
      <button class="link-btn muted" id="claude-cancel">${tr('Cancel')}</button>
    </div>` : '';
  connection.removeAttribute('role');
  connection.innerHTML = `
    <div class="bs-row"><b>${tr('Subscription')}</b><span class="bs-val">${unknown || !available || signedIn == null ? '' : signedIn ? tr('Connected') : tr('Not connected')}</span></div>
    ${status ? `<p class="muted settings-hint">${status}</p>` : ''}
    ${subscriptionAction ? `<div class="setup-actions">${subscriptionAction}</div>` : ''}${steps}
    ${claudeHasKeys(c) ? `<details class="bs-row bs-more" id="claude-key-card"${keyExpanded ? ' open' : ''}>
      <summary><b>${tr('Anthropic API key')}</b><span class="bs-val">${esc(c.apiKey || tr('Not connected'))}</span>${CHEV}</summary>
      <div class="bs-body">
        ${c.apiKey ? `<p class="muted settings-hint">${onKey ? claudeOnKey(c) : claudeKeyNote(c).trim()}</p>` : ''}
        ${keyAction ? `<div class="setup-actions">${keyAction}</div>` : ''}${keyOpen ? claudeKeyBox(true) : ''}
      </div>
    </details>` : ''}`;
  if (providers) {
    providers.hidden = !showProviders;
    $('.bs-val', providers).textContent = claudeProviders(c).map((provider) => provider.name).join(', ');
    $('.bs-body', providers).innerHTML = signingIn || keyOpen ? '' : providerOpen ? claudeProviderBox(true)
      : `<div class="setup-actions">${claudeProviderLinks(c).join('')}</div>`;
    if (state.openProviderSettings && !showProviders) card.open = true;
  }
  wireClaudeKey(card.closest('#settings-model'), c, () => loadClaudeCard(false));
  const onClick = (sel, fn) => { const el = $(sel, card); if (el) el.onclick = fn; };
  onClick('#claude-login', async (e) => {
    e.target.disabled = true;
    e.target.textContent = tr('Starting…');
    try { state.setupLogin = await api('/setup/claude/login', { method: 'POST' }); } catch (err) { toast(err.message, true); }
    loadClaudeCard(false);
  });
  onClick('#claude-switch', async () => {
    try { state.setupLogin = await api('/setup/claude/login', { method: 'POST' }); state.setup.claude = { ...c, loggedIn: false }; } catch (err) { toast(err.message, true); }
    loadClaudeCard(false);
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
    loadClaudeCard();
  });
  onClick('#claude-cancel', () => {
    state.setupLogin = null;
    api('/setup/claude/login', { method: 'DELETE' }).catch(() => {});
    loadClaudeCard();
  });
  const form = $('#claude-code-form', card);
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
      loadClaudeCard();
    };
  }
}
