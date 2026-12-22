# ADR-374: A message that waits is kept and handed over by one module

- **Status:** Accepted (2026-12-21).
- **Owning task:** [#2512](https://github.com/ladrok/bot-dot/issues/2512).
- **Builds on:** [ADR 011](011-a-bot-does-one-thing-at-a-time-and-the-owners-message-waits.md), [ADR 040](040-a-waiting-message-is-steered-into-the-run-at-its-next-tool-call.md), [ADR 253](253-a-waiting-message-in-a-group-is-steered-into-the-busy-members-run.md).

## Context

A message to a busy bot and one to the Chief wait in two lines, `queue.json` and `chief-waiting-turns.json`. `lib/bots.js` and `lib/chief.js` each had their own `steer`, `takeSteered`, `unsteer` and `takeBack`, with their own copy of what makes a steered message read exactly once: the record is saved before the line, a failed save is undone, a Take back during a delivery waits for how it ends. Two changes since November had to be made in both.

## Decision

`lib/waiting-line.js` owns those mechanics for both: `add`, `mark`, `unmark`, `pull`, and `handOver`, with `isTaking` and `inFlight` for a delivery that has not settled. The two files on disk stay as they are.

The callers keep what differs: who may take a message (`steerable`), the words it is told in, and what follows. A bot's side also has a group's turns with their files, teammates' notes and the wait of a tool that ends for a steered message.

## Alternatives

- **One line for both, in one file.** A bot's queue also holds jobs, calls and work that carries on, each with its own limits. The owner's messages to the Chief share only the waiting.
- **Shared wording.** The bot is told what "the owner" sent, the Chief what "I" sent. A template for both would be harder to read than the two sentences.

## Consequences

Reading a message once is tested without a server (`test/waiting-line.test.js`): failed saves, a delivery that is refused, one that ends after its run, and a Take back in the middle. The server tests of steering stay.

Two failed saves behave differently now. A message whose removal can't be saved (a Take back, a Stop) waits on, where it was gone from memory and still in the file. A Take back during a delivery waits until the message is on the record, so when that save fails it says so, where it could give back a message the bot had already read.

One order is as it was: an engine took the message and then the run's record can't be saved. The message waits on and may be read a second time. Taking it off the line instead would leave it on no record at all, and the owner would not see that it was sent.

The order at the start of botdot did not change: `loadQueue` and `startKept` drop a message that is on a record already.
