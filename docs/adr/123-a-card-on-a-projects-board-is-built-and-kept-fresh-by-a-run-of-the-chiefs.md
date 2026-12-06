# ADR-123: A card on a project's board is built and kept fresh by a run of the Chief's

- **Status:** Accepted (2026-10-29)
- **Owning task:** [#775](https://github.com/ladrok/bot-dot/issues/775), spec [#774](https://github.com/ladrok/bot-dot/issues/774)
- **Builds on:** [ADR 073](073-the-chiefs-own-jobs-only-read.md) (a run of the Chief's own that only reads), [ADR 121](121-an-objectives-number-is-read-from-a-connected-app-by-a-read-only-run-of-the-chiefs.md) (an objective's number), [ADR 112](112-the-chief-helps-set-up-a-company-in-short-calls-and-botdot-reads-its-site.md) (short calls), [ADR 004](004-pieces-as-restricted-shape-lists.md) (nothing from Claude is markup)
- **Amended:** 2026-12-06 by [#1880](https://github.com/ladrok/bot-dot/issues/1880): the Fresh rule (a first build that failed, failures that pass, a card that needs a login), the card's own line for a failure, the place of a card in the line of runs, and the cost note.
- **Changed by:** [ADR 285](285-a-card-refreshes-on-its-own-rhythm-and-when-looked-at-and-bots-can-ask-for-a-refresh.md): a card's own period (`every`) and a look in the last 7 days in place of the fixed daily refresh, a refresh on open, and a refresh the Chief or a bot may ask for (**Fresh** and **The owner's alone** below)
- **Also changed by:** [ADR 284](284-a-cards-build-reads-the-project-or-the-web-never-both.md): a build reads the project (folder, logins, apps, web search) or the web (web search and pages), never both

## Context

The owner wants the Projects board to show small live cards they ask for in their own words ("Tracker for GitHub issues", "Number of customer calls"), anything. The Chief should ask at most three questions, then build the card itself, from the web or the owner's connected apps.

## Decision

- **A card is the project's,** kept in `data/project-cards.json` by project: its ask, the answers, its state (`asking`, `building`, `ready`, `failed`), what it shows (`body`) and `how` (the run's note of how it read it). The apps get it on the project (`cards`), without `how`.
- **The questions are one short call** with no tools (as the setup's help, ADR 112): a title, zero to three questions with up to four ready answers each, and which connected apps the card reads. A failed call builds the card from the ask alone.
- **A run of the Chief's own builds it** (as a job's, ADR 073): no chat and no tool that changes botdot. With apps it reads them read-only and has web search only, as a job does; without, it also reads web pages, as a page's run does. So a page it picks never sees the owner's app data. It answers one fenced `card` JSON object, or `FAILED: why`; botdot checks it field by field and keeps plain text and numbers only, which the apps draw with their own code. Its tool calls are the card's live line (`step`).
- **One card run at a time,** in a slot of its own: a card does not wait for a look, a job or a page's run. A card that waits for its turn is told its place (`queued`, how many runs are before it, 0 starts next), worked out when the project is sent and never stored; the apps say it in a line instead of the dots of the Chief's questions.
- **Fresh:** a day after its last try while the project runs (not archived), and on the owner's Refresh, a run reads it again, handed `how` (since [ADR 285](285-a-card-refreshes-on-its-own-rhythm-and-when-looked-at-and-bots-can-ask-for-a-refresh.md): after its own period, only while the owner looked at the project in the last 7 days, and when the owner opens it). A refresh that fails keeps what the card showed and says why on it. A card that failed its first build, with no `how` yet, is read again a day after too.
- **A failure that passes is tried again sooner:** when the run timed out, gave no answer, or failed on the network, on overload or because Claude was signed out, the card is `transient` and is built again after 15 minutes, then 1 hour, then 6 hours (`tries` counts them), and after that by the daily rule (since [ADR 285](285-a-card-refreshes-on-its-own-rhythm-and-when-looked-at-and-bots-can-ask-for-a-refresh.md): by the card's own period, a day at most for a card with no body yet and never for a `manual` one, and only while the project was looked at in the last 7 days). A built card, the owner's Refresh and the owner's Change end the count. A `FAILED:` answer, a malformed one and a run the owner had ended are never such a failure: the owner asked for the stop, so the card says "Stopped" and waits for its own period (ADR 285). The Chief's `stopAll('owner')` marks the card's run that way; no owner action calls it today (the only caller ends every run on a sign-out of Claude, which passes and is retried), so the rule is kept for the day one does.
- **A card that needs a login (ADR 126) is not read again each day,** for no login was added: it is built when the project's logins change after its last try, at once when the owner adds one.
- **The card says what happened in one short line** of its own (about 30 characters, for example "Took too long; trying again soon", "Claude isn't signed in"; with no "soon" once the three quick retries are spent), not the Chief's long sentences of `friendlyProblem`; the run's own words go to the server's log.
- **The owner's alone:** add, answer, change (asks anew; Close puts the card back as it was), refresh, remove. The Chief has no tool for cards yet. (Since then the Chief and the bots add, change and remove cards from a chat, and ADR 285 lets them ask for a refresh, once an hour; answering stays the owner's.)

## Alternatives

- **A tile of the Board with a script source** (ADR 071): refreshes without AI, but a script needs the owner's approval card, and "anything" the owner asks for rarely has an endpoint a script can read without the Chief working out how first.
- **A bot per card:** a bot, its job and its approvals for one number.
- **Questions asked in the Chief's chat** (mockup B): the owner leaves the board to answer.

## Consequences

- A card costs one Claude run when built and one a day after; after a failure that passes, at most three more (15 minutes, 1 hour, 6 hours) before its next period (a day unless ADR 285's `every` says another). A card that needs a login costs none until a login is added.
- Twelve cards at most per project.
- Android draws them in #776; an app without `project-cards` in `features` shows none.
