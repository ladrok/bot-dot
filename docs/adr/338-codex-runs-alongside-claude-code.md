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


## Amendment for Stop, Steer and carry-on

[#2159](https://github.com/ladrok/bot-dot/issues/2159) applies [ADR 040](040-a-waiting-message-is-steered-into-the-run-at-its-next-tool-call.md), [ADR 012](012-a-run-keeps-who-ended-it-and-a-stop-ends-what-its-turn-started.md) and [ADR 140](140-what-a-restart-cut-off-carries-on-by-itself.md) to Codex.

- The existing queue holds each marked message and its files. botdot sends `turn/steer` with the exact active turn ID and a unique client message ID. The RPC response admits the input to Codex's pending queue. A matching completed user-message item makes the input part of the run and moves it to the chat record. Take back waits for the outcome of an input already sent over stdio. If the run finishes or is interrupted before accepting it, the waiting message starts under the ordinary queue rules. The Claude hooks keep their existing timing.
- Stop sends `turn/interrupt` for the thread and turn whose process botdot started. botdot revokes its tools and Responses token as soon as Stop is requested. It terminates a process that has no active turn yet, or kills one that fails to exit after interruption. The first reason is kept. Late events are ignored, including an answer arriving after Stop.
- A Codex continuation resolves the model, credential and tools as work starts. A recent restart makes a new run under the existing carry-on rules. Work still waiting for a connected-app card stays available for its answer. The Chief's restart turn can read eligible attachments and has its usual limited tools for turns of botdot's.
- Before a connected or remote write is dispatched, botdot keeps a private fingerprint of the action and its arguments with the work it belongs to. A continuation refuses the same write when it was already sent, even if the earlier process died before it heard the outcome. It can say whether success was confirmed or the outcome is unknown. For a workspace command, botdot keeps the fingerprint of the command text only while its outcome is unknown. A continuation can repeat a workspace command that returned, including one that exited with an error. The owner's current grant and connector checks still apply to each call.
- Empty receipt files go at once. Receipts stay with active and queued work and through the existing late-approval window. They go when the original work is forgotten, its bot or Chief chat is deleted, or the window ends with nothing pending.
- Every Codex chat turn rebuilds from botdot's eligible history. A model or credential change starts a fresh process for the next turn. The inputs come from the chat and its retained attachments, with the same exclusions as recall. A run that continues a forgotten request is also left out. A finished turn's ephemeral Codex thread is discarded with its private home.

## Amendment for mixed groups and shared rooms

[#2160](https://github.com/ladrok/bot-dot/issues/2160) uses the existing group line, bot inbox and teammate waits for both engines. The recipient of a group `ask_bot` answers through the original run referenced by the waiting turn ([ADR 219](219-a-member-in-a-group-asks-a-bot-outside-it-and-waits-for-its-answer.md)). An explicit message back to that member would send the result to its own chat, so the server refuses it. A carry-on likewise cannot send that extra message. The group Stop follows the group and the chains it started across both engines.

Shared room turns use the bot's selected connection ([ADR 060](060-a-shared-room-lets-bots-of-several-accounts-talk-through-the-front-door.md), [ADR 067](067-the-owners-mention-in-a-room-runs-the-bot-with-every-step-on-a-card.md)). botdot refuses ChatGPT plan models at the room boundary, even for an owner's mention. The front door shows the refusal as a room notice. The bot's owner can select an eligible connection in its settings. botdot checks the selection again when a queued owner mention starts. A talk-only reply has no tools or saved session, and an owner's mention keeps the tool and reply cards.
