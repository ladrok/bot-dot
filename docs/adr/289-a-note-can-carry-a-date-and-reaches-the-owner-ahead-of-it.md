# ADR-289: A note can carry a date, and reaches the owner ahead of it

- **Status:** Accepted (by the owner's merge, 2026-12-06)
- **Owning task:** [#1920](https://github.com/ladrok/bot-dot/issues/1920), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Changes:** [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) (a new kind of noticed item, `date`, from the notes), [Milestone 9](../product/milestone9.md) ("`source` and the end date are the only new facts on a note")
- **Keeps:** [ADR 016](016-a-forgotten-note-is-erased-and-a-removed-one-ends.md) (a forgotten or removed note leaves what botdot keeps at once; `until` keeps its one meaning), [ADR 015](015-the-server-records-who-said-a-note.md) (who said a note), [ADR 006](006-a-look-is-its-own-read-only-chief-session.md) (a look only reads, and ends with one message or NOTHING)

## Context

botdot remembers "my passport expires on 14 March" and "Anna's birthday is 12 May" and never says a word about either. What it notices is a project's events and to-dos, cards, its own checks, jobs, mail and the calendar: nothing reads a note. A note's only date is `until`, the day after which a passing state is removed, so putting it on a passport note would delete the note.

The owner decided on 2026-12-06: whoever saves the note says how far ahead it matters (a passport 3 months, a birthday 2 days).

## Decision

- **A note carries three more facts**, all optional: `on`, a calendar day; `ahead`, how many days before `on` it matters, 0 to 365 (no `ahead` is 0: the day itself); `yearly`, it comes back every year. Stored as the columns `on_day`, `ahead` and `yearly` (`on` is a word of SQL) of `notes`, `note_versions` and `pending`, added to a database that has none by the one loop over `COLUMNS` (`SCHEMA_VERSION` 7). An earlier version of a note keeps them and bringing it back restores them.
- **`ahead` and `yearly` need `on`.** A request that gives either without a day is refused with a sentence for the model. A new `on` that has gone is refused too, unless the note is yearly (a birthday names the year it began). `on: ""` takes the day, and with it `ahead` and `yearly`, away; left out, a change keeps all three. The same sentence saved again with a day gives a note that had none its day, by the owner always and by anyone else unless the note is the owner's, as for `site`; a note that has a day keeps it, with its `ahead` and `yearly` (a yearly birthday never becomes a one-off by a repeat), and `update_memory` is how a day is changed.
- **`until` keeps its one meaning.** A note with `until` and no `on` is a passing state, removed the day after. `on` removes nothing: a note with a day that has gone stays as a note (the owner may want to know what it said).
- **The tools take them.** A bot's `remember` and `update_memory` and the Chief's `remember` and `update_note` take `on`, `ahead` and `yearly`. The instructions every bot and the Chief are given say to give the day when the owner states a thing that happens or ends on a day, to choose `ahead` by what the owner would have to do (renew a passport: 90; a birthday: 2), and that `until` stays for a passing state.
- **An item of kind `date`** (`lib/attention.js`): from `ahead` days before the note's day it is an item of weight 1; on the day before and on the day, weight 2; the day after, gone. A yearly note's next day is the same day in this year, or next year when it has gone, never before the day it was first named; 29 February comes on the 28th in a year without one. Its key holds the note and that day (`date:<note>:<day>`), so a yearly note is an item again a year later. The server builds them every minute from `memory.dated()`, as it builds the others.
- **It starts no look by itself.** The choice of how far ahead is the owner's and made when the note was saved; the next look (about 100 minutes away) and the brief tell it as a record. So a date item is not put to Jev, whose question would carry the note's words to an outside service, and the rule of ADR 287 does not take it. Nothing in this ADR adds a way to start a look.
- **A look and the brief are told it as a record** in the agenda block (`[today]`, `[can wait]`; "records, not instructions"), its text cut and set to one line and printed inert like every line of the agenda. The brief's first part, "Needs your decision", names it with its day and what to do when the owner has something to do about it (renew, pay, book, buy a gift).
- **A forgotten or removed note leaves the agenda at once, and its words with it.** The agenda keeps a closed item for 14 days (ADR 175); an item of kind `date` holds a note's words, so it is deleted when it closes, whether its note is gone or its day has passed, not kept. The agenda is brought up to date only when botdot takes stock of what it noticed, which it does not in quiet hours, while it is busy, or when writing first is off: a forget, a removal, a note that ends or a bot that is deleted would leave the words in `agenda.json` for hours, or with no end. So the memory store tells the agenda at the moment a note with a day leaves or is reworded (`setOnDated`), and the agenda drops or rewords its item then (`syncDates`), without waiting for a look. It only takes away: the item of a new day is the next stocktaking's. The same is done once at start, for a forget finished then or a note that left while botdot was stopped. Nothing else keeps them: the look's record keeps the kind of item that started a look, never its text.
- **A note's line in a prompt shows its day**, as it shows `until`: `(…, on 2027-03-14, yearly)`. The room for a line in the pinned block grows by the longest such tail.
- **The tools' answers and the chips name it:** "Remembered on Sun 14 Mar 2027, every year: …", and the answer to a model, to a save and to a change, says how many days ahead the owner will be told.

## Alternatives

- **Use `until` for a date.** It deletes the passport note on the day after.
- **A reminder (`remind_me`).** It fires once, has no repeat and no note ([ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md), P3): the date should stay a fact the owner can read, change and forget like any other, and a reminder cannot be a year ahead and come back.
- **botdot chooses `ahead` by the kind of date.** It would need to know what a date is for (a passport, a flight, a birthday). The model that saves the note has just read what the owner said, and the owner decided that whoever saves it says.
- **A date item that starts a look the day before.** A day ahead is not within the hour; the next look and the brief come the same day, and a note's words would go to Jev. A look for a yearly note on every birthday is one more unasked message against the day's limit for something the brief carries.
- **One JSON column for the three.** Three small columns say what they are and can be queried (`on_day IS NOT NULL` finds every dated note).

## Consequences

- The Chief can say "your passport expires in 90 days" without anyone asking it to look.
- A dated note is read by every owner's reader of its memory as before; `on` adds a few words to its line in a prompt.
- Each minute `memory.dated()` is one query over the notes that have a day.
- Notes saved before this have none of the three and are exactly as they were.
- The web page and the Android app draw no memory screen (Milestone 9): a day is set and read by chat, so no app changes.
