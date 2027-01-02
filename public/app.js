// bot-dot front end: vanilla JS, no build step.
// This file holds the page's state, its helpers and its views; each feature is a file of its own, loaded after it in the
// order of index.html, and the start of the page (boot.js) comes last (#77).
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
// Advanced (ADR 205): the technical rows (models, exact tools, cron, scripts, tokens, a run's folder) show only while
// the account has it on. A server without the switch shows them all, as before.
const advanced = () => !state.features.includes('advanced') || state.settings?.advanced !== false;

const state = {
  view: 'chief',
  panel: null, // the settings panel beside the chat: null (closed), 'settings' or 'jobs' (panel.js)
  botId: null,
  groups: [], // the groups, each with what its chat holds now (GET /api/group-chats, groups.js); none against a server without them
  groupId: null, // the group whose chat is open (view 'group')
  roomId: null, // the shared room whose chat is open (view 'rooms', rooms.js); none: the list of rooms
  inbox: {}, // bot id → notes waiting for its next run
  watches: {}, // bot id → what it watches (ADR 248)
  botStreams: [], // the streams of the bot's runs that are going (bot-chat.js followBotRuns)
  chatNew: false,
  chats: [],
  get questionChat() { return this.chats.find((c) => c.firstQuestion); },
  chatId: null,
  chatStream: null,
  chiefUnread: 0, // new replies in all the Chief's chats, for its one row (unread.js)
  catchUpLine: null, // the server's line for the Chief's row after hours away, { key, text, target } (catch-up.js)
  features: [], // what this botdot server can do (GET /api/version)
  companyRead: null, // Company.init()'s first read of the projects, once the features are known: the first paint waits on it (boot.js)
  version: null, // its version and short revision, from the same answer (Settings → Version, #1610)
  approvals: null, // what waits for the owner, as the live feed lists it (hello, approvals): a waiting job's `then` is there
  bots: [],
  botsKnown: false, // the selected Project Manager may still be loading
  runs: [],
  status: null,
  selectedRun: null,
  runsOpen: new Map(), // the rows of several runs in Activity the owner opened (true) or closed (false)
  runsEarlier: false, // "Show earlier" pressed in Activity
  runStream: null,
};

// ---------- helpers ----------

// botdot does not answer: a request got no answer. One standing line says so, beside the logo and, where
// the list is hidden, above the message box (composerHTML). It goes when a request is answered again or the
// live feed opens again (followFeed). A failed request alone shows it: a proxy can hold the feed open.
// on: botdot did not answer the last request, and the page asks again soon (boot.js, due). shown: it has not
// answered for AWAY_AFTER_MS, and the line stands: one slow request while the page loads is no line.
const AWAY_AFTER_MS = 2000;
const away = { on: false, shown: false, timer: 0 };
function setAway(on) {
  if (away.on === on) return;
  away.on = on;
  clearTimeout(away.timer);
  if (on) away.timer = setTimeout(() => { away.shown = true; drawAway(); }, AWAY_AFTER_MS);
  else if (away.shown) { away.shown = false; drawAway(); }
}
function drawAway() {
  $('#away')?.classList.toggle('hidden', !away.shown);
  // The first paint's cover (boot.js) says it in place of "Loading…", its dot still.
  const wait = $('#boot-wait-text');
  if (wait) {
    wait.textContent = away.shown ? tr("Can't reach botdot") : tr('Loading…');
    $('#boot-wait .brand').classList.toggle('busy', !away.shown);
  }
  $$('.away-line').forEach((el) => el.classList.toggle('hidden', !away.shown));
  const out = (signedOut.on || !!signedOut.backAt || signedOut.held.length > 0) && !away.shown; // "Can't reach botdot" wins: nobody knows then what Claude is
  const line = $('#signed-out');
  if (line) { line.classList.toggle('hidden', !out); if (out) line.innerHTML = signedOutHTML(); }
  $$('.claude-line').forEach((el) => { el.classList.toggle('hidden', !out); if (out) el.innerHTML = signedOutHTML(); });
  $('.side-head')?.classList.toggle('noted', away.shown || out); // the top bar stays for it beside the rail (#837)
}
// Claude is signed out, as the feed says it (hello.claude, the `claude` event): no bot can work. One line stands
// where "Can't reach botdot" stands, with the way to sign in, until Claude is signed in again.
// Over Claude's usage limit (#1090) the same line says when the bots carry on (`backAt`), until then; a sign-out wins.
// What a connection other than the account default's holds (`held`, #1668) is a line of its own: a provider's usage limit, or
// Claude's sign-out or limit while the default runs on a provider.
const signedOut = { on: false, backAt: null, backAtName: null, held: [], timer: 0 };
const SIGNED_OUT = tr("Claude is signed out: bots can't work.");
const heldHTML = (h) => h.disconnected ? esc(h.problem || tr('Connect an OpenAI project key or choose another model.')) : (h.signedOut
  ? `${esc(tr("Claude is signed out: bots that use it can't work."))} <button type="button" data-sign-in>${tr('Sign in')}</button>`
  : esc(tr("{name}'s usage limit is reached: its bots carry on at {time}.", { name: h.name, time: msgTime(h.backAt) })));
const signedOutHTML = () => [
  ...(signedOut.on || signedOut.backAt || !signedOut.held.length
    ? [signedOut.on || !signedOut.backAt
      ? `${esc(SIGNED_OUT)} <button type="button" data-sign-in>${tr('Sign in')}</button>`
      : signedOut.backAtName
        ? heldHTML({ name: signedOut.backAtName, backAt: signedOut.backAt }) // the default is a provider that reached its limit: not Claude's
        : esc(tr("Claude's usage limit is reached: bots carry on at {time}.", { time: msgTime(signedOut.backAt) }))]
    : []),
  ...signedOut.held.map(heldHTML),
].join('<br>') + (signedOut.backAt || signedOut.held.some((h) => h.backAt)
  ? ` <button type="button" data-change-provider>${esc(tr('Change provider'))}</button>`
  : '');
// claude: `{ loggedIn, backAt?, backAtName?, held? }`. Anything else says nothing, and the line stays as it is.
function setSignedOut(claude) {
  if (typeof claude?.loggedIn !== 'boolean') return;
  const backAt = claude.loggedIn && typeof claude.backAt === 'string' && Date.parse(claude.backAt) > Date.now() ? claude.backAt : null;
  const backAtName = backAt && typeof claude.backAtName === 'string' && claude.backAtName ? claude.backAtName : null; // whose limit it is, when not Claude's
  const held = (Array.isArray(claude.held) ? claude.held : [])
    .filter((h) => typeof h?.name === 'string' && (h.disconnected === true || h.signedOut === true || (typeof h.backAt === 'string' && Date.parse(h.backAt) > Date.now())))
    .map((h) => ({ name: h.name, ...(h.disconnected === true ? { disconnected: true, ...(typeof h.problem === 'string' ? { problem: h.problem } : {}) } : h.signedOut === true ? { signedOut: true } : { backAt: h.backAt }) }));
  if (signedOut.on === !claude.loggedIn && signedOut.backAt === backAt && signedOut.backAtName === backAtName && JSON.stringify(signedOut.held) === JSON.stringify(held)) return;
  signedOut.on = !claude.loggedIn;
  signedOut.backAt = backAt;
  signedOut.backAtName = backAtName;
  signedOut.held = held;
  clearTimeout(signedOut.timer);
  // The server says when a limit has reset; the line goes a minute after the first of them also when that event is late.
  const ends = [backAt, ...held.map((h) => h.backAt)].filter(Boolean).map((at) => Date.parse(at));
  if (ends.length) signedOut.timer = setTimeout(() => setSignedOut({ loggedIn: !signedOut.on, backAt: signedOut.backAt, backAtName: signedOut.backAtName, held: signedOut.held }), Math.min(Math.min(...ends) - Date.now() + 60_000, 2 ** 31 - 1));
  drawAway();
}

// A request to the botdot server. What it throws is a sentence for the owner, never the browser's own:
// "Can't reach botdot." when botdot was not reached (unreached), else the server's sentence (refused), or
// the status when the answer had none: then nobody knows whether botdot did it (unsure, for a 5xx).
// Not reached: no answer came, or a gateway answered in botdot's place that it is not there (502, 503
// without botdot's sentence), as Tailscale Serve does while botdot is down. A 504 is a gateway that
// gave up waiting: botdot is away, and may have taken the request.
// A status with no sentence of botdot's, as a sentence for someone who does not know HTTP (ADR 205): never the number.
const statusWords = (status) => status === 401 ? tr('Sign in again, then try once more.')
  : status === 403 ? tr("botdot doesn't allow that here.")
  : status === 413 ? tr('That is too big for botdot.')
  : status >= 500 ? tr("botdot didn't finish that. Try again in a moment.")
  : tr("botdot couldn't do that. Try again.");

async function api(path, opts = {}) {
  const unreached = () => Object.assign(new Error(tr("Can't reach botdot.")), { unreached: true });
  if (opts.method) await AiNotice.allow(opts.method, `/api${path}`); // who gets it, before anything goes to a bot (ai-notice.js)
  let res;
  try {
    res = await fetch(`/api${path}`, {
      ...opts,
      headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1', ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    setAway(true);
    throw unreached();
  }
  const data = await res.json().catch(() => ({}));
  // The front door's session ended (signed out, or elsewhere): its sign-in page, the only way back in (ADR 028).
  if (res.status === 401 && data.signIn === '/sign-in') { location.assign(`/sign-in${typeof joinHash === 'function' ? joinHash() : ''}`); throw unreached(); }
  // The admin paused the account while this page was open: the front door's paused page, with its way out (#466).
  if (res.status === 503 && data.paused === true) { location.reload(); throw unreached(); }
  const said = !res.ok && typeof data.error === 'string' && data.error.trim();
  const notThere = !res.ok && !said && [502, 503].includes(res.status); // a gateway: botdot was not reached
  const gaveUp = !res.ok && !said && res.status === 504; // a gateway: botdot did not answer in time
  setAway(notThere || gaveUp);
  if (notThere) throw unreached();
  if (!res.ok) {
    // state: the server's word for what stands in the way (the viewer's "gone", "computer-off": #251).
    throw Object.assign(new Error(said || statusWords(res.status)), { status: res.status, refused: !!said, unsure: !said && res.status >= 500 },
      typeof data.state === 'string' ? { state: data.state } : {});
  }
  return data;
}

// A file's bytes to botdot, for a bot: what it answered, or the sentence of its refusal.
async function sendBytes(address, file) {
  await AiNotice.allow('POST', address);
  const r = await fetch(address, { method: 'POST', headers: { 'X-Bot-Dot': '1', 'X-File-Name': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' }, body: file });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || statusWords(r.status));
  return d;
}

// A message box grows with its text up to `cap` px. scrollHeight is a whole number but the text's height is not
// (14px at 1.45 is 20.3px a line), so a box fitted to it alone comes out a fraction short and shows a scrollbar:
// round up, add a pixel, and scroll only past the cap.
// The text is measured on a copy of the box that is out of the page's layout, never on the box itself: a box
// set to `height: auto` to be measured is one row high for a moment, the chat above it grows into the room, and
// Safari and Firefox pull its scroll position back to the new end, so the chat ended up as far from its end as the
// box was tall (up to 200px) at the first key typed. The box is set once, to its height.
// Returns what was measured: the text's height, the box's border, and the height of its one row.
function fitHeight(ta, cap = 200) {
  const copy = ta.cloneNode(false);
  copy.removeAttribute('id');
  copy.removeAttribute('name');
  copy.setAttribute('aria-hidden', 'true');
  copy.tabIndex = -1;
  copy.value = ta.value;
  // fixed: in no scroll box's overflow, and at the width the box has (a scrollbar beside its text is part of it).
  Object.assign(copy.style, { position: 'fixed', top: '0', left: '0', visibility: 'hidden', pointerEvents: 'none', boxSizing: 'border-box', height: 'auto', overflowY: ta.style.overflowY });
  const width = ta.getBoundingClientRect().width;
  if (width) copy.style.width = `${width}px`;
  ta.after(copy);
  const m = { text: copy.scrollHeight, border: copy.offsetHeight - copy.clientHeight, row: copy.clientHeight };
  const drawn = copy.offsetHeight > 0;
  copy.remove();
  // A box in a view that is not shown has no layout to measure: it is left to its own rows, not fitted to a height of 1px
  // that it would keep, cutting its placeholder in half, once its view is shown.
  if (!drawn) { ta.style.height = ''; ta.style.overflowY = 'hidden'; return m; }
  const h = Math.ceil(m.text + m.border) + 1;
  ta.style.height = `${Math.min(h, cap)}px`;
  ta.style.overflowY = h > cap ? 'auto' : 'hidden';
  return m;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// A bot is a head in its colour whose face shows its state (idle, working, waiting, needs_you, failed,
// paused), with its hat. figure.js draws it from the server's figure definition. The Chief is coral.
const CHIEF_COLOR = '#d85a30';
// The Chief where it's shown like a bot: a sender, a mention.
const CHIEF_BOT = { id: Mentions.CHIEF, name: 'Chief of Staff', color: CHIEF_COLOR, jobs: [] };
// ---------- the Chief's name
// The name the owner gave the Chief (#41): `chief.name` of GET /api/chief and the feed's `chief_name`. Without one
// (also from a server from before it) it is the role's own. CHIEF_BOT carries it, so mentions and chips say it too.
const CHIEF_ROLE = 'Chief of Staff';
const chiefName = () => CHIEF_BOT.name;
// Takes the name the server said: true when it changed, and what shows it is to be drawn again.
function takeChiefName(name) {
  const n = typeof name === 'string' && name.trim() ? name.trim() : CHIEF_ROLE;
  if (n === CHIEF_BOT.name) return false;
  CHIEF_BOT.name = n;
  return true;
}
// The head of the Chief's chat, which is drawn once. Every chat of it is the Chief's, a project's own too (ADR 230).
function drawChiefName() { const h = $('#view-chief .chat-head h2'); if (h) { const t = chiefTitle(); if (h.textContent !== t) h.textContent = t; } }
// The Chief's name as the page shows it: the role in the page's language while it has no name of its own. Mentions
// and the server keep the English role (CHIEF_BOT.name), which they know it by.
const chiefTitle = () => (chiefName() === CHIEF_ROLE ? tr('Chief of Staff') : chiefName());
// Whom the message box writes to; the Chief's role has its own words, which Polish declines.
const messageChief = () => (chiefName() === CHIEF_ROLE ? tr('Message the Chief of Staff') : tr('Message {name}', { name: chiefName() }));
// A search in the list finds the Chief by its name and by its role.
const chiefMatches = (q) => CHIEF_ROLE.toLowerCase().includes(q) || chiefName().toLowerCase().includes(q);
// ---------- end of the Chief's name
const BOT_COLORS = [['#1d9e75', tr('Teal')], ['#378add', tr('Blue')], ['#7f77dd', tr('Purple')], ['#d4537e', tr('Pink')], ['#e24b4a', tr('Red')], ['#ef9f27', tr('Amber')], ['#639922', tr('Green')], ['#888780', tr('Grey')]];
// outfit: its hat ({ hat }: the name of one in the server's kit, or one the Chief drew), when it has one.
// bot: its id, for a head that stays on the page while nothing draws it again (a run's): redrawMarks then finds it;
// a tile with it moves once when that bot's state changes (Figure.saw).
const botFigure = (color, st = 'idle', size = '', outfit = null, bot = '') => `<div class="avatar head ${size}"${bot ? ` data-bot="${esc(bot)}" data-st="${esc(st)}" data-size="${esc(size)}"` : ''}>${Figure.svg(st, color, outfit, bot)}</div>`;
// The definition every bot is drawn from. Without it (an older server, a broken file) bots are bare
// heads; it's asked for again a few times, in case the server was only away for a moment. When it
// arrives late, Figure.use draws the bare heads on the page again from it.
async function loadFigure(triesLeft = 5) {
  try { Figure.use(await api('/figure')); } catch (e) {
    console.warn(e.message);
    if (triesLeft > 0) setTimeout(() => loadFigure(triesLeft - 1), 30_000);
  }
}
// The Chief wears the one outfit the figure definition gives it, also when the definition arrives late.
const chiefFigure = (size = '') => botFigure(CHIEF_COLOR, state.chiefBusy ? 'working' : 'idle', size, Figure.CHIEF);
// A bot (or { id, color, name } from the server) in running text: its small still head with its hat, and its name, escaped.
const botById = (id) => state.bots.find((x) => x.id === id);
const colorOf = (b) => botById(b?.id)?.color || b?.color || '#888780'; // its colour now, not when a run or message was saved
// Its hat now: the bot's own, the Chief's fixed one, or none for a bot that is gone.
const isChief = (b) => b?.id === CHIEF_BOT.id;
const outfitOf = (b) => botById(b?.id)?.outfit || (isChief(b) ? Figure.CHIEF : null);
const botMark = (b) => Figure.small(colorOf(b), outfitOf(b), botById(b?.id)?.id);
// A bot's colour or hat changed: its small heads on the page are drawn again where they stand, whatever
// they are part of (a folded line, a mention, a "Needs you" card, a tile's chat link), so that nothing
// around them is redrawn: a draft, the scroll position and an open fold stay as they are. So are the
// heads of its runs (an open run in Activity), each with the face it had.
const looks = new Map(); // bot id -> its colour and outfit when its marks were last drawn
function redrawMarks() {
  for (const b of state.bots) {
    const look = b.color + JSON.stringify(b.outfit || '');
    const was = looks.get(b.id);
    looks.set(b.id, look);
    if (was === undefined || was === look) continue;
    for (const el of $$(`svg.fig-small[data-bot="${CSS.escape(b.id)}"]`)) el.outerHTML = botMark(b);
    for (const el of $$(`.avatar.head[data-bot="${CSS.escape(b.id)}"]`)) el.outerHTML = botFigure(b.color, el.dataset.st, el.dataset.size, b.outfit, b.id);
  }
}
const botLabel = (b) => (b ? `${botMark(b)}${esc(b.name)}` : '');
// Mentions (mentions.js): "@" plus a bot, a bot's job or a skill in a chat, matched against the names now.
// chat is the Chief's id or the bot whose chat it is; it says which skills count. In a group's chat ("group:<id>")
// a mention names a member and gives it the turn: only its members, and their jobs, are matched and suggested, and
// "@all" is offered first at the start of a message on a botdot that knows it (feature `group-all`, #124).
// Every page and the Board's tiles can be named too, in the owner's own chats, on a botdot that hands them to the run
// (feature `page-mentions`, #473); never in a shared room, whose people are of other accounts.
const mentionCtx = (chat) => (String(chat).startsWith('group:') ? { chat, bots: groupMembers(groupById(String(chat).slice(6))), library: [], all: state.features.includes('group-all'), allAnywhere: state.features.includes('group-all-anywhere'), ...mentionables() }
  : String(chat).startsWith('room:') ? { chat, bots: roomMentionBots(String(chat).slice(5)), library: [] } // a shared room's bots (rooms.js)
  : { chat, bots: [CHIEF_BOT, ...state.bots], library: state.skillLib || [], account: state.skillAccount || [], ...mentionables() });
// The account's projects too, on a botdot that hands them over (feature `project-mentions`, #700).
function mentionables() {
  const projects = state.features.includes('project-mentions') ? { projects: mentionProjects() } : {};
  if (!state.features.includes('page-mentions')) return projects;
  return { pages: state.mentionPages || [], tiles: (state.dash?.tiles || []).filter((t) => t.approved !== false).map(({ id, title, kind }) => ({ id, title, kind })), ...projects };
}
// Which projects a mention can name (#700): the ones the page holds (company.js reads them and keeps them current
// as the feed's `project` events come), so a change of a project asks for nothing. Before that has run, the ones
// loadMentionProjects read.
// With several projects, only a list Company.load read counts: a `project` event alone builds a part of it.
const heldProjects = () => (state.features.includes('projects-many') ? (typeof Company !== 'undefined' && Company.listed() ? state.projects : null) : state.company ? [state.company] : null) || null;
const mentionProjects = () => (heldProjects() || state.mentionProjects || []).map(({ id, name, color }) => ({ id, name, color }));
// The account's projects, for mentions (#700): read from the botdot for a cold load, before the page holds them, at most once
// a minute (feed.js `reset` asks for it again).
function loadMentionProjects() {
  if (!state.features.includes('project-mentions') || heldProjects() || Date.now() - (state.mentionProjectsAt || 0) < 60000) return null;
  state.mentionProjectsAt = Date.now();
  const many = state.features.includes('projects-many');
  return api(many ? '/company/list' : '/company').then((d) => {
    state.mentionProjects = (many ? d.projects || [] : d.company ? [d.company] : []).map(({ id, name, color }) => ({ id, name, color }));
  }).catch(() => { state.mentionProjectsAt = 0; });
}
// Every page of the account, for mentions (#473): fetched with the page's data, at most once a minute, and again after a
// page is saved (feed.js).
function loadMentionPages() {
  if (!state.features.includes('page-mentions') || Date.now() - (state.mentionPagesAt || 0) < 60000) return null;
  state.mentionPagesAt = Date.now();
  return api('/pages').then(({ pages }) => { state.mentionPages = pages.map((p) => ({ bot: p.botId, slug: p.slug, title: p.title })); })
    .catch(() => { state.mentionPagesAt = 0; });
}
// The owner's own message with its mentions drawn: a bot as its small head and name, a job or a skill tinted; anything
// else plain (escaped). Bot and Chief replies stay as they are.
// A skill it runs or a "/btw" at its start is a chip (markOf); a file mentioned is one too (#604, file-mentions.js).
// "@all" wherever it stands in a group's chat is tinted, as a message for every member at once (#2027); in the Project
// Manager's message (`pmText`, ADR 217) only at its very start, then a space, a line or its end, as the server reads it.
// Owner bubbles draw the marked passages separately above these words (Quote.history).
function escMentions(text, chat, pmText = false) {
  const s = !pmText && globalThis.Quote ? Quote.split(text).text : String(text ?? '');
  const mark = markOf(s, chat);
  if (!mark && (!chat || !s.includes('@'))) return esc(s);
  const ctx = mentionCtx(chat);
  let out = mark ? `${esc(s.slice(0, mark.start))}${markHTML(mark)}` : '', at = mark ? mark.end : 0;
  const found = s.includes('@') ? [...Mentions.findMentions(s, ctx), ...Mentions.findAll(s, ctx).filter((x) => !pmText || (!s.slice(0, x.start).trim() && /^(?:\s|$)/.test(s.slice(x.end))))].filter((x) => x.start >= at).sort((a, b) => a.start - b.start) : [];
  for (const m of found) {
    out += esc(s.slice(at, m.start)) + (m.kind === 'file' ? FileMentions.chipHTML(m, chat) : m.kind === 'bot'
      ? `<span class="mention" title="${esc(m.text)}">${botLabel(ctx.bots.find((b) => b.id === m.bot))}</span>`
      : m.kind === 'project' ? projectChip(ctx.projects.find((p) => p.id === m.project), m.text)
      : `<span class="mention tint">${esc(m.text)}</span>`);
    at = m.end;
  }
  return out + esc(s.slice(at));
}
// The chip at the start of the owner's message in a chat (Mentions.commandMark): the skill sending it runs, on a botdot
// that runs them, or "/btw". null for none.
function markOf(text, chat) {
  if (!chat || !String(text ?? '').trimStart().startsWith('/')) return null;
  const m = Mentions.commandMark(text, mentionCtx(chat));
  return m && (m.kind !== 'skill' || state.features.includes('skill-commands')) ? m : null;
}
// What the message box marks behind its text, in order: the chip at the start (markOf), a file mentioned (#604) and
// "@all" wherever it stands in a group's chat (#2027): [{ start, end, text }].
function boxMarks(text, chat) {
  const s = String(text ?? '');
  if (!chat) return [];
  const m = markOf(s, chat);
  const after = (x) => !m || x.start >= m.end;
  return [...(m ? [m] : []), ...(s.includes('@[') ? Mentions.findFiles(s).filter(after) : []),
    ...(s.includes('@') ? Mentions.findAll(s, mentionCtx(chat)).filter(after) : [])].sort((a, b) => a.start - b.start);
}
// A project mentioned (#700): its letter in its colour, as in the Projects tree, and its name.
const projectChip = (p, text) => `<span class="mention project-mention" title="${esc(text)}"><span class="pm-av" style="--c:${esc(p.color || '#8e7cff')}">${esc(I18n.upper(p.name.charAt(0)))}</span>${esc(p.name)}</span>`;
const markHTML = (m) => `<span class="cmd">${esc(m.text)}</span>`;
// What mentions match against, so a chat redraws when a name changes (a renamed bot's old mentions go plain).
function mentionSig() {
  const bots = state.bots.map((b) => [b.name, ...(b.jobs || []).map((j) => j.name), b.useSkills === false ? '' : (b.skills || []).join(',')].join('/'));
  const more = mentionables();
  return [...bots, ...(state.skillLib || []).map((k) => k.name), ...(more.pages || []).map((p) => `${p.bot}/${p.title}`), ...(more.tiles || []).map((t) => t.title), ...(more.projects || []).map((p) => p.name)].join('|');
}
// The skill library, for mentions: fetched with the page's data, at most once a minute.
function loadSkillLib() {
  if (Date.now() - (state.skillLibAt || 0) < 60000) return null;
  state.skillLibAt = Date.now();
  return api('/skills').then(({ library, machine }) => {
    const short = ({ name, description }) => ({ name, description });
    state.skillLib = library.map(short);
    state.skillAccount = (machine || []).map(short); // for "/" (#236)
  }).catch(() => { state.skillLibAt = 0; });
}
// "Messaged Coder, Home Keeper" (each with its small head) above a reply: every bot the run messaged, and how it gets there when that's the same for all.
function messagedLabel(r) {
  const to = r.sentToAll?.length ? r.sentToAll : r.sentTo ? [r.sentTo] : [];
  if (!to.length) return '';
  // A note wakes the bot once it is free (#225), as a message that waits does; it only gets no answer back.
  const how = to.every((t) => t.delivered === 'queued') ? (to.length === 1 ? tr('it picks it up when free') : tr('they pick it up when free'))
    : to.every((t) => t.delivered?.startsWith('inbox')) ? (to.length === 1 ? tr('a note it reads when free') : tr('a note they read when free')) : '';
  return `<div class="bot-msg-label">${tr('Messaged {bots}', { bots: to.map(botLabel).join(', ') })}${how ? ` · ${how}` : ''}</div>`;
}
// Every bot a run messaged, each once.
const sentTo = (r) => (r.sentToAll?.length ? r.sentToAll : r.sentTo ? [r.sentTo] : []);
// The folded line of a run another bot or the Chief started: "Replied to Fleet Doctor" (with its small head), or whom else it messaged.
function exchangeLabel(r) {
  const to = sentTo(r);
  if (!to.length) return r.startedBy === 'chief' ? tr('Replied to {bot}', { bot: botLabel(sender(r)) }) : tr('Replied'); // the Chief reads the reply itself
  return to.every((t) => t.id === sender(r)?.id) ? tr('Replied to {bot}', { bot: botLabel(sender(r)) }) : tr('Messaged {bots}', { bots: to.map(botLabel).join(', ') });
}
// A folded line between bots: who, then the first words of what it opens to, cut to the line (gone once it is open).
const foldSummary = (who, text) => { const peek = plain(text).slice(0, 160); return `<summary class="fold-line"><span class="fold-who">${who}</span>${peek ? `<span class="fold-peek">${esc(peek)}</span>` : ''}</summary>`; };
// Who sent the task that started a run, when it wasn't the owner: another bot, or the Chief (it hands tasks to bots).
const sender = (r) => (r.trigger === 'bot' && r.fromBot ? r.fromBot : r.startedBy === 'chief' ? CHIEF_BOT : null);
// Notes other bots left: one folded line, "Read notes from Web Surfer, Coder" (each with its small head), that opens to what each said.
// foot: a line under it (the notes that wait: how long, and "Run now").
function notesFoldHTML(notes, heading, foot = '') {
  if (!notes?.length) return '';
  // A job's call the wake gate held (ADR 083) is named by its job, without a head.
  const label = (n) => (n.call ? `⏰ ${esc(n.from)}` : botLabel({ id: n.fromId, name: n.from, color: n.color }));
  const who = [...new Map(notes.map((n) => [n.fromId || n.from, n])).values()];
  const fold = `<details class="notes-fold"><summary>${heading} ${who.map(label).join(', ')}</summary>
    ${notes.map((n) => `<div class="note"><div class="bot-msg-label">${label(n)}${n.at ? ` · ${esc(msgTime(n.at))}` : ''}${n.later ? ` ${LATER_CHIP}` : ''}</div><div class="bubble from-other-bot">${esc(n.text)}</div></div>`).join('')}
  </details>`;
  return `<div class="bubble-row from-me">${foot ? `<div class="notes-wait">${fold}${foot}</div>` : fold}</div>`;
}
// A note the wake gate held for the bot's next run (ADR 083): it woke nothing.
const LATER_CHIP = `<span class="chip later">${tr('Later')}</span>`;
// The notes that wait for a bot, at the bottom of its chat (#225): how long the oldest has waited, whether the wake
// gate held one, and, from a botdot that wakes bots for their notes, "Run now", which starts it with them (or once
// it is free).
function waitingNotesHTML(botId, notes) {
  if (!notes?.length) return '';
  const oldest = notes.map((n) => n.at).filter(Boolean).sort()[0];
  const runNow = state.features.includes('notes-wake') ? `<button data-run-notes="${esc(botId)}">${tr('Run now')}</button>` : '';
  const parts = [oldest && `<span>${esc(tr('Oldest {ago}', { ago: ago(oldest) }))}</span>`, notes.some((n) => n.later) && LATER_CHIP, runNow].filter(Boolean);
  return notesFoldHTML(notes, tr('Notes waiting:'), parts.length ? `<div class="bubble-meta">${parts.join(' · ')}</div>` : '');
}
// A run's bot: at work while the run goes on, with the failed face if it failed.
const runFigure = (r, size) => botFigure(botById(r.botId)?.color || r.botColor, r.status === 'running' ? 'working' : r.status === 'error' ? 'failed' : 'idle', size, botById(r.botId)?.outfit, botById(r.botId)?.id);

// Times in the page's language (I18n.locale, #647): "5m ago", "in 2h 10m", a date in its own format.
function ago(iso) {
  if (!iso) return '—';
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 0) return inFuture(iso);
  if (s < 60) return tr('just now');
  if (s < 3600) return tr('{n}m ago', { n: Math.floor(s / 60) });
  if (s < 86400) return tr('{n}h ago', { n: Math.floor(s / 3600) });
  if (s < 86400 * 30) return tr('{n}d ago', { n: Math.floor(s / 86400) });
  return new Date(iso).toLocaleDateString(I18n.locale);
}

function inFuture(iso) {
  const s = (new Date(iso) - Date.now()) / 1000;
  if (s < 60) return tr('in <1m');
  if (s < 3600) return trn(Math.round(s / 60), 'in {n}m', 'in {n}m');
  if (s < 86400) return tr('in {h}h {m}m', { h: Math.floor(s / 3600), m: Math.round((s % 3600) / 60) });
  return trn(Math.round(s / 86400), 'in {n}d', 'in {n}d');
}

function fmtTime(iso) {
  return iso ? new Date(iso).toLocaleString(I18n.locale, { weekday: 'short', hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric' }) : '—';
}

const dur = (ms) => (ms == null ? '—' : ms < 60000 ? tr('{s}s', { s: Math.round(ms / 1000) }) : tr('{m}m {s}s', { m: Math.floor(ms / 60000), s: Math.round((ms % 60000) / 1000) }));

// The key of a message the owner sends (docs/api.md, "A message sent twice"): new for each message, and sent
// again with it when its send failed, so that botdot takes a message once whose answer was lost. The page
// always sends it: a server from before ignores it.
const messageKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
// One key for every send of what a button sends, for as long as the button is drawn (a starter, the plan's Approve).
const withKey = (send) => { const key = messageKey(); return () => send(key); };

// Copy a whole message (its Markdown, as written) with the small copy icon under it.
// The text colour that reads best on a filled colour: near-black or white, whichever contrasts more (WCAG).
function inkOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return '#fff';
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const n = parseInt(m[1], 16);
  const l = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0556 ? '#fff' : '#111'; // #111's luminance is about 0.0056
}
// The answers tapped, by the reply they answer (choicesHTML's `of`): 'sending' while the send is under way, 'sent' once
// it went. A chat is drawn again from lists the server may not have changed yet, as the bot's open question (#495):
// an answered reply gets no buttons back, and each answer keeps one key, so a redraw never makes a second message.
const answered = new Map(); // of → 'sending' | 'sent'
const answerKeys = new Map(); // `${of}\n${answer}` → its key
const answerKey = (of, c) => {
  if (answerKeys.size > 500) answerKeys.clear(); // answers of long ago
  const k = `${of}\n${c}`;
  if (!answerKeys.has(k)) answerKeys.set(k, messageKey());
  return answerKeys.get(k);
};
// Quick answers put away with the small ×, by reply (`quick.key`): true once dismissed, false once brought back, kept here
// so that a chat drawn again from lists the server has not changed yet does not bring them back (or take them away).
// `dismissUndo` holds the "Answers hidden · Undo" lines that stand for a few seconds in their place (public/undo.js,
// the hold a to-do's and a card's Undo use too).
const choicesPut = new Map(); // key → boolean
const dismissUndo = Undo.holds();
const dismissIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
// Quick answers under the newest reply ([[choices: …]], see lib/choices.js): tap one to send it. The one at
// `yes` is filled with the colour of the bot that asks. of: the reply's id, so that a tap answers it once (answered).
// quick: { url, dismissed, key? } for the reply's own record on the server (`choicesDismissed`; key: `of` unless given):
// the small × after the last answer puts them all away without answering, and the row comes back only by Undo. A
// botdot without `choices-dismiss` in its features gets no ×. sendKey: the key a Chief message's answers are sent with
// (`answerKey`, ADR 300), the one its notification sends them with: a tap in both places sends once.
const choicesHTML = (choices, yes = -1, color = '', of = '', place = null, sendKey = '') => {
  if (!choices?.length || (of && answered.get(of) === 'sent')) return '';
  const quick = place && state.features?.includes('choices-dismiss') ? { ...place, key: place.key || of, dismissed: !!place.dismissed } : null;
  const away = quick && (choicesPut.has(quick.key) ? choicesPut.get(quick.key) : quick.dismissed);
  if (away && !dismissUndo.has(quick.key)) return '';
  const x = quick ? `<button type="button" class="choices-x" data-dismiss title="${esc(tr('Dismiss suggested answers'))}" aria-label="${esc(tr('Dismiss suggested answers'))}">${dismissIcon}</button>` : '';
  // While "Answers hidden · Undo" stands, the row is drawn too, hidden: a chat drawn again keeps what Undo brings back.
  const row = `<div class="choices"${of ? ` data-of="${esc(of)}"` : ''}${/^[\w-]{8,64}$/.test(sendKey) ? ` data-key="${esc(sendKey)}"` : ''}${quick ? ` data-quick="${esc(quick.key)}" data-url="${esc(quick.url)}"` : ''}${away || (of && answered.get(of) === 'sending') ? ' hidden' : ''}>${choices.map((c, i) => `<button class="btn${i === yes && color ? ' yes' : ''}" data-choice="${esc(c)}"${i === yes && color ? ` style="--yes:${esc(color)};--yes-ink:${inkOn(color)}"` : ''}>${esc(c)}</button>`).join('')}${x}</div>`;
  return away ? row + `<div class="choices-undo" data-quick="${esc(quick.key)}" data-url="${esc(quick.url)}">${tr('Answers hidden')} · <button type="button" data-putback>${tr('Undo')}</button></div>` : row;
};
// Put the answers under a reply away, or bring them back: the page at once, the server after it. A save that fails
// puts the page back as it was before the tap: a failed ×, the row; a failed Undo, the row away with its line again.
async function putChoices(root, key, url, dismissed) {
  const rows = () => $$(`.choices[data-quick="${CSS.escape(key)}"]`, root);
  const line = () => $$(`.choices-undo[data-quick="${CSS.escape(key)}"]`, root);
  const show = (away) => {
    dismissUndo.cancel(key);
    choicesPut.set(key, away);
    if (choicesPut.size > 500) { choicesPut.clear(); choicesPut.set(key, away); }
    line().forEach((l) => l.remove());
    if (!away) { rows().forEach((r) => { r.hidden = false; }); return; }
    rows().forEach((r) => {
      const undo = document.createElement('div');
      undo.className = 'choices-undo';
      undo.dataset.quick = key;
      undo.dataset.url = url;
      undo.innerHTML = `${esc(tr('Answers hidden'))} · <button type="button" data-putback>${esc(tr('Undo'))}</button>`;
      $('[data-putback]', undo).onclick = () => putChoices(root, key, url, false);
      r.after(undo);
      r.hidden = true;
    });
    dismissUndo.start(key, () => { line().forEach((l) => l.remove()); });
  };
  show(dismissed);
  try {
    await api(url, { method: 'PUT', body: { dismissed } });
  } catch {
    show(!dismissed);
  }
}
// Several questions at once ([[ask: …]]): a card under the newest reply, a box under each question, and under a box
// the question's choices (`picks`, the reply's questionChoices), each a button that fills it. of: the reply's id, so
// that what the card sends answers that reply (#1380).
// app: the questions of an app the Chief is about to build (#2226, ADR 354): the same card, its boxes say "Other…", and it
// sends with "Build it" (every question is optional) or "Skip questions".
const questionsHTML = (questions, picks, of = '', app = false) => (questions?.length
  ? `<div class="ask-card card${app ? ' app-ask' : ''}"${of ? ` data-of="${esc(of)}"` : ''}>${questions.map((q, i) => `<label><span>${esc(q)}</span><textarea rows="1" data-q="${esc(q)}"${app ? ` placeholder="${esc(tr('Other…'))}"` : ''}></textarea>${picks?.[i]?.length ? `<span class="ask-picks">${picks[i].map((c) => `<button type="button" class="btn" data-pick="${esc(c)}">${esc(c)}</button>`).join('')}</span>` : ''}</label>`).join('')}${app
    ? `<span class="ask-actions"><button type="button" class="btn sm" data-skip>${esc(tr('Skip questions'))}</button><button class="btn primary sm" data-send>${esc(tr('Build it'))}</button></span>`
    : `<button class="btn primary sm" data-send disabled>${tr('Send')}</button>`}</div>`
  : '');
// A run's reply as its bubble draws it. A reply that asked several questions at once had them taken off its text for
// its card; once that card is closed (answered, or ended by another message) they are part of what it said, so they
// stand at its end as a list. open: its card stands under it. Android's replyText has the same rule.
function replyText(r, open) {
  const asked = open ? [] : (r.questions || []).filter((q) => String(q).trim());
  return asked.length ? `${String(r.result || '').trimEnd()}\n\n${asked.map((q) => `- ${q}`).join('\n')}`.trim() : String(r.result || '');
}
// The question a quick answer answers, as the owner's bubble quotes it (answerQuoteHTML): the last sentence of the reply that
// ends in a question mark, else the last of its card's questions, else its first twelve words. Markdown marks, the
// address of a link and code blocks are left out of it. Android's AnswerQuote.questionOf has the same rule
// (test/fixtures/answer-question-cases.json).
const QUESTION_WORDS = 12;
const QUESTION_END = /\?["')\]”»]*$/;
function plainLines(text) {
  return String(text ?? '')
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/\*\*|__|~~|[*`]/g, '')
    .split('\n').map((l) => l.trim()).filter(Boolean);
}
const sentencesOf = (text) => plainLines(text).flatMap((l) => l.match(/.+?(?:[.!?…]+["')\]”»]*(?=\s|$)|$)/g) || []).map((x) => x.trim()).filter(Boolean);
function questionOf(text, questions) {
  const said = sentencesOf(text);
  const asked = said.filter((x) => QUESTION_END.test(x)).pop() || (questions || []).map((q) => String(q).trim()).filter(Boolean).pop();
  const words = said.join(' ').split(/\s+/).filter(Boolean);
  const out = asked || `${words.slice(0, QUESTION_WORDS).join(' ')}${words.length > QUESTION_WORDS ? '…' : ''}`;
  return out.length > 200 ? `${out.slice(0, 199).trimEnd()}…` : out;
}
// Which of a reply's paragraphs holds its question, by their texts: the last that asks, else the last. A reply that
// asked and is folded keeps this one beside its first (foldLongReplies).
const questionParagraph = (paragraphs) => {
  const at = paragraphs.map((p) => sentencesOf(p).some((x) => QUESTION_END.test(x))).lastIndexOf(true);
  return at >= 0 ? at : paragraphs.length - 1;
};
// Over an owner's bubble that answers a question of a reply: a quiet line, a reply arrow and the question, two lines at
// most. A tap goes to that reply (wireAnswerQuotes). `of`: the reply's id.
const answerQuoteHTML = (text, of) => (text && of
  ? `<button type="button" class="answer-quote" data-answer-of="${esc(of)}" title="${tr('Show the question')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v5"/></svg><span>${esc(text)}</span></button>`
  : '');
// send(text, key) resolves to whether it went (sendFrom). The buttons go at the tap, as the owner's bubble shows
// (sentAtOnce), and come back only when the send failed, to send the same message again: an answer keeps its key for
// as long as the page is open (answerKey), or without `of` for as long as it is drawn; a card for as long as its
// answers are the same. send(text, key, of): `of` is the reply it answers, when it was drawn with one.
// What the owner typed or picked on a card of questions that is not sent yet (#1545), by card: the chat is built from
// its HTML again whenever a run starts or ends, a working line comes or the lists are read, and the new card's boxes
// are empty. Its answers are put back there, until the card goes or is no longer drawn.
const cardDrafts = new Map(); // `${of}\n${questions}` → the text of each box
function wireChoices(root, send) {
  $$('[data-dismiss]', root).forEach((b) => {
    const row = b.closest('.choices');
    b.onclick = () => putChoices(root, row.dataset.quick, row.dataset.url, true);
  });
  $$('.choices-undo [data-putback]', root).forEach((b) => {
    const line = b.closest('.choices-undo');
    b.onclick = () => putChoices(root, line.dataset.quick, line.dataset.url, false);
  });
  $$('[data-choice]', root).forEach((b) => {
    const of = b.closest('.choices')?.dataset.of || '';
    const key = b.closest('.choices')?.dataset.key || (of ? answerKey(of, b.dataset.choice) : messageKey());
    b.onclick = async () => {
      const row = b.closest('.choices');
      // The rows of this reply as drawn now: the chat may have been drawn again while the send was under way.
      const rows = () => [row, ...(of ? $$(`.choices[data-of="${CSS.escape(of)}"]`) : [])].filter(Boolean);
      const all = $$('[data-choice]', row);
      all.forEach((x) => { x.disabled = true; }); // one tap, one message
      if (of) { answered.set(of, 'sending'); if (row) row.hidden = true; }
      if (await send(b.dataset.choice, key, of || null)) {
        if (of) { if (answered.size > 500) answered.clear(); answered.set(of, 'sent'); }
        rows().forEach((r) => r.remove());
      } else {
        if (of) answered.delete(of);
        rows().forEach((r) => { r.hidden = false; $$('[data-choice]', r).forEach((x) => { x.disabled = false; }); });
      }
    };
  });
  $$('.ask-card', root).forEach((card) => {
    const boxes = $$('textarea', card);
    const btn = $('[data-send]', card);
    const draft = `${card.dataset.of || ''}\n${boxes.map((b) => b.dataset.q).join('\n')}`;
    boxes.forEach((ta, i) => {
      const picks = $$('[data-pick]', ta.closest('label'));
      ta.oninput = () => {
        fitHeight(ta);
        btn.disabled = !card.classList.contains('app-ask') && !boxes.some((b) => b.value.trim()); // an app's card builds with no answer too
        picks.forEach((p) => p.classList.toggle('on', p.dataset.pick === ta.value.trim())); // the one the box says
        if (!card.dataset.of) return; // no reply to keep it by: a later card with the same questions must start empty
        if (boxes.some((b) => b.value)) { if (cardDrafts.size > 100 && !cardDrafts.has(draft)) cardDrafts.clear(); cardDrafts.set(draft, boxes.map((b) => b.value)); } else cardDrafts.delete(draft);
      };
      // A choice fills the box; typed over, the answer is the owner's own.
      picks.forEach((p) => (p.onclick = (e) => { e.preventDefault(); ta.value = p.dataset.pick; ta.oninput(); }));
      // Enter goes to the next box, and sends from the last one (Shift+Enter: a new line). On a phone it's a new line.
      ta.onkeydown = (e) => {
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing || matchMedia('(pointer: coarse)').matches) return;
        e.preventDefault();
        if (boxes[i + 1]) boxes[i + 1].focus(); else btn.click();
      };
    });
    const kept = card.dataset.of ? cardDrafts.get(draft) : null;
    if (kept?.length === boxes.length) boxes.forEach((ta, i) => { ta.value = kept[i]; ta.oninput(); }); // drawn again: what was typed stands
    // "Skip questions" of an app's card: one plain message, in the owner's language (lib/app-builds.js SKIP_ASK).
    const skip = $('[data-skip]', card);
    if (skip) skip.onclick = async () => {
      skip.disabled = true;
      btn.disabled = true;
      if (await send(tr('Skip the questions and build it from my ask.'), messageKey(), card.dataset.of || null)) { cardDrafts.delete(draft); card.remove(); }
      else { skip.disabled = false; btn.disabled = false; }
    };
    let last = null; // { text, key }: what the card sent last, while it has not gone
    btn.onclick = async () => {
      btn.disabled = true;
      // Each question with its answer (see lib/choices.js). The answers stay in their boxes until it went.
      const text = boxes.map((b) => `${b.dataset.q}\n→ ${b.value.trim() || '–'}`).join('\n\n');
      if (last?.text !== text) last = { text, key: messageKey() }; // changed answers are a new message
      if (await send(text, last.key, card.dataset.of || null)) { cardDrafts.delete(draft); card.remove(); }
      else btn.disabled = false;
    };
  });
  // The inputs and buttons of an answer view (ADR 265) send through the same function: an ordinary message of the owner's.
  if (typeof AnswerViews === 'object') AnswerViews.wireChat(root, send);
}
// What the document page draws with.
const docPageTools = () => ({ api, md, esc, toast, msgTime, mdBlocks, chiefName: chiefTitle, features: state.features, botName: (id) => botById(id)?.name });
// A reply with answer views is copied as text: each fence as its alt and the view written out, a table as a Markdown table.
const copyBtn = (text) => `<button class="copy-btn" data-copy="${esc(typeof AnswerViews === 'object' ? AnswerViews.text(text) : text)}" title="${tr('Copy')}" aria-label="${tr('Copy')}">${ICON.copy}</button>`;
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* not a secure page: the old way */ }
  const t = Object.assign(document.createElement('textarea'), { value: text });
  t.style.cssText = 'position:fixed;opacity:0';
  document.body.append(t);
  t.select();
  const ok = document.execCommand('copy');
  t.remove();
  return ok;
}
// A Copy button: its data-copy, or a code block's text (#285), also while its diagram is drawn in its place.
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy], .code-copy');
  if (!b) return;
  e.stopPropagation();
  const text = b.dataset.copy ?? b.closest('.code-block')?.querySelector('pre')?.textContent ?? '';
  if (!(await copyText(text))) return toast(tr("Couldn't copy"), true);
  b.innerHTML = ICON.copied;
  setTimeout(() => (b.innerHTML = ICON.copy), 1500);
}, true);

// 👍 or 👎 on an unasked Chief message: filled at once, stored on the server, and back as it was when the server
// refuses or can't be reached. Every app hears the rating on the live feed (followFeed).
document.addEventListener('click', async (e) => {
  const b = e.target.closest('.rate [data-rating]');
  if (!b) return;
  const el = b.closest('.rate');
  const chatId = el.closest('#chat-thread')?.dataset.chat;
  if (!chatId) return;
  const before = Ratings.shown(el);
  const rating = Ratings.next(before, b.dataset.rating);
  Ratings.show(el, rating);
  try {
    await api(`/chief/chats/${encodeURIComponent(chatId)}/messages/${el.dataset.rate}/rating`, { method: 'PUT', body: { rating } });
  } catch {
    if (Ratings.shown(el) === rating) Ratings.show(el, before); // unless a later tap or the feed changed it since
    toast(tr("Couldn't save your rating"), true);
  }
});

// A button whose answer waits on the server (Bitwarden can take several seconds): it says `words` ("Approving…"),
// and it and the buttons beside it can't be pressed again, until `work` ends. A second press meanwhile does nothing.
// With `spin`, a spinner turns in it too: a yes that makes a call's key or a notify address's secret in the Vault (#154).
async function whileBusy(button, words, work, spin = false) {
  if (!button) return work();
  if (button.dataset.busy) return undefined;
  const beside = [...(button.parentElement?.querySelectorAll('button') || [button])];
  const was = button.textContent;
  const markup = button.children?.length ? button.innerHTML : null; // a label over its line (`need-answer`) comes back as it was
  const before = beside.map((b) => b.disabled);
  button.dataset.busy = '1';
  beside.forEach((b) => { b.disabled = true; });
  button.textContent = words;
  if (spin) button.classList.add('spin');
  try { return await work(); } finally {
    delete button.dataset.busy;
    beside.forEach((b, i) => { b.disabled = before[i]; });
    if (markup !== null) button.innerHTML = markup; else button.textContent = was;
    if (spin) button.classList.remove('spin');
  }
}

// A question before a step that can't be taken back, drawn by the page and never by the browser's confirm(): the
// desktop app's WebKit on the Mac shows no confirm() or prompt() of its own and answers no, so the step never happened
// and nothing said why. Its first paragraph is the question, the rest what goes with it. A yes resolves true; Cancel,
// Escape or a second question before the first is answered resolve false. With `danger` the yes is red.
function askFirst(question, yes = tr('OK'), { danger = true } = {}) {
  return asked(question, yes, { danger });
}

// The same for a name or a passphrase to type (prompt()): what was typed, or null for Cancel or Escape. Enter is the yes.
function askName(question, value = '', yes = tr('Save'), { secret = false } = {}) {
  return asked(question, yes, { field: { value, secret } });
}

// Two yeses and Cancel (ADR 201, "Always allow" for one bot or all): 'yes' for the primary one, 'other' for the
// second, null for Cancel or Escape.
function askWhich(question, yes, other) {
  return asked(question, yes, { other });
}

function asked(question, yes, { danger = false, field = null, other = null }) {
  let m = $('#ask-first');
  if (!m) { m = document.createElement('dialog'); m.id = 'ask-first'; document.body.append(m); }
  if (m.open) m.close();
  const [head, ...rest] = String(question).split(/\n\s*\n/);
  m.innerHTML = `<form method="dialog"><div class="modal-head"><h2></h2></div>${rest.length || field ? '<div class="modal-body"></div>' : ''}
    <div class="modal-foot"><button type="button" class="btn" data-ask-no></button>${other ? '<button type="button" class="btn" data-ask-other></button>' : ''}<button class="btn primary${danger ? ' danger' : ''}" data-ask-yes></button></div></form>`;
  $('h2', m).textContent = head.trim();
  const body = $('.modal-body', m);
  for (const text of rest) { const p = document.createElement('p'); p.textContent = text.trim(); body.append(p); }
  const input = field ? document.createElement('input') : null;
  if (input) {
    input.type = field.secret ? 'password' : 'text';
    input.value = field.value || '';
    input.setAttribute('aria-label', head.trim());
    body.append(input);
  }
  $('[data-ask-no]', m).textContent = tr('Cancel');
  $('[data-ask-yes]', m).textContent = yes;
  if (other) $('[data-ask-other]', m).textContent = other;
  return new Promise((resolve) => {
    let said = false;
    $('form', m).onsubmit = (e) => { e.preventDefault(); said = true; m.close(); };
    $('[data-ask-no]', m).onclick = () => m.close();
    if (other) $('[data-ask-other]', m).onclick = () => { said = 'other'; m.close(); };
    m.addEventListener('close', () => resolve(input ? (said ? input.value : null) : other ? (said === 'other' ? 'other' : said ? 'yes' : null) : said), { once: true });
    m.showModal();
    // Cancel first for a question, so Enter can't say yes by itself; the field for a name, its text chosen.
    if (input) { input.focus(); input.select(); } else $('[data-ask-no]', m).focus();
  });
}

// A small pill in the corner for work that runs on after its dialog or button is done (Bitwarden's unlock, a page's
// schedule): `busy` while it runs, `ok` (gone by itself), or `err`, which a tap tries again with `retry`.
function cornerPill(kind, text, retry = null) {
  let el = $('#corner-pill');
  if (!el) { el = document.createElement('div'); el.id = 'corner-pill'; document.body.append(el); }
  clearTimeout(cornerPill.timer);
  el.className = `corner-pill ${kind}`;
  // The dot and the words stay from one call to the next: the dot changes colour, the words cross-fade.
  if (!el.firstChild) el.innerHTML = '<span class="dot"></span><span class="say"></span>';
  const say = $('.say', el);
  if (say.textContent && say.textContent !== text) Motion.play(say, 'm-swap', Motion.ms('--t1') + 60);
  say.textContent = text;
  $('.x', el)?.remove();
  if (kind === 'err') el.insertAdjacentHTML('beforeend', `<button type="button" class="x" aria-label="${tr('Close')}">✕</button>`);
  el.onclick = kind === 'err' ? (e) => { el.remove(); if (retry && !e.target.closest('.x')) retry(); } : null;
  if (kind === 'ok') cornerPill.timer = setTimeout(() => { el.classList.add('gone'); setTimeout(() => el.remove(), Motion.ms('--t1')); }, 2500);
}

// The owner's tap is done at once (#475): `work` runs on with the corner pill saying `words`, then `ok` or the error,
// which a tap tries again with `retry`. Resolves true when it was done, false when it failed.
async function inBackground(words, work, { ok = tr('Done'), retry = null } = {}) {
  cornerPill('busy', words);
  try {
    const r = await work();
    cornerPill('ok', typeof ok === 'function' ? ok(r) : ok);
    return true;
  } catch (e) {
    cornerPill('err', e.message || tr("Couldn't do it"), retry);
    return false;
  }
}

// A dialog whose save runs on (#478): it goes away at once and the corner pill says `words`, then `ok`. When the
// server refuses, the dialog comes back as it was, nothing typed lost, with the server's sentence in its
// `.req-error` (or a toast); with another dialog open meanwhile, the error pill's tap brings it back. `work` gets
// the dialog's own nodes, to read what they hold. Resolves true when it was saved.
async function setAside(m, words, work, { ok = tr('Saved') } = {}) {
  const kept = document.createDocumentFragment();
  kept.append(...m.childNodes);
  m.close();
  cornerPill('busy', words);
  try {
    const r = await work(kept);
    cornerPill('ok', typeof ok === 'function' ? ok(r) : ok);
    return true;
  } catch (err) {
    const back = () => {
      if (m.open) return;
      m.replaceChildren(kept);
      m.showModal();
      const say = $('.req-error', m);
      if (say) { say.textContent = err.message; say.hidden = false; } else toast(err.message, true);
    };
    if (m.open) cornerPill('err', err.message, back); else { $('#corner-pill')?.remove(); back(); }
    return false;
  }
}

function toast(msg, isErr = false) {
  const t = $('#toast');
  t.setAttribute('aria-live', isErr ? 'assertive' : 'polite'); // read out (#1077): an error at once
  t.textContent = msg;
  t.className = `toast${isErr ? ' err' : ''}`;
  // Shown again each time: the newest in the top layer, so over a dialog that opened since the last toast.
  if (t.showPopover) { t.hidePopover(); t.showPopover(); }
  clearTimeout(toast.timer);
  // It sinks away a step faster than it rose (style.css, motion).
  const gone = () => t.classList.add('hidden');
  toast.timer = setTimeout(() => { if (!Motion.exits()) return gone(); t.classList.add('leaving'); toast.timer = setTimeout(gone, Motion.ms('--t1')); }, 3200);
}

// What a screen reader hears of a chat (#1077): a reply that arrives, the working line's words. One live region the
// page keeps (#say): the chats' own rows are drawn again too often to be one. The last few stay in it, so two that
// come at once are both read.
function say(text) {
  const box = $('#say');
  const words = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 400);
  if (!box || !words) return;
  const p = document.createElement('p');
  p.textContent = words;
  box.append(p);
  while (box.childElementCount > 3) box.firstElementChild.remove();
}

// A status in the page's language; one it doesn't know stays the server's word.
const STATUS_WORDS = { running: tr('running'), success: tr('success'), error: tr('error'), stopped: tr('stopped'), interrupted: tr('interrupted'), held: tr('held'), quiet: tr('quiet') };
const statusPill = (s) => {
  const map = { running: 'accent pulse', success: 'ok', error: 'err', stopped: 'warn', interrupted: 'warn' };
  return `<span class="pill ${map[s] || ''}">${esc(Object.hasOwn(STATUS_WORDS, s) ? STATUS_WORDS[s] : s)}</span>`;
};

// The times the "When" list of a job offers. Their labels are the server's words for them (lib/cron-words.js).
const CRON_PRESETS = [
  { label: tr('Every 30 min'), cron: '*/30 * * * *' },
  { label: tr('Hourly'), cron: '0 * * * *' },
  { label: tr('Daily at 09:00'), cron: '0 9 * * *' },
  { label: tr('Weekdays at 09:00'), cron: '0 9 * * 1-5' },
  { label: tr('Weekdays at 18:00'), cron: '0 18 * * 1-5' },
  { label: tr('Nightly at 02:00'), cron: '0 2 * * *' },
  { label: tr('Mondays at 10:00'), cron: '0 10 * * 1' },
];

const MODE_INFO = {
  dontAsk: tr('Only the allowed tools; everything else is denied'),
  acceptEdits: tr('Allowed tools + auto-accept file edits'),
  auto: tr('Claude decides with its auto-mode safety classifier'),
  plan: tr('Read-only planning; no changes'),
  bypassPermissions: tr('Everything allowed; no checks (use with care)'),
};

// Tiny markdown renderer. Input is escaped first, so output is safe: mdBlocks reads the escaped text into blocks
// by the rules both apps share (test/fixtures/markdown-cases.json), and mdHTML writes them with its own tags.
// [botId]: the bot that owns the reply's cards and views. Its paths open in the viewer unless linkFilePaths is false.
// [tables]: a bot's reply, whose tables are drawn as answer views' tables (tableView, ADR 264 amendment); a document, a file, a tile
// or the owner's own message keeps the table it always had.
function md(src, botId, tables = false, { linkFilePaths = true } = {}) {
  // A reply with answer views (answer-view-draw.js): its ```ui fences drawn, the rest as ever.
  if (typeof AnswerViews === 'object' && AnswerViews.has(src)) return AnswerViews.parts(src, { botId, tables, linkFilePaths }).join('\n');
  const html = mdHTML(mdBlocks(src), botId, tables);
  return botId && linkFilePaths ? linkPaths(html, botId) : html;
}

// A reply draft (docs/api.md, "The reply draft") as it can be drawn while it still grows, by the rules both apps
// share (the `stream` cases of test/fixtures/markdown-cases.json; draftSource in Android's Markdown.kt): a code
// block that is not closed yet is drawn as code, a `mermaid` one is plain code even once closed (its fence loses the
// word: a diagram is drawn only once the reply is whole, ADR 041), a table row that is still being written waits, and
// so does the line of a fence that is still being opened. On the line still being written, a mark that opens what is
// not closed yet is left out (hideOpenMarks), so no ** or [ flashes as text before it turns bold or into a link.
// A `products` fence that is not closed yet waits whole: its cards are drawn once it is (test/fixtures/products-cases.json).
function draftSource(src) {
  let lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
  const open = lines.reduce((at, l, i) => (/^\s*```/.test(l) ? (at < 0 ? i : -1) : at), -1);
  if (open >= 0 && /^\s*```products\s*$/.test(lines[open])) lines = lines.slice(0, open);
  const fences = lines.filter((l) => /^\s*```/.test(l)).length;
  const last = lines.at(-1);
  if (fences % 2) {
    // In a code block: a fence that is still being opened (```mer) or closed (``) waits; the rest is code.
    if (/^\s*`+\w*$/.test(last)) lines.pop();
    if (lines.filter((l) => /^\s*```/.test(l)).length % 2) lines.push('```');
  } else if (/^\s*(\||`{1,2}$)/.test(last)) lines.pop(); // a row of a table is drawn once its line has ended
  else if (last !== undefined && !/^\s*```/.test(last)) lines.push(hideOpenMarks(lines.pop())); // a fence is no mark
  return lines.map((l) => l.replace(/^(\s*```)mermaid$/, '$1')).join('\n');
}

// The line of a draft still being written, without the marks that open what is not closed yet: a `code` (its
// backticks; what follows is code being written), a **, __, * or _ (an _ only at the start of a word: snake_case is
// text), and the [ of a link with its ](address so far. Only the marks go: the text after them goes on being revealed
// and takes its style once they close. Nothing in a `code` or a web address is a mark. A closed mark, a mark between
// spaces (2 * 3) and an item's task box being written ("- [x") stay. A line that has ended keeps its marks: it is drawn as the reply will be.
function hideOpenMarks(line) {
  if (/^\s*(?:[-*•+]|\d{1,9}[.)])\s+\[[ xX]?\]?$/.test(line)) return line;
  const cut = new Set();
  const drop = (from, to) => { for (let i = from; i < to; i++) cut.add(i); };
  const code = [];
  let open = -1, size = 0;
  for (const m of line.matchAll(/`+/g)) {
    if (open < 0) [open, size] = [m.index, m[0].length];
    else if (m[0].length === size) { code.push([open, m.index + size]); open = -1; }
  }
  const end = open < 0 ? line.length : open;
  if (open >= 0) drop(open, open + size);
  // A web address is no mark either (https://x.dev/_a, x.com/a*b).
  for (const m of line.matchAll(/(?:https?:\/\/|(?<![\p{L}\p{N}_@./-])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+\/)\S*/gu)) code.push([m.index, m.index + m[0].length]);
  const inCode = (i) => code.some(([a, b]) => i >= a && i < b);
  const word = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  const opened = new Map();
  for (const m of line.slice(0, end).matchAll(/\*\*|__|\*|_/g)) {
    const at = m.index, mark = m[0];
    if (inCode(at)) continue;
    const before = line[at - 1], after = at + mark.length < end ? line[at + mark.length] : undefined;
    const under = mark[0] === '_';
    const closes = before !== undefined && !/\s/.test(before) && !(under && word(after));
    const opens = (after === undefined || !/\s/.test(after)) && !(under && word(before));
    if (opened.has(mark) && closes) opened.delete(mark);
    else if (!opened.has(mark) && opens) opened.set(mark, at);
  }
  for (const [mark, at] of opened) drop(at, at + mark.length);
  const at = line.lastIndexOf('[', end - 1);
  const link = at >= 0 && !inCode(at) && line.slice(at, end).match(/^\[[^\]]*(\](?:\([^)]*)?)?$/);
  if (link) { drop(at, at + 1); if (link[1]) drop(end - link[1].length, end); }
  return cut.size ? line.split('').filter((_, i) => !cut.has(i)).join('') : line;
}

// A table scrolls sideways in its box when it is wider than the chat, so its columns are never squeezed into a
// letter each; a column of only numbers lines up on the right.
const NUM_CELL = /^[-+−]?\d[\d\s.,:]*%?$/;
function tableHTML(rows, inline) {
  const cols = Math.max(...rows.map((r) => r.length));
  const body = rows.slice(1);
  const num = Array.from({ length: cols }, (_, c) => body.some((r) => r[c]) && body.every((r) => !r[c] || NUM_CELL.test(r[c])));
  const cell = (tag, c, text) => `<${tag}${num[c] ? ' class="num"' : ''}>${inline(text)}</${tag}>`;
  const row = (r, tag) => `<tr>${r.map((c, ci) => cell(tag, ci, c)).join('')}</tr>`;
  return `<div class="md-table"><table><thead>${row(rows[0], 'th')}</thead>${body.length ? `<tbody>${body.map((r) => row(r, 'td')).join('')}</tbody>` : ''}</table></div>`;
}

// A table of a reply as the `table` of an answer view (ADR 264, amendment): its header's cells are the columns, with the
// alignment its delimiter row sets, and each row after it the row's cells, a short row blank at its end. The cells stay the
// text as written, drawn like any line of a reply (mdInline), and it has no source line: it is no data a bot labelled. A table
// the catalog's `table` can't hold whole is null, and stays the table it always was: a header cell of more than 40 characters,
// a cell of more than 200, more than 12 columns or 100 rows, a row wider than its header, or a header alone. These are the
// limits of lib/ui-catalog.json (test/markdown-web.test.js says so). Its text is escaped, as every block's is; an escaped
// character counts as one.
const TABLE_LIMITS = { columns: 12, rows: 100, label: 40, cell: 200 };
function tableView({ rows, aligns }) {
  const [head, ...body] = rows;
  const over = (t, max) => t.replace(/&(?:amp|lt|gt|quot|#39);/g, '.').length > max;
  if (!body.length || head.length > TABLE_LIMITS.columns || body.length > TABLE_LIMITS.rows || head.some((h) => over(h, TABLE_LIMITS.label))
    || body.some((r) => r.length > head.length || r.some((c) => over(c, TABLE_LIMITS.cell)))) return null;
  return { type: 'table', columns: head.map((label, c) => ({ label, ...(aligns[c] ? { align: aligns[c] } : {}) })), rows: body.map((r) => head.map((_, c) => r[c] ?? '')) };
}

// A flat list of blocks: heading (level, text), para (text), item (text, number or null, depth, and task: "done" or
// "todo" for a task item), quote (text),
// rule, code (text, lang: the word after its fence) and table (rows, header first; aligns: one of left, right or center
// for each column its delimiter row sets with colons, "" where it sets none). Android's parseBlocks returns the same for the same text.
function mdBlocks(src) {
  const code = [];
  const lines = esc(src || '').replace(/\r\n?/g, '\n').replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, c) => {
    code.push({ text: c.replace(/\n$/, ''), lang });
    return `\n\u0000${code.length - 1}\u0000\n`;
  }).split('\n');
  const out = [];
  let para = [];
  // The open list: the marker columns of the open items, the last number at each depth, and the last item.
  let stack = [], nums = [], item = null, blank = false;
  const flush = () => { if (para.length) out.push({ type: 'para', text: para.join('\n') }); para = []; };
  const endList = () => { stack = []; nums = []; item = null; blank = false; };
  const isTable = (t) => /^\|.*\|$/.test(t);
  // A line that is only bold is a section title when it is short, is no sentence and something follows it.
  const title = (line, i) => {
    const m = line.match(/^\*\*([^*]+)\*\*:?\s*$/);
    const text = m ? m[1].replace(/:$/, '').trim() : '';
    if (!text || text.replace(/&(amp|lt|gt|quot|#39);/g, '.').length > 60 || /[.!?]$/.test(text)) return '';
    return lines.slice(i + 1).some((l) => l.trim()) ? text : '';
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], t = line.trim();
    let m;
    if ((m = t.match(/^\u0000(\d+)\u0000$/))) { flush(); endList(); out.push({ type: 'code', text: code[m[1]]?.text ?? '', lang: code[m[1]]?.lang ?? '' }); }
    else if (isTable(t)) {
      flush(); endList();
      const rows = [];
      let aligns = null;
      for (; i < lines.length && isTable(lines[i].trim()); i++) {
        const r = lines[i].trim();
        const cells = r.slice(1, -1).split('|').map((c) => c.trim());
        if (!/^[|:\-\s]+$/.test(r)) rows.push(cells);
        else if (rows.length === 1 && !aligns) aligns = cells.map((c) => (/^:-+:$/.test(c) ? 'center' : /^-+:$/.test(c) ? 'right' : /^:-+$/.test(c) ? 'left' : '')); // the line under the header
      }
      i--;
      if (rows.length) out.push({ type: 'table', rows, aligns: rows[0].map((_, c) => aligns?.[c] ?? '') });
    }
    else if (!t) { flush(); if (item) blank = true; }
    else if (/^(---|\*\*\*|___)$/.test(t)) { flush(); endList(); out.push({ type: 'rule' }); }
    else if ((m = t.match(/^(#{1,6})\s+(.*)$/))) { flush(); endList(); out.push({ type: 'heading', level: Math.min(m[1].length, 4), text: m[2] }); }
    else if (t.startsWith('&gt;')) {
      flush(); endList();
      const quoted = [];
      for (; i < lines.length && lines[i].trim().startsWith('&gt;'); i++) quoted.push(lines[i].trim().slice(4).trim());
      i--;
      out.push({ type: 'quote', text: quoted.join('\n') });
    }
    else if ((m = line.match(/^(\s*)(?:[-*•+]|(\d{1,9})[.)])\s+(.*)$/))) {
      flush();
      // An item is the child of the open item whose marker starts left of its own; depth stops at 3.
      while (stack.length && stack[stack.length - 1] >= m[1].length) stack.pop();
      if (stack.length > 3) stack.length = 3;
      const depth = stack.length;
      stack.push(m[1].length);
      nums.length = depth + 1;
      // The first number of a list is the one written; the next ones count up, whatever is written.
      const number = m[2] === undefined ? null : nums[depth] != null ? nums[depth] + 1 : parseInt(m[2], 10);
      nums[depth] = number;
      // An item that starts with [ ] or [x] is a task, drawn with a checkbox in place of its marker (#267).
      const task = m[3].trim().match(/^\[([ xX])\]\s+(.*)$/);
      item = task ? { type: 'item', text: task[2], number, depth, task: task[1] === ' ' ? 'todo' : 'done' } : { type: 'item', text: m[3].trim(), number, depth };
      out.push(item);
      blank = false;
    }
    // A text line right under an item, or indented under it after a blank line, belongs to that item.
    else if (item && (!blank || /^\s/.test(line))) { item.text += `\n${t}`; blank = false; }
    else if ((m = title(line, i))) { flush(); endList(); out.push({ type: 'heading', level: 3, text: m }); }
    else { endList(); para.push(t); }
  }
  flush();
  return out;
}

// What a web address shows in a chat: its site, without www., and the address is the link's title
// (test/fixtures/chat-links.json, shared with the Android app). Read from the address as written, so a site in
// another script keeps its letters.
function linkLabel(url) {
  const host = url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0];
  return host.slice(host.lastIndexOf('@') + 1).replace(/^www\./i, '').toLowerCase() || url;
}
// A Markdown link's words that are only its address, like [https://x.com/a](https://x.com/a).
const isWebAddress = (t) => /^https?:\/\/\S+$/i.test(t);
// The Copy button in a code block's corner (#285). The page's copy handler (copyText) copies the text of the block's
// <pre>, which is the text as written (the HTML holds it escaped), and shows a check for 1.5 s.
const COPY_ICON = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9"/></svg>';
const CODE_COPY_BTN = `<button type="button" class="copy-btn code-copy" title="${tr('Copy code')}" aria-label="${tr('Copy code')}">${COPY_ICON}</button>`;

// [botId]: a bot's reply, whose product cards can be saved (products.js). [tables]: as for md().
function mdHTML(blocks, botId, tables = false) { return mdParts(blocks, botId, tables).join('\n'); }
// A line of a block, its text escaped: code, struck, bold, italic and [words](address) links.
function mdInline(t) {
  return t
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/(<code>[^<]*<\/code>)|~~([^~\s](?:[^~]*[^~\s])?)~~/g, (all, code, struck) => code || `<del>${struck}</del>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (all, words, href) => isWebAddress(words)
      ? `<a class="web-link" href="${href}" title="${href}" target="_blank" rel="noopener">${linkLabel(words)}</a>`
      : `<a href="${href}" target="_blank" rel="noopener">${words}</a>`);
}
// A reply shown in a few lines (the project overview): one line per paragraph, title, quote or item ("• " or its
// number), without code blocks, tables and rules; a reply that is only code is its first code block as one `code`
// line, and one of only a table or a rule its words (the `preview` cases of test/fixtures/markdown-cases.json;
// previewLines in Android's Markdown.kt, the same rules). Its lines are escaped.
function previewLines(src) {
  if (typeof AnswerViews === 'object') src = AnswerViews.alt(src); // an answer view is its one-line alt (ADR 264)
  const blocks = mdBlocks(src);
  const flat = (t) => t.replace(/\s*\n\s*/g, ' ').trim();
  const lines = blocks.flatMap((b) => b.type === 'item' ? [`${b.number == null ? '•' : `${b.number}.`} ${flat(b.text)}`]
    : ['para', 'heading', 'quote'].includes(b.type) ? [flat(b.text)] : []);
  const code = blocks.find((b) => b.type === 'code' && flat(b.text));
  if (lines.length) return lines;
  if (code) return [`\`${flat(code.text)}\``];
  const words = esc(String(src || '').replace(/\s+/g, ' ').trim());
  return words ? [words] : [];
}
// Its HTML, links shortened as in a chat.
function mdPreview(src) { return previewLines(src).map(mdInline).join('<br>'); }
// The HTML of each top-level element of a reply, in order: a list is one, with its sub-lists. [tables]: a bot's reply that is
// whole, whose tables are drawn as answer views' tables (tableView); a reply still being written draws them as they always were,
// and they become views when it ends.
function mdParts(blocks, botId, tables = false) {
  const text = (t) => t.split('\n').map(mdInline).join('<br>');
  const isItem = (i) => i < blocks.length && blocks[i].type === 'item';
  // The list that starts at blocks[i], its sub-lists inside their items: its HTML and the block after it.
  const list = (i) => {
    const { depth, number } = blocks[i], tag = number == null ? 'ul' : 'ol';
    let html = tag === 'ol' && number !== 1 ? `<ol start="${number}">` : `<${tag}>`;
    // A numbered list is the items that count up: a number that starts again is the next list.
    for (let n = number; isItem(i) && blocks[i].depth === depth && (tag === 'ul' ? blocks[i].number == null : blocks[i].number === n); n++) {
      const { task } = blocks[i];
      html += task ? `<li class="task"><input type="checkbox" disabled${task === 'done' ? ' checked' : ''}> ` : '<li>';
      html += text(blocks[i++].text);
      while (isItem(i) && blocks[i].depth > depth) { const sub = list(i); html += sub.html; i = sub.next; }
      html += '</li>';
    }
    return { html: `${html}</${tag}>`, next: i };
  };
  // A block's text is escaped: the products are read from the text as written.
  const productsOf = (t) => (typeof Products === 'object' ? Products.parse(t.replace(/&(lt|gt|quot|#39|amp);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' })[e])) : null);
  const out = [];
  let cards, table;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type === 'item') { const l = list(i); out.push(l.html); i = l.next - 1; }
    else if (b.type === 'heading') out.push(`<h${b.level}>${mdInline(b.text)}</h${b.level}>`);
    else if (b.type === 'quote') out.push(`<blockquote>${text(b.text)}</blockquote>`);
    else if (b.type === 'rule') out.push('<hr>');
    // Shopping results are product cards (products.js), and their code when they can't be read.
    else if (b.type === 'code' && b.lang === 'products' && (cards = productsOf(b.text))) out.push(Products.html(cards, botId));
    // A diagram stays its code until the page draws it (diagrams.js), and is its code when it can't be. Its drawing
    // takes the place of the <pre> inside the box, so Copy stays in the corner and copies the source.
    else if (b.type === 'code') out.push(`<div class="code-block"><pre${b.lang === 'mermaid' ? ' class="mermaid-src"' : ''}><code>${b.text}</code></pre>${CODE_COPY_BTN}</div>`);
    // A table of a bot's whole reply is drawn as an answer view's `table` (ADR 264, amendment), by the same code.
    else if (b.type === 'table') out.push((tables && typeof AnswerViews === 'object' && (table = tableView(b))) ? AnswerViews.tableHTML(table, mdInline) : tableHTML(b.rows, mdInline));
    else out.push(`<p>${text(b.text)}</p>`);
  }
  return out;
}

// Link bare web addresses after rendering, so existing Markdown links and code stay intact.
// DOM text nodes give us the original &, quotes, and query strings without HTML re-escaping.
// An address without https:// is a domain with a path, like x.com/dhh/status/1, on a common top-level domain, so that
// file names like README.md or lib/bots.js stay text (test/fixtures/chat-links.json, shared with the Android app).
const BARE_TLDS = 'com|org|net|io|dev|app|ai|co|pl|me|gg|tv|xyz|edu|gov|info|eu|uk|de|fr|ly|so|be|fm|to|tech|blog|news|page|site|social|cloud|art|link';
const WEB_URL = new RegExp(`https?://[^\\s<>"'\`]+|(?<![\\p{L}\\p{N}_@./:-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:${BARE_TLDS})/[^\\s<>"'\`]*`, 'giu');
// The web addresses in a text, outside `code`: where each starts, how long it is, and where it goes.
function chatLinks(text) {
  const code = [...text.matchAll(/(`+)[\s\S]*?\1/g)].map((m) => [m.index, m.index + m[0].length]);
  const links = [];
  for (const match of text.matchAll(WEB_URL)) {
    if (code.some(([start, end]) => match.index < end && match.index + match[0].length > start)) continue;
    let url = match[0];
    // Sentence punctuation is outside the address; balanced parentheses can be part of it.
    for (;;) {
      const last = url.at(-1);
      const opening = { ')': '(', ']': '[', '}': '{' }[last];
      if (/[.,;:!?]/.test(last || '') || (opening && url.split(last).length > url.split(opening).length)) url = url.slice(0, -1);
      else break;
    }
    const href = /^https?:/i.test(url) ? url : `https://${url}`;
    try { const parsed = new URL(href); if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) continue; }
    catch { continue; }
    links.push({ index: match.index, text: url, href });
  }
  return links;
}
// File paths in a bot's reply (#251; test/fixtures/file-paths.json, shared with the Android app): a path under
// /home/box or /workspace, one that starts with ~/, or one relative to the bot's workspace, with an extension the
// apps know, no .. in it and no web address around it. A bare name that is one capitalised word (Node.js) stays text.
const FILE_EXTS = 'markdown|md|txt|text|log|jsonl|json|yaml|yml|toml|ini|conf|cfg|env|csv|tsv|xml|html|htm|css|mjs|cjs|js|tsx|ts|jsx|py|rb|go|rs|java|kts|kt|swift|cpp|hpp|c|h|sh|sql|pdf|png|jpeg|jpg|gif|webp|svg|docx|doc|xlsx|xls|pptx|ppt|odt|ods|zip|tgz|gz|tar';
const FILE_PATH = new RegExp(`(?<![\\p{L}\\p{N}_./:@~\\\\-])(?:~/|\\./|/)?(?:[\\p{L}\\p{N}_.-]+/)*[\\p{L}\\p{N}_-][\\p{L}\\p{N}_.-]*\\.(?:${FILE_EXTS})(?![\\p{L}\\p{N}_/-]|\\.[\\p{L}\\p{N}])`, 'giu');
function fileLinkOK(p) {
  if (p.split('/').includes('..')) return false;
  if (p.startsWith('/')) return /^\/(home\/box|workspace)\//.test(p);
  const stem = p.replace(/^(~|\.)\//, '').split('/').pop().replace(/\.[^.]+$/, '');
  if (!/\p{L}/u.test(stem)) return false;
  return p.includes('/') || !/^\p{Lu}\p{Ll}+$/u.test(stem);
}
// The paths in a text, outside `code` and web addresses: where each starts, and the path as written.
function filePaths(text) {
  const taken = [...text.matchAll(/(`+)[\s\S]*?\1/g)].map((m) => [m.index, m.index + m[0].length])
    .concat(chatLinks(text).map((l) => [l.index, l.index + l.text.length]));
  const out = [];
  for (const m of text.matchAll(FILE_PATH)) {
    if (taken.some(([a, b]) => m.index < b && m.index + m[0].length > a) || !fileLinkOK(m[0])) continue;
    out.push({ index: m.index, text: m[0] });
  }
  return out;
}
const isFilePath = (s) => { const f = filePaths(s); return f.length === 1 && f[0].text === s; };
// A link to open a path of `botId`'s reply in the viewer (viewer.js), or download it where there is none.
const FILE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5"/></svg>';
function filePathLink(p, inner, botId) {
  const src = `/bots/${encodeURIComponent(botId)}/path?path=${encodeURIComponent(p)}`;
  const name = p.split('/').pop();
  return `<a class="file-path" href="/api${esc(src)}" data-view="${esc(src)}" data-view-name="${esc(name)}" data-view-bot="${esc(botId)}" title="${esc(tr('Open {name}', { name }))}">${FILE_ICON}${inner}</a>`;
}
// The paths in a reply drawn by md(), as links: in its text and in a `code` that is one path, never in a code
// block or a link. Only from a server whose `features` name `document-viewer`. html is md()'s, its text escaped.
function linkPaths(html, botId) {
  if (!botId || !state.features.includes('document-viewer')) return html;
  const parts = String(html).split(/(<[^>]+>)/);
  let pre = 0, a = 0, code = 0;
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i];
    if (t.startsWith('<')) {
      if (t === '<code>' && !pre && !a && !code && parts[i + 2] === '</code>' && isFilePath(parts[i + 1])) {
        parts[i] = filePathLink(parts[i + 1], `<code>${parts[i + 1]}</code>`, botId); parts[i + 1] = ''; parts[i + 2] = ''; i += 2;
      } else if (/^<pre[\s>]/.test(t)) pre++; else if (t === '</pre>') pre--;
      else if (/^<a[\s>]/.test(t)) a++; else if (t === '</a>') a--;
      else if (/^<code[\s>]/.test(t)) code++; else if (t === '</code>') code--;
      continue;
    }
    if (pre || a || code || !t) continue;
    let at = 0, out = '';
    for (const f of filePaths(t)) { out += t.slice(at, f.index) + filePathLink(f.text, f.text, botId); at = f.index + f.text.length; }
    parts[i] = out + t.slice(at);
  }
  return parts.join('');
}
function linkifyChat(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const parent = node.parentElement;
    if (parent?.closest('.chat-thread .bubble, .po-text') &&
        !parent.closest('a, code, pre, button, .mention, .diagram, .pu-name, .vu-card')) nodes.push(node); // a project update's callout title names its bot beside its own button; a version note's titles are plain text
  }
  const bots = nodes.length ? namedBots() : [];
  for (const node of nodes) {
    const text = node.textContent;
    const parent = node.parentElement;
    const named = botsToLink(parent, bots);
    const fragment = document.createDocumentFragment();
    let at = 0;
    for (const { index, text: found, href, id } of chatLinkParts(text, named)) {
      fragment.append(document.createTextNode(text.slice(at, index)));
      const link = document.createElement('a');
      if (id) {
        link.href = id === Mentions.CHIEF ? '#chief' : `#bot/${encodeURIComponent(id)}`;
        link.className = 'bot-link';
        link.dataset.botLink = id;
        link.textContent = found;
      } else {
        link.href = href;
        link.className = 'web-link';
        link.textContent = linkLabel(found);
        link.title = href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      fragment.append(link);
      at = index + found.length;
    }
    if (at) {
      fragment.append(document.createTextNode(text.slice(at)));
      node.replaceWith(fragment);
    }
  }
}
// A bot's name in a message is a link to its chat (test/fixtures/bot-names.json, shared with the Android app): the
// name as written, or declined by one of the endings an offered language gives it (its phrases' nameEndings, ADR 280,
// which come with the dictionary: Polish's QA Testera, QA Testerowi), case as the name has it, longest name first, as
// a whole word: no letter, number or "_" of a longer word on either side, except Chinese, Japanese and Korean, which
// have no spaces between words ("AlfredがQA Testerに", "请让Alfred发送"): a name stands beside them. A name two bots share
// is nobody's. A bot that is gone is plain text.
// A character of a longer word: a letter, number or "_" that is not Han, Kana (Hiragana, Katakana) or Hangul. Ranges, not
// scripts, so that the Android app's regex (BotNames.kt) reads the same.
const CJK_CHARS = '\\u1100-\\u11FF\\u3040-\\u30FF\\u3130-\\u318F\\u31F0-\\u31FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uAC00-\\uD7AF\\uF900-\\uFAFF\\uFF66-\\uFF9F';
const WORD_CHAR = `(?![${CJK_CHARS}])[\\p{L}\\p{N}_]`;
// An ending written in Han, Kana or Hangul (a particle: "Annaは", "Anna의") is never part of the link: a name stands beside
// those letters as it is, and the particle stays outside it.
const CJK_LETTER = new RegExp(`[${CJK_CHARS}]`, 'u');
const botNameEndings = (endings) => [...new Set((Array.isArray(endings) ? endings : []).filter((e) => typeof e === 'string' && e && !CJK_LETTER.test(e)))]
  .sort((a, b) => b.length - a.length).map((e) => e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const botNameRes = new Map();
let cachedNameEndings;
// The names in a text: where each starts, the text of the name and its ending, and the id of the bot. bots: { id, name }.
function botNameLinks(text, bots) {
  const ids = new Map();
  for (const b of bots) {
    const name = String(b.name ?? '').trim();
    if (name.length >= 2) ids.set(name, ids.has(name) && ids.get(name) !== b.id ? null : b.id);
  }
  const names = [...ids].filter(([, id]) => id).map(([n]) => n).sort((a, b) => b.length - a.length);
  if (!names.length) return [];
  // The same names can have new endings once the server's phrases arrive.
  const words = typeof I18n !== 'undefined' ? I18n.phrases?.nameEndings : null;
  if (words !== cachedNameEndings) { botNameRes.clear(); cachedNameEndings = words; }
  const key = names.join('\u0000');
  if (!botNameRes.has(key)) {
    if (botNameRes.size > 16) botNameRes.clear();
    const endings = botNameEndings(words);
    botNameRes.set(key, new RegExp(`(?<![@/-])(?<!${WORD_CHAR})(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})${endings ? `(?:${endings})?` : ''}(?!${WORD_CHAR})`, 'gu'));
  }
  return [...text.matchAll(botNameRes.get(key))].map((m) => ({ index: m.index, text: m[0], id: ids.get(m[1]) }));
}
// The bots a message can name: the ones there are, and the Chief by the name the owner gave it (not by its role).
const namedBots = () => [...(chiefName() === CHIEF_ROLE ? [] : [CHIEF_BOT]), ...state.bots].map(({ id, name }) => ({ id, name }));
// The bots a text may link to, by where it stands: in what a bot or the Chief wrote, not in the owner's own message,
// in the project overview (whose rows are links) or in a shared room, and not the bot whose chat it is.
function botsToLink(parent, bots) {
  if (!parent.closest('.chat-thread .bubble:not(.from-me)') || parent.closest('#room-thread')) return [];
  const own = parent.closest('#bot-thread') ? state.botId : parent.closest('#chat-thread') ? Mentions.CHIEF : null;
  return bots.filter((b) => b.id !== own);
}
// The links in a chat text, in order: web addresses (chatLinks) and bot names (botNameLinks), no name inside an address.
function chatLinkParts(text, bots) {
  const web = chatLinks(text);
  const named = bots.length ? botNameLinks(text, bots).filter((b) => !web.some((w) => b.index < w.index + w.text.length && w.index < b.index + b.text.length)) : [];
  return [...web, ...named].sort((x, y) => x.index - y.index);
}
// A tap on a bot's name opens its chat: where the Chief is, the Chief's.
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a.bot-link, a.g-name[data-bot-link]');
  if (!a) return;
  e.preventDefault();
  e.stopPropagation();
  const id = a.dataset.botLink;
  if (id === Mentions.CHIEF) setView('chief');
  else if (botById(id)) setView('bot', id);
}, true);

// A site's icon before each web link in a reply (#530, ADR 086), from botdot (/api/favicon), never from the site: a
// grey globe where botdot keeps none. Only from a server whose `features` name `site-icons`.
const GLOBE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>';
const SITE_LINKS = ':is(.bubble .md, .po-text) a[href^="http"]:not(.file-path):not([data-site-icon])';
// The host botdot is asked for, or null for an address it would refuse (an IP address, a local name).
function linkHost(href) {
  let host;
  try { host = new URL(href).hostname.toLowerCase(); } catch { return null; }
  return host.includes('.') && !/^[\d.]+$|^\[|\.(local|localhost|lan|internal|home\.arpa)$/.test(host) ? host : null;
}
function siteIcons(root) {
  if (!state.features?.includes('site-icons')) return;
  const links = [...(root.matches?.(SITE_LINKS) ? [root] : []), ...root.querySelectorAll(SITE_LINKS)];
  for (const a of links) {
    if (a.closest('code, pre')) continue;
    a.dataset.siteIcon = '';
    const host = linkHost(a.href);
    const icon = document.createElement('span');
    icon.className = 'site-icon';
    if (host) {
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.addEventListener('error', () => { icon.classList.add('globe'); icon.innerHTML = GLOBE_ICON; }, { once: true });
      img.src = `/api/favicon?host=${encodeURIComponent(host)}`;
      icon.append(img);
    } else { icon.classList.add('globe'); icon.innerHTML = GLOBE_ICON; }
    a.prepend(icon);
  }
}
// Covers loaded history, optimistic user messages, and live replies/files alike.
new MutationObserver((changes) => {
  for (const change of changes) for (const node of change.addedNodes) {
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.nodeType === Node.TEXT_NODE ? node.parentElement : null;
    if (!el) continue;
    linkifyChat(el);
    siteIcons(el);
    if (typeof AnswerViews === 'object') AnswerViews.wire(el);
  }
}).observe(document.getElementById('app'), { childList: true, subtree: true });
// A reply's diagrams, wherever a reply, a tile or a skill is drawn: on the page and in its dialog (diagrams.js).
Diagrams.watch(document.getElementById('app'));
Diagrams.watch(document.getElementById('modal'));

// ---------- the reply draft ----------

// A reply as it is written (docs/api.md, "The reply draft"; ADR 042): from a server whose `features` name
// `reply-draft`, a run's stream and a Chief chat's stream send the whole draft so far, and the page draws it in the
// row of the reply that is being written, the bubble its reply will have, in place. Its end takes it away: the
// reply is drawn as it always was. Each draft is drawn whole as it comes (replyDrafts), and a frame redraws only
// its last block (drawDraftMd).
const showsDrafts = () => state.features.includes('reply-draft');
// The draft's bubble, or '' for none. alone: in a stack of its own, as a reply's bubble stands, for a row that has none.
// The top-level elements of a draft: an answer view's fence that is not closed yet waits whole, as "Drawing a view…".
const draftViews = (text) => typeof AnswerViews === 'object' && AnswerViews.has(text);
const draftMd = (text) => `<div class="md">${draftViews(text) ? AnswerViews.parts(text, { done: false }).join('\n') : md(draftSource(text))}</div>`;
const draftHTML = (text, alone = false) => {
  const bubble = text ? `<div class="bubble from-bot draft">${draftMd(text)}</div>` : '';
  return bubble && alone ? `<div class="stack draft-stack">${bubble}</div>` : bubble;
};
// Draw `text` into a draft's .md box. The blocks it drew last time that are still the same stay in the DOM (a
// selection in them is kept); those from the first one that changed on are drawn again. A box drawn from HTML
// (draftHTML, a chat drawn again) is drawn whole once.
function drawDraftMd(box, text) {
  const parts = draftViews(text) ? AnswerViews.parts(text, { done: false }) : mdParts(mdBlocks(draftSource(text)));
  if (!box._parts) { box.innerHTML = ''; box._parts = []; box._sizes = []; }
  let same = 0;
  while (same < box._parts.length && same < parts.length && box._parts[same] === parts[same]) same++;
  for (let n = box._sizes.splice(same).reduce((a, b) => a + b, 0); n > 0; n--) box.lastChild.remove();
  for (const html of parts.slice(same)) {
    const had = box.childNodes.length;
    box.insertAdjacentHTML('beforeend', html);
    box._sizes.push(box.childNodes.length - had);
  }
  box._parts = parts;
}
// The drafts the page holds, by their reply (a run's id, or chief:<chat>): kept so that a chat drawn again keeps
// its draft, and drawn whole as it comes, at the next frame, where at() says: [row, thread], in the row's .stack when
// it has one. Without `at` it is only kept: whose chat draws it itself (a group's, drawGroupDrafts). There is no
// reveal animation (#869): the owner reads what has come, never behind it. The thread stays at its end when the
// owner is near it, and is not moved otherwise.
const replyDrafts = (() => {
  const texts = new Map();
  const where = new Map(); // what waits for the next frame: key -> at
  let frame = 0;
  const draw = (at, text) => {
    const [row, thread] = at?.() || [];
    if (!row?.isConnected) return;
    const near = !thread || thread.scrollHeight - thread.scrollTop - thread.clientHeight < 200;
    const own = $('.draft-stack', row); // the stack put in for it, in a row that had none
    const box = own || $('.stack', row);
    const old = box && $('.draft', box);
    const mdBox = old && $('.md', old);
    if (mdBox && text) drawDraftMd(mdBox, text);
    else if (old && text) old.innerHTML = draftMd(text);
    else if (old) (own || old).remove();
    else if (text) {
      (box || row).insertAdjacentHTML('afterbegin', draftHTML(text, !box));
      const fresh = $('.draft .md', row);
      if (fresh) drawDraftMd(fresh, text); // so that what is the same in the next draft stays in the page
    }
    if (near && thread) thread.scrollTop = thread.scrollHeight;
  };
  const tick = () => {
    frame = 0;
    const due = [...where];
    where.clear();
    for (const [key, at] of due) draw(at, texts.get(key) || '');
  };
  return {
    of: (key) => texts.get(key) || '',
    // Keep `text` as the draft of `key` ('' for none), and draw it where at() says at the next frame.
    say(key, text, at) {
      if (typeof text === 'string' && text) texts.set(key, text); else texts.delete(key);
      if (!at) return;
      where.set(key, at);
      if (!frame) frame = requestAnimationFrame(tick);
    },
    end(key) { texts.delete(key); where.delete(key); },
  };
})();

// ---------- data ----------

// Everything read again, once at a time (#1066): a refresh asked for while one is under way runs once more after it,
// however many asked, and each of them is answered when that one is done, so what they changed is read. Answers can
// no longer land out of order, and one that is older than a later read is dropped (refreshSeq). A read that hangs
// (a connection a sleeping laptop left behind: fetch has no time limit) holds the others back for 30 s at most: then a
// new one starts, and whatever the old one still brings is dropped.
let refreshing = null, refreshAfter = null, refreshSeq = 0, refreshStarted = 0;
const REFRESH_HANGS = 30_000;
function refresh() {
  if (refreshing && Date.now() - refreshStarted < REFRESH_HANGS) {
    if (!refreshAfter) { let done; refreshAfter = { promise: new Promise((r) => { done = r; }), done }; }
    return refreshAfter.promise;
  }
  const waited = refreshAfter;
  refreshAfter = null;
  refreshStarted = Date.now();
  const now = readAll().finally(() => {
    if (refreshing !== now) return; // it hung, and a newer one took its place
    refreshing = null;
    if (refreshAfter) refresh(); // the one asked for meanwhile
  });
  refreshing = now;
  if (waited) now.then(waited.done);
  return now;
}

// The /settings boot.js asked for beside the rest (#1103): the first refresh uses it, once.
function takeBootSettings() {
  const read = state.bootSettings;
  state.bootSettings = null;
  return read;
}

// Activity includes the bots' own chats. Only group turns belong exclusively to Activity (ADR 018).
async function readRunHistory() {
  const limit = 200;
  // The list of features may still be unknown on the first refresh.
  const includeGroups = !state.features.length || state.features.includes('groups');
  const withGroups = includeGroups && await api(`/runs?groups&limit=${limit}`).catch(() => null);
  if (!Array.isArray(withGroups)) return { runs: await api(`/runs?limit=${limit}`), activity: [] };
  const runs = withGroups.filter((r) => !r.groupId);
  const activity = withGroups.filter((r) => r.groupId);
  // A full page can push older direct replies out. Fetch only the missing runs in the bots' own chats.
  if (withGroups.length === limit && activity.length) {
    const before = runs.length ? `&before=${encodeURIComponent(runs.at(-1).id)}` : '';
    const older = await api(`/runs?limit=${limit - runs.length}${before}`);
    runs.push(...older);
  }
  return { runs, activity };
}

async function readAll() {
  const seq = ++refreshSeq;
  const latest = () => seq === refreshSeq;
  state.refreshedAt = Date.now();
  fresh.check();
  try {
    const skillLib = loadSkillLib(); // for mentions
    loadMentionPages(); // for mentions of pages (#473)
    loadMentionProjects(); // and of projects (#700)
    // A slow group list must not block Home. Publish each answer only while this
    // refresh is current, including when another refresh took over after a timeout.
    loadGroups(latest).then(groups => {
      if (!latest()) return;
      const changed = JSON.stringify(groups) !== JSON.stringify(state.groups);
      state.groups = groups;
      if (state.botsKnown && (changed || state.view === 'group')) {
        render();
        if (state.view === 'group') syncRead();
      }
    });
    // The computers' state comes on its own (#1107): a slow docker never holds the list back.
    const computersRead = api('/computers').catch(() => null);
    const t0 = Date.now(); // when the Chief's read began: the first after coming back settles the catch-up line (catch-up.js)
    const [bots, { runs, activity }, chief, cfg] = await Promise.all([api('/bots'), readRunHistory(), api('/chief'), takeBootSettings() || api('/settings').catch(() => null)]);
    // The first time, the chats are drawn without waiting for it (#1103), and again when it comes: a skill named in
    // a message is then drawn as a mention.
    if (!state.skillLib && skillLib) skillLib.then(() => { if (latest() && state.skillLib) render(); });
    if (!latest()) return; // a read that hung, and a newer one began
    Object.assign(state, { bots, botsKnown: true, runs, activity, chats: chief.chats, chiefBusy: chief.busy, chiefUnread: Unread.count(chief), catchUpLine: chief.catchUp || null });
    if (typeof catchUp !== 'undefined') catchUp.settle(chief.catchUp, t0);
    if (takeChiefName(chief.chief?.name)) drawChiefName();
    if (state.view === 'group' && state.groupId) loadGroupChat(state.groupId);
    // The lines: those of runs and replies that are still going on stay, the rest go. A run's is its working line
    // from a server that has one (opening-line.js ofRun).
    openingLines.sync([
      ...runs.filter((r) => r.status === 'running').map((r) => ({ chat: `bot:${r.botId}`, runId: r.id, text: OpeningLine.ofRun(r, state.features) })),
      ...(chief.busy ? chief.chats.map((c) => ({ chat: `chief:${c.id}`, text: c.openingLine })) : []),
    ]);
    // The Chief replies nowhere: no working line is left over. A reply this page follows ends with its stream:
    // this answer may be older than its start.
    if (!chief.busy) for (const id of [...chiefTurns.keys()]) if (!(state.chatStream && id === state.chatId)) chiefTurns.delete(id);
    // They could not be asked at the start: once known, the projects are loaded and the rail drawn as at the start.
    if (!state.features.length) loadFeatures().then(() => { if (state.features.length && typeof Company !== 'undefined') state.companyRead = Company.init() || state.companyRead; syncRead(); });
    // Counts that were fetched before this page said it shows the chat: ask the server again, now.
    if (report.shown() && Unread.count(unreadKnown(report.shown()))) report.again();
    for (const b of state.bots) Figure.saw(b.id, b.state); // a tile moves once when its bot's state changes
    redrawMarks();
    showJobApprovals();
    // Read after the rest: an answer that comes after a later refresh began is older than that one's, and is dropped.
    api(MEMORY_WAITS).then((p) => { if (!latest()) return; state.memPending = p; showNeeds(); }).catch(() => {});
    api('/asks?vault-switch=1&vault-remove=1&vault-save=1&vault-file=1&override=1&chief-action=1&room-tool=1&room-post=1&computer-step=1&connect-app=1&update=1').then((a) => { if (!latest()) return; state.asks = a; showNeeds(); }).catch(() => {});
    api('/dashboard?quiet').then((d) => { if (!latest()) return; state.dash = d; renderContacts(); showNeeds(); if (state.view === 'dashboard') renderDashboard(); }).catch(() => {});
    if (cfg) Object.assign(state, { settings: cfg.settings, models: cfg.models, efforts: cfg.efforts, catalog: cfg.catalog, providers: cfg.providers, languages: cfg.languages });
    if (state.view === 'bot' && state.botId) { loadInbox(state.botId); loadWatches(state.botId); readOwnRuns(state.botId); }
    render();
    computersRead.then((c) => {
      if (!c || !latest() || JSON.stringify(c) === JSON.stringify(state.computers || {})) return;
      state.computers = c;
      render();
    });
  } catch (e) {
    // No toast from the background: while botdot is away the standing line says it (setAway), once.
    console.warn(e.message);
  }
}

function render() {
  renderContacts();
  if (state.view === 'chief') renderChief();
  if (state.view === 'dashboard') renderDashboard();
  if (state.view === 'bot') renderBotChat();
  if (state.view === 'group') renderGroupChat();
  if (state.view === 'rooms') renderRooms();
  if (panelPage() === 'groupsettings') renderGroupSettings();
  if (panelPage() === 'botsettings') renderBotSettings();
  if (panelPage() === 'botjobs') renderBotJobs();
  if (panelPage() === 'chiefsettings') renderChiefSettings(); else delete $('#view-chiefsettings').dataset.always; // its Always approved is asked again when they open
  drawPanelHead();
  if (state.view === 'runs') renderRuns();
  if (state.view === 'vault' && !$('#view-vault').dataset.ready) renderVault(); // not on every refresh: it would wipe the forms
  if (state.view === 'skills') renderSkills();
  if (state.view === 'pages') Pages.renderAll();
  if (state.view === 'connectors') renderConnectors();
  if (state.view === 'settings') renderSettings();
  if (state.view === 'setup') renderSetup();
  // A bot's chat docked on the Projects screen (dock.js, #691) leaves the screen under it.
  if (typeof Company !== 'undefined') { if (state.view === 'company' || (typeof Dock !== 'undefined' && Dock.docked())) Company.render(); else Company.drawSide(); }
  if (typeof Dock !== 'undefined') Dock.draw();
  placeStatusLines();
  showNeeds();
  markMore();
}

// The running tasks, shown beside Activity on Settings (settings.js). The Settings button itself carries no number.
const runningTasks = () => activityRuns().filter((r) => r.status === 'running').length;
const tasksRunning = (n) => trn(n, '{n} task running', '{n} tasks running');
// The Settings button: marked while one of its pages is open.
function markMore() {
  $('#more-btn').classList.toggle('here', ['runs', 'skills', 'pages', 'connectors', 'vault', 'storage', 'settings', 'setup'].includes(state.view));
  // The logo's dot pulses while the Chief or a bot is working.
  $('#brand').classList.toggle('busy', !!state.chiefBusy || state.bots.some((b) => b.running));
  const ca = $('#chief-avatar');
  if (ca && ca.dataset.busy !== String(!!state.chiefBusy)) { ca.dataset.busy = String(!!state.chiefBusy); ca.innerHTML = chiefFigure('sm'); }
}


function renderStatus() {
  if (!state.status?.claudeBin) toast(tr('Claude Code CLI not found. Bots cannot run.'), true);
}

// Views: chief | bot (with state.botId) | group (with state.groupId, groups.js) | rooms (with state.roomId, rooms.js) | home (from 1001 px, home.js) | runs | skills | vault | storage | settings | setup | connectors | dashboard | needs.
// A bot's settings, its jobs and the Chief's settings are no views: they are drawn in the panel beside
// the chat (panel.js). setView still takes their names, botsettings, botjobs and chiefsettings, and the
// address keeps them. A group's panel is groupsettings.
const BOT_NAMES = ['bot', 'botsettings', 'botjobs']; // the names that come with a bot's id
const GROUP_NAMES = ['group', 'groupsettings']; // and those that come with a group's
const CHAT_VIEWS = ['bot', 'chief', 'group']; // the views that are a chat, with the panel beside them
const PHONE = '(max-width: 479px)'; // the style's phone width, where the list of bots and a view take turns
const CHAT_OVER = '(max-width: 1000px)'; // below a wide window: a project's chat is full screen, with no list beside it (dock.js)
const panelPage = () => Panel.page(state.view, state.panel);
let covered = false; // the panel is over the chat, as last seen
let placedChat = null; // the chat show() last put on screen ('group:<id>', chatInView), null for any other view
function setView(v, sub) {
  if (v === 'home' && !isWide()) v = 'dashboard'; // Home is the main panel's page beside the list; narrower, the Board's own page is its place
  if (v === 'needs' && isWide()) v = 'home'; // in a wide window Needs you is the top of Home: what led to its page leads there
  if (BOT_NAMES.includes(v) && sub) state.botId = sub;
  if (GROUP_NAMES.includes(v) && sub) state.groupId = sub;
  state.openProviderSettings = v === 'settings' && sub === 'models';
  if (v === 'rooms') state.roomId = sub || null; // a room, or the list of rooms (rooms.js)
  // Asked for by name, the panel is drawn fresh from what is saved.
  show(Panel.next(state, { view: v, covered: panelCovers() }), Panel.NAMES.includes(v));
}
// The panel's own controls: 'toggle' (the figure and name in a chat), 'close' and 'back'.
// A file open in the chat's row hides the panel (viewer.js): the figure and name then bring the open panel in front
// instead of closing what cannot be seen.
function setPanel(what) {
  if (what === 'toggle' && panelPage() && typeof DocViewer !== 'undefined' && DocViewer.coversPanel()) return DocViewer.inFront(true);
  show(Panel.next(state, { panel: what }));
}
// The bot, or the group, of the open chat is gone: the Chief's chat, without the panel.
function leaveBot() { show(Panel.next(state, { gone: true })); }
// over: the view is a chat that came over the project's screen or the list, below a wide window (#1507). It gets an
// entry of its own in the history, so the browser's Back leaves it as the chat's own Back does (backFromChat).
function writeHash(over = false) {
  if (unstepping) return; // written once the step is gone (stepGone)
  const v = state.view;
  // A view that is no chat leaves the chat's step by going back over it, so no entry is left that Back only
  // changes the address of; the view's address is written on the entry before it (stepGone).
  if (!CHAT_VIEWS.includes(v) && history.state?.over) { dropStep(); return; }
  const id = v === 'runs' ? state.selectedRun : v === 'chief' ? state.chatId : v === 'bot' ? state.botId : v === 'group' ? state.groupId : v === 'rooms' ? state.roomId : null;
  // The phone keeps a chat behind Home. Reloading there must not open the question the owner just left.
  if (v === 'chief' && (state.hash === '' || firstQuestionOpen()) && !inFrontView()) {
    state.hash = '';
    if (location.hash) history.replaceState(history.state, '', location.pathname + location.search);
    return;
  }
  state.hash = `#${Panel.name(v, state.panel)}${id ? '/' + id : ''}`; // what the address says now: no route of its own (boot.js)
  if (over && !history.state?.over) { history.pushState({ over: true }, '', state.hash); stepLength = history.length; }
  else history.replaceState(history.state, '', state.hash);
  onStep = !!history.state?.over;
}
function firstQuestionOpen() {
  return state.view === 'chief' && !!state.chatId && state.questionChat?.id === state.chatId;
}
// A chat's step being gone back over without leaving anything (dropStep): its popstate only writes the address.
let unstepping = false;
let onStep = false; // the entry shown is a chat's step (writeHash)
let stepLength = 0; // the history's length once the step was made: an address typed since adds an entry
function dropStep() {
  unstepping = true;
  history.back();
}
// The popstate of dropStep (boot.js): true when it was that one, after writing the address of what is on screen.
function stepGone() {
  if (!unstepping) return false;
  unstepping = false;
  onStep = false;
  writeHash();
  return true;
}
// The popstate of the browser's Back (boot.js): true when it left a chat's step, so the chat is left too. An address
// typed or pasted while the step is shown fires one too, as a new entry after it: that is the address's own route.
function leftStep(e) {
  // Returning to the addressless Home under the first question can increase history.length in Chromium.
  const home = !location.hash && firstQuestionOpen();
  const left = onStep && !e.state?.over && (home || history.length === stepLength);
  onStep = !!e.state?.over;
  return left;
}
// The catch-up line (catch-up.js) ends when the view IN FRONT of the owner is what it points to, or the Chief's chat. Asked after every show(), not only when
// the view changes: from one bot's chat to another's the view stays 'bot', and `state.botId` already names the one opened (setView). Asked of what is in
// front (inFrontView), once the caller is done: a phone's cold start shows the Chief's chat and, the same turn, the list over it (boot.js), and the
// owner has seen only the list.
function endCatchUp(v) {
  if (typeof catchUp !== 'undefined' && catchUp.open(state.catchUpLine, v, state.botId)) renderContacts();
}
// The view in front of the owner: none while a phone shows the list (the view that was open stays in `state.view` behind it).
const inFrontView = () => (matchMedia(PHONE).matches && !$('#app').classList.contains('in-main') ? null : state.view);
function show({ view: v, panel, via }, fresh = false) {
  if (v !== 'bot') for (const es of state.botStreams.splice(0)) es.close();
  if (v !== 'group') followGroupDrafts(null); // a group that is left follows no turn's draft (groups.js)
  const changed = state.view !== v;
  const from = state.view;
  const phone = matchMedia(PHONE).matches, inMain = $('#app').classList.contains('in-main');
  // Needs you goes back, after its last card, to where it was opened from (needs-return.js).
  if (changed && v === 'needs') state.cameFrom = NeedsReturn.from(state, matchMedia(PHONE).matches && !$('#app').classList.contains('in-main'));
  const was = panelPage();
  state.view = v;
  keepBoardQuestionFor(v === 'bot' ? state.botId : null);
  const question = state.jump?.boardQuestion ? state.jump : null;
  state.panel = panel;
  state.via = via; // the jobs came from the settings: Back returns there
  // A page opened from Setup goes back to Setup; any other way in, to Settings. Moving between them keeps it.
  if (changed && SUB_PAGES.includes(v) && !SUB_PAGES.includes(from)) {
    state.subFrom = from === 'setup' ? 'setup' : 'settings';
    $$('.sub-back').forEach((b) => (b.innerHTML = subBackLabel())); // pages kept from an earlier visit
  }
  const now = panelPage();
  if (changed && v === 'connectors') delete $('#view-connectors').dataset.ready; // fresh data each visit
  if (changed && v === 'vault') delete $('#view-vault').dataset.ready;
  if (changed && v === 'storage' && typeof StoragePage !== 'undefined') queueMicrotask(() => StoragePage.open()); // fresh each visit (storage.js)
  if (changed && (v === 'dashboard' || v === 'home')) loadDash();
  if (changed && v === 'setup') {
    delete $('#view-setup').dataset.ready;
    state.setup = state.bootSetup || null; // use the first checklist once, then ask again on each visit
    state.bootSetup = null;
  }
  if (v === 'settings' && (state.openProviderSettings || (changed && !advanced()))) $('#view-settings').replaceChildren();
  if (changed) { needsDone.clear(); needsOpen.clear(); $$('#view-needs, #home-panel').forEach((el) => { el.dataset.sig = ''; }); stayOnNeeds(); }
  if (changed && v === 'home') renderHome(); // at once: its frame and Needs you wait for no Board refresh, which fills the tiles in
  if (changed && v === 'group') loadGroupChat(state.groupId); // what was said there while another view was open
  if (changed && from === 'dashboard') Motion.leave($('#view-dashboard'), 'm-board-out'); // towards its key
  $$('.view').forEach((el) => el.classList.toggle('hidden', el.id !== `view-${v}`));
  if (changed && v === 'dashboard') boardIn();
  if (changed) { const page = $(`#view-${v}.page`); if (page) page.scrollTop = 0; } // open pages at the top
  // The panel: beside the chat, or over it where the column is too narrow for both (the style decides).
  $('#chat-row').classList.toggle('hidden', !CHAT_VIEWS.includes(v));
  $('#chat-row').classList.toggle('with-panel', !!now);
  $('#panel').classList.toggle('hidden', !now);
  // A panel just asked for is in front of an open file, which waits; a closed one gives the file its place back (viewer.js).
  if (typeof DocViewer !== 'undefined' && (now ? fresh || now !== was : true)) DocViewer.inFront(!!now);
  $$('.panel-page').forEach((el) => el.classList.toggle('hidden', el.id !== `view-${now}`));
  if (now && (fresh || now !== was)) {
    const page = $(`#view-${now}`);
    delete page.dataset.ready; // fresh from what is saved each time it opens
    delete page.dataset.bot;
    page.scrollTop = 0;
  }
  $$('.nav-btn[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  // A chat over the list (phones) or over the project's screen (below a wide window, where the project has no list
  // beside it) is a step the browser's Back leaves (#1507).
  const over = CHAT_VIEWS.includes(v) && (onProjectScreen() && matchMedia(CHAT_OVER).matches ? !CHAT_VIEWS.includes(from) : phone && !inMain);
  // Phones: show the conversation instead of the list, coming in over it from the right.
  if (phone && !inMain) { Motion.leave($('.sidebar'), 'm-recede'); Motion.play($('.main'), 'm-push'); }
  $('#app').classList.add('in-main');
  writeHash(over);
  render();
  const hid = covered;
  covered = panelCovers();
  const again = !changed && !!placedChat && chatInView() === placedChat;
  placedChat = CHAT_VIEWS.includes(v) ? chatInView() : null;
  sayPresent();
  syncRead();
  if (placesThread({ panelOnly: !changed && was !== now, again, hid, covered })) {
    requestAnimationFrame(() => { if (!question || state.jump === question) threadToEnd(); });
  }
  // What the catch-up line pointed to is open and in front: asked once what follows this show() has run (catch-up.js).
  queueMicrotask(() => endCatchUp(inFrontView()));
}
// Whether show() takes the chat to its "New" line, or to its latest message. A chat that comes on screen does; a
// thread drawn while hidden (phones, or under the panel) has no height yet, and does once visible. A panel that opens
// or closes beside the chat leaves it where it is, and so does the chat that is open already, opened again from its
// key or a notification: its line, kept while it stays open, is often far up by then.
const placesThread = ({ panelOnly, again, hid, covered }) => (!panelOnly && !again) || (hid && !covered);
const viewThread = () => (state.view === 'chief' ? $('#chat-thread') : state.view === 'bot' ? $('#bot-thread') : state.view === 'group' ? $('#group-thread') : state.view === 'rooms' ? $('#room-thread') : null);
function threadToEnd() {
  const t = viewThread();
  if (t && !scrollToNew(t, true)) t.scrollTop = t.scrollHeight;
}
// A button that would open the chat already open takes the owner to its newest message and its box (a project update's
// "Reply", project-update.js): setView would draw the same chat again, and nothing would seem to happen.
function replyHere() {
  const t = viewThread();
  if (t) t.scrollTop = t.scrollHeight;
  $('form.composer textarea', chatView())?.focus();
}

// The panel's head: back where the panel covers the chat or shows the jobs, close where it is beside the chat.
function drawPanelHead() {
  const page = panelPage();
  if (!page) return;
  const bot = state.view === 'bot' ? botById(state.botId) : null;
  const fromSettings = state.panel === 'jobs' && state.via;
  const to = fromSettings ? tr('Settings') : bot ? bot.name : state.view === 'group' ? groupById(state.groupId)?.name || tr('Group') : chiefTitle();
  const panel = $('#panel');
  panel.dataset.kind = fromSettings ? 'jobs' : 'settings'; // the style shows Back beside the chat for 'jobs'
  const back = $('#panel-back');
  if (back.dataset.to !== to) { back.dataset.to = to; back.innerHTML = `${ICON.back} ${esc(to)}`; }
  back.onclick = () => setPanel('back');
  $('#panel-close').onclick = () => setPanel('close');
}

// The Board grows out of its key, the keypad's line or a phone's, wherever it can be seen beside it.
function boardIn() {
  const view = $('#view-dashboard');
  const key = $$('[data-board]').find((b) => b.offsetParent)?.getBoundingClientRect();
  const r = view.getBoundingClientRect();
  if (key?.width && r.width) view.style.setProperty('--m-origin', `${key.left + key.width / 2 - r.left}px ${key.top + key.height / 2 - r.top}px`);
  Motion.play(view, 'm-board-in');
}

// The Projects screen is up: a chat there leaves to the project, as it has no list (#1507).
const onProjectScreen = () => typeof Company !== 'undefined' && (state.features || []).includes('company') && Company.place() === 'company';
// A chat's Back (#1507): the step the chat opened as (writeHash), else straight out of it. Going back that step runs
// leaveChat (boot.js, popstate), so the chat's Back and the browser's do the same.
function backFromChat() {
  if (history.state?.over) history.back();
  else leaveChat();
}
// Out of the chat: on the Projects screen to the project (the chat may have opened there in any way: its head, a
// link, a typed or reloaded address), else to the list.
function leaveChat() {
  if (onProjectScreen()) setView('company');
  else showList();
}

// Phones: back to the contact list, the conversation going off to the right. A chat's step goes with the chat
// (#1507), also when the list comes back another way than Back (Home, Needs you, the page's start).
function showList() {
  if (history.state?.over) dropStep();
  if (matchMedia(PHONE).matches && $('#app').classList.contains('in-main')) { Motion.leave($('.main'), 'm-push-out'); Motion.play($('.sidebar'), 'm-return'); }
  $('#app').classList.remove('in-main');
  if (firstQuestionOpen()) writeHash();
  syncRead();
}

const ICON = {
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  copy: COPY_ICON,
  refresh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  copied: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  send: '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  clip: '<svg viewBox="0 0 24 24"><path d="M20.5 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.6 8.6a1.8 1.8 0 0 1-2.5-2.5l7.9-7.9"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/></svg>',
  compose: '<svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  screen: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z" fill="currentColor" stroke="none"/></svg>',
  watch: '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};
const BACK_BTN = `<button class="icon-btn back-btn" data-back aria-label="${tr('Back')}">${ICON.back}</button>`;
const PAGE_BACK = `<button class="btn sm page-back" data-back>${ICON.back} ${tr('Back')}</button>`;
// Activity, Skills, Pages, Connectors, Vault and Storage: back to where they were opened from, Setup or else Settings.
const SUB_PAGES = ['runs', 'skills', 'pages', 'connectors', 'vault', 'storage'];
const subBackLabel = () => `${ICON.back} ${state.subFrom === 'setup' ? tr('Setup') : tr('Settings')}`;
const subBack = () => `<button class="btn sm sub-back" data-sub-back>${subBackLabel()}</button>`;

// "18:32" today, "Mon" this week, "Sep 21" otherwise.
function shortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(I18n.locale, { hour: '2-digit', minute: '2-digit' });
  if (Math.abs(now - d) < 6 * 864e5) return d.toLocaleDateString(I18n.locale, { weekday: 'short' }); // ahead too: a job's next run
  return d.toLocaleDateString(I18n.locale, { month: 'short', day: 'numeric' });
}

// When a message in a chat was sent: "18:32" today, "21 Sep, 18:32" before.
function msgTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const time = d.toLocaleTimeString(I18n.locale, { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(I18n.locale, { day: 'numeric', month: 'short' })}, ${time}`;
}

const plain = (t) => String(typeof AnswerViews === 'object' ? AnswerViews.alt(String(t || '')) : t || '').replace(/[#*_`>|\[\]()-]+/g, ' ').replace(/\s+/g, ' ').trim();
