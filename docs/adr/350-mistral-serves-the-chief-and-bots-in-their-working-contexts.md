# ADR-350: Mistral serves the Chief and bots in their working contexts

- **Status:** Accepted (2026-12-11).
- **Owning task:** [#2206](https://github.com/ladrok/bot-dot/issues/2206).
- **Builds on:** [ADR 020](020-a-member-reads-the-groups-chat-and-keeps-its-own-memory.md), [ADR 067](067-the-owners-mention-in-a-room-runs-the-bot-with-every-step-on-a-card.md), [ADR 342](342-codex-uses-botdots-run-scoped-tools.md), [ADR 349](349-vibe-uses-the-tools-granted-to-its-run.md).

## Context

The Mistral connection was available to a bot in its own chat. Selecting it as the account default must also work for scheduled jobs, groups, shared rooms and work the Chief carries on.

## Decision

Use the existing model selection and run entry points. A Vibe turn gets the tools of its current role. The Chief can delegate from its own chat and wait for a run that turn started. A look only gets its permitted reading tools. Short helper questions have no tools. The same group queues, group Stop, shared-room approval and report paths serve Vibe and the other engines.

Vibe starts a fresh session and uses botdot's records for eligible conversation, memory and files. A restart can carry on a cut-off Chief reply with read access scoped to that chat. When a Vibe reply is interrupted with a connected-app card still waiting, the card's answer starts the continuation. Bot and Chief continuations keep the earlier dispatch record and get fresh model and tool credentials.

## Alternatives

Having Vibe use its own chat history would leave botdot unable to enforce the owner's forget decisions across engines. Having Vibe call the room tools on its own would create another path for room approvals. The callback instead uses the existing tool-approval service ahead of the tool call.

## Consequences

Mixed-engine groups carry on under their existing turn and Stop rules. A shared-room action and a reply that leaves the account go through their existing cards. A change of model leaves botdot's own chat records, approvals and run history in place.
