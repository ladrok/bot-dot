# ADR-325: A tile shows on Home what the owner chose there

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#2078](https://github.com/ladrok/bot-dot/issues/2078)
- **Amends:** [ADR 283](283-a-wide-window-is-a-list-and-one-main-panel.md) (Home draws the Board's tiles "as large values"), [ADR 323](323-the-owner-resizes-a-board-tile-where-it-stands.md) (one size per tile, no Home-only look)
- **Builds on:** [ADR 004](004-pieces-as-restricted-shape-lists.md) (what Claude writes is blocks the server checks and the apps draw)

## Context

Home drew every tile with the list's strip rule (`stripKpi`): the first number of its face, large, and nothing else. Since ADR 323 the owner can make a tile wide or big on Home, but a bigger tile still showed that one number with empty room around it. The pencil on Home sent the Chief the same line as the Board's page (`> Board tile "…" · id …`), so "give me more details here" changed the tile's face, which only the Board's page draws. The owner saw the change on the Board's page and nothing on Home, and asked to control what each page shows.

## Decision

- **A tile has an optional view of its own on Home: `home`**, a list of blocks checked and filled in like its `face` (`lib/tile-blocks.js`), read back as `look.home`. Only blocks that show are allowed (text, value, kpi, dot, list, progress, gauge, chart, status, callout, row, column): Home's card is one button that opens the Board at the tile, so a control, a table, a picture or a chat link stays on the Board's page.
- **Without `home`, Home follows the tile's size.** A `small` tile shows its first number as before. A bigger tile shows its whole face as the Board's page draws it, unless the face is one number or holds something Home cannot show; those keep the number.
- **The Chief sets it by chat**, with `home` in `add_tile` and `update_tile` (`null` removes it). It changes no script, so it waits for no approval. There is no new control on Home: rule 5 holds, and the size stays the owner's own gesture (ADR 323).
- **The ask says where it came from.** `POST /dashboard/tiles/:id/change` takes `where: "home"`, and the Chief's line ends with ` · on Home`. The Chief's board skill reads that as a change to `home`, and leaves the face alone unless the owner names the Board.
- Announced as `home-view` in `features`. Android draws `look.home` and the bigger tile's face on Home with the same rule (`homeBlocks` in the shared data layer); an older app ignores `home` and keeps the number.

## Alternatives

- **A switch in the pencil's pop: "On Home: one number / everything".** Faster, but only two choices, and a control for something the Chief can do by chat. Rejected.
- **A second size for Home.** ADR 323 rejected it, and size was not what the owner asked for: what a tile shows was.
- **Always draw the whole face on Home.** A small tile on Home then crowds several numbers into a quarter of the row, and the owner has no way to keep Home short.

## Consequences

- A tile can show different things on Home and on the Board's page, and the Board's page is still where everything about it is.
- The Chief needs the ask's ` · on Home` to pick the right field. An ask typed in a chat ("on Home, show only the errors") works the same way through the skill.
- iOS draws Home's tiles from the same `homeBlocks` once its Home catches up (ADR 242).
