# ADR-337: A message to a bot may point at a row of Current work

- **Status:** Accepted
- **Owning task:** [#2151](https://github.com/ladrok/bot-dot/issues/2151)
- **Extends:** [ADR 245](245-the-project-overview-is-the-board.md) and [ADR 276](276-a-message-to-the-projects-manager-may-point-at-a-tile-of-its-board.md)

## Context

Opening a bot's chat from Current work loses the row the owner had in mind. The owner often wants to ask a short question about that specific run or to-do.

## Decision

- With `work-chat` in `features`, a row that leads to a bot's own chat opens it with a removable About chip. Until the bot says what it is doing, the chip names the row by its state. The selection stays with that bot's draft while the owner moves between chats.
- The message uses the existing `card` and `project` fields with a `work:<row id>` reference. Botdot checks the row against Current work in that project and verifies that it belongs to the receiving bot's own chat.
- The client sends the chip text as `workLabel`. The message keeps it for the owner and adds the row's working line and note at Send as context, so a change while the message waits cannot change what it was about. The turn reads that text as quoted data. The owner's question and any mentions it contains come from the message box.

## Alternatives

Prefilling the message with the row would mix the bot's words with the owner's question and could interpret mentions from the row as the owner's. A removable reference keeps the message and context distinct.

## Consequences

The existing waiting and history behavior for board references applies. If a row is gone by the time the owner sends, the draft stays in the box and the owner can remove the reference.
