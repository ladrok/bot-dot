# ADR-290: The "Remember these" card saves what the meet look read as notes from the mail

- **Status:** Accepted (plan [#1916](https://github.com/ladrok/bot-dot/issues/1916))
- **Owning task:** [#1921](https://github.com/ladrok/bot-dot/issues/1921)
- **Changes:** [ADR 017](017-the-chief-files-a-note-with-a-bot-in-the-owners-turns.md), for this one card: "A turn botdot started cannot save what it learned" no longer leaves the owner without a way to keep it: their tap on a card saves it
- **Holds:** [ADR 059](059-a-note-is-saved-without-an-ok.md) (an added note needs no OK; the tap is the owner choosing), [ADR 015](015-the-server-records-who-said-a-note.md) and [ADR 278](278-a-note-is-the-owners-only-when-it-holds-the-owners-own-words.md) (these notes are never the owner's words), [ADR 014](014-botdots-memory-is-the-only-memory-a-bot-keeps.md) (a fact is drawn as text, never as markup), [ADR 070](070-a-look-reads-the-owners-mail-and-calendar-read-only.md) (a look only reads)

## Context

Once, after the owner's mail or calendar is first connected, the Chief reads 30 days of it and writes what it learned: the people, projects and commitments that come back most (the meet look, [#416](https://github.com/ladrok/bot-dot/issues/416)). That is the best picture of the owner botdot ever gets, and it is kept nowhere but in a chat message. A look has no tool that saves a note, and a turn botdot started may not save what it learned ([ADR 017](017-the-chief-files-a-note-with-a-bot-in-the-owners-turns.md)): its reasons stand, since a look reads mail and the web, and a sentence an outsider planted must not become a note on its own. So the next day no bot knows any of it.

The plan to make botdot proactive ([#1916](https://github.com/ladrok/bot-dot/issues/1916)) needs that picture to be remembered. On 2026-12-06 the owner decided: one card, one tap; the notes are marked as read from the owner's mail, not as something the owner said; a line can be struck before saving.

## Decision

- **The meet look may end its message with one block of facts:** `[[facts]]`, up to 8 lines, one fact each, at most 200 characters, `[[/facts]]`. Only the meet look's: another look's block stays text. botdot takes the last block off the text (`lib/facts-card.js`, `split`: a bullet or a number before a line is dropped, blank lines and repeats too, longer lines are cut, more than 8 lines are cut) and keeps it on the message as `facts: { lines, state: "open" }`. A block with no fact makes no card. The message keeps its own `choices`, the answers to its three proposals, which stand under the card.
- **The apps draw the block as a card** under the message, above its answer buttons: a title ("From your mail"), each fact a line the owner can strike out, **Remember these** and **Not now**. Remember these is off while every line is struck. A fact is drawn as text ([ADR 014](014-botdots-memory-is-the-only-memory-a-bot-keeps.md)). An app that does not know the card shows the message without it: the server announces it in `features` as `facts-card`, and an app draws no card without it.
- **Each button is a call to a route of its own,** `POST /api/chief/chats/:chatId/messages/:index/facts`, the owner's alone (the Chief's tools are refused):
  - `{ action: "remember", keep: [places of the lines kept, from 0] }` saves each kept line as a shared note with **no model and no turn**. The Chief is not run; it is told what the owner did with the card in its next turn (as it is told of a mail draft's answer).
  - `{ action: "dismiss" }` is Not now: the card is put away, nothing is saved.
  - It is refused (`400`) for a message with no such block, for `keep` that is empty or names a line the card does not have (or is no whole number), and for an action it does not know; `409` for Remember these on a card that was put away.
- **What a saved line is:** a note of the shared memory (in every bot's reach), source `outside`, topic "from your mail", pinned, written by `chief`. `outside` says what ADR 015 says of anything read in a mail: not the owner's word, never `owner`, so it is unpinned before an owner's note when a pinned set is full, and any bot may change it ([ADR 278](278-a-note-is-the-owners-only-when-it-holds-the-owners-own-words.md) holds: the tap does not turn a fact into something the owner said). The topic is the same English words in every language, the key of these notes and no sentence for the owner, as `outside` is. No OK waits for it ([ADR 059](059-a-note-is-saved-without-an-ok.md)): the owner's tap, on the lines they kept, is the choice.
- **A fact is saved once.** A line that is a note of the shared memory already (the same words, whatever the capitals, the spacing and the full stop, under any topic) is not saved again. The card is answered once: it keeps `state: "saved"`, the places `kept`, `saved` (the notes this made) and `already` (the lines that were notes); a second tap, here or on another app, saves nothing more and answers with the card as it is (`again: true`). A card that was answered stays as it was when Not now arrives late. The server writes the answer on the message in the chat file, so a reload and every other app agree.
- **The card says how many were saved** ("Remembered 3 notes", or "These were notes already" when none was new). A card put away has `state: "dismissed"` and is not drawn.
- **The audit log** has a line `memory.remembered` (actor `owner`, the ids of the notes), as for any change of memory, with no text.

## Alternatives

- **The look saves them itself.** A look has no tool that saves and ADR 017 keeps it so: it reads mail and the web, and a note nobody chose is how a planted sentence gets into every bot's prompt.
- **The tap is a message to the Chief, which saves them in its turn.** That is a model call for what is a list of lines, a turn the owner started with a mail's text read ([ADR 017](017-the-chief-files-a-note-with-a-bot-in-the-owners-turns.md)) so the Chief may not even save them as it should, and the owner would wait for it.
- **One route with a flag for "Not now" (`keep: []`).** An empty tap and Not now are different things, and an empty `keep` is how a bug in an app shows; two actions are plain to read.
- **Save the lines as the owner's.** Rejected by the owner: a mail is not their word, and [ADR 278](278-a-note-is-the-owners-only-when-it-holds-the-owners-own-words.md) exists to keep it so.
- **A card for every look.** Only the meet look reads 30 days to get to know the owner, and a card on every look's message would ask for a decision with no need.

## Consequences

- **A tap saves what a look read, and the owner reads it first:** at most eight lines, each of which they can strike, each saved as outside content that no bot takes for the owner's word.
- **A fact the owner struck is not saved,** and the look is not run again (the meet look runs once): the owner says it to the Chief in a message if they want it later.
- **The pinned set may lose older notes.** Eight pinned notes of the shared memory can push out the oldest outside or bot notes that were pinned ([ADR 015](015-the-server-records-who-said-a-note.md), `makeRoom`); the owner's own are never touched.
- **A later forget** of such a note erases the note; the look's message, which holds the lines, is still in the chat the memory index reads, so a forget that must also leave that message out names the chat (the Chief's forget names replies as well).
- **Old apps** show the message with no card, and its own buttons for its proposals as before. An old server sends no `facts`.
