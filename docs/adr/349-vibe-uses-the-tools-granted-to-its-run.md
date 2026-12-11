# ADR-349: Vibe uses the tools granted to its run

- **Status:** Accepted (2026-12-11).
- **Owning task:** [#2205](https://github.com/ladrok/bot-dot/issues/2205).
- **Builds on:** [ADR 342](342-codex-uses-botdots-run-scoped-tools.md), [ADR 347](347-one-installed-bot-can-reply-through-vibe.md), [ADR 348](348-mistral-is-an-account-model-connection.md).

## Context

The pilot can list a bot's jobs through a local callback. A bot using the account connection needs its normal permissions and time for its owner to answer in Needs you.

## Decision

An ordinary bot using the account's Mistral connection gets tool descriptions and results through Vibe's app-server callbacks. Botdot builds those descriptions from the same run-scoped tools and permissions used by its other engines. The local callback dispatcher uses the existing tool handlers. Vibe's built-in tools stay disabled and the operator pilot still has only its job-list tool. Callbacks return a run-scoped reference for image results, which the model proxy turns into image content for Mistral.

## Alternatives

The ACP runtime accepts HTTP MCP tool servers, but its default tool deadline is shorter than the Needs you window. The pinned app-server offers a configurable callback deadline and already supports the pilot's isolation and cancellation. The in-process dispatcher keeps MCP credentials in botdot.

## Consequences

The callback runs inside the active turn while the owner answers a Needs you card. The existing approval service owns the arguments, deadlines and decisions. A one-use grant for an authenticated action also binds the app account resolved when the card was created. Stop cancels the callback and its wait. When an answer arrives after the run ends, botdot can start a fresh turn with that run's grant. After restart, botdot waits for any pending card before it continues the turn. The existing action records prevent another dispatch when a previous run's write has an uncertain outcome.

Botdot rebuilds each turn from the conversation it may still read and gives Vibe a fresh model token, callback socket and session. The installed Unix permissions separate bot users and the callback accepts tool requests only for its current session. An old Vibe session cannot restore conversation history that the owner asked botdot to forget. A 24 MiB encoded image limit bounds what the proxy keeps in memory until the run ends, with room for several workspace images or computer screenshots.
