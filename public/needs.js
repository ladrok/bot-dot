// ---------- Needs you: everything waiting for the owner, as small heads in a banner and cards on a page ----------

// Jobs, memory changes, login and payment requests, and a locked Bitwarden, each with its bot (none: the Chief's).
// The memory changes that wait, guarded ones too (docs/api.md, "A guarded change"): each is a card here.
const MEMORY_WAITS = '/memory/pending?guarded=1';
// group: the group a card was asked in, `{ id, name }` (groupOfNeed): it stands at the end of that group's chat
// (groups.js) and in no bot's own.
function needsItems() {
  const bw = state.bw;
  return needsList(bw).map((x) => { const group = groupOfNeed(x); return group ? { ...x, group } : x; });
}
function needsList(bw) {
  return [
    ...(loginReq.pending || []).map((r) => {
      const chief = r.from === 'chief' && !botById(r.botId);
      return { key: `req:${r.id}`, kind: r.kind === 'card' ? 'pay' : 'login', r, bot: chief ? CHIEF_BOT : r.bot, color: chief ? CHIEF_COLOR : colorOf(r.bot) };
    }),
    ...(bw && bw.configured && !bw.unlocked ? [{ key: 'bitwarden', kind: 'bitwarden', bot: bw.wantedBy, color: bw.wantedBy ? colorOf(bw.wantedBy) : CHIEF_COLOR }] : []),
    ...pendingJobs().map(({ bot, job }) => ({ key: `job:${job.id}${changeKey(job)}`, kind: 'job', bot, job, color: bot.color })),
    ...(state.memPending || []).map((p) => ({ key: `mem:${p.id}`, kind: 'memory', p, bot: p.bot, color: colorOf(p.bot) })),
    // A permission or a skill a bot (or the Chief) asked for, and a tool the Chief asks to install for a bot.
    // The Chief's own action in a connected app (`chief`, ADR 047) is the Chief's card, as a skill it asks for is.
    ...(state.asks || []).map((a) => ({ key: `ask:${a.id}`, kind: 'ask', a, bot: a.bot || (a.kind === 'skill' || a.chief ? CHIEF_BOT : null), color: a.bot ? colorOf(a.bot) : CHIEF_COLOR })),
    // A tile on the Board with a script: it runs on this computer, so it waits for you.
    ...(state.dash?.pending || []).map((t) => { const b = botById(t.bot); return { key: `tile:${t.id}:${tileScripts(t).join('').length}${changeKey(t)}`, kind: 'tile', t, bot: b || null, color: b ? b.color : CHIEF_COLOR }; }),
    // A bot's plan for the Chief: nothing happens until you approve it (here or in its chat).
    ...(state.chats || []).filter((c) => c.waiting).map((c) => ({ key: `sug:${c.id}`, kind: 'suggestion', chat: c, bot: c.waiting.from, color: colorOf(c.waiting.from) })),
  ];
}

// A bot, or a group whose member, asks the owner a question in its chat (docs/api.md, "A bot that asks"): the ones whose
// row says "Asks" in the list (keyAsks, list.js), one entry each: `{ key, bot | group, text }`. It is no card (nothing
// to approve, only a reply to give), so it stands beside the cards in Needs you, with a "Reply" that opens that chat, and
// counts as one wait. A group a card already waits in is left out: the card says that wait (as the project's count does,
// Keypad.projectWaits).
function askingItems() {
  if (typeof keyAsks !== 'function') return [];
  const carded = new Set(needsItems().flatMap((x) => (x.kind === 'batch' ? x.items || [] : [x])).map((x) => x.group?.id).filter(Boolean));
  const bots = (state.bots || []).filter((b) => keyAsks(b)).map((bot) => ({ key: `asks:bot:${bot.id}`, bot, text: Unread.asks(bot) }));
  const groups = (state.groups || []).filter((g) => keyAsks(g) && !carded.has(g.id)).map((group) => ({ key: `asks:group:${group.id}`, group, text: groupLine(group).prev }));
  return [...bots, ...groups];
}
// How many waits Needs you lists: one per card (a batch as one), and one per asking bot or group.
const needsCount = () => batched(needsItems()).length + askingItems().length;

// A member's question in a group began or ended (a bot's own comes with the refresh its `asks` event asks for): Needs you,
// or Home's Needs you, whichever is open, lists it now.
function drawAskingNeeds() {
  if (state.view === 'needs') renderNeeds();
  else if (state.view === 'home') renderHome();
}

// An asking entry's row: who asks (its head and name), the question in one line, and "Reply".
function askingHTML(x) {
  const who = x.bot ? botLabel(x.bot) : `<span class="need-group">${groupPicture(x.group)}${esc(x.group.name)}</span>`;
  return `<div class="card need-card need-asking" data-need="${esc(x.key)}" data-asking="${esc(x.key)}">
      <div class="need-who">${who}</div>
      <div class="need-title need-question">${esc(x.text)}</div>
      <div class="need-actions"><button class="btn sm primary" data-asking-open>${tr('Reply')}</button></div>
    </div>`;
}
// "Reply" opens that bot's, or that group's, chat.
function wireAsking(root, asking) {
  const byKey = new Map(asking.map((x) => [x.key, x]));
  $$('.need-asking[data-asking]', root).forEach((el) => {
    const x = byKey.get(el.dataset.asking);
    const open = $('[data-asking-open]', el);
    if (x && open) open.onclick = () => showWait(x.bot ? { view: 'bot', id: x.bot.id, runId: x.bot.asks?.runId || null } : { view: 'group', id: x.group.id, runId: x.group.asks?.runId || null }); // at the message that asks
  });
}

// The group a card was asked in, `{ id, name }`, or null for a card of a bot's own chat (docs/api.md, "A card and
// a question in a group"). An ask, a login request and a memory change carry it; for a waiting job and a tile the
// feed's list of what waits does (`approvals`).
function groupOfNeed(x) {
  const fed = (list, same) => (Array.isArray(list) ? list : []).find((c) => c && same(c));
  const from = x.kind === 'ask' ? x.a : x.kind === 'login' || x.kind === 'pay' ? x.r : x.kind === 'memory' ? x.p
    : x.kind === 'job' ? fed(state.approvals?.jobs, (j) => j.botId === x.bot?.id && j.jobId === x.job?.id)
    : x.kind === 'tile' ? fed(state.approvals?.tiles, (t) => t.tileId === x.t?.id) : null;
  if (typeof from?.groupId !== 'string' || !from.groupId) return null;
  const name = (state.groups || []).find((g) => g.id === from.groupId)?.name || (typeof from.groupName === 'string' ? from.groupName : '');
  return { id: from.groupId, name: name || tr('a group') };
}

// One card per run (docs/api.md, "One card per run"): the asks that share a `batch` are one card, where the first of
// them stood, with "Allow all" and "Decline all" above each ask's own card. A batch with one ask left on the page is
// that ask's card again. items: what stands on the page or in the chat, open ones only.
const batchIdOf = (x) => (x.kind === 'ask' && typeof x.a.batch?.id === 'string' && x.a.batch.id ? x.a.batch.id : null);
function batched(items) {
  const count = new Map();
  for (const x of items) { const id = batchIdOf(x); if (id) count.set(id, (count.get(id) || 0) + 1); }
  const out = [];
  const cards = new Map();
  for (const x of items) {
    const id = batchIdOf(x);
    if (!id || count.get(id) < 2) { out.push(x); continue; }
    if (!cards.has(id)) {
      const card = { key: `batch:${id}`, kind: 'batch', id, title: said(x.a.batch.title), items: [], bot: x.bot, color: x.color, ...(x.group ? { group: x.group } : {}) };
      cards.set(id, card);
      out.push(card);
    }
    cards.get(id).items.push(x);
  }
  return out;
}
// What "Allow all" leaves to an ask's own buttons (`own` on its batch): a Vault secret, an action too long to show.
const ownYes = (x) => x.a?.batch?.own === true;

// A change has a card of its own: a second change to the same job or tile, proposed after the first was answered
// on this page, is a new card and not the answered one.
const changeKey = (x) => (changeOf(x) ? `:change:${said(changeOf(x).at)}` : '');


const needsFigures = (items) => `<span class="needs-figs">${items.map((x, i) => `<i style="animation-delay:${(i * 0.15).toFixed(2)}s">${x.bot ? botMark(x.bot) : Figure.small(CHIEF_COLOR, Figure.CHIEF)}</i>`).join('')}</span>`;

// What one thing waits on, in a few words, after its bot's name in its row of Needs you on the keypad (#397, #635): its
// card's title where the server sends one, else the words its card is drawn with.
function needLine(x) {
  const a = x.a || {};
  switch (x.kind) {
    case 'batch': return x.title || tr('Several actions');
    case 'job': return jobCard(x.job).title;
    case 'tile': return tileCard(x.t).title;
    case 'memory': return said(x.p.title) || tr('A memory change');
    case 'suggestion': return tr('A plan: {title}', { title: x.chat.title });
    case 'tilesug': return tr('“{title}” on the Board', { title: x.s.tile.title });
    case 'bitwarden': return tr('Bitwarden is locked');
    case 'pay': return tr('Pay on {site}', { site: x.r.site });
    case 'login': return tr('A login for {site}', { site: x.r.site });
    default:
      if (said(a.headline)) return said(a.headline); // the action itself, as the card says it (answers, docs/api.md "A rule a bot asks to lift")
      if (a.kind === 'permission') return tr('wants to {what}', { what: a.what?.label || a.permission });
      if (ToolCard.is(a)) return said(a.title) || tr('A tool to install');
      if (a.kind === 'skill' && !a.written) return tr('The skill “{name}”', { name: a.skill?.name || '' });
      return said(a.title) || said(a.text) || tr('An OK');
  }
}
// The bots something waits for: a key of theirs says "Needs you".
const needsBots = (items) => new Set(items.flatMap((x) => (x.kind === 'batch' ? x.items : [x]).map((y) => y.bot?.id).filter(Boolean)));
// A card its row in Needs you on the keypad answers with No and Allow (#635): a plain yes or no whose row says all that
// the yes gives (approve only what is shown: Milestones 5 and 8). That is a permission a bot asks for, "wants to browse
// the web", unless its yes is given on its card only. Anything else opens its card.
// A rule a bot asks to lift, from a server that says what each answer does (`answers`, readAnswers), is one too when its row says
// the whole action (`headline`, wrapped, never cut) and its line: an action too long to show (`more`) or cut rows stay on the card.
const answersInline = (x) => x.kind === 'ask' && ((x.a.kind === 'permission' && x.a.yesOn !== 'card') || rowSaysAll(x.a));
const rowSaysAll = (a) => a.kind === 'override' && !!said(a.headline) && !!readAnswers(a) && !tooLong(a) && !rowsCut(a);

// One row of Needs you (the phone's Home, the top of a wide Home, a project's page): its bot's head `head`, the words that open
// the card in its chat (`see`), then its buttons: the answers of an ask that says them (Decline, Allow once, Always allow, in
// the server's words), else No and Allow, a missing app's main button, or Review. `i`: the row's place among those wired
// (wireNeedRows); `end`: what stands before the buttons (a project's square).
function needRowHTML(x, i, head, end = '') {
  const a = x.kind === 'ask' ? x.a : null;
  const lead = a && said(a.headline) ? said(a.lead) : '';
  const who = x.bot?.name || chiefTitle();
  const words = lead ? `<b>${esc(needLine(x))}</b><span>${esc(lead)}</span>` : `<b>${esc(who)}</b> <span>${esc(needLine(x))}</span>`;
  return `<div class="kp-need${lead ? ' says' : ''}" data-need-row="${esc(x.key)}">${head}<button type="button" class="kp-need-text" data-kp-see="${i}" title="${esc(who)}">${words}</button>${end}${needActsHTML(x, i)}</div>`;
}
function needActsHTML(x, i) {
  if (answersInline(x)) {
    const ax = x.kind === 'ask' && x.a.kind === 'override' ? readAnswers(x.a) : null;
    const no = `<button type="button" class="kp-no" data-kp-no="${i}">${esc(ax ? ax.no.label : tr('No'))}</button>`;
    const yes = !ax || ax.yes ? `<button type="button" class="kp-allow" data-kp-yes="${i}">${esc(ax ? ax.yes.label : tr('Allow'))}</button>` : '';
    const always = ax?.always ? `<button type="button" class="kp-always" data-kp-always="${i}">${esc(ax.always.label)}</button>` : '';
    return `<div class="kp-acts">${always}${no}${yes}</div>`;
  }
  const label = actLabel(x);
  return `<div class="kp-acts">${label ? `<button type="button" class="kp-allow" data-kp-act="${i}">${esc(label)}</button>` : `<button type="button" class="kp-allow" data-kp-open="${i}">${tr('Review')}</button>`}</div>`;
}

// Whether the banner stays away: nothing waits, the Needs you page or a wide Home (its top is Needs you) is up, or a project's page shows the same asks in its own
// Needs you (a second banner says nothing more).
const bannerHidden = (items) => !items.length || state.view === 'needs' || (state.view === 'home' && isWide()) || !!(typeof Company !== 'undefined' && Company.pageHolds?.(items));
// The banner's place only, for a page that changes what is on screen with no change of what waits (a project's Team view, another project).
function syncNeedsBanner() {
  const banner = $('#needs-banner');
  if (banner) banner.classList.toggle('hidden', bannerHidden(batched(needsItems())));
}

// The banner: one small head per thing, in its bot's colour and hat, nothing to count. Review opens the one thing, or the page for several.
function showNeeds() {
  tellTab();
  const banner = $('#needs-banner');
  if (!banner) return;
  const items = batched(needsItems());
  const review = () => (items.length === 1 ? openNeedInChat(items[0]) : setView('needs'));
  banner.classList.toggle('hidden', bannerHidden(items));
  if (items.length) {
    banner.innerHTML = `${needsFigures(items)}<span>${tr('Waiting for your OK')}</span><button class="btn sm primary" id="needs-open">${tr('Review')}</button>`;
    $('#needs-open').onclick = review;
  }
  drawKeypadNeeds(state.view === 'needs' ? [] : items, openNeed, items, openNeedInChat); // the same, on a phone's home, a row each
  if (state.view === 'needs') renderNeeds();
  if (state.view === 'home') renderHome(); // Home's Needs you holds these rows (home.js), and its Board the tiles
  drawChatCards(); // the cards at the end of the open bot's or Chief's chat
  if (state.view === 'group') drawGroupCards(); // the cards at the end of the open group (groups.js)
  if (typeof Company !== 'undefined') Company.drawRail?.(); // a project's square counts these cards (Keypad.projectWaits, #1826)
}

// A row of Needs you that answers in place (answersInline) says only a line: its words open the card where it stands, at
// the end of its bot's chat (or the group's, or the Chief's, chatNeeds), unfolded and scrolled to. Any other row opens
// as its Review does, and so does a card that stands in no chat.
// A login, a payment and a locked Bitwarden open their form in that card, in place of a dialog.
let seenNeed = null; // the card to scroll to once its chat is drawn (updateChatNeeds)
let formNeed = null; // and the one whose form opens in it then
const opensInCard = (x) => x.kind === 'login' || x.kind === 'pay' || x.kind === 'bitwarden';
function openNeedInChat(x) {
  const own = x.kind === 'ask' ? x.a.botId : x.kind === 'bitwarden' ? x.bot?.id : opensInCard(x) ? x.r.botId : null;
  const scope = answersInline(x) || opensInCard(x) ? [x.group && `group:${x.group.id}`, own, 'chief'].find((s) => s && chatNeeds(s).some((c) => c.key === x.key)) : null;
  if (!scope) return openNeed(x);
  seenNeed = x.key;
  formNeed = opensInCard(x) ? x.key : null;
  needsOpen.add(x.key);
  if (scope === 'chief') openChief();
  else if (scope.startsWith('group:')) setView('group', scope.slice(6));
  else setView('bot', scope);
  // The chat that was open already is not drawn again: its cards are.
  requestAnimationFrame(() => (state.view === 'group' ? drawGroupCards() : drawChatCards()));
}
function toSeenNeed(thread) {
  const card = seenNeed && $(`.need-card[data-need="${CSS.escape(seenNeed)}"]`, thread);
  if (!card) return;
  seenNeed = null;
  card.classList.add('open');
  card.classList.add('found'); // marked for a moment, as a search match is
  setTimeout(() => card.classList.remove('found'), 2000);
  const form = formNeed === card.dataset.need && needsItems().find((x) => x.key === formNeed);
  formNeed = null;
  if (form) openNeed(form, card);
  card.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

// The chat a card of Needs you stands at the end of (chatNeeds): the group it was asked in, its bot's, or the Chief's, as
// "group:<id>", a bot's id or 'chief'. null: in none, so it is on the Needs you page only.
const needScope = (x) => [x.group && `group:${x.group.id}`, x.bot?.id, 'chief'].find((s) => s && chatNeeds(s).some((c) => c.key === x.key)) || null;
// Goes to what waits (Keypad.waitTarget, list.js): a question's reply in its chat, marked for a moment (state.jump, as a
// search match is), or a card where it stands.
function showWait(t) {
  if (t.need) return showNeed(t);
  state.jump = t.runId ? { runId: t.runId, [t.view]: { id: t.id } } : null;
  setView(t.view, t.id);
}
// A key that says "Needs you" leads to its card (Keypad.waitTarget, list.js): the chat it stands in, or the Needs you page,
// scrolled to it, unfolded and marked for a moment. A plan has its buttons in its chat, which that opens.
function showNeed({ view, id, need: x }) {
  if (x.kind === 'suggestion') return openNeed(x);
  seenNeed = x.key;
  formNeed = null;
  needsOpen.add(x.key);
  setTimeout(() => { if (seenNeed === x.key) seenNeed = null; }, 4000); // a card that never comes does not pull a later page to it
  if (view === 'chief') openChief();
  else if (view === 'needs') { if (isWide()) return showNeedCard(x); setView('needs'); } // in a wide window it is the top of Home, the card open under its row
  else setView(view, id);
  // A chat or page that was open already is not drawn again: its cards are.
  requestAnimationFrame(() => (state.view === 'needs' ? renderNeeds() : state.view === 'home' ? renderHome() : state.view === 'group' ? drawGroupCards() : drawChatCards()));
}

// card: the card it was opened from, where a login's, a payment's and Bitwarden's form opens in place of a dialog.
function openNeed(x, card = null) {
  if (x.kind === 'job') return openJobApproval(x.bot, x.job);
  if (x.kind === 'bitwarden') return bwUi.unlocking ? null : openUnlock('', card);
  if (x.kind === 'suggestion') return openChiefChat(x.chat.id);
  if (x.kind === 'login' || x.kind === 'pay') return openLoginRequest(x.r, card);
  // The script of a tile, a permission or skill a bot asked for, a memory change: answered on its card, on the Needs you page, or on a wide window's Home, under its row.
  return isWide() && typeof showNeedCard === 'function' ? showNeedCard(x) : setView('needs');
}

// Decided cards stay on the page, faded, until you leave it.
const needsDone = new Map(); // key -> the card's HTML
const needsOpen = new Set(); // cards clicked open (the rest show a few lines each)

// The answers a card says the effect of (`answers` of the ask, docs/api.md "A rule a bot asks to lift"): { yes?, always?, no } of
// { label, line }, the server's own words. null for a server that sends none (or none that read), which draws the card as before.
function readAnswers(a) {
  const one = (v) => (v && typeof v === 'object' && said(v.label) ? { label: said(v.label), line: said(v.line) } : null);
  const raw = a?.answers && typeof a.answers === 'object' ? a.answers : null;
  const ax = raw && { yes: one(raw.yes), always: one(raw.always), no: one(raw.no) };
  return ax && ax.no && (ax.yes || ax.always) ? ax : null;
}
// Full-width buttons, the label over the line that says what it does: Allow once, Always allow, Decline, in that order.
// yes, always: whether this card shows them (the card's own rules for a yes it can't give, as ever).
function answersHTML(ax, { yes = true, always = true } = {}) {
  const button = (attr, v, cls = '') => `<button class="need-answer${cls}" ${attr} data-label="${esc(v.label)}"><b>${esc(v.label)}</b>${v.line ? `<span>${esc(v.line)}</span>` : ''}</button>`;
  return `<div class="need-answers">${[yes && ax.yes ? button('data-need-yes', ax.yes, ' primary') : '', always && ax.always ? button('data-need-always', ax.always) : '', button('data-need-no', ax.no)].join('')}</div>`;
}

// here: the Chief chat the card stands in (its id), null on the Needs you page and in a bot's chat.
function needCardHTML(x, here = null) {
  if (x.kind === 'batch') return batchCardHTML(x, here);
  // Whose it is, and for a card asked in a group, in which: the group's own chat says only the bot.
  const who = x.bot ? `${botLabel(x.bot)}${x.group && here !== `group:${x.group.id}` ? ` <span class="need-in">${tr('in {group}', { group: esc(x.group.name) })}</span>` : ''}` : '';
  const card = (title, meta, body, actions, cls = '', error = '') => `
    <div class="${['card', 'need-card', cls, needsOpen.has(x.key) ? 'open' : ''].filter(Boolean).join(' ')}" data-need="${esc(x.key)}" title="${tr('Click to see it all')}">
      ${who ? `<div class="need-who">${who}</div>` : ''}
      <div class="need-title">${title}</div>
      ${meta ? `<div class="need-meta">${meta}</div>` : ''}
      ${body || ''}
      <div class="req-error" role="alert"${error ? '' : ' hidden'}>${esc(error)}</div>
      <div class="need-actions">${actions}</div>
    </div>`;
  // A job: one that waits for its first OK, or a change to an approved one (jobCard). The no and the yes read the
  // server's words where it sends them: "Decline and remove", "Keep as it is", "Approve the change".
  if (x.kind === 'job') {
    const m = jobCard(x.job);
    return card(esc(m.title), esc(m.meta),
      `${summedHTML(m.summary, `${alsoHTML(m.also)}${changeBlocks([[m.scriptWas, m.script, 'pre'], [m.promptWas, m.prompt, 'div']])}`)}${m.assessment ? `<div class="job-why">${esc(m.assessment)}</div>` : ''}${untilHTML(m.line)}`,
      `<button class="btn sm" data-need-no>${esc(m.no)}</button><button class="btn sm" data-need-always>${tr('Always approve')}</button><button class="btn sm primary" data-need-yes>${esc(m.yes)}</button>`, [m.change ? 'need-changed' : '', m.summary ? 'need-summed' : ''].filter(Boolean).join(' '));
  }
  // A memory change: the title, why it waits and both buttons are the server's words (docs/api.md, "A waiting
  // memory change"), the same in every app. The body is the note: for a change one block, what goes, struck,
  // above what comes, so that a closed card shows the start of both; for a forget, what it would erase.
  if (x.kind === 'memory') {
    const p = x.p;
    const was = said(p.current?.text), now = said(p.text);
    return card(esc(said(p.title)), [shortTime(p.at), said(p.meta), said(p.reason)].filter(Boolean).map(esc).join(' · '),
      p.action === 'edit' ? changeBlock(was, now, 'div') : `<div class="need-body"><div class="nb">${esc(p.action === 'remove' ? was : now)}</div></div>`,
      `<button class="btn sm" data-need-no>${esc(said(p.no))}</button><button class="btn sm primary" data-need-yes>${esc(said(p.yes))}</button>`);
  }
  if (x.kind === 'ask' && x.a.kind === 'permission') return card(tr('Let it {what}?', { what: esc(x.a.what?.label || x.a.permission) }), x.a.reason ? esc(x.a.reason) : '',
    `<div class="need-body"><div class="nb">${tr("{hint}. It can't until you allow it; you can change this in its settings.", { hint: esc((x.a.what?.hint || '').replace(/^./, (c) => I18n.upper(c))) })}</div></div>`,
    `<button class="btn sm" data-need-no>${tr('Decline')}</button><button class="btn sm primary" data-need-yes>${tr('Allow')}</button>`);
  // A changed bot: the server's title, and what changes as its `parts`. Without them, the details as they were written.
  // The yes button reads the server's `yes` where it sends one ("Allow", for a change that only gives permissions).
  if (x.kind === 'ask' && x.a.kind === 'bot-change') {
    const parts = partsHTML(x.a.parts);
    return card(esc(x.a.title), esc(x.a.reason || ''), parts || `<div class="need-body"><pre class="nb">${esc(x.a.details)}</pre></div>`,
      `<button class="btn sm" data-need-no>${tr('Decline')}</button><button class="btn sm primary" data-need-yes>${esc(said(x.a.yes) || tr('Approve'))}</button>`, parts ? 'need-rows' : '');
  }
  // A switch of a saved login a bot asks for (`vault-switch`): the server's title, the bot's reason, the login and the
  // switch as rows, the warning of "Usable in its computer", and the server's word on the yes. A Vault entry a bot asks
  // to remove (`vault-remove`) is drawn the same way: its rows name the entry, the bot and Bitwarden's Trash. So are
  // secrets a bot asks to keep in a file (`vault-file`, #253): the secrets, the file, and who can read it there. A rule a bot
  // asks to lift (`override`) too, with the server's second yes, `always`, between the two. And an irreversible step on
  // a bot's computer (`computer-step`, ADR 107): the site, the control and what the page says of it.
  // A secret a bot asks to save in the Vault (`vault-save`, ADR 153) too, with its secret hidden until Show.
  // A rule a bot asks to lift and an irreversible step, from a server that says what each answer does (`answers`): the action
  // is the question (`headline`), one line says why (`lead`), then three full-width buttons, each with the line that says what it
  // does. No amber box: the lines say it. A step keeps its rows. Everything wraps in full.
  if (x.kind === 'ask' && (x.a.kind === 'override' || x.a.kind === 'computer-step') && readAnswers(x.a)) {
    const step = x.a.kind === 'computer-step';
    return card(esc(said(x.a.headline) || said(x.a.title)), esc(said(x.a.lead) || said(x.a.reason)), step ? partsHTML(x.a.parts) : '', answersHTML(readAnswers(x.a)), step ? 'need-says need-rows' : 'need-says');
  }
  if (x.kind === 'ask' && (x.a.kind === 'vault-switch' || x.a.kind === 'vault-remove' || x.a.kind === 'vault-save' || x.a.kind === 'vault-file' || x.a.kind === 'override' || x.a.kind === 'computer-step')) {
    const warning = said(x.a.warning);
    const always = x.a.kind === 'override' ? said(x.a.always) : '';
    return card(esc(said(x.a.title)), esc(said(x.a.reason)),
      `${partsHTML(x.a.parts)}${secretHTML(x.a.secret)}${warning ? `<div class="need-body need-warn" role="note"><div class="nb">⚠️ ${esc(warning)}</div></div>` : ''}`,
      `<button class="btn sm" data-need-no>${tr('Decline')}</button>${always ? `<button class="btn sm" data-need-always>${esc(always)}</button>` : ''}<button class="btn sm primary" data-need-yes>${esc(said(x.a.yes) || tr('Allow'))}</button>`, 'need-rows');
  }
  // An action in a connected app: the server's title, whether its run still waits for the answer, and the action's
  // `rows`, drawn as a tool's facts: every row, and every value in full on an opened card. Without them, the
  // details as they were written. Rows that were cut short (the feed's entry) are not all a yes approves: the card
  // then shows `details` under them and offers no yes, until the list has brought the whole rows.
  // An action too long to show in full (`more` on the ask) has the rows that fit and one line that says so. It
  // cannot be allowed once, since that would send what the card does not show: Decline and "Always allow this
  // action" are left. Its `details` are as long as the action and are not drawn.
  if (x.kind === 'ask' && x.a.kind === 'connector-action') {
    const rows = ToolCard.rows(x.a.rows);
    const cut = !!rows && rowsCut(x.a);
    const long = !cut && tooLong(x.a);
    const details = () => (said(x.a.details) || !rows ? `<div class="need-body"><pre class="nb">${esc(x.a.details)}</pre></div>` : '');
    const body = long ? `${rows}<div class="need-meta">${tr('Too long to show in full.')}</div>` : rows ? `${rows}${cut ? details() : ''}` : details();
    const ax = readAnswers(x.a);
    if (ax) return card(esc(x.a.title), esc(heldLine(x.a) || x.a.reason || ''), body, answersHTML(ax, { yes: !cut && !long, always: !cut }), ['need-says', rows ? 'need-rows' : ''].filter(Boolean).join(' '));
    return card(esc(x.a.title), esc(heldLine(x.a) || x.a.reason || ''), body,
      `<button class="btn sm" data-need-no>${tr('Decline')}</button>${cut ? '' : `<button class="btn sm" data-need-always>${esc(said(x.a.always) || tr('Always allow'))}</button>${long ? '' : `<button class="btn sm primary" data-need-yes>${tr('Allow once')}</button>`}`}`, rows ? 'need-rows' : '');
  }
  // A shared room's cards (docs/api.md, "Shared rooms: the owner's mention"): a tool a run from a room wants to use,
  // and what would go to a room. The server's title, why it waits (`meta`), the rows and the yes word. Rows cut short
  // (the feed's entry), or more than the card can show (`tooLong`), offer no yes: a yes approves only what is seen.
  if (x.kind === 'ask' && (x.a.kind === 'room-tool' || x.a.kind === 'room-post')) {
    const rows = ToolCard.rows(x.a.rows);
    const shut = rowsCut(x.a) || tooLong(x.a);
    return card(esc(said(x.a.title)), esc(said(x.a.meta)), `${rows}${shut && !rowsCut(x.a) ? `<div class="need-meta">${tr('Too long to show in full.')}</div>` : ''}`,
      `<button class="btn sm" data-need-no>${tr('Decline')}</button>${shut ? '' : `<button class="btn sm primary" data-need-yes>${esc(said(x.a.yes) || tr('Allow'))}</button>`}`, rows ? 'need-rows' : '');
  }
  // What the Chief asked to do after it read the web in a chat (docs/api.md, "The Chief reads the web"): the server's
  // title, why it waits (`meta`), and what it sent as `rows`, drawn as an action in a connected app's are. Rows cut
  // short (the feed's entry) or a request too long to show in full offer no yes: the yes does exactly what was sent.
  if (x.kind === 'ask' && x.a.kind === 'chief-action') {
    const rows = ToolCard.rows(x.a.rows);
    // A request of a type the owner may let through for good (#280) has the server's second yes, `always`.
    const shut = rowsCut(x.a) || tooLong(x.a);
    const always = shut ? '' : said(x.a.always);
    const ax = readAnswers(x.a);
    if (ax) return card(esc(x.a.title), esc(said(x.a.meta)), `${rows}${tooLong(x.a) ? `<div class="need-meta">${tr('Too long to show in full.')}</div>` : ''}`, answersHTML(ax, { yes: !shut, always: !shut }), ['need-says', rows ? 'need-rows' : ''].filter(Boolean).join(' '));
    return card(esc(x.a.title), esc(said(x.a.meta)), `${rows}${tooLong(x.a) ? `<div class="need-meta">${tr('Too long to show in full.')}</div>` : ''}`,
      `<button class="btn sm" data-need-no>${tr('Decline')}</button>${always ? `<button class="btn sm" data-need-always>${esc(always)}</button>` : ''}${shut ? '' : `<button class="btn sm primary" data-need-yes>${tr('Approve')}</button>`}`, rows ? 'need-rows' : '');
  }
  // A new version that waits for the account (`update`, docs/api.md "A new version that waits"): the server's title, when the
  // account moves, and its buttons by verb (`acts`: Now, Tonight), no Not now: it goes by itself once the account has moved.
  // While it moves it has no button. A verb the page does not know draws no card.
  if (x.kind === 'ask' && x.a.kind === 'update') {
    if (!UPDATE_VERBS.includes(x.a.act?.verb)) return '';
    const acts = (Array.isArray(x.a.acts) ? x.a.acts : []).filter((a) => UPDATE_ACTS.includes(a?.verb) && said(a.label));
    const busy = updating.has(x.a.id);
    return card(esc(said(x.a.title)), esc(said(x.a.body)), '',
      acts.map((a, i) => `<button class="btn sm${i ? '' : ' primary'}" data-need-update="${a.verb}"${busy ? ' disabled' : ''}>${esc(said(a.label))}</button>`).join(''), 'need-update');
  }
  // A card whose main button the server names by a verb (`act`, docs/api.md "A missing connected app"): its title,
  // Not now and that button, no more. connect: the app's sign-in page through its ask, saying where that is (opening,
  // waiting for the sign-in, what went wrong); open: a screen of the page's own. A verb the page does not know draws no card.
  if (x.kind === 'ask' && x.a.act && typeof x.a.act === 'object') {
    const label = actLabel(x);
    if (!label) return '';
    const s = x.a.act.verb === 'connect' ? connecting.get(x.a.id) || {} : {};
    const main = s.state === 'opening' ? `<button class="btn sm primary" disabled>${tr('Opening…')}</button>`
      : `<button class="btn sm primary" data-need-act>${s.state === 'failed' ? tr('Try again') : esc(label)}</button>`;
    const body = said(x.a.body) ? `<div class="need-body"><div class="nb">${esc(said(x.a.body))}</div></div>` : '';
    return card(esc(said(x.a.title)), s.state === 'waiting' ? tr('Waiting for sign-in') : '', body,
      `<button class="btn sm" data-need-no>${esc(said(x.a.no) || tr('Not now'))}</button>${main}`, 'need-connect', s.state === 'failed' ? s.error || '' : '');
  }
  // A tool the Chief asks to install for a bot: the server's own fields (tool-card.js), no wording from here.
  if (x.kind === 'ask' && ToolCard.is(x.a)) {
    const t = ToolCard.parts(x.a);
    return card(t.title, t.meta, t.body, t.actions, 'need-tool');
  }
  // A skill a bot wrote after it read content from others (`written`): the server's line as the title, and the
  // whole text a yes would save.
  if (x.kind === 'ask' && x.a.kind === 'skill' && x.a.written) return card(esc(said(x.a.text)), esc(said(x.a.reason)),
    `<div class="need-body"><pre class="nb">${esc(x.a.skill?.instructions)}</pre></div>`,
    `<button class="btn sm" data-need-no>${tr('Decline')}</button><button class="btn sm primary" data-need-yes>${tr('Approve')}</button>`);
  if (x.kind === 'ask') {
    const k = x.a.skill || {};
    const who = x.a.forBots?.length ? ` · ${tr('for {bots}', { bots: x.a.forBots.map((b) => b.name).join(', ') })}` : '';
    return card(tr('Install the skill "{name}"?', { name: esc(k.name) }), `${esc(x.a.url.replace(/^https?:\/\/(www\.)?/, ''))}${esc(who)}`,
      `<div class="need-body"><div class="nb">${esc(k.description || tr('No description.'))}${k.files > 1 ? ` (${trn(k.files, '{n} file', '{n} files')})` : ''}${k.exists ? ` ${tr('It replaces your skill of the same name.')}` : ''}${x.a.reason ? `\n\n${tr('Why: {reason}', { reason: esc(x.a.reason) })}` : ''}</div></div>`,
      `<button class="btn sm" data-need-no>${tr('Decline')}</button><button class="btn sm primary" data-need-yes>${tr('Install')}</button>`);
  }
  if (x.kind === 'tilesug') {
    const t = x.s.tile;
    return card(tr('Put “{title}” on your Board?', { title: esc(t.title) }), esc(x.s.reason),
      (t.scripts || []).map((sc) => `<div class="need-body"><pre class="nb">${esc(sc)}</pre></div>`).join(''),
      `<button class="btn sm" data-need-no>${tr('No')}</button><button class="btn sm primary" data-need-yes>${tr('Add')}</button>`);
  }
  // A tile: one that waits for its first OK, or a change to the scripts of an approved one (tileCard).
  if (x.kind === 'tile') {
    const m = tileCard(x.t);
    const rows = Math.max(m.scripts.length, m.scriptsWas.length);
    return card(esc(m.title), esc(m.meta),
      changeBlocks(Array.from({ length: rows }, (_, i) => [m.scriptsWas[i] ?? null, m.scripts[i] ?? null, 'pre'])) + untilHTML(m.line),
      `<button class="btn sm" data-need-no>${esc(m.no)}</button><button class="btn sm primary" data-need-yes>${esc(m.yes)}</button>`, m.change ? 'need-changed' : '');
  }
  if (x.kind === 'suggestion') return card(tr('A plan for the Chief: {title}', { title: esc(x.chat.title) }), '', `<div class="need-body"><div class="nb">${esc(plain(x.chat.waiting.text))}</div></div>`,
    `<button class="link-btn need-link" data-need-open>${tr('Open chat')}</button><button class="btn sm" data-need-no>${tr('Decline')}</button><button class="btn sm primary" data-need-yes>${tr('Approve')}</button>`);
  if (x.kind === 'bitwarden') return card(tr('Bitwarden is locked'), tr("Bots can't use your saved logins until you unlock it."), '', `<button class="btn sm primary" data-need-open>${tr('Unlock')}</button>`);
  if (x.kind === 'pay') return card(tr('Pay on {site}', { site: esc(x.r.site) }), x.r.amount ? esc(x.r.amount) : '', '', `<button class="btn sm primary" data-need-open>${tr('Review')}</button>`);
  return card(tr('A login for {site}', { site: esc(x.r.site) }), x.r.reason ? esc(x.r.reason) : '', '', `<button class="btn sm primary" data-need-open>${tr('Add it')}</button>`);
}

// The card of what one run waits on: whose, the server's title, "Decline all" and "Allow all", and each ask's own
// card under them, with its own buttons. An ask whose yes is its own (ownYes) says so above the buttons.
function batchCardHTML(x, here = null) {
  const who = x.bot ? `${botLabel(x.bot)}${x.group && here !== `group:${x.group.id}` ? ` <span class="need-in">${tr('in {group}', { group: esc(x.group.name) })}</span>` : ''}` : '';
  const own = x.items.filter(ownYes).map((s) => `“${said(s.a.title) || said(s.a.text)}”`);
  const line = !own.length ? '' : own.length === 1 ? tr('Allow all leaves {one} to its own Allow.', { one: own[0] }) : tr('Allow all leaves {some} and {last} to their own Allow.', { some: own.slice(0, -1).join(', '), last: own.at(-1) });
  const yes = x.items.some((s) => !ownYes(s) && !rowsCut(s.a));
  return `
    <div class="card need-batch" data-batch="${esc(x.key)}">
      ${who ? `<div class="need-who">${who}</div>` : ''}
      <div class="need-title">${esc(x.title || trn(x.items.length, '{n} thing waits for your OK', '{n} things wait for your OK'))}</div>
      ${line ? `<div class="need-meta need-own">${esc(line)}</div>` : ''}
      <div class="req-error" role="alert" hidden></div>
      <div class="need-actions"><button class="btn sm" data-batch-no>${tr('Decline all')}</button>${yes ? `<button class="btn sm primary" data-batch-yes>${tr('Allow all')}</button>` : ''}</div>
      <div class="need-batch-items">${x.items.map((s) => needCardHTML(s, here)).join('')}</div>
    </div>`;
}

// Words of the server's that a card draws: a string, trimmed. '' for anything else.
const said = (v) => (typeof v === 'string' ? v.trim() : '');

// The line of a change's card: the approved job or tile is the one that works meanwhile.
const RUNS_AS_APPROVED = tr('Runs as you approved it until you answer.');
const kindWords = (script) => (script ? tr('a script, no AI') : tr('uses AI'));
const NOTIFY_WORDS = { always: tr('after every run'), 'report-only': tr('only when it has something to report'), never: tr('never, not even when it fails') };
const changedBy = (by) => (by === 'chief' ? tr('changed by the Chief') : by === 'bot' ? tr('changed by itself') : tr('changed'));
// "<label>: <was> → <now>" for a setting a change changes, '' for one it leaves. words: a value in words.
// The Vault logins a script job's script may use (ADR 085), as one line of their names; '' for none.
const loginNames = (list) => (Array.isArray(list) ? list.filter((n) => typeof n === 'string').join(', ') : '');
const changedLine = (label, was, now, words) => (typeof now !== 'string' || now === was ? '' : was ? `${label}: ${words(was)} → ${words(now)}` : `${label}: ${words(now)}`);

// What the card and the dialog of a waiting job show (docs/api.md, "Decline" and "A change that waits").
// A job before its first OK: its name, and the no in the server's words where it sends them (`no`).
// An approved job with a change beside it (`change`): "<name>: a change", the approved schedule and the new one,
// and what goes beside what comes: `promptWas` is the approved text where the text changes, `scriptWas` the
// approved script where the script changes, each null where it stays. `script` is null for a job that runs none
// after the yes. `also`: what else changes, a line each. `line`: that the approved job runs meanwhile.
// `summary`: what changes in the proposer's one sentence (`change-summary`), '' where the server sends none. A
// closed card with one shows it in place of what goes and what comes, which are behind the click.
function jobCard(j) {
  const c = changeOf(j);
  if (!c) {
    const script = j.kind === 'script';
    const by = j.changedBy === 'bot' ? tr('added by itself') : j.changedBy === 'chief' ? tr('added by the Chief') : tr('changed');
    return { change: false, summary: '', title: j.name, name: j.name, when: j.when, meta: `${j.when} · ${kindWords(script)} · ${by}`, isScript: script, script: script ? j.script || '' : null, scriptWas: null,
      prompt: j.prompt || '', promptWas: null, also: [j.notify === 'never' ? `${tr('Tells you')}: ${NOTIFY_WORDS.never}` : '', script && loginNames(j.logins) ? tr('Logins: {names}', { names: loginNames(j.logins) }) : ''].filter(Boolean), aiWhen: j.aiWhen, assessment: j.assessment || '', line: '', no: said(j.no) || tr('Decline'), yes: tr('Approve') };
  }
  const text = (v, or) => (typeof v === 'string' ? v : or); // a field the server left out did not change
  const script = text(c.kind, j.kind) === 'script';
  const when = said(c.when) || j.when;
  const name = said(c.name) || j.name;
  const scriptNow = script ? text(c.script, j.script || '') : null;
  const scriptWas = j.kind === 'script' ? j.script || '' : null;
  const prompt = text(c.prompt, j.prompt || '');
  const aiWhen = script ? text(c.aiWhen, j.aiWhen) : null;
  return {
    change: true, title: tr('{name}: a change', { name: j.name }), name, when, isScript: script, summary: said(c.summary),
    meta: [when === j.when ? j.when : tr('now {was} → {now}', { was: j.when, now: when }), name === j.name ? '' : tr('renamed “{name}”', { name }), kindWords(script), changedBy(c.by)].filter(Boolean).join(' · '),
    script: scriptNow, scriptWas: scriptWas === scriptNow ? null : scriptWas,
    prompt, promptWas: (j.prompt || '').trim() && j.prompt !== prompt ? j.prompt : null,
    also: [
      changedLine(tr('Tells you'), j.notify || 'report-only', c.notify, (v) => NOTIFY_WORDS[v] || v),
      changedLine(tr('Asks the AI'), j.kind === 'script' ? j.aiWhen : '', aiWhen, (v) => I18n.lower(AI_WHEN_TEXT[v] || v)),
      changedLine(tr('Logins'), loginNames(j.logins), script ? loginNames(c.logins) || (loginNames(j.logins) ? 'none' : '') : null, (v) => (v === 'none' ? tr('none') : v)),
    ].filter(Boolean),
    aiWhen, assessment: text(c.assessment, j.assessment) || '', line: RUNS_AS_APPROVED, no: said(j.no) || tr('Keep as it is'), yes: said(j.yes) || tr('Approve the change'),
  };
}

// The same for a waiting tile: before its first OK with its scripts, and an approved tile with a change beside it,
// "<title>: a change", with the scripts it runs today (`scriptsWas`, where they differ) beside those it would run.
function tileCard(t) {
  const c = changeOf(t);
  const strings = (list) => (Array.isArray(list) ? list.filter((sc) => typeof sc === 'string') : null);
  if (!c) return { change: false, title: tr('Put “{title}” on your Board?', { title: t.title }), meta: `${t.section ? `${t.section} · ` : ''}${tr('a script, no AI')} · ${t.changedBy === 'bot' ? tr('added by itself') : tr('added by the Chief')}`,
    scripts: tileScripts(t), scriptsWas: [], line: '', no: said(t.no) || tr('Decline'), yes: tr('Approve') };
  const own = strings(t.scripts) || tileScripts(t);
  const scripts = strings(c.scripts) || tileScripts(c); // a change that lists none: those of the tile as proposed, never the approved ones
  const title = said(c.title);
  return {
    change: true, title: tr('{name}: a change', { name: t.title }),
    meta: [t.section, title && title !== t.title ? tr('renamed “{name}”', { name: title }) : '', scripts.length ? tr('a script, no AI') : '', changedBy(c.by)].filter(Boolean).join(' · '),
    scripts, scriptsWas: own.length === scripts.length && own.every((sc, i) => sc === scripts[i]) ? [] : own,
    line: RUNS_AS_APPROVED, no: said(t.no) || tr('Keep as it is'), yes: said(t.yes) || tr('Approve the change'),
  };
}

// One block of a card's body: a text (`div`) or a script (`pre`). Where it changes, what goes stands struck above
// what comes, in one block, so that a closed card shows the start of both. '' with neither.
function changeBlock(was, now, tag) {
  const part = (t, cls = '') => (t ? `<${tag} class="nb${cls}">${esc(t)}</${tag}>` : '');
  const old = goes(was, now);
  if (old === null) return now ? `<div class="need-body">${part(now)}</div>` : '';
  return `<div class="need-body need-change">${part(old, ' faint-strike')}${part(now)}</div>`;
}
// What a change takes away of a text or a script: the approved one where it differs, null where it stays.
const goes = (was, now) => (typeof was === 'string' && was && was !== now ? was : null);
// The blocks of a change's card, those that change first: a closed card shows its first block only, and that is
// never one that stays while another changes. pairs: [what it was, what it becomes, 'div' or 'pre'].
const changeBlocks = (pairs) => [...pairs.filter(([was, now]) => goes(was, now) !== null), ...pairs.filter(([was, now]) => goes(was, now) === null)]
  .map(([was, now, tag]) => changeBlock(was, now, tag)).join('');
// What else a change changes, a line each, above the blocks: whole on a closed card too.
const alsoHTML = (lines) => lines.map((l) => `<div class="need-meta need-also">${esc(l)}</div>`).join('');
// A change with its proposer's sentence (`summary`): the sentence, and behind the click what goes and what comes
// (`full`), which a closed card leaves out. Without a sentence the card is `full` alone, as before.
const summedHTML = (summary, full) => (summary ? `<div class="need-summary">${esc(summary)}</div><div class="need-meta need-more">${tr('Click to see the full change')}</div><div class="need-full">${full}</div>` : full);
const untilHTML = (line) => (line ? `<div class="need-meta need-until">${esc(line)}</div>` : '');

// What "Approve all" takes of the cards that wait (open: not answered on this page yet): AI jobs and changes to
// the shared memory, which a card shows in words. A job that runs a script, or would after its change, and a tile,
// which waits for a script, are left for their own cards and named in one line. A guarded memory change (one to
// what the owner said, and a forget) is left for its own card too, and is neither taken nor counted. `label`
// counts what it approves; with fewer than two there is no button, and no line.
function approveAll(open) {
  const takes = open.filter((x) => (x.kind === 'memory' && x.p.guarded !== true) || (x.kind === 'job' && !touchesScript(x.job)));
  const left = open.flatMap((x) => (x.kind === 'job' && touchesScript(x.job) ? [x.job.name] : x.kind === 'tile' ? [`“${x.t.title}”`] : []));
  const on = takes.length > 1;
  const line = !on || !left.length ? '' : left.length === 1 ? tr('{name} runs a script: approve it on its card.', { name: left[0] })
    : tr('{some} and {last} run scripts: approve them on their cards.', { some: left.slice(0, -1).join(', '), last: left[left.length - 1] });
  return { takes: on ? takes : [], label: on ? tr('Approve {n}', { n: takes.length }) : '', line };
}

// Whether the page asks before it sends a no: only for a job whose no removes it and whose button does not say
// so, as a server from before `decline-words` sends it. A button that reads the server's words asks nothing.
const asksBeforeNo = (x) => x.kind === 'job' && !changeOf(x.job) && !said(x.job.no);

// The secret a yes saves (`secret` of a `vault-save` ask): hidden, and read from the server on Show, only while shown.
const secretHTML = (s) => (s && typeof s === 'object' ? `<div class="need-secret"><span class="need-secret-label">${esc(said(s.label))}</span><code class="mono" data-need-secret>••••••••</code><button type="button" class="btn sm ghost" data-need-show data-show="${esc(said(s.show))}" data-hide="${esc(said(s.hide))}">${esc(said(s.show))}</button></div>` : '');
async function toggleSecret(x, button, el) {
  const out = $('[data-need-secret]', el);
  if (button.dataset.shown) { out.textContent = '••••••••'; delete button.dataset.shown; button.textContent = button.dataset.show; return; }
  try {
    const { value } = await api(`/asks/${encodeURIComponent(x.a.id)}/secret`);
    out.textContent = value;
    button.dataset.shown = '1';
    button.textContent = button.dataset.hide;
  } catch (e) { toast(e.message, true); }
}

// What changes on a bot (an ask's `parts`), in the server's order. A text that changes (it has `was`) is one
// block: what goes, struck, above what comes, so that a closed card shows the start of both. Anything else is a
// row of its label and what it becomes. One changed text is named by the card's title; several each stand under
// their label. '' without a part.
function partsHTML(parts) {
  const list = (Array.isArray(parts) ? parts : [])
    .map((p) => ({ label: ToolCard.text(p?.label), now: ToolCard.text(p?.now), was: typeof p?.was === 'string' ? said(p.was) : null }))
    .filter((p) => p.now || (p.was === null ? p.label : p.was)); // a row has a label or a value, a changed text something that goes or comes
  const texts = list.filter((p) => p.was !== null).length;
  const lines = (text, cls = '') => (text ? `<div class="nb${cls}">${esc(text)}</div>` : '');
  let html = '';
  let rows = [];
  const drawRows = () => { html += ToolCard.rows(rows); rows = []; };
  for (const p of list) {
    if (p.was === null) { rows.push({ label: p.label, value: p.now }); continue; }
    drawRows();
    html += (texts > 1 && p.label ? `<div class="need-meta need-part">${esc(p.label)}</div>` : '')
      + `<div class="need-body need-change">${lines(p.was, ' faint-strike')}${lines(p.now)}</div>`;
  }
  drawRows();
  return html;
}

// Whether the run of a connected-app action still waits for the owner's answer, as the line under the card's
// title: `held`, or since when it does not (`stoppedAt`). '' for an ask that says neither.
function heldLine(a) {
  const name = said(a.bot?.name) || (a.chief ? chiefTitle() : tr('The bot'));
  if (a.held === true) return tr('{name} waits for your answer', { name });
  if (a.held === false && typeof a.stoppedAt === 'string' && Number.isFinite(Date.parse(a.stoppedAt))) return tr('{name} stopped waiting at {time}', { name, time: msgTime(a.stoppedAt) });
  return '';
}

// Whether a row of a connected-app action was clipped (docs/api.md): `more: true` on the row, as the feed's short
// form marks it. Such a value is less than the action sends.
const rowsCut = (a) => Array.isArray(a?.rows) && a.rows.some((r) => r?.more === true);
// Whether the action is too long to show in full: `more: true` on the ask, beside its rows. The page draws its
// cards from the list (GET /api/asks), where that is what it says.
const tooLong = (a) => a?.more === true;

// What a card draws beyond its key that can change while it waits: the page draws it again when this does.
// Where a missing app's Connect is (needCardHTML), per ask: kept, so a card drawn again says the same.
const connecting = new Map(); // ask id -> { state: 'opening' | 'waiting' | 'failed' | 'idle', error?, turn }
// Its Connect (docs/api.md "A missing connected app"): the sign-in page opens in a tab at once, on the press, then
// POST /asks/:id/connect gives its address; GET /asks/:id/connect every few seconds says when it is connected, and
// the card goes with the next list of what waits. A second press starts a new sign-in, and the first one's wait ends.
// A server without `connect-cards` would take that POST for a no: the press opens Connectors there.
function pressConnect(x) {
  if (!(state.features || []).includes('connect-cards')) return setView('connectors');
  const id = x.a.id;
  const turn = (connecting.get(id)?.turn || 0) + 1;
  const live = () => connecting.get(id)?.turn === turn;
  const redraw = () => (typeof showNeeds === 'function' ? showNeeds() : null);
  const set = (now, error) => { if (!live()) return; connecting.set(id, { state: now, turn, ...(error ? { error } : {}) }); redraw(); };
  connecting.set(id, { state: 'opening', turn });
  const at = `/asks/${encodeURIComponent(id)}/connect`;
  const done = connectApp(x.a.app, () => { if (live()) connecting.delete(id); refreshNeeds(); }, {
    live,
    start: () => api(at, { method: 'POST' }),
    // Answered elsewhere meanwhile (connected, or Not now): the card is gone either way.
    status: () => api(at).catch((e) => (e.status === 404 ? { status: 'ACTIVE' } : null)),
    opened: () => set('waiting'),
    // A card that is not on the page (its row on a project's page) says it in a toast. Composio's refusal turns the
    // card to setup: the next list draws it so.
    failed: (msg) => { if (!$$(`.need-card[data-need="${CSS.escape(x.key)}"]`).length) toast(msg, true); set('failed', msg); refreshNeeds(); },
    ended: () => set('idle'),
  });
  redraw();
  return done;
}
// The main button of a card the server names by a verb (`act`), from its card or its row.
function actNeed(x) {
  const act = x.a?.act;
  if (act?.verb === 'connect') return pressConnect(x);
  if (act?.verb === 'open' && act.screen === 'connectors') return x.a.mode === 'server' ? openServerCard(x.a) : setView('connectors');
  return openNeed(x);
}
// A new version's buttons (#1690, ADR 271): the front door's own routes with the owner's session, never the account's botdot
// server. Now asks first only when the account is busy (`busy` on the card, from the account's idle answer). Either way the
// front door tells the account again at once, so the card's next look says what it is (moving, or Tonight kept).
const UPDATE_ACTS = ['update-now', 'update-tonight'];
const UPDATE_VERBS = [...UPDATE_ACTS, 'update-moving'];
const updating = new Set(); // ask ids whose button was pressed and has not come back
async function pressUpdate(x, verb) {
  const id = x.a.id;
  if (updating.has(id) || !UPDATE_ACTS.includes(verb)) return;
  if (verb === 'update-now' && x.a.busy === true && !(await askFirst(tr('Update now? Your account moves to the new version: your bots restart, and work still running stops.'), tr('Update now'), { danger: false }))) return;
  updating.add(id);
  const sel = `.need-card[data-need="${CSS.escape(x.key)}"]`;
  try {
    await frontDoorPost(verb === 'update-now' ? '/front-door/update/now' : '/front-door/update', verb === 'update-now' ? {} : { plan: 'night' });
    sayOnCard(sel, '');
  } catch (e) { sayOnCard(sel, e.message); } finally { updating.delete(id); }
  refreshNeeds();
}
// That button's word ("Connect", "Reconnect", "Open Connectors"): the server's, else the page's own by the verb; ''
// for a verb the page does not know. A row of Needs you draws it in place of Review (company-home.js).
function actLabel(x) {
  const act = x.kind === 'ask' && x.a.act && typeof x.a.act === 'object' ? x.a.act : null;
  if (!act || !(act.verb === 'connect' || (act.verb === 'open' && act.screen === 'connectors'))) return '';
  return said(act.label) || (act.verb === 'connect' ? (x.a.mode === 'reconnect' ? tr('Reconnect') : tr('Connect')) : tr('Open Apps'));
}
const needLive = (x, here = null) => [x.a?.batch?.id, x.a?.act?.verb, x.a?.act?.label, x.a?.body, x.a?.kind === 'update' ? [x.a.title, x.a.busy, x.a.acts, updating.has(x.a.id)] : null, x.a?.kind === 'connect-app' ? connecting.get(x.a.id) || null : null, x.a?.batch?.title, x.a?.batch?.own, x.group?.name, x.a?.held, x.a?.stoppedAt, rowsCut(x.a), tooLong(x.a), x.job?.no, x.t?.no, changeOf(x.job || x.t) || null, x.p?.title, x.p?.guarded, x.p?.text];

// Back to where Needs you was opened from (state.cameFrom, needs-return.js): false when there is nowhere.
function leaveNeeds() {
  const to = state.cameFrom;
  if (!to) return false;
  if (to.view === 'chief' && to.id) openChiefChat(to.id);
  else setView(to.view, to.id);
  if (to.list) showList(); // a phone: the list it came from, over that view
  return true;
}
// The page's Back goes there too; where there is nowhere, to the list of bots, as every page's Back on a phone.
const needsBack = () => BACK_BTN.replace('data-back', 'data-needs-back');
let needsSeen = false; // a card stood open on the page during this visit
let needsLeaving = null; // the moment's wait after the last card, before the page leaves
// The page is left or opened again, or a card came in: nothing waits to leave it.
function stayOnNeeds() { clearTimeout(needsLeaving); needsLeaving = null; needsSeen = false; }

function renderNeeds() {
  const root = $('#view-needs');
  const items = needsItems();
  const asking = askingItems();
  const open = items.filter((x) => !needsDone.has(x.key));
  // The last open card answered on the page: back where it was opened from, after a moment to read the answer.
  const now = NeedsReturn.step(needsSeen, open.length + asking.length, needsDone.size > 0);
  if (open.length + asking.length) { clearTimeout(needsLeaving); needsLeaving = null; }
  needsSeen = now.seen;
  if (now.leave && state.cameFrom) needsLeaving = setTimeout(() => { needsLeaving = null; if (state.view === 'needs') leaveNeeds(); }, NeedsReturn.DELAY);
  const drawn = drawNeedCards(root, items, (open, all) => `
    <div class="section-head"><div class="title-back">${needsBack()}<h1>${tr('Needs you')}</h1>${open.length || asking.length ? '' : `<p>${tr('All done.')}</p>`}${all.line ? `<p class="needs-left">${esc(all.line)}</p>` : ''}</div>
      ${all.label ? `<button class="btn primary" id="needs-all">${esc(all.label)}</button>` : ''}</div>`, asking);
  if (!drawn) return;
  const all = drawn.all;
  const back = $('[data-needs-back]', root);
  if (back) back.onclick = () => { if (!leaveNeeds()) showList(); };
  const button = $('#needs-all', root);
  if (button) button.onclick = async () => { for (const x of all.takes) await decide(x, true, false); refreshNeeds(); };
}

// The cards of what waits, drawn into `root`: the Needs you page's (phone) and Home's Needs you section (home.js). head(open, all): what stands
// above the grid. Drawn again only when the cards change: the regular refresh would otherwise swallow clicks. → { all }
// (approveAll), or null when nothing was drawn.
function drawNeedCards(root, items, head = () => '', asking = []) {
  const open = items.filter((x) => !needsDone.has(x.key));
  const all = approveAll(open);
  const sig = JSON.stringify([open.map((x) => [x.key, x.job?.cron, x.job?.prompt, x.job?.script, x.chat?.waiting?.text, needLive(x)]), [...needsDone.keys()], all.label, all.line, asking.map((x) => [x.key, x.text, x.bot?.name || x.group.name])]);
  if (root.dataset.sig === sig || filling(root, open)) { toSeenNeed(root); return null; }
  root.dataset.sig = sig;
  const drawn = batched(open);
  // An answered card moves to its place among the answered ones and the rest close up; a new one arrives (motion.js).
  Motion.flip(root, '.need-grid > .need-card', 'data-need', () => (root.innerHTML = `${head(open, all)}
    <div class="need-grid">${asking.map(askingHTML).join('')}${drawn.map((x) => needCardHTML(x)).join('')}${[...needsDone.values()].join('')}</div>`));
  wireAsking(root, asking);
  wireNeedCards(root, items);
  wireBatchCards(root, drawn);
  toSeenNeed(root); // a key that says "Needs you" led here to a card
  return { all };
}

// A form open in a card that still waits (openInline) is not drawn away while it is filled in: the cards follow
// once it closes.
const filling = (root, items) => { const p = $('.need-inline', root); return !!p?.open && items.some((x) => x.key === p.dataset.need); };

// The buttons on need cards (the Needs you page, and the cards in a chat).
function wireNeedCards(root, items) {
  const byKey = new Map(items.map((x) => [x.key, x]));
  $$('.need-card[data-need]', root).forEach((el) => {
    const x = byKey.get(el.dataset.need);
    if (!x) return;
    const yes = $('[data-need-yes]', el), no = $('[data-need-no]', el), op = $('[data-need-open]', el), always = $('[data-need-always]', el), act = $('[data-need-act]', el);
    if (act) act.onclick = () => actNeed(x); // the sign-in tab opens on this click, so pop-up blockers allow it
    $$('[data-need-update]', el).forEach((b) => { b.onclick = () => pressUpdate(x, b.dataset.needUpdate); });
    // Each says it works until the answer comes (Bitwarden, for a job's call key, can take several seconds); a yes that turns on a call or
    // a notify address says "Creating connection…" with a spinner.
    if (yes) yes.onclick = () => answerNeed(x, true, yes);
    // Its warning is asked on the page, its yes in the button's own words.
    const sure = (q) => askFirst(q, always.dataset.label || always.textContent, { danger: false });
    if (always) always.onclick = async () => { if (x.a?.kind === 'chief-action') { if (await sure(said(x.a.warning) || `${said(x.a.always)}?`)) whileApproving(always, null, () => decide(x, true, true, true)); return; } if (x.a?.kind === 'override') { whileApproving(always, x.job, () => decide(x, true, true, true)); return; } if (x.a?.kind === 'connector-action' && x.a.everyBot) { const e = x.a.everyBot; const pick = await askWhich(`${said(e.question)}\n\n${said(e.note)}`, said(e.only), said(e.all)); if (pick) whileApproving(always, x.job, () => decide(x, true, true, pick === 'other' ? 'all' : true)); return; } if (x.a?.kind === 'connector-action') { if (await sure(said(x.a.warning) || (x.a.chief ? tr('Let {name} do this from now on, whatever the details?', { name: chiefTitle() }) : tr('Let this bot do this from now on, whatever the details?')))) whileApproving(always, x.job, () => decide(x, true, true, true)); return; } if (!touchesScript(x.job) || await sure(scriptWarning(x.bot.name, x.job.name))) whileApproving(always, x.job, () => decide(x, true, true, true)); };
    if (no) no.onclick = () => answerNeed(x, false, no);
    if (op) op.onclick = () => openNeed(x, el);
    const show = $('[data-need-show]', el);
    if (show) show.onclick = () => toggleSecret(x, show, el);
    el.onclick = (e) => { if (e.target.closest('button, .need-inline')) return; el.classList.toggle('open'); el.classList.contains('open') ? needsOpen.add(x.key) : needsOpen.delete(x.key); };
  });
}

// A card's yes or no, from its button (on its card, or its row on the keypad): the button says it works until the
// answer comes. A job's no asks first where it removes the job.
async function answerNeed(x, yes, button) {
  if (yes) return whileApproving(button, x.job, () => decide(x, true));
  if (!asksBeforeNo(x) || await askFirst(tr('Remove this job?'), tr('Remove'))) return whileBusy(button, tr('Declining…'), () => decide(x, false));
}

// "Always allow" on a rule's row (needRowHTML), as the card's own button says it: always, for that bot.
function answerNeedAlways(x, button) {
  return whileApproving(button, x.job, () => decide(x, true, true, true));
}

// Allow all and Decline all on the cards of several (batchCardHTML). drawn: the cards as they were drawn.
function wireBatchCards(root, drawn) {
  const batches = new Map(drawn.filter((x) => x.kind === 'batch').map((x) => [x.key, x]));
  $$('.need-batch[data-batch]', root).forEach((el) => {
    const b = batches.get(el.dataset.batch);
    if (!b) return;
    const yes = $('[data-batch-yes]', el), no = $('[data-batch-no]', el);
    if (yes) yes.onclick = () => whileBusy(yes, tr('Allowing…'), () => decideBatch(b, true));
    if (no) no.onclick = () => whileBusy(no, tr('Declining…'), () => decideBatch(b, false));
  });
}

// ---------- approvals in the chat ----------

// What waits for your OK also shows at the bottom of the chat it belongs to: a bot's own jobs, permissions,
// skills, memory changes and logins in its chat; what the Chief set up or asked for in the Chief's.
// A tool is in both: the Chief asked for it, and it is installed for that bot. So is a change to a bot that the
// Chief asked for (`by: "chief"`): the card stands where the owner asked, and in the chat of the bot it changes.
const fromChief = (x) => (x.kind === 'job' ? (changeOf(x.job) ? changeOf(x.job).by : x.job.changedBy) === 'chief'
  : x.kind === 'tile' ? (changeOf(x.t) ? changeOf(x.t).by : x.t.changedBy) !== 'bot'
  : x.kind === 'ask' ? (['skill', 'vault-remove'].includes(x.a.kind) && !x.a.botId) || (x.a.kind === 'connect-app' && !x.a.botId) || x.a.kind === 'update' || x.a.kind === 'chief-action' || x.a.chief === true
  : x.kind === 'login' || x.kind === 'pay' ? x.r.from === 'chief' : false);
// A missing app's card the Chief offered for a bot in a chat (`chatId`) stands in that chat and in the bot's. A login
// request of a bot that the Chief asked for too (`chiefAsked`, #1818: one request, one save answers both) stands in both.
const inBothChats = (x) => (x.kind === 'login' && x.r.chiefAsked === true) || (x.kind === 'ask' && (ToolCard.is(x.a) || (x.a.kind === 'bot-change' && x.a.by === 'chief') || (x.a.kind === 'connect-app' && !!x.a.botId && !!x.a.chatId)));
function chatNeeds(scope) {
  const suggested = scope === 'chief' ? [] : tileSuggestions().filter((x) => x.s.bot === scope); // a group's id is no bot's: none there
  return [...suggested, ...needsItems().filter((x) => {
    if (x.kind === 'bitwarden') return !!x.bot && x.bot.id === scope; // in the chat of the bot that waits for it (wantedBy), if one does
    if (x.kind === 'suggestion') return false; // a plan already has its buttons in the chat
    if (x.group || String(scope).startsWith('group:')) return !!x.group && scope === `group:${x.group.id}`; // asked in a group: at the end of that group, and in no bot's own chat
    if (inBothChats(x)) return scope === 'chief' || (x.kind === 'login' ? x.r.botId : x.a.botId) === scope;
    if (scope === 'chief') return fromChief(x);
    const botId = x.kind === 'job' ? x.bot.id : x.kind === 'tile' ? x.t.bot : x.kind === 'memory' ? x.p.botId : x.kind === 'ask' ? x.a.botId : x.r.botId;
    return botId === scope && !fromChief(x);
  })];
}
// Tiles bots suggested for the Board, as cards (in the bot's chat; on the Board they're faded tiles).
const tileSuggestions = () => (state.dash?.suggestions || []).map((s) => ({ key: `tsug:${s.id}`, kind: 'tilesug', s, bot: botById(s.bot) || null, color: botById(s.bot)?.color || CHIEF_COLOR }));

// What waits for the owner is read after the chat was drawn (refresh): when it arrives, the cards at the end of
// the open bot's chat and the open Chief chat follow at once, as the banner does (showNeeds). Without this a card
// that came meanwhile stood only in Needs you, under a chat that said "Waiting for your OK", until the next refresh.
function drawChatCards() {
  if (typeof ProjectUpdate === 'object') ProjectUpdate.sync(document); // a project update's Needs you rows follow their cards: in the Chief's chat (dock or full view) and the Project Manager's
  if (state.view === 'bot' && state.botId && $('#view-bot')?.dataset.bot === state.botId) updateChatNeeds($('#bot-thread'), state.botId);
  if (state.view === 'chief' && state.chatId) {
    updateChatNeeds($('#chat-thread'), 'chief');
    if (typeof VersionUpdate === 'object') VersionUpdate.sync($('#chat-thread')); // a new-version note's button goes with its card
  }
}

// The card a bot's run waits for, in its chat: "Waiting for your OK" scrolls to it (drawStatusLine). The run's
// action in a connected app that is held (`held`): a bot has one run at a time, so it is that run's.
function toHeldCard(thread, botId) {
  const ask = (state.asks || []).find((a) => a?.kind === 'connector-action' && a.held === true && a.botId === botId && !a.groupId);
  const card = ask ? $(`.need-card[data-need="${CSS.escape(`ask:${ask.id}`)}"]`, thread) : null;
  if (!card) return false;
  card.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return true;
}

// ---------- a card under the message that names it (ADR 252) ----------

// The cards a message names (`cards`: ids of asks and login requests, docs/api.md "A card in the chat"): a place under
// it that updateChatNeeds fills with each card that still waits.
function inlineCardsHTML(m) {
  const ids = Array.isArray(m?.cards) ? m.cards.filter((id) => typeof id === 'string' && /^[0-9a-f]{8}$/i.test(id)) : [];
  return ids.length ? `<div class="inline-needs" data-card-refs="${esc(ids.join(' '))}"></div>` : '';
}
const inlineDone = new Map(); // a card's key -> its faded card, answered under its message: it stays there, faded
// Fills the places under the messages of `thread` with the cards they name: a card once, under the newest message
// that names it. Returns the keys drawn, which the cards at the end of the chat then leave out.
function drawInlineCards(thread, here) {
  const shown = new Set();
  const places = $$('[data-card-refs]', thread);
  if (!places.length) return shown;
  const byId = new Map();
  for (const x of needsItems()) {
    if (x.kind === 'ask') byId.set(x.a.id, x);
    else if (x.kind === 'login' || x.kind === 'pay') byId.set(x.r.id, x);
  }
  const byKey = new Map([...byId.values()].map((x) => [x.key, x]));
  const keyOf = (id) => byId.get(id)?.key || [`ask:${id}`, `req:${id}`].find((k) => inlineDone.has(k)) || null;
  for (const place of [...places].reverse()) {
    const keys = place.dataset.cardRefs.split(' ').map(keyOf).filter((k) => k && !shown.has(k));
    keys.forEach((k) => shown.add(k));
    const items = keys.map((k) => byKey.get(k)).filter(Boolean);
    const sig = JSON.stringify(keys.map((k) => [k, inlineDone.has(k), byKey.has(k) ? needLive(byKey.get(k), here) : null]));
    if (place.dataset.sig === sig) continue;
    place.dataset.sig = sig;
    place.innerHTML = keys.map((k) => inlineDone.get(k) || needCardHTML(byKey.get(k), here)).join('');
    wireNeedCards(place, items);
  }
  return shown;
}

// Put the cards at the end of a chat thread (an answered card leaves it: no line stays, #2099); scope: a bot's id, 'chief' or "group:<id>".
function updateChatNeeds(thread, scope) {
  if (!thread) return;
  // Whose messages these are: the Chief's chats share their cards, and one says "in this chat" only in its own;
  // a group's cards do not repeat the group's name.
  const here = scope === 'chief' ? thread.dataset.chat || null : String(scope).startsWith('group:') ? scope : null;
  const inline = drawInlineCards(thread, here); // a card a message names stands under it, not again at the end
  const items = chatNeeds(scope).filter((x) => !inline.has(x.key));
  let box = $('.chat-needs', thread);
  if (!box) { box = document.createElement('div'); box.className = 'chat-needs'; }
  if (box !== thread.lastElementChild) thread.append(box); // new messages go above it
  if (filling(box, items)) return;
  const sig = JSON.stringify([scope, items.map((x) => [x.key, x.job?.cron, x.job?.script, x.job?.prompt, needLive(x, here)])]);
  if (box.dataset.sig === sig) return toSeenNeed(thread);
  const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 160;
  box.dataset.sig = sig;
  box.dataset.scope = scope;
  const drawn = batched(items);
  box.innerHTML = drawn.map((x) => needCardHTML(x, here)).join('');
  wireNeedCards(box, items);
  wireBatchCards(box, drawn);
  if (atBottom) thread.scrollTop = thread.scrollHeight;
  toSeenNeed(thread);
}

// "Always approve" a script job: its later changes run without you seeing them, so say what that means first.
const scriptWarning = (bot, job) => tr("Always approve \"{job}\" from {bot}?\n\nIt's a quick check without AI. It can change anything on botdot's computer, so allow it only if you trust {bot}.\n\nYou can take this back in {bot}'s settings.", { bot, job });

// A job in one line: when it runs and what kind it is.
const jobLine = (j) => `${j.when} · ${j.kind === 'script' ? tr('a script, no AI') : tr('uses AI')}`;

// Approve or decline one card; it fades and says so. always: approve the job and trust its later changes.
// After a yes the server may say who carries on (`carriesOn` in its answer, docs/api.md "What follows a yes"):
// its words follow the page's own, "Allowed · it carries on".
async function decide(x, yes, redraw = true, always = false) {
  sayOnCard(`.need-card[data-need="${CSS.escape(x.key)}"]`, '');
  let answer = null; // the server's: what a yes starts (a job, an ask, a tile, a suggested tile), and the words a card then reads
  try {
    if (x.kind === 'job') answer = await api(`/bots/${x.bot.id}/jobs/${x.job.id}/approve`, { method: 'POST', body: { approve: yes, always } });
    else if (x.kind === 'ask') answer = await api(`/asks/${x.a.id}`, { method: 'POST', body: { yes, always } });
    else if (x.kind === 'tile') { answer = await api(`/dashboard/tiles/${x.t.id}/approve`, { method: 'POST', body: { approve: yes } }); loadDash(true); }
    else if (x.kind === 'tilesug') { answer = await api(`/dashboard/suggestions/${x.s.id}`, { method: 'POST', body: { add: yes } }); loadDash(true); }
    // A bot's plan: Approve answers it in its Chief chat, like the button there; the Chief works on it in the background.
    else if (x.kind === 'suggestion') await (yes ? api(`/chief/chats/${x.chat.id}/messages`, { method: 'POST', body: { text: PLAN_APPROVAL } }) : api(`/chief/chats/${x.chat.id}/dismiss`, { method: 'POST' }));
    else answer = await api(`/memory/pending/${x.p.id}`, { method: 'POST', body: { approve: yes } });
  } catch (e) { sayOnCard(`.need-card[data-need="${CSS.escape(x.key)}"]`, e.message); return; }
  markAnswered(x, yes, always, answer);
  if (redraw) refreshNeeds();
}

// "Allow all" or "Decline all" on the card of what one run waits on: the server answers each of its asks as its own
// card would (`POST /api/asks/batch/:id`, with the asks this card shows), and each card reads its answer. An ask that could not be answered keeps
// its card and says why; one whose yes is its own (`left`) waits for it.
async function decideBatch(b, yes) {
  const card = `.need-batch[data-batch="${CSS.escape(b.key)}"]`;
  sayOnCard(card, '');
  let answer;
  try { answer = await api(`/asks/batch/${encodeURIComponent(b.id)}`, { method: 'POST', body: { yes, ids: b.items.map((x) => x.a.id) } }); } catch (e) { sayOnCard(card, e.message); return; }
  const failed = [];
  for (const one of Array.isArray(answer?.answers) ? answer.answers : []) {
    const x = b.items.find((s) => s.a.id === one?.id);
    if (!x) continue;
    if (one.ok === false) { failed.push(said(one.error) || tr('It could not be answered.')); continue; }
    markAnswered(x, yes, false, one);
  }
  if (failed.length) sayOnCard(card, failed.join(' '));
  refreshNeeds();
}

// Why an answer did not go (#1071), in its card's own line, read out, wherever the card stands (Needs you, a chat):
// it stays until the next Approve or Decline on that card, which first clears it (''). A card that is not on the
// page has the toast. The line is the card's own, not one of the asks it holds (a run's card holds their cards).
function sayOnCard(sel, message) {
  const lines = $$(sel).map((c) => $(':scope > .req-error', c)).filter(Boolean);
  if (!lines.length) { if (message) toast(message, true); return; }
  for (const el of lines) { el.textContent = message; el.hidden = !message; }
}

// A card answered: on the Needs you page and under its message it fades and says so; at the end of a chat it
// just leaves, with no line behind it. After a yes the server may say who
// carries on (`carriesOn`): its words follow the page's own, "Allowed · it carries on".
function markAnswered(x, yes, always, answer) {
  const word = answeredWord(x, yes, always, answer);
  const carries = yes && typeof answer?.carriesOn?.text === 'string' ? answer.carriesOn.text.trim() : '';
  const label = carries ? `${word} · ${carries}` : word;
  // The same card can be on the Needs you page and in a chat.
  $$(`.need-card[data-need="${CSS.escape(x.key)}"]`).forEach((el) => {
    el.classList.add('done');
    $('.need-actions', el).innerHTML = `<span class="muted">${esc(label)}</span>`; // the server's words are text
    $('.need-until', el)?.remove(); // and so is "until you answer"
    if (el.closest('.inline-needs')) { inlineDone.set(x.key, el.outerHTML); return; } // under its message, faded
    if (el.closest('.chat-needs')) el.remove(); // at the end of a chat: gone, a tool's card in both of its chats
    else needsDone.set(x.key, el.outerHTML);
  });
}

// The word a card reads after its answer, before who carries on. The page's own where it has one; for a job and a
// tile the server's (`text` of the answer: "Declined and removed", "Kept as it was: …", "Changed: …") in place of
// "Declined", and of "Approved" on a change. A memory change always reads the server's: "Forgotten", "Kept".
function answeredWord(x, yes, always, answer) {
  if (always === 'all') return tr('Always allowed for all bots');
  if (always) return x.a?.kind === 'chief-action' ? tr('Always allowed') : tr('Always approved');
  if (x.kind === 'tilesug') return yes ? tr('On your Board') : tr('Not added');
  const waits = x.kind === 'job' ? x.job : x.kind === 'tile' ? x.t : null;
  const servers = x.kind === 'memory' || (waits && (!yes || changeOf(waits))) ? said(answer?.text) : '';
  if (servers) return servers;
  if (!yes) return tr('Declined');
  if (x.kind === 'ask') return ToolCard.is(x.a) ? tr('Installing') : x.a.kind === 'skill' ? (x.a.written ? tr('Approved') : tr('Installed')) : tr('Allowed');
  return x.kind === 'suggestion' ? tr('Approved · the Chief is on it') : tr('Approved');
}

async function refreshNeeds() {
  state.memPending = await api(MEMORY_WAITS).catch(() => state.memPending);
  state.asks = await api('/asks?vault-switch=1&vault-remove=1&vault-save=1&vault-file=1&override=1&chief-action=1&room-tool=1&room-post=1&computer-step=1&connect-app=1&update=1').catch(() => state.asks);
  await refresh();
}
