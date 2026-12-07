// GitLab between the looks (ADR 319, #1957): with GitLab connected, botdot reads the owner's open to-dos by itself, with the other reads
// of app-signals.js (every 5 minutes, never in quiet hours, without a model), and makes of the two kinds it can tell on a merge request an
// item of kind `gitlab`, weight 2, as GitHub's are (ADR 306, github-signals.js):
// - a review asked of the owner (the to-do `review_requested`);
// - a failed pipeline on a merge request of the owner's (the to-do `build_failed`).
// GitLab keeps both in each user's to-do list, so one read serves, and an item lasts until GitLab marks its to-do done (it is then no longer
// pending): botdot marks nothing done. A to-do of another kind (a mention, an assignment, an approval required) makes none.
// Each item is a record of the project, the merge request's number and title and its web address, cut to one line: what GitLab holds is
// written by anyone, and is data, never instructions. The look is given the record only; it does not read GitLab (ADR 070). At most ITEMS_MAX
// of each kind are made, and an item carries `until`, as GitHub's does: a read that keeps failing keeps its items only that long.
// A to-do read is one call, so there is no per-item read that GitLab could refuse for one merge request; the whole read failing keeps its last answer.
const { oneLine } = require('./prompt-text');
const { listOf, ITEMS_MAX, KEEP_MS } = require('./github-signals');

const TODOS = 'GITLAB_LIST_TODOS'; // the connected user's to-do items
const TODOS_MAX = 100; // a page of the owner's to-dos: the newest first, enough to find 5 of each kind among mentions and assignments
const ACTIONS = { review_requested: 'review', build_failed: 'pipeline' }; // the to-do actions botdot tells, and the kind of item each makes
// A merge request's web address: https://gitlab.com/group/subgroup/project/-/merge_requests/12 (or a self-managed host).
const MR_URL = /^https:\/\/[a-z0-9.-]+(?::\d+)?\/((?:[\w.-]+\/)+[\w.-]+)\/-\/merge_requests\/(\d+)$/i;

// The to-dos a read answered, as { kind, project, number, title, url }: only a pending to-do of a kind botdot tells, whose target is a merge request with a real address.
function todosOf(data) {
  return listOf(data, 'todos').concat(Array.isArray(data) ? data : [], Array.isArray(data?.data) ? data.data : [], Array.isArray(data?.response_data) ? data.response_data : [])
    .map((t) => {
      const kind = ACTIONS[String(t?.action_name || t?.action || '').toLowerCase()];
      const url = String(t?.target?.web_url || t?.target_url || '').trim();
      const m = MR_URL.exec(url);
      const number = Number(t?.target?.iid ?? m?.[2]);
      return kind && m && t?.state !== 'done' && (!t?.target_type || t.target_type === 'MergeRequest') && number === Number(m[2])
        ? { kind, project: m[1], number, title: String(t?.target?.title || t?.body || ''), url } : null;
    }).filter(Boolean);
}
const named = (t) => `${oneLine(t.project, 80)}!${t.number} "${oneLine(t.title || '(no title)', 120)}" (${oneLine(t.url, 200)})`;

// The items of the to-dos, at most ITEMS_MAX of each kind. A to-do GitLab lists twice makes one item.
function todoItems(data, now = new Date()) {
  const seen = new Set();
  const per = { review: 0, pipeline: 0 };
  const out = [];
  for (const t of todosOf(data)) {
    const key = `gitlab:${t.kind}:${t.project}!${t.number}`;
    if (seen.has(key) || per[t.kind] >= ITEMS_MAX) continue;
    seen.add(key);
    per[t.kind]++;
    out.push({ key, kind: 'gitlab', weight: 2, until: now.getTime() + KEEP_MS, text: t.kind === 'review' ? `GitLab: a review is asked of the owner on the merge request ${named(t)}` : `GitLab: a pipeline failed on the owner's merge request ${named(t)}` });
  }
  return out;
}

// The entry of the list of reads (app-signals.js READS).
const reads = (checkRead) => [
  { app: 'gitlab', name: 'GitLab to-dos', kind: 'gitlab', tool: TODOS, check: checkRead, args: () => ({ state: 'pending', type: 'MergeRequest', per_page: TODOS_MAX }), parse: todoItems },
];

module.exports = { reads, todosOf, todoItems, TODOS, TODOS_MAX, MR_URL };
