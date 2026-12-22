# ADR-376: Home's state is decided once, in common code

- **Status:** Accepted (2026-12-21)
- **Owning task:** [#2517](https://github.com/ladrok/bot-dot/issues/2517) (with its fix 5, the open chat's row on the iPad)
- **Builds on:** [ADR 242](242-the-ios-app-is-native-swiftui-on-the-android-apps-shared-kotlin-data-layer.md)

## Context

What Home shows (its rows and their lines, what waits and how much, where a tap leads, "Waiting on me", the catch-up line) was put together twice from the same shared rules: in `HomeState`, which lived in the shared module's iOS part (`HomeStore.ios.kt`), and in Android's `HomeScreen.kt` and `HomeMain.kt`. The two differed: with "Waiting on me" on, Android kept the row of the chat that is open, and the iPad let it go from under the owner's finger once the chat was read.

## Decision

- **`HomeState` is common code** (`HomeState.kt`), made from the `Store` and from what the phone keeps (`HomeKept`: folded categories, "Waiting on me", the tab, the catch-up line) by `homeStates`, one flow. `homeNow` gives the first frame without waiting for it.
- **The open chat is an argument** (`sections(open)`, `nothingWaits(open)`), since only a screen with the list beside a chat has one.
- **When a visit starts and ends is common too** (`CatchUpVisit`): each phone says that it came to the front or that the owner opened something.
- **`HomeStore.ios.kt` only builds** what Swift can't: the stores, and the watching of flows.

## Alternatives

- **Android on the iOS store.** It holds Swift's callbacks and lifetimes, which Compose has its own ways for.
- **Fixing the iPad alone.** The next difference would come the same way.

## Consequences

- A row, a count or a tap target changes in one place and is tested without a phone (`HomeStateTest`).
- `HomeState` is computed whole when any part changes; its costly parts are lazy, as they were on the iPhone.
