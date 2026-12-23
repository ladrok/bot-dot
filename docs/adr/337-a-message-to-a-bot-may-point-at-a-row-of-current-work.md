# ADR-337: A message to a bot may point at a row of Current work

- **Status:** Accepted
- **Owning task:** [#2151](https://github.com/ladrok/bot-dot/issues/2151); amended by [#2616](https://github.com/ladrok/bot-dot/issues/2616): a row that has left Current work no longer blocks the message
- **Extends:** [ADR 245](245-the-project-overview-is-the-board.md) and [ADR 276](276-a-message-to-the-projects-manager-may-point-at-a-tile-of-its-board.md)

## Context

Opening a bot's chat from Current work loses the row the owner had in mind. The owner often wants to ask a short question about that specific run or to-do.

## Decision

- With `work-chat` in `features`, a row that leads to a bot's own chat opens it with a removable About chip. Until the bot says what it is doing, the chip names the row by its state. The selection stays with that bot's draft while the owner moves between chats.
- The message uses the existing `card` and `project` fields with a `work:<row id>` reference. Botdot checks the row against Current work in that project and verifies that it belongs to the receiving bot's own chat.
- The client sends the chip text as `workLabel`. The message keeps it for the owner and adds the row's working line and note at Send as context, so a change while the message waits cannot change what it was about. The turn reads that text as quoted data. The owner's question and any mentions it contains come from the message box.

- A row can leave Current work between the owner picking it and Send (#2616). The message is still taken, with the label the owner saw. The bot is told that the row was no longer in Current work and that it may have finished, failed, been stopped or been removed, never that it succeeded. If the run or to-do still exists, its task and note go along as quoted context.
- A row that left is checked against what is known of it. The bot must be in the project, and a run or to-do that still exists must have been this bot's own row there: one of another bot, a group, the Chief or another project is refused. A to-do's row is the bot's that was doing it, which its tick would lose, so the tick keeps it as `didBy`.
- An id that leads to nothing (a deleted to-do, a cleared run) is taken with the app's label alone. The turn then says nothing the server knows beyond the project's name, so it can reveal nothing of another bot's work.

## Alternatives

Prefilling the message with the row would mix the bot's words with the owner's question and could interpret mentions from the row as the owner's. A removable reference keeps the message and context distinct.

Refusing a row that has left, as this ADR first did, made the owner work out that removing the reference lets the message through. Short steps often end while the owner types. Refusing only ids that lead to nothing would still block a message about a to-do deleted meanwhile.

## Consequences

The existing waiting and history behavior for board references applies. A row that is gone by the time the owner sends does not stop the message. A refused reference keeps the draft in the box, and the owner can remove the reference.
