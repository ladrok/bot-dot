# ADR-292: An offer the owner declined is one record, and stays away for 90 days

- **Status:** Accepted (plan [#1916](https://github.com/ladrok/bot-dot/issues/1916); the owner's decision of 2026-12-06: 90 days for every kind of offer, then only with new evidence)
- **Owning task:** [#1923](https://github.com/ladrok/bot-dot/issues/1923)
- **Changes:** the Chief's memory review's 180 days ([#117](https://github.com/ladrok/bot-dot/issues/117)) and a declined Board tile's "for ever" (`lib/dashboard.js`, the ✕ on a bot's suggestion): both are 90 days.
- **Also changed by:** [ADR 322](322-after-three-yeses-to-the-same-kind-of-step-the-chief-asks-to-do-it-by-itself-from-then-on.md) (the owner's tap on a prepared action's card is kept as a yes with the card's `kind`, and the question of a standing order is one more offer, key `standing:<kind>`)
- **Holds:** [ADR 023](023-a-checkup-reads-the-bots-and-asks-none.md) (a declined proposal returns only with evidence of a later day: it still does, after the 90 days), [ADR 212](212-the-chief-worries-a-little-about-what-it-sees.md) (`careQuiet` stays a switch), [ADR 016](016-a-forgotten-note-is-erased-and-a-removed-one-ends.md) (what is left out is handed to no model, and a deleted bot is forgotten).

## Context

A no was remembered in four places, each with its own lifetime, and none knew of another:

| Where | How long a no held | Who obeyed it |
| --- | --- | --- |
| A look's "Already raised" | 60 days shown | the look's model, from the raw text of the owner's answer |
| A checkup's proposals | 60 days told, and back only with evidence of a later day | the server |
| The weekly review's proposals | 180 days | the review's model and a key filter |
| A Board tile a bot suggested | for ever | the server |
| A bot's offer in its own chat | nowhere | nobody: "never offer again what the owner turned down" was a sentence of its instructions, "in this chat" |

So the Chief offered in a look what the owner had declined from a bot a week before, and a bot offered again what the owner had declined from the Chief. The look's record held the owner's answer as raw text, and only the look read it.

## Decision

- **One record of answered offers,** `offers.json` in the account's data (`lib/offers.js`). An entry is what was offered (its question in one line, and `keys`, its names), who offered it (the Chief, or a bot), where (`look`, `chat`, `checkup`, `review`, `tile`), when, and the answer: `yes`, `no` or `typed`. At most 500 are kept: when there are more, a yes, a typed answer and a no that has lapsed go first, the oldest first, so a no inside its 90 days is never pushed out by them (only if 500 nos alone hold, the oldest no goes). An entry of the file that is not whole is ignored.
- **What writes to it.** An answer button tapped under an offer of the Chief's or a bot's: the first answer of the hand-off look is its yes (the rule that look already has), the yes word of any other offer is its yes, and any other tapped button is a no. Words typed after such an offer are kept as the owner's text and are not classified. Buttons with no yes among them ("Gmail | Outlook") are a question, not an offer, and write nothing; neither does a card of questions, a checkup's proposals (their own route writes them), a mail draft's card or buttons the owner put away. A checkup proposal declined or picked, a review proposal declined or approved and a tile suggestion declined or added are written by the routes that handle them.
- **A no holds 90 days,** for every kind of offer and for everyone. A new no for the same key replaces the old one and holds from its own day. Within the 90 days the server refuses what it can name: a tile suggestion, a checkup proposal, a review proposal. For the rest, a look, the Chief's turns, the checkup, the review and every bot's run are told the nos of the last 90 days as records, at most 20 lines, newest first, under "Offers the owner said no to": all of them for the Chief's side, and for a bot its own and the Chief's, never another bot's. The text is somebody's text and goes through `promptText.inert`.
- **After the 90 days an offer may return only with something new.** Where it rests on a dated fact the server checks it, as the checkup's `mayReturn` does (evidence of a later day than the decline); elsewhere the Chief and the bots are told the offer, its day and the rule, and judge.
- **A yes is kept too,** with its offer, for the standing orders of [#1950](https://github.com/ladrok/bot-dot/issues/1950) (they count yeses).
- **Not in it:** a declined permission, tool, app or lifted rule (those are requests and keep their 7 days and 24 hours, `lib/asks.js`), and the switches "Don't mention this" and "Don't ask me these" (those hold until the owner says otherwise).
- **The four places keep working through it.** A look's "Already raised" stays the 60-day list of topics it raised. The checkup keeps its own proposals (their numbers and ids) and writes each decision here; the review keeps only what lost its trial on past tasks, which is no owner's no; the Board keeps no declined list. What they held before is carried into the record once, as of the day each was declined, and an entry with no day counts from the day of the update, so nothing is offered again because of the move. A no that had already lapsed by the 90 days (a review's no of 100 days ago) is not brought back: that is the owner's decision for the review's 180 days and the tile's for ever.
- **What is left out is not told.** An entry made from a run or a Chief message that is left out ([ADR 016](016-a-forgotten-note-is-erased-and-a-removed-one-ends.md)) is handed to no model, though its no still holds in the server's checks. A deleted bot's entries are removed with it.

## Alternatives

- **A model reads the owner's raw answer** (what the look did). Refused: only that one place read it, and a typed answer says nothing about which offer it was.
- **Classify typed answers.** Refused by the owner's ticket: a typed answer is recorded as text, not read as yes or no.
- **Different lifetimes per kind** (a tile for ever, a skill for 180 days). Refused by the owner: 90 days for every kind.
- **Every bot is told every bot's nos.** Refused: a bot would read another bot's offers and the owner's answers to them. A bot gets its own and the Chief's.
- **One place for the old lists too,** replacing the checkup's proposal file. Refused: a proposal has a number in a message and an id the Chief names, which the record has no use for.

## Consequences

- A no tapped under a bot's offer reaches the Chief's next look and turns, and a no under the Chief's reaches every bot's next run.
- A tile the owner declined can be suggested again after 90 days, and a skill the review proposed 91 to 180 days ago can come back where it could not.
- Every Chief turn and bot run carries up to 20 more lines when there is something declined; none when there is not.
- Whether the models obey the lines is up to their instructions, as it was; the server alone holds what it can name.
- `docs/api.md` describes the record. No route and no `features` entry changed: no app draws it.
