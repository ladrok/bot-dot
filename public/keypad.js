// The keypad's rules (ADR 029, #495; ADR 283): the web page's keypad is gone, and a wide window is a list and one main
// panel; these rules stay, and the list's rows and a phone's keys are drawn from them. This file holds them and draws nothing:
//   - the pages: from the list's own order (pinned, categories A to Z, Other), so every view agrees. The list draws its
//     rows from these pages, a bot before the groups of its page.
//   - the digits (#366): a bot's own hotkey, else the free digits counted across the shown rows.
//   - a key press: what 1–9, Esc and Ctrl+K do.
//   - a move (#499): where a dragged row lands, as the place the list's drag gives a row.
// A plain <script>, as window.Keypad; the tests load it with require.

(function (root) {

// The page's words (i18n.js, #645); English where they are not loaded (the tests require this file).
const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));
const tr = typeof I18n === 'object' ? I18n.tr : fill;
const trn = typeof I18n === 'object' ? I18n.trn : (n, one, other, vars) => fill(n === 1 ? one : other, { n, ...vars });

const AZ = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });
// The order the owner gave: by `order` in a category, A to Z where it is 0 (before the first move, like the server).
const byPlace = (a, b) => (a.order || Infinity) - (b.order || Infinity) || AZ(a.name, b.name);
// The pinned bots and groups share one order (#276, ADR 058); two with the same place (kept from before it): the bot first.
const byPin = (a, b) => a.pinned - b.pinned || !!a.members - !!b.members;
const isPinned = (x) => x.pinned > 0;
// The categories, A to Z: those of the bots and those of the groups. A category can hold groups and no bot.
const categoryNames = (bots, groups) => [...new Set([...bots.map((b) => b.group), ...groups.map((g) => g.category)].filter(Boolean))].sort(AZ);

// [{ name, kind: 'pinned' | 'category' | 'other', keys }]. A key is the bot or the group itself; a group has `members`.
// The pinned bots and groups in their one order; each category's bots by place, then its groups; Other last. No empty page.
function pages(bots, groups) {
  const placed = [...bots].sort(byPlace);
  const loose = placed.filter((b) => !isPinned(b)), looseGroups = groups.filter((g) => !isPinned(g));
  const inside = (cat) => [...loose.filter((b) => (b.group || '') === cat), ...looseGroups.filter((g) => (g.category || '') === cat).sort(byPlace)];
  const all = [
    { name: tr('Pinned'), kind: 'pinned', keys: [...placed.filter(isPinned), ...groups.filter(isPinned)].sort(byPin) },
    ...categoryNames(loose, looseGroups).map((name) => ({ name, kind: 'category', keys: inside(name) })),
    { name: tr('Other'), kind: 'other', keys: inside('') },
  ];
  return all.filter((p) => p.keys.length);
}

// The list's "Waiting on me" (#2074): a key waits on the owner while it asks something, a card in Needs you waits for it
// (`needs`), or it has replies the owner has not read (`unread`); working or not.
const waits = ({ needs = false, unread = 0 } = {}) => !!needs || unread > 0;
// The pages with only the keys `keep` holds, in their order; a page left with none goes, as pages() leaves an empty one out.
// Pinned stays whole: what the owner pinned is always shown.
const only = (pages, keep) => pages.map((p) => (p.kind === 'pinned' ? p : { ...p, keys: p.keys.filter(keep) })).filter((p) => p.keys.length);

// Which key each digit opens (#366): Map(digit → bot or group). A bot with its own `hotkey` (1–9) has it wherever it
// stands on `pages`, also on a folded page; the digits no bot holds go, in reading order, to the `shown` keys that
// have none (bots without one, and groups), until they run out. A server without hotkeys: the first nine shown keys.
function digits(pages, shown) {
  const map = new Map();
  for (const p of pages) for (const x of p.keys) if (!x.members && x.hotkey >= 1 && x.hotkey <= 9 && !map.has(x.hotkey)) map.set(x.hotkey, x);
  const held = new Set(map.values());
  const free = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => !map.has(d));
  for (const x of shown) { if (!free.length) break; if (!held.has(x)) map.set(free.shift(), x); }
  return map;
}
// The digit on a key: its own, or the free one it was given; 0: none.
const digitOf = (map, x) => { for (const [d, k] of map) if (k === x) return d; return 0; };

// What a key press does: { key, ctrl, alt, meta, shift, inField } on { digits } (the digits that open a key, as
// digits() gives them) → { action: 'open', digit }, { action: 'chief' }, { action: 'search' }, { action: 'type', key },
// or null: the press is the browser's, or the field's. Esc and Ctrl+K work from a text field too; a digit never leaves
// one. Tab is the browser's: every page is shown, so there is none to move to (#508). Any other character typed with
// no field focused starts a message in the open chat (#1076): no click into its box first. A digit never types, and a
// space stays the page's.
function press(e, { digits: used }) {
  const plain = !e.ctrl && !e.alt && !e.meta;
  if (e.key === 'Escape') return { action: 'chief' };
  if (e.ctrl && !e.alt && !e.meta && /^k$/i.test(e.key)) return { action: 'search' };
  if (!plain || e.inField) return null;
  if (/^[1-9]$/.test(e.key)) { const d = Number(e.key); return used.has(d) ? { action: 'open', digit: d } : null; }
  if ([...e.key].length === 1 && /\S/.test(e.key) && !/^[0-9]$/.test(e.key)) return { action: 'type', key: e.key };
  return null;
}

// Where a dragged key lands (#499): `key` (a bot or a group of `pages`) dropped on the page at index `to`, on its key
// at `at` (the key takes that one's place), or on its heading (no `at`: last there) → the place the list's drag gives it,
// as the server counts it (docs/api.md, Groups): { pinned: n } on Pinned, counted among the pinned bots and groups
// together (one order, #276), or { group, order: n } in a category (`group` "" is Other; the API's name of a bot's
// category), counted among its own kind: there the bots stand before the groups, so a bot dropped on a group is the
// last bot and a group dropped on a bot the first group. null: it stays where it is, or there is no such key or page.
const sameKey = (a, b) => !!a.members === !!b.members && a.id === b.id;
function move(pages, key, to, at) {
  const target = pages[to];
  const from = pages.findIndex((p) => p.keys.some((k) => sameKey(k, key)));
  if (!target || from < 0) return null;
  const kin = target.kind === 'pinned' ? () => true : (k) => !!k.members === !!key.members;
  const rest = target.keys.filter((k) => !sameKey(k, key));
  const before = at == null ? rest : rest.slice(0, at);
  const place = before.filter(kin).length + 1;
  if (from === to && place === target.keys.filter(kin).findIndex((k) => sameKey(k, key)) + 1) return null;
  return target.kind === 'pinned' ? { pinned: place } : { group: target.kind === 'other' ? '' : target.name, order: place };
}

// Puts `item` (one of `bots` or `groups`) at place `at` of the one order on Pinned (1 = first; 0 = not pinned) and
// numbers everything pinned 1, 2, 3… again, as the server does (lib/pins.js): what a move shows before it is saved.
function pin(bots, groups, item, at) {
  const others = [...bots, ...groups].filter((x) => isPinned(x) && x !== item).sort(byPin);
  if (at > 0) others.splice(Math.min(at, others.length + 1) - 1, 0, item);
  item.pinned = 0;
  others.forEach((x, i) => { x.pinned = i + 1; });
}

// A key's status (#397): { kind, text }, the first that holds of
//   working  a run is going ("Working"; "Working ×2" while `runs`, the runs going, is 2 or more: ADR 062)
//   needs    it asks the owner something, or a card of its waits in Needs you ("Needs you")
//   unread   new replies the owner has not read ("2 unread")
//   done     its last run finished, and the owner has not opened its chat since ("Done")
//   failed   its last run did not, as the list says it ("Couldn't finish")
//   idle     anything else ("Idle"): no run yet, the owner stopped the last one, or has seen it finish. A bot with a
//            job that will run (`watching`, its `nextRunAt`) says "Watching" instead, with `lastTime`, when its last run
//            was, where there is one: "Watching, last 07:12" (ADR 187).
// last: the status of its newest run ("success", "error", "stopped"…), null for none. seen: the owner read its chat
// after that run ended (seen(), from the chat's `readAt`).
// A key shows it as one line under its name (#664): a dot in the state's colour and its text; while it works, what it
// does now in place of "Working". The Android app draws the same line.
function status({ running = false, runs = 0, needs = false, unread = 0, last = null, seen = false, watching = false, lastTime = '' } = {}) {
  const idle = () => (!watching ? { kind: 'idle', text: tr('Idle') } : { kind: 'idle', text: lastTime ? tr('Watching, last {time}', { time: lastTime }) : tr('Watching') });
  if (running) return { kind: 'working', text: runs > 1 ? tr('Working ×{n}', { n: runs }) : tr('Working') };
  if (needs) return { kind: 'needs', text: tr('Needs you') };
  if (unread > 0) return { kind: 'unread', text: trn(unread, '{n} unread', '{n} unread') };
  if (last === 'success') return seen ? idle() : { kind: 'done', text: tr('Done') };
  if (last && last !== 'stopped' && last !== 'running') return { kind: 'failed', text: tr("Couldn't finish") };
  return idle();
}
// Whether a status is quiet (the list's rows leave it unsaid): a bot that is idle or whose last run is done has nothing to tell. A phone's
// key is drawn the same way: only the states that are not quiet put a dot on its head.
const quiet = (s) => s.kind === 'idle' || s.kind === 'done';
// Whether the owner read a chat after its last run ended: `readAt` is the chat's read position (docs/api.md, New
// replies), `endedAt` when that run ended, both ISO times. A server without `readAt`: never, and Done stays.
const seen = (readAt, endedAt) => typeof readAt === 'string' && typeof endedAt === 'string' && !!endedAt && readAt >= endedAt;

// Map(bot id → its project): the first project whose team a bot is in (ADR 120), or that has it in no team (ADR 233).
function projectOf(projects) {
  const map = new Map();
  for (const p of projects || []) for (const id of [...(p.teams || []).flatMap((t) => t.bots || []), ...(p.bots || [])]) if (!map.has(id)) map.set(id, p);
  return map;
}
// What a space's Needs you lists: on Home (project null) every ask; in a project only those of its own bots (any bot
// of its teams or of the project itself, also one that is in another project too, ADR 252), and those asked in one of
// its teams' group chats (the Chief's there too). An ask names its bot (`bot.id`) and the group it was asked in
// (`group.id`, needs.js); groups: the account's, each with the `team` it is the chat of. A batch holds several, and is
// the project's when one of them is.
function asksOf(items, project, projects, groups) {
  if (!project) return items;
  const own = new Set([...(project.teams || []).flatMap((t) => t.bots || []), ...(project.bots || [])]);
  const teams = new Set((project.teams || []).map((t) => t.id));
  const teamChats = new Set((groups || []).filter((g) => g && teams.has(g.team)).map((g) => g.id));
  const mine = (x) => own.has(x.bot?.id) || teamChats.has(x.group?.id);
  return items.filter((x) => mine(x) || (x.kind === 'batch' && (x.items || []).some(mine)));
}

// What stops a bot's work until the owner answers comes first, in the order it was asked, then the rest as they were:
// a missing connected app (`connect-app`) and a connected app a bot asks to be given (`bot-change` with `asked: "app"`),
// ADR 168. A batch counts when one of its asks does.
const blocks = (x) => (x?.kind === 'batch' ? (x.items || []).some(blocks) : x?.kind === 'ask' && (x.a?.kind === 'connect-app' || (x.a?.kind === 'bot-change' && x.a?.asked === 'app')));
const blockersFirst = (items) => [...items.filter(blocks), ...items.filter((x) => !blocks(x))];

// The lead a member's ask is drawn under in a project's views (ADR 148): the owner talks to a team through its lead.
// null for a lead, a bot in none of the project's teams, or a team without another lead. A bot on several teams
// (ADR 199) that leads one of them is drawn as itself; else under the lead of its first team.
function leadOf(project, botId) {
  const ts = botId ? (project?.teams || []).filter((x) => (x.bots || []).includes(botId)) : [];
  if (!ts.length || ts.some((t) => t.lead === botId)) return null;
  return ts[0].lead || null;
}

// The team of a project a bot's own ask is shown on (ADR 205): the team it leads, else its first team. null: in none.
function homeTeam(project, botId) {
  const ts = botId ? (project?.teams || []).filter((t) => (t.bots || []).includes(botId)) : [];
  return (ts.find((t) => t.lead === botId) || ts[0])?.id || null;
}

// What waits for the owner on each team of a project (ADR 205): { [team id]: { bots, chat } }. `bots`: the ids of the
// bots whose own asks wait, in the order they asked, each on its home team only; `chat`: how many asks wait in the
// team's chat, a question a member put there counting as one. items: the Needs you entries (a batch counts each of its asks); asking: the ids of the bots with a
// question in their own chat; groups: the account's chats, a team's with its `team`.
function teamWaits(project, items, groups, asking = []) {
  const out = {};
  const at = (id) => (out[id] ||= { bots: [], chat: 0 });
  const teams = new Set((project?.teams || []).map((t) => t.id));
  const chats = new Map((groups || []).filter((g) => g?.team && teams.has(g.team)).map((g) => [g.id, g.team]));
  const bot = (id) => { const t = homeTeam(project, id); if (t && !at(t).bots.includes(id)) at(t).bots.push(id); };
  for (const x of (items || []).flatMap((y) => (y?.kind === 'batch' ? y.items || [] : [y]))) {
    const chat = x?.group?.id && chats.get(x.group.id);
    if (chat) at(chat).chat += 1;
    else if (x?.bot?.id) bot(x.bot.id);
  }
  for (const id of asking || []) bot(id);
  // A question a member put in the team's chat, which is its chat's own.
  for (const g of groups || []) if (g?.asks && typeof g.asks === 'object' && chats.has(g.id)) at(g.team).chat ||= 1;
  return out;
}

// What waits for the owner in a project (ADR 132): what its page lists under Needs you, as one number for its rail
// square. The cards (a batch counts each of its asks) of the project's bots (its teams' and its own `bots`), those asked
// in one of its teams' chats and those asked in its own Chief chat (`chiefChat`, the card's `a.chatId`); a question of
// one of those bots in its own chat (`asking`: the ids of the bots with one); and a question a member put in a team
// chat (`g.asks`), unless a card already waits there. items: the Needs you entries; groups: the account's chats, a
// team's with its `team`; and each board card of the project (`cards`) whose next question waits (#1885). The same rule is Spaces.projectWaits on Android.
function projectWaits(project, items, groups, asking = []) {
  const own = new Set([...(project?.teams || []).flatMap((t) => t.bots || []), ...(project?.bots || [])]);
  const teams = new Set((project?.teams || []).map((t) => t.id));
  const chats = new Set((groups || []).filter((g) => g?.team && teams.has(g.team)).map((g) => g.id));
  const chief = project?.chiefChat || null;
  const carded = new Set();
  let n = 0;
  for (const x of (items || []).flatMap((y) => (y?.kind === 'batch' ? y.items || [] : [y]))) {
    const chat = x?.group?.id && chats.has(x.group.id) ? x.group.id : null;
    if (!chat && !own.has(x?.bot?.id) && !(chief && x?.a?.chatId === chief)) continue;
    if (chat) carded.add(chat);
    n += 1;
  }
  for (const id of new Set(asking || [])) if (own.has(id)) n += 1;
  for (const g of groups || []) if (chats.has(g?.id) && g.asks && typeof g.asks === 'object' && !carded.has(g.id)) n += 1;
  // A board card whose next question waits for the owner is one wait, as its row in the project's Needs you (#1885).
  for (const k of project?.cards || []) if (k?.state === 'asking' && Array.isArray(k.questions) && (k.answers || []).length < k.questions.length) n += 1;
  return n;
}

// The team chats whose key on Home says "Needs you": the groups (the account's chats, a team's with its `team`) of a team
// that waits on its project's page by the same rule, `teamWaits` (ADR 205), so Home and the project's chip never differ.
// A group that is no team's chat, or a team in no project, is not in it. Returns a Set of group ids.
function teamKeysWaiting(projects, items, groups, asking = []) {
  const out = new Set();
  const ps = projects || [];
  for (const p of ps) {
    const waits = teamWaits(p, items, groups, asking);
    for (const g of groups || []) {
      const w = g?.team && waits[g.team];
      if (w && (w.bots.length || w.chat)) out.add(g.id);
    }
  }
  return out;
}

// Where a key that says "Needs you" leads: the thing that waits, not only the chat the key stands for. One of
//   { view: 'bot', id, runId }    a bot's own question: its chat, at the reply that asks (state.jump)
//   { view: 'group', id, runId }  a member's question put in a group: the group's chat, at its reply
//   { view: 'bot' | 'group' | 'chief' | 'needs', id?, need }  a card of Needs you (`need`, one of `items`): the chat it stands
//                                 at the end of (`scope`, c.scopeOf), else the Needs you page, at the card
// null: nothing is found that waits (the key then opens its own chat). `key`: a bot or a group of the list. c:
//   items    the Needs you entries (a batch counts each of its asks), in the order the page lists them
//   asking   Map(bot id → the run whose reply asks) of the bots with a question in their own chat
//   groups, projects   the account's, as teamWaits and teamKeysWaiting take them
//   scopeOf  (card) → the chat the card stands in: "group:<id>", a bot's id, "chief", or null for none
// A bot: its own question first, then a card that waits for it. A group: a question a member put in it, then a card asked in
// it, and for a team's chat what its team waits on (the same rule as teamKeysWaiting, so the key and where it leads never
// differ): the first of its members that waits, led to as a bot is. Several waiting: the first one.
function waitTarget(key, c = {}) {
  const cards = (c.items || []).flatMap((y) => (y?.kind === 'batch' ? y.items || [] : [y])).filter(Boolean);
  const asking = c.asking instanceof Map ? c.asking : new Map();
  const scoped = (x) => {
    const scope = c.scopeOf ? c.scopeOf(x) : null;
    if (typeof scope === 'string' && scope.startsWith('group:')) return { view: 'group', id: scope.slice(6), need: x };
    if (scope === 'chief') return { view: 'chief', need: x };
    if (scope) return { view: 'bot', id: scope, need: x };
    return { view: 'needs', need: x };
  };
  const ofBot = (id) => {
    if (asking.has(id)) return { view: 'bot', id, runId: asking.get(id) || null };
    const x = cards.find((y) => y.bot?.id === id);
    return x ? scoped(x) : null;
  };
  if (!key) return null;
  if (!key.members) return ofBot(key.id);
  if (key.asks && typeof key.asks === 'object') return { view: 'group', id: key.id, runId: key.asks.runId || null };
  const here = cards.find((y) => y.group?.id === key.id);
  if (here) return scoped(here);
  if (!key.team) return null;
  for (const p of c.projects || []) {
    const w = teamWaits(p, c.items, c.groups, [...asking.keys()])[key.team];
    for (const id of w?.bots || []) { const t = ofBot(id); if (t) return t; }
  }
  return null;
}

const api = { byPlace, byPin, categoryNames, pages, waits, only, digits, digitOf, press, move, pin, status, quiet, seen, projectOf, asksOf, blockersFirst, leadOf, homeTeam, teamWaits, projectWaits, teamKeysWaiting, waitTarget };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.Keypad = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
