# ADR-324: Who is at work on a group message, who waits and who is next is read through one module

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#2057](https://github.com/ladrok/bot-dot/issues/2057), the third step of [#2029](https://github.com/ladrok/bot-dot/issues/2029)
- **Amends:** [ADR 019](019-the-botdot-server-gives-the-turns-in-a-group.md) ("The count is not kept: it is read"), [ADR 080](080-a-long-turn-in-a-group-goes-on-in-the-background.md) (a member has one turn of a message at work)
- **Builds on:** [ADR 079](079-a-later-message-in-a-group-waits-for-the-line-before-it.md), [ADR 253](253-a-waiting-message-in-a-group-is-steered-into-the-busy-members-run.md), [ADR 018](018-a-group-is-a-chat-of-its-own-and-a-turn-is-a-run-of-its-member.md)

## Context

"Who is at work on this message, who waits, who is next and why" was answered in six places of `lib/group-chat.js` (`view`, `ahead`, the `blocked` closure inside `advance`, `turnFacts`, `working` and the readers of the replies) and in four callbacks of `lib/bots.js` (`held`, `together`, `holds`, `inBackground`), each from a different slice of three stores: the message's file, the run index and the runs at work, and the bots' queues. The "why" was written nowhere: it was a `return` in the middle of `advance`. Two faults of December 2026 came from a slice nobody asked: a turn working in the background (#2015) and a run a member asked for (#2016) were state that the line did not know of. ADR 019 says the count of replies "is not kept: it is read", but not what else is read, from where, or by whom.

## Decision

- **A group keeps one thing of a line: the message's file.** `to`, `line`, `turns`, `limit`, `done` and the other fields of [`lib/group-message.js`](../../lib/group-message.js), written by `lib/group-chat.js` as before. Everything else about a line (who is at work on it, who waits, who is next, whether anything of it starts now, how many replies it has) is **read**, never kept, from the run index, the runs at work and the queues.
- **It is read through `lib/group-line.js` and nowhere else.** The module is a function of two things: the message record and a **world**, the read half of the `runs` dependency of `create` in `lib/group-chat.js` (`record`, `turns`, `atWork`, `waits`, `steering`, `steered`), with the members (`members.bot`, `members.paused`, `members.claudeOut`) and the group's messages. It writes nothing and keeps nothing, and answers fresh at every call. Nothing else derives who is at work or next.
- **The world is the seam, and it has two adapters:** [`lib/group-runs.js`](../../lib/group-runs.js) in production, handed the run index, the `active` runs and the queues of `lib/bots.js` as arguments, and the hand-made worlds of the tests (`test/group-line.test.js` at the module's interface, `test/group-line-reasons.test.js` and `test/group-hands-on.test.js` through the group's chat, `test/group-runs-module.test.js` for the production adapter on stand-ins). #2058 moved it out of `lib/bots.js`; `lib/group-runs.js` requires none of it.
- **Every change of state stays in `lib/group-chat.js`:** `advance`, the background timer, the limit, "Go on", "Stop all", hand-ons. They read the module and write the message as before. `lib/bots.js` asks the module (`groupChat.lines`), through `lib/group-runs.js`, whether a waiting turn is held (`held`) and whether its member is skipped (`skips`); `together`, `holds` and `inBackground` are no exports of the group's chat any more, and `held` no longer restates what is at work.
- **The reasons a member's turn does not start are one fixed list** (`WHY` in `lib/group-line.js`), asked of a line as `why()`: `[{ botId, why }]`, a member that starts having none. They are checked in the order the line moves on in, and a reason a line has holds up everything behind it.
  - `busy`: its bot is at other work, and the turn waits in the bot's queue.
  - `earlier`: a message before it has a line that goes on with a member this one is for.
  - `ownTurn`: its own earlier turn of this message is still at work (in the background, #2015), or a turn of a later message it took meanwhile is at work in the foreground.
  - `inOrder`: the turn before it in the line is at work, or, for a waiting turn in a queue, another turn of its message is.
  - `limit`: the line is stopped at the limit, or has reached it with a turn still to come.
  - `signedOut`: what its bot runs on is held, signed out or over its usage limit.
  - `steered`: the owner steered its waiting turn into a run that is going and that has not read it yet.
- **Which of a group's runs count as replies has names, with the filter each reader puts on them,** in the same module: `replies` (ended, no pass: the chat, the count towards the limit, the preview), `repliedTo` and `lastSpeaker` (of those, one that ended well), and `stands` (of those, one that stands in the chat a turn reads: not at work, no pass, not one a forget left out). The next reader of "which runs are replies" is a name here, not a new filter.

### Where each reason was decided before

Lines of `lib/group-chat.js` and `lib/bots.js` on main at 5cf5d7afe (`held`, `skips` and the world have since moved to `lib/group-runs.js`, #2058).

| Reason | Decided in | Now |
| --- | --- | --- |
| `busy` | `waiting` `:156`, read by `view` (`waitsFor`) `:204` and by `advance` before the next turn is given `:407` | `line.waiting()`, `line.shown()` |
| `earlier` | `ahead` `:366`, read by `view` and by `advance` `:398`; `steer` `:735` for a message that waits for the lines before it | `line.ahead()`, `line.waits()` |
| `ownTurn` | the `blocked` closure inside `advance` `:429` (#2015); `inTurn` `:164` for the foreground | `line.ownTurn(id)`, `line.next()` |
| `inOrder` | `inTurn` `:164` in `advance` `:399`; `held` in `lib/bots.js` `:4121` with `together` `:471` and `inBackground` `:843`, which restated it | `line.waits()`; `lines.held(turn)` |
| `limit` | `advance` `:404`/`:405` (`atLimit`, `sinceOwner`, `repliesOf` `:170`); `holds` `:474` for a turn in a queue | `line.limited()`, `line.reachedLimit()`; `lines.held(turn)` |
| `signedOut` | the last line of `advance`'s choice `:434`, and for a lost turn `:412` | `line.next()` |
| `steered` | `steeredTurns` `:158`, `readIn` `:154`, read by `view` (`steering`) and `steer` | `line.steering()`, `line.shown()`; `started` and `pending` read what was steered in |
| (a lost turn after a restart) | `lostIn` `:160` | `line.lost()`; its member is `signedOut` while that holds, otherwise the turn is given again |
| (a member skipped) | `skips` `:462`, `toCome` `:173` | `lines.skips(turn, id)`, `line.coming()` |

The list has one reason more than the plan of #2057 named: `inOrder`. The turns of one message come one after another (ADR 019), and that is why a member that is free and whose bot is idle still does not start, so it is a reason the line gives.

### What the table does not change

- **Behaviour.** The module is a move of what the code asked, in the order it asked it. What `view` hands the apps (`waitsFor`, `steering`, `next`, `canTakeBack`), what starts and when, the stored files, `docs/api.md` and `features` are as they were, and no word the owner reads changed.
- **`waitsFor` keeps naming the members a message waits for, not every member that does not start.** When a message waits for an earlier line (`earlier`), `why()` names every member of its line, because none of them starts; `waitsFor` still names only those the earlier line goes on with, as the apps are handed it today. `next` still lists the members of a line that are no longer paused or in the group, and the apps filter by the group's members as before. A difference between the module's answer and what `view` sends is a ticket of its own, not a change here.

## Alternatives

- **Keep the line in the message's file** (a `stage` or a list of reasons), so that nothing is read from the stores. Rejected: it needs a migration of every group's file, and it makes a second copy of what the run index and the queues already say, which is how #2015 and #2016 went wrong. The file stays the only thing a group keeps.
- **One call that decides everything `advance` does.** Rejected: `advance` writes between its reads (it reads the replies of the turns that ended, stops at the limit, drains a queue, gives a lost turn again), and each of those changes the answer. The module is read-only and `advance` asks it again after each write.
- **A module that takes the stores as three arguments** (the run index, the runs at work, the queues). Rejected for the one `runs` dependency that `lib/group-chat.js` already has: it is what both adapters implement, and what #2058 moved into `lib/group-runs.js`.
- **Leave `held` in `lib/bots.js` and make it call `together`, `holds` and `inBackground`.** Rejected: that is the restatement this ADR removes.

## Consequences

- A change to who is at work, who waits or who is next is a change to one file, `lib/group-line.js`, and is tested at its interface with a hand-made world, where it took a bot, a queue and a stand-in for Claude.
- A new reason is a name in `WHY` and a clause of `why()`, and a new reader of "which runs are replies" is a name in the same file.
- `lib/group-chat.js` loses the slices (`started`, `waiting`, `lostIn`, `atWork`, `inTurn`, `pending`, `repliesOf`, `toCome`, `ahead`, `blocked`, `replies`), `skips`, `holds`, `together` and `inBackground`, and keeps every write.
- The process still keeps its own memory of a line (`timers`, `routingNow`, `going`, and what the feed was last told: `told`, `toldAsks`, `toldLimit`); this ADR does not move it.
