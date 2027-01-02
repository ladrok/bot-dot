# ADR-299: After hours away, the Chief's row says what matters most in one line

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#1930](https://github.com/ladrok/bot-dot/issues/1930), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916); covers [#1844](https://github.com/ladrok/bot-dot/issues/1844) and [#1846](https://github.com/ladrok/bot-dot/issues/1846)
- **Keeps:** [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) and [ADR 248](248-a-bot-that-waits-watches-and-botdot-wakes-it.md) (the look is the Chief's only unasked voice: this line is not a voice, see below), [ADR 185](185-a-card-that-holds-nothing-waits-for-the-morning-brief.md) (which cards a run waits on, and which wait for the brief, is `waitsForBrief`), [ADR 005](005-read-positions-on-the-server.md) (what is read is the server's read positions)

## Context

An owner who opens botdot after a night or a working day sees the list as they left it, with dots. To learn what changed they read row by row. Two open issues asked for the same thing from two sides: the Chief's tile should say what matters (#1844) and a "Next action" strip (#1846). The owner's decision (6 December 2026): one line on the Chief's row, written by the server's rules, after 4 or more hours away, gone once opened.

## Decision

- **The server writes the line** (`lib/catch-up.js`), by rules and without a model, from what it holds, and sends it as `catchUp` of `GET /api/chief`: `{ key, text, target }`. In this order, the first that holds: (1) cards a run waits on (the asks without `waitsForBrief`), (2) the other cards in Needs you, (3) a job whose last run failed in the last day and whose bot's chat the owner has not read since, (4) a report that is ready and unread (a job's run that ended well and counts as a new reply); else no field. It is written on every read, so it is gone with what it was about (a card answered, a chat read, a bot deleted).
- **It names, it does not count:** up to two bots by name, then "and others"; no digit. Its words are in every language the interface offers (`tr()`/`trn()` with the account's language).
- **`target`** says where a tap leads: `{ kind: "needs" }` for the cards, `{ kind: "bot", id }` for a failed job or a report (the first bot named). **`key`** is a hash of what the line is about (the ids of the cards, the runs): the same thing has the same key, so an app can tell that the owner opened it already, and the key says nothing of the words.
- **No line in the hour after a brief** (`briefed`, from the look record's `kind: "brief"`): the brief said it.
- **Each app decides when to show it.** It remembers when it was last in front (the web page's `localStorage`, every minute while visible and when it leaves; the Android app's `Settings`, from the process lifecycle) and shows the line when it comes back after 4 hours or more, and not after 3. The line stays until the owner opens what it points to or the Chief's chat, and does not come back for the same thing (the `key` last opened is kept). It belongs to the return, not to the rest of the visit: coming back that turns it on has the app read the Chief at once, and the first read that has no line turns it off, so a card that comes twenty minutes later is not shown as a catch-up (a read that began before the return says nothing). Opening Needs you ends a line that points to it also at Home on a wide screen. Never in front before is not away. What is kept is shared (two tabs of the web page, the Android app's screens and its connection service), so each decision reads what is kept at that moment and each write changes only its own part (the web page's keeper reads `localStorage` again before every step and redraws on the `storage` event; Android changes it inside the store's own edit): a tab that was hidden for hours writes nothing old over what another did. The server cannot tell: `lastSeen` of the front door moves on any request, and Android's feed never closes.
- **It is botdot's state line, not a message, and not a voice of the Chief's.** It is in no chat and no feed event, rings no notification, makes no dot and counts against none of the Chief's limits (`unaskedPerDay`, the daily count of looks). It is a state of botdot's like a row's status ("Needs you", "Done"), drawn from what the server holds by a fixed rule. ADR 175 and ADR 248 say the look is the Chief's only unasked voice: that holds, since the line is not written by the Chief, is not unasked in their sense (it shows only where the owner already is, on the Chief's row) and is never put in front of a model.
- **No word of the owner's data goes anywhere.** The text is made from bots' names and fixed words, by rules; no model reads or writes it. A bot's name is shown as text, never markup.
- **`features` has `catch-up-line`.** A server without it sends no field, and an app shows no line; an older app ignores the field.
- **The web page's Chief row already shows dots, not "{n} unread"**: the three places that draw it (the wide row, the narrow row and a phone's field) use `Unread.dots`. `keypad.js`'s "{n} unread" is the status of a bot's or a group's key. A test keeps it so.

## Alternatives

- **The server decides "away".** It would need a per-app last-seen that the Android feed, which never closes, cannot give, and one shared "away" for two apps. Each app knowing its own front is exact.
- **A model writes the line.** A call on every read of the list, for a line whose rules are simple; and text from bots would reach a prompt.
- **A message in the Chief's chat.** It would count against the Chief's day and ring; the owner wanted a state, not a message.
- **A count ("3 things wait").** The product shows marks, not digits; the names say what and who.
- **Hold the line on the server until opened.** The server does not know which app was opened; the apps do.

## Consequences

- The line costs one read of the asks and the runs index per `GET /api/chief`, already read for the list.
- A card of a project's board (`cardAsks`) and the other kinds Needs you holds (logins, payments, memory changes, tiles) are not in rule 1 and 2, which read the asks as the brief does (ADR 185); a later change may add them.
- Whatever way the target is opened ends the line, on both apps: on the web page every `show()` of a view asks once it is done, also from one bot's chat to another's, where the view stays `bot`, and asks about the view in front, not the one it was asked for: a phone's cold start shows the Chief's chat and, the same turn, the list over it, and the line stays until the owner really opens something; on Android the screen on show (its navigation destination) asks, so a notification, a link inside a chat and the list all end it. A target already open as the owner comes back ends it as well.
- A read of the Chief that fails settles nothing: the line stays on, and the next read that works settles it (web: the first read that began after the return; Android: tried again with the minute's tick).
- Not checked with a real account: how the line reads in a real day's use, and the iOS app, which has no Home yet (noted on [#1375](https://github.com/ladrok/bot-dot/issues/1375)).
