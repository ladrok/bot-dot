// ---------- boot ----------

$('#more-btn').onclick = () => setView('settings');
// What an address names: its view, the id after it, and a bot's skill (#botsettings/<bot>/skill/<name>). Read at
// load (below) and on every change of the address, Back and Forward included (#1500).
const routeViews = () => ['chief', 'home', 'dashboard', 'bot', 'group', 'rooms', 'needs', ...Panel.NAMES, 'runs', 'vault', 'storage', 'skills', 'pages', 'company', 'settings', 'setup', 'connectors'];
function readRoute(hash) {
  const [view, sub, what, skill] = String(hash || '').slice(1).split('/');
  let name;
  if (sub && view === 'botsettings' && what === 'skill') { name = ''; try { name = decodeURIComponent(skill || ''); } catch {} }
  return { view, sub, skill: name, known: routeViews().includes(view) };
}
// The content an address names, selected for the view that shows it: a chat, a run, a bot's skill.
function selectRoute({ view, sub, skill }) {
  if (sub && view === 'runs') state.selectedRun = sub;
  if (sub && (view === 'chief' || view === 'chiefsettings') && !$('#chat-thread')) state.chatId = sub;
  if (skill !== undefined) state.openSkill = { bot: sub, name: skill };
}
const routeSub = ({ view, sub }) => (BOT_NAMES.includes(view) || GROUP_NAMES.includes(view) || view === 'rooms' ? sub : undefined);
// Setup must also open when its address is typed into an already open tab. Any other view the address names opens
// too, once the first view is drawn: the page wrote that address itself (writeHash), an unknown one, a document
// (it reloads, below) and a room's invite link (rooms.js) change nothing here.
addEventListener('hashchange', () => {
  const hash = location.hash;
  if (hash === '#setup') return setView('setup');
  if (!state.routed || hash === state.hash || hash.startsWith('#doc/')) return;
  const route = readRoute(hash);
  if (!route.known || (route.view === 'rooms' && String(route.sub || '').startsWith('join='))) return;
  // A chat or a run is drawn by the functions that open it: its page may be built already, showing another one.
  if (route.view === 'chief' && route.sub) openChiefChat(route.sub);
  else if (route.view === 'runs' && route.sub) openRun(route.sub);
  else {
    const built = !!$('#chat-thread'), was = state.chatId;
    selectRoute(route);
    setView(route.view, routeSub(route));
    // The Chief's settings with a chat of their own: that chat is drawn beside them too.
    if (route.view === 'chiefsettings' && route.sub && built && route.sub !== was) showChat(route.sub);
  }
  // A chat named alone (Back from its panel's address): the panel closes, so the address stays what was asked.
  if (['bot', 'chief', 'group'].includes(route.view) && state.panel) setPanel('close');
});
$('#feedback-btn').onclick = () => openFeedback();
initSideGrip();
initChatGrip();
initSearch(); // the search field behind its icon in the top bar (list.js)
// Crossing 1001 px: the list is drawn as the window's width asks, and Home (the main panel's page) gives way to the Board's own page.
matchMedia(WIDE).addEventListener('change', () => { if (!isWide() && state.view === 'home') setView('dashboard'); renderContacts(); });
initQuote(); // the Quote button by text selected in a chat (chief.js)
// The pages opened from Settings (or Setup) go back there.
document.addEventListener('click', (e) => { if (e.target.closest('[data-sub-back]')) setView(state.subFrom || 'settings'); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-sign-in]')) setView('setup'); }); // the standing line's "Sign in"
document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-change-provider]')) return;
  setView('settings', 'models');
  $('#settings-model > summary')?.focus();
});
$('#contact-search').oninput = () => { searchChats(); renderContacts(); markSearch(); };
addEventListener('keydown', onListKey); // the list's keys: digits, Esc and Ctrl+K, from 1001 px
document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-back]')) return;
  if (e.target.closest('#chat-row') && CHAT_VIEWS.includes(state.view)) backFromChat(); else showList();
});
// The browser's Back from a chat that opened as a step of its own (writeHash): out of the chat, as its Back (#1507).
// Before the address's own route (hashchange, above): the address it comes back to is then what the page shows.
addEventListener('popstate', (e) => {
  if (stepGone() || !leftStep(e)) return;
  if (CHAT_VIEWS.includes(state.view) && $('#app').classList.contains('in-main')) leaveChat();
  state.hash = location.hash; // the list keeps the address of the entry it is on: no route of its own
});
// A picture in a chat opens big on this page (served as a download, a plain link would save it).
document.addEventListener('click', (e) => {
  const a = e.target.closest('a.file-image, img.shot');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  const src = a.tagName === 'IMG' ? a.src : a.getAttribute('href');
  const d = document.createElement('dialog');
  d.className = 'viewer';
  d.innerHTML = `<img src="${esc(src)}" alt="${esc(a.title || a.alt || '')}">`;
  d.onclick = () => d.close();
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
});

// The first paint (#app.booting, index.html): only the logo and "Loading…" until the first view is chosen and the
// features say whether the page has projects, and if so they are read (state.companyRead). The list drawn before that
// (the first refresh) is the one of a window without projects, and the page would jump from it to the rail. Features
// learned late (the front door's /version first, or none: readAll asks again) hold it too, never past BOOT_CAP_MS.
const BOOT_CAP_MS = 10_000;
const endBoot = () => $('#app').classList.remove('booting');
const projectsAsked = () => typeof Company === 'undefined' || !state.features.includes('company') || !!state.companyRead;
async function layoutKnown() {
  while (!state.features.length || !projectsAsked()) await new Promise((r) => setTimeout(r, 250));
  await state.companyRead;
}
setTimeout(endBoot, BOOT_CAP_MS);
// An answer tapped in a notification before the AI notice was accepted: the worker did not send it (sw.js), its chat is opened.
function sayUnsent() {
  if (AiNotice.accepted()) { AiNotice.tellWorker(); return toast(tr('Not sent'), true); } // only the worker did not know
  AiNotice.ask();
  toast(tr('Not sent: {why}', { why: AiNotice.refused() }), true); // over the notice
}

(async () => {
  // What the first view needs is asked for at once and side by side (#1103), and each is awaited only where it is used:
  // /status (which can wait on docker) and /setup after the list is drawn, /settings by the language and by the first
  // refresh, which uses this answer instead of asking again.
  const figure = loadFigure();
  const statusRead = api('/status').catch(() => null);
  const setupRead = api('/setup').catch(() => null);
  const settingsRead = api('/settings').catch(() => null);
  state.bootSettings = settingsRead;
  await loadFeatures();
  // Requests can finish while the parser still waits on groups.js or another view (#2231).
  // Keep the parallel reads above, but draw only once every script has run.
  if (document.readyState === 'loading') await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  await I18n.sync(api, state.features, settingsRead.then((s) => s || Promise.reject(new Error('no settings')))); // the account's language (#645): the page loads again when it changed
  // A document's own tab (#348): the document alone, none of the app.
  if (location.hash.startsWith('#doc/')) return DocPage.show(location.hash, docPageTools()); // its page hides #app, the cover with it
  // And the browser's back to a document, or its address typed in: the document alone, drawn at load.
  addEventListener('hashchange', () => { if (location.hash.startsWith('#doc/')) location.reload(); });
  showAdminLink();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) lookAgainAtAdminLink(); });
  await figure;
  const route = readRoute(location.hash);
  const { view, known } = route;
  // A room's invite link (rooms.js, ADR 068): "Join" opens once rooms are known; the page opens on the list of rooms.
  const sub = view === 'rooms' && typeof joinFromLink === 'function' && joinFromLink(route.sub) ? undefined : route.sub;
  selectRoute({ ...route, sub });
  await refresh();
  // Setup has its own checklist. A slow computer check must not hold its controls or the feed back.
  const statusReady = statusRead.then((status) => { state.status = status; renderStatus(); });
  if (typeof Company !== 'undefined') state.companyRead = Company.init() || null; // the rail, and the projects once the features are known (#669)
  // First start, or Claude isn't signed in: open the setup page.
  const setupNow = await setupRead;
  const needsSetup = opensSetup(setupNow);
  if (needsSetup || view === 'setup') {
    state.bootSetup = typeof setupNow?.done === 'boolean' ? setupNow : null;
    setView('setup');
  } else {
    await statusReady; // other views can need the computer's status when drawn
    // Without an address: the space this device last had (#837), a project or Home's Chief.
    const space = typeof Company !== 'undefined' && (state.features || []).includes('company') && Company.place() === 'company' ? 'company' : isWide() ? 'home' : 'chief';
    setView(known ? view : space, routeSub({ view, sub }));
    if (!known) showList(); // phones start on the contact list
  }
  if (new URLSearchParams(location.search).has('unsent')) { // opened by such a tap (sw.js); said once
    history.replaceState(history.state, '', location.pathname + location.hash);
    sayUnsent();
  }
  const noticed = AiNotice.start(); // who gets what you send (ai-notice.js), before the rest; the chats load behind it
  if (!needsSetup) noticed.then(showWhatsNew); // after an update: what changed, once (whats-new.js)
  noticed.then((yes) => { if (yes && state.view === 'company') Company.redraw(); }); // a project's setup goes on by itself
  if (needsSetup) endBoot(); else layoutKnown().finally(endBoot); // setup needs no projects
  state.routed = true; // from now on the address opens what it names (the listener above)
  // No time zone of its own yet (#756): the botdot takes this device's, once, so bots say times in the owner's time.
  if (setupNow && !setupNow.savedTimezone && deviceTimezone()) api('/setup', { method: 'PUT', body: { deviceTimezone: deviceTimezone() } }).catch(() => {});
  // Keep things fresh without clobbering an open dialog. The live feed says when something changed, so while
  // it's connected this only checks once a minute; nothing while the page is hidden.
  const live = () => state.feed?.readyState === 1;
  const due = (at, ms) => !live() || away.on || Date.now() - (at || 0) >= ms; // away: asked again soon, also when a proxy holds the feed open
  const refreshUnlessDialog = () => { if ($('#modal').open) state.refreshOwed = true; else refresh(); };
  setInterval(() => { if (!document.hidden && due(state.refreshedAt, 60_000)) refreshUnlessDialog(); }, 8000);
  // What was put off while a dialog was open is read when it closes (#1067).
  $('#modal').addEventListener('close', () => { if (state.refreshOwed) { state.refreshOwed = false; refresh(); } });
  pollLoginRequests();
  setInterval(() => { if (!document.hidden && due(loginReq.polledAt, 60_000)) pollLoginRequests(); }, 3000);
  pollBitwarden();
  setInterval(() => { if (!document.hidden && due(bwUi.polledAt, 60_000)) pollBitwarden(); }, 4000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    refreshUnlessDialog();
    pollLoginRequests();
    pollBitwarden();
  });
  followFeed(); // and what happens in the groups (groups.js)
  // Notifications on this device (push.js): botdot is given this browser's subscription again, and a tap on one
  // of them opens what it is about.
  if (state.features.includes('web-push') && Push.supported(window)) {
    Push.again(window, api);
    Push.onTap(window, (target, { unsent } = {}) => {
      openTarget(target);
      if (unsent) sayUnsent();
    });
  }
  // A click on one of the desktop app's notifications (ADR 138): the app posts the target to this window itself.
  addEventListener('message', (e) => { if (e.source === window && e.origin === location.origin && e.data?.type === 'open') openTarget(e.data.target); });
})().catch((e) => { endBoot(); throw e; }); // a start that fails uncovers the page: its standing line says what is wrong
