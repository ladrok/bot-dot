# ADR-288: A typed answer to the Chief's own question is the owner's word

- **Status:** Accepted (plan [#1916](https://github.com/ladrok/bot-dot/issues/1916))
- **Owning task:** [#1919](https://github.com/ladrok/bot-dot/issues/1919)
- **Changes:** [ADR 017](017-the-chief-files-a-note-with-a-bot-in-the-owners-turns.md), for a marked question only: "An answer to a look's message is never the owner's word" no longer holds when the message is a question of the Chief's own and the owner typed the answer
- **Holds:** [ADR 278](278-a-note-is-the-owners-only-when-it-holds-the-owners-own-words.md) (what counts as the owner's words, `found` in `lib/owner-quote.js`) and [ADR 015](015-the-server-records-who-said-a-note.md)

## Context

An unasked message of the Chief's is quoted into the owner's next turn in that chat, and ADR 017 counts that turn as one that has read a look: a look reads the bots' runs, the web and the mail, so its message may carry what an outsider wrote. Every note the Chief saves in that turn is `outside`, loses its pin first and may be changed by any bot ([ADR 015](015-the-server-records-who-said-a-note.md)).

That is right for what a look found, and wrong for a question the Chief asks to learn about the owner ("Who is Anna to you?"). The owner's answer, typed, is the best source a note can have, yet "Anna is my co-founder" is saved at the lowest trust. The plan to make botdot proactive ([#1916](https://github.com/ladrok/bot-dot/issues/1916)) has the Chief ask the owner questions ([#1939](https://github.com/ladrok/bot-dot/issues/1939), [#1940](https://github.com/ladrok/bot-dot/issues/1940)) and rests on such answers counting.

On 2026-12-06 the owner decided: typed answers count, taps do not.

## Decision

- **An unasked message can be marked `asks`: a question of the Chief's own.** The mark lives on the message in the chat file and is sent with it (`GET /api/chief/chats/:chatId`). `postUnasked` sets it only when its caller passes `asks: true`; this decision builds no caller. [#1939](https://github.com/ladrok/bot-dot/issues/1939) and [#1940](https://github.com/ladrok/bot-dot/issues/1940) set it; no look, no model and no message of the owner does.
- **The turn that answers a marked question starts with `look` unread.** A turn's `read` gets `look` from an unasked message in its prompt only when that message is not marked; a marked one adds nothing. When a marked question and an unmarked unasked message stand unread together, the turn reads the look's message as before.
- **A note of that turn is the owner's** by ADR 278's rule, unchanged: the quote is found in what the owner typed (whole words in order, two meaningful words at least), and the Chief saved the note before the turn read anything else. After it read a run, a file or the web the note is `outside`, as today.
- **A tap is not typing.** What of the owner's message belongs to the owner is decided by one function, `typedOf` in `lib/choices.js`, against the marked question:
  - a message that equals one of its answer buttons (`choices`, or any choice of a card's questions) is the Chief's text, compared as ADR 278 compares: case, spacing, quote marks and end punctuation ignored;
  - a card's answer, as the apps send it (each question, then "→" and the answer), counts for what stands after "→" only: the question is the Chief's words, and an answer that equals a choice of that question is a tap. "–", the card's mark for an empty box, is no answer;
  - everything else, in the owner's message, is typed.
  What is not typed is left out of what a quote is looked for in, in that turn and in every later turn of the chat (`standing` in `lib/chief.js` works it out again from the chat, so the message carries no new field). A note is the Chief's conclusion (`bot`) whenever its quote is found in no typed text. The tool's answer says it was a tap only when the quote is found in the text of a tap (`taps`, which `standing` hands to the route: the tapped message, or the tapped choices of a card, from every message of the chat), not for every `bot` note of a turn that held a tap: a paraphrase, the Chief's own question or a one-word quote is told as "not quoted" (or "two words or more"). For a tap it says: "the user answered by tapping one of your answer buttons: that text is yours, not something they typed". A typed answer of a single meaningful word is `bot` by ADR 278's minimum of two words, and the answer says that a quote of one word is not enough.
- **Any other unasked message stays as ADR 017 has it:** `outside`. So do a look's, a page's keeping run's, a job's and a checkup's messages.
- **The Chief is told** in its standing instructions that an answer typed to a question of its own is the user's word, saved first and quoted, and a tap on its button is not.

## Alternatives

- **The model says the answer was typed.** The model reads what the Chief wrote and could be steered by it; a comparison the server makes against the owner's own message cannot.
- **Every answer to a marked question is the owner's, taps included.** Rejected by the owner: a button is the Chief's text, and a note from it would put the Chief's words in the owner's mouth, which ADR 278 exists to prevent.
- **A tap marks the owner's message in the chat (`tapped: true`).** One more field on every app's message for what the server can work out from the chat; rejected for a function that reads the question and the answer.
- **Clear `look` for every unasked message the owner answers by typing.** A look's message may carry a mail's or a page's text and the owner's "yes, and remember that I like those" would then save it as theirs; the mark exists to keep that out.

## Consequences

- **Nothing changes for the owner until #1939 or #1940 ships.** No caller sets `asks` yet; a message written by an older version has none and is a look's.
- **A tap loses its note's trust, not its note.** The Chief keeps the answer as its conclusion (`bot`); the owner types it, or says it again, for it to be theirs.
- **A tap on a card's button that the owner then edits** is the owner's typing: only an answer that equals a choice is a tap.
- **A typed answer that holds a fact an outsider planted** is still the owner's: the owner typed it. The mark is the Chief's alone, so the question is its own and carries no outside text by construction (#1939 and #1940 write it from what the owner said and the Chief's own plan, not from the mail).
- **The marked question is still quoted into the turn** with the Chief's other unasked messages, so the Chief reads what it asked. It is the Chief's own words, not the owner's: its words are never found in what the owner typed.
