// ---------- the live feed ----------

// botdot's live feed (/api/events): refresh right away when something happens, instead of waiting
// for the next periodic check (which stays, in case the feed drops).
// The feed is opened again when it has been quiet too long, the network came back or the page is shown again and it
// was quiet (feed-watch.js, #1078): every listener is put on each feed it opens, and each event counts as heard.
function followFeed() {
  if (!window.EventSource) return;
  const watch = FeedWatch.keeper((since, heard) => {
    const es = new EventSource(FeedWatch.url(since)); // with the guarded memory changes: each has a card here
    const add = es.addEventListener.bind(es);
    es.addEventListener = (type, fn, opts) => add(type, (e) => { heard(e); fn(e); }, opts);
    state.feed = es;
    listenFeed(es);
    if (typeof followGroups === 'function') followGroups(es); // what happens in the groups (groups.js)
    return es;
  });
  watch.start();
  setInterval(() => watch.check(), FeedWatch.EVERY_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) watch.check(); });
  addEventListener('online', () => watch.start()); // the old socket is likely dead: open a new one at once
}

function listenFeed(es) {
  let timer = null;
  // Under an open dialog nothing is drawn (it would wipe what is typed in it): the refresh is owed, and boot.js reads
  // it when the dialog closes (#1067).
  const soon = () => { clearTimeout(timer); timer = setTimeout(() => { if ($('#modal').open) state.refreshOwed = true; else refresh(); }, 300); };
  es.addEventListener('ping', () => {}); // botdot's heartbeat: heard, nothing else
  es.onopen = () => { setAway(false); state.skillLibAt = 0; soon(); }; // back after a break: the line goes, and catch up (the skills too)
  // run_waits: a run began to wait for the owner's OK on an action in a connected app, or stopped waiting (its `waitingFor`).
  ['run_started', 'run_finished', 'run_waits', 'bot_message', 'waiting', 'chief_reply', 'chief_edited', 'chief_suggestion', 'approvals', 'asks', 'bots', 'reset'].forEach((t) => es.addEventListener(t, soon));
  // A bot may have made or picked a skill: the refresh fetches the library again, so "/" and mentions know it at once (#486).
  ['bots', 'reset'].forEach((t) => es.addEventListener(t, () => { state.skillLibAt = 0; }));
  ['login_request', 'login_request_closed'].forEach((t) => es.addEventListener(t, () => { pollLoginRequests(); soon(); })); // soon: the bot's face shows it needs you
  es.addEventListener('notes_held', soon); // the wake gate held a note for a bot's next run (ADR 083): its inbox is read again
  es.addEventListener('run_steered', soon); // a run read a message the owner steered into it (ADR 040): the refresh draws it there
  es.addEventListener('bitwarden', () => pollBitwarden());
  // A bot's watches changed (ADR 248): its open chat reads them again.
  es.addEventListener('watches', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (d.botId && state.view === 'bot' && state.botId === d.botId) loadWatches(d.botId);
    if (!d.botId) drawChiefWatches(); // the Chief's, which have no bot (chief.js)
  });
  // A bot saved a page (#346): an open page and the bot's list of pages follow (public/pages.js).
  es.addEventListener('page', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (typeof Pages !== 'undefined') Pages.changed(d);
    state.mentionPagesAt = 0; // its title can be mentioned now (#473)
    loadMentionPages();
  });
  // An app's saved data changed on another device (ADR 353): the frames of that page are handed it (public/app-frame.js).
  es.addEventListener('page-data', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (typeof AppFrame !== 'undefined') AppFrame.told(d);
  });
  // A comment on a bot's file changed (ADR 329): an open file of that bot reads its comments again (public/viewer.js).
  es.addEventListener('file_comments', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (typeof DocViewer !== 'undefined') DocViewer.commentsChanged(d);
  });
  // The company changed (#669): its place follows, from any app or the Chief's tools (company.js).
  es.addEventListener('company', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (typeof Company !== 'undefined') Company.changed(d, true); // its name can be mentioned now: the mentions read the projects the page holds (#700)
  });
  // One project changed, or was deleted (#689): from a server with several, the Projects place follows it.
  es.addEventListener('project', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (typeof Company !== 'undefined') Company.projectChanged(d);
  });
  // The Chief's own jobs changed (#408): their list in its settings follows.
  es.addEventListener('chief_jobs', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (Array.isArray(d.jobs)) { drawChiefJobs(d.jobs); drawChiefJobChips(d.jobs); }
  });
  // A chat's new replies changed: its dots follow, in every app.
  es.addEventListener('unread', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (d.chat) setUnread(d.chat, d);
  });
  // A bot's open question changed (`asks` with `botId`; the event of the same name without it lists what waits in
  // Needs you): its line in the list follows at once, also in a page that did not send the answer.
  es.addEventListener('asks', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (Unread.asked(state.bots, d)) renderContacts();
  });
  es.addEventListener('reset', () => { if (openingLines.clear()) { renderContacts(); placeStatusLines(); } }); // the refresh reads them again
  // Too long away (or botdot restarted): reload everything (docs/api.md, `event: reset`). The refresh does not read the
  // projects again, so they are read here (the mentions follow them). The project shown stays the one shown.
  es.addEventListener('reset', () => {
    state.mentionProjectsAt = 0;
    if (typeof Company === 'undefined') return;
    Company.load().then(() => {
      Company.drawSide();
      if (state.view === 'company' || (typeof Dock !== 'undefined' && Dock.docked())) Company.redraw();
    });
  });
  // What waits for the owner, as the feed lists it, at the start and whenever it changes: a waiting job says
  // there what a yes on it starts (needsItems). The refresh that follows draws it.
  const waits = (of) => (e) => { try { state.approvals = of(JSON.parse(e.data)) || null; } catch { /* not ours */ } };
  es.addEventListener('hello', waits((d) => d.approvals));
  es.addEventListener('approvals', waits((d) => d));
  // Whether Claude is signed in, at the start and whenever it changes: the standing line follows (setSignedOut).
  const claude = (of) => (e) => { try { setSignedOut(of(JSON.parse(e.data))); } catch { /* not ours */ } };
  es.addEventListener('hello', claude((d) => d.claude));
  es.addEventListener('claude', claude((d) => d));
  es.addEventListener('chatgpt', () => chatgptChanged().catch(() => {}));
  // The owner's messages that wait in a chat changed: one was taken, started, or was taken back. The whole list
  // comes with it, also to a page that sent none of them.
  es.addEventListener('queued', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (typeof d.chat === 'string') setQueued(d.chat, d.queued);
  });
  es.addEventListener('queued', soon); // and the bots are read again: a list fetched before this one may be drawn meanwhile
  // The Chief began a reply this page may not have asked for: after an OK, for a message that waited, for a late
  // result. Its working line shows, and the chat is read again so that the turn and its reply are followed.
  // While this page is sending there, or follows the reply before it, that is done when that ends.
  // The Chief was given another name (#41), in setup, in an app or by asking it.
  es.addEventListener('chief_name', (e) => {
    if (takeChiefName(JSON.parse(e.data).name)) { renderContacts(); drawChiefName(); drawPanelHead(); }
  });
  // A deleted chat also clears its notification. Check a question on Home even if it was already read.
  es.addEventListener('chat_seen', (e) => {
    const chat = state.questionChat;
    if (chat && JSON.parse(e.data).chat === `chief:${chat.id}`) soon();
  });
  es.addEventListener('chief_started', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (typeof d.chatId !== 'string' || !d.chatId) return;
    if (state.questionChat?.id === d.chatId) soon();
    if (!chiefTurns.has(d.chatId)) chiefTurns.set(d.chatId, '');
    placeStatusLines();
    if (state.view !== 'chief' || d.chatId !== state.chatId || MessageBox.sending($('#view-chief form.composer'))) return;
    if (state.chatStream) state.chatReload = true;
    else showChat(d.chatId);
  });
  // A working bot said its opening line: under its chat and as its preview in the list, at once. From a server
  // with the working line a bot's line comes as `working_line` (below); the Chief's comes here as before.
  es.addEventListener('opening_line', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (d.runId && !OpeningLine.says('opening_line', state.features)) return;
    if (openingLines.say(d.chat, d.text, d.runId ?? null)) { renderContacts(); placeStatusLines(); }
  });
  // A working bot's line changed: the server's words for what it is doing now, in the same two places.
  es.addEventListener('working_line', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    // How many steps it took so far (docs/api.md, "A run's steps"), for its block's step line.
    const held = Number.isInteger(d.steps) && state.runs.find((r) => r.id === d.runId && r.steps?.count !== d.steps);
    if (held) held.steps = { ...(held.steps || {}), count: d.steps };
    if (openingLines.say(d.chat, d.text, d.runId ?? null)) { renderContacts(); placeStatusLines(); } else if (held) placeStatusLines();
  });
  // Its run ended, with an answer or without: the line goes, before the refresh that shows the reply.
  es.addEventListener('run_finished', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (openingLines.end(`bot:${d.botId}`, d.id)) { renderContacts(); placeStatusLines(); }
  });
  // A tile's new value, or the Board changed (the Chief added a tile).
  es.addEventListener('dashboard', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    // A tile sent alone is not read for the sandbox's address: an app card keeps the one it has (ADR 353).
    if (d.tile && state.dash) { state.dash.tiles = state.dash.tiles.map((t) => (t.id === d.tile.id ? (t.app && d.tile.kind === 'page' ? { ...d.tile, app: t.app } : d.tile) : t)); if (state.view === 'dashboard') renderDashboard(); else if (state.view === 'home') renderHome(); }
    else loadDash(!boardShown());
    if (typeof DocViewer !== 'undefined') DocViewer.tileChanged(d.tile?.id); // a page whose blocks read it (#395)
    if (typeof AnswerViews === 'object') AnswerViews.tileChanged(d.tile?.id); // an answer view bound to it, in the open chat (#1630)
  });
  // An app the Chief builds: its Building card on the Board changed, ended, or the page is there now (#2226).
  es.addEventListener('app-build', () => { loadDash(!boardShown()); });
  // A working bot's plan changed (#629): on its run as the page holds it, and its chat drawn again when it is open.
  // The run's own stream says it too, but one that dropped says nothing more, and the feed reconnects.
  es.addEventListener('run_plan', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    const held = state.runs.find((r) => r.id === d.runId && r.status === 'running');
    if (!held || JSON.stringify(held.plan ?? null) === JSON.stringify(d.plan ?? null)) return;
    if (d.plan) held.plan = d.plan; else delete held.plan;
    if (state.view === 'bot' && state.botId === held.botId) renderBotChat();
  });
  // A working bot took a step (#633): its steps so far, rows and all, on its run as the page holds it, and its chat
  // drawn again when it is open, so a step line that is open grows as the run goes.
  es.addEventListener('run_steps', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    const held = state.runs.find((r) => r.id === d.runId && r.status === 'running');
    if (!held || !d.steps || JSON.stringify(held.steps ?? null) === JSON.stringify(d.steps)) return;
    held.steps = d.steps;
    if (state.view === 'bot' && state.botId === held.botId) renderBotChat();
  });
  // A reply in the Chief chat that's open, which this page isn't following: a bot's reply posted there, an unasked
  // message, or the Chief answering a message sent from the phone. Show it (after the Chief's own reply, if that's
  // still coming).
  es.addEventListener('chief_reply', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    // The Chief's own reply ended; a bot's file doesn't end it, nor a "/btw" answer beside it (#386). A reply this page
    // follows ends with its stream (followChief).
    if (!d.from && !d.btw) {
      const followed = state.chatStream && d.chatId === state.chatId;
      if ([openingLines.end(`chief:${d.chatId}`), !followed && chiefTurns.delete(d.chatId)].some(Boolean)) placeStatusLines();
    }
    if (state.view !== 'chief' || d.chatId !== state.chatId) return;
    // The Chief's own reply arrives through its stream; a bot's reply or an unasked message that waited for it doesn't.
    // A "/btw" answer shows at once, above the reply that is still coming.
    if (d.btw) showChat(d.chatId);
    else if (state.chatStream) { if (d.from || d.unasked) state.chatReload = true; }
    else showChat(d.chatId);
  });
  // A note botdot wrote changed its words in place (#1804: the new-version card follows the account's update): when its chat is
  // on screen the chat is read again, after the reply that is still coming; the list's line follows through the refresh above.
  es.addEventListener('chief_edited', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (state.view !== 'chief' || d.chatId !== state.chatId) return;
    if (state.chatStream) state.chatReload = true;
    else showChat(d.chatId);
  });
  // An unasked message was rated, here or in another app: its thumbs follow, when its chat is on screen.
  es.addEventListener('rating', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    const thread = $('#chat-thread');
    if (!thread || !d.chatId || thread.dataset.chat !== d.chatId || !Number.isInteger(d.index)) return;
    Ratings.show($(`.rate[data-rate="${d.index}"]`, thread), d.rating);
  });
  // The account's language changed in another app (#645): this page follows, unless something is being written.
  es.addEventListener('language', (e) => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (typeof d.language !== 'string' || !d.language || d.language === I18n.language) return;
    if ($$('textarea, input[type=text]').some((el) => el.value.trim()) || $('#modal').open) return; // at the next load
    I18n.sync(api, state.features);
  });
}
