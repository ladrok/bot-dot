# ADR-339: Codex for the Chief and background model calls

- **Status:** Accepted (2026-12-09).
- **Owning task:** [#2155](https://github.com/ladrok/bot-dot/issues/2155).
- **Builds on:** [ADR 338](338-codex-runs-alongside-claude-code.md), [ADR 267](267-several-providers-at-once-and-the-model-decides-which-one-runs.md), [ADR 270](270-a-runs-tools-are-served-by-botdot-itself-over-mcps-streamable-http.md) and [ADR 006](006-a-look-is-its-own-read-only-chief-session.md).

## Context

The Codex preview handled text in a bot's chat. Chief chats, looks and background calls still needed Claude Code even when the owner chose a Codex model for their bots.

## Decision

- Resolve the model, connection and reasoning level at the start of each call. A Chief turn, a look and the dresser use the Chief's choice with the account default as usual. A named helper model uses its explicit Codex or provider choice when supplied. A helper asking for a Claude family on a Codex default uses that configured Codex model. No second Codex model is inferred from its name. The existing Claude and Anthropic Messages provider mappings still apply.
- Run a Codex Chief turn, look or short helper in its own app-server as the Chief. Give each process a private Codex home and its own Responses token. Turn history comes from eligible messages in that chat. A look and a short call each get only their own prepared input. A reply cut off by a restart follows the [carry-on amendment to ADR 338](338-codex-runs-alongside-claude-code.md#amendment-for-stop-steer-and-carry-on).
- In the Chief's chat, expose bot and model listings. In a turn the owner started, also expose text delegation and a wait restricted to runs the turn started. Delegation uses the existing bot run and queue. A late result returns to the chat that asked, through a turn of botdot's. Such a turn gets the listing tools alone. The server verifies each tool against the session's list and binds the private MCP and Responses tokens to the run's principal.
- A look or checkup gets the permitted botdot reading tools. Short calls, including the Chief's memory review, receive no tools. The Responses route strips native tool definitions that app-server adds by default and forwards only the run's approved MCP tools. A bot's memory review uses its own bot principal and the existing review rules for reading and changing notes. Its preview excludes changes to skills and the Board. Keep web search, connected apps, files and wider tool permissions for their own tickets.

## Consequences

The existing chat, stream and Settings endpoints serve Codex and Claude. A Codex Chief reply can take the owner's next message after it finishes. Its text and draft use the same event handling as a Claude reply. The preview uses the server's OpenAI project key and has no model picker entry or subscription sign-in.

## Amendment for jobs, watches and replays

[#2161](https://github.com/ladrok/bot-dot/issues/2161) uses the selected route for AI jobs, the AI part of script jobs, watch wakes and Board tile actions. The timer, call address, watch and Board keep their existing responsibilities. Job replies and failures use the existing reporting rules. Queued work and Needs you use the carry-on and dispatch records in [ADR 338](338-codex-runs-alongside-claude-code.md#amendment-for-stop-steer-and-carry-on).

The account server carries the origin into model routing. On a local ChatGPT plan, scheduled jobs, watch wakes, replays and proactive Chief work need the owner's opt-in. The owner can still run a job now or tap a Board tile that starts a bot. A tile's saved task stays in the words of whoever wrote it. Outside calls cannot start model work on the plan or use it to decide whether to hold a call. Automatic recovery keeps the recorded eligibility of owner-started work. An explicit approval from the owner can also authorize a continuation. A shared-room mention or an outside call stays ineligible for a plan.

The Chief's jobs read through the look session in [ADR 073](073-the-chiefs-own-jobs-only-read.md). A due Chief job on a local ChatGPT plan waits while background consent is off. A one-time job keeps its scheduled work until it can start. Codex can also use the project card's scoped reads and an objective's read-only app session. Native web tools are unavailable on Codex. Keeping a Chief page still uses Claude Code.

Codex replays take the existing replay tasks and grants. They use read-only workspace access, the replay's Vault and app dry run and a throwaway computer copy when available. They expose no live computer, memory, messaging or card tools and write nothing to chat. See [ADR 102](102-a-replay-reads-in-connected-apps-and-with-saved-logins.md) and [ADR 104](104-a-replays-commands-run-on-a-throwaway-copy-of-the-bots-computer.md).
