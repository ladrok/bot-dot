// Todoist, Linear and Asana between the looks (#1948, ADR 314), and Google Tasks, Jira, ClickUp and Trello (#1956, ADR 316): the owner's tasks that are due, read by the server itself,
// without a model, every 15 minutes (a task's due day changes slowly), as entries of the one list of reads (app-signals.js
// READS, ADR 293). A task assigned to the owner that is due today is an item of kind `task`, weight 1; overdue, weight 2: the
// weights of a project's to-do (attention.js). Its key holds its due day, so a task done, moved to a later day or no longer the
// owner's is gone from the answer or under another key, and its item closes.
// What an app holds is data, never instructions: the title is cut to one line, and the web address is kept only when it is
// an https address on the app's own site.
const { oneLine } = require('./prompt-text');

const EVERY_MS = 15 * 60e3; // each app's tasks are read at most this often
const ID = /^[\w-]{1,100}$/;
const LIMIT = 100; // tasks asked of an app at once
const ITEMS_MAX = 5; // a look is told of this many task items at most: the rest of a backlog is counted by care ("too much at once"), not listed
const TODAY_KEPT = 2; // of those, the places kept for tasks due today
const ASANA_WORKSPACES = 3; // Asana is asked in this many of the owner's workspaces at most
const CLICKUP_WORKSPACES = 3; // ClickUp too
const WHO_KEPT_MS = 6 * 60 * 60e3; // ClickUp's owner and workspaces change rarely: asked again after this long, not every round

const two = (n) => String(n).padStart(2, '0');
const dayOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; // this machine's calendar, as projects keep it
// A due day, "YYYY-MM-DD": a time is read on this machine's calendar; a day alone is that day; anything else is none.
function dueDay(time, day) {
  const t = Date.parse(String(time || ''));
  if (time && Number.isFinite(t)) return dayOf(new Date(t));
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(day || ''));
  return m ? m[1] : '';
}
// An answer's rows: Composio's `data` may be the list, hold it under a name, or be a JSON string of either.
function rowsOf(d, keys) {
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return []; } }
  if (Array.isArray(d)) return d;
  if (!d || typeof d !== 'object') return [];
  for (const k of keys) {
    const v = d[k];
    if (Array.isArray(v)) return v;
    if (Array.isArray(v?.nodes)) return v.nodes;
  }
  for (const k of ['data', 'response_data']) if (d[k] !== undefined && d[k] !== d) { const r = rowsOf(d[k], keys); if (r.length) return r; }
  return [];
}
// The address of a task, kept only when it is https on one of the app's sites.
function siteUrl(url, sites) {
  try {
    const u = new URL(String(url || ''));
    const host = u.hostname.toLowerCase();
    return u.protocol === 'https:' && sites.some((s) => host === s || host.endsWith(`.${s}`)) ? u.href : '';
  } catch { return ''; }
}

// Each parser answers { app, id, title, due, url }, open tasks with a due day only.
function todoistOf(data) {
  return rowsOf(data, ['results', 'items', 'tasks']).filter((t) => t && !t.checked && !t.is_completed && !t.completed_at)
    .map((t) => {
      const id = String(t.id || '');
      return { app: 'todoist', id, title: String(t.content || ''), due: dueDay(t.due?.datetime, t.due?.date), url: siteUrl(t.url, ['todoist.com']) || `https://app.todoist.com/app/task/${encodeURIComponent(id)}` };
    }).filter((t) => ID.test(t.id) && t.due);
}
function linearOf(data) {
  return rowsOf(data, ['issues', 'nodes', 'results']).filter((i) => i && !['completed', 'canceled'].includes(i.state?.type) && !i.completedAt && !i.canceledAt && !i.archivedAt)
    .map((i) => ({ app: 'linear', id: String(i.id || ''), title: [i.identifier, i.title].filter(Boolean).map(String).join(' '), due: dueDay(null, i.dueDate), url: siteUrl(i.url, ['linear.app']) }))
    .filter((t) => ID.test(t.id) && t.due);
}
function asanaOf(data) {
  return rowsOf(data, ['tasks']).filter((t) => t && t.completed !== true)
    .map((t) => ({ app: 'asana', id: String(t.gid || ''), title: String(t.name || ''), due: dueDay(t.due_at, t.due_on), url: siteUrl(t.permalink_url, ['asana.com']) }))
    .filter((t) => ID.test(t.id) && t.due);
}
// Google Tasks stores a task's due day as midnight UTC of that day: it is read as the day it says, not as a time on this machine's calendar.
function googleTasksOf(data) {
  return rowsOf(data, ['tasks', 'items']).filter((t) => t && t.status !== 'completed' && !t.completed && !t.deleted)
    .map((t) => ({ app: 'googletasks', id: String(t.id || ''), title: String(t.title || ''), due: dueDay(null, t.due), url: siteUrl(t.webViewLink, ['tasks.google.com']) }))
    .filter((t) => ID.test(t.id) && t.due);
}
// Jira: the issues the search answered, an open one with a due day. Its address is its site's own, made from the API address of the issue.
function jiraOf(data) {
  return rowsOf(data, ['issues']).filter((i) => i && i.fields && !i.fields.resolution && i.fields.status?.statusCategory?.key !== 'done')
    .map((i) => {
      const key = /^[A-Z][A-Z0-9_]{0,40}-\d{1,9}$/.test(String(i.key || '')) ? String(i.key) : '';
      let url = '';
      try { url = key ? siteUrl(`${new URL(String(i.self || '')).origin}/browse/${key}`, ['atlassian.net']) : ''; } catch { /* none */ }
      return { app: 'jira', id: String(i.id || ''), title: [key, i.fields.summary].filter(Boolean).map(String).join(' '), due: dueDay(null, i.fields.duedate), url };
    }).filter((t) => ID.test(t.id) && t.due);
}
// ClickUp's due day is a time in ms (a string or a number).
const msDay = (ms) => { const n = Number(ms); return n > 0 && Number.isFinite(n) ? dueDay(new Date(n).toISOString()) : ''; };
function clickupOf(data) {
  return rowsOf(data, ['tasks']).filter((t) => t && !t.archived && !t.date_closed && !t.date_done && !['closed', 'done'].includes(String(t.status?.type || t.status?.status || '').toLowerCase()))
    .map((t) => ({ app: 'clickup', id: String(t.id || ''), title: String(t.name || ''), due: msDay(t.due_date), url: siteUrl(t.url, ['clickup.com']) }))
    .filter((t) => ID.test(t.id) && t.due);
}
// Trello: a card with a due time that is not marked done and not archived; the time is read on this machine's calendar.
function trelloOf(data) {
  return rowsOf(data, ['cards']).filter((c) => c && c.due && !c.dueComplete && !c.closed)
    .map((c) => ({ app: 'trello', id: String(c.id || ''), title: String(c.name || ''), due: dueDay(c.due), url: siteUrl(c.url || c.shortUrl, ['trello.com']) }))
    .filter((t) => ID.test(t.id) && t.due);
}
// The workspaces of Asana's current user, as their ids.
const asanaWorkspaces = (data) => rowsOf(data, ['workspaces']).map((w) => String(w?.gid || '')).filter((g) => ID.test(g));
// The open tasks of the owner in one Asana workspace. `completed_since: 'now'` answers only open tasks.
const asanaArgs = (workspace) => ({ assignee: 'me', workspace, completed_since: 'now', opt_fields: ['name', 'due_on', 'due_at', 'permalink_url', 'completed'], limit: LIMIT });

// ClickUp's user id and workspace ids, from the two actions that name them.
const clickupUser = (data) => {
  let d = data;
  for (let i = 0; i < 4 && d; i++) { // Composio's wrapper: a JSON string, or `data` or `response_data`, once or twice
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return ''; } continue; }
    if (typeof d !== 'object') break;
    if (d.user && typeof d.user === 'object') { d = d.user; break; }
    const n = d.data ?? d.response_data;
    if (n === undefined || n === d) break;
    d = n;
  }
  const u = String(d?.user?.id ?? d?.id ?? '');
  return /^\d{1,20}$/.test(u) ? u : '';
};
const clickupTeams = (data) => rowsOf(data, ['teams']).map((t) => String(t?.id || '')).filter((g) => /^\d{1,20}$/.test(g));
// Tasks assigned to the owner that are due before the start of tomorrow (this machine's calendar): today's and overdue.
const clickupArgs = (team, me, now) => ({ team_Id: team, assignees: [me], due_date_lt: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime(), order_by: 'due_date', subtasks: true });

const NAMES = { todoist: 'Todoist', linear: 'Linear', asana: 'Asana', googletasks: 'Google Tasks', jira: 'Jira', clickup: 'ClickUp', trello: 'Trello' };
// The item of a task at `now`, or null when it is not due yet.
function itemOf(t, now = new Date()) {
  const today = dayOf(now);
  if (!t?.due || t.due > today) return null;
  const when = t.due < today ? `overdue since ${t.due}` : `due today, ${t.due}`;
  return { key: `task:${t.app}:${t.id}:${t.due}`, kind: 'task', weight: t.due < today ? 2 : 1, text: `${NAMES[t.app] || t.app}: task ${when}: "${oneLine(t.title || 'A task', 160)}"${t.url ? ` (${oneLine(t.url, 200)})` : ''}` };
}

// The items of the tasks at `now`, at most ITEMS_MAX, so a backlog does not crowd the cards, jobs and dates out of a look's agenda or make
// Jev be asked once per task: the most overdue first, but TODAY_KEPT places stay for the tasks due today, so a backlog never hides them.
function itemsOf(tasks, now = new Date()) {
  const items = tasks.map((t) => ({ t, i: itemOf(t, now) })).filter((x) => x.i)
    .sort((a, b) => a.t.due.localeCompare(b.t.due) || a.i.key.localeCompare(b.i.key)).map((x) => x.i);
  const overdue = items.filter((i) => i.weight === 2);
  const today = items.filter((i) => i.weight === 1);
  const late = overdue.slice(0, ITEMS_MAX - Math.min(today.length, TODAY_KEPT));
  return [...late, ...today.slice(0, ITEMS_MAX - late.length)];
}

// The entries of the list of reads (app-signals.js READS). `check` is the plain-read check of app-signals.js, handed in.
// fetch(ask, now): an entry whose read takes more than one action; ask(tool, args) runs a read of the same app, with its check.
// read(ask, now, memory): the same, giving its items itself and keeping what it asked in `memory`, an object of that entry's own, one per `create`
// (an account's), gone when the app is disconnected (ClickUp's owner).
function reads(check) {
  return [
    {
      app: 'todoist', name: 'Todoist', kind: 'task', tool: 'TODOIST_FILTER_TASKS', every: EVERY_MS, parse: todoistOf, check,
      // Todoist's own filter words, joined by & and | (a space between two filters fails): today's and the overdue ones, assigned to the owner or to no one.
      args: () => ({ query: '(today | overdue) & (assigned to: me | !assigned)', limit: LIMIT }),
    },
    {
      app: 'linear', name: 'Linear', kind: 'task', tool: 'LINEAR_LIST_LINEAR_ISSUES', every: EVERY_MS, parse: linearOf, check,
      args: () => ({ assignee_id: 'me', first: LIMIT }),
    },
    {
      // Asana needs a workspace: the owner's, from the current user.
      app: 'asana', name: 'Asana', kind: 'task', tool: 'ASANA_GET_MULTIPLE_TASKS', every: EVERY_MS, parse: asanaOf, check,
      args: () => asanaArgs(''),
      // A task in two workspaces' answers is one.
      fetch: async (ask) => {
        const rows = new Map();
        for (const w of asanaWorkspaces(await ask('ASANA_GET_CURRENT_USER', {})).slice(0, ASANA_WORKSPACES)) {
          for (const t of rowsOf(await ask('ASANA_GET_MULTIPLE_TASKS', asanaArgs(w)), ['tasks'])) rows.set(String(t?.gid), t);
        }
        return [...rows.values()];
      },
    },
    {
      // Every task of Google Tasks is the owner's own (and those assigned to them). A due day is a date: due on or before the end of today, in UTC as Google keeps it.
      app: 'googletasks', name: 'Google Tasks', kind: 'task', tool: 'GOOGLETASKS_LIST_ALL_TASKS', every: EVERY_MS, parse: googleTasksOf, check,
      args: (now) => ({ dueMax: `${dayOf(now)}T23:59:59Z`, showCompleted: false, showAssigned: true }),
    },
    {
      // Jira's own query: assigned to the signed-in user, not resolved, due by the end of today.
      app: 'jira', name: 'Jira', kind: 'task', tool: 'JIRA_SEARCH_ISSUES', every: EVERY_MS, parse: jiraOf, check,
      args: () => ({ jql: 'assignee = currentUser() AND resolution = Unresolved AND duedate <= endOfDay() ORDER BY duedate ASC', fields: ['summary', 'duedate', 'resolution', 'status'], max_results: LIMIT }),
    },
    {
      // ClickUp needs the owner's numeric id and a workspace: both kept for a few hours. A task that does not name the owner among its assignees is not read, whatever the answer holds.
      app: 'clickup', name: 'ClickUp', kind: 'task', tool: 'CLICKUP_GET_FILTERED_TEAM_TASKS', every: EVERY_MS, check,
      read: async (ask, now, memory) => {
        const who = Object.assign(memory, { at: -Infinity, me: '', teams: [], ...memory });
        if (!who.me || !who.teams.length || now.getTime() - who.at >= WHO_KEPT_MS) {
          const me = clickupUser(await ask('CLICKUP_GET_AUTHORIZED_USER', {}));
          const teams = clickupTeams(await ask('CLICKUP_GET_AUTHORIZED_TEAMS_WORKSPACES', {})).slice(0, CLICKUP_WORKSPACES);
          Object.assign(who, { at: now.getTime(), me, teams });
        }
        const rows = new Map();
        if (who.me) {
          for (const team of who.teams) {
            for (const t of rowsOf(await ask('CLICKUP_GET_FILTERED_TEAM_TASKS', clickupArgs(team, who.me, now)), ['tasks'])) {
              if (Array.isArray(t?.assignees) && t.assignees.some((a) => String(a?.id) === who.me)) rows.set(String(t.id), t);
            }
          }
        }
        return clickupOf([...rows.values()]);
      },
    },
    {
      // Trello's cards of the member, on open boards they can see; the ones with a due day that is not marked done are read.
      app: 'trello', name: 'Trello', kind: 'task', tool: 'TRELLO_GET_MEMBERS_CARDS_BY_ID_MEMBER', every: EVERY_MS, parse: trelloOf, check,
      args: () => ({ idMember: 'me', filter: 'visible', fields: 'name,due,dueComplete,closed,url,shortUrl' }),
    },
  ];
}

module.exports = { reads, itemOf, itemsOf, ITEMS_MAX, todoistOf, linearOf, asanaOf, googleTasksOf, jiraOf, clickupOf, trelloOf, clickupUser, dayOf, rowsOf };
