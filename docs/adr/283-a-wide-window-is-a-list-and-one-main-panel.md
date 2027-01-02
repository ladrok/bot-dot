# ADR-283: A wide window is a list and one main panel

- **Status:** Accepted (by the owner's merge, 2026-12-05)
- **Owning task:** [#1856](https://github.com/ladrok/bot-dot/issues/1856), of the spec [#1853](https://github.com/ladrok/bot-dot/issues/1853)
- **Builds on:** [ADR 005](005-read-positions-on-the-server.md) (one open chat: untouched)
- **Amends:** [ADR 132](132-home-and-projects-are-spaces-of-one-view.md): the rail and the spaces stand, but from 1001 px Home opens on its Home page, not the Chief's chat, and Home's chat fills the main panel rather than a column at a fixed place; a project keeps its chat column
- **Android:** [#1859](https://github.com/ladrok/bot-dot/issues/1859) does the same on Android from 840 dp, see "Android" below
- **Amended by:** [#1892](https://github.com/ladrok/bot-dot/issues/1892): Home's tiles react to a tap, see "Home's tiles act" below
- **Amended by:** [#2558](https://github.com/ladrok/bot-dot/issues/2558): Home is Needs you first, then the Board and Today, with no tabs, and the list's Board row is Home with no Needs you row under the Chief (`docs/decisions/2026-12-22-home-is-needs-you-then-the-board-then-today.md`)
- **Amended by:** [ADR 323](323-the-owner-resizes-a-board-tile-where-it-stands.md): Home's tiles can be changed, removed and resized where they stand; [ADR 325](325-a-tile-shows-on-home-what-the-owner-chose-there.md): a tile shows on Home its own view, or a bigger tile its whole face
- **Amends:** [ADR 029](029-a-wide-window-opens-on-the-keypad-with-one-chat-on-the-right.md): on the web page the keypad is gone from 1001 px; the list and the main panel replace it. Its pure rules (`Keypad.pages`, `Keypad.digits`, `Keypad.status`) stand

## Context

ADR 029 made the keypad a wide window's home: the Board's values and Needs you above keys in rows of three, one chat column on the right. The owner's soft-shell mockup (`design/soft-shell-mockup.html`, spec #1853) draws a different wide window: a list on the left, and one main panel that is Home, or the chat that is open. #1854 and #1855 gave the page its tokens and its frame; this is the structure inside the frame.

Two facts constrain it, as in ADR 029: one chat is open at a time (ADR 005), and the order of the list is the owner's, one rule for every view (`Keypad.pages`).

## Decision

- **From 1001 px the web page is a list and one main panel.** The list is the one the page already draws below that width, in the mockup's rows: Board, the Chief of Staff and Needs you (with its count) stand first; then the bots, and the groups among them, in `Keypad.pages` order, each a head, a name and its `Keypad.status` line, with the unread dots after the name. Folding, search, drag and the glide of a row are the narrow list's, written once.
- **The main panel is Home, or the open chat with its settings panel.** The Board row opens Home and so does the page's start; a bot, a group or the Chief opens its chat as before (`setView`, ADR 005). Esc opens the Chief, 1–9 open a key (`Keypad.digits`), Ctrl+K searches.
- **Home** is the Board's tiles as large values, then a "Today" heading and a row of tabs. The first tab is Needs you, with its count: its cards are the Needs you page's, answered with the same calls (`drawNeedCards`, shared by both). The tabs are a list, so another tab is one entry more; Activity is the second (#1857, below). The Board's own page stays, reached by "All tiles"; the Board's tiles on Home are the ones chosen for it (#447).
- **Activity is Today's second tab** (#1857). It lists the runs that started since midnight in the window's time, newest first, one line each: the bot's head and name, what it did (its reply as the list's preview shows it, or "Working…", "Couldn't finish", "Stopped"), and the time. The runs are the ones Settings > Activity draws from (`activityRuns`: the bots' own chats and their turns in groups), so there is no new data and no server change; a quiet run and one still waiting its turn are left out, being nothing a bot did. It is drawn again at every refresh, as Needs you is. A day with none says so in one line. The tabs follow the WAI-ARIA tablist: left and right (and Home, End) move to a tab and open it, the one open is the one reached by Tab, and the tab last open is kept on the device.
- **Home's tiles act** (#1892). A tile is a button, not a picture of a value. A **switch or a button** does its thing where it stands: the tap is the Board page's (`tapTile` in `board.js`, which Home calls: the page has no copy of it), so the switch shows its new value at once, the call is `POST /dashboard/tiles/:id/tap`, a tile that asks first (`confirm`) asks first, and the line under the tile says "Asked <bot>", "<bot> will do it when it is free" or "Couldn't update" for a moment, and a button that worked pops once. A tile that waits for the owner's OK says "Waiting for your OK", and a tap on it opens Needs you, the tab under Today, as the Board page's tap opens the Needs you page. **Any other tile** (a slider, a colour, choices, a list, a note, a value) opens the Board's page scrolled to that tile (`showBoardTile`): the heading it is under is shown, the group it is in is opened, and the tile takes the keyboard's focus. So no tile looks clickable and does nothing. Which tiles act is `tapsInPlace`: a tile of kind `switch` or `button` whose `look.tap` is `toggle` or `act`; the rest is the Board's. For the keyboard the tile is `role="button"` with `tabindex="0"`, Enter or Space taps it, and a switch has `aria-pressed`. No server or API change, and no new string.
- **Below 1001 px there is no Home and nothing else changes:** the same structure (the list, a phone's home, the chat), in the soft shell's look. The Board row of the narrow list still opens the Board's page.
- **A project keeps its page and chat.** A project's space (ADR 132, ADRs 235 and 236) is its own page with the project's chat column; only its look is the shell's.
- **The chat column's width handle goes.** The chat is the main panel and takes what the list leaves; the owner sizes the list (`--side-w`), as on narrower windows. A project's chat column keeps its handle.
- **No server or API change.** The keypad's markup, styles and scripts (the Board strip, the key grid, the chat handle) are removed from the web page; the phone's home keeps its keys.

## Android

[#1859](https://github.com/ladrok/bot-dot/issues/1859) gives Android the same structure from 840 dp wide (a landscape tablet, an open foldable, a desktop window); below that nothing changes, and the list beside the chat from 600 dp stays.

- **The list is `PanelList`**, drawn from the same `Keypad.pages`: the Board, Chief of Staff and Needs you rows first (the Chief's with its unread dots, Needs you with its count), then every page with its fold, its count and its rows, each a head, a name, its `Keypad.status` line, and the first nine with their digit. A row is dragged with the same `Keypad.move`. `Keypad.pages`, `Keypad.digits` and `Keypad.status` are unchanged; `Keypad.home(840)` is now the main panel, and the keypad's composables are removed.
- **The main panel is `HomePage`, or the open chat.** Home is the Board's tiles, each with the head of the bot that keeps it (`tileKeeper`, the Chief where it has none), then Today with the tabs Needs you and Activity. The Needs you tab is the Needs you screen's cards, embedded; the Board row and Back lead to Home, Esc and the Chief row open the Chief's chat, 1–9 open a key.
- **Activity is the web page's, on the phone's runs** (`TodayRuns.of`): the runs that started on the owner's calendar day, in the phone's time zone, newest first, a quiet run and one waiting its turn left out; a line says the run's own words (`TodayRuns.said`: Working…, what it reported, Stopped, Couldn't finish). The tab last open is kept on the device (`Settings.homeTab`) and the list's Needs you row opens Home on its tab.
- **Home's tiles act, as on the web page** (#1892). A tile of Home is a button: a switch (a `Role.Switch`, on or off) or a button does its thing where it stands, with the Board screen's tap written once (`TileTaps`: the value at once, the call, the words under the tile, the pop, the question of a tile that asks first), which `DashboardScreen` and `HomePage` both use; `BoardTap.actsInPlace` says which tiles (kind `switch` or `button`, `look.tap` `toggle` or `act`) and `BoardTap.of` what the tap does. A tile that waits for the owner's OK opens the Needs you tab. Any other tile opens the Board's screen at that tile (`app.boardTile`, read and cleared by `DashboardScreen`, which shows the tile's heading, opens its group and scrolls to it: `BoardKit.reveal`). A failed tap is said in a snackbar over Home.
- **A project's space keeps its page and its chat column**, as on the web page, with no list.

## Alternatives

- **A Groups section apart from the bots.** The mockup has one; refused: the list's order and the digits would then differ from `Keypad.pages`, which puts a category's bots and groups together. Groups stand where the pages put them.
- **Keep the keypad and draw Home beside it.** Refused: two ways to open a bot at one width, and the keypad's grid cannot hold a head, a name and a status line in the list's width.
- **Home on every width.** Refused for now: a phone and a narrow window already have the Board's page and the phone's home; the issue asks for Home from 1001 px.

## Consequences

- The wide window shows a list again; its width handle now exists from 1001 px too.
- ADR 029's "A wide window shows no list", the keypad's pages as keys and the Board strip above them no longer hold on the web page; Android does the same from 840 dp (#1859); the desktop app shows the web page (ADR 137) and gets this layout with it. The main panel takes all the room the list leaves, a document's viewer included: the keypad's rule that widened the chat column for the viewer is gone.
- The Needs you banner stays hidden from 1001 px: the list's Needs you row and Home's tab say what waits.
- **No "Open <bot>" button under a tile** (7 December 2026). The button that opened the keeper's chat under each tile of Home is removed, on the web page and in the Android app: the owner found it noise. The tile itself acts (#1892), and a bot is opened from its row in the list.
