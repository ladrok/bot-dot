# ADR-347: One installed bot can reply through Vibe

- **Status:** Accepted for the operator pilot (2026-12-11).
- **Builds on:** [ADR 014](014-botdots-memory-is-the-only-memory-a-bot-keeps.md), [ADR 040](040-a-waiting-message-is-steered-into-the-run-at-its-next-tool-call.md), [ADR 042](042-a-reply-is-sent-as-it-is-written-on-the-streams-that-follow-it.md), [ADR 270](270-a-runs-tools-are-served-by-botdot-itself-over-mcps-streamable-http.md) and [ADR 338](338-codex-runs-alongside-claude-code.md).

## Decision

An operator opts one bot per account into Vibe by selecting its ID and a Mistral model. Text messages the owner sends to that bot in its own chat use Vibe. The selected engine is recorded in the run. Failures stay with that run. Other work uses its configured connection. [Pilot setup](../development.md#vibe-pilot).

Botdot ships Vibe 3.2.2 with a separate Python runtime in its Linux server image. It starts one app-server process per turn with stdio protocol 1 and verifies the reported Vibe version. On Linux, the privilege broker launches only the configured executable, for the selected bot, as that bot's user. The run has a fresh Vibe home, an empty working directory inside it, and an ephemeral session. The main assignment and eligible chat history come from botdot. The configuration disables Vibe's project context, session logging, native shell and file tools, and background features. Botdot removes the run home on exit and sweeps abandoned homes on startup.

The app-server's experimental direct-tool socket uses protocol 2 and checks the same Vibe version. It exposes only `list_jobs`, backed by botdot's existing run-scoped job-list tool. The installed socket is in the bot's own agent directory, which the broker lets only the server and that bot enter. The direct-tool call has up to 15 minutes. Botdot's approval window is ten minutes, while Vibe's ACP program budget expires at 60 seconds. [Vibe direct tools](https://github.com/mistralai/mistral-vibe/blob/v3.2.2/docs/programmatic-mode.md#agent-socket---agent-socket-experimental), [Vibe timeout issue](https://github.com/mistralai/mistral-vibe/issues/1692), [ADR 010](010-a-connected-app-action-waits-in-its-run.md).

Botdot keeps the Mistral key in its private configuration. Vibe gets a revocable run token for the loopback streaming proxy. With the broker enabled the proxy also checks the calling bot's Linux identity. The proxy fixes the model and upstream destination. For deterministic tests it can use a loopback model, with the key withheld. Stop closes the tool socket, revokes the model and tool access, and interrupts the turn with botdot's existing process deadline.

A message marked with Steer is offered to the active Vibe turn just before its direct tool returns. The server marks it read once Vibe acknowledges it and publishes the matching history entry. A message taken back before the server offers it stays out of the turn. When a turn finishes before it can read a steered message, the message runs on its own as it would from the queue.

## Consequences

Updating the pinned Vibe version requires running the chat, queue, cancellation and longer-than-one-minute tool tests with the actual runtime on both supported server images. The fixture uses synthetic data and a deterministic model. Connecting an API key in Models and giving Vibe access to connected apps and their approvals belong to subsequent tickets under [#2202](https://github.com/ladrok/bot-dot/issues/2202).
