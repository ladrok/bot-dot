// GitHub between the looks (ADR 306, #1946): with GitHub connected, botdot reads two things of the owner's by itself, with the
// other reads of app-signals.js (every 5 minutes, never in quiet hours, without a model), and makes each an item of kind
// `github`, weight 2:
// - a review asked of the owner on an open pull request, from when it is asked until it is given or withdrawn (GitHub then no
//   longer finds it asked of them);
// - a failed check on the newest commit of an open pull request the owner wrote, until a newer commit or a passing run.
// Each item is a record of the repository, the pull request's number and title and its web address, cut to one line: what
// GitHub holds is written by anyone, and is data, never instructions. The look is given the record only; it does not read
// GitHub itself (ADR 070). At most ITEMS_MAX of each kind are made, and an item carries `until`: a read that keeps failing keeps its
// items only that long (app-signals.js signals() drops it then), and every successful read makes it again. A check read GitHub
// refuses for one pull request (an organisation that limits the app) makes no item for it, and the rest of the read goes on.
const { oneLine } = require('./prompt-text');

const SEARCH = 'GITHUB_SEARCH_ISSUES_AND_PULL_REQUESTS'; // GitHub's own search, where @me is the connected account
const CHECKS = 'GITHUB_LIST_CHECK_RUNS_FOR_A_REF';
const REVIEWS_QUERY = 'is:open is:pr archived:false user-review-requested:@me'; // asked of the owner by name, not of a team of theirs
const MINE_QUERY = 'is:open is:pr archived:false author:@me';
const REVIEWS_MAX = 10; // the reviews asked for
const MINE_MAX = 10; // the owner's pull requests whose checks are read: one call each
const ITEMS_MAX = 5; // a look is told of this many items of each kind at most, so a pile of pull requests does not crowd the cards, jobs and dates out of its agenda
const KEEP_MS = 24 * 3600e3; // an item is gone this long after the read that made it, whatever the reads say after: a read that keeps failing keeps its items no longer
const FAILED = ['failure', 'timed_out']; // a check run's conclusion that is a failure
const SHA = /^[0-9a-f]{40}$/;
// A pull request's web address: https://github.com/owner/name/pull/12 (or a GitHub Enterprise host).
const PR_URL = /^https:\/\/[a-z0-9.-]+\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)$/i;

const listOf = (d, key) => (Array.isArray(d?.[key]) ? d[key] : Array.isArray(d?.data?.[key]) ? d.data[key] : Array.isArray(d?.response_data?.[key]) ? d.response_data[key] : []);

// The pull requests a search answered, as { owner, repo, number, title, url }: only an open pull request with a real address.
function pullsOf(data) {
  return listOf(data, 'items').map((i) => {
    const url = String(i?.html_url || '').trim();
    const m = PR_URL.exec(url);
    return m && i?.pull_request && i.state !== 'closed' && Number(m[3]) === Number(i.number) ? { owner: m[1], repo: m[2], number: Number(m[3]), title: String(i.title || ''), url } : null;
  }).filter(Boolean);
}
const named = (p) => `${oneLine(`${p.owner}/${p.repo}`, 80)}#${p.number} "${oneLine(p.title || '(no title)', 120)}" (${oneLine(p.url, 200)})`;

// The items of the reviews asked of the owner, from the search's answer.
const reviewItems = (data, now = new Date()) => pullsOf(data).slice(0, ITEMS_MAX)
  .map((p) => ({ key: `github:review:${p.owner}/${p.repo}#${p.number}`, kind: 'github', weight: 2, until: now.getTime() + KEEP_MS, text: `GitHub: a review is asked of the owner on ${named(p)}` }));

// The item of one of the owner's pull requests whose newest commit has a failed check, or null. runs: the check runs of that
// commit as GitHub answered them (the latest of each name). Keyed by the commit, so a newer commit is another item.
function checkItem(p, data, now = new Date()) {
  const runs = listOf(data, 'check_runs');
  const sha = String(runs.find((r) => SHA.test(String(r?.head_sha || '')))?.head_sha || '');
  const failed = runs.filter((r) => String(r?.head_sha || '') === sha && FAILED.includes(r?.conclusion)).map((r) => oneLine(String(r?.name || 'a check'), 40));
  if (!sha || !failed.length) return null;
  const which = failed.length > 3 ? `${failed.slice(0, 3).join(', ')} and ${failed.length - 3} more` : failed.join(', ');
  return { key: `github:check:${p.owner}/${p.repo}#${p.number}:${sha}`, kind: 'github', weight: 2, until: now.getTime() + KEEP_MS, text: `GitHub: a check failed (${which}) on the owner's pull request ${named(p)}` };
}

// The owner's own pull requests and the checks of each one's newest commit, as items, at most ITEMS_MAX. run(tool, args): a read action's data.
// The search failing fails the whole read, which then keeps what it read before (app-signals.js). A check read that GitHub refuses for one
// pull request makes no item for it and the others are read all the same; when every one of them fails (a rate limit, a token that ran out: no
// telling it from a refusal) the read fails as a whole, so that no item closes for an outage.
async function checkItems(run, now = new Date()) {
  const mine = pullsOf(await run(SEARCH, { q: MINE_QUERY, per_page: MINE_MAX, sort: 'updated', order: 'desc' })).slice(0, MINE_MAX);
  const out = [];
  let failure = null;
  let answered = 0;
  for (const p of mine) {
    let data;
    try { data = await run(CHECKS, { owner: p.owner, repo: p.repo, ref: `refs/pull/${p.number}/head`, filter: 'latest', per_page: 100 }); } catch (e) { failure = e; continue; }
    answered++;
    const item = checkItem(p, data, now);
    if (item) out.push(item);
  }
  if (failure && !answered) throw failure;
  return out.slice(0, ITEMS_MAX);
}

// The entries of the list of reads (app-signals.js READS). `read` is a read of several calls, which gives its items itself.
const reads = (checkRead) => [
  { app: 'github', name: 'GitHub reviews', kind: 'github', tool: SEARCH, check: checkRead, args: () => ({ q: REVIEWS_QUERY, per_page: REVIEWS_MAX, sort: 'updated', order: 'desc' }), parse: reviewItems },
  { app: 'github', name: 'GitHub checks', kind: 'github', tool: CHECKS, check: checkRead, read: (run, now) => checkItems(run, now) },
];

module.exports = { reads, listOf, pullsOf, reviewItems, checkItem, checkItems, REVIEWS_QUERY, MINE_QUERY, MINE_MAX, ITEMS_MAX, KEEP_MS, SEARCH, CHECKS };
