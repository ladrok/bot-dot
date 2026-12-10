# ADR-347: One development bot can reply through Vibe

- **Status:** Accepted for the development pilot (2026-12-10).
- **Builds on:** [ADR 014](014-botdots-memory-is-the-only-memory-a-bot-keeps.md), [ADR 042](042-a-reply-is-sent-as-it-is-written-on-the-streams-that-follow-it.md), [ADR 270](270-a-runs-tools-are-served-by-botdot-itself-over-mcps-streamable-http.md) and [ADR 338](338-codex-runs-alongside-claude-code.md).

## Decision

- An operator selects one bot ID, Mistral model and pinned `vibe-acp` executable in [development configuration](../development.md#setup-notes). Text messages from the owner in that bot's own chat use Vibe. This applies to an unprivileged development server without separate users. The pilot has no app setting. Other work uses its configured connection.
- Botdot starts one ACP v1 process in a private, empty directory for each message. It supplies the bot's main assignment from a private file and takes eligible chat history from botdot. Each new reply starts a fresh session. The process's home is removed when it exits and swept at server startup after a crash. A run interrupted by a server restart stays interrupted.
- Botdot exposes `list_jobs` through the existing run-scoped MCP endpoint. The tool server enforces the allowlist. The model endpoint admits only Vibe's tool-discovery and programmatic-tool definitions. The ACP client refuses permission requests and the generated Vibe config denies shell and file tools. The empty working directory and development-only switch limit what this pilot handles while account isolation remains to be verified.
- The node server holds the Mistral key. Vibe gets a revocable run token that reaches a private streaming endpoint on loopback. The endpoint fixes the model and upstream destination. Only the test override can direct traffic to a loopback model, with the key withheld. Stop revokes both model and tool tokens, cancels the ACP prompt and applies botdot's existing process deadline. The bot's chat keeps its usual draft, run status and record of who stopped it.

## Consequences

Connected apps and other write tools need a separate trial. Vibe 3.2.1's programmatic tools time out at 60 seconds, and botdot allows a card to wait for up to ten minutes. The experimental direct-tool interface can exceed one minute. Using it for approvals needs a decision about protocol support, action replay and cancellation, and proof under Linux account isolation. [Vibe timeout issue](https://github.com/mistralai/mistral-vibe/issues/1692), [Vibe direct tools](https://github.com/mistralai/mistral-vibe/blob/v3.2.1/docs/programmatic-mode.md#agent-socket---agent-socket-experimental), [ADR 010](010-a-connected-app-action-waits-in-its-run.md).
