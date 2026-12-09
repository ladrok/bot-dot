# ADR-340: The OpenAI project key is an account connection

- **Status:** Accepted (2026-12-09).
- **Owning task:** [#2157](https://github.com/ladrok/bot-dot/issues/2157).
- **Builds on:** [ADR 267](267-several-providers-at-once-and-the-model-decides-which-one-runs.md), [ADR 272](272-a-usage-limit-holds-only-the-runs-on-the-connection-that-reached-it.md), [ADR 338](338-codex-runs-alongside-claude-code.md) and [ADR 339](339-codex-for-the-chief-and-background-model-calls.md).

The account owner can add, verify, replace and remove an OpenAI project key in Setup or Settings. The server encrypts the key with the account's Vault key and returns only its last four characters. Model discovery and a successful streamed Responses turn with storage off must both pass before a new key replaces the saved key. The server keeps a catalog of general-purpose text models and remembers which one passed the check.

A model ID `codex:project-key:<model>` names the account key's route. Older `codex:<model>` IDs still use the operator's `codex-api-key` file. Keeping the two IDs allows an upgrade without changing the credential a saved bot uses. The owner chooses a model in the same list as Claude's models. When the account finishes its first Setup with only the project key, the verified model becomes its default.

The project key goes only to OpenAI, through the private, run-scoped Responses route of ADR 338. Codex receives a temporary run token. A rejected credential or rate limit holds only work assigned to the project key. Replacing the key clears that key's hold. Removing it revokes its run tokens and holds future work on that route until the owner connects another key or chooses another model. The catalog supplies the model picker. Existing assignments keep their model IDs after a rotation and OpenAI decides whether it still accepts those models. Verifying a key preserves the credential identity of in-flight runs.
