# ADR-327: A form in the reply of a run the Chief started is for the owner

- **Status:** Accepted (by the owner, 2027-01-02)
- **Owning task:** [#2082](https://github.com/ladrok/bot-dot/issues/2082)
- **Amends:** [ADR 218](218-in-a-chat-the-owner-reads-a-bot-asks-the-owner-itself.md) (outside the chat nothing changes: the Chief puts a Chief-started bot's question to the owner), for a form only; [ADR 265](265-an-answer-view-sends-the-owners-input-back-as-one-plain-message.md) (a view between bots cannot be sent) by making this reply not one between bots

## Context

On 7 Dec 2026, in the project "Learn Dutch / Flemish Language", the Chief of Staff gave Flemish Tutor the project's first step: a placement test for the owner. The test was the Tutor's whole reply. A run the Chief started has its reply handed to the Chief (`<bot-reply>`, told "tell the user the result in a few lines"), and the apps fold such a reply in the bot's chat to the line "Replied to Alfred". So the owner, who went to the Tutor's chat to take the test, found a folded line; the Chief had shortened the test away; the Tutor, never told where its reply went, believed the test had reached the owner ("the test went to you, paste your answers here"). The owner asked "Where is the test?".

ADR 218 and 265 already say who asks the owner where: a bot asks in a chat the owner reads, and a view can be sent only from the newest message of a chat, not one between bots. A run the Chief started is the case they leave to the Chief, which works for buttons and a card (`askedChief`: the Chief gets the questions as text and asks them itself), but a test or a questionnaire is not a question that a Chief can put in a line: it is a form to fill in.

## Decision

- **A reply of a run the Chief started that holds a form addresses the owner** (`notificationAudience: "owner"`, read by `audience` in `lib/read.js`, from the reply itself: a view with an input, a `quiz` or a `poll`, `lib/answer-form.js`). The apps then draw it as a reply, not folded, so it is the newest message of the bot's chat and the form's one Send answers it (ADR 265); it is new and notifies like the owner's own. It asks nothing in the list (`asks` stays for buttons and cards, which a Chief-started run still never has): the form is the question.
- **The bot is told where its reply goes** (`kitUiChiefNote`): to the Chief, shown as a folded line, and that a test or a questionnaire is a form it draws, which stays open in its chat.
- **The Chief is told the form waits in the bot's chat** and not to copy it into its reply (`report` in `lib/chief.js`).
- Words and a chart stay between the Chief and the bot as before; a failed run's form addresses nobody.

## Alternatives

- **The Chief draws the form itself in its own reply.** Rejected: the Chief would copy a test it did not write, a long reply shortened by the Chief is how this broke, and the owner's send would go to the Chief, which would have to carry it back to the bot.
- **Draw every reply of a Chief-started run open in the bot's chat.** Rejected: the fold is the design (ADR 218): the owner reads what the Chief tells them, not each message between.
- **Only wording: tell the bot to paste the test into its message to the Chief.** Rejected: the Chief shortens it again.

## Consequences

- The owner may be told twice that the form waits: the Chief's message and the bot's new dot. Both say where it is.
- A form the Chief never read as a question is answered by the owner straight to the bot, as an owner's message in its chat.
- A server change only (`lib/read.js`, two notes); both apps draw `notificationAudience` as before.
