// The cards on a project's board, from the owner's ask to the built card (#775, ADR 123/125/126; #1875): the Chief's
// questions, the line for a run, the one run that builds a card at a time, the refresh by a card's own period and the sweep that picks up
// what a restart lost. It was in the HTTP route (lib/routes/company.js); a route, the bots' tools (lib/routes/self.js) and
// the board's notes (lib/project-manager.js) all call the one board made there, and its tests make it with fakes.
//
// Made with what reaches outside it, so none of it is required late: `cards` (the project-cards store, with the emit
// that tells the apps), `projects` (the company store: list(), of(id)), `askClaude` (one short call with no tools),
// `buildCard`, `stopCard`, `killCard` and `deadlineMs` (the card's run: lib/chief.js), `vault` (the Vault's store, or
// null while there is none or it is locked), `appsConnected` and `appsKnown` (the connected apps), `appName`,
// `language`, `now` and `notify` (a project whose cards' places in the line changed: the route sends its board to the apps),
// and `seen` (lib/project-seen.js, #1886: when the owner last looked at each project; none: every project counts as seen).
// The timer is started by start(), not by requiring this file.
const crypto = require('crypto');
const cardsLib = require('./project-cards');
const { tr, said } = require('./i18n');
const { problemKind } = require('./problems');
const { ASK_MS, SETTLE_MS } = require('./card-wait');

// The Chief or a bot may have a card read again after work that changes what it counts, at most this often (#1886, ADR 285).
const TOOL_REFRESH_MS = 60 * 60 * 1000;

let current = null; // the board most recently made: what the notes read their cards from (board())

// What a failed run says on its card, in a line of the card's voice and not the Chief's long sentences (friendlyProblem),
// and whether it is tried again soon: a failure that passes is (cards.due: after 15 minutes, an hour, 6 hours, then the
// card's own period, ADR 285). A run the owner had ended (chief.stopAll('owner'); only a sign-out calls it today) is not: the owner asked for it, so the card waits for its own period (#1880).
// [the line, whether it is tried again soon, the line once the quick retries are spent: the next try is a period away]
const FAILURES = {
  timeout: ['Took too long; trying again soon', true, 'Took too long'],
  'no-answer': ['Claude gave no answer; trying again soon', true, 'Claude gave no answer'],
  'signed-out': ["Claude isn't signed in", true],
  network: ["Couldn't reach Claude; trying again soon", true, "Couldn't reach Claude"],
  busy: ['Claude was busy; trying again soon', true, 'Claude was busy'],
  limit: ["Claude's usage limit was reached", false],
  'max-turns': ['Took more steps than allowed', false],
  stopped: ['Stopped', false],
  other: ['The build did not finish', false],
};
// e: what a build threw: the run's own (lib/chief.js runLook, `stopped` by who ended it with stopAll) or the deadline's.
// tries: the card's failures in a row that passed, this one included: past the quick retries its line says no "soon".
function failureOf(e, tries = 1) {
  const text = String(e?.message || '');
  let kind;
  if (e?.stopped === 'signout') kind = 'signed-out'; // signed out of Claude: it passes
  else if (e?.stopped) kind = 'stopped';
  else if (e?.timeout) kind = 'timeout'; // its own timer ended it, or a signal: said by the run (chief.js runLook), not by its text, which starts with its stderr
  else kind = problemKind(text) || (/: no answer$/.test(text) ? 'no-answer' : 'other');
  const [soon, transient, plain] = FAILURES[kind];
  return { kind, line: plain && tries > cardsLib.RETRY_MS.length ? plain : soon, transient };
}

function create({
  cards, projects, askClaude, buildCard, stopCard = () => false, killCard = () => false, deadlineMs = () => 10 * 60_000,
  vault = () => null, appsConnected = async () => [], appsKnown = async () => {}, appName = (s) => s, language = () => 'en', now = () => new Date(), notify = () => {},
  settleMs = SETTLE_MS, seen = null,
}) {
  const live = () => projects.list().filter((c) => !c.archived);
  const projectOf = (pid) => projects.list().find((x) => x.id === pid);

  const asking = new Set(); // the cards whose questions are asked now
  const waiting = []; // [{ project, card }] waiting for a run, in order
  // The card a run builds now: { project, card }, and `again` once a Change or an answer made it ready to be built anew
  // while its old run was still at work (#1869).
  let building = null;
  // The key of the run that builds it: its tools read that card's project's folder, and no other (GET card-files).
  let filesKey = null;
  let timer = null;

  // The cards of a project as the apps get them, each that waits in line for its run with `queued`: how many runs are
  // before it, a build under way counting one, so 0 starts next. Worked out here and never stored: the line is in memory
  // only. A card that waits for the owner's answers first is in no line (#1880).
  function views(pid) {
    const place = new Map();
    waiting.forEach((w, i) => { if (w.project === pid) place.set(w.card, i + (building ? 1 : 0)); });
    return cards.views(pid).map((c) => (place.has(c.id) && !(c.state === 'asking' && !cards.ready(c)) ? { ...c, queued: place.get(c.id) } : c));
  }
  // The line moved: every project that still has a card in it is told, for the place of each of its cards changed
  // though no card of it did.
  function lineMoved() {
    for (const pid of new Set(waiting.map((w) => w.project))) {
      try { notify(pid); } catch (e) { console.error(`[cards] ${e.message}`); }
    }
  }

  // The project's logins as its cards and the apps are told of them: id, name and site; a login the Vault no longer
  // has, or a locked Bitwarden's, is only its id.
  function loginsOf(c) {
    const ids = c?.logins || [];
    if (!ids.length) return [];
    let known = [];
    try { known = vault()?.list() || []; } catch { /* locked */ }
    return ids.map((id) => { const e = known.find((x) => x.id === id && (x.kind || 'login') === 'login'); return e ? { id, name: e.name, site: e.site } : { id }; });
  }
  const named = (c) => loginsOf(c).filter((x) => x.name);

  // The Chief's questions for a new or changed card: one short call with no tools (as the setup's help, ADR 112). None
  // to be had builds the card from the ask alone. Then the card waits in line for its run, one card at a time.
  // split: the owner's or a chat's ask for a new card, which may name several (#1510); not a change, nor a card made
  // from such an ask, so one ask never makes cards past the ones it named.
  async function askCard(pid, card, split = false) {
    const c = projectOf(pid);
    let got = null;
    asking.add(card.id);
    try {
      const apps = await appsConnected();
      const answer = await askClaude(cardsLib.questionsPrompt({ ask: card.ask, project: c?.name || c?.start || '', apps: apps.map((slug) => ({ slug, name: appName(slug) })), logins: named(c), card }), { ms: ASK_MS, what: 'for a card', system: cardsLib.QUESTIONS_SYSTEM });
      got = cardsLib.questionsOf(answer, apps);
      if (got && !split) { delete got.ask; delete got.more; }
    } catch (e) { console.error(`[cards] ${e.message}`); } finally { asking.delete(card.id); }
    if (cards.get(pid, card.id)?.state !== 'asking' || cards.get(pid, card.id)?.ask !== card.ask) return; // changed or removed meanwhile
    const now = cards.questions(pid, card.id, got, named(c));
    if (cards.ready(now)) queue(pid, card.id);
    // Each other card the ask named is a card of its own, asked about and built as any; on a full board, as many as fit
    // (the board's 12 cards are the limit New card says too).
    for (const ask of got?.more || []) {
      try { add(pid, ask, false, { by: card.askBy, hold: card.hold }); } catch (e) { console.warn(`[cards] ${e.message}`); break; }
    }
  }
  // The ask of each card whose questions are being made (by id), for a tool that waits for them (settled, #1885).
  const pending = new Map();
  const asked = (pid, card, split) => {
    const p = askCard(pid, card, split).catch((e) => console.error(`[cards] ${e.message}`)).finally(() => { if (pending.get(card.id) === p) pending.delete(card.id); });
    pending.set(card.id, p);
    return p;
  };
  // The card once its questions are asked, or as it is when `ms` has passed (a little over askClaude's 45 s: past it the
  // card simply waits on the board, as it did before the tools waited, #1885); null when it went meanwhile. A card with no
  // ask going is returned at once.
  async function settled(pid, cid, ms = settleMs) {
    const p = pending.get(cid);
    if (p) {
      let timer;
      await Promise.race([p, new Promise((resolve) => { timer = setTimeout(resolve, ms); timer.unref?.(); })]);
      clearTimeout(timer);
    }
    return cards.get(pid, cid);
  }

  // Add a card: the owner's New card, or a bot of the project or the Chief, from a chat. Its questions, if any,
  // wait on the board for the owner; with none it is built at once. by: who asks, 'owner', 'chief' or a bot's id, and
  // hold: the owner's go that a bot's ask after outside content waits for (#1874, cards.add).
  function add(pid, ask, split = true, { by = '', hold = null } = {}) {
    const card = cards.add(pid, { ask, part: !split, by, hold });
    asked(pid, card, split);
    return card;
  }
  // Change a card (#907): the owner's Change, or a bot or the Chief for the owner, by the card's id or title. The card
  // keeps what it was asked from; the Chief's questions about the change, if any, wait on the board.
  function change(pid, word, ask, { by = '', hold = null } = {}) {
    const card = cards.reask(pid, cards.find(pid, word).id, { ask, by, hold });
    endBuild(pid, card.id); // the run that read the old card is no use: its slot is free at once (#1869)
    asked(pid, card);
    return card;
  }
  // The owner's answer to a card's question: a card with every question answered is built.
  function answer(pid, cid, text) {
    const card = cards.answer(pid, cid, text);
    if (cards.ready(card)) queue(pid, cid);
    return card;
  }
  // The starter board's ticked cards (#810, ADR 129), made at Create: the setup answered what the Chief would ask, so
  // each is built at once from its ask. A full board keeps the cards it has.
  function starter(pid, from) {
    for (const s of (from?.cards || []).filter((x) => x.on)) {
      try {
        const card = cards.add(pid, { ask: s.ask });
        cards.questions(pid, card.id, { questions: [], apps: s.apps || [] });
        queue(pid, card.id);
      } catch (e) { console.error(`[cards] ${e.message}`); return; }
    }
  }
  function queue(pid, cid) {
    if (building?.project === pid && building?.card === cid) {
      // Its own run is at work. A card still `building` is what that run builds, and asks for nothing more; one that is
      // not (changed, or its Change closed, since) is built once that run ends, and its answer is dropped (#1869).
      if (cards.get(pid, cid)?.state !== 'building') building.again = true;
      return;
    }
    if (!waiting.some((x) => x.project === pid && x.card === cid)) { waiting.push({ project: pid, card: cid }); lineMoved(); }
    setTimeout(next, 0).unref?.();
  }
  // The run that builds the card (pid, cid) now ended, or any card of the project (cid omitted): the card was changed or
  // removed, or its project deleted. Its answer is dropped as it comes; what it frees is the one slot of card runs, at
  // once and not after the run's deadline (#1869).
  function endBuild(pid, cid = null) {
    if (building?.project === pid && (cid === null || building.card === cid)) stopCard();
  }
  // Remove a card, and the run that builds it, and its tile from the project's layout and the one Tidy up keeps: a tile of
  // a card that is gone is left out as a goal's or a team's is (ADR 124), and else it takes part in the settle and in the
  // 200 tiles a layout may hold.
  function remove(pid, cid) {
    cards.remove(pid, cid);
    endBuild(pid, cid);
    try { projects.of(pid).dropTile(`card:${cid}`); } catch { /* its project is gone */ }
  }
  // A project is deleted: its cards go with it, and the run that builds one.
  function drop(pid) {
    cards.drop(pid);
    seen?.drop(pid);
    endBuild(pid);
  }
  // The owner's Refresh: the card is built now, as a new one: the count of its failures that passed starts again (#1880).
  function refresh(pid, cid) {
    // Already in the line, or being built: it is built as it is, and its count of failures stays.
    if (waiting.some((x) => x.project === pid && x.card === cid) || (building?.project === pid && building?.card === cid)) return;
    cards.retry(pid, cid);
    queue(pid, cid);
  }
  // A login was added to the project: its cards that failed for want of one are built again, now (#1880). Its other
  // failed cards wait for their own rule.
  function loginsAdded(pid) {
    for (const card of cards.list(pid)) if (card.state === 'failed' && card.needsLogin) queue(pid, card.id);
  }
  // Close: a changed card is as it was, a new one goes. A card changed during its build was `building` before the
  // Change, and its run is over: it is built again, not left to the stuck rule (#1869).
  function close(pid, cid) {
    const wasBuilding = cards.get(pid, cid)?.was?.state === 'building';
    const card = cards.cancel(pid, cid);
    if (card && wasBuilding) queue(pid, cid);
    return card;
  }

  // What a build may take, the end of its run included; past it the build is given up on and its run killed (#1869).
  // The deadline is the run's own timeout and kills, so it falls only on a run that never reports its end.
  function withDeadline(promise, onLate) {
    let t;
    const late = new Promise((resolve, reject) => {
      t = setTimeout(() => { onLate(); reject(Object.assign(new Error(tr(language(), 'The build took too long.')), { timeout: true })); }, deadlineMs());
      t.unref?.();
    });
    return Promise.race([promise, late]).finally(() => clearTimeout(t));
  }
  async function next() {
    if (building || !waiting.length) return;
    const run = building = waiting.shift();
    const { project: pid, card: cid } = run;
    lineMoved();
    try {
      const card = cards.get(pid, cid);
      const c = projectOf(pid);
      if (!card || !c) return;
      // Changed while it waited: it is built once its questions are answered (askCard, answer), not before, and what it
      // was stays for Close (#1869).
      if (card.state === 'asking' && !cards.ready(card)) return;
      // A card that reads the web gets no key: its run reads neither the folder nor the logins (#1874).
      const logins = named(c);
      const started = cards.building(pid, cid, logins).startedAt;
      filesKey = card.apps?.length || cardsLib.readsOf(card, logins) === 'own' ? { key: crypto.randomBytes(24).toString('hex'), project: pid } : null;
      let got;
      try {
        const built = await withDeadline((async () => {
          // A card that reads connected apps is built once they are known: at boot they are not yet, and a build that
          // finds none would read the web in their place (#1869).
          if (card.apps?.length) { try { await appsKnown(); } catch { /* it is built with the apps it knows */ } }
          const now = cards.get(pid, cid);
          if (now?.state !== 'building' || now.startedAt !== started) return null; // changed or removed before its run started
          return buildCard({ card, project: c.name || c.start, files: filesKey?.key || null, logins: filesKey ? logins : [], onStep: (s) => { try { cards.step(pid, cid, s); } catch { /* removed meanwhile */ } } });
        })(), () => { console.error(`[cards] ${pid}/${cid} build timed out`); killCard(); });
        got = built === null ? null : cardsLib.cardOf(built);
      } catch (e) {
        // The card says it in a line of its own; the run's own words are the server's log (#1880).
        console.error(`[cards] ${pid}/${cid} ${e.message}`);
        const failure = failureOf(e, (cards.get(pid, cid)?.tries || 0) + 1);
        got = { error: said(language(), failure.line), ...(failure.transient ? { transient: true } : {}) };
      }
      const now = cards.get(pid, cid);
      if (got && now?.state === 'building' && now.startedAt === started) cards.built(pid, cid, got);
    } catch (e) {
      console.error(`[cards] ${e.message}`);
    } finally {
      building = null;
      filesKey = null;
      lineMoved();
      if (run.again) {
        const k = cards.get(pid, cid);
        if (k && (cards.ready(k) || k.state !== 'asking')) queue(pid, cid);
      }
      setTimeout(next, 0).unref?.();
    }
  }

  // The Chief's or a bot's refresh of a card (#1886, ADR 285), after work that changes what it counts: built now, as the
  // owner's Refresh builds it, but at most once an hour (by the card's last try), and never while it asks or is built or
  // waits for its turn. Throws with why, as `refused` says it. The card as it is, which waits in line now.
  function refreshBy(pid, word) {
    const card = cards.find(pid, word);
    if (card.state === 'asking') throw cardsLib.refused('Not refreshed: the card waits for the owner\'s answers. Only the owner answers.', 409, 'asking');
    if (card.state === 'building' || waiting.some((x) => x.project === pid && x.card === card.id) || (building?.project === pid && building?.card === card.id)) {
      throw cardsLib.refused('Not refreshed: the card is being built or waits for its turn to be built; it shows the new value when that ends.', 409, 'busy');
    }
    const tried = Date.parse(card.triedAt || card.at);
    const left = tried + TOOL_REFRESH_MS - now().getTime();
    if (left > 0) throw cardsLib.refused(`Not refreshed: the card was tried ${cardsLib.ageOf(card.triedAt || card.at, now()) || 'a moment ago'}, and a card is refreshed by a tool at most once an hour. Try again in ${Math.ceil(left / 60_000)} min.`, 429, 'too-soon');
    cards.retry(pid, card.id);
    queue(pid, card.id);
    return cards.get(pid, card.id);
  }
  // The owner looked at the project (#1886): it is seen now, and its cards older than their period are read at once, as
  // the sweep reads them (cards.due), so an open board is never a day or a week behind. Only the owner's own requests call it.
  function looked(pid) {
    const c = projectOf(pid);
    if (!c || c.archived) return;
    seen?.mark(pid);
    const at = now();
    for (const { card } of cards.due([pid], at, () => projectOf(pid)?.loginsAt, () => at.toISOString())) queue(pid, card.id);
  }

  // Each card is read again after its own period (EVERY: a day unless it says otherwise, never a manual one), while its
  // project runs, is not archived and was looked at in the last 7 days (#1886).
  // A card whose questions were never asked (botdot restarted meanwhile) is asked again, and one that waits to be built
  // (every question answered, or none) is queued, in the projects that run: the line is in memory only (#1869).
  function due(at = now()) {
    for (const { project, card } of cards.due(live().map((c) => c.id), at, (pid) => projectOf(pid)?.loginsAt, seen ? (pid) => seen.at(pid) : null)) queue(project, card.id);
    for (const c of live()) {
      // A new card asked again after a restart splits as its first ask would have (#1510); a change or a part never does.
      for (const card of cards.list(c.id)) if (card.state === 'asking' && !card.questions && !asking.has(card.id)) asked(c.id, card, !card.part && !card.earlier?.length);
    }
  }
  // Once at boot: no run is behind a card left building, for a run is a child of the process that ended, so it is built
  // again at once and not after STUCK_MS; then every card that waited in line (#1869).
  function resume() {
    seen?.seed(live().map((c) => c.id)); // a project with no record is given a week to be looked at (#1886)
    for (const { project, card } of cards.interrupted(live().map((c) => c.id))) queue(project, card.id);
    due();
  }
  // The sweep: once now, and every 5 minutes (BOT_DOT_CARDS_EVERY_MS). Explicit, so that requiring this file starts nothing.
  function start() {
    if (timer) return;
    try { resume(); } catch (e) { console.error(`[cards] ${e.message}`); }
    timer = setInterval(() => { try { due(); } catch (e) { console.error(`[cards] ${e.message}`); } }, Number(process.env.BOT_DOT_CARDS_EVERY_MS) || 5 * 60_000);
    timer.unref?.();
  }
  function stop() { if (timer) clearInterval(timer); timer = null; }

  const board = {
    cards, views, add, change, settled, answer, remove, drop, close, queue, refresh, refreshBy, looked, loginsAdded, starter, due, resume, start, stop, loginsOf,
    textSize: (pid, cid, size) => cards.textSize(pid, cid, size),
    every: (pid, cid, value) => cards.every(pid, cid, value),
    endBuild,
    filesKey: () => filesKey,
    building: () => building,
  };
  current = board;
  return board;
}

// The board made last: for code that cannot be handed one (the notes of project-manager.js), so that it never requires
// the HTTP route for it. null before one is made.
const board = () => current;

module.exports = { create, board, failureOf };
