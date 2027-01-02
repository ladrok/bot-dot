# ADR-316: the owner's due tasks in Google Tasks, Jira, ClickUp and Trello are read the same way

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#1956](https://github.com/ladrok/bot-dot/issues/1956), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Changes:** [ADR 314](314-the-owners-due-tasks-in-todoist-linear-and-asana-are-read-between-the-looks.md) (four more apps join its `task` kind; an entry's `read` may keep what it asked between reads, as ADR 313's does)
- **Keeps:** ADR 314 (the item, its weights, its key, the 15 minutes, the cap of 5 items with 2 places for tasks due today, care's count), [ADR 293](293-botdots-reads-of-connected-apps-come-from-one-list-and-outlooks-mail-and-calendar-join-it.md) (one list of reads, each run only as a plain read), [ADR 070](070-a-look-reads-the-owners-mail-and-calendar-read-only.md) (the server's own reads, no model, only reads)

## Context

#1948 (ADR 314) reads the owner's due tasks from Todoist, Linear and Asana. An owner who keeps them in Google Tasks, Jira, ClickUp or Trello got nothing. Each is one entry of the list of reads, in `lib/task-reads.js`, making the same items. This is a smaller step than ADR 314 and changes none of its rules, so it is a new ADR that extends 314 rather than an edit of it: 314 is about three apps and one way of reading, and what is added here (a kept owner id, a date that is not a time) is each app's own.

## Decision

Four entries, each run only when Composio describes its actions as plain reads, every 15 minutes, never in quiet hours. The action names and their arguments are from Composio's page for each app (`docs.composio.dev/toolkits/<app>`, read on 2026-12-07).

- **Google Tasks:** `GOOGLETASKS_LIST_ALL_TASKS` with `dueMax` the end of today (`YYYY-MM-DDT23:59:59Z`), `showCompleted: false` and `showAssigned: true` (a task assigned to the owner in Docs or Chat is theirs). Every task is the owner's. Google keeps a due day as midnight UTC of that day, so it is **read as the day it says**, not converted to this machine's calendar (a conversion would move it to the day before west of Greenwich). A task with status `completed` is dropped.
- **Jira:** `JIRA_SEARCH_ISSUES` with `jql: assignee = currentUser() AND resolution = Unresolved AND duedate <= endOfDay() ORDER BY duedate ASC`, the fields `summary`, `duedate`, `resolution` and `status`, up to 100. Anything with a resolution or a status of category Done is dropped again by the server. The address is the site of the issue's own API address plus `/browse/KEY`, kept only on `atlassian.net`. For a Jira connected by OAuth 2.0 (3LO), which Composio uses, the API address is `api.atlassian.com/ex/jira/<cloudId>/…` and names no site, so such an item has **no address** (the site would need one more read, of Jira's accessible resources; not done here).
- **ClickUp:** `CLICKUP_GET_FILTERED_TEAM_TASKS` needs a workspace (`team_Id`, required) and takes assignees by numeric id, so two more reads come first: `CLICKUP_GET_AUTHORIZED_USER` (the owner's id) and `CLICKUP_GET_AUTHORIZED_TEAMS_WORKSPACES` (the workspace has no other source). Both are **kept for 6 hours**, per account and in memory (in the `memory` that a `read` of an entry is given by ADR 313: one object per entry and per account, dropped when the app is disconnected), not asked every round. Then the tasks, in each of at most 3 workspaces, with `assignees: [owner]`, `due_date_lt` the start of tomorrow on this machine's calendar and subtasks included. A task that names assignees but not the owner is dropped whatever the answer holds, as is a closed, done or archived one. A due time (ms) is read on this machine's calendar.
- **Trello:** `TRELLO_GET_MEMBERS_CARDS_BY_ID_MEMBER` with `idMember: 'me'`, `filter: 'visible'` (cards on open boards the owner can see) and the fields `name`, `due`, `dueComplete`, `closed`, `url`, `shortUrl`. Trello answers every card of the owner, so the server keeps those with a due time that are not `dueComplete` and not archived (`closed`); the time is read on this machine's calendar.
- **The same item as ADR 314.** Kind `task`, weight 1 due today and 2 overdue, the same key (`task:<app>:<id>:<due day>`), so a task done, marked done, moved to a later day, archived or no longer the owner's closes its item. A title is one line, and an address is kept only when it is https on the app's own site (`tasks.google.com`, `atlassian.net`, `clickup.com`, `trello.com`); none of the four has a fallback address, as Todoist has, so an app that gives none (Jira by OAuth) gives an item without one.
- **One cap for all seven apps.** The 5 items and the 2 places for tasks due today of ADR 314 count the tasks of every app together, and care counts every overdue one.
- **No API change, no new setting, no `features` entry.**

## Alternatives

- **Amend ADR 314.** It is still only proposed, so it could be. A separate record keeps the three first apps' reasons (Todoist's filter words, Asana's workspaces) apart from this one's (a date that is a date, an owner id that is kept).
- **ClickUp's owner asked every round.** Two extra reads every 15 minutes for something that almost never changes. Kept for 6 hours it costs two reads in 6 hours; if another ClickUp account is connected within that time, the old owner's id answers nothing (the rows must name it) until the memory runs out or the app is disconnected.
- **`GOOGLETASKS_LIST_TASKS`.** It takes one list at a time; `LIST_ALL_TASKS` is one read.
- **Notion and monday.com** have no general "assigned to me and due" (each board names its own columns): left out, as the ticket says.

## Consequences

- None of the four answers is described by Composio beyond `data`. The fields read are each app's documented API (Google Tasks `id`, `title`, `status`, `due`, `webViewLink`; Jira `id`, `key`, `self`, `fields.summary`, `fields.duedate`, `fields.resolution`, `fields.status.statusCategory.key`; ClickUp the user's `user.id`, workspaces' `teams[].id` and tasks' `id`, `name`, `due_date`, `status.type`, `assignees[].id`, `url`; Trello `id`, `name`, `due`, `dueComplete`, `closed`, `url`), taken from a list, from one under a name or from a JSON string of either. The owner checks each on a real account before this merges (the pull request says so). Not verified: whether ClickUp's `due_date_lt` includes a task due today without a time, and the time ClickUp stores for a day alone.
- Google Tasks answers at most 1,000 tasks, Jira and ClickUp 100 (ClickUp's first page only): a larger backlog of due tasks may miss some, the least overdue last for Jira (ordered by due day) and in no set order for Google Tasks.
- A Trello card with a due time is the owner's when they are a member of it; a card they only watch is not read.
- With all four connected, 4 to 6 more read actions every 15 minutes outside quiet hours (one each for Google Tasks, Jira and Trello, and one per ClickUp workspace, at most 3), and 2 more for ClickUp's owner every 6 hours.
