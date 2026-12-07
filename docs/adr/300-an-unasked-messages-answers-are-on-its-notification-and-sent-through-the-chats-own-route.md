# ADR-300: An unasked message's answers are on its notification and sent through the chat's own route

- **Status:** Proposed (the owner accepts it on merge)
- **Owning task:** [#1932](https://github.com/ladrok/bot-dot/issues/1932), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Keeps:** [ADR 150](150-iphone-notifications-go-sealed-through-a-project-relay.md) (what goes to an iPhone is sealed), [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) (an urgent message rings as urgent), [ADR 288](288-a-typed-answer-to-the-chiefs-own-question-is-the-owners-word.md) (a tap on an answer is the Chief's text, a typed answer the owner's: the notification's tap is a tap)

## Context

A look ends "Shall I run it again? Yes / No". In the chat the answers are buttons; on the phone the notification has Reply only. To say yes the owner opens the app, finds the chat and taps there. A card's notification has had Yes and No for a long time. The answers were taken off the text before the event went out (`choices.split`), so no notification could show them.

## Decision

- **The event sends the answers.** The `chief_reply` of an unasked message that ends with answer buttons has `answers` (at most 3, each the text a tap sends, as `choices` are) and `answerKey`. `answerKey` is made with the message (`ans-` and 24 hex characters), kept on the message in its chat and sent with the chat, so the chat can draw its buttons with it. A message with a card has neither: a mail draft, a prepared action ([ADR 291](291-the-tap-on-a-prepared-action-card-is-the-ok-for-exactly-what-the-card-shows.md)), the "Remember these" card and a card of questions each need to be seen before an answer. Only an unasked message has them: an answer to a reply the owner asked for is given in the chat they are in, and a bot's reply posted in a Chief chat has none.
- **What is pushed carries them.** A notification of such a message has `buttons: { reply, answers, key }` (the iOS seal) and a Web Push has `answers` and `answerKey`. The server drops the answers unless there are two or three of them and the key is valid: a notification is then what it was, Reply alone.
- **One key for a message, not for an answer.** A tap in a notification and one in the chat send the message's own text with the message's `answerKey`, through the route the chat's own buttons use (`POST /api/chief/chats/:id/messages`, [ADR 011](011-a-bot-does-one-thing-at-a-time-and-the-owners-message-waits.md) and "A message sent twice" in `docs/api.md`). The server takes that key once for 24 hours: the second tap, from the other place or another device, is answered `200` with `again: true` and sends nothing. One key for the whole message also means that the owner's "Yes" on the phone and "No" on the laptop a moment later do not both go: the first answer is the answer.
- **The chat is read by it.** A message taken with an `answerKey` of the chat marks that chat read and says so on the feed (`unread` with 0 and `chat_seen`), so Android takes the notification away on every device, as a card's goes once answered. A browser cannot be told to close a notification that was pushed (the same for a card's); the one tapped closes itself. An iPhone's notifications go when the app opens (ADR 150), and the one tapped closes itself.
- **What each app draws.**
  - Android: Reply and the first two answers. Android shows three actions at most, so a third answer is in the chat only. A tap waits for the phone's unlock, as Reply does (before Android 12 through `UnlockToAnswer`), is sent through the chat's outbox with the message's key, keeps nothing in the message box when it fails (the notification stays, a line says why) and closes the notification when it went. The next message in that chat, which has none, replaces the buttons.
  - The web page: as many answers as the browser allows (`Notification.maxActions`, often 2), first answers first, in the service worker. A tap sends it with `fetch` and opens nothing; when it did not go (offline, refused) the tap opens the chat as a plain tap does, where the buttons are. The page's chat sends with the same key.
  - iOS: the extension already makes a category from the message's own seal at delivery (ADR 150), so Reply and the answers (`answer:0` to `answer:2`) are made there, with the lock asked as for Reply. The tap reads the texts and the key from the notification and sends through the shared layer. Nothing stands in the way, so #1375 has nothing to wait for.
- **Old apps and servers.** `features` has `notification-answers`. An app from before ignores `answers` and `answerKey` and shows today's notification; an app on a server from before finds none and draws the buttons with the keys it made itself, as it did.
- **The owner can still put the answers away in the chat** (`choices-dismiss`): that hides the chat's buttons, and a notification that rang before keeps its own.

## Alternatives

- **A key for every answer, made by each app.** Rejected: it is what the chat did, and a tap in the chat and one in the notification then had two keys: both went.
- **The key worked out by each client from the chat and the message's time.** Rejected: three languages parse and hash a time alike or one message sends twice. A key kept on the message is one value for everyone.
- **A route of its own for an answer from a notification.** Rejected: the chat's route already queues behind a busy Chief, takes a key and starts the turn; a second route is a second way to send.
- **The answers of every Chief reply, not only the unasked ones.** Rejected for now: the owner asked for those and is, as a rule, in the chat; the ticket's problem is the message nobody asked for.
- **Three answers and Reply on Android.** Rejected: Android drops the fourth action; losing Reply (typing) is worse than losing a third answer, which the chat still has.

## Consequences

- Every account that uses notifications gets it from the update, so there is a "What's new" note in every language. The Android app and the web page change together; the Android change is noted on #1375.
- A tapped answer is taken as the chat's own tap: the Chief's offer handling ([ADR 292](292-an-offer-the-owner-declined-is-one-record-and-stays-away-for-90-days.md)) and a question of the Chief's own (ADR 288) read it as a tap, not as the owner's typed word.
- Not verified, as it needs a real account or device: that a real Chrome, Firefox and Safari draw the action buttons and send the answer without opening the page; that Android 12+ asks for the unlock on an answer as it does for Reply; that the iOS extension's category shows the answers on a real iPhone and the shared layer's send reaches the server from a locked phone. The iOS app's tests were run in the simulator.
