# ADR-371: A run that waits for your OK waits in one module

- **Status:** Accepted (2026-12-21).
- **Owning task:** [#2513](https://github.com/ladrok/bot-dot/issues/2513).
- **Builds on:** [ADR 010](010-a-connected-app-action-waits-in-its-run.md), [ADR 067](067-the-owners-mention-in-a-room-runs-the-bot-with-every-step-on-a-card.md), [ADR 107](107-an-irreversible-step-on-a-bots-computer-waits-for-a-card.md).

## Context

Four places hold a call of a run open until the owner answers: an action in a connected app (`lib/connector-approvals.js`), a step that cannot be undone (`lib/irreversible-steps.js`), a tool of a run from a shared room (`lib/room-runs.js`) and a login (`lib/login-requests.js`). Each kept its own map of waiting calls, its own slices of 25 seconds, its own end after ten minutes and its own way to say on the feed that the run waits. They had drifted: a room's run never said that it waited, so the apps drew it as working, and one that waited at two of them was said to go on when the first was answered.

## Decision

- **`lib/waiting-runs.js` owns the waiting:** opening a call, the slices it is read in, settling it, its end when the time is up or the run ends, whether a run waits, and the `run_waits` event. The event with `waitingFor: "ok"` is sent when a run starts to wait at one of the four, so it can come again for a run that waits already, which changes nothing in the apps. The one that says it goes on is sent once, when the run waits at none of them any more.
- **The four are adapters.** Each keeps only its own rules: what needs an OK, what its card says, what a yes does, and what the run is told. No rule of who may approve what changed.
- **A shared room's run says that it waits**, as the others do (`run_waits`, `waitingFor: "ok"`). Neither ADR 067, 178 and 249 nor the change that brought `run_waits` (#1095) gives a reason for its silence.
- A login keeps its own times (15 minutes, and 7 days for one whose run ended) and its own events. The 7 days count from the last run that gave up on it; they counted from the first.

## Alternatives

- **Leave four copies and only add the room's event.** The next difference between them would be found by an owner again.
- **One module for the rules as well.** The rules have nothing in common but the wait. A module that knew all four would be as large as the four.

## Consequences

- A new thing that waits for the owner is an adapter with its rules, and the feed and the run's `waitingFor` follow.
- While a run still waits at another of the four, the feed does not say that it goes on.
- `test/waiting-runs.test.js` covers the wait once. The tests of the four keep their own rules.
