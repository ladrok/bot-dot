# ADR-190: The owner's dated to-do starts its bot on its day

- **Status:** Accepted (2026-11-10, the owner's "Tak" on C, #1118, the narrow version)
- **Changes:** ADR 115: only the owner's item due by the day it was added started the bot
- **Keeps:** ADR 115 for the Chief's and the bots' items: they wait for the bot's turn, so bots adding items for each other start no chain of runs

## Context

The owner gave a bot an item due Friday, or every Monday, and the calendar drew it on that day. Nothing started the bot when the day came. The owner thought the work was scheduled and found it overdue.

## Decision

- **On its day.** The owner's item for a bot (`by: "you"`) that is due today is given to the bot as the owner's message, as when it is added for today. botdot looks every 15 minutes, outside the quiet hours, so Friday's item starts on Friday morning.
- **Once per due day.** The item keeps `started`, the day it was given for. A repeat's next item comes from the tick and has none, so it starts on its own day.
- **Not an old list.** An item due before yesterday is not started: turning this on must not start a month of items at once. Yesterday's is, for a restart over night.
- The Chief's and the bots' items start nothing, as before.

## Consequences

- "Every Monday: send the numbers" works without a job.
- An item the owner moves to another day starts the bot again on that day.

_Amended by [#1870](https://github.com/ladrok/bot-dot/issues/1870): an item the Chief or a bot re-dates, reassigns or gives a repeat no longer starts its bot on that day; the owner's own move does. It is marked `started` for the day it now has, so the 15-minute look leaves it. The owner's own move clears that mark, so it starts on that day again; a repeat the Chief or a bot gave is marked `repeatBy`, which each next item keeps, so the repeat makes no chain of runs until the owner moves an item or sets the repeat themselves._

_Amended by [#1882](https://github.com/ladrok/bot-dot/issues/1882): the owner can edit an item where it stands (its text, its day, its bot, its repeat), and the edit is the same `PUT` as any move, so the rule above holds for it: the owner's move of an item's `due` or `bot` clears `started`, and the 15-minute look starts the bot on that day. The web page and the apps say so when they send such an edit (`{bot} starts on it today`, or `… on that day`): when the item is the owner's, has a bot and a day, the day or the bot changed, and the day is not before yesterday. That is worked out from the item as botdot answers the edit, not from what was sent, since botdot may move the day itself (a repeat given to an undated item makes it due today; a weekly or monthly rhythm moves a day onto its own). An edit of the words alone starts nothing and says nothing. Delete's Undo is held on the client for 5 seconds and sends nothing, so an item the owner takes back is the same item, with its id and its `started`, and its bot is not started a second time._
