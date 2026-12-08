# ADR-331: The bots' commands and files work on an own PC through the connector's calls, and an away PC is said, never covered

- **Status:** Accepted (by the owner, [#2121](https://github.com/ladrok/bot-dot/issues/2121), 2026-12-08)
- **Owning task:** [#2123](https://github.com/ladrok/bot-dot/issues/2123)
- **Amended by:** [ADR 332](332-an-own-pc-has-a-screen-and-a-browser-for-each-bot-on-a-kit-botdot-puts-there.md) (its "No screen yet")
- **Amends:** [ADR 330](330-an-own-pc-is-linked-by-a-one-time-code-and-a-connector-that-dials-out.md) (its "Not yet": the place `own` is chosen, bots work on the PC, the connector has calls 2 to 5), [ADR 098](098-the-accounts-computer-is-in-one-place-for-all-its-bots.md) and [ADR 146](146-only-the-admin-moves-an-accounts-computer.md) (a third place; the owner, not the admin, chooses it)
- **Amended by:** [ADR 333](333-a-bots-files-are-copied-to-and-from-an-own-pc-and-a-bot-may-have-it-as-its-own-place.md) (the bots' files are copied to and from the PC, and a bot may have it as its own place)
- **Builds on:** [ADR 035](035-the-account-has-one-computer-all-its-bots-work-on-with-sudo.md), [ADR 088](088-a-bots-computer-may-be-a-machine-of-its-own-on-boat-dev.md) (the facade's third place; its fall back is **not** copied), [ADR 091](091-a-bots-files-are-copied-when-its-computer-moves.md), [ADR 092](092-a-bots-machine-on-boat-dev-takes-a-vault-secret-for-one-command.md), [ADR 131](131-a-bots-commands-end-with-its-run-and-have-limits-on-both-its-shells.md), [ADR 104](104-a-replays-commands-run-on-a-throwaway-copy-of-the-bots-computer.md)

## Context

An owner's own PC is linked (ADR 330) but no bot works on it. The account's computer is where the bots' commands and files go: the facade (`lib/computer-screens.js`) hands each call to a Docker container on the botdot machine, or to a machine on boat.dev, which falls back to the container when boat.dev cannot start it. For the PC the owner paid for and keeps at home, "falls back" is the wrong answer: a command that was meant for it must not run on another computer, and a password meant for it must not reach one.

## Decision

- **A third place.** The account's computer may be `own`, accepted once an own PC is linked and chosen in Settings → Computer by the owner alone (`PUT /api/settings/computer`, `403` for the admin's page, the console, the Chief and a bot, also for leaving it; to boat.dev from it needs the account's own boat.dev key). A bot's `computer` is `own` there. Moving there or back offered "Start empty" only at first; [ADR 333](333-a-bots-files-are-copied-to-and-from-an-own-pc-and-a-bot-may-have-it-as-its-own-place.md) adds "Copy files". Remove puts the account and its bots back on this machine.
- **Commands and files go through call 1 and the new calls.** `lib/own-pc-computer.js` is the PC's side of the facade: `run_shell` and every script as the user `box` in `/workspace/<bot id>` through botdot's own `botdot-run` (its text is sent with each call, so a connector of any age runs the same), with the bot's stdin, a time limit on every call and the run's id; `read_file`, `write_file`, uploads and a script's output (attach_file) through calls 4 and 5 in pieces, so no message holds a big file; the saved logins, SSH keys and Vault files as for the account's computer, a secret only in a call's environment, its stdin or a file for one command, never in an argument; `place_secret_file` as root. The user, `/workspace` and a sudoers entry for `box` are made on the PC by one root script the first time after each connection, which is also how a reinstalled PC is set up again.
- **Calls 2 to 5.** The connector says which calls it answers in `hello` (`calls`); a call it does not list is refused at once with "the connector on your own PC is older than this botdot needs", and it is updated by the line of the first ticket. Call 2 `start` starts a program detached, in a transient systemd unit (the environment in a mode 600 file removed at once, never in an argument) or, without systemd, in a session of its own, so a restart of the connector's unit does not end it; call 3 `end` ends everything of one run (`--run <id>`), by the registry of call 1 and by a scan of `/proc`; call 4 `put` writes a file in pieces (an upload id, a temporary file beside it, the size checked, a mode, an atomic rename), as the user it is told; call 5 `get` reads a regular file in pieces of at most 8 MB. All follow call 1's rules: an id, a time limit, the whole tree ended, output capped.
- **Away is said, never covered.** A PC that is away answers every tool "Your own PC is away since <time>. Nothing ran, and nothing runs on another computer instead", before anything is sent: no command, no secret and no file goes to the PC or to any other computer. A call on a connection that was replaced or revoked fails at once. There is no fallback to this machine's computer or to boat.dev, whatever their state.
- **No screen yet.** Its screen, browser and program tools say so ("Screens and the browser aren't on your own PC yet") and are not offered to the bot; the screens are a later ticket. A bot with a proxy cannot run on the PC until then: its run says the proxy could not be set and nothing goes out directly.
- **The bot is told what it has.** A real Ubuntu with sudo, apt, Docker and systemd, shared with the owner's other bots, its folder, no screen yet, and that an away PC is to be told to the owner, not worked around.
- **A replay** of a bot on the PC runs without a computer and says so (ADR 104): no copy is made of the owner's PC. **An update or a reset** of the account's computer, and **a stop or an erase of the screens**, never reach the PC.

## Alternatives

- **Fall back to this machine's computer as boat.dev does.** Rejected for the reason above.
- **Run the commands over SSH.** Rejected: ADR 330 chose a connector that dials out.
- **One big message for a file.** Rejected: a file of tens of MB would hold the connection and the memory of both ends; pieces of a few MB are resumable by the caller.

## Consequences

- The account's Docker computer still holds the project folders and the Files panel's view (they are not on the PC yet): a project's folder is reached by the project file tools, as for a bot on boat.dev.
- The PC is root for the bots, and they share it: the prompt says to keep to one's folder, as it does on the account's computer.
