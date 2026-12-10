# ADR-345: A bot's change to its job in the owner's own run needs no card

- **Status:** Accepted (2026-12-10).
- **Owning task:** the owner's report of 10 December 2026: asked in chat to change a scheduled job, the bot did, and the change came as a card ("a change · changed by itself").
- **Changes:** [ADR 013](013-a-change-to-an-approved-job-waits-beside-it.md) (what waits beside an approved job) and [ADR 178](178-cards-that-guarded-nothing-are-gone.md) ("a change to an approved job still waits beside it"). Builds on [ADR 064](064-a-check-a-bot-offers-runs-on-the-owners-yes.md).

## Context

ADR 178 approves a bot's new AI job at once when the bot sets it up in a run the owner started that has read nothing from outside (`ownerClean`), and ADR 064 does the same for a one-time check in any run the owner started (`ownerRun`). It kept the card for a change to an approved job. `normalizeJob` made that real by asking `autoApproved` without the run's standing for an approved job. So the owner who wrote "change the weekly job to ask me which days first" saw the bot's change land as a card to approve, though their message was the ask, and a job the bot added in the same chat would have run at once.

The reason for a card is that a page, a mail or a tool result may have asked for the change. A run that read nothing outside, and was started by the owner's own message, has no such reader: the owner is the only one who spoke.

## Decision

A change a bot makes to an approved job is made at once, under the rules of a new job (ADR 178, ADR 064):

- a **plain AI job** (no script, call, notify address or logins), or a **one-time check** within a week (ADR 064) it turns the job into, in a run the owner started that has read nothing from outside, never a job that is a script now.

The change replaces the approved definition and drops a change that waited, as the owner's own edit does (ADR 013). The bot's tool answers "Changed", not "Proposed a change", and its instructions say so.

Everything else waits beside the approved job as before: a change after the run read outside content (a one-time check too: a change replaces an approved job, so it needs a clean owner run in every case), in a run the owner did not start (a job's run, the Chief's, a teammate's), to or from a script job, a call or a notify address (also proposed in the owner's run), and a new login.

## Alternatives

- Keep the card and tell the owner it was needed: rejected, it asks the owner to approve what they just asked for.
- Apply at once in every run of the owner's, after outside content too: rejected, ADR 178 limits the owner's ask to a run no page could have steered.

## Consequences

- A bot's change in the owner's clean run is live at once and the job's run uses it from its next time; the reply's row (`Changed job …`) says it.
- A new one-time check is approved in any owner-started run (ADR 064), but a change that turns an approved job into one is not: it replaces what the owner approved, so it needs a clean owner run like any other change.
