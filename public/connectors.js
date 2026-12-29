// ---------- connectors (apps through Composio) ----------

const conn = { data: null, catalog: [], next: null, total: 0, search: '', loading: false, askKey: null, addOpen: false, card: null, from: null, arrive: false };
const CONN_STATUS = { ACTIVE: ['ok', tr('connected')], INITIATED: ['warn', tr('waiting for sign-in')], INITIALIZING: ['warn', tr('waiting for sign-in')], EXPIRED: ['err', tr('expired, connect again')], FAILED: ['err', tr('failed')], INACTIVE: ['warn', tr('switched off')] };


// Where the owner makes a Composio API key: botdot makes no Composio account of its own.
const COMPOSIO_KEYS = 'https://platform.composio.dev';
// The key's field as a row of the page's list (#1190).
const keyForm = (placeholder, label) => `<form id="conn-key" class="bs-row key-row" autocomplete="off"><input type="password" name="key" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" required><button class="btn primary">${label}</button></form>`;
const getKey = `<a class="bs-row bs-link" href="${COMPOSIO_KEYS}" target="_blank" rel="noopener"><b>${tr('Get a key')}</b><span class="bs-val">composio.dev</span><span class="bs-chev" aria-hidden="true">›</span></a>`; // settings.js, which has CHEV, loads after this file

// Only fetch when the page is opened or something changed, not on every regular refresh of the web page.
async function renderConnectors(force = false) {
  const root = $('#view-connectors');
  if (root.dataset.ready && !force && !conn.card) return; // the web page's regular refresh would wipe the search box
  if (!root.dataset.ready || conn.card) arriveAtServer(conn.card); // a visit, not a redraw
  root.dataset.ready = '1';
  // Its title at once, not a blank page while Composio answers, nor another server's form from the last visit when a card opens it.
  if ((!conn.data || conn.arrive) && state.view === 'connectors') root.innerHTML = connHead();
  try { conn.data = await api('/connectors'); } catch (e) { conn.data = { configured: false, error: e.message, connections: [] }; }
  const works = conn.data.configured && !conn.data.keyRejected;
  if (!works) { conn.catalog = []; conn.next = null; conn.replacing = false; }
  if (works && !conn.catalog.length) await loadCatalog(true);
  // The owner's own MCP servers (ADR 266): drawn also without a Composio key. null: this botdot has none of it.
  conn.servers = state.features?.includes('custom-mcp-servers') ? ((await api('/connectors/servers').catch(() => null))?.servers ?? null) : null;
  // The actions every bot may do without asking ("Always allow" for all bots on a card, ADR 201), each with Revoke.
  conn.everyBot = works && state.features?.includes('every-bot-always') ? ((await api('/connector-actions').catch(() => null))?.grants || []) : [];
  // A page that can't be drawn says why, never stays blank (#464).
  try { drawConnectors(); } catch (e) { root.innerHTML = `${connHead()}<div class="req-note">${tr("Couldn't show your apps: {why}", { why: esc(e.message) })}</div>`; }
}
const connHead = () => `${subBack()}
    <div class="section-head"><div><h1>${tr('Apps')}</h1></div></div>`;

async function loadCatalog(reset) {
  if (conn.loading) return;
  conn.loading = true;
  try {
    const q = new URLSearchParams({ ...(conn.search ? { search: conn.search } : {}), ...(!reset && conn.next ? { offset: conn.next } : {}) });
    const d = await api(`/connectors/catalog?${q}`);
    conn.catalog = reset ? d.items : [...conn.catalog, ...d.items];
    conn.next = d.nextOffset;
    conn.total = d.total;
  } catch (e) { toast(e.message, true); } finally { conn.loading = false; }
}

// The apps a page offers before any Composio key is there: the catalog needs the key, so these few stand in for it, and the
// first Connect asks for the key.
const POPULAR_APPS = [['gmail', 'Gmail'], ['googlecalendar', 'Google Calendar'], ['googledrive', 'Google Drive'], ['notion', 'Notion'], ['github', 'GitHub'], ['slack', 'Slack'], ['linear', 'Linear']];

// The page: a search, one list (the apps connected, the servers added, then the apps to connect, each with its button), and
// "Add by address", which opens the form of an MCP server (ADR 266). The key is asked for by the first Connect when there is
// none, and lives at the end of the page once there is one.
function drawConnectors() {
  const root = $('#view-connectors');
  if (state.view !== 'connectors' || !conn.data) return;
  const d = conn.data;
  const works = d.configured && !d.keyRejected;
  const botName = (id) => { const b = state.bots.find((x) => x.id === id); return b ? `<span class="chip">${botLabel(b)}</span>` : ''; };
  // The bots of an app (ADR 231: every bot, unless the owner took it away): said only when it is not every one: the
  // first few and "+N", which shows the rest in place.
  const FEW = 4;
  const botsOf = (ids) => {
    const known = ids.filter((id) => state.bots.some((b) => b.id === id));
    if (!known.length) return `<span class="faint">${tr('No bot uses it yet')}</span>`;
    if (state.bots.length > 1 && known.length === state.bots.length) return '';
    if (known.length <= FEW + 1) return known.map(botName).join('');
    return `${known.slice(0, FEW).map(botName).join('')}<button type="button" class="chip chip-more" data-more-bots="${esc(known.slice(FEW).join(','))}">+${known.length - FEW}</button>`;
  };
  const row = (name, actions, below = '') => `<div class="bs-row app-row"><div class="app-main"><b>${name}</b>${below}</div><div class="app-acts">${actions}</div></div>`;
  const connectedSlugs = new Set((d.connections || []).filter((c) => c.status === 'ACTIVE').map((c) => c.toolkit));
  const pending = new Set((d.connections || []).filter((c) => c.status !== 'ACTIVE').map((c) => c.toolkit));
  const q = conn.search.toLowerCase();
  // The key: asked for where the first Connect was pressed, or at once when Composio refused the one there is.
  const keyState = d.keyRejected ? (d.account === 'own' ? tr('Key {key} refused', { key: esc(d.keyHint || '') }) : tr('Key refused')) : '';
  const keyRows = works ? '' : `<div class="set-list conn-setup">${keyState ? `<div class="bs-row"><b>Composio</b><span class="bs-val bs-warn">${keyState}</span></div>` : ''}${keyForm(d.configured ? tr('New Composio API key') : tr('Composio API key'), tr('Save'))}${getKey}</div>`;
  const keyAsked = !works && (d.configured || conn.askKey);
  // Connected first: an app to reconnect, each account of an app, the servers added.
  const connected = works ? [
    ...(d.reconnect || []).map((a) => row(esc(a.name), `<button class="btn sm primary" data-connect="${esc(a.slug)}">${tr('Connect again')}</button><button class="btn sm" data-forget-app="${esc(a.slug)}">${tr('Remove')}</button>`, botsOf(a.usedBy) && `<div class="chips">${botsOf(a.usedBy)}</div>`)),
    ...d.connections.map((c) => {
      const [tone, label] = CONN_STATUS[c.status] || ['', c.status ? String(c.status).toLowerCase() : tr('unknown')]; // an unmapped status is an identifier: lowercased the same in every language
      // Each account of an app is a row of its own, named by its label (ADR 174); the app's newest one adds another.
      const newest = !d.connections.some((x) => x.toolkit === c.toolkit && x.status === 'ACTIVE' && String(x.createdAt || '') > String(c.createdAt || ''));
      const many = (c.accounts || 1) > 1;
      const used = c.status === 'ACTIVE' ? botsOf(c.usedBy) : '';
      const actions = c.status === 'ACTIVE'
        ? `<span class="pill ${tone}">${esc(label)}</span><button class="btn sm" data-app-bots="${esc(c.toolkit)}"${many ? ` data-account="${esc(c.id)}"` : ''}>${tr('Bots…')}</button>${newest ? `<button class="btn sm" data-another="${esc(c.toolkit)}">${tr('Add account')}</button>` : ''}`
        : `<span class="pill ${tone}">${esc(label)}</span><button class="btn sm primary" data-connect="${esc(c.toolkit)}">${tr('Connect again')}</button>`;
      return row(esc(c.app?.name || c.toolkit), `${actions}<button class="btn sm danger" data-disconnect="${esc(c.id)}">${tr('Disconnect')}</button>`, `${c.label ? `<div class="conn-label">${esc(c.label)}</div>` : ''}${used ? `<div class="chips">${used}</div>` : ''}`);
    }),
  ] : [];
  const servers = (conn.servers || []).map((x) => row(esc(x.name), `<button class="btn sm" data-server-bots="${esc(x.id)}">${tr('Bots…')}</button><button class="btn sm danger" data-server-remove="${esc(x.id)}">${tr('Remove')}</button>`,
    `<div class="faint conn-url">${esc(x.url)}</div><div class="chips">${x.hasKey ? '' : `<span class="faint">${tr('No key')}</span>`}${serverChips(x.usedBy || [])}</div>`));
  // Then the apps to connect: the catalog's, or without a key the few above.
  const offered = works
    ? conn.catalog.filter((t) => !connectedSlugs.has(t.slug) && (advanced() || !['developer', 'key'].includes(t.connect)))
    : POPULAR_APPS.filter(([, name]) => !q || name.toLowerCase().includes(q)).map(([slug, name]) => ({ slug, name, connect: 'oauth' }));
  const apps = offered.map((t) => row(esc(t.name),
    t.noAuth ? `<button class="btn" data-app-bots="${esc(t.slug)}">${tr('Give to bots')}</button><span class="faint">${tr('no sign-in needed')}</span>`
      : t.connect !== 'developer' ? `<button class="btn" data-connect="${esc(t.slug)}">${pending.has(t.slug) ? tr('Finish connecting') : tr('Connect')}</button>${t.connect === 'key' ? `<span class="faint">${tr('asks for your {app} API key', { app: esc(t.name) })}</span>` : ''}`
      : `<button class="btn" data-connect="${esc(t.slug)}">${tr('Connect')}</button><span class="faint">${tr('needs your own developer app in Composio')}</span>`));
  const rows = [...connected, ...servers, ...apps];
  const none = conn.search ? tr('No apps match "{search}". Try another word.', { search: esc(conn.search) }) : tr('No apps match. Try another word.');
  root.innerHTML = `${connHead()}
    ${d.error && !d.keyRejected ? `<div class="req-note">${esc(d.error)}</div>` : ''}
    ${keyAsked ? keyRows : ''}
    <div class="conn-filters"><input type="search" id="conn-search" placeholder="${esc(tr('Search apps, e.g. gmail, calendar, notion'))}" aria-label="${esc(tr('Search apps, e.g. gmail, calendar, notion'))}" value="${esc(conn.search)}"></div>
    ${rows.length ? `<div class="set-list app-list">${rows.join('')}</div>` : `<div class="faint">${none}</div>`}
    ${conn.next ? `<div style="text-align:center;margin:16px 0"><button class="btn" id="conn-more">${tr('Show more')}</button></div>` : ''}
    ${addByAddressHTML()}
    ${works && conn.everyBot?.length ? `<h3 class="page-sub">${tr('Always allowed for all bots')}</h3>
    <div class="set-list">${conn.everyBot.map((g) => `<div class="bs-row"><b>${esc(g.label)}</b><button class="btn sm" data-every-revoke="${esc(g.action)}">${tr('Revoke')}</button></div>`).join('')}</div>` : ''}
    ${works ? `<div class="set-list conn-setup">${conn.replacing ? `${keyForm(tr('New Composio API key'), tr('Save'))}<button type="button" class="bs-row bs-link" id="conn-cancel"><b>${tr('Cancel')}</b></button>`
      : `<div class="bs-row key-row"><b>Composio</b><span class="bs-val">${d.machine ? tr('Set up for everyone on this botdot') : esc(d.keyHint || '')}</span>${d.machine && !advanced() ? '' : `<button class="btn sm" id="conn-replace">${tr('Replace')}</button><button class="btn sm danger" id="conn-forget">${tr('Remove')}</button>`}</div>`}</div>` : ''}`;

  bindServers(root);
  // The first Connect with no key asks for it: the key's row opens at the top, and once it is saved the owner presses Connect again (a sign-in window opened after a wait is blocked).
  const keyFormEl = $('#conn-key', root);
  if (keyFormEl && !works) {
    keyFormEl.onsubmit = async (e) => {
      e.preventDefault();
      const input = e.target.key;
      try { await api('/connectors/key', { method: 'PUT', body: { key: input.value } }); input.value = ''; conn.catalog = []; conn.askKey = null; toast(tr('Saved')); renderConnectors(true); } catch (err) { toast(err.message, true); }
    };
    if (conn.askKey && !d.configured) keyFormEl.querySelector('input')?.focus();
  }
  let t;
  $('#conn-search').oninput = (e) => {
    clearTimeout(t);
    t = setTimeout(async () => {
      conn.search = e.target.value.trim();
      if (works) await loadCatalog(true);
      const pos = e.target.selectionStart;
      drawConnectors();
      const box = $('#conn-search');
      box.focus();
      box.setSelectionRange(pos, pos);
    }, 250);
  };
  const more = $('#conn-more');
  if (more) more.onclick = async () => { more.disabled = true; await loadCatalog(false); drawConnectors(); };
  $$('[data-connect]', root).forEach((b) => (b.onclick = () => {
    if (works) return connectApp(b.dataset.connect);
    conn.askKey = b.dataset.connect;
    drawConnectors();
  }));
  $$('[data-every-revoke]', root).forEach((b) => (b.onclick = async () => {
    try { conn.everyBot = (await api('/connector-actions', { method: 'DELETE', body: { action: b.dataset.everyRevoke } })).grants; toast(tr('Revoked')); drawConnectors(); } catch (e) { toast(e.message, true); }
  }));
  $$('[data-forget-app]', root).forEach((b) => (b.onclick = async () => {
    try { await api(`/connectors/reconnect/${encodeURIComponent(b.dataset.forgetApp)}`, { method: 'DELETE' }); await refresh(); renderConnectors(true); } catch (e) { toast(e.message, true); }
  }));
  $$('[data-more-bots]', root).forEach((b) => (b.onclick = () => { b.insertAdjacentHTML('afterend', b.dataset.moreBots.split(',').map(botName).join('')); b.remove(); }));
  $$('[data-app-bots]', root).forEach((b) => (b.onclick = () => chooseAppBots(b.dataset.appBots, false, b.dataset.account || null)));
  $$('[data-another]', root).forEach((b) => (b.onclick = () => connectApp(b.dataset.another, null, { another: true })));
  $$('[data-disconnect]', root).forEach((b) => (b.onclick = async () => {
    const c = d.connections.find((x) => x.id === b.dataset.disconnect);
    if (!(await askFirst(tr('Disconnect {app}? Bots lose access, and Composio revokes its access to your account.', { app: c?.app?.name || c?.toolkit }), tr('Disconnect')))) return;
    try { const r = await api(`/connectors/connections/${encodeURIComponent(b.dataset.disconnect)}`, { method: 'DELETE' }); toast(r?.note || tr('Disconnected')); } catch (e) { toast(e.message, true); }
    await refresh();
    renderConnectors(true);
  }));
  const replace = $('#conn-replace');
  if (replace) replace.onclick = () => { conn.replacing = true; drawConnectors(); $('#conn-key input').focus(); };
  const cancel = $('#conn-cancel');
  if (cancel) cancel.onclick = () => { conn.replacing = false; drawConnectors(); };
  const ownKey = works ? $('#conn-key') : null;
  if (ownKey) ownKey.onsubmit = async (e) => {
    e.preventDefault();
    if (d.account === 'botdot' && d.connections.length && !(await askFirst(tr('Use your own Composio account? Apps connected so far need connecting again there.'), tr('Use my account'), { danger: false }))) return;
    try { await api('/connectors/key', { method: 'PUT', body: { key: e.target.key.value } }); conn.replacing = false; conn.catalog = []; toast(tr('Saved')); renderConnectors(true); } catch (err) { toast(err.message, true); }
  };
  const forget = $('#conn-forget');
  if (forget) forget.onclick = async () => {
    if (!(await askFirst(tr('Remove your Composio key? Apps stop working until you add another.'), tr('Remove')))) return;
    try { await api('/connectors/key', { method: 'DELETE' }); } catch (err) { return toast(err.message, true); }
    conn.catalog = [];
    renderConnectors(true);
  };
}

// ---------- the owner's own MCP servers (ADR 266) ----------

// The bots that have a server, as the apps' chips show them: "All bots" when it is every one.
function serverChips(ids) {
  const known = ids.filter((id) => state.bots.some((b) => b.id === id));
  if (!known.length) return `<span class="faint" style="font-size:12.5px">${tr('No bot has it')}</span>`;
  if (state.bots.length > 1 && known.length === state.bots.length) return `<span class="chip">${tr('All bots')}</span>`;
  return known.map((id) => `<span class="chip">${botLabel(state.bots.find((b) => b.id === id))}</span>`).join('');
}
// Open Apps on the card of an MCP server the Chief proposed (needs.js): its form filled in, in view, the cursor in its key field.
function openServerCard(ask) {
  conn.card = ask;
  setView('connectors');
  if (conn.card && state.view === 'connectors') renderConnectors(); // already there
}
// A visit to the page, from a card or from anywhere else (null). What was typed for another server gives way to the card's,
// with its key; what was typed for the card's own server stays.
function arriveAtServer(card) {
  conn.card = null;
  conn.from = card?.id || null;
  conn.arrive = !!card;
  if (!card || !conn.draft) return;
  const same = conn.draft.url === card.serverUrl || (conn.draft.for === card.id && sameHost(conn.draft.url, card.serverUrl)); // its path corrected
  conn.draft = same ? { ...conn.draft, for: card.id } : null;
}
const sameHost = (a, b) => { try { return new URL(a).host === new URL(b).host; } catch { return false; } };
// The proposal the form is filled from: the pressed card's, else the first that waits.
function serverProposal() {
  const waiting = (Array.isArray(state.asks) ? state.asks : []).filter((a) => a?.kind === 'connect-app' && a.mode === 'server' && !conn.servers.some((x) => x.url === a.serverUrl));
  return waiting.find((a) => a.id === conn.from) || waiting[0];
}
// "Add by address": a row of its own under the list, which opens the form of an MCP server. A server the Chief proposed in a
// card (Needs you) opens it filled in; the key is typed here, never in a chat. conn.draft keeps what was typed (`for`: the
// card it was typed for) when the page is drawn again; the key goes back into its field, never into the markup. Nothing on a botdot that has no custom servers (conn.servers null).
function addByAddressHTML() {
  if (!conn.servers) return '';
  const proposal = serverProposal();
  // A key typed beside it leaves it the Chief's server; another name or address does not.
  const suggested = proposal && (!conn.draft || (conn.draft.name === (proposal.name || '') && conn.draft.url === proposal.serverUrl));
  const open = conn.addOpen || !!conn.draft || !!proposal;
  const pre = conn.draft || (proposal ? { name: proposal.name || '', url: proposal.serverUrl || '' } : { name: '', url: '' });
  return `<div class="set-list conn-setup"><button type="button" class="bs-row bs-link" id="mcp-open" aria-expanded="${open}"><b>${tr('Add by address')}</b><span class="bs-chev" aria-hidden="true">${open ? '⌄' : '›'}</span></button>
    ${open ? `<form id="mcp-add" class="bs-group" autocomplete="off">
      ${suggested ? `<div class="req-note">${tr('Your Chief of Staff suggested this one. Check the address, add its key if it needs one, then press Add.')}</div>` : ''}
      <div class="bs-row key-row"><input type="text" name="name" maxlength="60" placeholder="${esc(tr('Name, e.g. Linear'))}" aria-label="${esc(tr('Name'))}" value="${esc(pre.name)}"></div>
      <div class="bs-row key-row"><input type="url" name="url" placeholder="https://…/mcp" aria-label="${esc(tr('Address'))}" required value="${esc(pre.url)}"></div>
      <div class="bs-row key-row"><input type="password" name="key" placeholder="${esc(tr('Key, if it needs one'))}" aria-label="${esc(tr('API key'))}" autocomplete="off"><button class="btn primary">${tr('Add')}</button></div>
    </form>` : ''}</div>`;
}
function bindServers(root) {
  if (!conn.servers) return;
  const opener = $('#mcp-open', root);
  if (opener) opener.onclick = () => { conn.addOpen = !conn.addOpen; if (!conn.addOpen) conn.draft = null; drawConnectors(); if (conn.addOpen) $('#mcp-add input[name=url]')?.focus(); };
  const form = $('#mcp-add', root);
  if (form) {
    if (conn.draft) form.key.value = conn.draft.key;
    const card = conn.draft ? conn.draft.for : serverProposal()?.id || null;
    const keep = () => { conn.draft = { name: form.name.value, url: form.url.value, key: form.key.value, for: card }; };
    form.name.oninput = keep;
    form.url.oninput = keep;
    form.key.oninput = keep;
    if (conn.arrive) {
      form.parentElement.scrollIntoView({ block: 'center' }); // its list: the form has no box of its own (.bs-group)
      form.key.focus({ preventScroll: true });
    }
    form.onsubmit = async (e) => {
      e.preventDefault();
      const button = form.querySelector('.btn.primary');
      button.disabled = true;
      try {
        await api('/connectors/servers', { method: 'POST', body: { name: form.name.value, url: form.url.value, key: form.key.value, ...(card ? { ask: card } : {}) } });
        form.key.value = '';
        conn.draft = null;
        conn.addOpen = false;
        toast(tr('Added'));
        await refresh();
        renderConnectors(true);
      } catch (err) { toast(err.message, true); button.disabled = false; }
    };
  }
  conn.arrive = false; // once: a redraw moves nothing
  $$('[data-server-remove]', root).forEach((b) => (b.onclick = async () => {
    const x = conn.servers.find((v) => v.id === b.dataset.serverRemove);
    if (!(await askFirst(tr('Remove {name}? Bots and your Chief of Staff lose its tools.', { name: x?.name || '' }), tr('Remove')))) return;
    try { await api(`/connectors/servers/${encodeURIComponent(b.dataset.serverRemove)}`, { method: 'DELETE' }); toast(tr('Removed')); } catch (err) { return toast(err.message, true); }
    renderConnectors(true);
  }));
  $$('[data-server-bots]', root).forEach((b) => (b.onclick = () => {
    const x = conn.servers.find((v) => v.id === b.dataset.serverBots);
    if (!x) return;
    const m = openModal(`
      <form id="server-bots">
        <div class="modal-head"><h2>${tr('Bots that have {name}', { name: esc(x.name) })}</h2><button type="button" class="btn ghost" data-dismiss>✕</button></div>
        <div class="modal-body">
          <div class="tool-toggles">${state.bots.map((bot) => `<label><input type="checkbox" name="bot" value="${esc(bot.id)}" ${(x.usedBy || []).includes(bot.id) ? 'checked' : ''}>${botLabel(bot)}</label>`).join('')}</div>
        </div>
        <div class="modal-foot"><button type="button" class="btn" data-dismiss>${tr('Cancel')}</button><button class="btn primary">${tr('Save')}</button></div>
      </form>`);
    $('#server-bots', m).onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api(`/connectors/servers/${encodeURIComponent(x.id)}/bots`, { method: 'PUT', body: { bots: $$('input[name=bot]:checked', m).map((c) => c.value) } });
        m.close();
        toast(tr('Saved'));
        renderConnectors(true);
      } catch (err) { toast(err.message, true); }
    };
  }));
}

// A Reconnect card under the reply of a job's run (#431, docs/api.md "A Reconnect card"): an app it found signed out, and
// the button that connects it again as this page does. The card says where that is (#464): opening, waiting for the
// sign-in, connected, or what went wrong; the button is never stuck. Kept per app, so a chat drawn again keeps it.
const reconnecting = new Map(); // slug -> { state: 'opening' | 'waiting' | 'connected' | 'failed', error?, turn }
function reconnectCardHTML(x) {
  const name = esc(String(x.name || x.app));
  const s = reconnecting.get(x.app) || {};
  const card = (inner) => `<div class="reconnect-card" data-reconnect-card="${esc(x.app)}" data-name="${name}">${inner}</div>`;
  if (s.state === 'connected') return card(`<span>${tr('{app} is connected', { app: `<b>${name}</b>` })}</span>`);
  const button = s.state === 'opening' ? `<button class="btn sm primary" disabled>${tr('Opening…')}</button>`
    : `<button class="btn sm primary" data-reconnect="${esc(x.app)}">${s.state === 'failed' ? tr('Try again') : tr('Reconnect')}</button>`;
  return card(`<span>${s.state === 'waiting' ? tr('{app} waits for sign-in', { app: `<b>${name}</b>` }) : tr('{app} is signed out', { app: `<b>${name}</b>` })}</span>${button}${s.error ? `<div class="reconnect-error" role="alert">${esc(s.error)}</div>` : ''}`);
}
// An app that has a missing app's card of the bot waiting (docs/api.md "A missing connected app") is connected from
// that card: the run draws no second one.
const connectCardFor = (botId, slug) => (Array.isArray(state.asks) ? state.asks : []).some((a) => a?.kind === 'connect-app' && a.app === slug && (a.botId ?? null) === (botId ?? null));
function reconnectCardsHTML(run) {
  return (Array.isArray(run?.reconnect) ? run.reconnect : []).filter((x) => x && typeof x.app === 'string' && !connectCardFor(run.botId, x.app)).map(reconnectCardHTML).join('');
}
// Every card of the app on the page, drawn again where it stands: in a chat, a group or the Chief's.
function redrawReconnect(slug) {
  for (const el of document.querySelectorAll('[data-reconnect-card]')) if (el.dataset.reconnectCard === slug) el.outerHTML = reconnectCardHTML({ app: slug, name: el.dataset.name });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-reconnect]');
  if (!b) return;
  const slug = b.dataset.reconnect;
  // A second press starts a new sign-in: the first one's wait ends and says nothing more.
  const turn = (reconnecting.get(slug)?.turn || 0) + 1;
  const live = () => reconnecting.get(slug)?.turn === turn;
  const set = (state, error) => { if (!live()) return; reconnecting.set(slug, { state, turn, ...(error ? { error } : {}) }); redrawReconnect(slug); };
  reconnecting.set(slug, { state: 'opening', turn });
  redrawReconnect(slug);
  connectApp(slug, () => set('connected'), { live, opened: () => set('waiting'), failed: (msg) => set('failed', msg), ended: () => set('idle') });
});

// How long the press waits for botdot to give the sign-in page's address.
const CONNECT_START_MS = 30_000;
// Composio's sign-in page opens in a new tab; this waits for the connection to become active.
// connected: what happens then, instead of this page's own list and its question of which bots may use it.
// on (a Reconnect card, a missing app's card): opened() once the sign-in page is open, failed(message) instead of a
// toast, ended() when the sign-in tab was closed without connecting or the wait ran out, and live() false to stop
// waiting. start() and status(answer): the requests that open the sign-in and ask how it stands, in place of the
// Connectors page's own (a missing app's card asks through its ask, docs/api.md "A missing connected app"). An
// answer with `expiresAt` is waited for until then.
// A sign-in page's address that a window can open: http(s), and one that parses (a bad one throws on navigation).
const webPage = (u) => { try { return ['http:', 'https:'].includes(new URL(String(u || '')).protocol); } catch { return false; } };

async function connectApp(slug, connected = null, on = {}) {
  const live = on.live || (() => true);
  const win = window.open('about:blank', '_blank'); // opened now, so pop-up blockers allow it
  const fail = (msg) => (on.failed ? on.failed(msg) : toast(msg, true));
  // another: one more account of an app that is connected (ADR 174); its bots are picked once it works.
  const start = on.start || (() => api('/connectors/connect', { method: 'POST', body: { app: slug, ...(on.another ? { another: true } : {}) } }));
  const status = on.status || ((r) => api(`/connectors/connections/${encodeURIComponent(r.connectionId)}`));
  // A botdot that never answers (a stuck server, a dropped link), or an answer with no page, ends here: the blank
  // window closes and the button says so, never left on "Opening…".
  let r, timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(tr("botdot didn't finish that. Try again in a moment."))), CONNECT_START_MS); });
  try {
    r = await Promise.race([new Promise((res) => res(start())), late]);
    if (!r?.noAuth && !webPage(r?.redirectUrl)) throw new Error(tr("botdot didn't finish that. Try again in a moment."));
  } catch (e) { win?.close(); return live() ? fail(e.message) : undefined; } finally { clearTimeout(timer); }
  if (!live()) { win?.close(); return; }
  // Connected: every bot has it now (ADR 231), so nothing is asked; one more account still picks the bots that move to it.
  const done = async (account = null) => {
    if (connected) return connected();
    await refresh();
    await renderConnectors(true);
    return account ? chooseAppBots(slug, true, account) : null;
  };
  if (r.noAuth) { win?.close(); return done(); }
  try { if (win && !win.closed) win.location = r.redirectUrl; else location.assign(r.redirectUrl); } catch { location.assign(r.redirectUrl); }
  if (on.opened) on.opened(); else toast(tr("Sign in on the page that opened. botdot notices when you're done."));
  const expires = Date.parse(r.expiresAt);
  const until = Number.isFinite(expires) && expires > Date.now() ? expires : Date.now() + 10 * 60_000;
  let closed = 0;
  while (Date.now() < until && live()) {
    await new Promise((res) => setTimeout(res, 3000));
    if (!live()) return;
    const c = await Promise.resolve().then(() => status(r)).catch(() => null);
    if (c?.status === 'ACTIVE') {
      if (!on.opened) toast(tr('Connected'));
      return done(on.another ? r.connectionId : null);
    }
    if (c && ['FAILED', 'EXPIRED'].includes(c.status)) { fail(c.statusReason ? tr("Connecting didn't work: {why}", { why: c.statusReason }) : tr("Connecting didn't work")); return connected ? null : renderConnectors(true); }
    // The sign-in tab was closed without connecting: one more look (it may have just finished), then no more waiting.
    if (win?.closed && ++closed > 1) break;
  }
  on.ended?.();
}

// account: the bots of one account of the app (ADR 174), named by its label; a bot picked moves to it.
function chooseAppBots(slug, justConnected = false, account = null) {
  const c = account && conn.data?.connections.find((x) => x.id === account);
  const used = c ? c.usedBy : state.bots.filter((b) => (b.connectors || []).includes(slug)).map((b) => b.id);
  const found = conn.catalog.find((t) => t.slug === slug) || conn.data?.connections.find((x) => x.toolkit === slug)?.app || { name: slug };
  const app = c?.label ? { ...found, name: c.label } : found;
  const m = openModal(`
    <form id="app-bots">
      <div class="modal-head"><h2>${justConnected ? tr('{app} is connected', { app: esc(app.name) }) : tr('Bots that may use {app}', { app: esc(app.name) })}</h2><button type="button" class="btn ghost" data-dismiss>✕</button></div>
      <div class="modal-body">
        <p class="muted" style="margin:0" title="${esc(tr("They'll read freely, but only send, post, change or delete things when you (or their task) ask for it."))}">${tr('They act on your real account.')}</p>
        ${botCheckboxes(used).replaceAll(SKILLS_OFF_ATTR(), '')}
      </div>
      <div class="modal-foot"><button type="button" class="btn" data-dismiss>${tr('Cancel')}</button><button class="btn primary">${tr('Save')}</button></div>
    </form>`);
  $('#app-bots', m).onsubmit = async (e) => {
    e.preventDefault();
    const bots = $$('input[name=bot]:checked', m).map((c) => c.value);
    try {
      await api(`/connectors/apps/${encodeURIComponent(slug)}/bots`, { method: 'PUT', body: { bots, ...(account ? { account } : {}) } });
      m.close();
      toast(tr('Saved'));
      await refresh();
      renderConnectors(true);
    } catch (err) { toast(err.message, true); }
  };
}
