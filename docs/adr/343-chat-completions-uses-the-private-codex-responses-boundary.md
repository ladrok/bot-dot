# ADR-343: Chat Completions uses the private Codex Responses boundary

- **Status:** Accepted (2026-12-09).
- **Owning task:** [#2164](https://github.com/ladrok/bot-dot/issues/2164).
- **Builds on:** [ADR 338](338-codex-runs-alongside-claude-code.md), [ADR 341](341-custom-responses-connections-keep-their-own-addresses-and-keys.md) and [ADR 342](342-codex-uses-botdots-run-scoped-tools.md).

## Context

Some OpenAI-compatible endpoints stream Chat Completions and have no Responses API. Codex speaks Responses and owns the loop that runs tools and sends their results back to the model.

## Decision

- The owner chooses Responses or Chat Completions in the existing custom connection form. The connection keeps its model ID, destination checks and encrypted credential. An older entry implies Responses. The account server verifies the selected protocol before saving and keeps any failed work on the chosen connection.
- The private Responses route translates requests for a Chat Completions connection to streamed Chat Completions. It sends stateless text messages, assistant function calls and their results. botdot's eligible conversation history still supplies follow-up context. The adapter rejects other input and tool types. HTTP authorization failures and rate limits continue to apply to the selected connection.
- Only a run's authorized function tools are offered. The adapter gives each namespaced function a stable wire name and maps returned calls back to their original namespace. It streams text immediately and assembles and validates the whole call batch before passing any calls to Codex. A valid batch can end with the `tool_calls` or `stop` finish reason. Codex uses the same run-scoped MCP tools, permissions and cards as on Responses. Stop closes the upstream request through the same run token.
- Verification requires streamed function arguments, followed by a streamed text reply containing a fresh code supplied as the function result. The connection publishes the two capabilities it checks. Nontext input and tool results, provider-hosted tools, structured outputs and provider-side conversation state are outside this compatibility contract.

## Consequences

Chat Completions-only models can work beside Responses and Claude models with independently authorized destinations. The supported wire formats are documented in the [OpenAI migration guide](https://developers.openai.com/api/docs/guides/migrate-to-responses) and the [Chat Completions API reference](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create).
