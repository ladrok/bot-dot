# ADR-293: botdot's own reads of connected apps come from one list, and Outlook's mail and calendar join it

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#1924](https://github.com/ladrok/bot-dot/issues/1924), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Changes:** [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md), P7 ("Outlook is not read yet" is gone: Outlook is read, and the apps are read from one list)
- **Changed by:** [ADR 314](314-the-owners-due-tasks-in-todoist-linear-and-asana-are-read-between-the-looks.md) (an entry may be read less often than the rest and may take more than one action; Todoist, Linear and Asana join the list)
- **Changed by:** [ADR 313](313-microsoft-teams-is-read-between-the-looks-a-chat-message-the-owner-has-not-answered.md) (an entry may be a read of several calls that gives finished items of its own kind, `teams`, and keeps a memory between rounds; what is read is kept by the entry's name)
- **Changed by:** [ADR 315](315-money-that-needs-the-owner-in-stripe-quickbooks-and-xero-is-read-between-the-looks.md) (Stripe, QuickBooks and Xero join the list, read once an hour)
- **Changed by:** [ADR 309](309-slack-is-read-between-the-looks-a-direct-message-or-a-mention-the-owner-has-not-answered.md) (Slack joins the list with a read of several calls that gives finished items of its own kind, `slack`, as Teams does)
- **Changed by:** [ADR 306](306-github-is-read-between-the-looks-a-review-asked-of-the-owner-a-failed-check-on-their-pull-request.md) (an entry may be a read of several calls that gives finished items of its own kind, `github`; what is read is kept by the entry's name)
- **Changed by:** [ADR 319](319-gitlab-is-read-between-the-looks-a-review-asked-of-the-owner-a-failed-pipeline-on-their-merge-request.md) (GitLab joins the list with a read of the owner's to-dos that gives finished items of its own kind, `gitlab`)
- **Keeps:** [ADR 070](070-a-look-reads-the-owners-mail-and-calendar-read-only.md) (these reads go through no model, so they widen nothing a look's model can reach; a look still reads mail and calendar itself), [ADR 212](212-the-chief-worries-a-little-about-what-it-sees.md) (care reads the events as they are read), [ADR 006](006-a-look-is-its-own-read-only-chief-session.md) (only reads)

## Context

Between the looks botdot reads two apps by itself every 5 minutes, without a model: Gmail (unread mail of the last day) and Google Calendar (today and tomorrow). Each was written out by hand as its own branch of one function. An owner on Outlook got no meeting signal, no new-mail signal and none of the care a full calendar brings (ADR 212): Outlook was read only when a look happened to run. Every further app of the plan (#1946, #1947, #1948) would have added another branch.

## Decision

- **One list of reads** (`READS` in `lib/app-signals.js`). An entry names its app, its read action, its arguments at a given time, how its answer is parsed, what it makes (`mail` or `calendar` items) and, for the new ones, a check. `read()` walks the list; adding an app is adding an entry. What is read is kept per entry, so a read that fails keeps its own last answer (and is logged by its name), and an app that is no longer connected takes only its own items away.
- **Gmail and Google Calendar are the first two entries** and make the same items as before: the same actions, arguments, keys, weights and text. Their ids and keys are unchanged, so the agenda does not see them as new.
- **Outlook is two more.** Mail: `OUTLOOK_QUERY_EMAILS` on the inbox with the filter `isRead eq false and receivedDateTime ge <24 hours ago>`, 10 messages, the newest first. Calendar: `OUTLOOK_GET_CALENDAR_VIEW` for today from its start and tomorrow, 50 events. They make `mail` items (weight 2) and `calendar` items (weight 3 within the hour, 2 within two hours) as the Google ones do, and care (ADR 212) is given Outlook's timed events with Google's, so a full day or an early start in an Outlook calendar is a care item. All-day and cancelled events are left out, as Google's are. An Outlook id carries `outlook:` in front, so it never meets one of Gmail's or Google Calendar's, and may hold `=` and `-`. An answer that ignores the filter is not trusted: a message already read, or older than a day, is left out again on the server.
- **A time Graph answers is read in the zone it names.** Outlook answers a wall-clock time with the zone beside it: UTC and a name of the IANA list are read; a zone botdot cannot read (a Windows name) leaves that event out, never at a wrong hour.
- **Only a plain read is used.** Of an app's actions the server takes the ones Composio describes as a plain read: `OUTLOOK_QUERY_EMAILS` (the same read of the inbox as `OUTLOOK_LIST_MESSAGES`, by an OData filter) and `OUTLOOK_GET_CALENDAR_VIEW`, which Composio's page names for "what's on my calendar today" (`OUTLOOK_LIST_EVENTS` also exists). Each Outlook read is asked, before it runs, whether Composio's own description of the action says `readOnlyHint` and none of `createHint`, `updateHint`, `destructiveHint` (the rule of `connector-approvals.js`); an action with no such description, or a conflicting one, is not run, and is logged as a failed read. Gmail and Google Calendar get no new check: they were not checked, and "no change to what they do" holds.
- **Google and Outlook together: each mail and each meeting once.** The first app of the list keeps it. A meeting is the same by its invitation's id (`iCalUID`, `iCalUId`) or by its title and start; a mail by its sender and subject, ignoring case. Within one app nothing is merged: two meetings of the same name at the same hour in one calendar stay two.
- **What an app holds is data.** An Outlook subject, sender and title reach a signal only through `oneLine`, which makes a line of it and prints it inert, as for Gmail; the agenda and the look's prompt do the same after that.
- **Quiet hours and the rhythm are as they were:** every 5 minutes, never two reads at once, none in quiet hours. With Outlook connected that is up to 2 more read actions each time.
- **No API change and no new setting.** Nothing the server sends or accepts changes, so there is no `features` entry: an older app is not affected. The owner sees only that Outlook now speaks as Gmail does.

## Alternatives

- **`OUTLOOK_LIST_MESSAGES` for mail.** The same read of one folder, with filters by name; `OUTLOOK_QUERY_EMAILS` takes one standard OData line that says all the conditions in one place, which the tests can read. Either would do: Composio describes both as reads.
- **`OUTLOOK_LIST_EVENTS` for the calendar.** It lists the calendar's events; Composio's page names the calendar view for "what's on my calendar today", which is the question asked here (a window of two days).
- **A branch more, as for Gmail and Google Calendar.** Three apps of the plan are still to come; each would be a branch of a function that already holds two.
- **Compare mail by its internet message id.** The same mail in two apps would be exactly one, but neither answer carries it without the full headers; sender and subject is what both answers have.
- **A check on Gmail and Google Calendar too.** It could stop a read that has worked since ADR 175 if Composio's description of that action lacks the hint. Left for a change that has seen the descriptions.

## Consequences

- Outlook's answers are described by Composio only as `data`: the shapes read here (`value`, `from.emailAddress`, `start.dateTime` with `timeZone`, `isRead`, `isAllDay`, `isCancelled`, `iCalUId`) are Microsoft Graph's, written from its documentation, and the arguments (`folder`, `filter`, `top`, `orderby`, `start_datetime`, `end_datetime`) from Composio's page. They are to be checked on a real Outlook account before this merges (the pull request says so); a read that Composio refuses is logged by name and changes nothing else.
- With Gmail, Google Calendar and Outlook connected, up to 4 Composio read actions every 5 minutes outside quiet hours (about 720 a day). With Outlook alone, 2.
- A meeting an Outlook invitation shares with a Google calendar is one signal, not two, so it starts one look and not two.
- A mail forwarded from one app to the other by the same sender with the same subject counts as one; two different mails with the same sender and subject in the two apps do too.
