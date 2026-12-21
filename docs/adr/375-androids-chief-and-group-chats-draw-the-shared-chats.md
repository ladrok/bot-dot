# ADR-375: Android's Chief and group chats draw the shared chats

- **Status:** Accepted (2026-12-21)
- **Owning task:** [#2519](https://github.com/ladrok/bot-dot/issues/2519) (with its fix 4, `group_run_plan`)
- **Builds on:** [ADR 242](242-the-ios-app-is-native-swiftui-on-the-android-apps-shared-kotlin-data-layer.md)

## Context

ADR 242 wants a phone's logic written once. A bot's chat got there in #1391. The Chief's chat and a group's did not: the iPhone drew `ChiefDesk` and `GroupChat` in `android/shared`, while Android's `ChiefChatModel` and `GroupChatModel` held their own copies of loading, following the feed, sending, steering, taking back, the "New" line and the drafts. The copies had begun to differ: the iPhone did not show a group member's plan as it changed, and each had fixes the other lacked.

The shared classes were made for a chat that lives as long as its screen, with an `Api` that is always there. Android's chats outlive their screen (a send goes on when the chat is left), can open before the app is connected, and stand under other screens.

## Decision

- **`ChiefDesk` and `GroupChat` are the only implementation.** Android's two models hand them everything and read their state. What stays Android's is the message box's cursor and its picked files (`PendingFiles`: a Uri and a line per file while it uploads), the scrolling, and the snackbar.
- **Botdot is asked for each time** (`apiOf: () -> Api?`), not held. Null means not connected: nothing is read, and a send comes back to its box. The iPhone keeps the constructor with an `Api`.
- **The scope decides what outlives the screen.** Android passes the app's, so a send, a Take back or a Stop goes on; `stop()` ends what only the screen needs.
- **A caller with files of its own sends them itself:** `GroupChat.submit` and `ChiefDesk.post`, the latter with the draft the owner saw on Send, so a message never goes to a conversation opened meanwhile.
- **`GroupChat.drawn` says whether the chat is in front.** Only then are the replies followed as they are written, which costs a stream for each member at work.
- **Where the two differed,** the shared chat takes the rule that loses less for the owner; the decision [2026-12-21](../decisions/2026-12-21-where-the-shared-chief-and-group-chats-differed-from-androids.md) lists each.

## Alternatives

- **An interface with an implementation per phone.** It keeps the two copies this decision removes.
- **Android's box on the shared list of files.** It would lose the lines of files that upload or failed, and reading a Uri is Android's (as #1391 found).
- **One class for the three chats.** They share their parts already (`Outbox`, `ReplyDraft`, `NewMark`); what is left differs in the server's own routes and events.

## Consequences

- A change to how these chats behave is made and tested once, in `android/shared`, and lands on both phones.
- The shared state carries a few fields that only Android draws from (`GroupChatState.items`, `ChiefState.chat`).
- A mistake in the shared chats now reaches both phones at once.
