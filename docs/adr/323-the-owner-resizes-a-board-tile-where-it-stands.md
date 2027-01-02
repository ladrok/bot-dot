# ADR-323: The owner resizes a Board tile where it stands

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#2042](https://github.com/ladrok/bot-dot/issues/2042)
- **Builds on:** [ADR 283](283-a-wide-window-is-a-list-and-one-main-panel.md) (Home's tiles), [ADR 124](124-a-projects-board-is-a-free-canvas-the-owner-arranges.md) and [ADR 130](130-a-projects-tiles-move-without-an-arrange-mode.md) (the owner arranges and resizes a project's board by hand)
- **Amended by:** [ADR 325](325-a-tile-shows-on-home-what-the-owner-chose-there.md): what a tile shows may differ on Home (its `home` view), its size may not
- **Excepts:** rule 5 of AGENTS.md (no control for what the Chief of Staff can do by chat), for a tile's size only

## Context

Home draws the Board's tiles as large values (ADR 283), and a tile on Home could only be tapped: the pencil in its heading chooses which tiles are on Home (#447). The Board's page already let the owner change a tile (a pencil on hover, a right-click or a long press, #430: the ask goes to the Chief of Staff) or remove it. The owner asked for those on Home too, and for a tile's size to be theirs to set. A tile has had a size since the block kit (`small`, `wide`, `big`, `row`), but only the Chief set it, in `add_tile` and `update_tile`, and Home drew every tile the same.

## Decision

- **Change and remove work on Home as on the Board's page.** A tile on Home has the same pencil on hover, a right-click and a long press, only where the server lists `tile-change`. They open the same ask (`openAsk` in `board.js`, which anchors on the Home card as well as the Board's tile: one ask, not a second), sent to the Chief through `POST /dashboard/tiles/:id/change`, and its trash removes the tile from the Board.
- **One size per tile, from the four it has.** `small`, `wide` (two across), `big` (two across and two high) and `row` (the whole width) (`SIZES` in `lib/tile-blocks.js`). The owner's choice replaces the Chief's. There is no second, Home-only size: Home and the Board's page draw the one the server holds.
- **A new owner call sets it:** `PUT /api/dashboard/tiles/:id/size { size }`, announced as `tile-size` in `features`. It applies at once with no approval, because it changes only how the tile is drawn: it neither reads nor runs anything. It works on a tile that waits for the owner's OK, and it is put into a change that waits beside the tile too, so that the change's yes does not draw the tile as the Chief had it. An unknown size is refused (`400`), the Chief's key gets `403`, a tile that is not there `404`.
- **Home draws the sizes.** The grid of Home's tiles has `wide` span two columns, `big` two columns and two rows, and `row` every column. Where only one column fits, every tile is one column wide.
- **The web page sets it three ways** (the Board's page and Home alike):
  - a mouse drags the tile's right edge, bottom edge or corner, the cursor says so near them, and the tile takes the nearest of the four sizes as the pointer moves; letting go saves it, and Esc or a cancelled pointer drops it;
  - Shift with the arrows on a focused tile steps through the sizes (right and down larger, left and up smaller);
  - the pencil's pop shows the four sizes as a small choice, so a finger and a screen reader resize too. It is a radio group; choosing one saves it at once.
- **Android and iOS** already draw `size`, as the server holds it. A control to set it there is a follow-up issue ([#2053](https://github.com/ladrok/bot-dot/issues/2053)).

## Why this is an exception to rule 5

A size is something the owner could ask the Chief for in a chat, and rule 5 says no new control for that. The owner asked for direct resizing, as ADR 124 and ADR 130 allowed it on a project's board: the tile is in front of them, and "make this one wider" is a gesture, not a request worth a chat and a wait. The exception is only the size: changing what a tile shows, reads or does stays a chat (the pencil's ask), and removing a tile keeps the confirmation it had.

## Alternatives

- **A size only for Home, apart from the Board's.** Two sizes per tile to keep in step, and the owner's hand on one page would say nothing on the other. Rejected: one size per tile.
- **Free sizes.** The Board's grid, the apps and the Chief's tools all know four. Free sizes are not in scope.
- **A size sent as a change to the Chief, approved like a script.** A size changes no script, so it would wait for nothing: an approval would be a click without a reason.
- **Resize only in the pencil's pop.** It works for a finger, but not at the speed of dragging an edge, which the owner asked for with a mouse.

## Consequences

- A resize is a write the owner makes without the Chief or an approval: it shows in the feed (`dashboard`) like any change of the Board.
- A tile that the Chief later updates with a `size` of its own replaces the owner's. The Chief changes a size only when the owner asks it to.
- The `size` of a tile in a change that waits is the owner's too, so an approved change never shrinks a tile the owner made big.
