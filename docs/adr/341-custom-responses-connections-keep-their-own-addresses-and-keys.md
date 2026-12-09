# ADR-341: Custom Responses connections keep their own addresses and keys

- **Status:** Accepted (2026-12-09).
- **Owning task:** [#2163](https://github.com/ladrok/bot-dot/issues/2163).
- **Builds on:** [ADR 267](267-several-providers-at-once-and-the-model-decides-which-one-runs.md), [ADR 272](272-a-usage-limit-holds-only-the-runs-on-the-connection-that-reached-it.md), [ADR 338](338-codex-runs-alongside-claude-code.md) and [ADR 340](340-the-openai-project-key-is-an-account-connection.md).

## Context

An account can run on a compatible Responses service beside Claude and OpenAI. Each service needs its own credential, destination and model. The same model ID on two services still represents two choices.

## Decision

- Setup and Settings save named connections with stable IDs. Each has one verified model and an optional encrypted bearer key. Discovery only offers model IDs to try. Saving requires a completed Responses stream with a namespaced function call, then a completed text stream that returns the code sent as the function result.
- The model picker uses `codex:<connection>:<model>`. Saving a connection leaves existing assignments in place. Setup can use the first verified custom model as its initial default when Claude and the project key are unavailable. Removing or invalidating a connection holds only its work. A rate limit does the same until the retry time. If an edit replaces the verified model ID, an existing assignment that names the old ID needs a new model choice.
- Codex receives a temporary token for the existing private Responses route. The account server forwards stateless turn input and only the permitted botdot tools, with storage off. The route keeps the upstream key and address out of Codex and refuses redirects. The compatibility contract is [streamed Responses](https://developers.openai.com/api/reference/resources/responses/streaming-events) with [namespaced functions](https://developers.openai.com/api/reference/resources/responses/methods/create) and inline function results.
- Hosted and default self-hosted installations accept HTTPS with public destinations. Self-hosted operators can allow exact private bases in their account server configuration. The server verifies all DNS answers and connects to one of the checked addresses. It checks private addresses again on every call and refuses changes to the verified set. The owner must enter a saved key again to approve a different private address set. Public addresses can rotate under the same verified TLS name.

## Alternatives

Passing the URL and credential directly to Codex would put the key in the run's process and move destination checks out of the server. Routing an unavailable model to another connection would send the bot's work to a service the owner did not choose for it.

## Consequences

When an edit or invalidation revokes a saved connection's configuration, active runs on that version end with the connection change recorded. New work uses its currently verified configuration.

The owner can mix connections in the existing model picker. A compatible endpoint receives the turn input and tool results needed for its work. Legacy Codex selections and the OpenAI project key keep their own routes. Chat Completions compatibility can use the same private boundary and connection form when [#2164](https://github.com/ladrok/bot-dot/issues/2164) adds its transport.
