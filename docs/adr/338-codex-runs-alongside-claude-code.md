# ADR-338: Codex runs alongside Claude Code

- **Status:** Accepted (2026-12-09).
- **Owning task:** [#2154](https://github.com/ladrok/bot-dot/issues/2154), part of [#2153](https://github.com/ladrok/bot-dot/issues/2153).
- **Builds on:** [ADR 014](014-botdots-memory-is-the-only-memory-a-bot-keeps.md), [ADR 255](255-bots-can-run-on-another-model-provider-under-claude-code.md), [ADR 267](267-several-providers-at-once-and-the-model-decides-which-one-runs.md) and [ADR 270](270-a-runs-tools-are-served-by-botdot-itself-over-mcps-streamable-http.md).

## Context

The owner wants Claude and OpenAI models available to the same team, including models that use a ChatGPT plan. The provider route already decides where a model runs. Every route used Claude Code and spoke Anthropic Messages.

## Decision

- The bot's resolved model selects the engine, connection and reasoning level at run start. A `codex:<model>` selection uses the Codex connection. Claude models and the existing Anthropic Messages providers continue through their existing routes. A failed Codex run ends in its own chat.
- The server image pins Codex. Botdot starts one app-server over stdio in the bot's workspace under its principal. The adapter translates reply deltas, tool steps and completed or failed turns into botdot's existing run events. The server continues to own the chat, run, drafts and queue.
- Text and instructions go over stdio. The first Codex runs are ephemeral, with a private empty Codex home, and read past chat through botdot. Its own memory, automatic project instructions, project configuration and native command tools are disabled for the preview. The only exposed MCP tool reads that bot's jobs. Botdot filters the tool on its server and revokes the token when the run ends.
- Use a private, run-scoped Responses route to forward streams to OpenAI. It uses the model chosen at run start and keeps the project key in botdot's process. Codex receives only a revocable run token. Forward only to the OpenAI Responses endpoint with storage off. The route checks the principal and is unavailable through the front door.
- Start with ordinary bot chat. A Codex run cut off by a server restart stays interrupted. The account operator enables the preview using [server configuration](../development.md#setup-notes). ChatGPT-plan sign-in, model choices in Setup, wider tool permissions and other OpenAI-compatible endpoints have their own tickets.

## Alternatives

- Run `codex exec --json` for each message. Its one-shot interface gives fewer controls for the later Stop, Steer and session work.
- Drive the Responses API directly. Botdot would also need to run the model's tool loop and implement its local execution.

## Consequences

The two engines can run side by side and use the same chat and run APIs. The pinned app-server protocol and the mapping into botdot's events are part of the server's test boundary. Each future tool or trigger needs its existing botdot permissions carried across before it is enabled on Codex.
