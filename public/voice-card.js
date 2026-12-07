// Settings → Voice conversation (ADR 328): the owner's ElevenLabs key, saved, removed and shown by its last four as the
// Anthropic key is (claude-card.js), and the voice a bot speaks with. Loaded after settings.js; uses its helpers ($, api,
// esc, toast, askFirst, state).
(() => {
  const drawSettings = renderSettings;
  renderSettings = function () {
    drawSettings();
    const updates = $('#update-card');
    if (!updates || $('#voice-card') || !state.features.includes('voice-conversation')) return;
    updates.insertAdjacentHTML('beforebegin', `<div class="settings-card card" id="voice-card"><h3 class="page-sub" style="margin-top:0">${tr('Voice conversation')}</h3><p class="muted settings-hint">${tr('Checking…')}</p></div>`);
    loadVoiceCard();
  };
})();

async function loadVoiceCard(info = null) {
  const card = $('#voice-card');
  if (!card) return;
  try { info = info || await api('/voice'); } catch (e) { $('p', card).textContent = e.message; return; }
  const title = `<h3 class="page-sub" style="margin-top:0">${tr('Voice conversation')}</h3>`;
  if (!info.key) {
    card.innerHTML = `${title}<form id="voice-key-form" class="setup-code"><input type="password" name="key" placeholder="${tr('ElevenLabs API key')}" aria-label="${tr('ElevenLabs API key')}" autocomplete="off" autocapitalize="off" spellcheck="false" required><button class="btn primary" type="submit">${tr('Save')}</button></form>`;
    const form = $('#voice-key-form', card);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button', form);
      btn.disabled = true;
      btn.textContent = tr('Checking…');
      try { info = await api('/voice/key', { method: 'PUT', body: { key: form.key.value } }); toast(tr('Voice key saved')); await Voice.load(); } catch (err) { toast(err.message, true); }
      loadVoiceCard(info);
    };
    return;
  }
  card.innerHTML = `${title}<p class="muted settings-hint" style="margin:0">${tr('ElevenLabs key {key}', { key: `<b>${esc(info.key)}</b>` })}</p>
    <label class="field voice-pick">${tr('Voice')}<select name="voice" disabled><option>${tr('Checking…')}</option></select></label>
    <div class="setup-actions"><button class="link-btn" id="voice-key-remove">${tr('Remove the key')}</button></div>`;
  $('#voice-key-remove', card).onclick = async () => {
    if (!(await askFirst(tr('Remove the ElevenLabs key? Voice conversations stop until you save a key again.'), tr('Remove')))) return;
    try { info = await api('/voice/key', { method: 'DELETE' }); toast(tr('Voice key removed')); await Voice.load(); } catch (err) { toast(err.message, true); }
    loadVoiceCard(info);
  };
  const pick = $('select', card);
  try {
    const { voices, voice } = await api('/voice/voices');
    pick.innerHTML = `<option value="">${tr('Default voice')}</option>${voices.map((v) => `<option value="${esc(v.id)}"${voice?.id === v.id ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}`;
    pick.disabled = false;
    pick.onchange = async () => { try { await api('/voice/voices', { method: 'PUT', body: { voice: pick.value } }); await Voice.load(); } catch (err) { toast(err.message, true); } };
  } catch (err) { pick.innerHTML = `<option>${esc(err.message)}</option>`; }
}
