# ADR-381: A bot goes on in the background with what the owner wants and has not got

- **Status:** Accepted (2026-12-31, the owner asked for bots that pursue goals: a memory of goals, a heartbeat, a step of their own, a check of the result, and a message only for a finding worth it)
- **Owning task:** [#2672](https://github.com/ladrok/bot-dot/issues/2672)
- **Keeps:** the day's budget of unasked messages and quiet hours ([ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md)); [ADR 248](248-a-bot-that-waits-watches-and-botdot-wakes-it.md) (watches); the project dispatcher and its approved plans

## Context

A bot worked when it was asked, when a job was due, or when a watch ended. A bot that searched for a document and did not find it said so and was done. Facts the owner told it in later chats made another search worthwhile, and nothing started one. What was there did not fit: a job repeats the same work at a set time and reports it, a watch reads one address, the Chief's looks decide what to say and do no work, and the dispatcher runs two or three steps the owner approved.

## Decision

- **A pursuit** (`lib/pursuits.js`, `pursuits.json`) is what the owner wants, what is known, what is missing and what was tried. A bot keeps one with `keep_after` in its own chat with the owner; the Chief gives a bot one, changes it or turns all of it off with `background_work`. **Every running project with an open goal is one too**, without anyone setting it: the goal and objectives are its record, and the bots of its teams take turns, each in its own role. So the project's goals set the direction and the assistants do the work.
- **The heartbeat needs no model.** Once a minute botdot looks for the pursuit due the longest and starts its bot, when the bot is free. First step after 3 hours (a project: a day), an hour after a new fact. A step that brought nothing waits 1, 2, 4, then 7 days, and five in a row rest until something new is known. A failed run waits 3 hours, doubled each time, and five in a row rest too; one the owner stopped waits 3 days. A project's changed goal brings its next step forward.
- **Limits:** 5 for a bot, 4 steps a day for the account, one at a time, 60 days with nothing new, and none while the owner has written nothing for 7 days.
- **One step a run.** The run gets the record and is told to choose one step that was not tried, compare the result with the record, open the source, and log it with `log_step`: `nothing`, `progress` or `found`.
- **The server holds the gate on messages, not the prompt.** `notify_owner` is refused in such a run until it logged `found` with the finding, its source and how it was checked, in that same run. A finding the owner was told before is refused (the same words, or the same source with mostly the same words); one a failed run never delivered may be told by the next. Failures are quiet. What needs the owner still reaches them: a question only they can answer, after which the pursuit rests until there is something new (a project's waits 3 days), and a Reconnect card.
- **It only reads outside, and starts nothing.** In connected apps and the owner's remote servers every action that sends, changes or deletes is refused, without a card; so is `api_request` with anything but GET, and every request for a login or a payment. Of botdot's own tools it has those named in `lib/pursuits.js` (read, keep notes and files, add to the project's to-do); every other route is refused, also one added later: no reminder, watch, job, message to a bot or hand-over to the Chief. Work does not multiply by itself. It counts as having read the web from the start.
- **No new screen.** The run is a `schedule` run whose `jobName` is the pursuit's name, so every app draws it as it does a job's. What the bot keeps after shows beside its watches at the end of its chat, with the same button to stop it (`kind: "pursuit"`). Stopping it, or turning all of it off, ends a step that goes on. A project's has no chip: closing the goal, archiving the project or telling the Chief ends it.

## Alternatives

- **A repeating job made by the bot.** Rejected: the same work at the same hour, with no memory of what was tried, no backing off and no end. It is what the owner asked not to have.
- **A model decides at each heartbeat whether to work.** Rejected: it costs on every beat, most of them for nothing. The clock and the record decide when; the model decides what, once, in the run.
- **Through the dispatcher.** Rejected: its steps are approved one by one and move a plan forward. Pursuits run beside it and touch none of its state.
- **Trust the prompt to stay silent.** Rejected: "nothing new" reports are the failure the owner named.
- **A switch in Settings.** Not now: the chip stops one, and the Chief turns all off in one sentence.

## Consequences

- Up to 4 runs a day are spent without being asked for, on the bots' own models and connections. A bot at its limit is passed over.
- Sameness of a finding is judged by words. The same document found at another address in other words gets past it; the run is told what was found before.
- Commands (also with a saved login), the browser and the screen are held to reading by the instructions and by the cards that are there already, not by a rule of their own.
- A pursuit goes with the run it was kept in when that is forgotten ([ADR 016](016-a-forgotten-note-is-erased-and-a-removed-one-ends.md)). One the Chief gave is not tied to the Chief's chat; it is closed by its chip or by the Chief.
