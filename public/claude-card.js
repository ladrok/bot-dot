// Settings → Claude: which account botdot uses, with sign out, use another account, and sign in
// when it isn't signed in, or the Anthropic API key bots run on instead (#35), same as the phone app. Loaded after app.js and uses its helpers ($, api,
// esc, toast, state, claudeUnknown, toastClaude). Shows the provider controls in Model when the row is available.

(() => {
  const drawSettings = renderSettings;
  renderSettings = function () {
    drawSettings();
    const updates = $('#update-card');
    if (!updates || $('#claude-card')) return;
    const models = $('#settings-form');
    (models || updates).insertAdjacentHTML('beforebegin', models
      ? `<details class="bs-body model-credentials" id="claude-card" data-in-model${state.openProviderSettings ? ' open' : ''}><summary>${tr('Providers')}</summary><p>${tr('Checking…')}</p></details>`
      : `<div class="settings-card card" id="claude-card"><p>${tr('Checking…')}</p></div>`);
    loadClaudeCard();
  };
})();

// fresh: ask the server for the status first.
async function loadClaudeCard(fresh = true) {
  const card = $('#claude-card');
  if (!card) return;
  if (fresh || !state.setup) {
    try { state.setup = await api('/setup'); } catch (e) { card.querySelector('p').textContent = e.message; return; }
  }
  const c = state.setup.claude || {};
  const signingIn = !!state.setupLogin;
  const keyOpen = !!state.setupKey && !signingIn; // the API key's box (#35)
  // A check that could not tell says its own sentence, never "Not signed in"; the way to sign in stays.
  const unknown = claudeUnknown(c);
  const out = claudeOut(c); // the subscription is Claude's connection and is signed out
  const projectReady = ['ready', 'limited'].includes(state.setup.openaiProjectKey?.status) ||
    state.setup.customResponses?.some((entry) => entry.status !== 'invalid');
  const hasPlan = !!state.setup.chatgpt;
  const body = c.installed === false && hasPlan ? tr("Claude Code isn't installed on this machine.")
    : c.installed === false && projectReady ? tr('Not connected')
    : c.installed === false ? tr("Claude Code isn't installed on this machine, so bots can't run.")
    : unknown ? esc(unknown)
    : claudeOnOwn(c) ? claudeOnOwn(c) + claudeProviderNote(c)
    : claudeOutOnProvider(c) ? claudeOutOnProviderSays(c)
    : (out ? (hasPlan || projectReady || claudeProviders(c).length ? tr("Not signed in, so Claude's models can't run.") : tr("Not signed in, so bots can't run."))
      : c.fromEnv ? tr("Signed in with a token from the server's settings.")
      : c.email ? tr('Signed in with {email}.', { email: `<b>${esc(c.email)}</b>` }) : tr('Signed in.')) + claudeKeyNote(c) + claudeProviderNote(c);
  const keys = claudeKeyActions(c, signingIn || keyOpen).join(' · ');
  const action = signingIn || c.installed === false ? ''
    : claudeOnOwn(c) ? keys
    : unknown || out ? [`<button class="btn primary" id="claude-login">${tr('Sign in to Claude')}</button>`, keys].filter(Boolean).join(' ')
    : [...(c.fromEnv ? [] : [`<button class="link-btn" id="claude-switch">${tr('Use another account')}</button>`, `<button class="link-btn" id="claude-logout">${tr('Sign out')}</button>`]), ...(keys ? [keys] : [])].join(' · ');
  const steps = signingIn ? `<div class="setup-login" style="padding:0;margin:12px 0 0">
      <ol>
        <li><a class="btn primary" href="${esc(state.setupLogin.url)}" target="_blank" rel="noopener">${tr('Open the sign-in page')}</a><span class="muted">${tr('Sign in, allow access, and copy the code it shows.')}</span></li>
        <li><form id="claude-code-form" class="setup-code"><input type="text" name="code" placeholder="${tr('Paste the code here')}" autocomplete="off" autocapitalize="off" spellcheck="false" required><button class="btn primary" type="submit">${tr('Sign in')}</button></form></li>
      </ol>
      <button class="link-btn muted" id="claude-cancel">${tr('Cancel')}</button>
    </div>` : '';
  const inModel = card.dataset?.inModel !== undefined;
  // What the row says: Claude's connection, then each provider by name.
  const provider = [claudeConnection(c) === 'api-key' ? tr('Anthropic API key') : tr('Claude subscription'), ...claudeProviders(c).map((p) => p.name)].join(', ');
  const controls = `<p class="muted settings-hint" style="margin:0">${body}</p>
    ${action ? `<div class="setup-actions">${action}</div>` : ''}
    ${steps}${keyOpen ? claudeKeyBox(true) : ''}${state.setupProvider && !signingIn ? claudeProviderBox(true) : ''}`;
  card.innerHTML = inModel
    ? `<summary><span data-provider-label>${tr('Providers')}</span><span class="muted">${esc(provider || '')}</span>${CHEV}</summary><div class="model-provider-controls">${controls}</div>`
    : `<h3 class="page-sub" style="margin-top:0">✳︎ Claude</h3>${controls}`;

  const onClick = (sel, fn) => { const el = $(sel, card); if (el) el.onclick = fn; };
  wireClaudeKey(card, c, () => loadClaudeCard(false));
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
