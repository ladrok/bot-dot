# ADR-333: A bot's files are copied to and from an own PC, and a bot may have it as its own place

- **Status:** Accepted (by the owner, [#2121](https://github.com/ladrok/bot-dot/issues/2121), 2026-12-08)
- **Owning task:** [#2126](https://github.com/ladrok/bot-dot/issues/2126)
- **Amends:** [ADR 331](331-the-bots-commands-and-files-work-on-an-own-pc-through-the-connectors-calls-and-an-away-pc-is-said-never-covered.md) (a move to or from the own PC no longer starts empty only), [ADR 261](261-a-bot-may-have-a-place-for-its-computer-of-its-own-under-advanced.md) (a bot's own place may be `own`)
- **Builds on:** [ADR 091](091-a-bots-files-are-copied-when-its-computer-moves.md) (the copy), [ADR 330](330-an-own-pc-is-linked-by-a-one-time-code-and-a-connector-that-dials-out.md) (the connector and call 1)

## Context

An owner can link a PC (ADR 330), choose it as the account's computer and have the bots work on it (ADR 331). Moving there or back could only start empty: the bots' folders stayed where they were. An owner who moves the team onto their PC wants their work to come along, as it does between this machine and boat.dev (ADR 091), and one who wants a single bot on the PC (a build that needs a real machine) has no way to say so: a bot's own place (ADR 261) knew only this machine and boat.dev.

## Decision

- **The own PC is a third side of ADR 091's copy.** `lib/computer-move.js` knows the kind `own`. Its steps (pack, read in pieces, write in pieces in order, unpack, drop) are botdot's own fixed scripts on the bot's folder, `/workspace/<bot id>` as the user `box`, the same text this machine's helper runs (moved to `lib/computer-scripts.js`), sent through **call 1** with each step: the connector knows none of them and needs no new call. A piece is at most 3 MB of the tar (4 MB in base64, within one message and the connector's output limit, which a read raises for its call). At most 2 GB packed, as for the other sides.
- **Files only.** No browser profile goes to or from the PC: a bot has no browser there yet (#2124), and the profile steps are not sent to it. When the screens come, the profile joins the copy with them.
- **Between any two places.** This machine, the Boat PC and the PC copy between each other; a move to or from the PC offers "Copy files" or "Start empty" on the web page wherever it offers it for the others, for the account's computer and for one bot, and the Chief's `update_bot` is unchanged (it cannot choose the PC: ADR 331).
- **A failed copy keeps the old side whole.** A PC that is away answers the step with the words of ADR 331, before anything is sent: the copy fails with "Your own PC is away since …", the old side keeps its files, what the copy packed on either side is dropped, and "Try again" copies it from the start once the PC is back. A switch waits while a copy runs (`409`), as ADR 091 has it.
- **A bot's own place `own`.** `computerPlace` may be `own` (ADR 261): chosen by the owner alone in the bot's settings with Advanced on (`403` for the Chief and a bot, whatever else is wrong; `400` while no PC is linked), offered on the web page only while a PC is linked and shown for a bot already there. The account's own moves leave such a bot on the PC. `features` announces `own-pc-copy` and `bot-own-pc`.
- **Remove tells first, then moves the bots back.** Settings tells the owner how many bots work on the PC (`bots` of `GET /api/settings/own-pc`) before it asks; Remove puts them on the account's place with empty folders, their files left on the PC, and clears a `computerPlace` of `own` so a PC linked later takes nobody back. It waits while a copy to or from the PC runs (`409`), and drops a copy that failed for a PC that is gone.
- **The Android app** took the settings card and the account's place in #2127 and ignored `own-pc-copy` and `bot-own-pc` until a bot's own place there, [#2138](https://github.com/ladrok/bot-dot/issues/2138): a bot's settings offer **Own PC** under Advanced only while `ownPc` of `GET /api/settings/computer` is `true` (and for a bot already there) and ask "Copy files" or "Start empty" on a move to or from it where `own-pc-copy` is announced. The account's move also offers both choices with `own-pc-copy`, and Remove shows the number of bots that move and where they go ([#2140](https://github.com/ladrok/bot-dot/issues/2140)). A copy's `computerMove.from` and `to` may be `own`, which an app that does not know it draws as it draws any other.

## Alternatives

- **A new call to move a folder** (a tar streamed by the connector, or a directory sync). Rejected: the scripts are tested on this machine, fixed in botdot and shared by two sides; a call the connector had to know would make an older connector refuse a copy.
- **Copying from the PC straight to boat.dev or this machine's computer.** Rejected for the reason of ADR 091: neither side may reach the other. The bytes go through botdot.
- **Moving a bot's profile too.** Rejected for now: nothing on the PC reads it until its screens exist.
- **Letting Remove copy the bots' files back first.** Rejected: the PC may be off or gone when it is removed, and a Remove that waits on it can never be done. The files stay on the PC and the owner is told so.

## Consequences

- Every byte of a copy passes botdot twice, as for the other sides; a folder of a gigabyte takes a while and the owner sees the percentage on the bot's settings.
- A bot's files copied to the PC are root-readable there, like everything the bots put on it (ADR 331).
- Between the PC and another side a copy reads pieces of the old side's size and writes pieces of the new side's, slicing as it goes (`lib/computer-move.js`): this machine's helper takes 600 KB a call, the PC 3 MB.
