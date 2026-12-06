// The Company (#669, lib/company.js, ADR 110): /api/company…. The owner sets it up and runs it; the Chief's tools may
// read it and change its teams, objectives and to-do (server.js CHIEF_ROUTES), never start, delete or reset it.
// Several projects (#689, ADR 120): every route takes `?project=<id>`; without it, the first project, as older apps
// had their one company. GET /api/company/list answers them all.
const { NEXT, send, readBody } = require('./http');
const B = require('../bots');
const feed = require('../events');
const companyLib = require('../company');
const chiefHelp = require('../company-chief');
const teamLib = require('../company-team');
const calendarLib = require('../project-calendar');
const P = require('../projects');
const cardsLib = require('../project-cards');
const { objectiveAsk } = require('../tile-change');
const { tr } = require('../i18n');

// The feed's events: `project`, the project that changed as GET answers it (null once deleted), for apps with
// `projects-many`; and `company`, the first project, for older apps, sent when the first one changed or another
// became the first. Each change also keeps the teams' chats in step with the teams of every project (#697).
let firstId = null;
const changed = ({ id, company }) => {
  feed.emit('project', { id, project: view(company) });
  const first = store.read();
  if (id === firstId || first?.id !== firstId || first?.id === id) feed.emit('company', { company: view(first) });
  firstId = first?.id || null;
};
const store = companyLib.create({ emit: ({ id, company }) => { B.syncTeamChats(); changed({ id, company }); } });
// The cards on each project's board (#775): a change to one is a change to its project, as the apps draw them.
const cards = cardsLib.create({ emit: ({ project }) => { const c = store.list().find((x) => x.id === project); if (c) changed({ id: project, company: c }); } });
firstId = store.id();
const known = (id) => !!B.bots.get(id);
// The Chief's help with the setup (#670): made when first asked, as it reaches for Claude Code and the Chief's folder.
let helper = null;
// The project a request names (`?project=`), or the first: null when it names one that is not there.
const projectOf = (url) => {
  const pid = url.searchParams.get('project');
  if (!pid) return store;
  return store.list().some((c) => c.id === pid) ? store.of(pid) : null;
};
const help = () => helper || (helper = chiefHelp.create({ ask: require('../dresser').askClaude, workdir: require('../chief').WORKDIR }));
const reading = new Map(); // company id -> its read under way, so a second window waits for the same one

// Stop at a check-in: every job of the company's bots is switched off, as the owner switches one off. How many.
function pauseJobs(c) {
  let n = 0;
  for (const id of require('../company').membersOf(c)) {
    const bot = B.bots.get(id);
    const on = (bot?.jobs || []).filter((j) => j.enabled);
    if (!on.length) continue;
    B.bots.update(id, { ...bot, jobs: bot.jobs.map((j) => ({ ...j, enabled: false })) }, { by: 'you' });
    n += on.length;
  }
  return n;
}

// The jobs that serve project `pid` (#1512), deleted with it, of every bot: the bots keep their other jobs. Returns
// [{ bot, job }] by name, for the note to the owner.
function dropProjectJobs(pid) {
  const gone = [];
  for (const bot of B.bots.list()) {
    const mine = (bot.jobs || []).filter((j) => j.project === pid);
    if (!mine.length) continue;
    B.bots.update(bot.id, { jobs: bot.jobs.filter((j) => j.project !== pid) }, { by: 'you' });
    for (const j of mine) gone.push({ bot: bot.name, job: j.name });
  }
  return gone;
}

// A turn of the Chief about a project, in that project's own Chief chat (chief.projectChat), never in the chat the
// owner used last: botdot's words, never the owner's.
function tellChief(prompt, c) {
  try {
    const chief = require('../chief');
    chief.tell({ chatId: c?.id ? chief.projectChat(c.id, c.name || c.start) : null, prompt: `botdot writes this, not the user: nobody typed it. ${prompt}`, title: 'Project' });
  } catch (e) { console.error(`[company] ${e.message}`); }
}

// The projects botdot starts work for: not the archived ones (#701), which wait as they were until unarchived.
const live = () => store.list().filter((c) => !c.archived);

// Each Monday (or the first look after it) the Chief drafts the week's plan of each running project, once a week.
function draftPlan(at = new Date()) {
  let asked = false;
  for (const c of live()) {
    const one = store.of(c.id);
    const week = one.planDue(undefined, at);
    if (!week) continue;
    one.planAsked(week);
    // Tied to the objectives only when it has some (#1085); always to a team, as planDue asks for one.
    const tied = `one item per thing to get done, up to ${companyLib.MAX.plan}, each tied to ${c.objectives.length
      ? 'one of the objectives and to the team that does it by their ids, the ones that move the objectives most;'
      : 'the team that does it by its id, the ones that move the project\'s goal most;'}`;
    tellChief(`It is a new week (from ${week}) for the project ${about(c)}. Draft this week's plan with set_company_plan: ${tied} keep an item of the plan there is that is not done yet (such as the first test). Say in one line that the plan waits for the user's Approve in Projects.`, c);
    asked = true;
  }
  return asked;
}
// A project as the Chief is told of it: its name and the id its tools take.
const about = (c) => `${JSON.stringify(c.name || c.start)} (project: "${c.id}")`;
// ---------- the leads (#696) ----------
// What botdot starts a lead with, in botdot's words (never the owner's). A team's name is the owner's text: on one line.
const teamName = (t) => JSON.stringify(String(t.name).replace(/\s+/g, ' ').slice(0, 60));
const projectName = (c) => JSON.stringify(String(c.name || c.start).replace(/\s+/g, ' ').slice(0, 60));
const planPrompt = (c, t, items) => `The owner approved this week's plan of the project ${projectName(c)}. Your team ${teamName(t)} does these items: ${items.map((x, i) => `${i + 1}. ${x.text}`).join(' ')} Lead them: hand each member its part with message_bot (priority: true), do your own part, and say in a few lines who does what.`;

// Each team's lead started on its items of the approved plan (#696), each start that was taken kept (#1082): one
// refused ('full' or 'failed') is tried again at the next look, as a report is.
function startPlan(c, one, teams) {
  for (const { team: t, items } of teams) {
    const said = B.startForProject(t.lead, { key: `plan:${t.id}:${c.plan.week || ''}`, prompt: planPrompt(c, t, items) });
    if (said !== 'full' && said !== 'failed') one.planStarted(t.id);
  }
}

// Retry starts of the approved plan. Automatic reports and preference questions are replaced by project updates.
function leads(at = new Date()) {
  for (const c of live()) {
    const one = store.of(c.id);
    const left = one.planToStart(undefined, at);
    if (left.length) startPlan(c, one, left);
  }
}
// Retry approved plan work after team changes. "off" leaves retries to the regular look (the tests).
const LEAD_DELAY = process.env.BOT_DOT_LEAD_DELAY_MS === 'off' ? null : Number(process.env.BOT_DOT_LEAD_DELAY_MS ?? 60_000);
let leadTimer = null;
function leadsSoon() {
  if (LEAD_DELAY == null || !Number.isFinite(LEAD_DELAY)) return;
  clearTimeout(leadTimer);
  leadTimer = setTimeout(() => { try { leads(); } catch (e) { console.error(`[company] ${e.message}`); } }, LEAD_DELAY);
  leadTimer.unref?.();
}
// The owner's dated items for a bot start it on their day (ADR 190): each once for its due day, a repeat's next one
// on its own day. The bot gets the item as the owner's message, as when it was added for today.
// Not in the owner's quiet hours: Friday's item starts on Friday morning, not at midnight. One due earlier is
// started only from the day before (a restart over night), so an old list does not start at once.
function startDueTodos(at = new Date()) {
  if (require('../reporting').inQuietHours(at, B.settings.get().quietHours)) return;
  const day = companyLib.today(at);
  const yesterday = companyLib.today(new Date(at.getTime() - 86_400_000));
  for (const c of live()) {
    const one = store.of(c.id);
    for (const t of one.todosToStart(day)) {
      const bot = B.bots.get(t.bot);
      if (!bot || t.due < yesterday) continue;
      // A text the Chief or a bot changed is not the owner's words (ADR 278), though the owner's day starts it.
      B.askBot(bot, { prompt: t.text, text: t.text, attachments: [], by: 'you', chat: true, ...(t.textBy ? { othersWords: true } : {}) });
      one.todoStarted(t.id);
    }
  }
}
setInterval(() => {
  try { startDueTodos(); } catch (e) { console.error(`[company] ${e.message}`); }
  try { draftPlan(); } catch (e) { console.error(`[company] ${e.message}`); }
  try { leads(); } catch (e) { console.error(`[company] ${e.message}`); }
}, Number(process.env.BOT_DOT_COMPANY_EVERY_MS) || 15 * 60_000).unref();

// Objectives that update themselves (#699, ADR 121): each source that is due is read by a run of the Chief's own
// (chief.js readSource), one at a time; its number becomes the objective's `current`. The first failure since the
// source last worked is said once, as botdot's line in the project's Chief chat; later ones only show on the goal card.
let readingSources = false;
async function readSources(at = new Date()) {
  if (readingSources) return;
  readingSources = true;
  try {
    for (const c of live()) {
      const one = store.of(c.id);
      for (const o of one.sourcesDue(at)) {
        const chief = require('../chief');
        const got = await chief.readSource({ app: o.source.app, what: o.source.what, objective: o.name, project: c.name || c.start });
        if (!got) return; // another run of the Chief's is at work: the next round
        const now = one.read()?.objectives.find((x) => x.id === o.id);
        if (!now?.source || now.source.app !== o.source.app || now.source.what !== o.source.what) continue; // changed meanwhile
        const { told } = one.sourceRead(o.id, got);
        if (told) chief.post(`"${o.name}" in ${c.name || c.start} could not update from ${B.appName(o.source.app)}: ${got.error}. botdot tries again ${o.source.every === 'weekly' ? 'next week' : 'tomorrow'}.`, chief.projectChat(c.id, c.name || c.start));
      }
    }
  } finally { readingSources = false; }
}
const sourcesSoon = () => setTimeout(() => readSources().catch((e) => console.error(`[company] ${e.message}`)), 0).unref?.();
setInterval(sourcesSoon, Number(process.env.BOT_DOT_SOURCES_EVERY_MS) || 5 * 60_000).unref();

// The morning standup (#698, lib/company-standup.js): each lead's three lines, then one Chief message.
const quietHours = () => B.settings.get().quietHours;
// A lead's report moves the goals it plainly reached (ADR 191, lib/company-goals.js), said in one line in the
// project's Chief chat. After the report is kept; nothing waits for it.
// teamName: the team named by a lead of several teams (ADR 199); postReport already checked it.
function goalsFromReport(projectId, botId, text, teamName) {
  const one = store.of(projectId);
  const c = one.read();
  const want = typeof teamName === 'string' ? teamName.trim().toLowerCase() : '';
  const led = (c?.teams || []).filter((t) => t.lead === botId);
  const team = want ? led.find((t) => t.id.toLowerCase() === want || t.name.toLowerCase() === want) : led[0];
  if (!team || c.phase !== 'running') return Promise.resolve(null);
  return require('../company-goals').fromReport({
    one, team, report: text,
    ask: (prompt, opts) => require('../dresser').askClaude(prompt, opts),
    post: (line) => { try { const chief = require('../chief'); chief.post(line, chief.projectChat(c.id, c.name || c.start)); } catch (e) { console.error(`[company] ${e.message}`); } },
    language: B.settings.get().language,
  }).catch((e) => { console.error(`[goals] ${e.message}`); return null; });
}
// The same recorded snapshot supplies both the overview and consolidated updates.
function snapshotOf(c, forUpdate = false) {
  const chief = require('../chief');
  const chatId = chief.projectChatOf(c.id);
  const ids = [...new Set([...companyLib.membersOf(c), ...(c.lead ? [c.lead] : [])])];
  const chat = chatId ? chief.readChat(chatId) : null;
  const excluded = forUpdate && chat ? require('../look').leftOutIn(chat, B.leftOut) : new Set();
  const hide = (q) => (B.leftOut(q.runId) ? { ...q, text: tr(B.settings.get().language, 'A question waits in this chat.') } : q);
  const question = (q) => (forUpdate && q ? { ...hide(q), ...(q.open ? { open: q.open.map(hide) } : {}) } : q);
  const snapshot = require('../project-overview').overview(c, {
    bots: ids.map((id) => B.bots.get(id)).filter(Boolean),
    runs: [...ids.flatMap((botId) => B.listRuns({ botId, groups: true, limit: 30 })), ...B.listRuns({ status: 'running', groups: true, limit: Infinity })].filter((r) => !forUpdate || !B.leftOut(r)),
    groups: B.groups.list().filter((g) => (c.teams || []).some((t) => t.id === g.team)).map((g) => ({ ...g, asks: question(B.groupChat.asksOf(g.id)) })), asks: new Map([...B.asksByBot()].map(([id, q]) => [id, question(q)])),
    line: (id) => B.workingLineOf(id) || B.openingLineOf(id),
    chief: chatId ? { chatId, name: chief.named().name, messages: (chat?.messages || []).filter((m, i) => !excluded.has(i)), indexes: (chat?.messages || []).map((m, i) => i).filter((i) => !excluded.has(i)), busy: chief.isBusy(chatId), line: chief.openingLineOf(chatId) } : null,
  });
  const last = chat?.messages.map((m, i) => ({ m, i })).filter(({ m }) => !m.projectUpdate).at(-1);
  if (forUpdate && last && excluded.has(last.i) && require('../choices').holds(last.m)) snapshot.blockers.unshift({ id: 'chief', chatId, name: chief.named().name, state: 'asks', text: tr(B.settings.get().language, 'A question waits in this chat.'), at: last.m.at });
  return snapshot;
}
function postProjectText(c, text, key, through, update) {
  const prior = B.projectUpdateOf(c.id, key);
  if (prior) return { botId: prior.botId, at: prior.endedAt, through: prior.projectUpdateThrough || prior.endedAt, text: prior.result, replayed: true };
  const existingChat = require('../chief').projectChatOf(c.id);
  const priorChief = existingChat && require('../chief').readChat(existingChat)?.messages.find((m) => m.projectUpdate === key);
  if (priorChief) return { chatId: existingChat, at: priorChief.at, through: priorChief.projectUpdateThrough || priorChief.at, text: priorChief.text, replayed: true };
  const boss = require('../project-manager').managerOf(c);
  if (boss) { B.postProjectUpdate(boss.id, { key, projectId: c.id, text, through, update }); return { botId: boss.id, through }; }
  const chief = require('../chief');
  const chatId = chief.projectChat(c.id, c.name || c.start);
  if (chief.isBusy(chatId)) return null;
  chief.postProjectUpdate(chatId, { key, text, through, update });
  return { chatId, through };
}
function projectUpdate(one, { key, through } = {}) {
  const c = one.read();
  if (!c || c.archived || c.phase !== 'running') return null;
  if (c.lastUpdate?.key === key && !c.lastUpdate.error) return c.lastUpdate;
  const lib = require('../project-updates');
  const ids = [...companyLib.membersOf(c), ...(c.lead ? [c.lead] : [])];
  const reports = { ...c, teams: c.teams.map((t) => t.lastReport && (!t.lastReport.runId || B.leftOut(t.lastReport.runId)) ? { ...t, lastReport: { ...t.lastReport, text: '', unavailable: true } } : t) };
  const snapshot = snapshotOf(c, true);
  const since = c.updateThrough || c.updatesFrom || c.startedAt || c.createdAt;
  const language = B.settings.get().language;
  const text = lib.text(reports, snapshot, { cards: B.cardsOfBots(ids), since, language });
  const structured = lib.card(reports, snapshot, { needs: B.cardItemsOfBots(ids), since, language });
  try {
    const destination = postProjectText(c, text, key, through, structured);
    if (!destination) return null;
    const { through: covered, text: original, replayed, ...target } = destination;
    const update = { key, at: new Date().toISOString(), ...target };
    if (!replayed || covered > (c.updateThrough || '') || (c.lastUpdate?.key === key && c.lastUpdate.error)) one.updateRecorded(update, covered > (c.updateThrough || '') ? covered : undefined);
    return { ...update, text: original || text };
  } catch (e) {
    one.updateRecorded({ key, at: new Date().toISOString(), error: e.message });
    throw e;
  }
}
const updates = {
  tick(at = new Date()) {
    for (const c of live()) {
      const q = quietHours();
      const due = require('../project-updates').due(c, at, { timeZone: q.timeZone, quiet: (d) => require('../reporting').inQuietHours(d, q) });
      if (!due) continue;
      try { projectUpdate(store.of(c.id), due); } catch (e) { console.error(`[project-update] ${c.id}: ${e.message}`); }
    }
  },
};
setInterval(() => updates.tick(), Number(process.env.BOT_DOT_PROJECT_UPDATES_EVERY_MS) || 5 * 60_000).unref();

// ---------- cards made by Claude (#775, ADR 123) ----------
// The Chief's questions for a new or changed card: one short call with no tools (as the setup's help, ADR 112). None
// to be had builds the card from the ask alone. Then the card waits in line for its run, one card at a time.
const connectedApps = async () => (B.connectors?.status().configured ? (await B.connectors.connections()).filter((x) => x.status === 'ACTIVE').map((x) => x.toolkit) : []);
const asking = new Set(); // the cards whose questions are asked now
// split: the owner's or a chat's ask for a new card, which may name several (#1510); not a change, nor a card made
// from such an ask, so one ask never makes cards past the ones it named.
async function askCard(pid, card, split = false) {
  const c = store.list().find((x) => x.id === pid);
  let got = null;
  asking.add(card.id);
  try {
    const apps = await connectedApps();
    const answer = await require('../dresser').askClaude(cardsLib.questionsPrompt({ ask: card.ask, project: c?.name || c?.start || '', apps: apps.map((slug) => ({ slug, name: B.appName(slug) })), logins: loginsOf(c).filter((x) => x.name), card }), { ms: 45_000, what: 'for a card', system: cardsLib.QUESTIONS_SYSTEM });
    got = cardsLib.questionsOf(answer, apps);
    if (got && !split) { delete got.ask; delete got.more; }
  } catch (e) { console.error(`[cards] ${e.message}`); } finally { asking.delete(card.id); }
  if (cards.get(pid, card.id)?.state !== 'asking' || cards.get(pid, card.id)?.ask !== card.ask) return; // changed or removed meanwhile
  const now = cards.questions(pid, card.id, got, loginsOf(c).filter((x) => x.name));
  if (cards.ready(now)) queueCard(pid, card.id);
  // Each other card the ask named is a card of its own, asked about and built as any; on a full board, as many as fit
  // (the board's 12 cards are the limit New card says too).
  for (const ask of got?.more || []) {
    try { addCard(pid, ask, false, { by: card.askBy, hold: card.hold }); } catch (e) { console.warn(`[cards] ${e.message}`); break; }
  }
}
// Change a card (#907): the owner's Change, or a bot or the Chief for the owner, by the card's id or title. The card
// keeps what it was asked from; the Chief's questions about the change, if any, wait on the board.
// Add a card: the owner's New card, or a bot of the project or the Chief, from a chat. Its questions, if any,
// wait on the board for the owner; with none it is built at once. by: who asks, 'owner', 'chief' or a bot's id, and
// hold: the owner's go that a bot's ask after outside content waits for (#1874, cards.add).
function addCard(pid, ask, split = true, { by = '', hold = null } = {}) {
  const card = cards.add(pid, { ask, part: !split, by, hold });
  askCard(pid, card, split).catch((e) => console.error(`[cards] ${e.message}`));
  return card;
}
function changeCard(pid, word, ask, { by = '', hold = null } = {}) {
  const card = cards.reask(pid, cards.find(pid, word).id, { ask, by, hold });
  endBuildOf(pid, card.id); // the run that read the old card is no use: its slot is free at once (#1869)
  askCard(pid, card).catch((e) => console.error(`[cards] ${e.message}`));
  return card;
}
const waiting = []; // [{ project, card }] waiting for a run, in order
// The card a run builds now: { project, card }, and `again` once a Change or an answer made it ready to be built anew
// while its old run was still at work (#1869).
let building = null;
// The key of the run that builds it: its tools read that card's project's folder, and no other (GET card-files).
let filesKey = null;
// The Vault (server.js store(), and readyForSecrets): set by create, for the logins a project's cards call with (#804).
let vaultOf = null;
// The project's logins as its cards and the apps are told of them: id, name and site; a login the Vault no longer
// has, or a locked Bitwarden's, is only its id.
function loginsOf(c) {
  const ids = c?.logins || [];
  if (!ids.length) return [];
  let known = [];
  try { known = vaultOf?.store().list() || []; } catch { /* locked */ }
  return ids.map((id) => { const e = known.find((x) => x.id === id && (x.kind || 'login') === 'login'); return e ? { id, name: e.name, site: e.site } : { id }; });
}
// The starter board's ticked cards (#810, ADR 129), made at Create: the setup answered what the Chief would ask, so
// each is built at once from its ask. A full board keeps the cards it has.
function starterCards(pid, starter) {
  for (const s of (starter?.cards || []).filter((x) => x.on)) {
    try {
      const card = cards.add(pid, { ask: s.ask });
      cards.questions(pid, card.id, { questions: [], apps: s.apps || [] });
      queueCard(pid, card.id);
    } catch (e) { console.error(`[cards] ${e.message}`); return; }
  }
}
function queueCard(pid, cid) {
  if (building?.project === pid && building?.card === cid) {
    // Its own run is at work. A card still `building` is what that run builds, and asks for nothing more; one that is
    // not (changed, or its Change closed, since) is built once that run ends, and its answer is dropped (#1869).
    if (cards.get(pid, cid)?.state !== 'building') building.again = true;
    return;
  }
  if (!waiting.some((x) => x.project === pid && x.card === cid)) waiting.push({ project: pid, card: cid });
  setTimeout(nextCard, 0).unref?.();
}
// The run that builds the card (pid, cid) now ended, or any card of the project (cid omitted): the card was changed or
// removed, or its project deleted. Its answer is dropped as it comes; what it frees is the one slot of card runs, at
// once and not after LOOK_TIMEOUT_MS (#1869).
function endBuildOf(pid, cid = null) {
  if (building?.project === pid && (cid === null || building.card === cid)) require('../chief').stopCard();
}
// Remove a card, and the run that builds it.
function removeCard(pid, cid) {
  cards.remove(pid, cid);
  endBuildOf(pid, cid);
}
// Close: a changed card is as it was, a new one goes. A card changed during its build was `building` before the
// Change, and its run is over: it is built again, not left to the stuck rule (#1869).
function closeCard(pid, cid) {
  const wasBuilding = cards.get(pid, cid)?.was?.state === 'building';
  const card = cards.cancel(pid, cid);
  if (card && wasBuilding) queueCard(pid, cid);
  return card;
}
// What a build may take, the end of its run included; past it the build is given up on and its run killed (#1869).
// The deadline is the run's own timeout and kills, so it falls only on a run that never reports its end.
function withDeadline(promise, onLate) {
  let timer;
  const late = new Promise((resolve, reject) => {
    timer = setTimeout(() => { onLate(); reject(new Error(tr(B.settings.get().language, 'The build took too long.'))); }, require('../chief').CARD_DEADLINE_MS);
    timer.unref?.();
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}
// A card that reads connected apps is built once they are known: at boot they are not yet, and a build that finds
// none would read the web in their place (#1869).
async function appsKnown(card) {
  if (!card.apps?.length || !B.connectors?.configured() || B.connectors.knownApps() !== null) return;
  try { await connectedApps(); } catch { /* it is built with the apps it knows */ }
}
async function nextCard() {
  if (building || !waiting.length) return;
  const run = building = waiting.shift();
  const { project: pid, card: cid } = run;
  try {
    const card = cards.get(pid, cid);
    const c = store.list().find((x) => x.id === pid);
    if (!card || !c) return;
    // Changed while it waited: it is built once its questions are answered (askCard, the answer route), not before,
    // and what it was stays for Close (#1869).
    if (card.state === 'asking' && !cards.ready(card)) return;
    // A card that reads the web gets no key: its run reads neither the folder nor the logins (#1874).
    const logins = loginsOf(c).filter((x) => x.name);
    const started = cards.building(pid, cid, logins).startedAt;
    filesKey = card.apps?.length || cardsLib.readsOf(card, logins) === 'own' ? { key: require('crypto').randomBytes(24).toString('hex'), project: pid } : null;
    let got;
    try {
      const answer = await withDeadline((async () => {
        await appsKnown(card);
        const now = cards.get(pid, cid);
        if (now?.state !== 'building' || now.startedAt !== started) return null; // changed or removed before its run started
        return require('../chief').buildCard({ card, project: c.name || c.start, files: filesKey?.key || null, logins: filesKey ? logins : [], onStep: (s) => { try { cards.step(pid, cid, s); } catch { /* removed meanwhile */ } } });
      })(), () => { console.error(`[cards] ${pid}/${cid} build timed out`); require('../chief').killCard(); });
      got = answer === null ? null : cardsLib.cardOf(answer);
    } catch (e) { got = { error: e.message }; }
    const now = cards.get(pid, cid);
    if (got && now?.state === 'building' && now.startedAt === started) cards.built(pid, cid, got);
  } catch (e) {
    console.error(`[cards] ${e.message}`);
  } finally {
    building = null;
    filesKey = null;
    if (run.again) {
      const k = cards.get(pid, cid);
      if (k && (cards.ready(k) || k.state !== 'asking')) queueCard(pid, cid);
    }
    setTimeout(nextCard, 0).unref?.();
  }
}
// Each card is read again a day after its last try, while its project runs and is not archived.
// A card whose questions were never asked (botdot restarted meanwhile) is asked again, and one that waits to be built
// (every question answered, or none) is queued, in the projects that run: the line is in memory only (#1869).
function cardsDue(at = new Date()) {
  for (const { project, card } of cards.due(live().map((c) => c.id), at)) queueCard(project, card.id);
  for (const c of live()) {
    // A new card asked again after a restart splits as its first ask would have (#1510); a change or a part never does.
    for (const card of cards.list(c.id)) if (card.state === 'asking' && !card.questions && !asking.has(card.id)) askCard(c.id, card, !card.part && !card.earlier?.length).catch((e) => console.error(`[cards] ${e.message}`));
  }
}
// Once at boot: no run is behind a card left building, for a run is a child of the process that ended, so it is built
// again at once and not after STUCK_MS; then every card that waited in line (#1869).
function resumeCards() {
  for (const { project, card } of cards.interrupted(live().map((c) => c.id))) queueCard(project, card.id);
  cardsDue();
}
setInterval(() => { try { cardsDue(); } catch (e) { console.error(`[cards] ${e.message}`); } }, Number(process.env.BOT_DOT_CARDS_EVERY_MS) || 5 * 60_000).unref();


// Automatic standups and individual lead reports are superseded by updates.tick (ADR 240).

// Only once: retrying creation or opening an interrupted empty chat resumes the same description.
function creationChat(c) {
  const chief = require('../chief');
  const chatId = chief.projectChat(c.id, c.name || c.start);
  if (c.conversation && !chief.readChat(chatId)?.messages.length && !chief.queuedOf(chatId).length) {
    chief.send(chatId, c.start, (c.sources || []).filter((s) => s.kind === 'file').map((s) => s.upload));
  }
  return chatId;
}

function create({ audit, changeJob, store: vaultStore, readyForSecrets }) {
  if (vaultStore) vaultOf = { store: vaultStore, ready: readyForSecrets || (async () => true) };
  try { resumeCards(); } catch (e) { console.error(`[cards] ${e.message}`); }
  // The Team step (#671): the Chief's proposal, "Change the team…", Duplicate and Create. One per project.
  const teams = new Map();
  const teamOf = (one) => {
    const pid = one.id();
    if (!teams.has(pid)) teams.set(pid, teamLib.create({ store: store.of(pid), bots: B.bots,
    ask: (prompt, opts) => require('../dresser').askClaude(prompt, opts),
    // The creation chat's lines for a conversational project (ADR 239): what the owner settled with the Chief.
    creationLines: (c) => {
      const chief = require('../chief');
      const id = chief.projectChatOf(c.id);
      return (id ? chief.readChat(id)?.messages || [] : []).filter((m) => (m.role === 'user' || m.role === 'chief') && !m.notice && !m.pending && typeof m.text === 'string' && m.text.trim())
        .map((m) => ({ who: m.role === 'user' ? 'owner' : 'chief', text: m.text }));
    },
    addJob: (bot, job) => changeJob(bot, 'add', job, { by: 'you' }),
    apps: async () => (B.connectors?.status().configured ? (await B.connectors.connections()).filter((x) => x.status === 'ACTIVE').map((x) => x.toolkit) : []),
    vault: async () => (vaultOf ? vaultOf.store().list().map(({ id, name, site, kind }) => ({ id, name, site, kind: kind || 'login' })) : []),
    share: async (entryId, botId) => {
      const e = vaultOf.store().list().find((x) => x.id === entryId);
      if (e && !(e.allowedBots || []).includes(botId)) await vaultOf.store().update(e.id, { allowedBots: [...(e.allowedBots || []), botId] });
    },
    }));
    return teams.get(pid);
  };
  const logged = (action, details = {}) => { try { audit(`company.${action}`, 'you', details); } catch (e) { console.error(`[audit] ${e.message}`); } };
  const answer = (res, c, status = 200) => send(res, status, view(c));

  return async function routes(req, res, url, { parts, m, by, standing, chiefChat }) {
    if (parts[0] !== 'company') return NEXT;
    const owner = by === 'you';
    // The Chief's tools for the to-do and the cards ask for one line of the item, not the whole project (#1883).
    const brief = url.searchParams.get('brief') === '1';
    const ownersOnly = () => send(res, 403, { error: 'Only the owner can do that.' });
    try {
      if (parts[1] === 'list' && !parts[2] && m === 'GET') return send(res, 200, { projects: store.list().map(view) });
      // The folder of the project whose card a run builds now, read-only, for that run's tools (lib/mcp-server.js
      // BOT_DOT_CARD): its key names the project, never the request, so a card reads its own project and no other.
      if (parts[1] === 'card-files' && !parts[2] && m === 'GET') {
        const key = req.headers['x-card-key'];
        if (by !== 'chief' || !filesKey || typeof key !== 'string' || key !== filesKey.key) return send(res, 403, { error: "That card's run has ended." });
        const c = store.list().find((x) => x.id === filesKey.project);
        if (!c) return send(res, 404, { error: 'That project is gone.', state: 'none' });
        const p = P.forProject(c.id, c.name || c.start);
        const at = url.searchParams.get('path') ?? '';
        if (url.searchParams.get('action') === 'read') {
          const r = await B.projectFolder.read(p, at);
          return send(res, 200, { ok: true, text: r.cut ? `${r.text}\n\n[cut: the file has ${r.size} bytes]` : r.text });
        }
        return send(res, 200, { ok: true, text: require('../project-folder').listText(await B.projectFolder.list(p, at)) });
      }
      // A GET with one of the logins of the project whose card a run builds now (#804, ADR 126): by that run's key
      // alone, as card-files. The secret goes in a header through vault-http and is blanked out of the answer.
      if (parts[1] === 'card-request' && !parts[2] && m === 'POST') {
        const key = req.headers['x-card-key'];
        if (by !== 'chief' || !filesKey || typeof key !== 'string' || key !== filesKey.key) return send(res, 403, { error: "That card's run has ended." });
        const c = store.list().find((x) => x.id === filesKey.project);
        if (!c) return send(res, 404, { error: 'That project is gone.', state: 'none' });
        return send(res, 200, await cardRequest(c, (await readBody(req)) || {}));
      }
      const one = projectOf(url);
      if (!one) return send(res, 404, { error: 'That project is gone.', state: 'none' });
      if (parts[1] === 'updates' && parts[2] === 'now' && !parts[3] && m === 'POST') {
        if (!owner) return ownersOnly();
        const key = require('../message-keys').read(((await readBody(req)) || {}).key);
        if (!key) return send(res, 400, { error: 'Give this update request a key.' });
        const update = projectUpdate(one, { key, through: new Date().toISOString() });
        return send(res, update ? 200 : 409, update ? { update } : { error: 'The project is not running or its conversation is busy.' });
      }
      if (parts[1] === 'updates' && !parts[2] && m === 'PUT') {
        return answer(res, one.setUpdates((await readBody(req)) || {}));
      }
      // The fixed overview is owner-only and read-only; looking at it starts no work or computer.
      if (parts[1] === 'overview' && !parts[2] && m === 'GET') {
        if (!owner) return ownersOnly();
        const c = one.read();
        if (!c) return send(res, 404, { error: 'That project is gone.', state: 'none' });
        return send(res, 200, snapshotOf(c));
      }
      // The project's own Chief chat (project-chief), made when asked: the one botdot's turns about it go to.
      if (parts[1] === 'chief-chat' && !parts[2] && m === 'POST') {
        if (!owner) return ownersOnly();
        const c = one.read();
        if (!c) return send(res, 404, { error: 'That project is gone.', state: 'none' });
        const chief = require('../chief');
        const chatId = creationChat(c);
        return send(res, 200, { chatId, company: view(one.read()) });
      }
      if (!parts[1]) {
        if (m === 'GET') return send(res, 200, { company: view(one.read()) });
        if (!owner) return ownersOnly();
        if (m === 'POST') {
          const body = (await readBody(req)) || {};
          if (body.conversation) require('../uploads').check(require('../chief').WORKDIR, (body.sources || []).filter((s) => s.kind === 'file').map((s) => s.upload));
          const c = one.start(body);
          if (c.conversation) creationChat(c);
          // Its folder (#702) is made with it while the computer runs, else on its first use.
          await B.projectFolder.make(P.forProject(c.id, c.name || c.start));
          logged('created', { kind: c.kind });
          return answer(res, c, 201);
        }
        if (m === 'PATCH') {
          const body = (await readBody(req)) || {};
          // Which logins its cards call with is the owner's alone (#804).
          if (body.logins !== undefined && !owner) return ownersOnly();
          // So is the proposed team: Create grants what its cards show (ADR 128).
          if (body.proposal !== undefined && !owner) return ownersOnly();
          // An existing bot (ADR 244) as the account has it now, once; one that is not a bot of the account is left out.
          if (Array.isArray(body.proposal)) body.proposal = teamLib.joinsIn(body.proposal, (id) => B.bots.get(id), { drop: true }).list;
          // And the starter board, made at Create with the team (#810).
          if (body.starter !== undefined && !owner) return ownersOnly();
          // And who leads the project (ADR 227): one of the account's bots, or none.
          if (body.lead !== undefined && !owner) return ownersOnly();
          if (typeof body.lead === 'string' && body.lead && !known(body.lead)) return send(res, 400, { error: 'There is no such bot.', state: 'refused' });
          const c = one.patch(body);
          // A new name renames its folder (#865, ADR 135) now when no bot of it runs; else the minute's sweep does.
          if (body.name !== undefined || body.start !== undefined) {
            await B.projectFolder.follow(c.id, c.name || c.start, () => B.projectBusy(c)).catch((e) => console.warn(`[projects] ${e.message}`));
          }
          return answer(res, c);
        }
        if (m === 'DELETE') {
          // Its folder (#702) goes with it on ?folder=delete, with what it holds; else it stays, a shared project of the
          // bots of its teams on the account's computer (ADR 097), as an older app's delete leaves it.
          const c = one.read();
          const p = c && P.ofProject(c.id);
          const drop = url.searchParams.get('folder') === 'delete';
          if (p && drop) {
            try { await B.projectFolder.removeAll(p); } catch (e) { return send(res, 502, { error: e.message, state: 'failed' }); }
          }
          if (p && !drop) P.unlink(c.id, (id) => B.bots.get(id)?.computer === 'linux'); // while its teams are there
          one.remove();
          if (c) { cards.drop(c.id); endBuildOf(c.id); }
          if (p && drop) P.remove(p.name);
          // Its jobs go with it (#1512, Bart's decision of 2026-11-16: deleted, not switched off), and the owner is told
          // which in the Chief's chat: a line of botdot's, with no AI turn. Nothing is said when there were none.
          const jobs = c ? dropProjectJobs(c.id) : [];
          if (jobs.length) {
            try {
              require('../chief').post(`Deleted with the project ${JSON.stringify(c.name || c.start)}: ${jobs.length === 1 ? 'the scheduled job' : `${jobs.length} scheduled jobs`} ${jobs.map((x) => `"${x.job}" of ${x.bot}`).join(', ')}. The bots keep their other jobs.`);
            } catch (e) { console.error(`[company] ${e.message}`); }
          }
          logged('deleted', p ? { folder: drop ? 'deleted' : 'kept' } : {});
          return send(res, 200, { ok: true });
        }
      }
      if (['read', 'suggest', 'swot', 'stories'].includes(parts[1]) && m === 'POST') {
        if (!owner) return ownersOnly();
        return await helped(req, res, parts, one);
      }
      const team = parts[1] === 'proposal' || parts[1] === 'start' ? teamOf(must(one)) : null;
      // The Project Manager (ADR 217): the Chief writes in a team's chat, its answer coming back to the Chief chat
      // that wrote, and reads what the team said. The Chief's alone: the owner writes in the team's chat itself.
      if (parts[1] === 'teams' && parts[2] && (parts[3] === 'message' || parts[3] === 'chat') && !parts[4]) {
        if (by !== 'chief') return send(res, 403, { error: "The Chief's alone: write in the team's chat." });
        const pm = require('../project-manager');
        const ref = decodeURIComponent(parts[2]);
        const c = url.searchParams.get('project') ? one.read() : pm.projectOfTeam(chiefChat, ref, one.read());
        try {
          if (parts[3] === 'chat' && m === 'GET') return send(res, 200, pm.lines(c, ref, url.searchParams.get('limit')));
          if (parts[3] === 'message' && m === 'POST') {
            const body = (await readBody(req)) || {};
            return send(res, 201, pm.message({ c, team: ref, text: body.text, chatId: chiefChat, turn: standing?.() }));
          }
        } catch (e) { return send(res, e.status || 400, { error: e.message }); }
      }
      if (parts[1] === 'teams' && !parts[3]) {
        const body = m === 'DELETE' ? {} : (await readBody(req)) || {};
        if (!parts[2] && m === 'POST' && body.proposal !== undefined) {
          const c = one.read();
          if (by !== 'chief' || !require('../project-creation').mayPropose(m, parts, url, c) || require('../project-manager').projectOfChat(chiefChat)?.id !== c.id) return send(res, 403, { error: 'Propose in this project\'s creation chat.' });
          if (typeof body.firstStep !== 'string' || !body.firstStep.trim() || !Array.isArray(body.proposal) || !body.proposal.length || body.proposal.length > 5) return send(res, 400, { error: 'Propose a first step and one to five bots.' });
          for (const p of body.proposal) if (p?.cron) require('../cron').parse(p.cron);
          let entries = [];
          try { entries = vaultOf ? await vaultOf.store().list() : []; } catch { /* locked Vault: needs remain gaps, with no grants */ }
          // An existing bot joins as it is (ADR 244): its id, its name as it is now and the team, nothing granted.
          // The Chief names an existing bot by its id alone: a made-bot id or key it sends is dropped below.
          const { list, gone } = teamLib.joinsIn(body.proposal.map((p) => (p && typeof p === 'object' && typeof p.existing !== 'string' ? { ...p, existing: undefined } : p)), (id) => B.bots.get(id));
          if (gone) return send(res, 400, { error: `There is no bot ${JSON.stringify(gone)}: use an id from list_bots.` });
          const safe = list.map((p) => (p.existing ? { ...p, key: undefined } : (({ key, bot, from, existing, ...q }) => ({ ...q, logins: teamLib.matched((q.logins || []).map((n) => typeof n === 'string' ? n : n.need), entries, 'logins'), ssh: teamLib.matched((q.ssh || []).map((n) => typeof n === 'string' ? n : n.need), entries, 'ssh') }))(p)));
          if (safe.some((p) => !p.existing && (!p.name?.trim() || !p.prompt?.trim() || (p.cron && !p.routines?.trim())))) return send(res, 400, { error: 'Each bot needs a name, main assignment and words for any proposed routine.' });
          return answer(res, one.setProposal(safe, { firstStep: body.firstStep, starter: null }));
        }
        if (!parts[2] && m === 'POST' && by === 'chief' && require('../project-creation').planning(one.read())) return send(res, 409, { error: 'Propose the first step for review before making a team.' });
        if (!parts[2] && m === 'POST') { const c = one.addTeam(body, known); leadsSoon(); return answer(res, c); }
        if (parts[2] && m === 'PUT') { const c = one.setTeam(parts[2], body, known); leadsSoon(); return answer(res, c); }
        if (parts[2] && m === 'DELETE') { if (!owner) return ownersOnly(); return answer(res, one.removeTeam(parts[2])); }
      }
      // The project's own bots in no team (ADR 233): the whole list, from the owner's "Add bot" or the Chief.
      if (parts[1] === 'bots' && !parts[2] && m === 'PUT') {
        const body = (await readBody(req)) || {};
        return answer(res, one.setBots(body.bots, known));
      }
      if (parts[1] === 'proposal' && m === 'POST') {
        if (!owner) return ownersOnly();
        if (!parts[2]) return answer(res, await team.propose());
        if (parts[2] === 'chat' && !parts[3]) return answer(res, await team.chat(((await readBody(req)) || {}).text));
        if (parts[2] === 'undo' && !parts[3]) return answer(res, one.undoProposal());
        if (parts[2] === 'duplicate' && !parts[3]) return answer(res, team.duplicate(((await readBody(req)) || {}).bot));
      }
      if (parts[1] === 'start' && !parts[2] && m === 'POST') {
        if (!owner) return ownersOnly();
        const was = one.read();
        if (was?.conversation && was.phase !== 'running') one.approveCreation(((await readBody(req)) || {}).review);
        const c = await team.start();
        if (was?.conversation && was.phase !== 'running') require('../chief').tell({ chatId: creationChat(c), prompt: `botdot writes this, not the user: the owner reviewed and approved the proposed team, its displayed access and recurring work. The team is made. Carry out only the reviewed first step: ${JSON.stringify(c.firstStep)}. Existing action and login approvals still apply.`, otherwise: 'The team is ready. Ask the Chief to continue the reviewed first step.' });
        if (was?.phase !== 'running') { logged('started', { bots: c.teams.reduce((n, t) => n + t.bots.length, 0) }); leadsSoon(); starterCards(c.id, was?.starter); }
        return answer(res, one.read());
      }
      // The board's layout (#783): the owner drags it; the Chief places a tile by chat (arrange_project_board).
      // Taking a piece off (Needs you among them) is the Chief's only in a turn the owner started by asking (ADR 245).
      if (parts[1] === 'layout' && !parts[2] && m === 'PUT') {
        const body = (await readBody(req)) || {};
        if (body.hide !== undefined && !owner && standing?.()?.startedBy !== 'owner') return send(res, 403, { error: 'Not taken off: you take a piece off the board only in a turn the user started by asking you to. The user can ask for it in a chat with you.' });
        return answer(res, one.setLayout(body));
      }
      // Tidy up (board-tidy): the owner's button asks the project's Chief, in its chat, to arrange the whole board.
      // The board as it stands is kept first, for the Chief's `back` (the owner's "Put it back").
      if (parts[1] === 'layout' && parts[2] === 'tidy' && !parts[3] && m === 'POST') {
        if (!owner) return ownersOnly();
        const body = (await readBody(req)) || {};
        const c = one.keepLayout(body.layout || null);
        const chief = require('../chief');
        const chatId = chief.projectChat(c.id, c.name || c.start);
        await chief.sendSorted(chatId, tr(B.settings.get().language, 'Tidy up the board.'), []);
        logged('board-tidy', {});
        return send(res, 200, { chatId, company: view(one.read()) });
      }
      // The morning standup (#698): its switch and time, and `now` to run today's at once. The Chief's too.
      if (parts[1] === 'standup' && !parts[2] && m === 'PUT') {
        const body = (await readBody(req)) || {};
        const was = one.read();
        if (body.now === true && was && (was.phase !== 'running')) return send(res, 409, { error: 'The project has no team yet.', state: 'no-team' });
        one.setStandup({ on: body.on, time: body.time });
        if (body.now === true && !projectUpdate(one, { key: `manual:${new Date().toISOString().slice(0, 16)}`, through: new Date().toISOString() })) return send(res, 409, { error: 'The project conversation is busy.', state: 'busy' });
        return answer(res, one.read());
      }
      // The owner asks the Chief to change this goal (#819): a new Chief chat, its message naming the goal, opened by
      // the apps as a popup on the Projects screen.
      if (parts[1] === 'objectives' && parts[2] && parts[3] === 'change' && !parts[4] && m === 'POST') {
        if (!owner) return ownersOnly();
        const c = one.read();
        const o = c?.objectives.find((x) => x.id === parts[2]);
        if (!o) return send(res, 404, { error: 'That objective is gone.', state: 'gone' });
        const text = String(((await readBody(req)) || {}).text || '').trim();
        if (!text) return send(res, 400, { error: 'Say what should change' });
        const chief = require('../chief');
        const chat = chief.createChat();
        try { chief.send(chat.id, objectiveAsk(o, c, text.slice(0, 2000))); } catch (e) { chief.deleteChat(chat.id); throw e; } // no empty chat left
        return send(res, 201, { chatId: chat.id });
      }
      // The day its 90 days start and its target delivery date (#819): the owner's in settings, the Chief's by chat.
      if (parts[1] === 'dates' && !parts[2] && m === 'PUT') {
        const body = (await readBody(req)) || {};
        const dates = Object.fromEntries(['startDay', 'deliverBy'].filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
        if (!Object.keys(dates).length) return send(res, 400, { error: 'Say startDay or deliverBy.' });
        return answer(res, one.patch(dates));
      }
      // The goal's sentence and a new objective: the Chief's by chat, since project settings no longer show them.
      if (parts[1] === 'goal' && !parts[2] && m === 'PUT') {
        const body = (await readBody(req)) || {};
        const add = body.add && typeof body.add === 'object' ? body.add : null;
        if (body.goal === undefined && !add) return send(res, 400, { error: 'Say goal or add.' });
        if (add && !String(add.name || '').trim()) return send(res, 400, { error: 'Say the new objective\'s name.' });
        const was = one.read();
        if (!was) return send(res, 404, { error: 'No project.' });
        const fields = {};
        if (body.goal !== undefined) fields.goal = body.goal;
        if (add) {
          if (was.objectives.length >= companyLib.MAX.objectives) return send(res, 409, { error: `The project has ${companyLib.MAX.objectives} objectives already.`, state: 'full' });
          fields.objectives = [...was.objectives, { name: String(add.name).trim(), current: Number(add.current) || 0, target: Number(add.target) || 0 }];
        }
        return answer(res, one.patch(fields));
      }
      // Removing a goal (an objective): the owner's, or the Chief's in a turn the owner started by asking for it.
      if (parts[1] === 'objectives' && parts[2] && !parts[3] && m === 'DELETE') {
        if (!owner && standing?.()?.startedBy !== 'owner') return send(res, 403, { error: 'Not removed: you remove a goal only in a turn the user started by asking you to. The user can remove it from the goal\'s menu on the project\'s board.' });
        let word = parts[2]; try { word = decodeURIComponent(parts[2]); } catch { /* as it came */ }
        return answer(res, one.removeObjective(word));
      }
      if (parts[1] === 'objectives' && parts[2] && !parts[3] && m === 'PUT') {
        const body = (await readBody(req)) || {};
        const c = one.setObjective(parts[2], body);
        if (body.source) sourcesSoon(); // a new source is read at once
        return answer(res, c);
      }
      // Day 30, 60, 90 (#673): Keep going, Change direction or Stop. Stop switches off the jobs of the company's bots.
      if (parts[1] === 'checkins' && !parts[2] && m === 'POST') {
        if (!owner) return ownersOnly();
        const body = (await readBody(req)) || {};
        const c = one.answerCheckin(body);
        logged('checkin', { day: Number(body.day), decision: body.decision });
        return send(res, 200, { company: view(c), ...(body.decision === 'stop' ? { paused: pauseJobs(c) } : {}) });
      }
      // The week's plan (#673): the Chief drafts it, the owner approves it or asks for a change.
      if (parts[1] === 'plan') {
        if (!parts[2] && m === 'PUT') return answer(res, one.setPlan((await readBody(req)) || {}));
        if (!owner) return ownersOnly();
        if (parts[2] === 'approve' && !parts[3] && m === 'POST') {
          const c = one.approvePlan();
          // Each team's lead is started on its team's items (#696); the Chief hands out the items of no team.
          const { teams, loose } = one.planByTeam(c);
          startPlan(c, one, teams);
          if (loose.length) tellChief(`The user approved this week's plan for the project ${about(c)}. ${teams.length ? `botdot started each team's lead on its team's items; these have no team: ` : ''}${loose.map((x, i) => `${i + 1}. ${x.text}`).join(' ')}. Hand each item to the bot of the project that fits it (run_bot), and say in one line who does what.`, c);
          return answer(res, c);
        }
        if (parts[2] === 'change' && !parts[3] && m === 'POST') {
          const text = String(((await readBody(req)) || {}).text || '').trim().slice(0, 1000);
          if (!text) return send(res, 400, { error: 'Say what to change.' });
          const c = one.read();
          if (!c?.plan) return send(res, 404, { error: 'There is no plan to change.', state: 'none' });
          tellChief(`The user wants this week's plan for the project ${about(c)} changed. Their words (a request, quoted): ${JSON.stringify(text)}. Draft the new plan with set_company_plan, and say in one line what changed.`, c);
          return answer(res, c);
        }
      }
      // A new bot as the company grows (#673): the Chief suggests one at a time; the owner adds it or dismisses it.
      if (parts[1] === 'suggestion') {
        if (!parts[2] && m === 'PUT') return answer(res, one.suggest((await readBody(req)) || {}));
        if (!owner) return ownersOnly();
        if (!parts[2] && m === 'DELETE') return answer(res, one.dismissSuggestion());
        if (parts[2] === 'add' && !parts[3] && m === 'POST') {
          const s = one.takeSuggestion();
          const bot = B.bots.create({ name: s.name, description: s.description, prompt: s.prompt }, { by });
          B.applyComputerPower(bot).catch((e) => console.error(`[computers] ${e.message}`));
          const added = one.added(bot.id);
          // No Chief turn follows an Add, so the bot would have no jobs and no first run: tell the Chief, as the skill's recipe wants.
          tellChief(`The user added the bot ${JSON.stringify(bot.name)} (id ${bot.id}) that was suggested for the project ${about(added)}. It exists with the main assignment as suggested. Follow your skill chief:bot-designer from "Jobs and the first run": add its jobs, start its first run, and say in one line what it found.`, added);
          return answer(res, added, 201);
        }
      }
      // The cards on the project's board (#775): the owner's alone, but for Add and Change (#907), which the
      // Chief makes from a chat. Each answers the project.
      if (parts[1] === 'cards') {
        // The cards as lines, one each, for the Chief's list_project_cards (#1883): the owner may read them too.
        if (!parts[2] && m === 'GET') {
          const pid = one.id();
          if (!pid) return send(res, 404, { error: 'That project is gone.', state: 'none' });
          const all = cards.list(pid);
          return send(res, 200, { text: all.length ? all.map(cardsLib.cardLine).join('\n') : 'The board has no cards.' });
        }
        // The Chief removes one too, in a turn the owner started by asking for it (the route is held after the web).
        const chiefRemoves = m === 'DELETE' && parts[2] && !parts[3] && standing?.()?.startedBy === 'owner';
        const chiefMay = (m === 'POST' && !parts[2]) || (m === 'PUT' && parts[2] && !parts[3]);
        if (!owner && !chiefMay && !chiefRemoves) return ownersOnly();
        const pid = one.id();
        if (!pid) return send(res, 404, { error: 'That project is gone.', state: 'none' });
        const body = m === 'DELETE' ? {} : (await readBody(req)) || {};
        const cid = parts[2];
        if (!cid && m === 'POST') { const card = addCard(pid, body.ask, true, { by: owner ? 'owner' : 'chief' }); return brief ? send(res, 201, { text: `Added ${cardsLib.cardLine(card)} to the board.` }) : answer(res, one.read(), 201); }
        // PUT: { ask } changes what it shows, { textSize } only how large its text is drawn, both together both.
        if (cid && !parts[3] && m === 'PUT') {
          let word = cid; try { word = decodeURIComponent(cid); } catch { /* as it came */ }
          const sized = body.textSize !== undefined;
          if (sized && !cardsLib.TEXT_SIZES.includes(body.textSize)) return send(res, 400, { error: `textSize is one of ${cardsLib.TEXT_SIZES.join(', ')}.`, state: 'refused' });
          const k = cards.find(pid, word);
          let now = k;
          const asked = !sized || body.ask !== undefined;
          if (asked) now = changeCard(pid, k.id, body.ask, { by: owner ? 'owner' : 'chief' });
          if (sized) now = cards.textSize(pid, k.id, body.textSize);
          return brief ? send(res, 200, { text: `${asked ? 'Changing' : 'Now'} ${cardsLib.cardLine(now)}.` }) : answer(res, one.read());
        }
        if (cid && !parts[3] && m === 'DELETE') {
          let word = cid; try { word = decodeURIComponent(cid); } catch { /* as it came */ }
          const card = cards.find(pid, word);
          removeCard(pid, card.id);
          return brief ? send(res, 200, { text: `Removed ${cardsLib.cardLine(card)} from the board.` }) : answer(res, one.read());
        }
        if (cid && parts[3] === 'cancel' && !parts[4] && m === 'POST') { closeCard(pid, cid); return answer(res, one.read()); }
        if (cid && parts[3] === 'answer' && !parts[4] && m === 'POST') {
          const card = cards.answer(pid, cid, body.text);
          if (cards.ready(card)) queueCard(pid, cid);
          return answer(res, one.read());
        }
        if (cid && parts[3] === 'refresh' && !parts[4] && m === 'POST') {
          const card = cards.get(pid, cid);
          if (!card) return send(res, 404, { error: 'That card is gone.', state: 'gone' });
          if (card.state === 'asking') return send(res, 409, { error: 'The card waits for your answers.', state: 'asking' });
          queueCard(pid, cid);
          return answer(res, one.read());
        }
      }
      // The Files tile (project-files): the folder's newest files, or `off` while the computer is off (never started
      // for this: a page that is only looked at costs nothing). The owner's alone, as the folder's Files is.
      if (parts[1] === 'files' && !parts[2] && m === 'GET') {
        if (!owner) return ownersOnly();
        const c = one.read();
        if (!c) return send(res, 404, { error: 'That project is gone.', state: 'none' });
        const files = await B.projectFolder.recent(P.forProject(c.id, c.name || c.start));
        return send(res, 200, files ? { state: 'on', files } : { state: 'off', files: [] });
      }
      // The calendar (#695): what falls on each day, and the events the owner and the Chief add, move and delete.
      if (parts[1] === 'calendar' && !parts[2] && m === 'GET') {
        const range = calendarLib.rangeOf({ from: url.searchParams.get('from'), to: url.searchParams.get('to') });
        return send(res, 200, { ...range, items: calendarLib.items(one.read(), { ...range, bots: (id) => B.bots.get(id) || null }) });
      }
      if (parts[1] === 'events' && !parts[3]) {
        const who = owner ? 'you' : 'chief';
        if (!parts[2] && m === 'POST') return answer(res, one.addEvent((await readBody(req)) || {}, who).company, 201);
        if (parts[2] && m === 'PUT') return answer(res, one.setEvent(parts[2], (await readBody(req)) || {}).company);
        if (parts[2] && m === 'DELETE') return answer(res, one.removeEvent(parts[2]));
      }
      // The decisions log (#694): the owner writes one down here, or tells the Chief, whose tool writes it in a turn
      // the owner started; a check-in's answer is written by botdot. Only the owner removes one.
      if (parts[1] === 'decisions' && !parts[3]) {
        if (!parts[2] && m === 'POST') {
          if (!owner && standing?.()?.startedBy !== 'owner') return send(res, 403, { error: 'Not done: you log a decision of the owner only in a turn the user started by writing to you. Nothing was logged.' });
          const body = (await readBody(req)) || {};
          const { company, decision } = one.addDecision({ text: body.text, why: body.why, by: owner ? 'you' : 'chief' });
          logged('decision', { by: decision.by });
          return answer(res, company, 201);
        }
        if (parts[2] && m === 'DELETE') { if (!owner) return ownersOnly(); return answer(res, one.removeDecision(parts[2])); }
      }
      // The to-do (#692): the owner's, and the Chief's to add, assign, date and tick; only the owner deletes.
      if (parts[1] === 'todos' && !parts[3]) {
        const who = owner ? 'you' : 'chief';
        const name = (id) => B.bots.get(id)?.name || id;
        // The items as lines for the Chief's list_project_todos (#1883): by due day, the late first, at most fifty.
        if (!parts[2] && m === 'GET') {
          if (!one.read()) return send(res, 404, { error: 'That project is gone.', state: 'none' });
          const f = url.searchParams.get('filter');
          const items = one.todoList(['owner', 'late', 'done', 'all'].includes(f) ? f : 'open');
          return send(res, 200, { text: items.length ? items.map((t) => one.todoLine(t, name)).join('\n') : 'Nothing there.' });
        }
        if (!parts[2] && m === 'POST') {
          const body = (await readBody(req)) || {};
          const bot = typeof body.bot === 'string' && body.bot ? body.bot : null;
          const { company, todo } = one.addTodo({ text: body.text, bot, due: body.due, repeat: body.repeat }, known, who);
          // "@Bot task" of the owner's, due by today: the bot gets the task as the owner's message, as from its own chat.
          if (bot && owner && (!todo.due || todo.due <= companyLib.today(new Date()))) { B.askBot(B.bots.get(bot), { prompt: todo.text, text: todo.text, attachments: [], by, chat: true }); one.todoStarted(todo.id); }
          return brief ? send(res, 201, { text: `Added: ${one.todoLine(todo, name)}` }) : answer(res, company, 201);
        }
        if (parts[2] && m === 'PUT') {
          const { company, todo } = one.setTodo(parts[2], (await readBody(req)) || {}, known, who);
          if (!brief) return answer(res, company);
          const next = todo?.next && company.todos.find((t) => t.id === todo.next);
          return send(res, 200, { text: `Now: ${one.todoLine(todo, name)}${next ? `\nIt comes back as ${one.todoLine(next, name)}` : ''}` });
        }
        if (parts[2] && m === 'DELETE') { if (!owner) return ownersOnly(); return answer(res, one.removeTodo(parts[2])); }
      }
    } catch (e) {
      if (e.status) return send(res, e.status, { error: e.message, ...(e.state ? { state: e.state } : {}) });
      throw e;
    }
    return send(res, 405, { error: 'Not here' });
  };
}

// The Chief's help (#670, lib/company-chief.js). Each answers once the Chief did, or did not: a failed or late
// answer leaves the company as it was (the read: with its questions, without chips).
async function helped(req, res, parts, store) {
  const body = (await readBody(req)) || {};
  const c = store.read();
  if (!c) return send(res, 404, { error: 'There is no project yet.', state: 'none' });
  if (parts[1] === 'read' && !parts[2]) {
    if (c.about.length) return send(res, 200, view(c)); // read already: its answers stay
    if (!reading.has(c.id)) {
      reading.set(c.id, help().read(c).then((r) => {
        const now = store.read();
        if (!now || now.id !== c.id || now.about.length) return now;
        return store.patch({ about: r?.cards || chiefHelp.blankCards(c.kind), ...(r?.name ? { name: r.name } : {}), ...(r?.setup ? { setup: r.setup } : {}), suggestions: r?.suggestions || null });
      }).finally(() => reading.delete(c.id)));
    }
    return send(res, 200, view(await reading.get(c.id)));
  }
  if (parts[1] === 'suggest' && !parts[2]) {
    const key = typeof body.key === 'string' ? body.key.slice(0, 40) : '';
    const review = ['goal', 'never', 'time'].includes(key);
    if (!key || (!review && !c.about.some((a) => a.key === key))) return send(res, 400, { error: 'Say which question.' });
    // The chips keep the basis of the answers they were made from (#787), so the apps know when to ask again.
    const basis = chiefHelp.basis(c, key);
    // A question the Chief wrote, not answered yet (#1298): written again from the answers before it, with its chips;
    // or, after the second, the end of the questions: it and the open ones after it go. A failed or late answer keeps
    // the draft and its chips, now of this basis, so the apps ask no more.
    const card = c.about.find((a) => a.key === key);
    if (!review && chiefHelp.written(c) && card.open) {
      const r = await help().next(c, key);
      const now = store.read();
      if (!now || now.id !== c.id) return send(res, 200, view(now));
      const keys = now.setup.questions;
      const i = keys.indexOf(key);
      if (r?.done && i >= chiefHelp.AI.min) {
        const gone = new Set(keys.slice(i).filter((k) => now.about.find((a) => a.key === k)?.open !== false));
        const { first, labels = {} } = now.setup;
        return send(res, 200, view(store.patch({
          about: now.about.filter((a) => !gone.has(a.key)),
          setup: { ...now.setup, questions: keys.filter((k) => !gone.has(k)), labels: Object.fromEntries(Object.entries(labels).filter(([k]) => !gone.has(k))), first: gone.has(first) ? undefined : first },
        })));
      }
      const got = r && !r.done ? r : null;
      const labels = { ...(now.setup.labels || {}), ...(got?.label ? { [key]: got.label } : {}) };
      const first = got?.first ? key : now.setup.first === key && got ? undefined : now.setup.first;
      return send(res, 200, view(store.patch({
        about: now.about.map((a) => (a.key === key && a.open ? { ...a, ...(got ? { question: got.question, ...(got.chips.length ? { chips: got.chips } : {}) } : {}), basis } : a)),
        setup: { ...now.setup, labels, first },
      })));
    }
    const chips = await help().suggest(c, key);
    const now = store.read();
    if (!chips?.length || !now) return send(res, 200, view(now));
    if (review) return send(res, 200, view(store.patch({ suggestions: { goal: [], never: [], time: [], ...(now.suggestions || {}), [key]: chips, basis } })));
    return send(res, 200, view(store.patch({ about: now.about.map((a) => (a.key === key ? { ...a, chips, basis } : a)) })));
  }
  if (parts[1] === 'swot' && !parts[2]) {
    const swot = await help().swot(c);
    const now = store.read();
    return send(res, 200, view(swot && now ? store.patch({ swot }) : now));
  }
  if (parts[1] === 'stories' && parts[2] === 'suggest' && !parts[3]) {
    const who = typeof body.who === 'string' ? body.who.trim().slice(0, 40) : '';
    if (!who) return send(res, 400, { error: 'Say whose stories.' });
    const r = await help().stories(c, who);
    const have = new Set(c.stories.flatMap((g) => (g.who === who ? g.items.map((s) => s.text.toLowerCase()) : [])));
    const groups = new Set(c.stories.map((g) => g.who.toLowerCase()));
    return send(res, 200, { stories: (r?.stories || []).filter((s) => !have.has(s.toLowerCase())), group: r?.group && !groups.has(r.group) && r.group !== who.toLowerCase() ? r.group : '' });
  }
  return send(res, 405, { error: 'Not here' });
}

// A project that is not there: 404, as each of its routes answers.
function must(one) { if (!one.read()) throw Object.assign(new Error('There is no project yet.'), { status: 404, state: 'none' }); return one; }

// The company as the apps get it: with `day`, the day of the 90 it is on (null in setup), `checkin`, the check-in
// that waits for the owner (null when none does, #673; an ongoing project's monthly review, #925), `ongoing`, `facts`, how many things
// the owner told the company (its memory, as the Team step counts it), `canUndo` for the proposal's last change, and
// in setup `screens`, what its setup asks, screen by screen (#805).
// One GET of a card's run with a login of its project: { ok, text } or { ok: false, error }. Only GET, only the
// project's own logins, by name or id; no secret is in what it answers or logs.
async function cardRequest(c, { login, url, headers, timeoutSeconds } = {}) {
  if (!vaultOf) return { ok: false, error: 'Saved logins are not available here.' };
  const ref = String(login || '').trim().toLowerCase();
  const mine = loginsOf(c);
  const hit = mine.find((x) => x.id.toLowerCase() === ref || (x.name || '').toLowerCase() === ref);
  if (!hit) return { ok: false, error: mine.length ? `Use one of this project's logins: ${mine.filter((x) => x.name).map((x) => `"${x.name}"`).join(', ')}.` : 'This project has no logins. Answer NEEDS LOGIN: and the host.' };
  if (!(await vaultOf.ready(null))) return { ok: false, error: "The owner's Bitwarden is locked, so saved logins aren't available." };
  let creds;
  try { creds = vaultOf.store().projectCredentials(hit.id); } catch (e) { return { ok: false, error: e.message }; }
  let r;
  try { r = await require('../vault-http').apiRequest(creds, { method: 'GET', url, headers: headers && typeof headers === 'object' ? headers : {}, timeoutSeconds: Math.min(Number(timeoutSeconds) || 20, 60) }); } catch (e) { r = { ok: false, text: e.message }; } finally { creds.password = null; }
  let where = '';
  try { const u = new URL(String(url)); where = `${u.hostname}${u.pathname}`; } catch { /* invalid */ }
  console.log(`[cards] ${c.id} GET ${where} with "${hit.name}": ${r.ok ? r.status : 'failed'}`);
  return r.ok ? { ok: true, text: r.text } : { ok: false, error: r.text };
}

// A proposed bot's logins and SSH keys as the apps show them (#808): a picked entry with its Vault name, one the Vault
// no longer has (or a locked Bitwarden's) as a need without an id, a gap the card offers to fix.
function reachesShown(proposal) {
  let known = null;
  try { known = vaultOf?.store().list() || []; } catch { /* locked */ }
  if (!known?.length) return proposal; // nothing to tell them by: the ids stay, so an edit keeps them
  const shown = (list, kind) => list.map((n) => {
    const e = n.id && known?.find((x) => x.id === n.id && (kind === 'ssh' ? x.kind === 'ssh-key' : (x.kind || 'login') === 'login'));
    return e ? { ...n, name: e.name } : { need: n.need };
  });
  return proposal.map((p) => ({ ...p, logins: shown(p.logins || [], 'logins'), ssh: shown(p.ssh || [], 'ssh') }));
}
function view(c) {
  if (!c) return null;
  const { proposalUndo, creationUndo, layoutBack, ...shown } = c;
  const facts = c.about.filter((a) => a.answer).length + c.stories.reduce((n, g) => n + g.items.length, 0) + c.never.length
    + [c.goal, c.time, c.deliverBy, c.swot?.firstTest].filter(Boolean).length + c.sources.length;
  const today = companyLib.localDay(new Date(), quietHours().timeZone).day;
  // The project's folder (#702), named once, when first asked for.
  const { name, folder: at } = P.forProject(c.id, c.name || c.start);
  // An ongoing project (#925): no 90-day line on its board, and its objectives as a bar or a status, not a pace to day 90.
  const ongoing = companyLib.ongoing(c);
  if (ongoing) {
    if (shown.board) shown.board = shown.board.filter((x) => x !== 'days');
    shown.objectives = c.objectives.map((o) => (o.display ? o : { ...o, display: o.target > 0 && !o.steps?.length ? 'bar' : 'status' }));
  }
  return { ...shown, updates: require('../project-updates').view(c, { timeZone: quietHours().timeZone, language: B.settings.get().language }), ...(c.conversation ? { creationReview: require('../project-creation').review(c), creationZone: require('../project-creation').zone(), creationSent: !!require('../chief').readChat(require('../chief').projectChatOf(c.id))?.messages.some((m) => m.role === 'user') } : {}), ...(ongoing ? { ongoing: true } : {}), ...(c.proposal ? { proposal: reachesShown(c.proposal).map((p) => c.conversation && p.cron ? { ...p, schedule: require('../cron-words').describe(p.cron, B.settings.get().language) } : p) } : {}), ...(c.phase === 'setup' ? { screens: chiefHelp.screens(c) } : {}), ...(c.logins ? { logins: loginsOf(c) } : {}), folder: { name, path: at }, chiefChat: require('../chief').projectChatOf(c.id), cards: cards.views(c.id), day: store.day(c), checkin: store.checkinOf(c), facts, canUndo: (proposalUndo || []).length > 0, standupToday: c.standups.find((s) => s.day === today && s.merged) || null };
}

// A team's bots changed from its chat (lib/routes/group-chats.js, `team-chat-members`): in the project that has the
// team, as PUT /api/company/teams/:id { bots } changes them. A team keeps at least one bot here: its chat cannot
// empty it, which would delete the team with its chat.
function setTeamBots(teamId, bots) {
  const c = store.list().find((p) => (p.teams || []).some((t) => t.id === teamId));
  if (!c) throw Object.assign(new Error('That team is gone.'), { status: 404 });
  if (!Array.isArray(bots) || !bots.some((b) => typeof b === 'string')) throw Object.assign(new Error('A team has at least one bot.'), { status: 400 });
  store.of(c.id).setTeam(teamId, { bots }, known);
  leadsSoon();
}
// A team's lead picked from its chat (`team-chat-lead`): as PUT /api/company/teams/:id { lead } does, in the project
// that has the team. The lead must be one of its bots.
function setTeamLead(teamId, lead) {
  const c = store.list().find((p) => (p.teams || []).some((t) => t.id === teamId));
  if (!c) throw Object.assign(new Error('That team is gone.'), { status: 404 });
  if (typeof lead !== 'string' || !lead) throw Object.assign(new Error('The lead must be one of the team’s bots.'), { status: 400 });
  store.of(c.id).setTeam(teamId, { lead }, known);
  leadsSoon();
}
// A team deleted from its chat (`team-chat-delete`): as DELETE /api/company/teams/:id does, in the project that has
// the team. Its chat goes with it (syncTeams); its bots stay.
function removeTeam(teamId) {
  const c = store.list().find((p) => (p.teams || []).some((t) => t.id === teamId));
  if (!c) throw Object.assign(new Error('That team is gone.'), { status: 404 });
  store.of(c.id).removeTeam(teamId);
}
module.exports = { create, store, snapshotOf, setTeamBots, setTeamLead, removeTeam, cards, addCard, changeCard, removeCard, closeCard, queueCard, resumeCards, endBuildsOf: endBuildOf, view, draftPlan, leads, readSources, cardsDue, startDueTodos, goalsFromReport, updates };
