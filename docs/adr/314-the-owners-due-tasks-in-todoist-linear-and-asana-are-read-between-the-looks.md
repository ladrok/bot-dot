# ADR-314: the owner's due tasks in Todoist, Linear and Asana are read between the looks

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#1948](https://github.com/ladrok/bot-dot/issues/1948), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Changes:** [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) (a new kind, `task`, from a task of the owner's in a connected app that is due), [ADR 293](293-botdots-reads-of-connected-apps-come-from-one-list-and-outlooks-mail-and-calendar-join-it.md) (an entry of the one list may be read less often than the rest, and may take more than one read action)
- **Changed by:** [ADR 316](316-the-owners-due-tasks-in-google-tasks-jira-clickup-and-trello-are-read-the-same-way.md) (Google Tasks, Jira, ClickUp and Trello join the `task` kind; the cap of 5 items counts all seven apps)
- **Keeps:** [ADR 070](070-a-look-reads-the-owners-mail-and-calendar-read-only.md) (these reads go through no model and only read), [ADR 212](212-the-chief-worries-a-little-about-what-it-sees.md) (care counts what it is given; it is given these too), [ADR 006](006-a-look-is-its-own-read-only-chief-session.md) (a look decides what to say, or NOTHING)

## Context

botdot noticed a to-do that is due only when it was a to-do of one of its own projects (`lib/attention.js`). An owner who keeps their tasks in Todoist, Linear or Asana got no "this is due today" from the Chief. All three are among the well-known apps (`lib/connected-apps.js`), and ADR 293 made the server's own reads one list that an app joins by an entry.

## Decision

- **Three entries of the list of reads**, written in `lib/task-reads.js` and appended to `READS` in `lib/app-signals.js`. Each is run only when Composio describes its actions as a plain read (the check of ADR 293), and each makes items of kind `task`.
  - **Todoist:** `TODOIST_FILTER_TASKS` with Todoist's own filter words, `(today | overdue) & (assigned to: me | !assigned)`: today's and the overdue tasks, assigned to the owner or to no one (a task in a project of their own is assigned to no one). Up to 100.
  - **Linear:** `LINEAR_LIST_LINEAR_ISSUES` with `assignee_id: 'me'`, up to 100. The server keeps the issues with a due day that are not completed, canceled or archived.
  - **Asana:** `ASANA_GET_CURRENT_USER` for the owner's workspaces, then `ASANA_GET_MULTIPLE_TASKS` in each, at most 3, with `assignee: 'me'` and `completed_since: 'now'` (only open tasks), up to 100 each. A task in two answers is one. `ASANA_SEARCH_TASKS_IN_WORKSPACE` is not used: without a paid Asana plan it drops its filters.
- **The item.** A task due today is weight 1, an overdue one weight 2: the weights of a project's to-do. Its text says the app, the task's title (one line, inert), its due day and its web address: `Todoist: task overdue since 2026-12-06: "Renew the domain" (https://app.todoist.com/app/task/7002)`, or `due today, 2026-12-07`. A due time is read on this machine's calendar, as a project's to-dos are. The address is kept only when it is https on the app's own site (todoist.com, linear.app, asana.com); a Todoist task without one gets Todoist's own.
- **It closes by itself.** The key holds the app, the task's id and its due day. A task that is done, no longer the owner's, or moved to a later day is gone from the answer or under another key, and the agenda closes its item, as it closes a ticked to-do. A task due today that is still open tomorrow keeps its item, now of weight 2, as a project's to-do does.
- **Read every 15 minutes.** A task's due day changes slowly. An entry of the list may say `every`: it is read at most that often, while mail and calendar are still read every 5 minutes; none in quiet hours, as before. An entry that takes more than one read action (Asana) says `fetch` in place of one action.
- **The look is told of it.** `task` joins the kinds a look's agenda is told of, since a look does not read these apps itself. An overdue task is a weight-2 item like an overdue to-do: put to Jev's gate where the admin chose Jev, and otherwise it waits for the next look.
- **At most 5 items.** A backlog of overdue tasks must not crowd the cards, jobs and dates out of a look's 12 agenda lines, nor have Jev asked once per task: the most overdue are items, but 2 of the 5 places stay for tasks due today so a backlog never hides them, and the rest are counted only by care's "too much at once".
- **Too much at once.** The overdue tasks count with the projects' overdue to-dos toward care's "too much at once" (5 or more, ADR 212).
- **No API change and no new setting.** Nothing the server sends or accepts changes, so there is no `features` entry.

## Alternatives

- **A task of the owner's in a shared Todoist project by the owner's id.** It needs one more read for the owner's id; `assigned to: me` says the same in Todoist's own words.
- **Every 5 minutes, as the mail.** Three more actions every 5 minutes for something that changes in days.
- **`ASANA_SEARCH_TASKS_IN_WORKSPACE`.** One call instead of two, but it drops its filters without a paid plan, so it would answer every task of the workspace.
- **Each app a kind of its own.** A look reads a task the same way whichever app holds it, and care counts them together.

## Consequences

- The answers are described by Composio only as `data`. The fields read (Todoist's `content`, `due.date`, `due.datetime`, `url`; Linear's `identifier`, `title`, `dueDate`, `url`, `state.type`; Asana's `gid`, `name`, `due_on`, `due_at`, `permalink_url`, `completed`; the current user's `workspaces`) are each app's documented API, and the reads take the rows from a list, from one under a name (`results`, `issues`, `nodes`, `tasks`) or from a JSON string of either. They are to be checked on real accounts before this merges (the pull request says so). Which Todoist filter words mean "mine" in a shared project is not verified.
- Linear and Asana answer at most 100 open items each (per Asana workspace), and the server keeps the due ones: an owner with more open items assigned than that may miss a due one. Todoist's filter is applied by Todoist, so it answers only due ones.
- A Todoist task assigned to no one counts as the owner's: in a project of their own that is every task. In a shared project it may be a task nobody took.
- With all three connected, up to 3 more read actions every 15 minutes outside quiet hours (5 with Asana in three workspaces).
- A title or an address an app holds reaches the agenda only as an inert line, and the item's text may be put to Jev, as a mail's subject is.
