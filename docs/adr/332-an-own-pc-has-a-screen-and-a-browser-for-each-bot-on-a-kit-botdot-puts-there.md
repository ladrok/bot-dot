# ADR-332: An own PC has a screen and a browser for each bot, on a kit botdot puts there

- **Status:** Accepted (by the owner, [#2121](https://github.com/ladrok/bot-dot/issues/2121), 2026-12-08)
- **Owning task:** [#2124](https://github.com/ladrok/bot-dot/issues/2124)
- **Amends:** [ADR 331](331-the-bots-commands-and-files-work-on-an-own-pc-through-the-connectors-calls-and-an-away-pc-is-said-never-covered.md) (its "No screen yet": the screen, browser and program tools work; a bot with a proxy works), [ADR 330](330-an-own-pc-is-linked-by-a-one-time-code-and-a-connector-that-dials-out.md) (the connector has call 6)
- **Builds on:** [ADR 094](094-a-bots-machine-on-boat-dev-has-a-screen-and-a-browser.md) (the kit from the desktop image's files, waiting for it, saying the step), [ADR 035](035-the-account-has-one-computer-all-its-bots-work-on-with-sudo.md), [ADR 088](088-a-bots-computer-may-be-a-machine-of-its-own-on-boat-dev.md)

## Context

The bots' commands and files work on an own PC (ADR 331), but not its screen, its browser or `start_program`: the PC has none of what the desktop image of the account's computer has (a desktop, a browser with the bot's profile, the bridge that sets its proxy and the tool that types a secret). The PC is the owner's own and is not ours to image, so what the image holds has to be put there.

## Decision

- **A kit built from the desktop image's own files.** `deploy/desktop/botdot-own-kit` is the trial's setup script made into one file next to the image's: it installs the same packages with the same pins as `deploy/desktop/Dockerfile` (TigerVNC, XFCE, computer-server, websockify, Camoufox), puts the image's own scripts and configuration where they are in the image, and changes two things the image does for a container: the VNC server, computer-server and websockify listen on `127.0.0.1` only (a test fails when a patch no longer applies). It does not touch ssh, a firewall or the PC's other services. Ubuntu 24.04, amd64 or arm64, with systemd. A test (like `test/boat-screen.test.js` for boat.dev) fails when its pins differ from the Dockerfile's.
- **The kit's version is a hash of its files** (16 hex characters of a sha256 of the names and contents, `lib/own-pc-kit.js`), so a change to any of them is a new version without anyone counting. The kit writes `/opt/botdot/kit-version` when it ends well and `/opt/botdot/kit-failed` with the step (`<step> (exit N)`) when it does not; its log is `/opt/botdot/kit.log`.
- **botdot puts it there and runs it, on link and whenever its version changes.** The server drives it through the calls that exist: it looks at the two marks (call 1), puts the files in `/opt/botdot/kit-src` (call 4), starts the kit detached (call 2) and looks at the marks until one appears. It runs once per connection (cached), one at a time per account, right after the PC is prepared (so the first tool does not wait for it), and a newer kit is put on the PC once. A kit that failed is not sent again within ten minutes: the tool says the step again. A kit that stops without a mark or runs past 30 minutes is said so.
- **A tool that needs a screen waits, and says the step that failed.** `screenshot`, `computer`, the browser tools, `type_secret` and `start_program` wait while the kit installs (the 30-minute wait of boat.dev) and answer a sentence naming the failed step; commands and files never wait for it, except those of a bot with a proxy: its forwarder is on its browser bridge, so its first command waits for the kit (or fails with its step) rather than go out without the proxy.
- **A screen for each bot, on the PC.** A screen number gives the bot a display `:(10+n)`, a TigerVNC server with XFCE on its own display, computer-server, websockify and Camoufox with the bot's profile and the bridge, as in the image, started by the bot's first screen tool as the user `box`. They listen on the loopback only; the PC opens no port. Two bots have two screens that share nothing. A screen rests after 30 minutes unused (as the account's) and its state is `on`, `off` or `away`. The PC is not rebooted: a connection that is new (the PC came back) starts the screens again by the first tool.
- **Connector call 6, `request`.** The tools reach computer-server through it (the bridge is reached with call 1, below): `{ port | socket, method, path, headers?, body (base64)?, timeout }`, answered `{ status, headers, body (base64), truncated }` (each cut at 8 MB), to `127.0.0.1:<port>` or to a unix socket by an absolute path (unused for now) and nowhere else, a header's name checked and `host`, `content-length` and `connection` set by the connector. The connector's `version` is `3` and `hello.calls` has `request`; a connector without it is refused by the rule of ADR 331.
- **A typed secret is on no command line.** It travels on the stdin of a call 1 to the bridge (`botdot-type-secret`, as the user `browser`), as for the account's computer.
- **A proxy goes through the bridge.** `setProxy` is a message to the bot's bridge through call 1 (`botdot-type-secret`, its payload on stdin), as are `type_secret` and the browser tools; a command with the proxy gets its environment (`ALL_PROXY` etc.) from the bot's screen. A bot with a proxy no longer fails on the PC.
- **No fallback.** An away PC stays "away": a screen tool says so, nothing is sent and nothing runs on another computer (ADR 331).
- **A new `features` entry, `own-pc-screen`,** is announced when all of this is there. The viewer of the PC's screen (the bot's screen shown in the web page) is a later ticket ([#2125](https://github.com/ladrok/bot-dot/issues/2125)): `screenPipe` says so for an own PC.
- **The owner is told.** Settings shows "Setting up the screens and browsers for your bots…" while the kit installs and the failed step if it fails; the bot's prompt says how its screen works, that it rests after 30 minutes and that an install may be going on.

## Alternatives

- **Install the kit by a script of the connector itself.** Rejected: the connector is one small file with a few generic calls; putting the setup in the server keeps one place that knows the image's files, and the connector needs only call 6.
- **Expose the screen's ports on the PC.** Rejected: the PC listens on nothing (ADR 330); call 6 reaches the loopback from inside.
- **Run the desktop image in Docker on the PC.** Rejected: the PC is the owner's real machine, and a container hides its own desktop and files from nothing we want to show; the same kit as boat.dev's is the known path.

## Consequences

- A PC carries the kit's packages (about a gigabyte) after its first screen, and a kit change reinstalls on each linked PC once.
- The viewer, and the files of a project and of the Files panel on the PC, come later; "checked by hand on a real PC" is the owner's to do, as the connector's calls were.
