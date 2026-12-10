# ADR-344: ChatGPT plan sign-in belongs to the local owner

- **Status:** Accepted (2026-12-09). Amended by [ADR 346](346-chatgpt-plan-sign-in-is-offered-on-every-install.md): the plan is offered on every install, and a remote server's owner finishes sign-in by pasting the address back; the loopback sign-in of a local install stays as decided here.
- **Owning task:** [#2156](https://github.com/ladrok/bot-dot/issues/2156), part of [#2153](https://github.com/ladrok/bot-dot/issues/2153).
- **Builds on:** [ADR 338](338-codex-runs-alongside-claude-code.md), [ADR 342](342-codex-uses-botdots-run-scoped-tools.md) and the [deployment eligibility decision](../research/2026-12-09-chatgpt-plan-deployment-eligibility.md).

## Decision

Use botdot's own dynamic OpenAI client registration and the owner's OpenAI browser consent. The front door listens on the owner's existing forwarded loopback port, so the callback can come from the system browser on Linux or on the computer outside its local VM. A write that starts sign-in needs the botdot owner's session. The browser launch takes a one-use key, and the callback takes fresh OAuth state, nonce and PKCE. The callback and launch addresses use literal IPv4 loopback, and neither reaches an account on a remote or managed machine. The localhost passkey origin and cookie stay on localhost.

The account server keeps a private, atomically replaced file in its local config volume, outside the data folder included in botdot backups. Each registration binds its issued client ID to its verified subject. Changing accounts, reauthorizing and refreshing keep registrations separate. Sign-out keeps that mapping, removes every local token and tries to revoke the last rotating refresh token. The apps can offer sign-in again and can tell the owner when ChatGPT-side revocation is unconfirmed.

Use the token's granted scopes, its actual model catalog and a completed streamed Responses request to decide which connection is ready. A readiness test sends a fixed instruction with no account data. A hold without a reported reset belongs to that connection and has no inferred end time.

Models refer to one registration by its local ID. A plan model can be assigned to the Chief of Staff, a bot, or the account default. Neither refreshing nor losing the grant switches the model to another credential. Codex receives the existing short-lived proxy token for its principal and role. The proxy uses the plan's current access token on the public Responses endpoint, keeps storage off and omits unsupported HTTP continuation fields. Context stays under botdot's existing chat rules and does not depend on which access token carried the turn.

Botdot grants the same run-scoped tools it would grant the bot or the Chief on another Codex connection. The project key, custom Responses and Chat Completions connections, and the operator's key each keep their own route.

The owner may separately allow background jobs, watches and eligible short calls to use each registration. The proxy checks that permission again before inference. Shared rooms and external calls cannot use the plan. Renewal and sign-out stop use of a revoked credential without affecting any other connection.

The web page and Android use the existing Setup and Settings entry points. The system browser on the local computer receives the callback. Android can share the one-use launch link so the owner can open it on that computer.

See OpenAI's current [registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [account sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) and [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) documentation.
