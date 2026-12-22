# ADR-377: Needs you is decided once for both phones

- **Status:** Accepted (2026-12-21)
- **Owning task:** [#2518](https://github.com/ladrok/bot-dot/issues/2518) (with its fix 3, a bot's own question on Android)
- **Builds on:** [ADR 242](242-the-ios-app-is-native-swiftui-on-the-android-apps-shared-kotlin-data-layer.md)

## Context

`NeedsDesk` in `android/shared` decides which cards wait, their words, buttons and order, and what an answer does. The iPhone drew it. Android's `NeedsYouScreen.kt` decided all of it again, in about 1,300 lines, for the page and for the cards in the chats. One card was missing there: a bot's own open question. The decision of 2026-12-07 (needs-you-lists-a-bots-question-beside-its-cards) says that Android already listed it; it did not.

Two things about the passwords on these cards are the phone's own: on Android an unlock or a save goes on when its screen is left, and shows in the Vault too; and each system has its own way to keep a password out of screenshots.

## Decision

- **Both phones draw `NeedsDesk`,** on the page and in the chats: the groups and their order, each card's words, fields and buttons, the question's answers, "Approve all", and the errors, which stand on the card they are about.
- **A bot's own open question is a card** on both, answered in place. The words not sent yet are shared with the same question's card in the chat.
- **The desk sends a password and keeps none.** What is typed goes to botdot with that one tap. `NeedsSecrets` knows only that an unlock or a save is under way, and why it failed; Android has one for the whole app, the iPhone's screens each have their own. A saved secret shown with Show is forgotten when its card leaves the screen on Android, as before.
- **The desk says which card is a secret one** (`NeedsCard.secret`), and the phone guards the screen it stands on: Android with `FLAG_SECURE`, now also in a chat and on Home.
- **What only one phone can draw it adds itself** (Android's folded cards, its way to say a time): the desk never makes a card plainer.

## Alternatives

- **Adding the missing card to Android's own screen.** The rules would stay in two places, which is how it went missing.
- **One `NeedsSecrets` for each screen on Android as well.** Leaving Needs you would then lose sight of an unlock under way, which the Vault shows today.

## Consequences

- A new kind of card is written once, with its tests, and both phones have it.
- The order follows Android and the web page, so the questions now stand first on the iPhone too.
