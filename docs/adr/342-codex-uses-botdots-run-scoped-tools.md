# ADR-342: Codex uses botdot's run-scoped tools

- **Status:** Accepted (2026-12-09).
- **Owning task:** [#2158](https://github.com/ladrok/bot-dot/issues/2158).
- **Builds on:** [ADR 270](270-a-runs-tools-are-served-by-botdot-itself-over-mcps-streamable-http.md), [ADR 338](338-codex-runs-alongside-claude-code.md), [ADR 339](339-codex-for-the-chief-and-background-model-calls.md) and [ADR 340](340-the-openai-project-key-is-an-account-connection.md).

## Decision

- Both engines assemble the bot's tool servers from the same role and permissions. An owner turn of the Chief uses the Chief's tools. A look has only its reading tools and its explicitly named connected apps, read-only. Short background calls and side questions have no tools. The bot's memory review keeps its notes-only tools. A late report to the Chief keeps its limited tool list.
- Codex always uses botdot's Streamable HTTP MCP endpoints. The server advertises the tool names each session can actually call. The Responses route forwards only those namespaces and names. Native shell, editing, search, app and agent tools remain disabled or filtered. The model connection selects where inference runs. Tool authority comes from the role, principal and run.
- A workspace MCP server handles files and loads skills. A bot can read its uploads and any workspace files its settings allow. It can write text to its own workspace when permitted, outside botdot's protected paths and the uploads folder. The Chief can read attachments given to its current turn and delegate files through the existing copy path. Text, the existing readable copies of office documents and supported raster images are read through the same file boundary. The server follows no links. The skills available to a run are those botdot selected for it, with their files read from the selected skill folder.
- An unrestricted Bash grant on an isolated bot principal allows a workspace command via the existing script runner and the bot's installed tools. It has no provider or MCP credentials in its arguments or environment. The account's computer keeps its own tools, commands, Vault rules and lifecycle.
- Connected and remote writes use the existing cards in Needs you. The client can wait up to 15 minutes on a tool, including the owner's ten-minute wait. An owner mention in a shared room uses the existing per-tool gate directly at the MCP server, before any tool effects. Stop revokes the target's tokens and aborts its waiting tools. A call that already reached an external service is subject to that service's outcome.

## Consequences

The same cards and run events work on the web page and Android. The existing account, principal and tool permission checks apply to both Codex connections. The server keeps provider credentials and the Chief's key outside the model process and the account's computer. Native Codex web search and helpers are outside this decision. [ADR 338’s amendment](338-codex-runs-alongside-claude-code.md#amendment-for-stop-steer-and-carry-on) covers Steer, restart recovery and carry-on.
