// The Company's home (#672, ADR 110): a running project's page. Since #838 (ADR 132) its teams are rows of keys under
// the board, in place of the office floor's desks, and its own Needs you stands under the header; the Chief is reached
// from Home or with Esc. What follows tells of the floor as it was: its rooms and desks are gone.
// The header: its name and "Day N of 90". The floor: the Chief of Staff in a small glass office, one room per team and
// a dashed "New team" (the account's bots in no team stay in Bots, #816). The panel beside it is the To-do (#692: what
// waits for the owner and the project's to-do, filtered All, You, Bots or Done, and Add a task with who it is for, its day and how it
// repeats), or the team whose room was clicked. A narrow window has the floor in one column and the panel under it.
// Everything shown is the bots' states, asks and working lines the page already has: nothing new is asked of the
// server but the company's own routes. Under the header (#673): days 30, 60 and 90 on a line, the check-in that waits
// above the floor, the week's plan at the top of You, and the bot the Chief suggests as a dashed card on the floor.
// Above the floor (#690): each objective as the owner picked under "Show as" (a pace chart by default, a bar, or its
// status and steps), and on day 1 where it starts in place of a chart. The floor has the teams in its main area and
// the Chief and "New team" in a narrow column. At the floor's end, the Calendar tile (#695,
// company-calendar-view.js). A goal's pencil asks the Chief to change it (#819), in its chat docked on this screen.
(() => {
  const CROWN = '<svg class="cf-crown" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17 3 7l5 4 4-6 4 6 5-4-1 10z"/></svg>';
  const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const YOU = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>';
  // The team whose room was clicked: the panel shows it in place of You. null: You.
  let teamOpen = null;
  // The week's plan has its Change field open (#673).
  let changing = false;
  // The objective whose "Show as" menu is open (#690), or null.
  let menuFor = null;
  // A click outside the open "Show as" menu, or Escape, closes it, and the focus goes back to its button (board-menu.js).
  const goalMenuOwner = window.BoardMenu?.register({
    isOpen: () => menuFor !== null,
    contains: (t) => !!t?.closest?.('[data-cf-goal] .cf-menu, [data-cf-show]'),
    close: ({ focus }) => {
      const was = menuFor;
      menuFor = null;
      Company.redraw();
      if (focus) $(`[data-cf-show="${CSS.escape(was)}"]`)?.focus();
    },
  });
  // The objective whose "Update from an app" form is open (#699), or null; the connected apps, once asked.
  let sourceFor = null;
  let apps = null;

  // ---------- what the page knows of each bot ----------
  // What waits for the owner: the cards of Needs you (needs.js) and the bots that ask a question (unread.js).
  const needs = () => (typeof needsItems === 'function' ? batched(needsItems()) : []);
  const botOfNeed = (x) => x.bot?.id || null;
  const question = (b) => Unread.asks(b, !!b.running);
  function info() {
    const waits = new Map();
    for (const x of needs()) { const id = botOfNeed(x); if (id) waits.set(id, (waits.get(id) || 0) + 1); }
    return {
      asks: (id) => (waits.get(id) || 0) + (question(botById(id) || {}) ? 1 : 0),
      working: (id) => !!botById(id)?.running,
    };
  }
  // A bot's line: what it does now while it works, its question while it asks, else its state in a word.
  const lineOf = (b) => question(b) || (b.running ? liveLine(b) || tr('Working') : keyStatus(b).text);

  // ---------- the objectives (#690): each as its display shows it ----------
  const DISPLAYS = [['pace', () => tr('Pace chart')], ['bar', () => tr('Bar')], ['status', () => tr('Status')]];
  const PACE = { ahead: () => tr('Ahead'), on: () => tr('On track'), behind: () => tr('Behind') };
  // A goal's menu opens from "…" (MORE), as a card's does (project-cards.js): Show as, Update from an app, and Remove
  // (feature `objective-remove`), which takes the goal off the board at once and puts it back if the server refuses.
  const canRemove = () => (state.features || []).includes('objective-remove');
  const removingGoals = new Set();
  const numHTML = (o) => `<div class="cf-goal-num">${esc(String(o.current))}<span> / ${esc(String(o.target))}</span></div>`;
  const paceHTML = (p) => (p ? `<span class="cf-pace${p.state === 'behind' ? ' behind' : ''}">${PACE[p.state]()}</span>` : '');
  // Day 1: no chart yet, where it starts: the number to reach, the day, the first check-in.
  function startHTML(o, c) {
    const at = CompanyFloor.checkinDate(c.startedAt);
    return `<div class="cf-goal-start">${numHTML(o)}<div class="cf-goal-facts"><span>${tr('Day {n} of 90', { n: c.day || 1 })}</span>${at ? `<span>${tr('Check-in {date}', { date: esc(at.toLocaleDateString(I18n.locale, { day: 'numeric', month: 'short' })) })}</span>` : ''}</div></div>`;
  }
  function chartHTML(o, c) {
    const k = CompanyFloor.chart(o, c.day);
    const pts = k.actual.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
    const [tx, ty] = k.actual.at(-1);
    return `<div class="cf-chart"><div class="cf-plot">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        ${k.ticks.slice(0, 2).map((t) => `<line class="cf-tick" x1="${t.x.toFixed(2)}" y1="0" x2="${t.x.toFixed(2)}" y2="100"/>`).join('')}
        <line class="cf-base" x1="0" y1="100" x2="100" y2="100"/>
        <line class="cf-to" x1="${k.line[0]}" y1="${k.line[1]}" x2="${k.line[2]}" y2="${k.line[3].toFixed(2)}"/>
        ${k.actual.length > 1 ? `<polyline class="cf-actual" points="${pts}"/>` : ''}
      </svg><i class="cf-now" style="left:${tx.toFixed(2)}%;top:${ty.toFixed(2)}%"></i></div>
      <div class="cf-days"><b style="left:0">${tr('Day {n}', { n: 1 })}</b>${k.ticks.map((t) => `<span style="left:${t.x.toFixed(2)}%">${tr('Day {n}', { n: t.day })}</span>`).join('')}</div>
    </div>`;
  }
  function stepsHTML(o) {
    if (!o.steps?.length) return `<label class="cf-step${o.done ? ' done' : ''}"><input type="checkbox" data-cf-done="${esc(o.id)}"${o.done ? ' checked' : ''}><span>${tr('Done')}</span></label>`;
    return `<div class="cf-steps">${o.steps.map((x, i) => `<label class="cf-step${x.done ? ' done' : ''}"><input type="checkbox" data-cf-step="${esc(o.id)}" data-i="${i}"${x.done ? ' checked' : ''}><span>${esc(x.text)}</span></label>`).join('')}</div>`;
  }
  function goalHTML(o, c) {
    const show = CompanyFloor.displayOf(o);
    const numeric = o.target > 0;
    const p = CompanyFloor.pace(o, c.day);
    const ratio = numeric ? Math.max(0, Math.min(1, o.current / o.target)) : 0;
    let body;
    if (show === 'status' && !numeric) body = stepsHTML(o);
    else if (show === 'status') body = `<div class="cf-goal-status">${paceHTML(p) || `<span class="cf-pace">${tr('On track')}</span>`}<span class="cf-num">${esc(String(o.current))} / ${esc(String(o.target))}</span></div>`;
    else if (!numeric) body = stepsHTML(o);
    else if (CompanyFloor.firstDay(c)) body = startHTML(o, c);
    else if (show === 'bar') body = `<div class="cf-goal-info">${numHTML(o)}${paceHTML(p)}</div><div class="cf-bar big"><i style="width:${(ratio * 100).toFixed(1)}%"></i></div>`;
    else body = `<div class="cf-goal-info">${numHTML(o)}${paceHTML(p)}</div>${chartHTML(o, c)}`;
    const count = o.steps?.length ? `<span class="cf-n">${CompanyFloor.stepsDone(o)}/${o.steps.length}</span>` : '';
    const fromApp = numeric ? `<hr><button type="button" role="menuitem" data-cf-source="${esc(o.id)}">${tr('Update from an app')}</button>` : '';
    const menu = menuFor === o.id ? `<div class="cf-menu" id="cf-menu-${esc(o.id)}" role="menu">${DISPLAYS.map(([k, label]) => `<button type="button" role="menuitemradio" aria-checked="${show === k}" data-cf-display="${k}">${label()}</button>`).join('')}${fromApp}${canRemove() ? `<hr><button type="button" role="menuitem" class="danger" data-cf-remove="${esc(o.id)}">${tr('Remove')}</button>` : ''}</div>` : '';
    return `<section class="cf-goal ${show}" style="--c:${esc(o.color)}" data-cf-goal="${esc(o.id)}">
      <div class="cf-goal-head"><i class="cf-dot"></i><h2>${esc(o.name)}</h2>${count}${sourceHTML(o)}${canAsk() ? `<button type="button" class="icon-btn cf-goal-edit" data-cf-ask="${esc(o.id)}" aria-label="${tr('Change')}" aria-expanded="${asking?.id === o.id}">${PEN}</button>` : ''}<button type="button" class="icon-btn" data-cf-show="${esc(o.id)}" aria-label="${tr('More')}" aria-haspopup="menu" aria-expanded="${menuFor === o.id}"${menuFor === o.id ? ` aria-controls="cf-menu-${esc(o.id)}"` : ''}>${MORE}</button>${menu}</div>
      ${sourceFormHTML(o)}<div class="cf-goal-body">${body}</div>
    </section>`;
  }
  // ---------- asking the Chief to change a goal (#819) ----------
  // The pencil opens a field under the goal (a sheet from the bottom on a phone), as a Board tile's does (board.js
  // #430); Send makes a Chief chat that names the goal and opens it docked on this screen, where the talk goes on.
  const PEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/></svg>';
  const UP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
  const canAsk = () => (state.features || []).includes('objective-change');
  let asking = null; // { id, pop, dim, sending }
  function openAsk(o) {
    closeAsk();
    const sheet = matchMedia('(max-width: 760px)').matches;
    const pop = document.createElement('div');
    pop.className = `ask-pop${sheet ? ' ask-sheet' : ''}`;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', o.name);
    pop.innerHTML = `${sheet ? `<h2>${esc(o.name)}</h2>` : ''}<textarea rows="3" placeholder="${tr('What should change?')}"></textarea>
      <div class="row"><span></span><button type="button" class="send off" data-ask-send aria-label="${tr('Send')}">${UP}</button></div>`;
    const dim = sheet ? Object.assign(document.createElement('div'), { className: 'ask-dim' }) : null;
    if (dim) { dim.onclick = closeAsk; document.body.append(dim); }
    document.body.append(pop);
    asking = { id: o.id, pop, dim, sending: false };
    const ta = $('textarea', pop);
    const btn = $('[data-ask-send]', pop);
    ta.oninput = () => btn.classList.toggle('off', !ta.value.trim());
    ta.onkeydown = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeAsk(); }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendAsk(); }
    };
    btn.onclick = sendAsk;
    placeAsk();
    ta.focus();
  }
  function placeAsk() {
    if (!asking) return;
    const el = document.querySelector(`[data-cf-goal="${CSS.escape(asking.id)}"]`);
    if (!el) return closeAsk();
    if (asking.pop.classList.contains('ask-sheet')) return;
    const r = el.getBoundingClientRect();
    const w = Math.min(Math.max(300, r.width), innerWidth - 32);
    const h = asking.pop.offsetHeight;
    const below = r.bottom + 8 + h <= innerHeight - 8;
    asking.pop.style.width = `${w}px`;
    asking.pop.style.left = `${Math.max(16, Math.min(r.left, innerWidth - w - 16))}px`;
    asking.pop.style.top = `${below ? r.bottom + 8 : Math.max(8, r.top - 8 - h)}px`;
  }
  function closeAsk() {
    if (!asking) return;
    asking.pop.remove();
    asking.dim?.remove();
    asking = null;
    $$('[data-cf-ask][aria-expanded="true"]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  }
  async function sendAsk() {
    if (!asking || asking.sending) return;
    const { id, pop } = asking;
    const text = $('textarea', pop).value.trim();
    if (!text) return;
    asking.sending = true;
    let r;
    try { r = await api(Company.at(`/company/objectives/${encodeURIComponent(id)}/change`), { method: 'POST', body: { text } }); } catch (e) {
      if (asking?.pop === pop) asking.sending = false;
      return toast(e.message, true);
    }
    if (asking?.pop === pop) closeAsk(); // not another goal's ask, opened while this one went
    Dock.openChief(r.chatId); // docked on the Projects screen (dock.js)
  }
  document.addEventListener('pointerdown', (e) => {
    if (asking && !asking.dim && !asking.pop.contains(e.target) && !e.target.closest('[data-cf-ask]')) closeAsk();
  }, true);
  addEventListener('resize', () => placeAsk());
  document.addEventListener('scroll', () => placeAsk(), true);

  // ---------- where an objective's number comes from (#699) ----------
  const appName = (slug) => apps?.find((a) => a.slug === slug)?.name || slug.charAt(0).toUpperCase() + slug.slice(1).replace(/_/g, ' ');
  async function loadApps() {
    try { apps = ((await api('/connectors')).connections || []).filter((x) => x.status === 'ACTIVE').map((x) => ({ slug: x.toolkit, name: x.app?.name || '' })); } catch { apps = []; }
    apps = apps.filter((a, i) => apps.findIndex((b) => b.slug === a.slug) === i).map((a) => ({ ...a, name: a.name || appName(a.slug) }));
    Company.redraw();
  }
  // On the card: the app and when it last gave a number, or that its last read failed.
  function sourceHTML(o) {
    const s = o.source;
    if (!s) return '';
    const when = s.failed ? tr("Couldn't update") : s.readAt ? ago(s.readAt) : tr('Updating…');
    return `<span class="cf-src${s.failed ? ' failed' : ''}"${s.failed ? ` title="${esc(s.failed)}"` : ''}>${esc(appName(s.app))} · ${esc(when)}</span>`;
  }
  function sourceFormHTML(o) {
    if (sourceFor !== o.id) return '';
    const s = o.source;
    const stop = s ? `<button type="button" class="btn sm" data-cf-source-stop>${tr('Stop updating')}</button>` : '';
    const close = `<button type="button" class="icon-btn" data-cf-source-close aria-label="${tr('Close')}">${X}</button>`;
    if (!apps) return `<div class="cf-source">${tr('Loading…')}</div>`;
    if (!apps.length && !s) return `<div class="cf-source"><button type="button" class="btn sm" data-cf-source-connect>${tr('Connect an app')}</button>${close}</div>`;
    const list = s && !apps.some((a) => a.slug === s.app) ? [...apps, { slug: s.app, name: appName(s.app) }] : apps;
    return `<form class="cf-source" data-cf-source-form="${esc(o.id)}">
      <select name="app" id="cf-source-app" aria-label="${tr('App')}">${list.map((a) => `<option value="${esc(a.slug)}"${s?.app === a.slug ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
      <input name="what" id="cf-source-what" maxlength="120" required value="${esc(s?.what || '')}" placeholder="${tr('What to read')}" aria-label="${tr('What to read')}">
      <button type="submit" class="btn sm primary">${tr('Save')}</button>${stop}${close}
    </form>`;
  }
  const goalsHTML = (c) => {
    const shown = c.objectives.filter((o) => !removingGoals.has(o.id));
    return shown.length ? `<div class="cf-goals${shown.length === 1 ? ' one' : ''}">${shown.map((o) => goalHTML(o, c)).join('')}</div>` : '';
  };
  // ---------- the 90 days (#673): the timeline, the check-in, the week's plan, a new bot ----------
  const DECIDED = { keep: () => tr('Keep going'), change: () => tr('Change direction'), stop: () => tr('Stop') };
  const byChief = () => `<span class="cf-by">${chiefFigure('sm')}${esc(chiefTitle())}</span>`;
  // Days 30, 60 and 90 on a thin line, filled up to today; an answered day in the colour of its answer.
  function lineHTML(c) {
    const marks = [30, 60, 90].map((d) => {
      const k = c.checkins.find((x) => x.day === d);
      const cls = [k && k.decision, c.checkin?.day === d && 'due', d <= c.day && 'past'].filter(Boolean).join(' ');
      return `<span class="cf-mark${cls ? ` ${cls}` : ''}" style="left:${((d / 90) * 100).toFixed(2)}%"${k ? ` title="${esc(DECIDED[k.decision]())}"` : ''}><i></i><b>${tr('Day {n}', { n: d })}</b></span>`;
    }).join('');
    return `<div class="cf-line"><i class="cf-line-fill" style="width:${((Math.min(c.day - 1, 90) / 90) * 100).toFixed(2)}%"></i>${marks}</div>`;
  }
  // An ongoing project's check-in is its monthly review (#925).
  const checkinTitle = (d) => (state.company?.ongoing ? tr('Monthly review') : tr('Day {n} check-in', { n: d }));
  function checkinHTML(k) {
    return `<section class="cf-card cf-checkin"><div class="cf-card-head"><h2>${checkinTitle(k.day)}</h2>${byChief()}</div>
      <div class="cf-rows">${k.objectives.map((o) => `<div class="cf-row" style="--c:${esc(o.color)}"><i class="cf-dot"></i><span class="cf-row-text">${esc(o.name)}</span><span class="cf-num">${esc(String(o.current))} / ${esc(String(o.target))}</span><span class="cf-pace${o.onTrack ? '' : ' behind'}">${o.onTrack ? tr('On track') : tr('Behind')}</span></div>`).join('')}</div>
      <div class="cf-actions"><button type="button" class="btn ghost" data-cf-checkin="stop">${tr('Stop')}</button><span class="grow"></span><button type="button" class="btn" data-cf-checkin="change">${tr('Change direction')}</button><button type="button" class="btn primary" data-cf-checkin="keep">${tr('Keep going')}</button></div>
    </section>`;
  }
  function planHTML(c) {
    const p = c.plan;
    if (!p?.items.length || (p.approved && p.converted)) return ''; // approved and made to-dos: its items are in the list below (ADR 326); a server that does not make them still shows the plan
    const colorOfItem = (x) => c.objectives.find((o) => o.id === x.objective)?.color;
    // The team that does it (#696): its name in its colour.
    const teamOfItem = (x) => c.teams.find((t) => t.id === x.team);
    const teamChip = (t) => (t ? `<span class="cf-plan-team" style="--t:${esc(t.color)}">${esc(t.name)}</span>` : '');
    const actions = p.approved ? ''
      : changing ? `<form class="co-ask small" id="cf-change"><input name="text" autocomplete="off" maxlength="1000" aria-label="${tr('Change')}" /><button type="submit" class="co-go">${tr('Send')}</button></form>`
        : `<div class="cf-actions"><span class="grow"></span><button type="button" class="btn ghost sm" data-cf-plan-change>${tr('Change')}</button><button type="button" class="btn primary sm" data-cf-plan-approve>${tr('Approve')}</button></div>`;
    return `<section class="cf-plan${p.approved ? ' approved' : ''}"><div class="cf-card-head"><h3>${tr('This week')}</h3>${byChief()}</div>
      <ol class="cf-plan-items">${p.items.map((x) => `<li${colorOfItem(x) ? ` style="--c:${esc(colorOfItem(x))}"` : ''}><span class="cf-row-text">${esc(x.text)}</span>${teamChip(teamOfItem(x))}${colorOfItem(x) ? '<i class="cf-dot"></i>' : ''}</li>`).join('')}</ol>
      ${actions}
    </section>`;
  }
  // The bot the Chief suggests: a dashed card on the floor, in the colour of the team it would join.
  function suggestionHTML(c, s) {
    const color = c.teams.find((t) => t.id === s.team)?.color || '#8e7cff';
    return `<div class="cf-suggest" style="--c:${esc(color)}">${botFigure(color, 'idle', 'lg')}<div class="cf-suggest-text"><b>${esc(s.name)}</b>${s.why ? `<span>${esc(s.why)}</span>` : ''}</div>
      <div class="cf-actions"><button type="button" class="icon-btn" data-cf-suggest-no aria-label="${tr('Dismiss')}">${X}</button><button type="button" class="btn primary sm" data-cf-suggest-add>${Company.ICON.plus}${tr('Add')}</button></div></div>`;
  }

  // The teams in the main area; the Chief, a suggested bot and "New team" in a narrow column.
  function floorHTML(c, f) {
    const cards = window.ProjectCards ? ProjectCards.html(c) : '';
    const calendar = Company.onBoard(c, 'calendar') && c.phase === 'running' && Company.calendar && (state.features || []).includes('project-calendar') ? Company.calendar.tile(c) : '';
    // The teams are rows of keys above the board (#838, #1188: teamsHTML); the bot the Chief suggests stays on it.
    const files = Company.onBoard(c, 'files') && c.phase === 'running' && Company.files && (state.features || []).includes('project-files') ? Company.files.tile(c) : '';
    return `<div class="cf-floor bare">${cards}${c.suggestion ? `<div class="cf-side">${suggestionHTML(c, c.suggestion)}</div>` : ''}${calendar}${files}</div>`;
  }

  // ---------- the teams (#838, ADR 132, ADR 196): a row each above the objectives and the board (#1188) ----------
  // Folded by default: a team is one row (its faces with the lead first, its name, what it is at) that opens the team
  // chat. The chevron before it shows its bots as keys, the lead first with a crown; a key opens that bot's own chat.
  // ⋯ opens the team beside the board (its lead, its report). Which teams are unfolded is kept per project on this
  // device. The row or key whose chat is in the column is highlighted.
  const leadFirst = (t) => { const ids = t.bots.filter((id) => botById(id)); return ids.includes(t.lead) ? [t.lead, ...ids.filter((id) => id !== t.lead)] : ids; };
  // The keys of a project's page in reading order: 1-9 open its teams' chats (list.js, onListKey).
  const keysOf = (c) => (c?.teams || []).filter((t) => leadFirst(t).length).map((t) => (state.groups || []).find((g) => g.team === t.id)).filter(Boolean);
  const UNFOLD = 'botdot.teamsOpen';
  const unfoldedAll = () => { try { return JSON.parse(localStorage.getItem(UNFOLD) || '{}') || {}; } catch { return {}; } };
  const unfolded = (c) => { const v = unfoldedAll()[c?.id]; return Array.isArray(v) ? v : []; };
  function fold(c, teamId) {
    const all = unfoldedAll();
    const now = unfolded(c);
    all[c.id] = now.includes(teamId) ? now.filter((x) => x !== teamId) : [...now, teamId];
    try { localStorage.setItem(UNFOLD, JSON.stringify(all)); } catch {}
    Company.redraw();
  }
  const MORE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg>';
  const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  // A team's faces, the lead first with its crown, "+N" past three: on a team's row and on its chip under the title.
  const facesHTML = (ids) => ids.slice(0, 3).map((id, i) => { const b = botById(id); return `<i>${botFigure(b.color, b.state, 'sm', b.outfit, b.id)}${i === 0 && ids.length > 1 ? CROWN : ''}</i>`; }).join('') + (ids.length > 3 ? `<i class="sp-faces-n">+${ids.length - 3}</i>` : '');
  function teamsHTML(c, editor = false) {
    const docked = typeof Dock !== 'undefined' && Dock.docked();
    const open = unfolded(c);
    const keyHTML = (b, lead, teams) => {
      const st = keyStatus(b);
      const on = docked && state.view === 'bot' && state.botId === b.id;
      const many = teams > 1 ? `<span class="sp-teams-n" title="${esc(trn(teams, 'In {n} team', 'In {n} teams'))}">${teams}</span>` : '';
      return `<button type="button" class="key${on ? ' active' : ''}" data-cf-bot="${esc(b.id)}" title="${esc(b.name)}"><span class="key-head">${botFigure(b.color, b.state, '', b.outfit, b.id)}${lead ? CROWN : ''}${many}</span><span class="name">${esc(b.name)}</span>${keyState(st, st.kind === 'working' ? liveLine(b) : '')}</button>`;
    };
    const teamsOf = (id) => (c.teams || []).filter((t) => t.bots.includes(id)).length;
    const shown = (c.teams || []).filter((t) => leadFirst(t).length);
    const waits = Keypad.teamWaits(c, needs(), state.groups, state.bots.filter((b) => question(b)).map((b) => b.id));
    const rows = shown.map((t, n) => {
      const ids = leadFirst(t);
      const g = (state.groups || []).find((x) => x.team === t.id);
      const on = docked && state.view === 'group' && g && state.groupId === g.id;
      const unfold = open.includes(t.id);
      const faces = facesHTML(ids);
      const working = ids.filter((id) => keyStatus(botById(id)).kind === 'working').length;
      // Who waits (ADR 205): its bots by name, then its chat; a bot on several teams only on its home team.
      const w = waits[t.id] || { bots: [], chat: 0 };
      const who = [...w.bots.map((id) => botById(id)?.name).filter(Boolean), ...(w.chat ? [tr('Team chat')] : [])];
      const whoText = who.length > 2 ? `${who.slice(0, 2).join(', ')} +${who.length - 2}` : who.join(', ');
      const status = who.length ? `<span class="sp-st needs" title="${esc(who.join(', '))}">${esc(tr('Needs you: {who}', { who: whoText }))}</span>` : working ? `<span class="sp-st working">${esc(trn(working, '{n} working', '{n} working'))}</span>` : '';
      const d = n + 1;
      return `<section class="sp-team${unfold ? ' open' : ''}" style="--c:${esc(t.color || '#8e7cff')}">
        <div class="sp-team-head${on ? ' here' : ''}"><button type="button" class="sp-fold" data-cf-fold="${esc(t.id)}" aria-expanded="${unfold}" aria-label="${esc(tr('Members'))}" title="${esc(tr('Members'))}">${CHEVRON}</button><button type="button" class="sp-chip${on ? ' here' : ''}"${on ? ' aria-current="true"' : ''} data-cf-team-chat="${esc(t.id)}" title="${esc(d <= 9 ? `${t.name} · ${d}` : t.name)}"${d <= 9 && g ? ` aria-keyshortcuts="${d}"` : ''}><span class="sp-faces">${faces}</span><span class="sp-name">${esc(t.name)}</span>${status}</button><button type="button" class="icon-btn sp-more${teamOpen === t.id ? ' here' : ''}" data-cf-team="${esc(t.id)}" aria-label="${esc(t.name)}" title="${esc(t.name)}">${MORE}</button></div>
        ${unfold ? `<div class="sp-keys">${ids.map((id) => keyHTML(botById(id), id === t.lead && ids.length > 1, teamsOf(id))).join('')}<button type="button" class="key sp-join" data-cf-add="${esc(t.id)}" aria-label="${esc(tr('Add bots to {team}', { team: t.name }))}" title="${esc(tr('Add bots to {team}', { team: t.name }))}">${Company.ICON.plus}</button></div>` : ''}
      </section>`;
    }).join('');
    // The project's own bots in no team (ADR 233): their keys under the teams, "+" adding more; with none, "Add bot"
    // beside "New team".
    const own = (state.features || []).includes('project-bots') ? (c.bots || []).filter((id) => botById(id)) : null;
    const addBot = tr('Add bot');
    const ownRow = own?.length ? `<section class="sp-team sp-own"><div class="sp-keys">${own.map((id) => keyHTML(botById(id), false, 0)).join('')}<button type="button" class="key sp-join" data-cf-add-bot aria-label="${esc(addBot)}" title="${esc(addBot)}">${Company.ICON.plus}</button></div></section>` : '';
    const newTeam = editor ? '' : `<button type="button" class="sp-new" data-cf-new>${Company.ICON.plus}${tr('New team')}</button>`;
    const adds = `${newTeam}${own && !own.length ? `<button type="button" class="sp-new" data-cf-add-bot>${Company.ICON.plus}${esc(addBot)}</button>` : ''}`;
    return `<div class="sp-teams">${rows}${ownRow}<div class="sp-adds">${adds}</div></div>`;
  }
  // One chip per team under the project's title, on the board (ADR 245): a click opens the team's chat. Team stays the
  // way to who is in a team and who leads it (ADR 238). Needs you shows only when a team's bot or chat waits.
  function teamChipsHTML(c) {
    // Only a team whose chat exists: a tap that opened nothing would be a dead chip.
    const shown = (c.teams || []).filter((t) => leadFirst(t).length && (state.groups || []).some((g) => g.team === t.id));
    if (!shown.length) return '';
    const docked = typeof Dock !== 'undefined' && Dock.docked();
    const waits = Keypad.teamWaits(c, needs(), state.groups, state.bots.filter((b) => question(b)).map((b) => b.id));
    return `<div class="cf-teamchips">${shown.map((t) => {
      const ids = leadFirst(t);
      const g = (state.groups || []).find((x) => x.team === t.id);
      const on = docked && state.view === 'group' && g && state.groupId === g.id;
      const faces = facesHTML(ids);
      const w = waits[t.id] || { bots: [], chat: 0 };
      const asks = w.bots.length || w.chat;
      return `<button type="button" class="sp-chip${on ? ' here' : ''}"${on ? ' aria-current="true"' : ''} data-cf-team-chat="${esc(t.id)}" title="${esc(t.name)}"><span class="sp-faces">${faces}</span><span class="sp-name">${esc(t.name)}</span>${asks ? `<span class="sp-st needs">${esc(tr('Needs you'))}</span>` : ''}</button>`;
    }).join('')}</div>`;
  }
  // The same primary contact as the wide chat column (ADR 235), named before the owner writes.
  function fieldHTML(c) {
    const d = Dock.defaultChat();
    if (!d) return '';
    const bot = d.kind === 'bot' ? botById(d.id) : null;
    const head = bot ? botFigure(bot.color, bot.state, '', bot.outfit, bot.id) : chiefFigure();
    const text = bot ? bot.name : chiefTitle();
    return `<button type="button" class="kp-chief sp-field" data-sp-field title="${esc(text)}">${head}<span>${esc(text)}</span><i class="kp-send">${SEND_ARROW}</i></button>`;
  }
  // A project's own Needs you (#838): only the asks of its bots, as rows like Home's.
  function needsHTML(c, items) {
    if (!items.length) return '';
    const shown = items.slice(0, 3);
    // A member's ask is drawn under its lead (ADR 148): the lead's face, the member's words.
    const head = (x) => { const l = underLead(c, x); return l ? botFigure(colorOf(l), 'idle', '', outfitOf(l)) : x.bot ? botFigure(x.color, 'idle', '', outfitOf(x.bot)) : chiefFigure(); };
    const more = items.length - shown.length;
    return `<div class="kp-needs sp-needs" role="group" aria-label="${tr('Needs you')}">${shown.map((x, i) => needRowHTML(x, i, head(x))).join('')}${more ? `<button type="button" class="kp-needs-more" data-kp-more>${tr('+{n} more', { n: more })}</button>` : ''}</div>`;
  }
  // The lead a member's ask is drawn under in this project (ADR 148), or null.
  const underLead = (c, x) => { const id = Keypad.leadOf(c, x?.bot?.id); return id ? botById(id) : null; };
  // What stops its bots' work comes first (Keypad.blockersFirst): a missing app shows within the three rows.
  const projectNeeds = (c) => {
    const all = needs();
    const selected = Keypad.asksOf(all, c, Company.projects ? Company.projects() : [c], state.groups);
    if (!state.features.includes('project-overview') || !c.chiefChat) return Keypad.blockersFirst(selected);
    const keys = new Set(selected.map((x) => x.key));
    const chiefAsk = (x) => x.a?.chatId === c.chiefChat || (x.items || []).some(chiefAsk);
    return Keypad.blockersFirst(all.filter((x) => keys.has(x.key) || chiefAsk(x)));
  };

  // ---------- the panel: the To-do (#692), or a team ----------
  // The To-do's filter (All, You, Bots, Done) and what the Add field will give the new item: who it is for (null:
  // the owner), its due day and how it repeats. `menu` is the open picker under the field: 'who', 'when' or null.
  let filter = 'all';
  const fresh = () => ({ bot: null, due: '', repeat: null });
  let pick = fresh();
  // A day or a rhythm at the end of what is typed ("Call the bank tomorrow", "invoices every Monday", #1890) is read as it is
  // typed and shown in When; `dropped` is what the owner kept as plain text with its ×. What was picked by hand wins.
  let dropped = '';
  const adding = (typed) => CompanyFloor.adding(typed, state.bots, pick, { today: CompanyTodo.today(), skip: dropped });
  const typedNow = () => document.querySelector('#cf-add input')?.value || ''; // what the Add field holds while the floor is drawn again
  let menu = null;
  // The Add row's pickers are one owner of board-menu.js's Escape and outside click: both close, and the focus goes back to the button.
  const pickersOwner = window.BoardMenu?.register({
    isOpen: () => menu !== null,
    contains: (t) => !!t?.closest?.('#cf-who-menu, #cf-when-menu, [data-cf-who], [data-cf-when]'),
    close: ({ focus }) => {
      const was = menu;
      menu = null;
      Company.redraw();
      if (focus) $(was === 'who' ? '[data-cf-who]' : '[data-cf-when]')?.focus();
    },
  });
  const CAL ='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>';
  const FILTER = { all: () => tr('All'), you: () => tr('You'), bots: () => tr('Bots'), done: () => tr('Done') };
  const RHYTHMS = [['', () => tr('None')], ['day', () => tr('Daily')], ['week', () => tr('Weekly')], ['month', () => tr('Monthly')], ['days', () => tr('Custom')]];
  // A weekday's short name in the interface's language, Sunday 0 (1 November 2026 was a Sunday).
  const weekdayIn = (d, width) => new Date(Date.UTC(2026, 10, 1 + d)).toLocaleDateString(I18n.locale, { weekday: width, timeZone: 'UTC' });
  const weekday = (d) => weekdayIn(d, 'short');
  const rhythmLabel = (r) => (r.every === 'day' || (r.every === 'week' && r.days?.length === 7) ? tr('Daily')
    : r.every === 'week' ? (r.days || []).map(weekday).join(', ') : r.every === 'month' ? tr('Monthly') : tr('Every {n} days', { n: r.n }));
  // A day as a date, "3 Dec"; dueLabel says Today and Tomorrow in words.
  const dateLabel = (due) => new Date(`${due}T12:00:00Z`).toLocaleDateString(I18n.locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  function dueLabel(due) {
    const kind = CompanyTodo.dueKind(due, CompanyTodo.today());
    if (kind === 'today') return tr('Today');
    if (kind === 'tomorrow') return tr('Tomorrow');
    return dateLabel(due);
  }
  // The bots an item may be for: the project's, or every bot while it has no team.
  const projectBots = (c) => { const ids = new Set([...c.teams.flatMap((t) => t.bots), ...(c.bots || [])]); const in_ = state.bots.filter((b) => ids.has(b.id)); return in_.length ? in_ : state.bots; };
  const head = (b) => (b ? botFigure(colorOf(b), 'idle', 'sm', outfitOf(b)) : chiefFigure('sm'));
  const you = `<span class="cf-you sm">${YOU}</span>`;
  // An item's one chip (CompanyTodo.chip, #1887): that its bot works on it now, that it was sent to it today, its due day
  // (late in words, a repeating item's too), or none. A repeat is the small mark beside it, `repeatMark`.
  // With `todo-progress` "Working" is what a bot or the Chief recorded on the item (ADR 286), and the item's note and result are drawn.
  const hasProgress = () => !!state.features?.includes(CompanyTodo.PROGRESS);
  function chipParts(t) {
    const kind = CompanyTodo.chip(t, { running: !!(t.bot && botById(t.bot)?.running), progress: hasProgress() });
    if (kind === 'working') return { label: tr('Working'), cls: ' work' };
    if (kind === 'sent') return { label: tr('Sent'), cls: ' sent' };
    if (kind === 'late') return { label: tr('Late · {day}', { day: dueLabel(t.due) }), cls: ' late' };
    return kind ? { label: dueLabel(t.due), cls: '' } : null;
  }
  // What came out of an item (ADR 286): a small button under its text, named by the file, the card or "Run". A file opens in Files over
  // the project's folder, a card is scrolled to on the board, a run opens. The note is plain text: esc() draws it inert.
  const RESULT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5"/></svg>';
  function progressHTML(t) {
    if (!hasProgress()) return '';
    const note = CompanyTodo.note(t);
    const r = CompanyTodo.result(t, state.company?.cards);
    const label = r ? r.name || tr('Run') : '';
    return (note ? `<span class="cf-note">${esc(note)}</span>` : '')
      + (r ? `<button type="button" class="cf-result" data-cf-result="${esc(t.id)}" aria-label="${esc(tr('Open {name}', { name: label }))}">${RESULT}<span>${esc(label)}</span></button>` : '');
  }
  const REPEAT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>';
  const repeatMark = (t) => (t.repeat ? `<span class="cf-rep" role="img" aria-label="${esc(tr('Repeats {rhythm}', { rhythm: rhythmLabel(t.repeat) }))}" title="${esc(tr('Repeats {rhythm}', { rhythm: rhythmLabel(t.repeat) }))}">${REPEAT}</span>` : '');
  // Who added, edited or ticked an item when that was not the owner: one muted line under its text (#1887). A bot that is
  // gone is "a bot"; the Chief is "the Chief".
  const actorName = (who) => (who === 'chief' ? tr('the Chief') : botById(who)?.name || tr('a bot'));
  function attributionLine(t) {
    const a = CompanyTodo.attribution(t);
    if (!a) return '';
    const name = actorName(a.who);
    return a.kind === 'ticked' ? tr('Ticked by {name} · {when}', { name, when: ago(a.at) }) : a.kind === 'edited' ? tr('Edited by {name}', { name }) : tr('Added by {name}', { name });
  }
  // ---------- editing an item, and Undo (#1882, docs/decisions) ----------
  // The pieces of an open item are tappable, no new buttons: its text opens a field in the row, its chip (or the empty
  // spot where it would be) the When menu with quick picks, its head the Who menu. `editing` is { id, part }
  // with part 'text', 'when' or 'who'. Ticking keeps the item drawn a few seconds as "Done · Undo" (`lingering`), and
  // Delete takes it off the list at once and sends the DELETE after the same few seconds unless Undo (`deleting`):
  // nothing is added again, so no new id, no repeat chain lost and no second start of its bot (ADR 190).
  let editing = null;
  const lingering = new Map(); // id → { sent: the tick's answer, undone }
  const tickHolds = Undo.holds();
  const deleting = new Set(); // ids off the list: waiting for Undo, or sent and not answered
  const deleteHolds = Undo.holds();
  const QUICK = { tomorrow: () => tr('Tomorrow'), 'next-week': () => tr('Next week'), none: () => tr('No date'), stop: () => tr('Stop repeating') };
  const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';
  const itemOf = (id) => (state.company?.todos || []).find((x) => x.id === id);
  function todoHTML(t) {
    const kept = lingering.get(t.id);
    const x = kept?.undone ? { ...t, done: false } : t; // Undo of a tick: open again while botdot answers
    const bot = x.bot && botById(x.bot);
    const face = bot ? head(bot) : you;
    const id = esc(x.id);
    if (kept && !kept.undone) return `<div class="cf-row cf-todo done" data-cf-todo-row="${id}">${face}<span class="cf-row-text">${esc(x.text)}</span><span class="cf-undo">${tr('Done')} · <button type="button" data-cf-undo-done="${id}">${tr('Undo')}</button></span></div>`;
    if (editing?.id === x.id && editing.part === 'text') {
      return `<form class="cf-row cf-edit" id="cf-edit" data-cf-edit-for="${id}">${face}<input name="text" autocomplete="off" maxlength="300" value="${esc(x.text)}" aria-label="${tr('Edit')}"><button type="submit" class="icon-btn" aria-label="${tr('Save')}">${CHECK}</button><button type="button" class="icon-btn" data-cf-edit-cancel aria-label="${tr('Cancel')}">${X}</button></form>`;
    }
    const c = chipParts(x);
    const open = !x.done;
    // Who it is for is said, not only drawn: "For Bob" or "For you" (a button's name while its head opens the Who menu).
    const forWho = bot ? tr('For {name}', { name: bot.name }) : tr('For you');
    const faceHTML = open ? `<button type="button" class="cf-who" data-cf-head="${id}" aria-label="${esc(forWho)}" aria-expanded="${editing?.id === x.id && editing.part === 'who'}">${face}</button>` : `${face}<span class="sr-only">${esc(forWho)}</span>`;
    // The text names its tick: the checkbox is labelled by it, so a list of twenty reads twenty different items.
    const text = open ? `<button type="button" class="cf-row-text cf-edit-text" id="cf-text-${id}" data-cf-edit-text="${id}" title="${esc(tr('Edit'))}">${esc(x.text)}</button>` : `<span class="cf-row-text" id="cf-text-${id}">${esc(x.text)}</span>`;
    const by = attributionLine(x);
    const progress = progressHTML(x);
    const body = by || progress ? `<span class="cf-row-body">${text}${by ? `<span class="cf-by">${esc(by)}</span>` : ''}${progress}</span>` : text;
    // A chip with words is named by them; the empty one, a calendar, is "Due".
    const chip = open ? (c ? `<button type="button" class="cf-chip${c.cls}" data-cf-chip="${id}" aria-expanded="${editing?.id === x.id && editing.part === 'when'}">${esc(c.label)}</button>` : `<button type="button" class="cf-chip empty" data-cf-chip="${id}" aria-label="${esc(tr('Due'))}" aria-expanded="${editing?.id === x.id && editing.part === 'when'}">${CAL}</button>`)
      : c ? `<span class="cf-chip${c.cls}">${esc(c.label)}</span>` : '';
    return `<div class="cf-row cf-todo${x.done ? ' done' : ''}">${faceHTML}${body}${chip}${repeatMark(x)}<label class="cf-check"><input type="checkbox" data-cf-todo="${id}"${x.done ? ' checked' : ''} aria-labelledby="cf-text-${id}"></label><button type="button" class="icon-btn cf-del" data-cf-del="${id}" aria-label="${esc(tr('Delete {name}', { name: x.text }))}">${X}</button></div>`;
  }
  // What an item shows in the list: the row, "Deleted · Undo" in its place while the DELETE waits, nothing once sent;
  // under the row the Who or When menu it opened.
  function todoItemHTML(c, t) {
    if (deleting.has(t.id)) return deleteHolds.has(t.id) ? `<div class="cf-row cf-undo-row" data-cf-undo-row="${esc(t.id)}"><span class="cf-row-text cf-undo">${tr('Deleted')} · <button type="button" data-cf-undo-del="${esc(t.id)}">${tr('Undo')}</button></span></div>` : '';
    const menuOf = editing?.id === t.id && !t.done ? (editing.part === 'who' ? whoMenu(c, t) : editing.part === 'when' ? whenMenu(t.due || '', t.repeat || null, t) : '') : '';
    return todoHTML(t) + (menuOf ? `<div class="cf-menu-anchor${editing.part === 'who' ? ' who' : ''}">${menuOf}</div>` : '');
  }
  const whoMenu = (c, t) => `<div class="cf-menu" role="menu"><button type="button" role="menuitem" data-cf-edit-pick="" aria-current="${!t.bot}">${you}<span>${tr('You')}</span></button>${projectBots(c).map((b) => `<button type="button" role="menuitem" data-cf-edit-pick="${esc(b.id)}" aria-current="${t.bot === b.id}">${head(b)}<span>${esc(b.name)}</span></button>`).join('')}</div>`;
  // The When menu of the Add row (edit: null) and of an item's chip (edit: the item, with its quick picks on top): the
  // day, how it repeats, and on a weekly one its weekdays.
  function whenMenu(due, r, edit = null) {
    const a = (name) => `data-cf-${edit ? 'edit-' : ''}${name}`;
    const quick = edit ? `<div class="cf-quick">${CompanyTodo.quickPicks(edit).map((p) => `<button type="button" data-cf-quick="${p.key}">${QUICK[p.key]()}</button>`).join('')}</div>` : '';
    const days = r?.every === 'week' ? `<div class="cf-weekdays">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button type="button" class="${r.days.includes(d) ? 'on' : ''}" ${a('day')}="${d}" aria-pressed="${r.days.includes(d)}" aria-label="${esc(weekdayIn(d, 'long'))}">${esc(weekday(d))}</button>`).join('')}</div>` : '';
    const n = r?.every === 'days' ? `<label class="cf-every">${tr('Every {n} days', { n: `<input type="number" min="2" max="365" value="${r.n}" ${a('n')} aria-label="${tr('Days')}">` })}</label>` : '';
    return `<div class="cf-menu cf-when-menu"${edit ? '' : ` id="cf-when-menu" role="group" aria-label="${tr('Due')}"`}>${quick}<input type="date" value="${esc(due)}" ${a('due')}${edit ? ` data-cf-of="${esc(edit.id)}"` : ''} aria-label="${tr('Due')}">
      <div class="kit-seg">${RHYTHMS.map(([k, label]) => `<button type="button" class="${(r?.every || '') === k ? 'on' : ''}" aria-pressed="${(r?.every || '') === k}" ${a('rhythm')}="${k}">${label()}</button>`).join('')}</div>${days}${n}</div>`;
  }
  // What the Add button says: that adding the item sends its bot to work now, or starts it on a later day (ADR 190), else
  // "Add". The bot is the one "@Bot text" names, or else the Who pick; a day is the Due of When, or its rhythm's first.
  function addLabel(typed) {
    const a = adding(typed);
    const bot = botById(a.bot || pick.bot);
    const starts = CompanyTodo.startsBot(bot?.id, a.due, CompanyTodo.today(), a.repeat);
    if (starts === 'now') return esc(tr('Send to {bot}', { bot: bot.name }));
    if (starts === 'later') return esc(tr('Add · starts {bot} on {day}', { bot: bot.name, day: dateLabel(CompanyTodo.firstDay(a.repeat, a.due, CompanyTodo.today())) }));
    return tr('Add');
  }
  // What the When button says: the rhythm or the day, those picked by hand or else those read out of the typed words.
  const whenLabel = (a) => (a.repeat ? rhythmLabel(a.repeat) : a.due ? dueLabel(a.due) : '');
  function menuHTML(c) {
    if (menu === 'who') {
      return `<div class="cf-menu" id="cf-who-menu" role="menu"><button type="button" role="menuitem" data-cf-pick="">${you}<span>${tr('You')}</span></button>${projectBots(c).map((b) => `<button type="button" role="menuitem" data-cf-pick="${esc(b.id)}">${head(b)}<span>${esc(b.name)}</span></button>`).join('')}</div>`;
    }
    if (menu !== 'when') return '';
    return whenMenu(pick.due, pick.repeat); // only what its controls act on: the picks (a control takes the typed words over first, whenChange)
  }
  function todoPanelHTML(c) {
    const asks = filter === 'all' || filter === 'you';
    const items = CompanyTodo.shown(c.todos, filter, new Set(lingering.keys()));
    const rows = items.map((t) => todoItemHTML(c, t)).join('');
    const n = filter === 'done' ? 0 : CompanyTodo.open(items.filter((t) => !deleting.has(t.id))); // the to-do items only: what waits for the owner is in Needs you (ADR 245, 252)
    const who = pick.bot && botById(pick.bot);
    const when = whenLabel(adding(typedNow()));
    return `<div class="cf-panel-head" data-cf-todo-head><h2>${tr('To-do')}</h2>${n ? `<span class="cf-count">${n}</span>` : ''}</div>
      <div class="kit-seg cf-filters" role="group" aria-label="${tr('Show')}">${CompanyTodo.FILTERS.map((k) => `<button type="button" class="${filter === k ? 'on' : ''}" aria-pressed="${filter === k}" data-cf-filter="${k}">${FILTER[k]()}</button>`).join('')}</div>
      <div class="cf-todo-list" data-cf-todo-list="${esc(c.id)}">
      ${asks ? planHTML(c) : ''}
      <div class="cf-rows">${rows}</div>
      <div class="cf-add-wrap"><form class="co-ask small cf-add" id="cf-add"><button type="button" class="cf-who" data-cf-who aria-haspopup="menu" aria-expanded="${menu === 'who'}"${menu === 'who' ? ' aria-controls="cf-who-menu"' : ''} aria-label="${esc(who ? who.name : tr('You'))}">${who ? head(who) : you}</button><input name="task" autocomplete="off" maxlength="300" placeholder="${tr('Add a task')}" aria-label="${tr('Add a task')}" /><button type="button" class="cf-when${when ? ' set' : ''}" data-cf-when aria-haspopup="dialog" aria-expanded="${menu === 'when'}"${menu === 'when' ? ' aria-controls="cf-when-menu"' : ''} aria-label="${tr('Due')}">${when ? esc(when) : CAL}</button><button type="button" class="cf-when-clear" data-cf-when-clear hidden>×</button><button type="submit" class="co-go" data-cf-add-go>${addLabel('')}</button></form>
      ${menuHTML(c)}</div>
      ${decisionsHTML(c)}
      </div>`;
  }
  // The owner's decisions (#694): the last few, newest first, with their reason and day; Add a decision under them.
  const DECISIONS_SHOWN = 5;
  function decisionText(d) {
    if (d.by === 'checkin' && d.day && DECIDED[d.decision]) return `${checkinTitle(d.day)}: ${DECIDED[d.decision]()}`;
    return d.text;
  }
  function decisionsHTML(c) {
    const shown = (c.decisions || []).slice(-DECISIONS_SHOWN).reverse();
    const day = (at) => (at ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
    return `<section class="cf-decisions"><h3>${tr('Decisions')}</h3>
      ${shown.length ? `<ul class="cf-decision-list">${shown.map((d) => `<li class="cf-decision"><span class="cf-row-text">${esc(decisionText(d))}${d.why ? `<span>${esc(d.why)}</span>` : ''}</span><time>${esc(day(d.at))}</time><button type="button" class="icon-btn" data-cf-decision-x="${esc(d.id)}" aria-label="${tr('Remove')}">${X}</button></li>`).join('')}</ul>` : ''}
      <form class="co-ask small cf-add" id="cf-decide"><input name="decision" autocomplete="off" maxlength="600" placeholder="${tr('Add a decision')}" aria-label="${tr('Add a decision')}" /><button type="submit" class="co-go">${tr('Add')}</button></form>
    </section>`;
  }
  // How often the lead reports (#696), and its latest report.
  const REPORT_RHYTHMS = [['', () => tr('Off')], ['daily', () => tr('Daily')], ['twice-weekly', () => tr('Twice a week')], ['weekly', () => tr('Weekly')]];
  function reportHTML(team) {
    const combined = (state.features || []).includes('project-updates');
    const r = team.lastReport;
    if (combined && !r) return '';
    const by = r && botById(r.bot);
    return `<div class="cf-report-head"><span class="co-k">${tr('Reports')}</span>${combined ? '' : `<select class="co-asks" data-cf-report aria-label="${tr('Reports')}">${REPORT_RHYTHMS.map(([k, label]) => `<option value="${k}"${(team.report || '') === k ? ' selected' : ''}>${label()}</option>`).join('')}</select>`}</div>
      ${r ? `<div class="cf-report">${by ? botFigure(by.color, 'idle', 'sm', by.outfit) : ''}<div class="cf-report-text">${esc(r.text)}<span class="cf-report-at">${esc(msgTime(r.at))}</span></div></div>` : ''}`;
  }
  function teamHTML(c, team) {
    const o = CompanyFloor.objectiveOf(team, c.objectives);
    const members = team.bots.map(botById).filter(Boolean);
    return `<div class="cf-panel-head" style="--c:${esc(team.color)}"><i class="cf-dot"></i><h2>${esc(team.name)}</h2><button type="button" class="icon-btn" data-cf-close aria-label="${tr('Close')}">${X}</button></div>
      ${o ? `<div class="cf-team-kpi"><span>${esc(o.name)}</span><b>${esc(String(o.current))}<span> / ${esc(String(o.target))}</span></b></div>` : ''}
      <div class="cf-rows">${members.map((b) => `<div class="cf-row">
        <button type="button" class="cf-member" data-cf-bot="${esc(b.id)}">${botFigure(b.color, b.state, 'sm', b.outfit, b.id)}${b.id === team.lead && members.length > 1 ? CROWN : ''}<span class="cf-row-text"><b>${esc(b.name)}</b><span>${esc(lineOf(b))}</span></span></button>
        ${b.id === team.lead ? `<span class="cf-lead-chip">${CROWN}${tr('Lead')}</span>` : `<button type="button" class="btn sm ghost" data-cf-lead="${esc(b.id)}">${tr('Make lead')}</button>`}
      </div>`).join('')}</div>
      ${reportHTML(team)}`;
  }

  let boardFor = null;
  let teamFor = null;
  Company.steps.homeClosed = () => { boardFor = null; teamFor = null; Company.steps.settingsClosed?.(); };
  // Needs you as a board tile (overview-board, ADR 245): the cards and the questions waiting in this project, only
  // when something waits, and then always, first: what waits for the owner is never hidden from the page (ADR 252).
  function needsTileHTML(c) {
    const items = projectNeeds(c);
    ProjectOverview.refresh(c); // Needs you alone on the board still reads the snapshot its questions come from
    const questions = ProjectOverview.questions(c, items);
    return items.length || questions.length ? `<section class="cf-ov cf-needs" data-cf-needs><h2>${tr('Needs you')}</h2>${ProjectOverview.rows(questions)}${needsHTML(c, items)}</section>` : '';
  }
  // The page's header (one board, ADR 245): the name, then in a wide window Add card, Team and "...", where "..." holds the
  // project's settings and Tidy up; below it (1000 px and less) only "..." stands beside the name, with all of those, the
  // Chief, Search and the app's settings in it, so the name keeps its width.
  const WIDE = '(min-width: 1001px)';
  const openTeamView = (root, c) => { teamFor = c.id; root.scrollTop = 0; Company.redraw(); };
  function headActsHTML(c) {
    return `<span class="cf-acts"><span class="cf-wide cf-heads">${Company.chiefHTML()}</span>${window.ProjectCards?.addHTML(c, 'cf-wide') || ''}<button type="button" class="btn sm cf-wide" data-po-team>${tr('Team')}</button><button type="button" class="icon-btn cf-more" data-cf-head-more aria-haspopup="menu" aria-label="${tr('More')}" title="${tr('More')}">${MORE}</button></span>`;
  }
  function headItems(root, c) {
    const f = state.features || [];
    const wide = matchMedia(WIDE).matches;
    const mgr = f.includes('project-manager-bot') && c.lead ? botById(c.lead) : null;
    const waiting = Company.chiefWaiting?.(c) || 0;
    const chief = `${chiefTitle()}${waiting ? ` (${waiting})` : ''}`;
    return [
      ...(!wide && window.ProjectCards?.canAdd(c) ? [{ label: tr('Add card'), attr: 'data-head-add-card', run: () => window.ProjectCards.add() }] : []),
      ...(f.includes('project-settings') ? [{ label: tr('Project settings'), attr: 'data-head-settings', run: () => Company.openSettings() }] : []),
      ...(f.includes('board-tidy') && c.phase === 'running' ? [{ label: tr('Tidy up the board'), attr: 'data-head-tidy', run: () => Company.tidyBoard({}) }] : []),
      ...(!wide && f.includes('project-chief') ? [{ label: chief, attr: 'data-head-chief', run: () => Company.openProjectChief({}) }] : []),
      ...(!wide && mgr ? [{ label: `${tr('Project Manager')}: ${mgr.name}`, attr: 'data-head-manager', run: () => Dock.kinds.bot.open(mgr.id) }] : []),
      ...(!wide ? [
        { label: tr('Team'), attr: 'data-head-team', run: () => openTeamView(root, c) },
        { label: tr('Search'), attr: 'data-head-search', run: () => $('#search-btn')?.click() },
        { label: tr('App settings'), attr: 'data-head-app-settings', run: () => $('#more-btn')?.click() },
      ] : []),
    ];
  }
  function overviewHome(root, c) {
    const items = projectNeeds(c);
    const overview = ProjectOverview.html(c); // first: it reads the snapshot the questions come from
    const questions = ProjectOverview.questions(c, items);
    root.innerHTML = `<div class="cf-home po-home"><header class="cf-top"><h1>${Company.pickHTML(c.name || c.start)}</h1>${Company.gearHTML()}${Company.chiefHTML()}<button type="button" class="btn sm" data-po-team>${tr('Team')}</button><button type="button" class="btn sm" data-po-board>${tr('Board')}</button>${Company.railOn() ? Company.toolsHTML() : ''}</header>
      ${items.length || questions.length ? `<section class="po-section"><h2>${tr('Needs you')}</h2>${ProjectOverview.rows(questions)}${needsHTML(c, items)}</section>` : ''}
      ${overview}</div>${Company.railOn() ? fieldHTML(c) : ''}`;
    wire(root, c);
    ProjectOverview.wire(root, c);
    $('[data-po-team]', root).onclick = () => openTeamView(root, c);
    $('[data-po-board]', root).onclick = () => { boardFor = c.id; root.scrollTop = 0; Company.redraw(); };
  }

  function dispatchHTML(c) {
    if (!c.dispatch) return '';
    const p = c.dispatch;
    const name = (id) => state.bots.find((b) => b.id === id)?.name || id;
    const statuses = { queued: tr('Planned'), running: tr('Working'), 'needs-approval': tr('Needs you'), done: tr('Done'), failed: tr('Failed'), stopped: tr('Stopped') };
    const active = p.approved && p.steps.some((s) => ['queued', 'running', 'needs-approval'].includes(s.status)) && !p.steps.some((s) => ['stopped', 'failed'].includes(s.status));
    const available = (a) => !a ? '' : `<dl><dt>${tr('Available to this bot')}</dt>
      <dd>${tr('Allowed tools')}: ${esc(a.tools.join(', ') || tr('None'))}</dd>
      <dd>${tr('Connected apps')}: ${esc(a.connections.join(', ') || tr('None'))}</dd>
      <dd>${tr('Computer')}: ${a.computer ? tr('Yes') : tr('No')}</dd></dl>`;
    const recipient = (s) => s.team ? `${c.teams.find((t) => t.id === s.team)?.name || s.team} · ${name(s.bot)}` : name(s.bot);
    return `<section class="cf-plan"><div class="cf-card-head"><h2>${tr('Plan')}</h2><span>${esc(p.manager ? name(p.manager) : chiefTitle())}</span></div>
      <ol class="cf-plan-items">${p.steps.map((s) => `<li><div class="cf-row-text"><strong>${esc(recipient(s))}</strong><div>${esc(s.task)}</div><small>${tr('Tools it uses: {tools}', { tools: esc(s.tools.length ? s.tools.join(', ') : tr('None')) })}</small>${s.approvals?.length ? `<div><small>${tr('Needs you')}: ${esc(s.approvals.join(', '))}</small></div>` : ''}${available(s.available)}</div>
        ${s.outputRunId ? `<button type="button" class="btn sm" data-cf-dispatch-run="${esc(s.outputRunId)}">${tr('Done')}</button>` : `<span>${statuses[s.status] || ''}</span>`}</li>`).join('')}</ol>
      ${p.result ? `<p class="cf-row-text">${esc(p.result).replaceAll('\n', '<br>')}</p>` : ''}
      ${active ? `<div class="cf-actions"><button type="button" class="btn sm" data-cf-dispatch-stop="${esc(p.id)}">${tr('Stop')}</button></div>` : ''}
      ${p.approved ? '' : `<div class="cf-actions"><span class="grow"></span><button type="button" class="btn primary sm" data-cf-dispatch-review="${esc(p.id)}">${tr('Approve')}</button></div>`}</section>`;
  }

  function teamHome(root, c) {
    if ($('[data-pt-root]', root) && Company.teamSettings.hold(root)) return;
    root.innerHTML = `<div class="cf-home"><header class="cf-top"><h1>${Company.pickHTML(c.name || c.start)}</h1>${Company.chiefHTML()}<button type="button" class="btn sm" data-pt-back>${state.features.includes('overview-board') ? tr('Board') : tr('Overview')}</button></header>
      <div data-pt-root>${Company.teamSettings.html(c)}${teamsHTML(c, true)}</div></div>${Company.railOn() ? fieldHTML(c) : ''}`;
    const team = c.teams.find((t) => t.id === teamOpen);
    if (team) $('[data-pt-root]', root).insertAdjacentHTML('beforeend', `<aside class="cf-panel">${teamHTML(c, team)}</aside>`);
    wire(root, c);
    Company.teamSettings.wire(root, c);
    $('[data-pt-back]', root).onclick = () => { teamFor = null; teamOpen = null; Company.steps.settingsClosed?.(); root.scrollTop = 0; Company.redraw(); };
  }

  // ---------- drawing and wiring ----------
  // The page is built again whenever something it shows changes, and a rebuilt element is a new one: the focus would fall
  // to the page. So the focused element is named before the rebuild (focusKey) and found again after it (refocus): by its
  // first data-* attribute and its place among those, inside its tile; failing that its tile; failing that the title.
  const focusKey = (root) => {
    const a = document.activeElement;
    if (!a || a === root || !root.contains(a)) return null;
    const tile = a.closest('.bc-tile');
    const attr = a.classList.contains('bc-tile') ? null : [...a.attributes].find((x) => x.name.startsWith('data-'));
    return { tile: tile?.dataset.tile ?? null, attr: attr ? [attr.name, attr.value] : null, nth: attr ? [...(tile || root).querySelectorAll(`[${attr.name}="${attr.value.replace(/["\\]/g, '\\$&')}"]`)].indexOf(a) : 0 };
  };
  function refocus(root, key) {
    if (!key) return;
    const tile = key.tile != null ? [...root.querySelectorAll('.bc-tile')].find((t) => t.dataset.tile === key.tile) : null;
    const scope = tile || root;
    const same = key.attr && scope && [...scope.querySelectorAll(`[${key.attr[0]}="${key.attr[1].replace(/["\\]/g, '\\$&')}"]`)];
    const target = same?.[Math.min(Math.max(key.nth, 0), same.length - 1)] || tile || $('h1', root);
    if (!target) return;
    if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) target.tabIndex = -1; // the title takes the focus, not the Tab
    target.focus({ preventScroll: true });
  }
  // What is half-typed on a project's page is that project's (#2638). A field is known by its selector and by what it is
  // of: a to-do, a goal, a card and its question, or the project itself. `drafts` holds, by project, the fields as they
  // stood when its page was last taken away, and what was open or picked in it (`held`); `heldFor` is the project the
  // page's own `pick`, `changing`, `editing` … are for now.
  const FIELDS = ['#cf-add input', '#cf-edit input', '[data-cf-edit-due]', '#cf-change input', '#cf-decide input', '#cf-source-app', '#cf-source-what', '#pc-ask input', '[data-pc-other] input'];
  const drafts = new Map();
  let heldFor = null;
  const fieldOf = (el) => { const f = el.closest('form')?.dataset || {}; return el.dataset.cfOf || f.cfEditFor || f.cfSourceForm || f.pcFor || (f.pcOther && `${f.pcOther}:${f.pcQ}`) || ''; };
  const draftOf = (pid) => { if (!drafts.has(pid)) drafts.set(pid, { fields: [], held: null }); return drafts.get(pid); };
  // Before the page is drawn over, by itself or by another screen: whether one of its fields has the focus.
  function keepFields(root) {
    const pid = $('.cf-home', root)?.dataset?.cfProject;
    if (!pid) return false;
    const fields = FIELDS.flatMap((sel) => $$(sel, root).map((el) => ({ sel, of: fieldOf(el), value: el.value, focus: document.activeElement === el })));
    draftOf(pid).fields = fields;
    return fields.some((k) => k.focus);
  }
  Company.steps.homeLeft = keepFields;
  // Another project than the last one drawn: what was open and picked is put away with that one, and this one's is back.
  function turnTo(pid) {
    if (heldFor === pid) return;
    if (heldFor) draftOf(heldFor).held = { pick, dropped, changing, editing: editing?.part === 'text' ? editing : null, source: sourceFor, ask: window.ProjectCards?.asking ?? null };
    const h = draftOf(pid).held;
    pick = h?.pick || fresh();
    dropped = h?.dropped || '';
    changing = !!h?.changing;
    editing = h?.editing || null;
    if (window.ProjectCards) window.ProjectCards.asking = h?.ask || null;
    sourceFor = h?.source || null;
    menu = null; menuFor = null;
    heldFor = pid;
  }
  // The fields' words back in the page just drawn. The focus only over a redraw: it is not taken when the owner comes back.
  function putFields(root, pid, focused) {
    for (const k of draftOf(pid).fields) {
      const el = $$(k.sel, root).find((x) => fieldOf(x) === k.of);
      if (!el) continue;
      el.value = k.value;
      if (focused && k.focus) el.focus();
    }
    draftOf(pid).fields = [];
  }
  // Words botdot refused, back in the field of the project they were typed in, with what was open or picked for them
  // (`held`): on the page, or for when the owner is back in it. `of`: what the field is of, as fieldOf says it.
  function putBack(pid, sel, value, held, of = '') {
    if (heldFor === pid) {
      if ('pick' in held) { pick = held.pick; dropped = held.dropped; }
      if ('changing' in held) changing = held.changing;
      if ('editing' in held) editing = held.editing;
      if ('ask' in held) window.ProjectCards.asking = held.ask;
      Company.redraw();
      const now = state.company?.id === pid && $$(sel).find((x) => fieldOf(x) === of);
      if (now) { now.value = value; now.dispatchEvent(new Event('input')); return; } // the Add button and When follow the words
    } else draftOf(pid).held = { ...draftOf(pid).held, ...held };
    draftOf(pid).fields = [...draftOf(pid).fields.filter((k) => k.sel !== sel || k.of !== of), { sel, of, value, focus: false }];
  }
  Company.steps.putBack = putBack;

  function home(root, c) {
    const focused = keepFields(root);
    const same = $('.cf-home', root)?.dataset?.cfProject === c.id;
    turnTo(c.id);
    if (state.features.includes('project-overview') && teamFor === c.id) return teamHome(root, c);
    // With overview-board (ADR 245) the board is the one project page; the overview's sections are its tiles.
    const one = state.features.includes('overview-board');
    if (state.features.includes('project-overview') && !one && boardFor !== c.id) return overviewHome(root, c);
    if (window.BoardView?.busy()) return; // a tile is dragged: drawn again once it is dropped
    const known = info();
    const f = { ...CompanyFloor.floor(c, state.bots, known), info: known };
    const team = teamOpen && c.teams.find((t) => t.id === teamOpen);
    if (!team) teamOpen = null;
    // The pieces the owner put on the board (#780); a project made before has them all.
    const days = c.day && Company.onBoard(c, 'days');
    const panel = team || Company.onBoard(c, 'todo');
    const focus = focused ? null : focusKey(root);
    const listTop = $(`[data-cf-todo-list="${CSS.escape(c.id)}"]`, root)?.scrollTop || 0; // the To-do list scrolls in its card on the canvas (#2044): drawn again, it stays where it was (of the same project)
    root.innerHTML = `<div class="cf-home" data-cf-project="${esc(c.id)}">
      <header class="cf-top"${one ? ' data-cf-ov-feed' : ''}><h1>${Company.pickHTML(c.name || c.start)}</h1>${days ? `<span class="cf-day">${tr('Day {n} of 90', { n: c.day })}</span>` : ''}${one ? headActsHTML(c) : `${Company.gearHTML()}${Company.tidyHTML()}${Company.chiefHTML()}${window.ProjectCards?.addHTML(c) || ''}${Company.railOn() ? Company.toolsHTML() : ''}`}</header>
      ${one ? teamChipsHTML(c) + needsTileHTML(c) : needsHTML(c, projectNeeds(c))}
      ${dispatchHTML(c)}
      ${one ? ['work', 'blockers'].filter((k) => Company.onBoard(c, k)).map((k) => ProjectOverview.tile(c, k)).join('') : ''}
      ${days ? lineHTML(c) : ''}
      ${(days || c.ongoing) && c.checkin ? checkinHTML(c.checkin) : ''}
      ${one ? '' : teamsHTML(c)}
      ${Company.onBoard(c, 'goals') ? goalsHTML(c) : ''}
      <div class="cf-main${panel ? '' : ' solo'}">${floorHTML(c, f)}${panel ? `<aside class="cf-panel${team ? '' : ' cf-todo-card'}">${team ? teamHTML(c, team) : todoPanelHTML(c)}</aside>` : ''}</div>
      ${one && Company.onBoard(c, 'replies') ? ProjectOverview.tile(c, 'replies') : ''}
    </div>${Company.railOn() ? fieldHTML(c) : ''}`;
    if (one) {
      $$('[data-po-team]', root).forEach((b) => (b.onclick = () => openTeamView(root, c)));
      $$('[data-cf-head-more]', root).forEach((b) => (b.onclick = () => Company.menuAt(b, headItems(root, c))));
      ProjectOverview.wire(root, c);
    } else if (state.features.includes('project-overview')) {
      $('.cf-top', root).insertAdjacentHTML('beforeend', `<button type="button" class="btn sm" data-po-back>${tr('Overview')}</button>`);
      $('[data-po-back]', root).onclick = () => { boardFor = null; root.scrollTop = 0; Company.redraw(); };
    }
    window.BoardView?.apply(root, c); // the tiles where the owner put them (#783, board-canvas-view.js)
    globalThis.BoardEdit?.apply(root, c); // the pencil on each tile (ADR 276, board-edit.js)
    const list = listTop && $('[data-cf-todo-list]', root);
    if (list) list.scrollTop = listTop;
    putFields(root, c.id, same);
    wire(root, c);
    refocus(root, focus);
  }
  function openTeam(id) { teamOpen = teamOpen === id ? null : id; Company.redraw(); }
  function wire(root, c) {
    Company.wirePick(root);
    $$('[data-cf-bot]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); setView('bot', b.dataset.cfBot); }));
    // The team's name opens its chat, docked in the bottom row (#697).
    $$('[data-cf-team-chat]', root).forEach((b) => (b.onclick = async (e) => {
      e.stopPropagation();
      const id = b.dataset.cfTeamChat;
      if (!(state.groups || []).some((g) => g.team === id)) {
        // A newly created team's project may arrive before the groups feed refresh.
        // Status updates may redraw the buttons while this read waits; only navigation cancels the action.
        const context = () => JSON.stringify([Company.place(), state.view, state.botId, state.groupId, state.chatId, teamFor, boardFor, !!$('[data-pt-root]', root), !!$('.ps-page', root)]);
        const before = context();
        state.groups = await loadGroups();
        if (state.company?.id !== c.id || context() !== before) return;
      }
      openTeamChat(id);
    }));
    // ⋯: the team chat's settings in the panel on the right (ADR 205), as a bot's settings; a botdot without team
    // chats keeps the team beside the board.
    $$('[data-cf-team]', root).forEach((b) => (b.onclick = () => {
      const g = (state.groups || []).find((x) => x.team === b.dataset.cfTeam);
      if (g) setView('groupsettings', g.id); else {
        if (state.features.includes('project-overview') && teamFor !== c.id) { teamFor = c.id; boardFor = null; teamOpen = null; root.scrollTop = 0; }
        openTeam(b.dataset.cfTeam);
      }
    }));
    $$('[data-cf-fold]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); fold(c, b.dataset.cfFold); }));
    $('[data-cf-new]', root)?.addEventListener('click', () => newTeam(c));
    $$('[data-cf-add-bot]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); addToProject(c); }));
    $$('[data-cf-add]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); addToTeam(c, b.dataset.cfAdd); }));
    $('[data-sp-field]', root)?.addEventListener('click', () => { Dock.openDefault(); requestAnimationFrame(() => $('#chat-row .view:not(.hidden) textarea')?.focus()); });
    const asks = projectNeeds(c).slice(0, 3);
    const box = $('.sp-needs', root);
    if (box) wireNeedRows(box, asks, openNeed, openNeedInChat);
    window.ProjectCards?.wire(root); // the cards made by Claude (#775)
    Company.calendar?.wire(root); // the Calendar tile (#695, company-calendar-view.js)
    Company.files?.wire(root); // the Files tile (company-files-view.js)
    $('[data-cf-close]', root)?.addEventListener('click', () => openTeam(null));
    $$('[data-cf-todo]', root).forEach((box) => (box.onchange = () => tick(box.dataset.cfTodo, box.checked)));
    $$('[data-cf-del]', root).forEach((b) => (b.onclick = () => dropTodo(b.dataset.cfDel)));
    $$('[data-cf-result]', root).forEach((b) => (b.onclick = () => openResult(b.dataset.cfResult)));
    $$('[data-cf-undo-done]', root).forEach((b) => (b.onclick = () => untick(b.dataset.cfUndoDone)));
    $$('[data-cf-undo-del]', root).forEach((b) => (b.onclick = () => undoDelete(b.dataset.cfUndoDel)));
    wireEdit(root, c);
    $$('[data-cf-filter]', root).forEach((b) => (b.onclick = () => { filter = b.dataset.cfFilter; const list = $('[data-cf-todo-list]', root); if (list) list.scrollTop = 0; Company.redraw(); }) /* another list: from its top */);
    // Every When control, opening it too, acts on a pick that took over what the typed words said (CompanyFloor.whenChange): the words that were
    // read leave the text and become the pick, whenever they were typed, so a menu left open while typing never acts on a rhythm it lacks.
    const takeWords = (change) => {
      const field = $('#cf-add input', root);
      const r = CompanyFloor.whenChange(field?.value || '', state.bots, pick, { today: CompanyTodo.today(), skip: dropped }, change);
      if (field) field.value = r.input;
      pick = { ...pick, due: r.due, repeat: r.repeat };
    };
    const whenAct = (change) => { takeWords(change); Company.redraw(); };
    // Who opens on its first item, When on its date field; pressed again, or on Escape, each gives the focus back to its button.
    const toggle = (which) => {
      menu = menu === which ? null : which;
      if (menu === 'when') takeWords((due, repeat) => ({ due, repeat }));
      Company.redraw();
      if (menu === 'who') window.BoardMenu?.focusFirst($('#cf-who-menu'));
      else if (menu === 'when') $('#cf-when-menu [data-cf-due]')?.focus();
      else $(which === 'who' ? '[data-cf-who]' : '[data-cf-when]')?.focus();
    };
    $('[data-cf-who]', root)?.addEventListener('click', () => toggle('who'));
    $('[data-cf-when]', root)?.addEventListener('click', () => toggle('when'));
    const whoEl = $('#cf-who-menu', root);
    if (whoEl && pickersOwner) whoEl.onkeydown = (e) => window.BoardMenu.keys(e, whoEl, pickersOwner);
    $$('[data-cf-pick]', root).forEach((b) => (b.onclick = () => { pick.bot = b.dataset.cfPick || null; menu = null; Company.redraw(); $('#cf-add input')?.focus(); }));
    $('[data-cf-due]', root)?.addEventListener('change', (e) => { const day = e.target.value; whenAct((_due, repeat) => ({ due: day, repeat })); });
    $$('[data-cf-rhythm]', root).forEach((b) => (b.onclick = () => whenAct((due, repeat) => ({ due, repeat: CompanyTodo.pickRhythm(b.dataset.cfRhythm, repeat, due) }))));
    $$('[data-cf-day]', root).forEach((b) => (b.onclick = () => whenAct((due, repeat) => ({ due, repeat: CompanyTodo.flipDay(repeat, Number(b.dataset.cfDay)) }))));
    $('[data-cf-n]', root)?.addEventListener('change', (e) => { const n = e.target.value; whenAct((due, repeat) => ({ due, repeat: CompanyTodo.everyN(repeat, n) })); });
    $$('[data-cf-lead]', root).forEach((b) => (b.onclick = () => send(`/company/teams/${encodeURIComponent(teamOpen)}`, 'PUT', { lead: b.dataset.cfLead })));
    $('[data-cf-report]', root)?.addEventListener('change', (e) => send(`/company/teams/${encodeURIComponent(teamOpen)}`, 'PUT', { report: e.target.value || null }));
    $$('[data-cf-checkin]', root).forEach((b) => (b.onclick = () => checkin(c.checkin, b.dataset.cfCheckin, b)));
    $('[data-cf-dispatch-review]', root)?.addEventListener('click', async (e) => {
      const button = e.currentTarget;
      button.disabled = true;
      if (!(await send('/company/dispatch/approve', 'POST', { review: button.dataset.cfDispatchReview }))) button.disabled = false;
    });
    $('[data-cf-dispatch-stop]', root)?.addEventListener('click', async (e) => {
      const button = e.currentTarget;
      button.disabled = true;
      if (!(await send('/company/dispatch/stop', 'POST', { review: button.dataset.cfDispatchStop }))) button.disabled = false;
    });
    $$('[data-cf-dispatch-run]', root).forEach((b) => (b.onclick = () => openRun(b.dataset.cfDispatchRun)));
    $('[data-cf-plan-approve]', root)?.addEventListener('click', (e) => { e.currentTarget.disabled = true; send('/company/plan/approve', 'POST', {}); });
    $('[data-cf-plan-change]', root)?.addEventListener('click', () => { changing = true; Company.redraw(); $('#cf-change input')?.focus(); });
    const change = $('#cf-change', root);
    if (change) {
      change.text.onkeydown = (e) => { if (e.key === 'Escape') { changing = false; Company.redraw(); } };
      change.onsubmit = async (e) => {
        e.preventDefault();
        const text = change.text.value.trim();
        if (!text) return;
        changing = false;
        change.text.value = '';
        if (!(await send('/company/plan/change', 'POST', { text }))) putBack(c.id, '#cf-change input', text, { changing: true });
      };
    }
    $$('[data-cf-ask]', root).forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      if (asking?.id === b.dataset.cfAsk) return closeAsk();
      const o = c.objectives.find((x) => x.id === b.dataset.cfAsk);
      if (o) { openAsk(o); b.setAttribute('aria-expanded', 'true'); }
    }));
    $$('[data-cf-show]', root).forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      const id = b.dataset.cfShow;
      menuFor = menuFor === id ? null : id;
      Company.redraw();
      if (menuFor) window.BoardMenu?.focusFirst($(`[data-cf-goal="${CSS.escape(id)}"] .cf-menu`));
      else $(`[data-cf-show="${CSS.escape(id)}"]`)?.focus();
    }));
    if (goalMenuOwner) $$('[data-cf-goal] .cf-menu', root).forEach((m) => (m.onkeydown = (e) => window.BoardMenu.keys(e, m, goalMenuOwner)));
    $$('[data-cf-display]', root).forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      const id = b.closest('[data-cf-goal]').dataset.cfGoal;
      menuFor = null;
      send(`/company/objectives/${encodeURIComponent(id)}`, 'PUT', { display: b.dataset.cfDisplay });
    }));
    $$('[data-cf-source]', root).forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      menuFor = null;
      sourceFor = b.dataset.cfSource;
      if (!apps) loadApps();
      Company.redraw();
    }));
    $$('[data-cf-remove]', root).forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      const id = b.dataset.cfRemove;
      menuFor = null;
      if (sourceFor === id) sourceFor = null;
      if (asking?.id === id) closeAsk();
      removingGoals.add(id);
      Company.redraw();
      send(`/company/objectives/${encodeURIComponent(id)}`, 'DELETE').finally(() => { removingGoals.delete(id); Company.redraw(); });
    }));
    const sourceSent = async (id, source) => { if (await send(`/company/objectives/${encodeURIComponent(id)}`, 'PUT', { source })) { sourceFor = null; Company.redraw(); } };
    $$('[data-cf-source-close]', root).forEach((b) => (b.onclick = () => { sourceFor = null; Company.redraw(); }));
    $$('[data-cf-source-stop]', root).forEach((b) => (b.onclick = () => sourceSent(b.closest('[data-cf-goal]').dataset.cfGoal, null)));
    $$('[data-cf-source-connect]', root).forEach((b) => (b.onclick = () => { sourceFor = null; apps = null; show({ view: 'connectors' }); }));
    $$('[data-cf-source-form]', root).forEach((form) => (form.onsubmit = (e) => {
      e.preventDefault();
      const what = form.what.value.trim();
      if (!what || !form.app.value) return;
      sourceSent(form.dataset.cfSourceForm, { app: form.app.value, what });
    }));
    $$('[data-cf-done]', root).forEach((box) => (box.onchange = () => send(`/company/objectives/${encodeURIComponent(box.dataset.cfDone)}`, 'PUT', { done: box.checked })));
    $$('[data-cf-step]', root).forEach((box) => (box.onchange = () => {
      const o = c.objectives.find((x) => x.id === box.dataset.cfStep);
      if (!o) return;
      send(`/company/objectives/${encodeURIComponent(o.id)}`, 'PUT', { steps: o.steps.map((x, i) => (i === Number(box.dataset.i) ? { ...x, done: box.checked } : x)) });
    }));
    $('[data-cf-suggest-add]', root)?.addEventListener('click', (e) => { e.currentTarget.disabled = true; send('/company/suggestion/add', 'POST', {}); });
    $('[data-cf-suggest-no]', root)?.addEventListener('click', () => send('/company/suggestion', 'DELETE'));
    $$('[data-cf-decision-x]', root).forEach((b) => (b.onclick = () => send(`/company/decisions/${encodeURIComponent(b.dataset.cfDecisionX)}`, 'DELETE')));
    const decide = $('#cf-decide', root);
    if (decide) decide.onsubmit = async (e) => {
      e.preventDefault();
      const d = CompanyFloor.decision(decide.decision.value);
      const button = decide.querySelector('.co-go');
      if (!d.text || button.disabled) return;
      button.disabled = true;
      const typed = decide.decision.value;
      decide.decision.value = '';
      if (!(await send('/company/decisions', 'POST', d.why ? d : { text: d.text }))) putBack(c.id, '#cf-decide input', typed, {});
      button.disabled = false;
    };
    const add = $('#cf-add', root);
    if (add) {
      // On every keystroke: the Add button's words, and what When shows (read from the typed words, with × to keep them as text).
      const label = () => {
        const go = $('[data-cf-add-go]', add);
        const text = addLabel(add.task.value);
        if (go && go.innerHTML !== text) go.innerHTML = text;
        const a = adding(add.task.value);
        const words = whenLabel(a);
        const when = $('[data-cf-when]', add);
        if (when) { const html = words ? esc(words) : CAL; if (when.innerHTML !== html) when.innerHTML = html; when.classList.toggle('set', !!words); when.classList.toggle('read', !!a.read); }
        const clear = $('[data-cf-when-clear]', add);
        if (clear) { clear.hidden = !a.read; if (a.read) clear.setAttribute('aria-label', tr('Keep “{words}” as text', { words: a.read })); }
      };
      add.task.addEventListener('input', label);
      $('[data-cf-when-clear]', add)?.addEventListener('click', () => { dropped = adding(add.task.value).read; label(); add.task.focus(); });
      label();
    }
    if (add) add.onsubmit = async (e) => {
      e.preventDefault();
      const t = adding(add.task.value);
      if (!t.text) return;
      const button = add.querySelector('.co-go');
      if (button.disabled) return;
      button.disabled = true;
      const typed = add.task.value;
      const was = pick;
      const kept = dropped;
      const bot = t.bot || pick.bot;
      add.task.value = ''; // before the answer: the floor drawn again keeps what the field holds
      pick = fresh();
      dropped = '';
      menu = null;
      const body = { text: t.text, ...(bot ? { bot } : {}), ...(t.due ? { due: t.due } : {}), ...(t.repeat ? { repeat: t.repeat } : {}) };
      if (!(await send('/company/todos', 'POST', body))) putBack(c.id, '#cf-add input', typed, { pick: was, dropped: kept });
      button.disabled = false;
    };
  }
  // A change to the company: the answer is the company as it is now. What the server refuses is said in its words.
  const send = (path, method, body) => sendTo(Company.at(path), method, body);
  // `url` is the whole address, the project already in it: a send held for Undo goes to the project it was made in.
  async function sendTo(url, method, body, more = {}) {
    try { Company.changed({ company: await api(url, { method, body, ...more }) }); return true; } catch (e) { toast(e.message, true); Company.redraw(); return false; }
  }
  // A result's tap (ADR 286): a file opens in Files over the project's folder, a card is scrolled to, a run opens.
  function openResult(id) {
    const c = state.company;
    const r = CompanyTodo.result(itemOf(id) || {}, c?.cards);
    if (!r) return;
    if (r.kind === 'run') return openRun(r.ref);
    if (r.kind === 'file') return c?.folder ? Files.openFolderFile({ folder: c.folder.name, name: c.name || c.start, color: c.color }, r.ref) : undefined;
    const tile = document.querySelector(`[data-pc-card="${CSS.escape(r.ref)}"]`);
    if (!tile) { toast(tr('That card is not on the board.')); return; }
    tile.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    tile.focus?.({ preventScroll: true });
  }
  const todoUrl = (id) => Company.at(`/company/todos/${encodeURIComponent(id)}`);

  // ---------- ticking, deleting and editing an item (#1882) ----------
  // A tick still goes out at once. The item stays drawn, struck through, for a few seconds as "Done · Undo" (the open
  // filters would drop it); Undo ticks it off again, which takes back a repeat's next item.
  function tick(id, done) {
    if (!done || filter === 'done') { send(`/company/todos/${encodeURIComponent(id)}`, 'PUT', { done }); return; }
    const sent = sendTo(todoUrl(id), 'PUT', { done: true });
    lingering.set(id, { sent, undone: false });
    tickHolds.start(id, () => { if (!lingering.get(id)?.undone) { lingering.delete(id); Company.redraw(); } });
    sent.then((ok) => { if (!ok && lingering.get(id)?.sent === sent) { tickHolds.cancel(id); lingering.delete(id); Company.redraw(); } });
    Company.redraw();
  }
  async function untick(id) {
    const kept = lingering.get(id);
    if (!kept) return;
    tickHolds.cancel(id);
    kept.undone = true;
    Company.redraw();
    await kept.sent;
    await sendTo(todoUrl(id), 'PUT', { done: false });
    lingering.delete(id);
    Company.redraw();
  }
  // Delete: off the list at once behind "Deleted · Undo", the focus on Undo; the DELETE goes after the hold, or as
  // the page is left. A refusal brings the item back with the error.
  function dropTodo(id) {
    const url = todoUrl(id);
    if (editing?.id === id) editing = null;
    deleting.add(id);
    deleteHolds.start(id, async ({ leaving }) => {
      Company.redraw(); // its line goes
      await sendTo(url, 'DELETE', undefined, leaving ? { keepalive: true } : {});
      deleting.delete(id);
      Company.redraw();
    });
    Company.redraw();
    document.querySelector(`[data-cf-undo-del="${CSS.escape(id)}"]`)?.focus();
  }
  function undoDelete(id) {
    if (!deleteHolds.cancel(id)) return;
    deleting.delete(id);
    Company.redraw();
    document.querySelector(`[data-cf-todo="${CSS.escape(id)}"]`)?.focus();
  }
  addEventListener('pagehide', () => { deleteHolds.flush(); });
  // What an edit sends: only what changed (CompanyTodo.changes), never `by`. The answer is the company as botdot has
  // it, since settle() may move the day (onto a repeat's rhythm, or to today for a repeat given to an undated item). A
  // move of the day or the bot of the owner's item for a bot says that the bot starts on it, worked out from the item
  // as botdot answers it (CompanyTodo.startLine, ADR 190).
  async function edit(id, want, { keepOpen = false } = {}) {
    const t = itemOf(id);
    if (!t) { editing = null; return Company.redraw(); }
    const patch = CompanyTodo.changes(t, want);
    const typed = want.text;
    const pid = state.company?.id;
    if (!keepOpen) editing = null;
    if (!Object.keys(patch).length) return Company.redraw();
    const before = { ...t };
    const was = t.text;
    if ('text' in patch) t.text = patch.text; // drawn at once, not the old words until botdot answers
    // A menu left open is not drawn again before the answer: a click on a button of it, that the blur of the date field
    // came before, would land on a button that is gone.
    if (!keepOpen || 'text' in patch) Company.redraw();
    if (await send(`/company/todos/${encodeURIComponent(id)}`, 'PUT', patch)) {
      const now = itemOf(id);
      const line = CompanyTodo.startLine(before, now);
      if (line) { const bot = botById(now.bot)?.name || ''; toast(line === 'today' ? tr('{bot} starts on it today', { bot }) : tr('{bot} starts on it on that day', { bot })); }
      return;
    }
    if ('text' in patch) { t.text = was; putBack(pid, '#cf-edit input', typed, { editing: { id, part: 'text' } }, id); if (state.company?.id === pid) focusEdit(); }
  }
  function focusEdit() { const input = $('#cf-edit input'); if (input) { input.focus(); input.select(); } }
  function wireEdit(root) {
    const open = (id, part) => { editing = editing?.id === id && editing.part === part ? null : { id, part }; Company.redraw(); if (part === 'text') focusEdit(); };
    $$('[data-cf-edit-text]', root).forEach((b) => (b.onclick = () => open(b.dataset.cfEditText, 'text')));
    $$('[data-cf-chip]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); open(b.dataset.cfChip, 'when'); }));
    $$('[data-cf-head]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); open(b.dataset.cfHead, 'who'); }));
    const form = $('#cf-edit', root);
    if (form) {
      const id = form.dataset.cfEditFor;
      const back = () => { editing = null; Company.redraw(); $(`[data-cf-edit-text="${CSS.escape(id)}"]`)?.focus(); };
      form.onsubmit = (e) => { e.preventDefault(); edit(id, { text: form.text.value }); };
      form.text.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); } };
      $('[data-cf-edit-cancel]', form).onclick = back;
    }
    const id = editing?.id;
    const t = id && itemOf(id);
    if (!t) return;
    $$('[data-cf-quick]', root).forEach((b) => (b.onclick = () => edit(id, CompanyTodo.quickPicks(t).find((p) => p.key === b.dataset.cfQuick)?.patch || {})));
    $$('[data-cf-edit-pick]', root).forEach((b) => (b.onclick = () => edit(id, { bot: b.dataset.cfEditPick })));
    // The date field fires `change` on each digit typed (a year typed is 0002, 0020, 0209, 2099), so the value is kept here
    // and sent once, on Enter, when the field loses the focus or when the menu closes (commitDue); a half-typed one is no value.
    const due = $('[data-cf-edit-due]', root);
    if (due) {
      due.addEventListener('change', (e) => { if (editing?.id === id) editing.due = e.target.validity.badInput ? undefined : e.target.value; });
      due.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commitDue(false); } });
      due.addEventListener('blur', (e) => { if (e.target.isConnected) commitDue(true); }); // not the blur of a field a redraw took away
    }
    $$('[data-cf-edit-rhythm]', root).forEach((b) => (b.onclick = () => edit(id, { repeat: CompanyTodo.rhythm(b.dataset.cfEditRhythm, t.due) }, { keepOpen: true })));
    $$('[data-cf-edit-day]', root).forEach((b) => (b.onclick = () => edit(id, { repeat: CompanyTodo.flipDay(t.repeat, Number(b.dataset.cfEditDay)) }, { keepOpen: true })));
    $('[data-cf-edit-n]', root)?.addEventListener('change', (e) => edit(id, { repeat: CompanyTodo.everyN(t.repeat, e.target.value) }, { keepOpen: true }));
  }
  // The day typed in the When menu of an item, sent once: false when there is none to send.
  function commitDue(keepOpen) {
    const was = editing;
    if (was?.part !== 'when' || was.due === undefined) return false;
    const due = was.due;
    was.due = undefined;
    edit(was.id, { due }, { keepOpen });
    return true;
  }
  // A click outside the open Who or When menu of an item, or Escape, closes it (a day typed in it is sent first).
  const closeItemMenu = () => { commitDue(false); editing = null; Company.redraw(); };
  document.addEventListener('click', (e) => { if (editing && editing.part !== 'text' && !e.target.closest?.('.cf-menu, [data-cf-chip], [data-cf-head]')) closeItemMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && editing && editing.part !== 'text') closeItemMenu(); });
  // The owner's answer at a check-in. Change direction opens a new chat with the Chief, the words started for them;
  // Stop says how many jobs it switched off.
  async function checkin(k, decision, button) {
    if (!k || button.disabled) return;
    button.disabled = true;
    let d;
    try { d = await api(Company.at('/company/checkins'), { method: 'POST', body: { day: k.day, decision } }); } catch (e) { toast(e.message, true); button.disabled = false; return; }
    Company.changed({ company: d.company });
    if (decision === 'stop') toast(trn(d.paused || 0, "Switched off {n} job of the project's bots.", "Switched off {n} jobs of the project's bots."));
    if (decision === 'change') {
      openChiefChat(null);
      const box = $('#view-chief form.composer')?.text;
      // The project by name (#1088): the Chief has several projects and this chat is a new one.
      const project = state.company?.name || state.company?.start || '';
      const words = state.company?.ongoing ? tr('Monthly review of {project}: I want to change direction.', { project }) : tr('Day {n} check-in of {project}: I want to change direction.', { n: k.day, project });
      if (box) { box.value = `${words} `; box.dispatchEvent(new Event('input')); box.focus(); }
    }
  }
  // "New team": a name and its bots, the first picked its lead; the bots in no team are offered first.
  function newTeam(c) {
    const inTeam = new Set(c.teams.flatMap((t) => t.bots));
    openBotPicker({
      title: tr('New team'),
      name: '',
      placeholder: '',
      bots: [...state.bots].sort((a, b) => inTeam.has(a.id) - inTeam.has(b.id)),
      max: 40,
      action: tr('Create'),
      hint: () => '',
      done: async (picked, name) => { Company.changed({ company: await api(Company.at('/company/teams'), { method: 'POST', body: { name, bots: picked } }) }); },
    });
  }

  // "+" at the end of a team's row: the account's other bots to tick, those in no team of this project first;
  // one in another team says which; it stays there too (ADR 199). "New bot" asks the Chief for one in this team, in a new
  // Chief chat with the words ready; with no other bot to offer, "+" goes there straight away.
  function addToTeam(c, id, after = () => {}) {
    const t = c.teams.find((x) => x.id === id);
    if (!t) return;
    const teamOf = new Map(c.teams.filter((x) => x.id !== t.id).flatMap((x) => x.bots.map((b) => [b, x.name])));
    const bots = state.bots.filter((b) => !t.bots.includes(b.id))
      .map((b) => (teamOf.has(b.id) ? { ...b, description: tr('In {team}', { team: teamOf.get(b.id) }) } : b))
      .sort((a, b) => teamOf.has(a.id) - teamOf.has(b.id));
    const askChief = () => {
      openChiefChat(null);
      const box = $('#view-chief form.composer')?.text;
      if (box) { box.value = `${tr('A new bot for the {team} team in {project}:', { team: t.name, project: c.name || c.start })} `; box.dispatchEvent(new Event('input')); box.focus(); }
    };
    if (!bots.length) return askChief();
    openBotPicker({
      title: tr('Add to {team}', { team: t.name }),
      bots,
      max: 40,
      action: tr('Add'),
      hint: () => '',
      more: { label: tr('New bot'), run: askChief },
      done: async (picked) => { Company.changed({ company: await api(Company.at(`/company/teams/${encodeURIComponent(t.id)}`), { method: 'PUT', body: { bots: [...t.bots, ...picked] } }) }); await after(); },
    });
  }

  // "Add bot" (ADR 233): the account's bots not in the project yet, to tick; they join it in no team. "New bot" asks
  // the Chief for one for the project, in a new Chief chat with the words ready; with no bot to offer, it goes there.
  function addToProject(c) {
    if (Company.teamSettings.busy(c.id)) return;
    const mine = new Set([...(c.teams || []).flatMap((t) => t.bots), ...(c.bots || [])]);
    const bots = state.bots.filter((b) => !mine.has(b.id));
    const askChief = () => {
      openChiefChat(null);
      const box = $('#view-chief form.composer')?.text;
      if (box) { box.value = `${tr('A new bot for {project}:', { project: c.name || c.start })} `; box.dispatchEvent(new Event('input')); box.focus(); }
    };
    if (!bots.length) return askChief();
    openBotPicker({
      title: tr('Add bot'),
      bots,
      max: 40,
      action: tr('Add'),
      hint: () => '',
      more: { label: tr('New bot'), run: askChief },
      done: async (picked) => Company.teamSettings.setBots(c, [...(c.bots || []), ...picked]),
    });
  }

  // The "Show as" menu closes on Escape and an outside click through goalMenuOwner (board-menu.js, above).

  Company.steps.home = home;
  // What waits for the owner of one bot, as its desk counts it: the tree of projects shows it too (#689).
  Company.asksOf = (id) => info().asks(id);
  // What waits for the owner in a whole project, as the rail's square counts it (Keypad.projectWaits, ADR 132): its
  // team bots' and its own bots' asks, the cards and questions of its team chats and the cards of its Chief chat.
  Company.waitsIn = (p) => Keypad.projectWaits(p, needs(), state.groups, state.bots.filter(question).map((b) => b.id));
  // The team's part of its chat's settings panel (groups.js renderGroupSettings, ADR 205): its goal, its lead and its
  // reports, for a team of the project on screen. null for any other.
  const teamHere = (id) => (state.company?.teams || []).find((t) => t.id === id) || null;
  Company.teamPanel = {
    team: teamHere,
    sig: (id) => { const t = teamHere(id); return t ? JSON.stringify([t.lead, t.report || '', t.lastReport?.at || null, CompanyFloor.objectiveOf(t, state.company.objectives)]) : ''; },
    html(id) {
      const t = teamHere(id);
      if (!t) return '';
      const o = CompanyFloor.objectiveOf(t, state.company.objectives);
      return `${o ? `<div class="cf-team-kpi"><span>${esc(o.name)}</span><b>${esc(String(o.current))}<span> / ${esc(String(o.target))}</span></b></div>` : ''}${reportHTML(t)}`;
    },
    wire(root, id) {
      $$('[data-cf-lead]', root).forEach((b) => (b.onclick = () => send(`/company/teams/${encodeURIComponent(id)}`, 'PUT', { lead: b.dataset.cfLead })));
      $('[data-cf-report]', root)?.addEventListener('change', (e) => send(`/company/teams/${encodeURIComponent(id)}`, 'PUT', { report: e.target.value || null }));
    },
    // "Add a bot" in the team chat's panel: the same picker as "+" at the end of the team's row (#1051).
    add(id, after) { if (teamHere(id)) addToTeam(state.company, id, after); },
    leadHTML(id, botId) {
      const t = teamHere(id);
      if (!t || (t.bots || []).length < 2) return '';
      return botId === t.lead ? `<span class="cf-lead-chip">${CROWN}${tr('Lead')}</span>` : `<button type="button" class="btn sm ghost" data-cf-lead="${esc(botId)}">${tr('Make lead')}</button>`;
    },
  };
  // Whether the page now up draws every one of `items` in its Needs you (the banner "Waiting for your OK" then stays away).
  Company.pageHolds = (items) => {
    const c = state.company;
    if (!c || !state.features.includes('overview-board') || !Company.onHome?.() || teamFor === c.id) return false;
    const shown = new Set(projectNeeds(c).slice(0, 3).map((x) => x.key)); // the three its Needs you draws (needsHTML); the rest are behind "+N more"
    return items.length > 0 && items.every((x) => shown.has(x.key));
  };
  // The keys of the project on screen, in reading order, while its page is up (#838): 1-9 open them, Esc the Chief.
  Company.spaceKeys = () => (Company.onProjectPage?.() ? keysOf(state.company) : null);
  // The floor also shows the bots' states, what waits for the owner, the Chief's line and the open team.
  // Which of the account's bots the project on screen draws live: its teams', its own, those of its open to-dos (the item shows whether the bot works) and those its overview names. Every
  // other bot's ticking working line draws nothing here.
  const projectBotIds = (c) => new Set([...(c?.bots || []), ...(c?.lead ? [c.lead] : []), ...(c?.teams || []).flatMap((t) => t.bots || []), ...(c?.todos || []).filter((t) => !t.done && t.bot).map((t) => t.bot), ...(typeof ProjectOverview !== 'undefined' ? ProjectOverview.bots(c?.id) : [])]);
  Company.steps.sig = () => {
    const mine = projectBotIds(state.company);
    return [unfolded(state.company), state.company?.bots || null, Company.calendar?.sig(), window.BoardView?.sig(), teamOpen, changing, menuFor, sourceFor, apps, filter, menu, pick, editing, [...lingering].map(([id, k]) => [id, k.undone]), [...deleting], deleteHolds.keys(),
      state.bots.map((b) => [b.id, b.name, b.color, !!question(b)]), // every bot: the pickers and the wait counts
      state.bots.filter((b) => mine.has(b.id)).map((b) => [b.id, b.state, !!b.running, question(b), b.running ? liveLine(b) : keyStatus(b).text]),
      needs().map((x) => x.key), state.view, state.botId, state.groupId, typeof Dock !== 'undefined' && Dock.docked(), (state.groups || []).map((g) => [g.id, g.team || null, !!g.asks]), state.botsKnown, boardFor, teamFor, Company.teamSettings?.sig(), typeof ProjectOverview !== 'undefined' ? ProjectOverview.sig(state.company?.id) : null];
  };
})();
