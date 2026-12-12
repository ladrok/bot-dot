// The owner's Google sign-in for the Antigravity CLI (ADR 356), in Setup and in Settings. The server holds the sign-in that is under
// way (Google's link and the time it ends), so a page that is reloaded or opened on another device shows the same step. The code
// the owner pastes goes to the server and stays nowhere on this page.
const GOOGLE_PATH = '/setup/agy-google';

function googleLine(connection) {
  switch (connection.status) {
    case 'ready': return tr('Connected');
    case 'limited': return tr('Temporarily on hold');
    case 'invalid': return tr('Sign in again');
    case 'unavailable': return tr('Not available');
    default: return tr('Not connected');
  }
}

function wireGoogleSignIn(area, connection, changed, inSetup = false) {
  if (!area || !connection) return;
  function draw(error = '') {
    // Where Google's CLI can't run (ADR 359): the server's reason, and nothing to start.
    if (connection.status === 'unavailable') { area.innerHTML = `<p class="muted">${esc(connection.reason || '')}</p>`; return; }
    const link = connection.signIn?.link;
    const out = connection.status !== 'disconnected';
    area.innerHTML = link ? `<ol class="chatgpt-steps">
        <li><a class="btn sm" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${tr("Open Google's sign-in page")}</a></li>
        <li>${tr('Sign in and allow access. Google then shows a code, or a page that does not load. Copy the code or the address of that page.')}</li>
        <li>${tr('Come back here and paste it.')}</li></ol>
      <form class="setup-actions" data-google-form>
        <label>${tr('The code or the page address')}<input type="text" name="code" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="4096" required></label>
        <button type="submit" class="btn primary">${tr('Finish sign-in')}</button>
        <button type="button" class="link-btn" data-google-cancel>${tr('Cancel')}</button>
      </form>` : `<div class="setup-actions">
        <button type="button" class="btn sm${out || inSetup ? '' : ' primary'}" data-google-start>${out ? tr('Sign in again') : tr('Sign in with Google')}</button>
        ${connection.status === 'ready' || connection.status === 'limited' ? `<button type="button" class="link-btn" data-google-check>${tr('Check connection')}</button>` : ''}
        ${out ? `<button type="button" class="link-btn" data-google-out>${tr('Sign out')}</button>` : ''}
      </div>`;
    area.insertAdjacentHTML('beforeend', `<p class="muted" role="status" ${error ? '' : 'hidden'}>${esc(error)}</p>`);
    const on = (selector, handler) => { const el = $(selector, area); if (el) el.onclick = handler; };
    on('[data-google-start]', () => mutate('POST', '/login'));
    on('[data-google-cancel]', () => mutate('DELETE', '/login'));
    on('[data-google-check]', () => mutate('POST', ''));
    on('[data-google-out]', async () => {
      if (await askFirst(tr('Work on Google models will wait until you sign in again or choose another model.'), tr('Sign out'))) mutate('DELETE', '');
    });
    const form = $('[data-google-form]', area);
    if (form) {
      form.onsubmit = (event) => { event.preventDefault(); const input = $('input', form); const code = input.value; input.value = ''; mutate('POST', '/login/paste', { code }); };
      $('input', form).focus();
    }
  }
  async function mutate(method, suffix, body) {
    const buttons = $$('button', area);
    buttons.forEach((button) => { button.disabled = true; });
    const message = $('[role="status"]', area);
    message.hidden = false;
    message.textContent = tr('Checking…');
    let error = '';
    try { connection = await api(GOOGLE_PATH + suffix, { method, body }); }
    catch (e) {
      error = e.message;
      connection = await api(GOOGLE_PATH).catch(() => connection);
    }
    if (area.isConnected) {
      await changed(connection, error);
      if (area.isConnected) draw(error);
    }
  }
  draw();
}
