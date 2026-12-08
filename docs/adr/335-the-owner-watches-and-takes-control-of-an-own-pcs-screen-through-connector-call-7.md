# ADR-335: The owner watches and takes control of an own PC's screen through connector call 7

- **Status:** Accepted (by the owner, [#2121](https://github.com/ladrok/bot-dot/issues/2121), 2026-12-08)
- **Owning task:** [#2125](https://github.com/ladrok/bot-dot/issues/2125)
- **Amends:** [ADR 332](332-an-own-pc-has-a-screen-and-a-browser-for-each-bot-on-a-kit-botdot-puts-there.md) (its "the viewer is a later ticket"), [ADR 331](331-the-bots-commands-and-files-work-on-an-own-pc-through-the-connectors-calls-and-an-away-pc-is-said-never-covered.md) (its "no screen yet", the take-over wording and `go_to_computer`), [ADR 330](330-an-own-pc-is-linked-by-a-one-time-code-and-a-connector-that-dials-out.md) (the connector has a seventh call and is version 4)
- **Builds on:** [ADR 279](279-the-screen-viewer-is-botdots-own-page-on-novncs-rfb-client.md) (the viewer is botdot's own page on noVNC's RFB client), [ADR 107](107-an-irreversible-step-on-a-bots-computer-waits-for-a-card.md) (taking control counts), [ADR 094](094-a-bots-machine-on-boat-dev-has-a-screen-and-a-browser.md) (a screen rests after 30 minutes unused)

## Context

ADR 332 gave each bot on the own PC a screen of its own, reached only on the PC's loopback, and left the owner's view of it for later. The PC opens no port and the connector only dials out (ADR 330), so the viewer's WebSocket cannot be proxied the way it is for the account's computer or a machine on boat.dev. The calls so far are a command, a file, a request and an end: none of them is a stream that stays open in both directions.

## Decision

- **A seventh call, `stream`.** `{ call, op: "stream", port, window }` opens a TCP connection to `127.0.0.1:<port>` on the PC and keeps it as a byte stream; the answer `{ opened: true, window }` says it is open and gives each side its first credit (a result without `opened: true` is a failure), and the bytes then go as `data` messages (base64, at most 32 KB) with the call's id, both ways. The connector names nothing but a loopback port, so it reaches no other host. At most 8 streams at once on a connector.
- **Windowed, so memory is bounded.** Each direction has a window of 256 KB. A side sends no more than the credit it holds and gives credit back only after it has passed the bytes on: botdot when its reader takes them (the Readable's `_read`), the connector after `sendall` to the loopback. A viewer that reads slowly holds at most a window on botdot and a window in the connector, and the PC's screen is not read faster than the viewer takes it.
- **Half-close.** `half` ends one direction's bytes and the other still flows; `end` (with an optional `error`) closes both. A stream is over when both halves are, when either side ends it, when the screen closes, or when the PC's connection drops. A half-close that the other side does not answer with its own within 15 seconds ends the stream: a client that went away with a socket left half-open must not hold a slot for good.
- **The server's end looks like a child process.** The stream is an object with `stdin`, `stdout`, `kill`, a `close` event, `done` and `why`, as the pipe the account's computer's viewer already has, so `server.js`'s `serveScreen` and the computer facade change not at all. The facade's own place of the bot (linux, boat or own) picks whose screen opens; for the own PC the pipe is the bot's websockify port on the PC.
- **Watching and Take control are the account's computer's.** While the viewer is open the facade counts it (`begin`/`end`), so a watched screen does not rest; `view_only=0` marks Take control through the same step as on the account's computer (ADR 107), and a viewer that only watches never sends clicks.
- **Said when it can't be shown.** The page shows its note when the PC is away or the bot's screen is off, and a new state `old` when the connector's `hello.calls` has no `stream`: "The connector on your own PC is older than this botdot needs. Run the line from Settings → Computer on the PC again to update it." Nothing is tried on this machine instead. `GET /api/bots/:id/computer` has `screen: "old"` and, for `"off"`, `screenOff`.
- **Connector version 4.** The connector says `version: "4"` and `calls` with `stream`. An older connector keeps working for everything else; only the viewer is "older than this botdot needs".
- **The take-over wording is back for an own PC.** `go_to_computer` and the go card (`place: "own"`) work for an own-PC bot, and its prompt says the owner may watch and take the mouse and keyboard at any time, with the sign-in rule (`OWNER_SIGNS_IN`) and the card rule, as for the account's computer. The apps offer a bot's screen for an own-PC bot only when `features` has `own-pc-viewer`, so a server that does not have it gets no dead button.
- **A new `features` entry, `own-pc-viewer`,** beside `own-pc-screen`.

## Alternatives

- **A tunnel by a program on the PC (an SSH or a reverse proxy).** Rejected: it adds a program, a key and a listening or outbound path beyond the connector the owner already trusts; the connector opening a loopback connection on request needs nothing new on the PC.
- **No window, rely on the WebSocket's own back pressure.** Rejected: the connector's messages share one WebSocket with every call, so a slow viewer would stop the commands and files of the account's bots; a credit per stream keeps one slow viewer from holding the rest.
- **Open any host and port.** Rejected: the PC is the owner's; a call that names a host would turn it into a way into the owner's network (ADR 330).

## Consequences

- A watched screen of the PC stays awake for as long as the page is open, as on the account's computer.
- A connector installed before version 4 shows the "older" note until the owner runs the line again.
- "Checked by hand on a real PC" remains the owner's to do: tests use a fake connector with a fake websockify, and the real connector with a fake loopback screen.
- The iOS app catches up on the iOS catch-up issue.
