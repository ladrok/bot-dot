// Todoist, Linear and Asana between the looks (#1948, ADR 314): the owner's tasks that are due, read by the server itself,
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
// The workspaces of Asana's current user, as their ids.
const asanaWorkspaces = (data) => rowsOf(data, ['workspaces']).map((w) => String(w?.gid || '')).filter((g) => ID.test(g));
// The open tasks of the owner in one Asana workspace. `completed_since: 'now'` answers only open tasks.
const asanaArgs = (workspace) => ({ assignee: 'me', workspace, completed_since: 'now', opt_fields: ['name', 'due_on', 'due_at', 'permalink_url', 'completed'], limit: LIMIT });

const NAMES = { todoist: 'Todoist', linear: 'Linear', asana: 'Asana' };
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
  ];
}

module.exports = { reads, itemOf, itemsOf, ITEMS_MAX, todoistOf, linearOf, asanaOf, dayOf, rowsOf };
