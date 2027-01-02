# ADR-297: The looks come at the hours the owner answers in

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#1929](https://github.com/ladrok/bot-dot/issues/1929), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Changes:** [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) ("9 looks spread over the waking day": without times the owner named, after 14 days of record the looks between the brief and the close are placed in the hours the owner is there)
- **Keeps:** [ADR 006](006-a-look-is-its-own-read-only-chief-session.md) (a look only reads; none in quiet hours, none in the first hour, no catching up), [ADR 105](105-the-admin-page-counts-how-accounts-use-botdot.md) (what the front door is sent is counts per UTC day: the hours are not in it)

## Context

Without times the owner named, the nine looks of a day are spread evenly over the waking day: 07:50, then every 100 minutes. An owner who reads botdot at 9 and at 18 gets a message written at 14:30 four hours late, and the look that could have said it at 18:00 ran at 17:50 with nothing new. botdot kept when the owner uses it only as counts per UTC day (`activity.json`, which the front door is sent), nothing per hour.

## Decision

- **A record of the owner's hours, `hours.json`, in the account's data folder.** For each day of the owner's local calendar (the time zone of their quiet hours) and each of its 24 hours: how many messages they sent (to a bot, the Chief or a group, counted where `activity.js` already knows a message from the front door's request) and how many unasked messages of the Chief's they answered or rated (an answer to one, a 👍 or 👎; each such message counts once, at its first answer or rating: a changed or repeated rating or a later answer is the same message, and taking a rating back is not counted; an answer is also a message they sent, so it counts in both lists, which is how an answer weighs more than a message alone). Counts only: no text, no id, no address, no name of a bot. It keeps the 28 days before the owner's today, counted on the calendar, and today: whatever is older is dropped from the file whenever it is read or written, and at start, so a long time with nothing counted leaves nothing behind, and the days a record has run are counted in that window. It is its own file and is never read into `activity.json`, `GET /api/usage-summary` or anything else the front door is sent (ADR 105).
- **Times from it,** when the owner named none and the record, within the 28 days before today, begins 14 days or more before today and holds at least 20 counts in them (fewer is no pattern; after a gap the old days are gone, so a few days of new counts are not 14 days): the first look of the day (the brief) and the last (the close) stay where the even spread puts them, the day's edges; between them go at most 7 looks, each at the start of an hour of the owner's day, the hours with the most counts first (an hour needs a quarter of the busiest hour's count), each at least 45 minutes from the others and from the brief and the close. Being inside the edges, they are outside quiet hours. An owner who is there in few hours gets few looks: 9 is the most looks a day, not a number to reach; the day's limit of messages (ADR 175) is unchanged.
- **With fewer than 14 days, too few counts, or times the owner named, nothing changes:** the owner's times win, then the learned ones, then the even spread. `times: []` gives back the learned or the even spread.
- **Worked out once a day, in the night.** The times are placed from the days before today only, so what is counted during a day cannot move that day's looks; the first look of the clock after midnight works them out, and the rest of the day reuses them (so the result is the same whenever it is first asked, as after a restart at noon). A change of quiet hours or of time zone works them out again, since where a look may be changes with it.
- **`writing_first` without arguments shows the times in use:** `GET /api/settings/writing-first` answers also `timesInUse` (the day's times as `HH:MM`, in the order of the owner's day) and `timesFrom` (`named`, `learned` or `spread`), so the Chief can tell the owner when it writes. `times` is still the owner's own (`[]` when they named none).

## Alternatives

- **The hours from `activity.json`.** Rejected: it is sent to the front door, and per hour it would say when the owner sleeps and works. A file of its own that nothing sends keeps ADR 105 true.
- **Count the hours the apps are open or the requests of any kind.** Rejected: a page that polls in a background tab is not the owner being there. A message they sent and an unasked message they answered or rated are what the owner did on purpose.
- **Move the brief and the close to the owner's first and last hour too.** Rejected for now: they follow the waking day (the owner's quiet hours), which the owner can set; the owner can name them in times.
- **Fill the day to 9 looks with the even spread where the owner's hours run out.** Rejected: most of those would fall in hours the owner is not there, which is what this removes.
- **Work the times out at every tick from the whole record.** Rejected: the looks of a day would move as the owner writes, and it reads a file every minute.

## Consequences

- An owner with a rhythm gets their looks where the day's messages can be read, and fewer looks in the hours they are away; one with no rhythm yet gets what they got.
- A change of time zone or of quiet hours mixes hours of the old zone into the record until they age out in 28 days. A look is still never in quiet hours.
- A person notices when the Chief writes, so there is a "What's new" note in every language. The web page and the Android app draw an unasked message as before and need nothing new: no `features` entry, no screen.
- Not verified: how well the hours of a real owner place the looks; that needs an account used for 14 days.
