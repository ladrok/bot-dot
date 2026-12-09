# ADR-336: Files from a delegated task keep their original reply address

- **Status:** Accepted
- **Owning task:** [#2149](https://github.com/ladrok/bot-dot/issues/2149)
- **Builds on:** [ADR 011](011-a-bot-does-one-thing-at-a-time-and-the-owners-message-waits.md), [ADR 148](148-the-owner-talks-to-a-team-through-its-lead.md)

## Context

A bot can finish work for a teammate and name the files it made. The teammate can repeat those names to the owner, whose app then looks for them in the replying bot's folder. That folder can hold a different file of the same name.

## Decision

- A bot attaches the files it means to give the owner with `attach_file` before it reports them ready. botdot keeps the bytes in the original run's outbox. Files sent as inputs to a teammate remain inputs.
- When a waiting bot continues, botdot gets the files from the exact runs that answered its wait. Its successful reply shows those files with their original addresses. If the wait resumes in parts, each file appears in the first successful reply that has it. A bot receiving the whole result gets the references from all its parts. A private job's attachments still follow its reporting rule.
- The server tells the apps to leave path-like text in new follow-up replies as text. Answer views show the label of media named by a path in a bot's folder. The existing viewer opens each attached file by its source run's address. Older replies keep their existing links.

## Consequences

The asking bot can summarize the work while botdot delivers the files. A file stays available for the source attachment's usual 90 days. Keeping one snapshot makes opening independent of either bot's folders or computer.
