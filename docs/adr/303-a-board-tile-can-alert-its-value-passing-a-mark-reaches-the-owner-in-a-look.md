# ADR-303: A Board tile can alert: its value passing a mark reaches the owner in a look

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#1935](https://github.com/ladrok/bot-dot/issues/1935), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Changes:** [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) (a new kind of noticed item, `tile`)
- **Keeps:** [ADR 006](006-a-look-is-its-own-read-only-chief-session.md) (the look only reads and says), [ADR 013](013-a-change-to-an-approved-job-waits-beside-it.md) (a change that waits beside an approved tile), [ADR 248](248-a-bot-that-waits-watches-and-botdot-wakes-it.md) (a watch is another thing and stays), [ADR 003](003-one-figure-definition-for-all-apps.md) (what must look the same is data the server hands out)

## Context

A value tile on the Board shows a number the owner cares about: orders today, disk space, an account's balance. It was read while the Board was open or after a tap, and never said anything. "Tell me when it drops under 10" needed a bot's job on the clock. A watch (ADR 248) does not fit: it compares only for equal or changed, fires once, lasts 14 days, and a Chief's watch takes no login, while most tiles read through one. The Board already kept a tile with a chart reading while nobody looked (`dashboard.js`, at most once a minute).

## Decision

- **A value tile may carry `alert: { op, value }`** (`lib/tile-alert.js`): `above` or `below` a number, `equal` to, or `changed` from a number or a few words (up to 40 characters). It is set by chat only (no editor, rule 5): the Chief's `add_tile` / `update_tile`, a bot's `suggest_tile` / `change_tile`. `alert: null` removes it in the same call. Another kind of tile, a mark that cannot be judged (`above` with text that is no number), and a tile that reads only when tapped (`every: 0`) are refused with the reason, not silently left without an alert. The tile always has the key (`null` when it has none), so an approved change replaces the alert whole: a yes on a change that left it out takes it away.
- **The tile keeps where its value stands** (`alerts` in `dashboard.json`, by tile id): whether it is past the mark, when its item was made, and the number it passed with. The state belongs to one alert on one read: changing the mark or the read, removing the alert or the tile, deleting a bot, declining a new tile, all leave nothing behind (it is pruned at every save and on a change of the alert's signature).
- **A value is judged only when it is a value.** A failed read, an empty one, "unavailable", "unknown", "n/a", a dash, a list, an object, and for `above` / `below` text that is not a number, change nothing: a failed read is not a value coming back, and "unknown" is not a change. `equal` and `changed` compare numbers as numbers when both are, else as text without case or extra spaces.
- **A number is read from text only when it is certainly one, and the parser never guesses** (`readOf`): "104", "21,5 °C", "45 %", "1 234,5", "1.234,5", "1,234.5", "−3" (the minus sign too), "€40", "40 EUR", "12 GB". It is no number, and the value is no value, when it could mean something else, because a wrong number is a false crossing and a missing one only a missed read:
  - a lone "1,234" or "1.234" (a thousand or a decimal; the same refusal as a mark, which is told so);
  - a magnitude suffix: "1.2k" is 1200 and "3M" three million, so reading 1.2 and 3 would cross a mark that was never crossed. They are refused, not scaled, since "M", "B" and "K" mean different things in different places (million, bytes, mega, kelvin);
  - any unit that is not in a short list of known ones (percent, degrees, currency symbols and codes, time, bytes and rates, power, length and mass: lone letters that are also magnitudes are not in it) and a word beside the number ("5 apples");
  - a range ("3-5", "3 to 5"), a guess ("about 40", "~40", "<40", "40+"), a time or a date ("10:30", "2026-12-07", "12.12.2026") and a code with leading zeros ("007"). A plain decimal such as "12.30" is a number: it cannot be told from a time.
- **A unit stays the same, or the reading starts again.** A reading's unit ("GB", "%", "€", or none) is kept with the tile's standing. A reading in another unit than the last one is a new baseline, not a crossing: "5 GB" and then "5000 MB" never cross "above 1000", because the number alone is never compared across units. A mark given with a unit ("above 10 GB", `unit` on the alert) is met only by readings in that unit, and a reading in another is no value (nothing changes). A change of unit keeps the hour's limit, so it cannot be used to flap past it.
- **The first value is a baseline, and a baseline past the mark is held.** A tile first read past its mark, or one whose mark or read just changed, or whose unit just changed, has not passed it: it is read again from there. Passing is the move from not past to past. A baseline that is past the mark is kept as `held`: no later reading still past it makes an item, however many there are, until the value has been back (not past) and passed again (150, 150, 150 says nothing; 150, 80, 120 says it once). The same holds after a restart, since `held` is on disk with the rest, and for `equal` and `changed` as for `above` and `below`.
- **One item per crossing** (`attention.js`, kind `tile`, weight 2, key `tile:<id>:<when it passed>`): "Board tile "Orders today" is 104 (above 100)". It is made when the value passes the mark, not while it stays past it, and is open until the value is back or a day after (a day on, with the value still past, there is no second). A value flapping around the mark makes at most one item an hour for a tile: a crossing inside that hour waits out the hour and makes its item then, only if the value is still past the mark. The item is written to disk before anything else, so a restart does not make it twice: what the Board kept (the baseline of a first reading, the crossing, the way back, the hour's limit) is written as it changes, and the agenda's sync as botdot starts leaves the `tile` items alone until the Board is wired in, then syncs once, so the item and when it woke its look are still there.
- **It starts a look by the rule of a card or a failed job, and Jev is not asked.** The rule (ADR 287: when the next look by the clock is more than 45 minutes away) starts it; it respects everything a look respects: quiet hours, the owner writing, the day's limit of unasked messages and the owner's hours. Its words are what a tile reads, which anyone may have written, so no word of them reaches an outside service, and only a number of what the tile read is quoted in the item, as the number it was read as. The tile's title is one line, printed inert like every item.
- **Only a plain look is told of a crossing, and it alone says it.** A `tile` item goes to a plain look (`forLook`, `kind === 'look'`) and to no other kind: not the brief, the close of the day, the hand-off, the get-to-know-me look, the prep or the week look, which have a job each and do not carry the look's rule for a "Board tile" line (as with an `ended` and a `bot` item). The item that started a look is told to it, and a tile always starts a plain look. A look marks said exactly what it was both told of and carries the rule for, so a crossing is never marked said by a look that could not say it: a brief that posts leaves it unsaid, and the next plain look says it. The cost: a crossing is not said in a brief or a close, but waits for the plain look that the rule starts, or the next plain look by the clock.
- **A crossing is said once.** An item stays open up to a day, so a plain look that posted words and was told of a `tile` item (in its agenda lines, or as the reason it started) marks it said (`saidAt` in `agenda.json`, so a restart keeps it); a look that posted only a draft card said no tile line and marks nothing. `forLook` leaves a said item out of every later look and it starts no look. A look that posted nothing (silent, failed, over the day's limit, in quiet hours) marks nothing, and leaves the item for the next one. The mark is on the item, so it goes with it when the value is back, the alert or the tile is removed or changed; a value that crosses again is another item and is said again, even where "Already raised" holds an earlier message about the same tile (the look's rule says each "Board tile" line is a new crossing). Marking it by what the look was told, not by a ref the model writes back (as `[[from: …]]` does for a bot's item), costs a crossing that a look told of it chose not to say; the rule that it is worth the message unless something far more pressing needs the room is the guard.
- **`tile` learns as every kind does (ADR 175, P6):** a look it started counts as `noticed: tile`, and a kind the owner does not answer is quiet, which leaves it out of the agenda (`forLook`) and starts no look.
- **The item leaves with its source** (as a note's and a bot's items do): when the value is back, the alert or the tile is removed or changed, the item is gone from `agenda.json` at once (`syncDates` is told by the Board), not kept 14 days.
- **A tile with an alert keeps reading with the Board closed**, at its own `every` but at least a minute apart, as a tile with a chart does. A tile without a read that its bot fills (`set_tile`) is judged on each value it is given. A tile whose script waits for the owner's OK is not read, so it does not alert.
- **The Board says it.** A tile with an alert has `alert: { op, value, text, passed }`: `text` is the alert in the owner's words ("Alerts above 100", `tr()` on the server in every language), `passed` whether the value is past the mark. The web page and Android draw a small bell after the title, in a warning colour while `passed`, and say `text` in the tile's pop-up and in the menu of a long press. `features` has `tile-alert`; an app without it draws nothing and loses nothing.
- **The look's instructions** (a plain look's only) gain one rule: a line that starts "Board tile" is a record of a value past the mark the owner asked about; say it in one line, add nothing not in the line, no buttons.

## The state machine

What the Board keeps for one tile with an alert (`alerts[tile id]` in `dashboard.json`, `watch()` in `lib/dashboard.js`), and what each reading does. A reading is judged by `past()` in `lib/tile-alert.js`: past the mark (true), not past (false) or no value (null: nothing, "unavailable", text for a number's mark, a unit the mark does not name). The unit is that of the reading ("GB", "%", none), or null for words.

| State | Kept as | Reading | Becomes | Item |
| --- | --- | --- | --- | --- |
| None (a new tile, a changed alert or read, a restart that found nothing) | no record | no value | None | none |
| None | no record | not past | **Below** | none |
| None | no record | past | **Held** (baseline past the mark) | none |
| Below | `passed: false` | not past | Below | none |
| Below | `passed: false` | past | **Past** | one, now, if the tile's last item is over an hour old; else it waits (see Waiting) |
| Held | `passed: true, held: true` | past | Held | none, however many readings |
| Held | `passed: true, held: true` | not past | Below (`held` cleared) | none |
| Past, item open | `passed: true, itemAt` | past | Past | none: the same item stays open for a day, then closes and no second is made |
| Past, item open | `passed: true, itemAt` | not past | Below | the item is gone from the agenda |
| Past, waiting | `passed: true`, no `itemAt`, no `held` | past | Past, and Past with an item once an hour has passed since `lastItemAt` | one then |
| Past, waiting | `passed: true`, no `itemAt` | not past | Below | none: a crossing that went back inside the hour is never said |
| Any state | | no value | the same state | none: a gap is neither a crossing nor the way back |
| Any state | | a reading in another unit than the kept one | **Below** or **Held** by that reading, as from None, `lastItemAt` kept | none; an open item is taken away at once |
| Any state | | the alert or the read changed (the signature differs) | None (the record is deleted, the hour's limit with it) | none; the next reading is a baseline |
| Any state | | the alert removed, the tile removed or declined, its bot deleted | no record | the item is gone |

Waiting: `lastItemAt` is when the tile's last item was made. A crossing less than an hour after it makes no item yet; each later reading still past the mark makes it once the hour is over. A baseline (None to Held, or a unit change) never waits to be made: it is held until the value has been back.

Words, not numbers: `equal` and `changed` use the same table with "past" meaning "is equal to the mark" and "differs from it".

## Alternatives

- **Reuse the watch (ADR 248).** It lasts 14 days, fires once, has no above or below, and a Chief's watch refuses a login, which most tiles read through. Stretching it would change what a watch is for.
- **A job that reads the tile on the clock.** It spends a run on every read to find nothing.
- **An alert on every kind of tile.** Only a value tile has one number or a few words to compare; a list or a note has no mark.
- **An editor on the tile.** Refused by rule 5: the Chief sets it from the owner's words.
- **Make the item when a tile is first read past its mark.** The owner who says "tell me when it passes 100" while it is 104 knows; an item at once would be a message about what they just said. It is the baseline instead.
- **Ask Jev whether it cannot wait.** What a tile reads goes to an outside service then. The owner asked for the alert, so a rule decides.
- **Quote what the tile read in the item.** A word read from a page or an API is not the owner's; only a number is quoted.
- **No limit on repeated crossings.** A value around its mark would make an item, and a look, with every flap.

## Consequences

- A tile with an alert reads at least once a minute for as long as it is on the Board, whether anyone looks: more reads of its address, more runs of its script (for a script read, as many as for a chart's tile).
- A mark's crossing can be missed in a gap the tile does not read (the Board's machine is off): it is judged from the next value, so a value that went past and came back in between says nothing.
- A crossing during the hour after the tile's last item does not make an item until the hour is over, and then only if the value is still past the mark. A value that goes past and back again within the hour is never said.
- A tile first read past its mark says nothing until it has been back under and passed again. The Chief says so when it sets the alert, and the skill `chief:board` tells it to.
- A source that switches to a magnitude suffix or a unit the list does not know makes the alert silent (no value is read) until it reads a plain number again; the Chief says what the tile reads when it sets the alert.
- Strings: four, each in every language. Not translated: the item's text (English, for the look, which writes in the owner's language) and the Chief's tool descriptions.
- Not checked in this change: the bell on a real phone and a real browser by eye, and a real HTTP read through a login over a day. The Kotlin parts compile and their test runs; the web page's drawing is tested as code.
