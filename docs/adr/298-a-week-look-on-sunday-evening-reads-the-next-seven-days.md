# ADR-298: A week look on Sunday evening reads the next seven days

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#1931](https://github.com/ladrok/bot-dot/issues/1931), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Changes:** [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) (a kind of look by the day of the week: on Sunday the last look of the day is no longer the close of the day, and on Monday the first may be no brief) and [ADR 070](070-a-look-reads-the-owners-mail-and-calendar-read-only.md) (a look reads 48 hours of the calendar: this one reads 7 days, and no mail)
- **Keeps:** [ADR 006](006-a-look-is-its-own-read-only-chief-session.md) (a look only reads, ends with one message or NOTHING, none in quiet hours), [ADR 212](212-the-chief-worries-a-little-about-what-it-sees.md) (care is the Chief's alone, and the day's limit holds)

## Context

A look reads 48 hours ahead (the brief and the close of the day too). Only a project gets a weekly plan, and that plans the project's work, not the owner's week. Nobody tells the owner on Sunday that Wednesday has two meetings on top of each other, that a deadline falls on a travel day, or that Thursday's review needs a document nobody started.

## Decision

- **A kind of look, `week`** (`KINDS`), which takes the place of the close of the day on Sunday. It is the last look of the owner's Sunday when the day has two looks or more. "Sunday" is the owner's: their time zone (the quiet hours'), and their *waking* day, which the end of the quiet hours starts, so that a last look after midnight (a day that ends late) is still the evening of the day before. A hand-off look that is due waits for the next look, and the get-to-know-me look still comes first.
- **The owner moves or ends it by telling the Chief:** `writing_first` takes `weekAhead`, `"sunday"` (how it starts, and what an account with no choice has), `"monday"` or `false`. With `"monday"` it is Monday's first look, in place of the brief, and Sunday closes as every day does; with `false` there is none. Any other value is refused with `400`. No screen: the Chief does it by chat (rule 5). `GET /api/settings/writing-first` answers `weekAhead` too.
- **What it reads, 7 days from tomorrow (from today on a Monday), by the owner's calendar:** the calendar (Google Calendar's and Outlook's, when connected, through the read-only session of every look, which refuses every action that is not a plain read). Its session holds only those two apps, so Gmail is out of its reach; Outlook is one app for mail and calendar, so for it the prompt, not the session, says "calendar only"; every running project's to-dos not done and events whose day falls in the days; and the notes that carry a day (ADR 289) whose next day falls in them, a yearly one by its day in this year, whatever the note's "ahead", which decides when a note reaches the owner by itself and not whether it is in their week. Nothing else: not the cards, the jobs, a bot's hand-off, the web. What a project and a note say go into the prompt as records, inert (ADR 014); the calendar is read by the look itself, in its read-only session, as every look reads it.
- **What it writes:** at most about 120 words in up to three parts, each a heading and short lines: the fixed points of the week, the tight spots (two things at once, a day with no gap, a deadline on a travel day) and what to prepare. It may end with one offer as answer buttons. A week with nothing in it is NOTHING and no message.
- **It counts as the close of the day does** (ADR 175): in the day's limit, and only the Chief's own messages count for it, not the bots'. It has no care line (it has a job of its own, as the hand-off does), and its record says `kind: "week"` as the others' do.

## Alternatives

- **A weekly plan per project (the existing one).** Rejected: it plans a project's work and waits for an Approve; it reads no mail or calendar and says nothing of the owner's week.
- **A look for the week on Monday only.** Rejected: Sunday evening is when a person still can move a thing; Monday's first look is the owner's choice for those who prefer it.
- **Take the date items of the agenda for the notes.** Rejected: they reach the owner only from `ahead` days before; the week look reads the notes whose day falls in the week, as the owner's own plan of it.
- **A second look beside the close, over the day's limit.** Rejected: it would be a ninth message of a Sunday; the week look takes the place of one, and the owner's limit is the owner's.
- **Let it read mail too, for deadlines.** Rejected: a week of the calendar, the projects and the notes is what a plan of the week is made of; mail makes the prompt larger, and a look at mail has its own kind (the plain one).

## Consequences

- Every account gets it, on Sunday, from the update (`weekAhead` is `"sunday"` where nothing is saved), so there is a "What's new" note in every language. The web page and the Android app draw an unasked message as before: no `features` entry and no screen.
- On Monday, with `weekAhead: "monday"`, the week look replaces that day's brief (the first look): its "needs your decision" is not said that morning. The owner who wants both keeps `"sunday"`.
- Not verified: the quality of what the model writes from a real week (a real account); the read of the calendar of a real Google Calendar or Outlook account (Composio's answer); how the 7 days read across daylight saving time on a real Sunday (the days are counted as calendar days of the owner's zone, which a test covers).
