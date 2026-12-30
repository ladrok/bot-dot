# ADR-182: A job that fails for a passing reason runs again

- **Status:** Accepted (2026-11-10, the owner's go on "less heavy, less minding the bots": 3 tries, 5, 10 and 15 minutes after each failure)
- **Changes:** BUSY-004 ("a failing job is said once"): a passing failure is tried again before it is told
- **Also changed by:** [ADR 378](378-a-job-can-be-set-to-tell-the-owner-nothing-its-failures-neither.md) (a job on `never`: its failure is not told at all)
- **Keeps:** the row, said once and held at night (BUSY-004); the run's own carry-on after a failing API (#1093)

## Context

A scheduled job that failed because Claude's servers were busy, or because its run didn't start, waited for its next time: the next day for a daily job. The owner saw the failure and pressed "Run now" by hand. Owners felt they had to mind their bots.

## Decision

- **Which failures.** A repeating job's scheduled run whose error kind (`lib/outcomes.js` `errorKind`) is `rate_limit`, `api_error`, `no_start`, `idle` or `timeout`. A run already carries on once in its own session after a failing API (#1093); this comes after that, as a new run.
- **When.** 5 minutes after the run ended, then 10 after the next failed try, then 15: three tries. The scheduler starts a try in the minute its time has come, as `trigger: "schedule"`.
- **Quiet.** A failed run that is tried again is `quiet`, has `retryAt`, and is no part of the row: the job's line and the row's count stay as they were. When the last try fails, that run is told by the row's rules (the first of a row by day, held at night), with `retried: 3`.
- **One at a time.** While a run of the job is going or waits its turn, by "Run now" or carried on after a restart too, no try starts: its end says whether one is still needed ([#2631](https://github.com/ladrok/bot-dot/issues/2631)). A try that finds the bot's queue full stays due.
- **Ends.** A run of the job that ends well ends the tries, one by "Run now" included. A job switched off or waiting for approval loses its try. The tries are kept with the queue (`queue.json`, `jobRetries`), so a restart does not lose them.
- **A script's look is tried by itself** ([#2632](https://github.com/ladrok/bot-dot/issues/2632)). When the AI's look at what a script job printed fails for a passing reason, the same look runs again with the same output; the script is not started for it, since it may have noted what it found and print nothing the second time. The try is kept under the script run's id, so two finds of one job each have their own tries. When the last one fails, or the job is switched off or removed, the script's own run shows, so what it found is not lost.
- **Not tried again.** Any other failure (the job's own error, a usage limit, a sign-out), "Run now", the owner's message and a one-time job (which has its own wait for a sign-in).

## Alternatives

- **Try at the next minute.** Rejected: a busy API is rarely over in a minute, and the run already waited one.
- **Ask the Chief to diagnose each failure.** Kept for the last failure only; a passing one needs no thought, only time.

## Consequences

- A job that hit a busy moment is done half an hour later at worst, without the owner.
- A job that fails for good is told up to 30 minutes later than before, and spends up to three more runs.
