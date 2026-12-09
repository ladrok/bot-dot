# ADR-340: ChatGPT plan sign-in belongs to the local owner

- **Status:** Accepted (2026-12-09).
- **Owning task:** [#2156](https://github.com/ladrok/bot-dot/issues/2156), part of [#2153](https://github.com/ladrok/bot-dot/issues/2153).
- **Builds on:** [ADR 338](338-codex-runs-alongside-claude-code.md) and the [deployment eligibility decision](../research/2026-12-09-chatgpt-plan-deployment-eligibility.md).

## Decision

Use botdot's own dynamic OpenAI client registration and the owner's OpenAI browser consent. The front door listens on the owner's existing forwarded loopback port, so the callback can come from the system browser on Linux or on the computer outside its local VM. A write that starts sign-in needs the botdot owner's session. The browser launch takes a one-use key, and the callback takes fresh OAuth state, nonce and PKCE. The callback and launch addresses use literal IPv4 loopback, and neither reaches an account on a remote or managed machine. The localhost passkey origin and cookie stay on localhost.

The account server keeps a private, atomically replaced file in its local config volume, outside the data folder included in botdot backups. Each registration binds its issued client ID to its verified subject. Changing accounts, reauthorizing and refreshing keep registrations separate. Sign-out keeps that mapping, removes every local token and tries to revoke the last rotating refresh token. The apps can offer sign-in again and can tell the owner when ChatGPT-side revocation is unconfirmed.

Use the token's granted scopes, its actual model catalog and a completed streamed Responses request to decide which connection is ready. A readiness test sends a fixed instruction with no account data. A hold without a reported reset belongs to that connection and has no inferred end time.

See OpenAI's current [registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [account sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) and [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) documentation.
