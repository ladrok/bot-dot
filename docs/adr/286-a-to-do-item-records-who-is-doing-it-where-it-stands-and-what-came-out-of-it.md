# ADR-286: A to-do item records who is doing it, where it stands and what came out of it

- **Status:** Accepted (2026-12-06, the owner's "build as the ticket recommends", #1890)
- **Changes:** ADR 115: an item had no progress, only open or done
- **Keeps:** ADR 115's one shared list, its 200 cap and who may add, assign, date, tick and delete; ADR 236 and 245: the board shows recorded facts, never inferred ones; ADR 190: the owner's dated item starts its bot on its day

## Context

A bot could tick, add, re-date or reassign an item and nothing more. The "Working" chip showed whenever the assigned bot ran anything, not this item; Current work listed every open item as "planned", so the board had no real working state; and a project update listed the ticked texts with no word of who ticked them or what came out. The to-do could not be the shared record of work between the owner and the bots (#1890).

## Decision

An item gains four optional fields, each kept only while it is valid (`todo()` in `lib/company.js`, the rules in `lib/todo-progress.js`):

- **`doing` `{ by, since }`:** who works on the item and from when; on open items only. `doing: true` sets it to the writer and now, `doing: false` clears it. Ticking the item clears it, and so does giving the item to another bot or to the owner (a change of `bot`); the same bot again changes nothing. botdot starting a bot on the owner's item (ADR 190, `todoStarted`) also sets it, to that bot.
- **`note`:** one plain line of at most 140 characters (longer is cut), with `noteBy`, who wrote it. `""` clears it. A done item keeps its note.
- **`result` `{ kind: "file" | "card" | "run", ref }`:** what came out of it. It is checked before it is kept, and a refused result changes nothing: a file is a path from the project's folder, or one under it (made relative), with no `..`, no empty or `.` part, no backslash and no control character; a card is an id in the project's cards; a run is the id of a run of the writing bot, and for the owner or the Chief of any run of a bot of the project. `result: null` clears it. A done item keeps it.
- **`doneBy`** (already kept since #1887) is set when the item is ticked and gone when it is unticked. So is `didBy`, who was doing it as it was ticked (#2616, [ADR 337](337-a-message-to-a-bot-may-point-at-a-row-of-current-work.md)).

A repeating item's next copy starts without `doing`, `note` and `result`, as without `doneAt`, `doneBy` and `didBy`.

**Who writes them.** The project's bots (`add_project_todo` and `set_project_todo`, which take `doing`, `note` and `result`) and the Chief (the same tools, `PUT` and `POST` `/api/company/todos` with its key). **The owner only reads them**: the web page and the apps have no control for them (AGENTS.md rule 5), and the owner's own calls to the route leave the three out, so what a bot said cannot be erased or forged from the owner's session. The owner's tick still clears `doing`.

**What the board draws.**

- Current work (ADR 236 and 245, `lib/project-overview.js`): an open item with `doing` is a `working` row, with its text and its `note` beside it, and is not listed again as `planned`. "One task can show twice" is gone from the board note. Its row has `kind: "todo"` and the item's `id`, so an app does not take that id for a run.
- The "Working" chip of a row in the To-do is drawn from `doing`, never from the bot running anything. A server without the `todo-progress` feature keeps the earlier rule.
- The project update: a done item says who marked it and what came out of it, `Marked done` · `<text> (<who>) · <file path | card title | a run>`, and its card row gains `doneBy` and `result`.
- The note is drawn under the item's text as plain text, and the result is a tap target: a file opens in Files over the project's folder, a card scrolls to its tile, a run opens it. Everything is drawn inert (AGENTS.md rule 6, ADR 004): a bot's note is text, never markup, and it goes into a prompt or a tool's answer only through the inert quote that already guards the item's text.

**Announced** by the `todo-progress` feature. An app asks it before drawing any of this.

## Alternatives

- **Infer the state from the bot's runs** (a running run of the assigned bot means "working"). Rejected: that was the problem. The chip lit for any run of the bot, and botdot could not say which item the bot meant. ADR 236 keeps the board to recorded facts.
- **A status enum on the item** (todo, doing, blocked, done). Rejected: more words to translate and to keep in step on three platforms; a one-line note says "waiting for the API key" better than a state does.
- **The owner sets them too.** Rejected: the owner has the Chief and the item's text for that; a control for a bot's progress is a control the owner never needs (rule 5).
- **Check that a file exists on the bots' computer.** Rejected: the computer may be off, and the check would start it for a to-do write. The path is checked lexically, and Files says so when it is not there.

## Consequences

- The board can be the shared work record: the owner reads what is on, what it waits for and what came out of it, without asking.
- A bot that starts an item and never clears `doing` leaves it "Working" until it ticks the item; the owner's tick or a change of bot clears it. botdot sets `doing` when it starts a bot on the owner's item, so the item shows the start at once.
- Bots' prompts grow by one sentence (the progress tools).
- `docs/api.md` has the item's new fields, the tool arguments, the overview row and the update's done rows.
- iOS follows under #1366.
