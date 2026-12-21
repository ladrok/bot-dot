# ADR-351: Vibe runs through the account's Mistral connection

- **Status:** Accepted (2026-12-11). Amended for Mistral plans by [ADR 369](369-mistral-plan-sign-in-runs-through-vibe.md).
- **Owning task:** [#2207](https://github.com/ladrok/bot-dot/issues/2207).
- **Supersedes:** [ADR 347](347-one-installed-bot-can-reply-through-vibe.md).
- **Builds on:** [ADR 348](348-mistral-is-an-account-model-connection.md), [ADR 349](349-vibe-uses-the-tools-granted-to-its-run.md), [ADR 350](350-mistral-serves-the-chief-and-bots-in-their-working-contexts.md).

## Context

The operator pilot picked a single bot and used a plaintext key in the server configuration. The account connection has model selection, encrypted credentials and verified permissions across the Chief and bots.

## Decision

Select Vibe through a model verified for the account's encrypted Mistral connection. The broker still restricts the configured app-server to a fresh run home and that principal's tool socket. The model proxy uses the account credential and checks its version on every request. Historical pilot runs retain their recorded model IDs and history.

The model proxy calls Mistral's OpenAI-compatible Chat Completions endpoint. It strips the streaming index from completed tool calls and the tool name from each result to match the request schema. Mistral documents the endpoint as public preview. Verify real inference and tool calls when changing the pinned runtime or the upstream protocol. [Mistral Chat Completions](https://docs.mistral.ai/inference/conversations/chat-completion).

The Linux images ship the Apache-2.0 Vibe 3.2.2 and its harness with their licenses and notices. Access to Mistral services is governed separately. Keep the connection off by default and unavailable on botdot-managed installations. An operator can enable it on an eligible self-hosted installation for authorized account use. Mistral's commercial terms §2.2(i) require prior written authorization for Vibe integrations offered to third parties outside the terms' permissions. Record any such authorization for the relevant surface before opening it. [Vibe source](https://github.com/mistralai/mistral-vibe), [Mistral commercial terms](https://legal.mistral.ai/terms/commercial-terms-of-service/).

## Alternatives

Keeping the pilot would let an operator override a bot's saved model and use separate credentials outside the owner's connection controls. The account connection gives the owner one place to choose and revoke their key.

## Consequences

Owners of former pilot bots can choose a verified Mistral model in Models. Recreate the account server with the opt-in removed to disable the connection. The installer and image tests check opt-in, restart and rollback paths without sending account data to Mistral. Use the [operator instructions](../install-linux.md#connect-mistral) for live verification on a synthetic account with an authorized key.
