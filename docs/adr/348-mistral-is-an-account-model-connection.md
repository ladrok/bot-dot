# ADR-348: Mistral is an account model connection

- **Status:** Accepted for the self-hosted opt-in (2026-12-11).
- **Owning task:** [#2204](https://github.com/ladrok/bot-dot/issues/2204).
- **Builds on:** [ADR 267](267-several-providers-at-once-and-the-model-decides-which-one-runs.md), [ADR 340](340-the-openai-project-key-is-an-account-connection.md), [ADR 347](347-one-installed-bot-can-reply-through-vibe.md).

The owner can connect, verify, replace and remove a Mistral API key in Setup or Models. The server verifies that the pinned Vibe package is installed, then uses Mistral's model list to find chat models with function calling. A successful streamed turn confirms access before the key is saved. The setup request uses synthetic text. [Mistral model capabilities](https://docs.mistral.ai/api/endpoint/models).

Botdot encrypts the key with the account's Vault key. The key goes only to Mistral's model list and OpenAI-compatible Chat Completions endpoint. Vibe receives a run token. Replacing or removing the key revokes the earlier version's tokens and ends its runs. A check of the same key preserves its version. A rejected API key holds that connection and tells the owner to reconnect or change models. A model-level refusal stays with that run. [Mistral Chat Completions](https://docs.mistral.ai/inference/conversations/chat-completion).

The ID `vibe:mistral:<model>` selects the account connection. The operator pilot's existing `vibe:<model>` records continue to identify that pilot. Other saved model choices retain their routes. Setup picks the verified Mistral model as the default when Mistral is the only working connection. Account keys are exposed on a self-hosted installation whose operator set `BOT_DOT_VIBE_ENABLED=1`. A bot can use the connection in its own chat with the tools granted to the run ([ADR 349](349-vibe-uses-the-tools-granted-to-its-run.md)). Other run contexts currently ask for another model. Use an existing bot to exercise a Mistral-only account until the Chief can create and run bots with Mistral.
