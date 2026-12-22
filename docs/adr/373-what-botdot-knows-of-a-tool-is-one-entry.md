# ADR-373: What botdot knows of a tool is one entry

- **Status:** Accepted (2026-12-21).
- **Owning task:** [#2515](https://github.com/ladrok/bot-dot/issues/2515).
- **Builds on:** [ADR 017](017-the-chief-files-a-note-with-a-bot-in-the-owners-turns.md), [ADR 033](033-the-chief-reads-the-web-and-what-it-changes-after-waits.md), [ADR 247](247-a-projects-own-changes-after-the-web-need-no-card.md), [ADR 270](270-a-runs-tools-are-served-by-botdot-itself-over-mcps-streamable-http.md).

## Context

A tool of the Chief of Staff stood in up to six lists: what its answer holds, which turns are offered it, what a look may use, which of its changes wait after the web, the title of that card, and its working line. Nothing held them together. Five changes waited on a card that said only "Change something in botdot": running a failed job again, choosing the account's proxy, testing one, checking what takes space, and changing which files the Chief keeps in mind. 21 of a bot's tools had no working line of their own and read "Looking after its notes and jobs".

## Decision

- **`lib/tool-facts.js` has one entry per tool**, and the lists in `lib/chief-tools.js`, `lib/look.js`, `lib/working-line.js` and `server.js` are read from it. An entry of the Chief's names the routes the tool changes something with; each has the title of its card, or says that it needs none and why.
- **The server's check of what the Chief may call stays in the server** (`CHIEF_ROUTES`), on the route, and is not read from the table. The table can give the Chief nothing.
- **What nobody named is held.** A route without an entry waits after the web, and a tool without one counts as having read something from outside, as before.
- **The five changes have their titles, and the 21 tools their lines,** in every language.

## Alternatives

- **The facts beside each tool in `lib/mcp-server.js`.** The tools are made for each run from its context (ADR 270), and the working line and the server need the facts without one.
- **`CHIEF_ROUTES` from the table too.** Then a mistake in a description of a tool would open a route. The second list is the point: the two are compared by a test.

## Consequences

- A new tool without an entry, a title, a line or a translation fails `test/tool-facts.test.js`.
- That test also asks the server about every change of the table. It found three the server refuses the Chief: its watches (`POST` and `DELETE /api/chief/watches`) and another try at a failed app build (`POST /api/app-builds/again`). They are named in the test and left as they are: letting them through is a change of what the Chief may do. The watches were let through afterwards ([#2516](https://github.com/ladrok/bot-dot/issues/2516)); another try at a failed app build is still refused.
