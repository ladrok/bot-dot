// Groups on the web page (Milestone 10; docs/api.md, "Groups"). A group is one chat with two to six bots, its
// members: the owner writes once, the botdot server gives the turns, and every reply stands under its bot's name.
// This file draws what the server says and decides nothing: the group's row in the list, its chat, its panel,
// and the picker that makes one from a bot's chat. Against a server without `groups` in `features` there are no
// groups and nothing here is offered.
// Loaded after app.js and the files split out of it (boot.js last), whose helpers it uses (api, state, esc, botById,
// the message box, the cards, the "New" line); they call the functions of this file where a group takes part: the
// list, the views, the feed.

// ---------- what the server says ----------

const hasGroups = () => state.features.includes('groups');
const groupById = (id) => state.groups.find((g) => g.id === id) || null;
// Its members that exist, in the group's order.
const groupMembers = (g) => (Array.isArray(g?.members) ? g.members : []).map(botById).filter(Boolean);
// Every group, each with what its chat holds now. A list that could not be read leaves the one the page has.
function loadGroups(current = () => true) {
  if (!hasGroups()) { state.groupsKnown = true; return Promise.resolve([]); }
  return api('/group-chats').then((list) => { if (current()) state.groupsKnown = true; return Array.isArray(list) ? list.filter((g) => g && typeof g.id === 'string') : []; }).catch(() => state.groups);
}
// A member's name and colour now, or as the server said them for a bot that is gone.
const memberName = (botId, said = '') => botById(botId)?.name || said || tr('A bot');
const memberColor = (botId, said = '') => botById(botId)?.color || said || '#888780';

// The line of each member at work, by its run: { groupId, botId, text, held, works }. The feed says it
// (`group_working_line`, `group_opening_line`, `group_run_waits`), and the chat's `working` when it is read; a
// run's end takes it away. With `working-line` in the server's `features` a turn's line is its working line
// (docs/api.md, "The working line"): the server's words for what the member is doing now, drawn as they come.
// The page has no words of its own for a step. `works`: this turn has a working line, so its opening line, which
// the server sends as before, is not drawn in its place. Until then, and against a server that sends a turn no
// working line, the line is the opening line.
const turnLines = new Map();
function sayTurnLine(runId, groupId, botId, more) {
  if (!runId) return;
  turnLines.set(runId, { text: '', held: false, works: false, ...(turnLines.get(runId) || {}), groupId, botId, ...more });
}
const turnLineOf = (groupId, botId) => [...turnLines.values()].find((l) => l.groupId === groupId && l.botId === botId)?.text || '';

// ---------- the list ----------

// A group's place in a category is counted among the groups only (docs/api.md, Groups), in the order of `order`.
// The pinned ones share one order with the pinned bots (Keypad.pin).
const groupsIn = (category, list = state.groups) => list.filter((g) => !(g.pinned > 0) && (g.category || '') === category).sort(byPlace);
// The categories of the list, A–Z: those of the bots and those of the groups. A category can hold groups and no bot.
const categoryNames = Keypad.categoryNames;
// What the search box finds a group by: its name, its category and its members' names.
const groupSearchText = (g) => `${g.name} ${g.category || ''} ${groupMembers(g).map((b) => b.name).join(' ')}`.toLowerCase();

// The picture of a group: its members' heads, the first three, each with the face of its state.
// A team's chat (#697) is a row of up to three faces, its lead first with the crown.
const TEAM_CROWN = '<svg class="team-crown" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17 3 7l5 4 4-6 4 6 5-4-1 10z"/></svg>';
function groupPicture(g, size = '') {
  if (g?.team) {
    const faces = groupMembers(g).slice(0, 3).map((b, i) => `<i>${Figure.svg(b.state || 'idle', b.color, b.outfit, b.id)}${i === 0 && b.id === g.lead && g.members.length > 1 ? TEAM_CROWN : ''}</i>`);
    return `<div class="group-pic team-pic ${size} n${Math.max(1, faces.length)}">${faces.join('') || `<i>${Figure.svg('idle', '#888780', null)}</i>`}</div>`;
  }
  const heads = groupMembers(g).slice(0, 3).map((b) => `<i>${Figure.svg(b.state || 'idle', b.color, b.outfit, b.id)}</i>`);
  if (!heads.length) heads.push(`<i>${Figure.svg('idle', '#888780', null)}</i>`); // its bots are all gone
  return `<div class="group-pic ${size} n${heads.length}">${heads.join('')}</div>`;
}
// What the picture is drawn from: it is drawn again when a member, its state, colour or hat changes.
const groupLook = (g) => JSON.stringify([g.lead || null, g.members?.length || 0, g.team ? groupMembers(g).filter((b) => b.running).length : 0, ...groupMembers(g).slice(0, 3).map((b) => [b.id, b.state, b.color, b.outfit || null])]);
// Opens a team's chat (#697), from its name on the Projects floor: on the Projects screen it docks in the bottom row.
function openTeamChat(teamId) {
  const g = state.groups.find((x) => x.team === teamId);
  if (g) setView('group', g.id);
}
// The line under a team chat's name: how many bots, and how many of them work now.
function teamLine(g) {
  const n = groupMembers(g).length;
  const at = groupMembers(g).filter((b) => b.running).length;
  return at ? `${trn(n, '{n} bot', '{n} bots')} · ${trn(at, '{n} working', '{n} working')}` : trn(n, '{n} bot', '{n} bots');
}

// A group's row in the list: the line under its name, the class that colours it, and what stands after its time.
// While a member works: who, and what it says it is doing. Else "… asks" when a member asks the owner something,
// with the mark in place of the dots. Else its newest reply, with the bot's name before it; before the first, nothing.
function groupLine(g) {
  const at = (Array.isArray(g.working) ? g.working : []).map(botById).find(Boolean);
  const dots = Unread.dots(Unread.count(g), memberColor(g.last?.botId, groupMembers(g)[0]?.color));
  if (at) return { who: at.name, prev: `${turnLineOf(g.id, at.id) || tr('Working')}…`, cls: 'working', after: dots };
  if (g.asks && typeof g.asks === 'object') {
    const text = typeof g.asks.text === 'string' ? plain(g.asks.text) : '';
    return { who: '', prev: text ? tr('{name} asks: {text}', { name: memberName(g.asks.botId, g.asks.botName), text }) : tr('{name} asks', { name: memberName(g.asks.botId, g.asks.botName) }), cls: 'asks', after: Unread.mark(memberColor(g.asks.botId)) };
  }
  if (g.last && typeof g.last === 'object') return { who: memberName(g.last.botId, g.last.botName), prev: plain(g.last.text) || (g.last.status === 'success' ? tr('Done.') : tr("Couldn't finish")), cls: '', after: dots };
  return { who: '', prev: '', cls: '', after: dots };
}
function groupContactHTML(g, wide = false) {
  const line = groupLine(g);
  const place = g.pinned > 0 ? `data-pin="${g.pinned}"` : `data-group="${esc(g.category || '')}" data-place="${groupsIn(g.category || '').indexOf(g) + 1}"`;
  // From 1001 px a group is a row of two lines like a bot: its name over its status (list.js, statusLine); below it, over its last message.
  const body = wide
    ? `<div class="grow"><div class="top"><span class="name">${esc(g.name)}</span></div>${statusLine(g)}</div>${line.after}`
    : `<div class="grow"><div class="top"><span class="name">${esc(g.name)}</span><span class="time">${esc(shortTime(g.last?.at))}</span>${line.after}</div>
        <div class="prev ${line.cls}">${line.who ? `<span class="who">${esc(line.who)}:</span> ` : ''}${esc(line.prev)}</div></div>`;
  return `
      <button class="contact ${state.view === 'group' && state.groupId === g.id ? 'active' : ''}" data-contact="group:${esc(g.id)}" data-kind="group" ${place} draggable="true" title="${esc(g.name)}">
        ${groupPicture(g)}
        ${body}
      </button>`;
}

// A group dragged in the list: shown where it lands right away, then saved; the list is read again either way.
async function placeGroup(g, body, said = '') {
  renderContacts();
  try {
    await api(`/group-chats/${encodeURIComponent(g.id)}`, { method: 'PUT', body });
    if (said) toast(said);
  } catch (e) { toast(e.message, true); refresh(); return false; }
  refresh();
  return true;
}
// Pin a group at a place among the pinned bots and groups (1 = first; one order, #276), the others making room.
// 0 unpins it: last among the groups of its category, as the server puts it.
function pinGroup(g, at) {
  if ((g.pinned || 0) === at) return renderContacts();
  const from = g.category || '';
  Keypad.pin(state.bots, state.groups, g, at);
  g.order = at > 0 ? 0 : Infinity;
  groupsIn(from).forEach((x, i) => { x.order = i + 1; });
  return placeGroup(g, { pinned: at });
}
// Put a group at a place among the groups of a category (1 = first), from another category or from the pinned ones.
function moveGroup(g, category, at) {
  const from = g.category || '';
  const wasPinned = g.pinned > 0;
  if (wasPinned) Keypad.pin(state.bots, state.groups, g, 0);
  const others = groupsIn(category).filter((x) => x !== g);
  others.splice(Math.min(at, others.length + 1) - 1, 0, g);
  g.category = category;
  others.forEach((x, i) => { x.order = i + 1; });
  if (from !== category) groupsIn(from).forEach((x, i) => { x.order = i + 1; });
  return placeGroup(g, { category, order: at, ...(wasPinned ? { pinned: 0 } : {}) }, from !== category ? tr('{name} moved to {category}', { name: g.name, category: category || tr('Other') }) : '');
}

// ---------- making and changing a group ----------

const GROUP_MAX = 6; // a group has two to six bots; the server refuses anything else in its own words
const TEAM_MAX = 40; // lib/company.js MAX.bots: a team's chat has as many as its team
// "Add a bot to this chat" is offered where a group can be made: the server has groups, and there is another bot.
const canMakeGroup = (bot) => hasGroups() && state.bots.some((b) => b.id !== bot.id);

// The picker of bots, in the page's dialog: rows to tick, at most `max`, and with `name` a name to give.
// done(picked, name) saves and rejects with the server's sentence, which is then shown here, with nothing lost.
// placeholder: what the empty name field shows.
// With more than PICK_SEARCH bots a search field filters the rows by name. [more]: a ghost button left in the foot,
// { label, run }, which closes the picker and runs (a team's "New bot", which asks the Chief).
const PICK_SEARCH = 8;
function openBotPicker({ title, bots, max, name = null, placeholder = tr('What the group is called'), hint, action, done, more = null }) {
  const m = openModal(`
    <form id="bot-picker" autocomplete="off">
      <div class="modal-head"><h2>${esc(title)}</h2><button type="button" class="btn ghost" data-dismiss>✕</button></div>
      <div class="modal-body">
        ${name === null ? '' : `<label class="field">${tr('Name')}<input type="text" name="name" maxlength="60" value="${esc(name)}" placeholder="${esc(placeholder)}"></label>`}
        ${bots.length > PICK_SEARCH ? `<input type="search" class="pick-search" name="search" autocomplete="off" placeholder="${tr('Search')}" aria-label="${tr('Search')}">` : ''}
        <div class="pick-bots">${bots.map((b) => `
          <button type="button" class="pick-bot" data-pick="${esc(b.id)}" aria-pressed="false">
            ${botFigure(b.color, 'idle', 'sm', b.outfit)}
            <span class="grow"><b>${esc(b.name)}</b>${b.description ? `<span class="faint">${esc(b.description)}</span>` : ''}</span>
            <i class="tick" aria-hidden="true"></i>
          </button>`).join('')}</div>
        <div class="faint pick-hint"></div>
        <div class="send-note hidden" role="alert"></div>
      </div>
      <div class="modal-foot">
        ${more ? `<button type="button" class="btn ghost left" data-pick-more>${esc(more.label)}</button>` : ''}
        <button type="button" class="btn" data-dismiss>${tr('Cancel')}</button>
        <button class="btn primary" disabled>${esc(action)}</button>
      </div>
    </form>`);
  const form = $('#bot-picker', m);
  const picked = []; // in the order they were ticked: the group's order
  const draw = () => {
    $$('[data-pick]', form).forEach((row) => {
      const on = picked.includes(row.dataset.pick);
      row.setAttribute('aria-pressed', String(on));
      row.disabled = !on && picked.length >= max; // full: nothing more can be ticked
    });
    $('.pick-hint', form).textContent = hint(picked.length);
    $('.btn.primary', form).disabled = !picked.length;
  };
  $$('[data-pick]', form).forEach((row) => (row.onclick = () => {
    const at = picked.indexOf(row.dataset.pick);
    if (at >= 0) picked.splice(at, 1); else if (picked.length < max) picked.push(row.dataset.pick);
    draw();
  }));
  const search = form.search;
  if (search) {
    search.oninput = () => {
      const q = search.value.trim().toLowerCase();
      $$('[data-pick]', form).forEach((row) => { row.hidden = !!q && !bots.find((b) => b.id === row.dataset.pick)?.name.toLowerCase().includes(q); });
    };
    search.onkeydown = (e) => { // Enter ticks the one row left, or does nothing: it never sends a half-picked form
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const shown = $$('[data-pick]', form).filter((row) => !row.hidden && !row.disabled);
      if (shown.length === 1) { shown[0].click(); search.value = ''; search.oninput(); }
    };
  }
  $('[data-pick-more]', form)?.addEventListener('click', () => { m.close(); more.run(); });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = $('.btn.primary', form);
    if (button.disabled) return;
    button.disabled = true;
    showBoxNote(form, '');
    try { await done([...picked], name === null ? '' : form.name.value); m.close(); } catch (err) { showBoxNote(form, err.message); button.disabled = false; }
  };
  draw();
  return m;
}

// "Add a bot to this chat", the small plus right of the name in a bot's chat: a new group of that bot and those
// picked, one to five, with the name given. The bot's own chat stays as it is. The new group is in the list, in
// that bot's category, and open.
function openGroupMaker(bot) {
  openBotPicker({
    title: tr('New group'),
    name: '',
    bots: state.bots.filter((b) => b.id !== bot.id).sort((x, y) => ((y.group || '') === (bot.group || '')) - ((x.group || '') === (bot.group || '')) || byPlace(x, y)), // its category's bots first
    max: GROUP_MAX - 1,
    action: tr('Create'),
    hint: (n) => (n ? trn(n + 1, '{n} bot in the group, with {name}.', '{n} bots in the group, with {name}.', { name: bot.name }) : tr('Pick one to five bots to join {name}. Its own chat stays as it is.', { name: bot.name })),
    done: async (picked, name) => {
      const made = await api('/group-chats', { method: 'POST', body: { name, members: [bot.id, ...picked] } });
      await refresh();
      if (made?.id && groupById(made.id)) setView('group', made.id);
    },
  });
}

// A change to the open group, saved at once. What the server refuses is said in its words.
async function changeGroup(g, body) {
  try { await api(`/group-chats/${encodeURIComponent(g.id)}`, { method: 'PUT', body }); flashSaved($('#view-groupsettings')); } catch (e) { toast(e.message, true); }
  await refresh();
}

// The group's panel, opened from the chat's title: its name, its members each with a way to take it out, "Add a
// bot", and "Delete this group", which deletes no bot (a team's chat: "Delete team", `team-chat-delete`). Every change
// saves by itself.
function renderGroupSettings() {
  const root = $('#view-groupsettings');
  const g = groupById(state.groupId);
  if (!root || !g) return;
  if (root.dataset.group !== g.id || !$('#gs-name', root)) {
    root.dataset.group = g.id;
    delete root.dataset.sig;
    // As a bot's settings (#635): its picture and name on top, then a row per member, and Delete in red at the end.
    root.innerHTML = `
      <div class="group-panel">
        <div class="set-head"><div id="gs-pic"></div><div class="set-name"><input type="text" id="gs-name" maxlength="60" autocomplete="off" aria-label="${esc(tr('Name'))}"></div></div>
        <div class="set-list" aria-label="${esc(tr('Members'))}">
          <div class="bs-group" id="gs-members"></div>
          <button type="button" class="bs-row bs-link" id="gs-add"><b>${tr('Add a bot')}</b><span class="bs-chev" aria-hidden="true">›</span></button>
        </div>
        <div class="set-list">
          <label class="bs-row"><b>${tr('Pinned')}</b>
            <span class="switch"><input type="checkbox" id="gs-pinned" aria-label="${esc(tr('Pinned below the Chief'))}"><span></span></span></label>
        </div>
        <div class="set-list gs-team hidden" id="gs-team"></div>
        <div class="set-list notes-list" aria-label="${esc(tr('Notes'))}">
          <div class="bs-group" id="gs-notes"></div>
          <div class="bs-row note-row">${noteKindSelect('decision', 'gs-note-kind')}<input type="text" id="gs-note-text" maxlength="${NOTE_MAX}" autocomplete="off" placeholder="${esc(tr('Add a note'))}" aria-label="${esc(tr('Add a note'))}"></div>
        </div>
        <div class="set-list"><button type="button" class="bs-row bs-link bs-danger" id="gs-delete"><b>${tr('Delete this group')}</b></button></div>
      </div>`;
    const name = $('#gs-name', root);
    name.value = g.name;
    name.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } };
    name.onchange = () => {
      const now = groupById(root.dataset.group);
      const to = name.value.replace(/\s+/g, ' ').trim();
      if (!now || to === now.name) return;
      if (!to) { name.value = now.name; return; } // a group has a name: an emptied box takes the old one back
      changeGroup(now, { name: to });
    };
    $('#gs-add', root).onclick = () => {
      const now = groupById(root.dataset.group);
      if (!now) return;
      // A team's chat adds to its team (`team-chat-members`): from its project's page with the team's own picker, which
      // says the team each bot is in and has "New bot" (#1051); elsewhere the account's other bots, as a group's.
      if (now.team && typeof Company !== 'undefined' && Company.teamPanel?.team(now.team)) return Company.teamPanel.add(now.team, refresh);
      if (now.team) return openBotPicker({
        title: tr('Add to {team}', { team: now.name }),
        bots: state.bots.filter((b) => !now.members.includes(b.id)).sort(byPlace),
        max: TEAM_MAX - now.members.length,
        action: tr('Add'),
        hint: () => '',
        done: async (picked) => { await api(`/group-chats/${encodeURIComponent(now.id)}`, { method: 'PUT', body: { members: [...now.members, ...picked] } }); await refresh(); },
      });
      openBotPicker({
        title: tr('Add a bot'),
        bots: state.bots.filter((b) => !now.members.includes(b.id)).sort(byPlace),
        max: GROUP_MAX - now.members.length,
        action: tr('Add'),
        hint: (n) => (n ? trn(now.members.length + n, '{n} bot in {name}.', '{n} bots in {name}.', { name: now.name }) : tr('A group has two to six bots.')),
        done: async (picked) => { await api(`/group-chats/${encodeURIComponent(now.id)}`, { method: 'PUT', body: { members: [...now.members, ...picked] } }); await refresh(); },
      });
    };
    // Pinned below the Chief on Home, last there, as a bot's switch; dragged on Home to move it.
    $('#gs-pinned', root).onchange = async (e) => {
      const now = groupById(root.dataset.group);
      if (!now) return;
      if (await pinGroup(now, e.target.checked ? [...state.bots, ...state.groups].filter((x) => x.pinned > 0 && x !== now).length + 1 : 0)) flashSaved(root);
    };
    const add = $('#gs-note-text', root);
    add.onkeydown = async (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const text = add.value.replace(/\s+/g, ' ').trim();
      const id = root.dataset.group;
      if (!text || !id) return;
      try { const d = await api(`/group-chats/${encodeURIComponent(id)}/notes`, { method: 'POST', body: { kind: $('#gs-note-kind', root).value, text } }); add.value = ''; takeGroupNotes(id, d.items); } catch (err) { toast(err.message, true); }
    };
    loadGroupNotes(g.id);
    $('#gs-delete', root).onclick = async () => {
      const now = groupById(root.dataset.group);
      // A team's chat deletes its team with it, on a server that does it (`team-chat-delete`): its bots stay.
      const asked = now?.team ? tr('Delete the team {name}?\n\nIts chat is erased. Its bots stay.', { name: now.name }) : now && tr('Delete the group {name}?\n\nIts chat is erased. No bot is deleted: each keeps its own chat.', { name: now.name });
      if (!now || !(await askFirst(asked, tr('Delete')))) return;
      try { await api(`/group-chats/${encodeURIComponent(now.id)}`, { method: 'DELETE' }); toast(tr('{name} deleted', { name: now.name })); } catch (e) { toast(e.message, true); return; }
      state.groups = state.groups.filter((x) => x.id !== now.id);
      leaveBot();
      refresh();
    };
  }
  const name = $('#gs-name', root);
  if (document.activeElement !== name && name.value !== g.name) name.value = g.name; // renamed elsewhere; not under the cursor
  const members = groupMembers(g);
  const team = g.team && typeof Company !== 'undefined' && Company.teamPanel?.team(g.team) ? Company.teamPanel : null; // a team of the project on screen (ADR 205)
  const sig = JSON.stringify([members.map((b) => [b.id, b.name, b.color, b.state, b.outfit || null]), state.bots.length, g.team || null, g.lead || null, team ? team.sig(g.team) : '', state.features || []]); // features read late redraw it
  $('#gs-pinned', root).checked = g.pinned > 0; // also when pinned or unpinned by a drag on Home
  if (root.dataset.sig === sig) return;
  root.dataset.sig = sig;
  $('#gs-pic', root).innerHTML = groupPicture(g, 'lg');
  // A team's chat: its members are its team's bots, changed here on a server that does it, never down to none.
  const teamBots = !!g.team && (state.features || []).includes('team-chat-members');
  const takeOut = (b, words) => `<button type="button" class="icon-btn sm" data-take-out="${esc(b.id)}" title="${esc(words)}" aria-label="${esc(words)}">✕</button>`;
  // Its lead is its team's: picked here from any page on a server that does it (`team-chat-lead`).
  const ownLead = !team && !!g.team && (state.features || []).includes('team-chat-lead') && members.length > 1;
  const leadHTML = (b) => (team ? team.leadHTML(g.team, b.id) : !ownLead ? ''
    : b.id === g.lead ? `<span class="cf-lead-chip">${TEAM_CROWN}${tr('Lead')}</span>` : `<button type="button" class="btn sm ghost" data-gs-lead="${esc(b.id)}">${tr('Make lead')}</button>`);
  $('#gs-members', root).innerHTML = members.map((b) => `
    <div class="bs-row member-row">${botFigure(b.color, b.state, 'sm', b.outfit, b.id)}<span class="grow">${esc(b.name)}</span>
      ${g.team ? `${leadHTML(b)}${teamBots && members.length > 1 ? takeOut(b, tr('Take {name} out of the team', { name: b.name })) : ''}` : takeOut(b, tr('Take {name} out of the group', { name: b.name }))}</div>`).join('')
    || `<p class="faint">${tr('Its bots are all gone. Add one, or delete the group.')}</p>`;
  const box = $('#gs-team', root);
  if (box) { box.innerHTML = team ? team.html(g.team) : ''; box.classList.toggle('hidden', !box.innerHTML); }
  if (team) team.wire(root, g.team);
  $$('[data-gs-lead]', root).forEach((b) => (b.onclick = () => {
    const now = groupById(root.dataset.group);
    if (now) changeGroup(now, { lead: b.dataset.gsLead });
  }));
  $$('[data-take-out]', root).forEach((b) => (b.onclick = () => {
    const now = groupById(root.dataset.group);
    if (now) changeGroup(now, { members: now.members.filter((id) => id !== b.dataset.takeOut) });
  }));
  // Nothing to add: the group is full, or every bot is in it. A team's chat adds to its team where the server does it
  // (#697 before): on its project's page always, as "New bot" asks the Chief for one.
  const others = state.bots.some((b) => !g.members.includes(b.id));
  $('#gs-add', root).classList.toggle('hidden', g.team ? !teamBots || !(team || (others && g.members.length < TEAM_MAX)) : g.members.length >= GROUP_MAX || !others);
  const del = $('#gs-delete', root);
  del.classList.toggle('hidden', !!g.team && !(state.features || []).includes('team-chat-delete'));
  del.innerHTML = `<b>${g.team ? tr('Delete team') : tr('Delete this group')}</b>`;
  name.disabled = !!g.team && !(state.features || []).includes('team-chat-rename'); // a team's chat is renamed with its team
}

// ---------- a group's notes (ADR 139) ----------

// What was settled in the group's chat, which every member's turn reads above the chat: in its panel, under its
// members. Each note is its kind and its line, changed where it stands (saved as the box is left) and removed by ✕.
// A note the owner wrote or changed stays as they wrote it; the others botdot and the members keep.
const NOTE_MAX = 240;
const NOTE_KINDS = ['decision', 'open', 'fact'];
const noteKindWord = (k) => ({ decision: tr('Decision'), open: tr('To do'), fact: tr('Fact') })[k] || k;
const noteKindSelect = (kind, id = '') => `<select class="note-kind"${id ? ` id="${id}"` : ''} aria-label="${esc(tr('Kind'))}">${NOTE_KINDS.map((k) => `<option value="${k}"${k === kind ? ' selected' : ''}>${esc(noteKindWord(k))}</option>`).join('')}</select>`;
let groupNotes = { id: null, items: [] };
const noteOrder = (items) => NOTE_KINDS.flatMap((k) => items.filter((i) => i.kind === k).sort((a, b) => String(a.at).localeCompare(String(b.at))));
async function loadGroupNotes(id) {
  try { takeGroupNotes(id, (await api(`/group-chats/${encodeURIComponent(id)}/notes`)).items); } catch { /* the panel shows what it had */ }
}
function takeGroupNotes(id, items) {
  groupNotes = { id, items: Array.isArray(items) ? items : [] };
  drawGroupNotes();
}
function drawGroupNotes() {
  const root = $('#view-groupsettings');
  const box = root && $('#gs-notes', root);
  if (!box || root.dataset.group !== groupNotes.id) return;
  if (box.contains?.(document.activeElement)) return; // not under the cursor: it is drawn again as the box is left
  const id = groupNotes.id;
  const save = async (noteId, body) => {
    try { takeGroupNotes(id, (await api(`/group-chats/${encodeURIComponent(id)}/notes/${encodeURIComponent(noteId)}`, { method: body ? 'PUT' : 'DELETE', body })).items); } catch (e) { toast(e.message, true); loadGroupNotes(id); }
  };
  box.innerHTML = noteOrder(groupNotes.items).map((n) => `
    <div class="bs-row note-row" data-note="${esc(n.id)}">${noteKindSelect(n.kind)}<textarea rows="1" maxlength="${NOTE_MAX}" aria-label="${esc(noteKindWord(n.kind))}">${esc(n.text)}</textarea>
      <button type="button" class="icon-btn sm" data-note-off title="${esc(tr('Remove'))}" aria-label="${esc(tr('Remove'))}">✕</button></div>`).join('');
  $$('[data-note]', box).forEach((row) => {
    const noteId = row.dataset.note;
    const was = groupNotes.items.find((n) => n.id === noteId);
    // A note is one line, shown whole: its box grows with it, and Enter ends it.
    const input = $('textarea', row);
    const fit = () => { if (input.style) { input.style.height = 'auto'; input.style.height = `${input.scrollHeight}px`; } };
    fit();
    input.oninput = fit;
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } };
    input.onchange = () => {
      const text = input.value.replace(/\s+/g, ' ').trim();
      if (!text) save(noteId, null);
      else if (text !== was?.text) save(noteId, { text });
    };
    input.onblur = () => setTimeout(drawGroupNotes, 0);
    $('select', row).onchange = (e) => save(noteId, { kind: e.target.value });
    $('[data-note-off]', row).onclick = () => save(noteId, null);
  });
}

// ---------- a group's chat ----------

// The chat that is open, as the server handed it out (GET /api/group-chats/:id/chat): the owner's messages and
// the replies by their id, the members at work, the open question and the stopped line. The page keeps none of
// its own: what the owner sends is drawn from the server's answer.
let groupChat = null; // { id, items: Map, more, working, asks, limit, loaded, want }
const GROUP_PAGE = 50;
const GROUP_REACH = 200; // the most one request reads: for a "New" line or a search match further back
const itemOrder = (a, b) => String(a.at).localeCompare(String(b.at)) || (a.type === b.type ? String(a.id).localeCompare(String(b.id)) : a.type === 'message' ? -1 : 1);
const chatItems = (chat) => [...chat.items.values()].sort(itemOrder);

// A page of the chat into what the page holds. The newest page says what is there now: an item it no longer has,
// from where it begins, is gone (a message taken back in another app). An older page only adds.
function takeGroupPage(chat, page, older = false) {
  const items = (Array.isArray(page?.items) ? page.items : []).filter((x) => x && typeof x.id === 'string' && (x.type === 'message' || (x.type === 'reply' && x.run)));
  if (!older) {
    const from = items[0]?.at;
    const ids = new Set(items.map((x) => x.id));
    for (const [id, x] of chat.items) if (!ids.has(id) && (!from || String(x.at) >= String(from))) chat.items.delete(id);
    const reaches = [...chat.items.values()].some((x) => from && String(x.at) < String(from)); // older pages are held: they say whether more is left
    if (!reaches) chat.more = page?.more === true;
    chat.working = (Array.isArray(page?.working) ? page.working : []).filter((w) => w && typeof w.botId === 'string');
    chat.asks = page?.asks && typeof page.asks === 'object' ? page.asks : null;
    chat.limit = page?.limit && typeof page.limit === 'object' ? page.limit : null;
    for (const w of chat.working) {
      const now = OpeningLine.follows(state.features) ? OpeningLine.text(w.workingLine) : '';
      if (now) sayTurnLine(w.runId, chat.id, w.botId, { text: now, works: true });
      else if (OpeningLine.text(w.openingLine) && !turnLines.get(w.runId)?.works) sayTurnLine(w.runId, chat.id, w.botId, { text: OpeningLine.text(w.openingLine) });
    }
  } else chat.more = page?.more === true;
  for (const x of items) chat.items.set(x.id, x);
  chat.loaded = true;
}
// A message of the owner's as the feed or an answer hands it to the page: kept when the page holds it already, or
// when it belongs to what the page holds. One from further back than that is left to the page that reads it:
// held alone, it would stand above replies that are not read yet, and "Earlier messages" would start from it.
function holdMessage(chat, m) {
  if (!m || typeof m.id !== 'string') return false;
  const oldest = chatItems(chat)[0];
  if (!chat.items.has(m.id) && chat.more && !(oldest && String(m.at) >= String(oldest.at))) return false;
  chat.items.set(m.id, { type: 'message', ...m });
  return true;
}
// Read the open group's chat (again). want: read this many of the newest, when more than the usual page.
async function loadGroupChat(id, want = 0) {
  if (!hasGroups() || !id) return;
  if (!groupChat || groupChat.id !== id) groupChat = { id, items: new Map(), more: false, working: [], asks: null, limit: null, loaded: false, want: GROUP_PAGE, asked: 0, taken: 0 };
  const chat = groupChat;
  chat.want = Math.min(Math.max(chat.want, want), GROUP_REACH);
  const mine = ++chat.asked;
  let page;
  try { page = await api(`/group-chats/${encodeURIComponent(id)}/chat?limit=${chat.want}`); } catch { return; } // away: the standing line says it
  if (groupChat !== chat || mine < chat.taken) return; // the chat was left, or a later answer is drawn already
  chat.taken = mine;
  takeGroupPage(chat, page);
  redrawGroup(id);
}
// The page before the oldest item held, put above it without moving what is on screen.
async function loadEarlier(button) {
  const chat = groupChat;
  const oldest = chat && chatItems(chat)[0];
  if (!oldest) return;
  if (button) button.disabled = true;
  let page;
  try { page = await api(`/group-chats/${encodeURIComponent(chat.id)}/chat?limit=${GROUP_PAGE}&before=${encodeURIComponent(oldest.id)}`); } catch (e) { toast(e.message, true); if (button) button.disabled = false; return; }
  if (groupChat !== chat) return;
  takeGroupPage(chat, page, true);
  const thread = $('#group-thread');
  const below = thread ? thread.scrollHeight - thread.scrollTop : 0;
  redrawGroup(chat.id);
  if (thread) thread.scrollTop = thread.scrollHeight - below;
}

// "Coder", "Coder and Reviewer", "Coder, Reviewer and Issue Writer".
const namesList = (names) => (names.length > 1 ? tr('{names} and {last}', { names: names.slice(0, -1).join(', '), last: names[names.length - 1] }) : names[0] || '');
// A message of the owner's waits for busy members: for whom. '' when it waits for nobody.
function waitsLine(m) {
  const names = (Array.isArray(m.waitsFor) ? m.waitsFor : []).map((id) => memberName(id));
  return names.length ? (names.length > 1 ? tr('Waits until {names} are free', { names: namesList(names) }) : tr('Waits until {names} is free', { names: namesList(names) })) : '';
}
// An owner's message nobody answered (`silent`, ADR 019): the members that had nothing to add. One faint line under
// the bubble: it notifies nobody and is no reply. '' when it was answered, or is still going.
function silentLine(m) {
  const names = (Array.isArray(m.silent) ? m.silent : []).map((id) => memberName(id));
  return names.length ? trn(names.length, '{names} had nothing to add', '{names} had nothing to add', { names: namesList(names) }) : '';
}
// What gave no turn (`noTurn`, ADR 019, #2017): under a reply whose hand-on named a paused member, a bot that is no
// member of the group, or members after its writer had left the group; and under the owner's own message that named a
// paused member or a bot that is no member (#2018, `paused` and `outside` only). One faint line each, in the words of
// the case, by the names as they were when it was read. It is no reply and notifies nobody. [] for none. The shape is
// { paused?: [{ id, name }], outside?: [{ id, name }], left?: { writer: { id, name }, named: [{ id, name }] } }.
function noTurnLines(noTurn) {
  const names = (list) => (Array.isArray(list) ? list : []).map((x) => (typeof x?.name === 'string' ? x.name : '')).filter(Boolean);
  const paused = names(noTurn?.paused), outside = names(noTurn?.outside), named = names(noTurn?.left?.named);
  const writer = typeof noTurn?.left?.writer?.name === 'string' ? noTurn.left.writer.name : '';
  return [
    paused.length ? trn(paused.length, '{names} is paused and got no turn.', '{names} are paused and got no turns.', { names: namesList(paused) }) : '',
    outside.length ? trn(outside.length, '{names} is not in this group.', '{names} are not in this group.', { names: namesList(outside) }) : '',
    writer && named.length ? trn(named.length, '{writer} is no longer in the group, so {names} got no turn.', '{writer} is no longer in the group, so {names} got no turns.', { writer, names: namesList(named) }) : '',
  ].filter(Boolean);
}
// A message none of whose turns has started, and that waits: for a busy member, or for Claude to be signed in.
// It is drawn at the end of the chat, faded, with "Take back", as a waiting message in a bot's chat is.
// A message whose busy members were all steered (ADR 253) still waits, until a run of theirs reads it.
const steeringIn = (m) => (Array.isArray(m.steering) ? m.steering : []).length > 0;
const waitsWhole = (m) => m.by !== 'chief' && m.canTakeBack === true && (!!waitsLine(m) || steeringIn(m) || signedOut.on);
// "Steer" under a waiting message: a server with `group-steer` hands it to the run of the busy member that is going.
const canSteerGroup = () => state.features.includes('group-steer');

// The name above a bot's message, in the bot's colour. A bot that is still there, its name opens its chat (the
// anchor's data-bot-link is handled in app.js); one that is gone is plain text.
function groupNameHTML(botId, color, name) {
  const style = `--c:${Unread.tint(color)}`;
  return botById(botId)
    ? `<a class="g-name" href="#bot/${encodeURIComponent(botId)}" data-bot-link="${esc(botId)}" style="${style}">${esc(name)}</a>`
    : `<div class="g-name" style="${style}">${esc(name)}</div>`;
}
// One message of the owner's in its place in the chat. A message whose first turns went and that still waits for
// a busy member says for whom, under it.
// An answer to a member's question (`question`) shows that question above it, with the head of the member that
// asked, unless it stands right under that reply (prev: the row before it); a tap goes to the question.
function groupMessageHTML(m, chat, prev = null) {
  const text = typeof m.text === 'string' ? m.text : '';
  const waits = waitsLine(m) || silentLine(m); // a message that waits is not over, so it is never both
  // The Project Manager's message (ADR 217): on the bots' side, never the owner's bubble, with the head and name of
  // the bot the owner picked (`as`, ADR 230), or the Chief's when the Chief wrote it.
  const as = m.by === 'chief' && m.as ? botById(m.as) : null;
  if (m.by === 'chief') return `<div class="bubble-row from-bot g-row" data-gmsg="${esc(m.id)}">
    ${as ? botFigure(as.color, 'idle', 'g-head', as.outfit, as.id) : botFigure(CHIEF_COLOR, 'idle', 'g-head', Figure.CHIEF)}
    <div class="stack">
      ${as ? groupNameHTML(as.id, as.color, as.name) : `<div class="g-name" style="--c:${Unread.tint(CHIEF_COLOR)}">${esc(chiefTitle())}</div>`}
      <div class="bubble from-bot" data-expand><div class="clamp">${escMentions(text, chat, true)}</div></div>
      <div class="bubble-meta${waits ? '' : ' on-hover'}">${waits ? `<span>${esc(waits)}</span>` : ''}${text ? copyBtn(text) : ''}</div>${noTurnHTML(m)}
    </div></div>`;
  return `<div class="bubble-row from-me" data-gmsg="${esc(m.id)}"><div class="stack mine">
    ${groupQuestionHTML(m.question, prev)}
    ${globalThis.Quote?.history(text) || ''}<div class="bubble from-me" data-expand data-text="${esc(text)}"><div class="clamp">${escMentions(text, chat)}</div>${filesHTML(Array.isArray(m.attachments) ? m.attachments : [], chat)}</div>
    <div class="bubble-meta${waits ? '' : ' on-hover'}">${waits ? `<span>${esc(waits)}</span>` : ''}${text ? copyBtn(text) : ''}</div>${noTurnHTML(m)}
  </div></div>`;
}
// Under the owner's message: what it named that got no turn, one faint line each (#2018), also when others replied.
const noTurnHTML = (m) => noTurnLines(m.noTurn).map((line) => `<div class="bubble-meta"><span>${esc(line)}</span></div>`).join('');
function groupQuestionHTML(q, prev) {
  if (!q || typeof q !== 'object' || typeof q.runId !== 'string' || typeof q.text !== 'string' || !q.text.trim()) return '';
  if (prev?.type === 'reply' && prev.run?.id === q.runId) return '';
  const bot = botById(q.botId) || { id: q.botId, color: memberColor(q.botId) };
  return `<button type="button" class="g-question" data-question="${esc(q.runId)}" title="${esc(memberName(q.botId, q.botName))}"><i>${botMark(bot)}</i><span>${esc(q.text)}</span></button>`;
}
// One waiting message, at the end of the chat: the owner's bubble, faded, for whom it waits, Steer while a busy member
// is still to be steered to, and the way back. Steered: "Steering…" in place of the line.
function groupWaitingHTML(m, chat) {
  const text = typeof m.text === 'string' ? m.text : '';
  const waits = waitsLine(m);
  const line = waits || (steeringIn(m) ? tr('Steering…') : tr('Waits until Claude is signed in'));
  const steer = waits && canSteerGroup() ? `<button type="button" data-steer="${esc(m.id)}">${tr('Steer')}</button>` : '';
  return `<div class="bubble-row from-me"><div class="stack mine">
    ${globalThis.Quote?.history(text) || ''}<div class="bubble from-me waits" data-text="${esc(text)}">${escMentions(text, chat)}${filesHTML(Array.isArray(m.attachments) ? m.attachments : [], chat)}</div>
    <div class="bubble-meta"><span>${esc(line)}</span>${steer}<button type="button" data-take-back="${esc(m.id)}">${tr('Take back')}</button></div>${noTurnHTML(m)}
  </div></div>`;
}
// One reply: its bot's head beside it and its bot's name above it, in the bot's colour. A reply that failed, was
// stopped or was cut says so under the same name. The answer buttons of the group's open question stand under
// the reply that asked (asks: that run's id).
function groupReplyHTML(r, asks = null, noTurn = null) {
  const failed = ['error', 'stopped', 'interrupted'].includes(r.status);
  const open = asks === r.id && !failed; // the group's one open question: its card stands under it
  const body = failed ? r.problem || friendlyProblem(r, r.result) : !open && r.questions?.length ? replyText(r, false) : r.result || tr('Done. (No written reply.)'); // a closed card's questions stand at its end
  const color = memberColor(r.botId, r.botColor);
  const bot = botById(r.botId);
  const meta = [msgTime(r.endedAt || r.startedAt), r.durationMs != null ? dur(r.durationMs) : null].filter(Boolean);
  return `<div class="bubble-row from-bot g-row" data-reply="${esc(r.id)}">
    ${botFigure(color, r.status === 'error' ? 'failed' : 'idle', 'g-head', bot?.outfit || null, bot?.id || '')}
    <div class="stack">
      ${groupNameHTML(r.botId, color, memberName(r.botId, r.botName))}
      ${groupAskedHTML(r)}
      <div class="bubble from-bot ${failed ? 'problem' : ''}"><div class="md">${md(body, failed ? null : r.botId, !failed)}</div>${failed ? '' : globalThis.docButton?.({ run: r.id }, body) || ''}${botFilesHTML(r.files)}${globalThis.Plan && r.plan ? Plan.replyHTML(r.plan) : ''}</div>
      ${failed ? '' : globalThis.inlineCardsHTML?.(r) || ''}
      ${learnedChips(r)}
      <div class="bubble-meta on-hover">${meta.map(esc).join(' · ')} · <button data-details="${esc(r.id)}">${tr('Details')}</button>${copyBtn(body)}</div>
      ${noTurnLines(noTurn).map((line) => `<div class="bubble-meta"><span>${esc(line)}</span></div>`).join('')}
      ${open || r.choicesDismissed ? choicesHTML(r.choices, r.yes, color, r.id, { url: `/runs/${encodeURIComponent(r.id)}/choices-dismissed`, dismissed: r.choicesDismissed }) : ''}${open ? questionsHTML(r.questions, r.questionChoices, r.id) : ''}
    </div></div>`;
}
// The bots outside the group a turn asked (`asked`, ADR 219): one folded line each, opening to the question and what
// came back. An ask with no answer yet shows its question alone.
function groupAskedHTML(r) {
  const asked = Array.isArray(r.asked) ? r.asked.filter((t) => t && typeof t.text === 'string') : [];
  return asked.map((t) => {
    const bot = { id: t.id, name: typeof t.name === 'string' ? t.name : '', color: botById(t.id)?.color || t.color };
    const reply = typeof t.reply === 'string' ? t.reply : '';
    return `<details class="notes-fold theirs g-asked">${foldSummary(tr('Asked {name}', { name: botLabel(bot) }), reply || t.text)}
      <div class="note"><div class="bubble from-bot"><div class="md">${md(t.text)}</div></div></div>
      ${reply ? `<div class="note"><div class="bot-msg-label">${botLabel(bot)}</div><div class="bubble from-other-bot"><div class="md">${md(reply, t.id, true)}</div></div></div>` : ''}
    </details>`;
  }).join('');
}
// A group with no message yet: its members, and that all of them read what is written there.
function groupEmptyHTML(g) {
  const names = groupMembers(g).map((b) => b.name);
  return `<div class="chat-empty">
    ${groupPicture(g, 'lg')}
    <h3>${esc(g.name)}</h3>
    <p class="muted">${names.length ? `${esc(namesList(names))}.<br>${tr('What you write here, all of them read.')}` : tr('Its bots are all gone. Add one, or delete the group.')}</p>
  </div>`;
}
// The team's one answer (ADR 201; docs/api.md, "The team's answer"): a message of a team's chat with `answer` has the
// members' replies before that reply folded under one row, which opens them. Returns, for each folded reply's id, the
// id of its message. Android's Groups.folded has the same rule.
function groupFolded(items) {
  const out = new Map();
  for (const m of items) {
    if (m.type !== 'message' || typeof m.answer !== 'string') continue;
    const answer = items.find((x) => x.type === 'reply' && x.id === m.answer);
    if (!answer) continue;
    for (const x of items) if (x.type === 'reply' && x.id !== answer.id && x.run.groupMessageId === m.id && String(x.at) <= String(answer.at)) out.set(x.id, m.id);
  }
  return out;
}
const openFolds = new Set(); // the messages whose folded replies the owner opened, while the page is open
// The row the folded replies of a message stand under: the heads and names of who wrote them, and how many.
function groupFoldHTML(messageId, folded, open) {
  const runs = folded.map((x) => x.run);
  const bots = [...new Map(runs.map((r) => [r.botId, r])).values()];
  return `<button type="button" class="g-fold" data-fold="${esc(messageId)}" aria-expanded="${open}">${bots.map((r) => `<i>${botMark(botById(r.botId) || { id: r.botId, color: r.botColor })}</i>`).join('')}<span>${esc(namesList(bots.map((r) => memberName(r.botId, r.botName))))} · ${runs.length}</span></button>`;
}
// The chat's rows, oldest first: the owner's messages and the replies, with the "New" line above the first new
// reply (newFirst: that run's id). The messages that wait whole are not among them: they stand at the end. The
// members' replies a team's answer folds stand under one row (groupFolded), where the first of them stood.
function groupThreadHTML(g, chat, newFirst = null) {
  const key = `group:${g.id}`;
  const rows = chatItems(chat).filter((x) => x.type !== 'message' || !waitsWhole(x));
  if (!rows.length && !chatItems(chat).length) return groupEmptyHTML(g);
  const folded = groupFolded(rows);
  const foldRow = new Set();
  let lastDay = '';
  return (chat.more ? `<div class="g-earlier"><button type="button" class="btn sm" data-earlier>${tr('Earlier messages')}</button></div>` : '') + rows.map((x, i) => {
    const day = new Date(x.at).toDateString();
    const sep = day !== lastDay ? `<div class="day">${esc(new Date(x.at).toLocaleDateString(I18n.locale, { weekday: 'long', month: 'short', day: 'numeric' }))}</div>` : '';
    lastDay = day;
    if (x.type === 'message') return sep + groupMessageHTML(x, key, sep ? null : rows[i - 1]);
    const fold = folded.get(x.id);
    const isNew = newFirst !== null && x.id === newFirst;
    const newLine = (on) => (on ? Unread.line(memberColor(x.run.botId, x.run.botColor)) : '');
    if (fold && !foldRow.has(fold)) {
      foldRow.add(fold);
      const open = openFolds.has(fold);
      const head = groupFoldHTML(fold, rows.filter((y) => folded.get(y.id) === fold), open);
      if (!open) return sep + newLine(rows.some((y) => folded.get(y.id) === fold && y.id === newFirst)) + head;
      return sep + head + newLine(isNew) + groupReplyHTML(x.run, chat.asks?.runId || null, x.noTurn);
    }
    if (fold && !openFolds.has(fold)) return sep;
    return sep + newLine(isNew) + groupReplyHTML(x.run, chat.asks?.runId || null, x.noTurn);
  }).join('');
}

// The end of the chat, under the last reply: the line that the group stopped at the limit and who is next, with "Go on" and "Stop here"; one line
// per member at work, with its name and what it says it is doing, and one "Stop all"; the heads of who is next; then
// the messages that wait.
// The cards stand after it (updateChatNeeds).
function groupLimitHTML(limit) {
  return limit ? `<div class="g-limit" role="status"><span>${esc(groupLimitText(limit))}</span><button type="button" class="btn sm" data-go-on>${tr('Go on')}</button><button type="button" class="btn sm ghost" data-stop-here>${tr('Stop here')}</button></div>` : '';
}
// What it says, in the page's language, from the server's `replies` and `waits` (never its English `text`, which is for
// older apps): "The group stopped after 12 replies without you. Coder and Reviewer are next." No names part when
// nobody that the page knows waits. Android's GroupLimit.words has the same words.
function groupLimitText(limit) {
  const n = Number.isInteger(limit.replies) && limit.replies > 0 ? limit.replies : 0;
  if (!n) return tr('The group stopped.');
  const names = (Array.isArray(limit.waits) ? limit.waits : []).map(botById).filter(Boolean).map((b) => b.name);
  const stopped = trn(n, 'The group stopped after {n} reply without you.', 'The group stopped after {n} replies without you.');
  return names.length ? `${stopped} ${trn(names.length, '{names} is next.', '{names} are next.', { names: namesList(names) })}` : stopped;
}
// Stop for one member's run, a small square before "Stop all": only where several members work (one alone is
// ended by "Stop all"). It ends that run alone: the others go on, and its line goes on with the next member.
const STOP_MEMBER_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>';
function groupWorkingHTML(working) {
  const lines = working.map((w, i) => {
    const said = turnLines.get(w.runId) || {};
    const held = said.held === true; // its run waits for the owner's OK
    const doing = held ? OpeningLine.WAITING : OpeningLine.text(said.text) || OpeningLine.ofRun(w, state.features) || tr('Working');
    const name = memberName(w.botId);
    const stopLabel = esc(tr('Stop {name}', { name }));
    const one = working.length > 1 ? `<button type="button" class="stop-one" data-stop-member="${esc(w.runId)}" aria-label="${stopLabel}" title="${stopLabel}">${STOP_MEMBER_ICON}</button>` : '';
    return `<div class="status-line${held ? ' held' : ''}" role="status" style="--c:${Unread.tint(memberColor(w.botId))}"><i></i><span><b>${esc(name)}</b> · ${esc(doing)}</span>${one}${i === working.length - 1 ? `<button type="button" data-stop-all>${tr('Stop all')}</button>` : ''}</div>`;
  });
  return lines.length ? `<div class="g-working">${lines.join('')}</div>` : '';
}
// Who is next in a group's chat: the members whose turn has not come, in the order they will have it, of the one
// message that is shown them of. messages: the owner's messages the chat holds, oldest first, each with the
// server's `next`. working: the members at work in the group, each with the message its turn is of. While a
// member works, only the messages whose turns are running count; while none works, every message does. Of
// those, it is the newest that "Stop all" did not end and whose `next` is not empty. Nobody otherwise: the
// last turn is at work or has ended, or the owner stopped them all. Android's Groups.next has the same rule.
function groupNext(messages, working) {
  const running = new Set(working.map((w) => w.messageId).filter((id) => typeof id === 'string'));
  const shown = messages.filter((m) => (!working.length || running.has(m.id)) && m.stopped !== true && Array.isArray(m.next) && m.next.length > 0).pop();
  return shown ? shown.next : [];
}
// The bots of who is next that exist, in that order: a bot the page does not know is given no head.
function groupHeads(next) {
  return (Array.isArray(next) ? next : []).map(botById).filter(Boolean);
}
// Their heads, under the working lines: the page's small figure, in each bot's colour with its hat, still, with
// no word and no digit. A screen reader is told their names: "Next: Reviewer and Issue Writer". Nothing when
// nobody is next.
function groupNextHTML(chat) {
  const heads = groupHeads(groupNext(chatItems(chat).filter((x) => x.type === 'message'), chat.working));
  return heads.length ? `<div class="g-next" role="img" aria-label="${esc(tr('Next: {names}', { names: namesList(heads.map((b) => b.name)) }))}">${heads.map((b) => `<i>${botMark(b)}</i>`).join('')}</div>` : '';
}
// The owner's messages a group's chat holds, as the server has them: what a message on its way is looked for in.
const groupWords = (chat) => [...chat.items.values()].filter((x) => x.type === 'message');
// Its replies, oldest first, each by its turn's id: what counts as new on screen is told by these (replies.js, "a reply arrives").
const groupReplyIds = (chat) => chatItems(chat).filter((x) => x.type === 'reply').map((x) => x.id);
// A message of the owner's that is on its way (replies.js, sentAtOnce) stands here as the page's own bubble: with no
// member at work and nothing waiting, under the replies, with one plain "Working" under it: no name, until the
// server says who works. Otherwise at the end, under the messages that already wait, and the lines stay the members'.
// Under the lines, and above the messages that wait, stand the heads of who is next (groupNextHTML).
function groupTailHTML(g, chat) {
  const key = `group:${g.id}`;
  const waiting = chatItems(chat).filter((x) => x.type === 'message' && waitsWhole(x));
  const sent = sentIn(key, () => groupWords(chat));
  const last = !!sent && (chat.working.length > 0 || waiting.length > 0);
  const mine = sent ? sentHTML(sent, key) : '';
  return groupLimitHTML(chat.limit)
    + (sent && !last ? `<div class="chat-sent">${mine}</div><div class="g-working">${OpeningLine.status(tr('Working'), null, null)}</div>` : groupWorkingHTML(chat.working))
    + groupNextHTML(chat)
    + (waiting.length || last ? `<div class="chat-queued">${waiting.map((m) => groupWaitingHTML(m, key)).join('')}${last ? mine : ''}</div>` : '');
}

// A member named in a reply (a hand-on, "@Coder") is drawn as a mention is in the owner's message: its small head
// and its name. Only the text of the reply is read, and only a member's name makes one: the reply's own markup
// stays as the page drew it. Not inside code or a quote (a line that begins with ">", drawn as a blockquote): the
// server reads no hand-on there either (lib/group-chat.js withoutCode, withoutQuotes; ADR 019).
function drawReplyMentions(thread, chat) {
  if (typeof document.createTreeWalker !== 'function') return;
  const ctx = mentionCtx(chat);
  for (const box of $$('.g-row .md', thread)) {
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.data.includes('@') && !n.parentElement.closest('a, code, pre, blockquote, button, .mention') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
    const nodes = [];
    while (walk.nextNode()) nodes.push(walk.currentNode);
    for (const n of nodes) {
      const found = Mentions.findMentions(n.data, ctx);
      if (!found.length) continue;
      const parts = document.createDocumentFragment();
      let at = 0;
      for (const m of found) {
        parts.append(n.data.slice(at, m.start));
        const span = document.createElement('span');
        span.title = m.text;
        if (m.kind === 'bot') { span.className = 'mention'; span.innerHTML = botLabel(ctx.bots.find((b) => b.id === m.bot)); }
        else { span.className = 'mention tint'; span.textContent = m.text; }
        parts.append(span);
        at = m.end;
      }
      parts.append(n.data.slice(at));
      n.replaceWith(parts);
    }
  }
}

function renderGroupChat() {
  const root = $('#view-group');
  const g = groupById(state.groupId);
  if (!g) { if (state.groupsKnown) leaveBot(); return; } // deleted, here or in another app
  const key = `group:${g.id}`;
  if (root.dataset.group !== g.id) {
    if (root.dataset.group) carry(root, `group:${root.dataset.group}`); // its unsent text waits for it (bot-chat.js)
    root.dataset.group = g.id;
    delete root.dataset.sig;
    root.innerHTML = `
      <div class="chat-head${g.team ? ' team-head' : ''}"${g.team && /^#[0-9a-f]{6}$/i.test(g.color || '') ? ` style="--team:${g.color}"` : ''}>
        ${BACK_BTN}
        <button class="chat-title" id="group-settings" title="${esc(tr('Its name and its members'))}">
          <div id="group-pic"></div>
          <div class="grow"><h2 id="group-name"></h2><div class="sub" id="group-sub"></div></div>
        </button>
        <div class="actions-right"></div>
      </div>
      <div class="chat-thread" id="group-thread"><div class="g-items"></div><div class="g-drafts"></div><div class="g-tail"></div></div>
      ${composerHTML(tr('Message {name}', { name: g.name }))}`;
    wireComposer($('form.composer', root), (text, files, k) => sendToGroup(g.id, text, files, k), () => key, key);
    putCarried($('form.composer', root), key);
    holdChatEnd($('#group-thread', root));
    // A team's chat opens its panel too: its members and its notes. Its name and members follow its team in Projects.
    $('#group-settings').onclick = () => setPanel('toggle');
    if (groupChat?.id !== g.id) loadGroupChat(g.id);
  }
  const pic = $('#group-pic');
  const look = groupLook(g);
  if (pic.dataset.sig !== look) { pic.dataset.sig = look; pic.innerHTML = groupPicture(g, 'sm'); }
  $('#group-name').textContent = g.name;
  $('#group-sub').textContent = g.team ? teamLine(g) : groupMembers(g).map((b) => b.name).join(', ');
  const form = $('form.composer', root);
  form.text.placeholder = tr('Message {name}…', { name: g.name });
  const thread = $('#group-thread');
  const chat = groupChat?.id === g.id && groupChat.loaded ? groupChat : null;
  if (!chat) return; // not read yet: nothing is drawn in its place
  const newFirst = newLine.first(key); // the "New" line stays where it was put while the chat is open
  // The line's reply is further back than the page holds: read further, once.
  if (newFirst !== null && !chat.items.has(newFirst) && chat.more && chat.want < GROUP_REACH) loadGroupChat(g.id, GROUP_REACH);
  const items = $('.g-items', thread);
  // A search match among folded replies opens them (ADR 201).
  if (state.jump?.runId && state.jump.group?.id === g.id) { const f = groupFolded(chatItems(chat)).get(state.jump.runId); if (f) openFolds.add(f); }
  const sig = JSON.stringify([chatItems(chat).map((x) => (x.type === 'message' ? [x.id, x.text, x.waitsFor, x.canTakeBack, x.attachments, x.answer, x.silent, x.noTurn] : [x.id, x.run.status, x.run.endedAt, x.noTurn])),
    chat.more, chat.asks?.runId || null, newFirst, signedOut.on, mentionSig(), g.name, look, [...openFolds]]);
  if (root.dataset.sig !== sig) {
    const atBottom = !root.dataset.sig || thread.scrollHeight - thread.scrollTop - thread.clientHeight < 120;
    root.dataset.sig = sig;
    redrawChat(thread, atBottom, () => {
      items.innerHTML = groupThreadHTML(g, chat, newFirst);
      items.classList.toggle('empty', !!$('.chat-empty', items));
      drawReplyMentions(items, key);
    });
    scrollToNew(thread);
    $$('[data-expand]', items).forEach((el) => (el.onclick = (e) => { if (!e.target.closest('a') && getSelection().isCollapsed) el.firstElementChild.classList.toggle('clamp'); })); // a click that ends a selection (to quote it) folds nothing
    $$('[data-details]', items).forEach((el) => (el.onclick = () => openRun(el.dataset.details)));
    // What a member learned in its turn opens that bot's jobs or settings, as in its own chat.
    $$('[data-learned]', items).forEach((el) => (el.onclick = () => {
      const run = chat.items.get(el.closest('[data-reply]')?.dataset.reply)?.run;
      if (run && botById(run.botId)) openLearned(el, run.botId);
    }));
    const earlier = $('[data-earlier]', items);
    if (earlier) earlier.onclick = () => loadEarlier(earlier);
    // The question an answer answers: its reply, as a search match goes to one (read first when further back).
    $$('[data-question]', items).forEach((el) => (el.onclick = () => {
      const f = groupFolded(chatItems(chat)).get(el.dataset.question);
      if (f) openFolds.add(f);
      state.jump = { runId: el.dataset.question, group: g };
      renderGroupChat();
    }));
    $$('[data-fold]', items).forEach((el) => (el.onclick = () => {
      const id = el.dataset.fold;
      if (openFolds.has(id)) openFolds.delete(id); else openFolds.add(id);
      renderGroupChat();
    }));
    // An answer to the group's open question is a message to the group: the member that asked has the first turn.
    wireChoices(items, (t, k) => sendFrom(form, () => sendToGroup(g.id, t, [], k)));
    markSearch();
  }
  // From a search match: that reply, also in a chat that is drawn already. One further back than the page holds
  // is read first, and opens on its own when it is not there.
  if (state.jump?.runId && state.jump.group?.id === g.id) {
    const id = state.jump.runId;
    const row = $(`[data-reply="${CSS.escape(id)}"]`, items);
    if (!row && chat.more && chat.want < GROUP_REACH) loadGroupChat(g.id, GROUP_REACH);
    else if (!jumpTo(row)) openRun(id);
  }
  // A reply that is new in the open chat arrives (replies.js, "a reply arrives"): its whole row, once.
  for (const id of repliesArrive(arrivals.group, thread, key, groupReplyIds(chat))) arrive($(`[data-reply="${CSS.escape(id)}"]`, items));
  followGroupDrafts(chat);
  drawGroupPlan(chat);
  drawGroupTail(g, chat);
  updateChatNeeds(thread, key);
  setSendBusy(form, false);
}

// The plan above the message box (plan.js; docs/api.md, "The plan"): of the member at work that started last and has
// one, as a bot's own chat draws its running run's. A turn's plan folds and unfolds by the group's chat.
function drawGroupPlan(chat) {
  const slot = $('#view-group .plan-slot');
  if (!slot || !globalThis.Plan) return;
  const w = [...chat.working].reverse().find((x) => Plan.has(x.plan));
  if (w) slot.style.setProperty('--c', memberColor(w.botId));
  Plan.draw(slot, `group:${chat.id}`, w ? { kind: 'live', plan: w.plan, id: w.runId, who: memberName(w.botId) } : null);
}

// ---------- a member's reply as it is written ----------

// From a server with drafts (docs/api.md, "The reply draft"; ADR 042), the open group follows the run stream of each
// turn at work: the feed sends no draft. Each draft stands under the member's name in a pending bubble, under the
// replies, and grows in place. A turn that ended leaves its draft until its reply stands among the replies (no row
// jumps or goes blank meanwhile); a pass leaves nothing (group_run_finished). A group that is left closes them all.
const draftStreams = new Map(); // a turn's id -> its stream
let draftFrame = false;
function followGroupDrafts(chat) {
  const open = showsDrafts() && state.view === 'group' && chat?.id === state.groupId;
  const at = new Set(open ? chat.working.map((w) => w.runId).filter((id) => typeof id === 'string') : []);
  for (const [runId, es] of draftStreams) if (!at.has(runId)) { es.close(); draftStreams.delete(runId); if (!open) replyDrafts.end(runId); }
  for (const runId of at) {
    if (draftStreams.has(runId)) continue;
    const es = new EventSource(`/api/runs/${encodeURIComponent(runId)}/stream?simple`);
    draftStreams.set(runId, es);
    es.onmessage = (msg) => {
      let ev = null;
      try { ev = JSON.parse(msg.data); } catch { /* not ours */ }
      if (ev?.type === 'reply_draft') { replyDrafts.say(runId, String(ev.text ?? '')); drawGroupDraftsSoon(); }
      if (ev?.type === 'end') es.close();
    };
    es.onerror = () => es.close(); // its end, or the connection lost: the feed and the chat say the rest
  }
  drawGroupDraftsSoon();
}
const drawGroupDraftsSoon = () => { if (!draftFrame) { draftFrame = true; requestAnimationFrame(() => { draftFrame = false; drawGroupDrafts(); }); } };
// The draft of a turn: the member's head and name, and the bubble its reply will have.
function groupDraftHTML(runId, botId) {
  const color = memberColor(botId);
  const bot = botById(botId);
  return `<div class="bubble-row from-bot g-row" data-draft="${esc(runId)}">
    ${botFigure(color, 'working', 'g-head', bot?.outfit || null, bot?.id || '')}
    <div class="stack">${groupNameHTML(botId, color, memberName(botId))}${draftHTML(replyDrafts.of(runId))}</div></div>`;
}
// The drafts of the open group, under its replies: those of the turns at work, and of a turn that ended until its
// reply is there. A draft whose reply came, or whose turn passed, is over.
function drawGroupDrafts() {
  const thread = $('#group-thread');
  const box = thread && $('.g-drafts', thread);
  const chat = groupChat;
  if (!box || !chat || chat.id !== state.groupId) return;
  const near = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 200;
  const botOf = new Map(chat.working.map((w) => [w.runId, w.botId]));
  for (const runId of [...draftStreams.keys(), ...$$('[data-draft]', box).map((el) => el.dataset.draft)]) if (chat.items.has(runId)) replyDrafts.end(runId);
  for (const el of $$('[data-draft]', box)) if (!replyDrafts.of(el.dataset.draft)) el.remove();
  for (const [runId, botId] of botOf) {
    const text = replyDrafts.of(runId);
    if (!text) continue;
    const row = $(`[data-draft="${CSS.escape(runId)}"]`, box);
    const bubble = row && $('.draft', row);
    const mdBox = bubble && $('.md', bubble);
    if (mdBox) drawDraftMd(mdBox, text);
    else if (bubble) bubble.innerHTML = draftMd(text);
    else box.insertAdjacentHTML('beforeend', groupDraftHTML(runId, botId));
  }
  if (near) thread.scrollTop = thread.scrollHeight;
}
// The end of the chat, drawn again only when it changed: a working line that changes moves nothing else.
function drawGroupTail(g, chat) {
  const thread = $('#group-thread');
  const tail = thread && $('.g-tail', thread);
  if (!tail) return;
  const html = groupTailHTML(g, chat);
  // The owner's message on its way arrives when it is first drawn, as a reply does: asked each time the end is
  // looked at, so that one drawn again later stands.
  const mine = sentArrives(arrivals.group, thread, `group:${g.id}`, sentIn(`group:${g.id}`, () => groupWords(chat)));
  if (tail.dataset.html === html) return;
  const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 160;
  tail.dataset.html = html;
  tail.innerHTML = html;
  if (mine) arrive($('[data-sent]', tail));
  const stop = $('[data-stop-all]', tail);
  if (stop) stop.onclick = () => stopGroup(g.id, stop);
  $$('[data-stop-member]', tail).forEach((b) => (b.onclick = () => stopMember(g.id, b.dataset.stopMember, b)));
  const on = $('[data-go-on]', tail);
  if (on) on.onclick = () => goOnGroup(g.id, on);
  const here = $('[data-stop-here]', tail);
  if (here) here.onclick = () => stopHereInGroup(g.id, here);
  $$('[data-steer]', tail).forEach((b) => (b.onclick = () => steerInGroup(g.id, b.dataset.steer, b)));
  $$('[data-take-back]', tail).forEach((b) => (b.onclick = () => takeBackInGroup(g.id, b.dataset.takeBack, b)));
  if (atBottom) thread.scrollTop = thread.scrollHeight;
}
// What waits for the owner is read after the page was drawn (refresh): when it arrives, the cards at the end of the
// open group follow at once, as the banner does (showNeeds).
function drawGroupCards() {
  const thread = $('#group-thread');
  if (state.view === 'group' && thread && groupChat?.loaded && groupChat.id === state.groupId) updateChatNeeds(thread, `group:${state.groupId}`);
}
// The open group's chat again, when it is the one drawn.
function redrawGroup(groupId) {
  if (state.view === 'group' && state.groupId === groupId && $('#view-group')?.dataset.group === groupId) renderGroupChat();
}

// "Go on", typed: these words and nothing else, in any case, with the signs typed around them, as the server reads
// them (lib/group-chat.js).
const isGoOn = (text) => /^[\s*_`"'.!]*go\s+on[\s*_`"'.!]*$/i.test(String(text ?? ''));

// The owner writes in the group: one message, and the server gives the turns. Rejects when it did not go, with
// nothing added to the chat (wireComposer, sendFrom). The words "Go on", typed while the group is stopped at the
// limit, are no message: the server answers `wentOn` and the messages that go on, and nothing is added.
// From Send until botdot answers the message stands in the chat as the page's own bubble (groupTailHTML); the
// answer puts the server's message in its place, and a send that failed takes it away. Nothing is drawn for
// "Go on" in a stopped group: it is no message.
async function sendToGroup(id, text, attachments = [], key = messageKey()) {
  const at = `group:${id}`;
  const chat = groupChat?.id === id ? groupChat : null;
  if (chat && !((chat.limit || groupById(id)?.limit) && isGoOn(text))) {
    sentAtOnce(at, { key, text, attachments }, () => groupWords(chat));
    redrawGroup(id);
    const thread = $('#group-thread');
    if (thread && state.groupId === id) thread.scrollTop = thread.scrollHeight;
  }
  let sent;
  try {
    sent = await api(`/group-chats/${encodeURIComponent(id)}/messages`, { method: 'POST', body: { text, attachments, key } });
  } catch (e) {
    sentOver(at, key, false); // it did not go: nothing of it stays in the chat
    redrawGroup(id);
    throw e;
  }
  sentOver(at, key);
  if (groupChat?.id === id) {
    for (const m of sent?.wentOn ? (Array.isArray(sent.messages) ? sent.messages : []) : [sent]) holdMessage(groupChat, m);
    if (sent?.wentOn) groupChat.limit = null;
    redrawGroup(id);
  }
  await loadGroupChat(id); // never rejects: the message went
  const thread = $('#group-thread');
  if (thread && state.groupId === id) thread.scrollTop = thread.scrollHeight;
}
// "Stop all": every run of the group at work ends, and the turns that would have followed never start.
async function stopGroup(id, button) {
  if (button) button.disabled = true;
  try { await api(`/group-chats/${encodeURIComponent(id)}/stop`, { method: 'POST' }); toast(tr('Stopping…')); }
  catch (e) { toast(e.message, true); if (button) button.disabled = false; }
  loadGroupChat(id);
}
// Stop on one member's working line: that run ends (the one-run Stop of a bot's chat), the others at work go on, and
// its line goes on with the next member. The chat is read again, as after "Stop all".
async function stopMember(id, runId, button) {
  if (button) button.disabled = true;
  try { await api(`/runs/${encodeURIComponent(runId)}/stop`, { method: 'POST' }); toast(tr('Stopping…')); }
  catch (e) { toast(e.message, true); if (button) button.disabled = false; }
  loadGroupChat(id);
}
// "Go on": the group stopped at the limit gets twelve more replies. A group that is not stopped any more says so.
async function goOnGroup(id, button) {
  if (button) button.disabled = true;
  try {
    const went = await api(`/group-chats/${encodeURIComponent(id)}/go-on`, { method: 'POST' });
    if (groupChat?.id === id && went?.wentOn) { groupChat.limit = null; redrawGroup(id); }
  } catch (e) { toast(e.message, true); if (button) button.disabled = false; }
  loadGroupChat(id);
}
// "Stop here" (#2022): the line that stopped at the limit is ended without "Go on"; no run of the group is touched. A group
// that is not stopped any more says so.
async function stopHereInGroup(id, button) {
  if (button) button.disabled = true;
  try {
    await api(`/group-chats/${encodeURIComponent(id)}/stop-here`, { method: 'POST' });
    if (groupChat?.id === id) { groupChat.limit = null; redrawGroup(id); }
  } catch (e) { toast(e.message, true); if (button) button.disabled = false; }
  loadGroupChat(id);
}
// Steer a waiting message into the run of the busy member that is going (ADR 253): the server's message comes back marked
// as steered. When it started meanwhile, or the member's run can't take it (409), the line above the box says why, in the
// server's words.
async function steerInGroup(id, messageId, button) {
  const form = $('#view-group form.composer');
  const here = () => $('#view-group')?.dataset.group === id;
  if (button) button.disabled = true;
  try {
    const message = await api(`/group-chats/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}/steer`, { method: 'POST' });
    if (groupChat?.id === id && holdMessage(groupChat, message)) redrawGroup(id);
  } catch (e) {
    if (button) button.disabled = false;
    if (e.status === 409) showBoxNote(here() ? form : null, e.message);
    else toast(e.message, true);
    if (e.status === 404 || e.status === 409 || e.status === 410) loadGroupChat(id);
  }
}
// Take a waiting message back: its text and files are in the message box again, and it starts nothing. When its
// turn came first (409), the line above the box says so and the chat shows what started.
async function takeBackInGroup(id, messageId, button) {
  const form = $('#view-group form.composer');
  const here = () => $('#view-group')?.dataset.group === id;
  if (button) button.disabled = true;
  try {
    const back = await api(`/group-chats/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}`, { method: 'DELETE' });
    if (groupChat?.id === id) { groupChat.items.delete(messageId); redrawGroup(id); }
    const text = typeof back?.text === 'string' ? back.text : '';
    if (here()) form?._takeBack?.(text, back?.attachments);
    else {
      // The owner opened another group meanwhile: kept for this group's own box, as a send that failed there is.
      const kept = failedSends.get(`group:${id}`);
      failedSends.set(`group:${id}`, { text: withFailed(text, kept?.text || ''), held: [...readyFiles(back?.attachments), ...(kept?.held || [])], err: kept?.err || null, sent: null });
    }
  } catch (e) {
    if (button) button.disabled = false;
    if (e.status === 409) showBoxNote(here() ? form : null, tr('It has already started.'));
    else toast(e.message, true);
    loadGroupChat(id);
  }
}

// ---------- the live feed ----------

// What happens in the groups, as the feed says it (docs/api.md, "The live feed"). Each event changes what the
// page holds at once; the lists and the open chat are read again after it. No reply in a group rings here.
function followGroups(es) {
  let timer = null;
  const soon = () => { clearTimeout(timer); timer = setTimeout(() => { if (!$('#modal').open) refresh(); }, 300); };
  const on = (type, take) => es.addEventListener(type, (e) => {
    let d = null;
    try { d = JSON.parse(e.data); } catch { /* not ours */ }
    if (d && typeof d === 'object') take(d);
  });
  const open = (groupId) => (groupChat?.id === groupId ? groupChat : null);
  const again = (groupId) => { if (open(groupId) && state.view === 'group' && state.groupId === groupId) loadGroupChat(groupId); };
  // A group was made, changed or deleted, or a deleted bot left one.
  es.addEventListener('groups', soon);
  // A turn started: its member is at work in the group.
  on('group_run_started', (d) => {
    const g = groupById(d.groupId);
    if (!g || typeof d.botId !== 'string') return;
    for (const [runId, l] of turnLines) if (l.groupId === d.groupId && l.botId === d.botId && runId !== d.id) turnLines.delete(runId); // its earlier turn's line
    g.working = [...new Set([...(g.working || []), d.botId])];
    const chat = open(d.groupId);
    if (chat && !chat.working.some((w) => w.runId === d.id)) chat.working.push({ botId: d.botId, runId: d.id, messageId: d.groupMessageId, startedAt: d.startedAt });
    renderContacts();
    redrawGroup(d.groupId);
    again(d.groupId);
  });
  // A turn ended: its line goes, and its reply is the group's newest, unless it passed. A pass shows nothing.
  on('group_run_finished', (d) => {
    turnLines.delete(d.id);
    if (d.passed) replyDrafts.end(d.id); // a pass leaves nothing, not even its draft
    const g = groupById(d.groupId);
    if (!g) return;
    g.working = (g.working || []).filter((id) => id !== d.botId);
    if (!d.passed) g.last = { runId: d.id, botId: d.botId, botName: d.botName, status: d.status, at: d.endedAt || d.startedAt, text: String(d.result || d.problem || '').slice(0, 300) };
    const chat = open(d.groupId);
    if (chat) chat.working = chat.working.filter((w) => w.runId !== d.id);
    renderContacts();
    redrawGroup(d.groupId);
    again(d.groupId);
  });
  // A member's plan changed (docs/api.md, "The plan"): on its turn as the open chat holds it.
  on('group_run_plan', (d) => {
    const w = open(d.groupId)?.working.find((x) => x.runId === d.runId);
    if (!w || JSON.stringify(w.plan ?? null) === JSON.stringify(d.plan ?? null)) return;
    if (d.plan) w.plan = d.plan; else delete w.plan;
    redrawGroup(d.groupId);
  });
  // The owner's message as it is now: taken, or whom it waits for changed. And one that was taken back.
  on('group_message', (d) => {
    const chat = open(d.groupId);
    if (chat && holdMessage(chat, d.message)) redrawGroup(d.groupId);
  });
  on('group_message_gone', (d) => {
    if (open(d.groupId)?.items.delete(d.id)) redrawGroup(d.groupId);
  });
  // Its notes changed (ADR 139): the panel that shows them reads them again.
  on('group_notes', (d) => { if (groupNotes.id === d.groupId) loadGroupNotes(d.groupId); });
  // The group's open question, and its stopped line.
  on('group_asks', (d) => {
    const g = groupById(d.groupId);
    if (!g) return;
    g.asks = d.asks && typeof d.asks === 'object' ? d.asks : null;
    if (open(d.groupId)) open(d.groupId).asks = g.asks;
    renderContacts();
    if (typeof drawAskingNeeds === 'function') drawAskingNeeds(); // Needs you lists it (needs.js)
    redrawGroup(d.groupId);
    // A team chat's question is in its project's square (Keypad.projectWaits, #1826): the rail counts it now.
    if (g.team && typeof Company !== 'undefined') Company.drawRail?.();
  });
  on('group_limit', (d) => {
    const g = groupById(d.groupId);
    if (!g) return;
    g.limit = d.limit && typeof d.limit === 'object' ? d.limit : null;
    if (open(d.groupId)) open(d.groupId).limit = g.limit;
    redrawGroup(d.groupId);
    again(d.groupId);
  });
  // Its new replies: the dots on its row and its "New" line; `unread: 0` reads it here too.
  on('group_unread', (d) => { if (typeof d.chat === 'string') setUnread(d.chat, d); });
  // A member's line, and whether its run waits for the owner's OK. Its working line, each time it changes, from a
  // server that has one; its opening line until the turn has a working line, and from a server that has none.
  on('group_working_line', (d) => {
    if (!OpeningLine.follows(state.features) || typeof d.runId !== 'string' || !OpeningLine.text(d.text)) return;
    sayTurnLine(d.runId, d.groupId, d.botId, { text: OpeningLine.text(d.text), works: true });
    renderContacts();
    redrawGroup(d.groupId);
  });
  on('group_opening_line', (d) => {
    if (typeof d.runId !== 'string' || !OpeningLine.text(d.text) || turnLines.get(d.runId)?.works) return;
    sayTurnLine(d.runId, d.groupId, d.botId, { text: OpeningLine.text(d.text) });
    renderContacts();
    redrawGroup(d.groupId);
  });
  on('group_run_waits', (d) => {
    if (typeof d.runId !== 'string') return;
    sayTurnLine(d.runId, d.groupId, d.botId, { held: d.waitingFor === 'ok' });
    redrawGroup(d.groupId);
  });
  es.addEventListener('reset', () => turnLines.clear()); // the feed could not say what was missed: the lists are read again
}

