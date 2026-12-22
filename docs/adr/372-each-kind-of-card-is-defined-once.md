# ADR-372: Each kind of card is defined once

- **Status:** Accepted (2026-12-21).
- **Owning task:** [#2514](https://github.com/ladrok/bot-dot/issues/2514).
- **Builds on:** [ADR 009](009-the-botdot-server-carries-on-after-an-ok.md), [ADR 056](056-what-one-run-waits-on-is-one-card.md), [ADR 108](108-the-interface-speaks-english-or-polish-from-one-dictionary-the-server-hands-out.md).

## Context

Needs you has 16 kinds of card. What one says, whether its yes may be given from a notification, whether it rings at once, and what its yes and its no do were spread over chains of `kind ===` in `lib/asks.js`, `lib/routes/asks.js`, `lib/routes/shared.js`, `lib/withdraw-cards.js` and `server.js`. A kind missing from one chain fell through to its last branch, and in the route of the answer that last branch installed a skill.

## Decision

- **One entry per kind, in `lib/cards/`,** says everything that is that kind's own. `lib/cards/index.js` documents the fields and has the table; the entries stand in files by what they are about.
- **Storing, joining, batching and carrying on ask the entry** (`lib/asks.js`). Three rules there still name a kind, because they are about its history or about who proposed it: the first start after ADR 268 tidies old bot changes, a bot's own change of its instructions counts as proposed, and a tool the Chief asked for starts no turn of the Chief's (`lib/routes/shared.js`).
- **An unknown kind fails.** `add` throws. A card of an unknown kind that is in the file already, left by a newer version, stays listed, with only the fields every card has (what else it holds may be a secret this botdot doesn't know to hide); its yes is refused with 409 and does nothing, and its no removes it.
- The stored form, the API and every text are as they were.

## Alternatives

- **A class per kind.** The entries hold no state, and most fields are one line. A table reads side by side.
- **Drop a card of an unknown kind when the file is read.** The owner would lose a request without seeing it, for good when they go back to the newer version.

## Consequences

- A new kind is one entry. `test/card-kinds.test.js` walks the table, in every language.
- Which kinds may be allowed from a notification is read from their entries, not from one long condition.
