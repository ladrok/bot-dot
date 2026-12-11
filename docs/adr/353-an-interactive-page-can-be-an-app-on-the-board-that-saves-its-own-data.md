# ADR-353: An interactive page can be an app on the Board that saves its own data

- **Status:** Accepted (by the owner, in the spec of [#2224](https://github.com/ladrok/bot-dot/issues/2224))
- **Owning task:** [#2225](https://github.com/ladrok/bot-dot/issues/2225) (App cards 1/3; the Chief's questions are #2226, Android is #2227)
- **Builds on:** [ADR 072](072-an-interactive-page-is-a-bots-static-site-sandboxed-on-an-address-of-its-own.md) (the sandbox), [ADR 071](071-a-page-draws-the-block-kit-bound-to-the-boards-tiles.md) (a page on the Board, its #451 amendment), [ADR 078](078-a-mentioned-page-or-tile-is-handed-to-the-run.md) (a mention hands content to the run)
- **Amends:** ADR 072's "Data comes in, one thing goes out" (now three things go out: `open`, `save`, and `height`, a number for layout only), and ADR 071's page tile ("nothing for an interactive page": it now draws the page)

## Context

The owner wants to ask the Chief of Staff for "a to-do list for groceries and errands" and get a working app on the Board: inputs, checkboxes, its own logic, the same after a reload and on the phone, and readable by a bot ("what's still on my list?"). An interactive page already is a static site in a sandbox (ADR 072), but it shows nothing on the Board (ADR 071, #451) and it can keep nothing: its origin is opaque, so it has no storage, and the only thing it may say to the app is `open`.

## Decision

- **A page tile of an interactive page draws the page itself.** The Board's tile of an interactive page gets `app: { frame, expires, rev }` where the front door names the sandbox's address; the web page draws it as a card: the page in a frame, with a small "App" badge and a menu (Open full screen, Change it…, Versions, Reset its data, Remove from Board). A machine without the sandbox's address, a server without `features: app-tiles`, and the Chief's read have no `app`, and the tile is drawn as before. Nothing about the isolation changes: the frame is `sandbox="allow-scripts"` and nothing more, on the sandbox's own address, with the same CSP (`sandbox allow-scripts`, `default-src 'none'`, its own token's files only), the same signed address (12 hours, made anew with each read), the same page and no new origin.
- **One new channel out: `{ botdot: "save", data }`.** The page posts JSON; the app checks it is JSON of at most 256 KB and sends it to the page's own store, a moment after the page's last save, and the server checks again (size and shape: `413`/`400`). It reaches the page's store and nothing else. The app answers with `{ botdot: "data", data }`, when the frame has loaded and when another device saved or reset it, which the apps learn from a feed event, `page-data` (`{ botId, slug, rev, at, source? }`, never the data). `source` names the saving tab so that it is not told of its own save. The kit's helper gains `botdot.load()`, `botdot.save(data)` and `botdot.onData(fn)`.
- **A height is a hint, not a channel.** For a card to be as high as the page, the page also posts `{ botdot: "height", height }`: a number, kept between 120 and 720 px by the app, used for nothing but the card's height. A page that does not say it is drawn 280 px high and scrolls inside. Everything else a frame posts is ignored, as today.
- **The data is the page's, not a version's.** One JSON value per page in `app-data/<bot>/<slug>.json` in botdot's own data folder, which no bot writes: a new version of the page, and a rollback, keep it. At most 256 KB as written. It is in backups as the pages are, and it goes with the page's bot. It is the owner's: no bot reads it by itself, and it is erased by Reset (the card's menu, `DELETE …/data`, after asking, on every device) or with the bot. "Forget" ([memory](../product/milestone9.md)) is about notes and chats and does not touch it.
- **Reset** removes the page's data and starts the app empty; the page and its versions stay. **Remove from Board** takes the tile away and keeps the page and its data (the Board is a view, as for every page).
- **A bot reads it when the owner mentions the page** (ADR 078): the note says the page is an interactive page (an app) and hands its data, as the app saved it, between `<mentioned-app-data>` tags, fenced as content, cut with the page's 20,000 characters, or says that none is saved yet. The Chief has it when it changes the app the same way (ticket #2226).
- **Routes**: `GET/PUT/DELETE /api/bots/:id/pages/<slug>/data`, the owner's alone, for an interactive page only. Written in `docs/api.md`, announced as `features: app-tiles`.

## Alternatives

- **Storage the page owns** (`localStorage` or a cookie in the frame): the sandbox has an opaque origin with no storage on purpose, and `allow-same-origin` would turn the sandbox into botdot's own origin. Rejected.
- **A request from the frame to botdot's API** (`connect-src` for its store): a door back into the account. A message the app reads and relays to one route keeps the frame without any address but its own files.
- **Data in the page's versions** (a `data.json` rewritten on each save): a save would be a publish, a new version every keystroke, and a new version from the bot would overwrite what the owner did. Per page it is kept when the bot changes the app.
- **Data in the bot's workspace**: a bot could read and rewrite what the owner did without a mention, and a Chief's page (no bot) would have no place. In botdot's folder it is the owner's.
- **The Board's read carries the data**: up to 256 KB per app on every read of the Board, which the apps make often. The read carries `rev`, and the app reads the data when it holds a frame and has a different one.
- **Redrawing the Board keeps the frames:** moving a frame in the page reloads it, and `Element.moveBefore` is not everywhere. A frame is drawn again with the Board and gets the data again (it is saved on every change); the Board is not drawn again while the owner works in an app (the frame has the focus), and what decides whether to draw again leaves out the signed address and the data's revision, which change with each read.

## Consequences

- A page that saves something it should not (a secret the owner typed) puts it in botdot's data folder, like any other of the owner's data there; it is never sent to a bot unless the owner mentions the page, and it is never in a message to a model by itself.
- Two devices that save at the same moment: the last save wins, as any page's would; the apps tell the other devices, so the loser sees the winner's data at once.
- A card per interactive page on the Board runs a bot's script on the Board's page all the time it is open (it ran only in the viewer before): the same sandbox, the same files, but more often. A machine that does not want that does not put the page on the Board.
- Android and iOS draw the tile as before (no `app`-aware code) until #2227 and the iOS catch-up; they never receive a message from a frame they do not draw. An older web page ignores `app`.
- The web page's full-screen view of the page is the same app: it is handed the data and its saves are kept the same way.
