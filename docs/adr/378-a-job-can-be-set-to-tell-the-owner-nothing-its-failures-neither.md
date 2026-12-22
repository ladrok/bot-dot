# ADR-378: A job can be set to tell the owner nothing, its failures neither

- **Status:** Accepted (2026-12-22, the owner: "if I say do not inform me, it should also work for notifications")
- **Owning task:** [#2534](https://github.com/ladrok/bot-dot/issues/2534)
- **Changes:** "a failing job is said once" (BUSY-004, [ADR 182](182-a-job-that-fails-for-a-passing-reason-runs-again.md)): for a job on `never` it is not said at all; [ADR 188](188-the-chief-runs-a-failed-approved-job-again-by-itself.md): a look does not run such a job again by itself
- **Keeps:** the server decides once what is quiet; [ADR 013](013-a-change-to-an-approved-job-waits-beside-it.md) (a change to an approved job waits); a question is never lost (Milestone 8)

## Context

The owner told a bot not to write about a job. A job's `notify` was `report-only` or `always`, and both tell its first failure, so the bot answered that the job was silent and could not keep it. The job kept failing. Android's permanent notification named the failure all day: it read the bot's `failed` face and its last run, and not whether the server had called that run `quiet`.

## Decision

- **`notify: "never"`**, for an AI job and a script job: the owner hears nothing of its scheduled, called or file runs, whether they succeed, fail, are stopped, are cut off or are missed, a one-time job's included.
- **Decided in one place.** The run carries `notify: "never"`, and `lib/reporting.js` `silent` says whether an ended run is one the owner is told nothing of. `quietRun` asks it, so notifications, new replies and every app follow with no change of their own. What does not read `quiet` asks for it by itself: the bot's face (a silent failure is passed over, with the job's failures from before it was silenced, and the newest other run decides), the Chief's looks, checkup and care, the catch-up line and a project's overview.
- **What needs the owner still comes.** A card, a login request, a reply that ends with a question and a Reconnect card under a run (also a failed one: the card is made once a day for the account, so a lost one would hide the sign-out from every job). `never` is about news, not about work that waits for an answer.
- **`notify_owner` is not offered in a `never` run**, and its route refuses. Nor is `hand_to_chief`, whose items the Chief raises. The run is told that its reply is private and to tell the owner no other way. An urgent report is not an exception: the owner's word is stronger than a bot's idea of urgent.
- **The setting counts when it matters, not when the run began:** as a run ends, and before a report or a failure held through the night is delivered. An owner who says "don't tell me" at 06:50 is not told at 07:00.
- **A row that was never told starts again.** After `never` is taken off, the next failure is told as the first of a row, though the job failed before in silence.
- **"Run now" answers as always**, and the notify address of a job (`notifyUrl`) is still told: it is a machine's address the owner approved by itself, often one that waits for the end of a call, and has its own switch.
- **Android's permanent notification** names no `quiet` failure, from the feed or fetched. This ends the same for the repeated failures of a `report-only` job.

## Alternatives

- **Make `report-only` silent about failures.** Rejected: a watch that broke would look like a watch with nothing to say, for every owner who never asked for that.
- **A separate switch for failures.** Rejected: nobody asked for "tell me the news and hide the failures", and the words for the owner are one sentence.
- **Accept `notify_owner` in a `never` run and drop the report.** Rejected: the bot would believe, and could say, that the owner was told.
- **Pages offer "never" beside a page's schedule.** Not needed: by chat it is one sentence. A page whose job has it keeps it when its schedule is saved.
- **Judge the runs of before by the job's setting now.** Rejected: what was told was told; only what waits to be told is held back. But a failure told before does not keep the face `failed`, or stand on a project's overview, once the job has run again in silence: the owner would see it for ever.

## Consequences

- A `never` job can be broken for weeks and nobody hears of it. That is what was asked; its line on the jobs screen and the run history show it.
- A bot can say truthfully that a job is silent only when its `notify` is `never`; the instructions of the bots and the Chief say so.
- An app from before this shows such a job right, as it follows `quiet` and the bot's `state`; only a change's card shows the bare word `never`.
