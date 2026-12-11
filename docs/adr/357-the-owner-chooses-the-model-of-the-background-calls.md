# ADR-357: The owner chooses the model of the background calls

- **Status:** Accepted (asked for by the owner, 2026-12-11: "Make sure that user can always choose the Jev replacement model.")
- **Changes:** [ADR 082](082-the-admin-chooses-haiku-or-jev-to-pick-who-answers-in-a-group.md) ("An account's owner has no such choice"), and route 3 of [the 2026-11-25 decision](../decisions/2026-11-25-a-background-calls-model-has-three-routes-and-one-name.md) (the account default's provider has the last word).
- **Changed by:** [ADR 358](358-the-chief-groups-rooms-and-jobs-run-on-agy-and-a-short-call-never-does.md): with "Automatic choice" a Google default sends the calls to Claude, and when Claude does not work `models_in_use` says which call needs another connection. No model the Antigravity CLI runs (`agy:…`) can be chosen, and one saved is never called.
- **Builds on:** [ADR 083](083-a-small-model-decides-whether-a-note-or-a-call-needs-a-run-now.md), [ADR 255](255-bots-can-run-on-another-model-provider-under-claude-code.md), [ADR 267](267-several-providers-at-once-and-the-model-decides-which-one-runs.md), [ADR 356](356-an-account-signs-in-with-google-to-run-bots-on-antigravity.md).

## Context

botdot's short background calls (who a group message is for, a group's notes, the wake gate, a message to a busy bot, a shadow script's check, an app's error explained, the sign-in check) name one small model, `HELPER_MODEL` (Haiku). The admin's Decision model may put Jev first for three of them; when Jev is not chosen, fails or is late, the helper model answers. Which model that is was the account default's provider's to decide: Haiku on a Claude default, a provider's small model on a provider default, and the default itself on a ChatGPT, OpenAI-key, custom or Mistral default (they have no small model botdot knows). On a Google default it was Claude Code's own choice, which needs Claude. The owner could not pick it: a ChatGPT owner's notes and routing ran on their main ChatGPT model, and a Google owner's needed a Claude connection they might not have.

## Decision

- **The owner chooses the background model**, per account, in Settings → Models ("Background model"), on the web page and in the Android app, shown where the default model is. The choices are every model the pickers offer, from every connected provider, except Google's: a short call never goes through the Antigravity CLI (ADR 356). The first choice, "Automatic choice", is what was there before, and is the default.
- **It replaces the helper model, not Jev.** Every background call that asks for a small model (a Haiku name, or none) runs on it: always when the admin's Decision model is Haiku, and after Jev fails or is late when it is Jev. Jev stays the admin's machine-wide choice (ADR 082). Calls that ask for a bigger model (the memory review on Opus, a project's team proposal on Sonnet) keep theirs, and a machine's `BOT_DOT_*_MODEL` override that names a bigger model keeps it.
- **The level is the call's.** A call's own reasoning level is sent only when the chosen model takes it; the account default's level is never borrowed.
- **A removed provider falls back.** A chosen model whose provider is no longer saved is skipped, as `pick` skips a bot's, and the calls go where "Automatic choice" sends them until it is connected again. A ChatGPT model is checked against the connection's list when it is saved, as the default's is.
- **What runs is visible.** `GET /api/settings/models-in-use` reports the chosen model for these calls, and its note says it was chosen; the server lists `background-model` in `features`, and an app without it shows no row.

## Alternatives

- **Fix only the Automatic mapping** (a ChatGPT default's smaller model, say). Rejected: botdot knows no small model of ChatGPT, OpenAI or a custom connection, a Google default has no route at all for a short call, and the owner asked to choose.
- **A choice per call.** Rejected: one control is enough (AGENTS.md, rule 5); the calls answer the same kind of short question.
- **Let the owner choose Jev too.** Rejected: Jev's key is the admin's (ADR 082).

## Consequences

- One new row in Settings → Models. The Chief does not set it: it is a technical choice the owner makes where the models are.
- A Google-only account can run its background calls on a model of another connection it has, instead of on Claude.
- A chosen slow model makes group routing and the wake gate slower; that is the owner's choice.
