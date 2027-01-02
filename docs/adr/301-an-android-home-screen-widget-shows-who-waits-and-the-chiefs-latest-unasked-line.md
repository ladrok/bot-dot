# ADR-301: An Android home-screen widget shows who waits and the Chief's latest unasked line

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#1933](https://github.com/ladrok/bot-dot/issues/1933), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Keeps:** [ADR 003](003-one-figure-definition-for-all-apps.md) and [ADR 169](169-a-bot-is-an-icon-on-a-tile-in-its-colour.md) (every head is drawn from the one definition), [ADR 242](242-the-ios-app-is-native-swiftui-on-the-android-apps-shared-kotlin-data-layer.md) (Android only; the iOS app catches up, noted on [#1375](https://github.com/ladrok/bot-dot/issues/1375)), [ADR 299](299-after-hours-away-the-chiefs-row-says-what-matters-most-in-one-line.md) (marks, never a number)

## Context

To learn whether anything waits for them, the owner opens the app or waits for a notification. The Android app has no home-screen widget. The owner's decision (6 December 2026): the heads of the bots that wait, as marks and not a count, with the Chief's latest unasked line under them; a tap opens that chat.

## Decision

- **A widget of plain views, no library.** `widget/BotWidget` is an `AppWidgetProvider` with a `RemoteViews` layout (`res/layout/widget_botdot.xml`): five places for heads, a name, one line of text. Jetpack Glance would add a library for what views do, which the stack rule says to avoid. It is for the home screen only (`widgetCategory="home_screen"`).
- **The heads are the bots with something in Needs you,** from the list Home and the service's notification already use (`waitingOf`), one head for a bot however many cards it has, in the order of Needs you, each in its colour and hat. A card about no bot is the Chief's head. Up to five; with more, the first four and a mark for "more" in the fifth place (three dots, never a number). The heads are the picture a notification has (`figureBitmap`, ADR 169). A tap on a head opens that bot's chat (`bot:<id>`, the Chief's: `chief:`); the mark for "more" opens Needs you. With nothing waiting the row is the Chief's head and its name, whether or not there is a line.
- **The line is the first line, in plain words, of the Chief's latest unasked message,** and a tap on it opens the Chief chat it is in (`chief:<chatId>`). "Unasked" is what the feed calls it: a `chief_reply` with `unasked: true` that succeeded, has no `from` (a bot's message) and is not a side answer; in a chat read, a message with `unasked`, or the Chief's own job's report (`job`, which the feed announces as unasked). The text is drawn by a `TextView` as text, never as markup (rule 6), cut at 300 characters on a character, shortened to two lines by the view. It goes to no prompt and no outside service: nothing leaves the phone.
- **What is kept is the widget's, on the phone,** in its own preferences (`WidgetState`: the botdot it was made from, the heads, the line, the Chief's name), so it is drawn without the app running. Every change is one step under one lock (`WidgetKeep.change`), whoever asks: the feed's service, the app, the widget's schedule. A step reads what the app holds *inside* the lock, so a read made earlier never lands after a newer one, and a line is replaced only by a newer one (`settle`: so a read that began before a message arrived never takes it back). Newer is the server's time: every event of the feed has `at` (when the server announced it), on the same clock as a message's `at` in a chat, so the two are set against each other and the phone's clock is never used for it. An event without `at` gives a line with no server time; the phone then notes its own time when a read begins, and keeps the line the feed brought over what the read found only if the feed brought it after the read began.
- **Kept fresh:**
  - **By the service that holds the feed open** (`FeedService`): a card that arrives or is answered changes the store's lists, and the widget redraws (the store reads a changed list once in 30 seconds while the app is behind, as it does for the service's own notification); an unasked `chief_reply` that the feed brings live is the new line; a `hello` reads the Chief's latest unasked line again, since what was written while the phone was away is only replayed.
  - **By the app while it is in front** (the same follower, and one read of the line when it comes to front), for an owner who switched the service off: it redraws when the app is opened.
  - **By the widget's own schedule** (`updatePeriodMillis` of 6 hours: four times a day): it reads what waits and the line with nobody looking, for at most 8 seconds.
  - Nothing is read, drawn or kept until the owner has put a widget on a home screen, and taking the last one away deletes what was kept.
- **The line is read from the three Chief chats written to last** (`GET /api/chief`, then each chat's last 30 messages): the unasked message is at the end of the chat the owner last used. An older one, in a chat further back, is not found by a read; a held line stays until a newer one comes.
- **Heads are what was read.** If any of the lists (bots, the Chief's chats, the cards, the Board) was not read, or the list of cards failed, the heads stay as they were: "nothing waits" is shown only when it was read.
- **The account.** What is kept belongs to the botdot it was made from. Another botdot's, a signed-out one's (a sign-in is needed), a paused account's, and a missing address's are deleted at once, and a step for a botdot the app has left changes nothing.
- **It is a window.** Nothing can be answered or changed from it: every tap opens the app (rule 5). It needs nothing from the server, so `docs/api.md` and `features` do not change; an older or a newer botdot works as it does for the notification.
- **Words:** one string for the mark's spoken name ("More bots wait for you"), in every language. The widget picker's own label is the app's name. Each head says its bot's name aloud.

## Alternatives

- **Jetpack Glance.** A Compose-like API, but a new library and a second way of drawing heads; the views are enough.
- **The widget asks the server itself on a schedule only.** Four reads a day would miss a card for hours; the service already holds what changed.
- **A new endpoint for the widget.** Everything it needs is in `GET /api/chief`, the cards and the bots, which the app already reads.
- **A count ("3 wait").** The product shows marks, not numbers (ADR 299).
- **Answer a card from the widget.** A widget is not a control for something the Chief does by chat; a tap on a card's bot opens its chat.

## Consequences

- The line is a plain first line, so a message that opens with a heading shows the heading.
- A message that is left out of memory or rated stays the line; only a deleted chat takes it away, at the next read of the Chief's chats.
- The widget's text and heads are on the home screen, in view of whoever holds the phone. It is not offered on a lock screen.
- Not checked on a real phone: how it looks and resizes on each launcher, that the system delivers `updatePeriodMillis` under battery saving, and a phone's behaviour when the widget is added while botdot is unreachable. The iOS app has the same widget since [#2353](https://github.com/ladrok/bot-dot/issues/2353), its rules moved into `android/shared` ([decision](../decisions/2026-12-18-the-iphone-widget-is-kept-by-the-app-in-the-app-group.md)).
