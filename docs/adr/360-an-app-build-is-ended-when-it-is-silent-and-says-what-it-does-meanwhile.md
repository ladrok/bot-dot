# ADR-360: An app's build is ended when it is silent, and says what it does meanwhile

- **Status:** Accepted
- **Owning task:** [#2248](https://github.com/ladrok/bot-dot/issues/2248)
- **Amends:** [ADR 354](354-the-chief-asks-at-most-three-questions-then-builds-an-app-onto-the-board.md) (the build's run, its Building card), applying [ADR 043](043-a-run-is-ended-when-it-is-silent-not-when-it-is-long.md) to it

## Context

ADR 354 runs an app's build as one of the Chief's runs through `runLook`, the path of a look, a page's run and a card's run, whose one clock is `LOOK_TIMEOUT_MS`: 5 minutes from the start, whatever the run does. On hq (2026-12-11) a to-do list was ended at exactly 5 minutes and the owner was told "Took too long". The Chief there runs on a provider model through Claude Code; a timed reproduction of the same build thought for 124 s before its first file and was still rewriting files at 269 s, with no try and no publish yet. The real build also reads the kit, tries the app, fixes it and publishes it: 6 to 10 minutes. ADR 043 already says a run is ended when it is silent, not when it is long, but only a bot's run and a Chief's turn had that clock.

Nothing was left to say why: Claude Code runs with `--no-session-persistence`, an app's build had no run log, `runBuild` caught the error and logged nothing, and the card kept one short line. And the Building card showed no step for minutes, for a step was a whole `write_app_file` call that had arrived.

## Decision

- **An app's build has its own clock** (`lib/chief.js` `buildApp`): it is ended after `BUILD_IDLE_MS`, 5 minutes, with no line from Claude Code, and at `BUILD_LIMIT_MS`, 30 minutes, from its start however it works. Every line counts as a sign of life: a step, a tool's answer, a word being written, and Claude Code's `thinking_tokens` events while a model thinks. Looks, a page's run, a card's run, a checkup and a memory review keep `LOOK_TIMEOUT_MS`. Two constants, no setting (as ADR 043); tests set them with `BOT_DOT_BUILD_IDLE_MS` and `BOT_DOT_BUILD_LIMIT_MS`. 5 minutes is far above the longest wait inside a build (its tools answer in seconds; `try_app` kills its start after 3 s) and above what the reproduction showed between two lines.
- **A build that was ended says how**: the error has `endedBy` (`idle` or `limit`); its kind is `idle` or `too-long` (not `limit`, which is a usage limit's). Both are failures that pass, as ADR 354 (#2249) has them: the build is tried once more by itself, at the end of the line, before the owner hears of it. Only then is the card's line "It stopped making progress" or "Took too long", in the owner's language, with Try again under it.
- **A failed build can be read afterwards.** `runBuild` writes one line to botdot's log (`[apps] build <id> failed after <s> s on <model>: <kind>: <error with its stderr>`); the build's record (`data/app-builds.json`) keeps `elapsedMs`, `model`, `kind` and the end of the run's stderr (`detail`, 2,000 characters), botdot's alone; and the run's stream-json lines are kept, as a bot run's are, in `data/app-build-logs/<build id>.jsonl`, each try with a first line saying what was asked and a last one saying how it ended (every try of one build in its one file): the newest 20 logs, each cut at 2 MB, the partial messages left out (the whole message follows each).
- **The Building card says what the run does now and for how long.** The build runs with `--include-partial-messages`, and botdot reads from each line what it does now: `thinking` (a thinking block, a reply being written, `thinking_tokens`, a tool's answer being read), `read`, `write` with the file named as soon as the call's `path` is written, `try`, `publish`. `building[]` of `GET /api/dashboard` has `startedAt` (anew on each try) and `now: { kind, what, at }`, kept in memory only; the feed's `app-build` is sent when it changes, at most once a second per build. The web page and the Android app draw it as a line above the steps, "Writing app.js · 4 min", the time counted on the device, on the one Building card that has Stop, Dismiss and Try again (#2249).

## Alternatives

- **A longer `LOOK_TIMEOUT_MS`**, or a longer limit for the build alone. Still ends a build that works, only later, and a stuck one holds the one slot of builds for that long.
- **Silence only, no ceiling.** A run that loops, writing as it goes, would hold the slot of builds for ever, against ADR 354's one build at a time.
- **20 minutes of silence, as ADR 043's.** A bot's run waits for tools of up to 15 minutes; a build has no such tool, and the owner watches its card: 5 minutes of nothing is a build that is stuck.
- **Claude Code's own session files** (no `--no-session-persistence`) to read a failed build. They hold the Chief's prompt in the Chief's home, are kept by Claude Code's rules and not botdot's, and leave out the stderr; botdot's own bounded log keeps what is needed.

## Consequences

- A build on a slow model gets up to 30 minutes; one that stops moving ends after 5, and the next build in line starts. Tried once more by itself, a build that fails this way may hold the slot twice as long before the owner hears of it.
- A failed build is diagnosed from botdot's log, its record and its run's log on the server, not from the card's line. The logs hold the owner's ask, answers and app data, as a bot run's log holds its work.
- An app that does not know `now` or `startedAt` draws the card as before, without the line.
- The iOS app does not draw the Building card yet: noted on its catch-up issue.
