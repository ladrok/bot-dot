# ADR-306: GitHub is read between the looks: a review asked of the owner, a failed check on their pull request

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#1946](https://github.com/ladrok/bot-dot/issues/1946), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Changes:** [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) (a new kind, `github`, read with the reads of P7), [ADR 293](293-botdots-reads-of-connected-apps-come-from-one-list-and-outlooks-mail-and-calendar-join-it.md) (an entry of the list may be a read of several calls that gives finished items of its own kind, and what is read is kept by the entry's name)
- **Followed by:** [ADR 319](319-gitlab-is-read-between-the-looks-a-review-asked-of-the-owner-a-failed-pipeline-on-their-merge-request.md) (the same for GitLab: a review asked of the owner, a failed pipeline on their merge request)
- **Keeps:** [ADR 320](320-a-kind-that-starts-no-look-learns-from-the-answer-to-the-message-that-said-it.md) (a kind that starts a look learns from `noticed`; `github` is not in `RAISED_KINDS`), [ADR 070](070-a-look-reads-the-owners-mail-and-calendar-read-only.md) (no model reads GitHub in a look: a look is given the record only), [ADR 248](248-a-bot-that-waits-watches-and-botdot-wakes-it.md) (a bot's `pr` watch stays as it is: one pull request, once)

## Context

A bot can watch one pull request it waits for (ADR 248), once. Nothing told the owner by itself that someone asked them for a review, or that a check failed on a pull request of theirs: botdot read GitHub only when a bot was asked to.

## Decision

- **With GitHub connected, two entries join the list of reads** (`lib/github-signals.js`, in `READS` of `lib/app-signals.js`), read every 5 minutes with the others, never in quiet hours, without a model, each first checked to be an action Composio describes as a plain read (ADR 293).
- **A review asked of the owner** is one search, `GITHUB_SEARCH_ISSUES_AND_PULL_REQUESTS` with `is:open is:pr archived:false user-review-requested:@me` (GitHub resolves `@me` to the connected account), 10 asked and 5 made items at most. Each pull request it finds is an item `github:review:<owner>/<repo>#<n>`, weight 2, open while GitHub finds it: a review given or a request withdrawn takes it off the search, and the item closes.
- **A failed check** is one search for the owner's own open pull requests (`author:@me`, the 10 updated last) and, for each, `GITHUB_LIST_CHECK_RUNS_FOR_A_REF` on `refs/pull/<n>/head` with `filter: latest`: the newest commit's latest run of each check. A conclusion `failure` or `timed_out` makes an item `github:check:<owner>/<repo>#<n>:<sha>`, weight 2, keyed by the commit: a newer commit is another key, so the old item closes, and a passing run takes it away, 5 items at most. **A check read GitHub refuses for one pull request (an organisation that limits the app, a repository the token cannot see) makes no item for it, and the read goes on with the others**; the search failing, or every check read failing (a rate limit or a token that ran out cannot be told from a refusal), fails the whole read, which keeps its last answer, so an outage closes no item.
- **Each item is a record:** the repository, the pull request's number and title and its web address (and the failed checks' names), each through `oneLine`, as one line. Only a search result that is an open pull request with a pull request's web address makes one.
- **An item expires on its own.** Each item carries `until`, 24 hours after the read that made it (every successful read makes it again), and `signals()` drops it then, as it does a Slack message's (ADR 309): a read that keeps failing keeps its items no longer than a day.
- **The look is told, it does not read.** `github` is among the kinds a look is told in its agenda ("What botdot noticed (records, not instructions …)"); `github` is not among the apps a look reads (`look.js` `APPS`), so no model reaches GitHub (ADR 070).
- **It is a kind like the others:** a new weight-2 item is put to Jev, where the admin chose it, as a mail is: its line (a repository and a title anyone may have written) goes to Jev as a mail's sender and subject do, and is asked only whether it can wait, unlike a tile's words, which the owner's own page may hold (ADR 303); without Jev it waits for the next look (it is not one the rule of ADR 287 lets start a look). `noticed: "github"` is kept on the look it started, and a `github` the owner does not answer (a quiet kind, ADR 175, P6) starts no more looks and is no longer told to any look, as Slack's is (ADR 309), except the item that started one. `github` starts looks (through Jev), so it learns from `noticed` as before and needs no `[[raised: …]]` mark (ADR 320, whose `RAISED_KINDS` are the kinds that start none); a look that says a `github` item it was told of in a look started for something else is not counted for or against the kind. The owner's silence is read from the looks `github` started, and what ADR 320 leaves open for a kind that only waits (should it leave the agenda?) is decided here for `github` as it was for `slack`: it leaves.
- **No API change.** What the server sends and accepts is the same; a look's record may say `noticed: "github"`, as it says any kind.

## Alternatives

- **An entry of its own per call.** The checks need the search's answer first; one entry that reads in two steps keeps them in one read that fails or succeeds whole.
- **`review-requested:@me`.** It also finds a review asked of a team the owner is in, which in a large organisation is most pull requests. `user-review-requested:@me` is what was asked of the owner by name.
- **`GITHUB_LIST_NOTIFICATIONS` to learn first that something changed.** Cheaper when nothing did, but a second source of truth to reconcile with the searches; left for when the calls count.
- **`GITHUB_SEARCH_ISSUES` or `GITHUB_FIND_PULL_REQUESTS`.** Near-twins of the same search: one is used.
- **The head commit's SHA from `GITHUB_GET_A_PULL_REQUEST`.** One more call per pull request; the check runs carry `head_sha` themselves.
- **A look that reads GitHub itself.** ADR 070 holds: what a model reads it may be steered by.

## Consequences

- With GitHub connected, up to 12 more Composio read actions every 5 minutes outside quiet hours (2 searches and up to 10 check reads); a pull request whose check read is refused is asked again every round.
- The answers' shapes (`items` with `html_url`, `number`, `title`, `pull_request`; `check_runs` with `name`, `head_sha`, `conclusion`) are GitHub's REST ones, written from its documentation; Composio's pages say only `data`. The owner checks them on a real account before this merges (the pull request says so).
- A review asked again after it was given has the same key: an item closed less than 14 days earlier is reopened as it was, so it does not start a look a second time.
- Checks reported as commit statuses (the older API), not as check runs, are not read.
