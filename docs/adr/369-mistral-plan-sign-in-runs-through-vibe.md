# ADR-369: Mistral plan sign-in runs through Vibe

- **Status:** Accepted (2026-12-20).
- **Owning task:** [#2507](https://github.com/ladrok/bot-dot/issues/2507).
- **Amends:** [ADR 351](351-vibe-runs-through-the-accounts-mistral-connection.md) for plan sign-in. [ADR 348](348-mistral-is-an-account-model-connection.md) still governs API keys.

## Context

An owner wants to approve sign-in in a browser and use a Mistral plan. [Vibe supports device sign-in](https://docs.mistral.ai/vibe/code/cli/). [Mistral accounts for API and Vibe use separately](https://docs.mistral.ai/vibe/code/cli/api-keys-profiles). Automatically creating an API key would leave the owner on the API path.

## Decision

Offer Mistral Vibe on self-hosted machines with the pinned app-server unless the operator sets `BOT_DOT_VIBE_ENABLED=0`. Keep the API key opt-in and the exclusion of managed machines. The authorization considerations of ADR 351 still apply.

Vibe's app-server runs the device flow and renews the session in a private folder under the account's key directory. A pending sign-in has its own folder. The server activates it only after a tool-free Vibe turn answers a fixed prompt. A replacement keeps the current connection usable until then. Sign-out removes the local session even if Vibe cannot revoke it remotely.

The picker offers one choice, Mistral Vibe, which follows Vibe's default model. Each turn runs the pinned app-server as the principal with its own empty home, the [usual tool socket](349-vibe-uses-the-tools-granted-to-its-run.md) and built-in tools disabled. The account's Vibe process resolves the short-lived ID token for Mistral. The turn receives it over the app-server's private standard input through the platform credentials protocol. The account checks the version on each resolution. Refresh tokens stay with the sign-in process. Vibe makes its own model requests. Neither the API key proxy nor the machine user's Vibe profile participates.

## Consequences

The plan and the API key can be connected independently. Removing a plan stops its runs and holds the work assigned to it. The direct tool socket returns text. Images that need the API key proxy are unavailable to plan turns. Recheck the device and platform credential protocols, a real signed-in reply, and an approved action when changing the pinned runtime.
