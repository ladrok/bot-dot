# ADR-291: The tap on a prepared-action card is the OK for exactly what the card shows

- **Status:** Proposed (the owner accepts it on merge)
- **Owning task:** [#1922](https://github.com/ladrok/bot-dot/issues/1922), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Changes:** [ADR 074](074-the-chief-drafts-replies-the-owner-owes-and-a-gmail-draft-needs-no-card.md) ("Send without a card after the owner tapped Send" was rejected; the owner chose it on 2026-12-06), [ADR 047](047-the-chief-uses-connected-apps-in-the-owners-turns-and-every-write-waits-for-an-ok.md) (every write of the Chief's waits for an OK: here the tap on the card is that OK)
- **Keeps:** [ADR 070](070-a-look-reads-the-owners-mail-and-calendar-read-only.md) and [ADR 006](006-a-look-is-its-own-read-only-chief-session.md) (a look writes nothing: the owner's tap does), [ADR 004](004-pieces-as-restricted-shape-lists.md) (nothing a bot or the Chief writes is trusted as markup: a card's lines are drawn as text)

## Context

A look can arrive with one finished piece of work: a draft of a reply the owner owes, on a card with Send now and Not now (#422). Send now was sent as a chat message. That started a turn of the Chief, whose model made the draft in Gmail and asked to send it, and the send waited on a second card, "Allow once". The owner approved twice, and between the two a model wrote the send again from the text. ADR 074 chose the second card when the choice was put to the owner; on 2026-12-06 the owner chose the other way: the tap is the OK, for exactly what the card shows.

The card is also the owner's only check. A look's draft is written after it read the owner's mail, which anyone may have written, so what the card shows must be everything that goes, and nothing may go that it does not show.

## Decision

- **A prepared action** is something finished that waits for a tap on a card. It has a **kind**, a few **lines** its card shows, and the **contents** the server keeps. A kind is on a list the server holds (`KINDS` in `lib/prepared-actions.js`); the mail draft is the first. A card of a kind an app does not know is shown as its text. This ticket builds the shape and the one kind; the other kinds the plan names (#1942, #1943, #1944) take the same route.
- **The server keeps the action with the card.** When a reply with a `[[draft]]` block ends in a turn the owner started, or a plain look (the look the prompt tells to write one, ADR 074) posts one, the server works out the contents from the card's own fields (recipients, subject, text, file) and keeps them in `prepared-actions.json`, never changed after; the message gets `prepared: { id, kind, state, lines }`. If the server could not send exactly what the card shows, it keeps nothing and the card keeps the old way (ADR 074's): a To line that is not only addresses (`Name <address>` or an address, separated by commas, at most 10; an address in a name is refused, so is a character that reorders or hides what is shown), a subject of more than one line, a mail with no text and no file, a file that is not one of that chat's, more than one file (Gmail's send action takes one).
- **The tap has a route of its own**, `POST /api/chief/chats/:chatId/messages/:index/prepared` with `yes` or `no`. On yes the server sends that mail through the owner's connected Gmail (`GMAIL_SEND_EMAIL`) and nothing else, with a permission made for that one call: it is used by the first call, is for that app and that action, and is refused if Composio's description of the action has lost a field the arguments use. No model runs between the tap and the send, and no card is raised. On no, nothing is sent and the card is put away.
- **The card says how it ended**, in its `state`: `sending`, `sent`, or `failed` with the words for why (Gmail signed out, busy, not reached, a file gone, or only that it could not send), in the account's language. A failed one can be tapped again. The server marks it `sending` before it awaits anything, so two taps at the same moment, or one in another app, send one mail; a second tap finds it taken (`409`). A send that was going when botdot stopped is shown as failed, with the words that it is not known whether it went, because a retry then may send it twice and the owner decides.
- **The Chief is told with its next turn** in that chat, once, how it ended (sent, failed with why, or put away), so it neither sends it again nor asks. A message that is a card's own words ("Send now", "Not now") typed after the server sent or put it away is only words.
- **Only these two get it**: a plain look's draft (`unsaved`) and a draft the Chief wrote in a turn the owner started. A draft in any other message of botdot's (a brief, a hand-off or the get-to-know-me look, which are not told to write one; a late result of a bot, a carry-on after an OK, an answered card) is a card as before, with the Chief's buttons and no prepared action: text the owner did not write has no one-tap send.
- **An app that does not know the route keeps today's way.** Its Send now is a chat message, `answered` reads it as the tap on the draft, the Chief makes the draft and asks to send it on its own card, as in ADR 074; the card is then `handed` to the Chief, so no other app's tap sends it a second time. Its "Not now" typed only keeps the draft, as before (`draft.state` `kept`, the action unchanged), because the kept card of such an app still has Send now: that, typed later, is handed the same way, and a newer app's tap on the kept card sends it itself. The server announces `prepared-actions` in `features`; an app that sees it taps the route.
- **Every change of the card says `chief_edited` on the feed**, so the other apps read the chat again: Not now puts the card away in every app.

## Alternatives

- **Keep the second card ("Allow once").** The owner has decided against it: two approvals for one decision, and a model writing the send between them.
- **A grant bound to a Chief turn started for the tap** (`openChief({ grants })`, the late yes of ADR 047). It would keep every existing path but still runs a model between the tap and the send, which is the thing to remove, and the model could change the mail.
- **Send the Gmail draft the Chief made (`GMAIL_SEND_DRAFT`).** The server does not know the draft's id, and a draft in a mailbox can differ from the card. Sending the card's own contents is the only way nothing goes that it does not show. A copy in the mailbox's Drafts may stay; the Chief is told so.
- **Keep the contents only on the message.** A chat is rewritten by many paths; a separate file, written once and read at the tap, is what "the contents the server keeps" means.
- **Thread the reply** (`GMAIL_REPLY_TO_THREAD`). The card does not show a thread, the server does not know it, and a look's draft is written from a read that may not name it. The mail goes with the card's subject (`Re: …`) as a new message; Gmail may not put it in the thread. A thread is a follow-up.

## Consequences

- One tap sends the mail on a new app; nothing about the second card, the Chief's turn or the wait remains for it. An app without the feature still gets both.
- The look still writes nothing: the draft is text in a message until the owner's tap, and the send is the owner's.
- The server holds a new file, `prepared-actions.json` (the contents of each card not yet gone: removed with its chat, and after 90 days).
- A draft the Chief had already made in Gmail's Drafts stays there after the server sends the card's own copy.
- A mail with two or more files, or an address the server cannot read in a To line, keeps the old way until a kind is built for it.
- `SECURITY.md` says that the tap on this card is the OK for it.
