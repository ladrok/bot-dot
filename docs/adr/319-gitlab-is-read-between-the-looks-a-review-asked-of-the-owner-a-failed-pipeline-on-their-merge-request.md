# ADR-319: GitLab is read between the looks: a review asked of the owner, a failed pipeline on their merge request

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#1957](https://github.com/ladrok/bot-dot/issues/1957), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Changes:** [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) (a new kind, `gitlab`, read with the reads of P7), [ADR 293](293-botdots-reads-of-connected-apps-come-from-one-list-and-outlooks-mail-and-calendar-join-it.md) (GitLab joins the list of reads)
- **Follows:** [ADR 306](306-github-is-read-between-the-looks-a-review-asked-of-the-owner-a-failed-check-on-their-pull-request.md) (the same for GitHub: its `until`, its cap, its quiet kind and its record are used as they are)
- **Keeps:** [ADR 320](320-a-kind-that-starts-no-look-learns-from-the-answer-to-the-message-that-said-it.md) (`gitlab` starts looks, so it learns from `noticed` and is not in `RAISED_KINDS`), [ADR 070](070-a-look-reads-the-owners-mail-and-calendar-read-only.md) (no model reads GitLab in a look)

## Context

An owner whose code is on GitLab got nothing by itself when someone asked them for a review or a pipeline failed on their merge request, while an owner on GitHub does (ADR 306). Composio has no triggers for GitLab, so a timed read is the only way.

## Decision

- **With GitLab connected, one entry joins the list of reads** (`lib/gitlab-signals.js`, in `READS` of `lib/app-signals.js`), read every 5 minutes with the others, never in quiet hours, without a model, first checked to be an action Composio describes as a plain read (ADR 293).
- **GitLab's to-do list is the source.** GitLab keeps for each user a to-do for a review asked of them (`review_requested`) and for a failed pipeline on their merge request (`build_failed`). The entry reads `GITLAB_LIST_TODOS` once, for the pending to-dos on merge requests (100 at most, so that mentions and assignments in front do not hide the two kinds), and makes an item of each to-do of those two kinds: `gitlab:review:<project>!<n>` and `gitlab:pipeline:<project>!<n>`, weight 2, 5 of each kind at most. A to-do of any other kind (a mention, an assignment, an approval required, a to-do on an issue) makes none, and so does one whose state is `done` or whose target has no merge request's web address, whatever filter the read asked for.
- **An item lasts until GitLab marks its to-do done**, by the owner in GitLab or by GitLab when the review is given or the pipeline passes: the to-do is then no longer pending, the next read does not make it, and the item closes. botdot marks nothing done.
- **Each item is a record:** the project's path, the merge request's number and title and its web address, each through `oneLine`, as one line, and only a to-do whose address is `https://<host>/<project path>/-/merge_requests/<n>` with the number the to-do says makes one (subgroups and a self-managed host are fine).
- **An item expires on its own,** as GitHub's does: `until` is 24 hours after the read that made it, and `signals()` drops it then, so a read that keeps failing keeps its items no longer than a day. The whole read failing keeps its last answer (app-signals.js), so an outage closes no item.
- **No per-merge-request read.** The to-do list answers everything the entry needs in one call, so GitHub's rule for a read refused for one pull request has nothing to apply to here: the one call either answers or the whole read fails.
- **It is a kind like GitHub's:** `gitlab` is in the kinds a look is told in its agenda as records, is not among the apps a look reads (`look.js` `APPS`), is put to Jev as a mail is, and, when the owner leaves it unanswered (a quiet kind, ADR 175 P6), starts no more looks and is no longer told to any look except the item that started one. `noticed: "gitlab"` is kept on the look it started. It is not a kind that starts no look, so it needs no `[[raised: …]]` mark (ADR 320).
- **No API change.** What the server sends and accepts is the same; a look's record may say `noticed: "gitlab"`, as it says any kind.

## Alternatives

- **`GITLAB_LIST_MERGE_REQUESTS` with `scope: reviews_for_me`.** It would find the reviews, but not the failed pipelines, and a pipeline would need one more read per merge request. Kept as the fallback if the to-do list does not serve on a real account.
- **An entry per kind of to-do.** One call serves both; two entries would read the same list twice.
- **Reading the mentions as well.** The ticket names two kinds; a mention is the owner's own to follow in GitLab and would crowd the agenda.
- **Marking the to-do done when the item is answered.** botdot only reads (ADR 070's spirit; no write is asked of GitLab).
- **Amending ADR 306 instead of a new ADR.** The source (a to-do list, not searches), the kind and the way an item closes differ; as Slack and Teams each have an ADR beside GitHub's, GitLab has one, and the code they share (`listOf`, the cap and the lifetime of an item) is shared in the code.

## Consequences

- With GitLab connected, one more Composio read action every 5 minutes outside quiet hours.
- The answer's shape (`action_name`, `state`, `target_type`, `target` with `iid`, `title` and `web_url`, `target_url`, `body`) is GitLab's REST one, written from its documentation; Composio's page says only `data`, and the names of the arguments of `GITLAB_LIST_TODOS` (`state`, `type`, `per_page`) are taken from the REST ones too. The owner checks all of this on a real GitLab account before this merges: this was not checked on one.
- A pipeline that fails again on a merge request whose to-do GitLab keeps pending is the same item.
