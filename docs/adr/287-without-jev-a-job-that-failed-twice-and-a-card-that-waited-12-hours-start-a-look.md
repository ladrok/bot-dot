# ADR-287: Without Jev, a job that failed twice and a card that waited 12 hours start a look

- **Status:** Accepted (by the owner's merge, 2026-12-06)
- **Owning task:** [#1918](https://github.com/ladrok/bot-dot/issues/1918), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Changes:** [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) ("Without Jev nothing is asked and it waits for the next look")
- **Keeps:** [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) (the weight-3 rule, the rules of a look, learning per kind), [ADR 082](082-the-admin-chooses-haiku-or-jev-to-pick-who-answers-in-a-group.md) (Jev is the admin's choice)

## Context

Between the clock's looks botdot starts a look by itself for a meeting within the hour (weight 3) and, when the admin chose Jev, for a weight-2 item that Jev says cannot wait. On an install without Jev a weight-2 item (new mail, a failed or late job, an overdue to-do, a card that waited 12 hours) never starts a look: it waits for the next one by the clock, which is about 100 minutes away in a day with the even spread and many hours when the owner named two or three times. Most installs have no Jev. So botdot reacted to meetings and to its own checks, and to nothing else.

Two of those items need no judgment to be told apart. A job that failed twice in a row is not a blip, and a card that has waited 12 hours in Needs you is blocking something. ADR 175 rejected a Haiku call per item for its cost; a rule over data the server already holds spends no model call.

## Decision

- **A rule without a model** (`lib/attention.js`, `wake`) starts a look for a weight-2 item that plainly cannot wait, wherever Jev is not the router and when a Jev call fails:
  - a **job** item whose job failed twice or more in a row (`failures`, which `attentionFacts` already handed over and the detector ignored);
  - a **card** item (a card that waited 12 hours in Needs you).
- **Once per run of failures.** The next failure of a job is a new item (its key holds the run), so the rule would start a look for the third failure too. A run of failures is one streak, named by when it began (`since`): the item keeps `streak`, and a streak that has already started a look starts no more, even when its first item has left the agenda meanwhile. A streak that began again after a success is a new one. A job that did not run (`missed`) did not fail and is not a candidate.
- **Only when the next look by the clock is more than 45 minutes away** (`nextInMin`, handed by `lib/look.js`). At 45 minutes or less the item waits for it, as before. With no look by the clock ahead, the rule starts it.
- **New mail, an overdue to-do and a late run keep waiting for the next look.** A mail from a person who matters is a later part of the proactivity plan ([#1941](https://github.com/ladrok/bot-dot/issues/1941)).
- **With Jev chosen, Jev decides:** it is asked once per item as before, and an answer below 0.7 means the item waits. When its call fails (an error, no answer in time, an answer without a likelihood) the item is marked and the rule decides, now and in the minutes after, as the 45-minute condition allows; Jev is not asked again.
- **Everything else of a look botdot starts stays:** never in quiet hours, in the first hour, while the Chief works or while the owner wrote in the last 10 minutes; each item starts one look; a kind the owner does not answer starts none (learning per kind); one message over the day's limit once a day.
- **Such a look is not urgent.** It is a weight-2 item's look: its message rings as a reply does. Only a weight-3 item's look is announced as `urgent`.

## Alternatives

- **Ask Haiku about each weight-2 item.** What ADR 175 rejected: a model call per item and minute.
- **Start a look for every weight-2 item without Jev.** New mail and an overdue to-do would start looks on most days; the owner would find the Chief writing for things the next look raises anyway.
- **Start a look on the first failure.** One failure is often a blip, and the Chief's own care (ADR 212) and the job's line already say it once; two in a row is the first that is a pattern.
- **Key the item by the run of failures, not by the run.** One item per streak would need the agenda to refresh a kept item's text and weight as the count grows; the item's key is also how the look is told why it starts. Keeping one item per run and the streak beside it changes less.

## Consequences

- On an install without Jev, a job that fails twice in a row, or a card that waits 12 hours, reaches the owner within a minute or two of the look being allowed, not at the next look. Per job that is at most one extra look for a run of failures, and one per card, inside the day's limit plus its one message over.
- A day with several jobs failing at once can start several looks, one per minute at most, until the day's limit and its one extra message are spent; the owner's learning per kind turns the kind off when they do not answer.
- No model call is spent on deciding.
- `docs/api.md` changes in its description of the look's kinds only; no route, field or `features` entry changes, so apps need nothing new.
