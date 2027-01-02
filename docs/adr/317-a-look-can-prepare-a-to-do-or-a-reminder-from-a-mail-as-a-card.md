# ADR-317: A look can prepare a to-do or a reminder from a mail as a card

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#1943](https://github.com/ladrok/bot-dot/issues/1943), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Builds on:** [ADR 291](291-the-tap-on-a-prepared-action-card-is-the-ok-for-exactly-what-the-card-shows.md) (the tap on a prepared action's card is the OK for exactly what the card shows) and [ADR 308](308-a-look-can-prepare-the-answer-to-an-invitation-as-a-card.md) (the card as data the server hands out, and the look's own read as the source of what a card may act on; this is the third kind)
- **Keeps:** [ADR 070](070-a-look-reads-the-owners-mail-and-calendar-read-only.md) and [ADR 006](006-a-look-is-its-own-read-only-chief-session.md) (a look writes nothing: the owner's tap does), [ADR 004](004-pieces-as-restricted-shape-lists.md) (nothing a bot, the Chief or a mail writes is trusted as markup: the card's lines are drawn as text), [ADR 249](249-reminders-need-no-card.md) (a reminder the owner asks for needs no card; here the card is the offer)

## Context

A look reads "please send the signed contract by Friday" in the owner's mail and can only say so. The owner then has to tell the Chief to add it, or remember it. The Chief could have it ready: a to-do in the project the mail is about, or, when the mail is about no project, a reminder for the day it names. botdot has no to-do outside a project, and a reminder is a time and a text in a chat (`lib/chief.js`). Both are botdot's own state: adding one reaches no connected app and no one else, which is why the plan (#1916) marks this action as one that may later become a standing order (#1950).

What the card acts on comes from two places the owner cannot see at the tap: a mail anyone could have written, and a model that read it. ADR 308 solved the first by making the card from what the look's own read returned; the same holds here, and the second is solved by the card showing every word that is added.

## Decision

- **A new kind, `todo`**, on the list the server holds (`KINDS` in `lib/prepared-actions.js`). Its contents are `{ text, day, project: { id, name } | null, mail: { app, id, from, subject, url } }`, kept in `prepared-actions.json` as the others' are. Only a **plain look's** message has one, and only a message with no mail draft and no invitation card (one prepared action to a message).
- **The look ends its message with one block**, `[[todo]]` with `Text:`, `Day:` (year-month-day, only when the mail names one), `Project:` (only when the mail is about one of the owner's projects) and `Mail:` (the id the app returned). The **words, the day and the project are the block's**: they are what the owner approves, and the card shows all of them. The sender, the subject and the web address are **not the block's**: they are what the look's read returned.
- **The mail must be one the look's own mail read returned.** As the invitations are (ADR 308), the server notes, under the look's session token, every message in the answer of each Gmail or Outlook read the look makes (`lib/mail-todos.js`, in the connectors route), and hands the list back when the look ends. An id not on it is refused, and so is an id two apps handed. Gmail's answer is read as `messages` or one message with `messageId`, `sender` and `subject`; Outlook's as `value` with `from` and `subject` (an event has a `start` and is no mail). A read in another shape hands the look nothing, so such a look gets no card.
- **With a project, the card adds a to-do to it; without one, it sets a reminder.** The project must be **one of the owner's running projects** (`runningNamed` in `lib/project-manager.js`: not archived, and started: its phase is `running`); any other name leaves the message as its text alone, and the tap checks it again, since a project can stop running between the card and the tap (the card then fails, saying so, and can be tapped again). A block with no project **needs a day**: a reminder has nothing to say when it goes off without one, and the server does not invent one. A day that is not a day or is already over leaves no card.
- **What the tap does** is botdot's own, with no model and no connected app (`performTodo`): the to-do is added with the project's own `addTodo`, with its day, said to be **added by the Chief** (`by: chief`) and given to no bot, so it starts nothing and is the owner's to do; the reminder is set with the Chief's own `addReminder`, in the chat the card is in, for **nine in the morning of that day in the owner's time zone**, or five minutes after the tap when that has already passed on the same day (a card tapped late on the day itself). A day that has passed by the tap fails the card, with words, and nothing is added.
- **The card shows what the tap does:** the words, the day (`Due …` or `Remind me on …`), where it goes (`To-do in <project>` or `A reminder in this chat`), the mail it comes from (`From <sender>: <subject>`) and the mail's web address. Gmail's is made from the message id (`https://mail.google.com/mail/u/0/#all/<id>`); Outlook's is the `webLink` the app returned, kept only when it is an https address on one of Microsoft's own hosts. Its buttons are **Add** and **Not now**.
- **The card is data the server hands out** (ADR 308's `prepared.card`, announced by `prepared-cards`): the web page and the Android app draw it without a line of code for this kind, so neither changed. The address is a line of text: it is not made a link in this change (see Alternatives).
- **The tap** is ADR 291's route with `add` or `no` for this kind (each kind refuses the others' answers). It ends `sent` (the card says "Added", or "Reminder set"), `failed` (nothing was added: why, and the card can be tapped again), or `unknown` only when botdot stopped while it was adding. A second tap, here or in another app, adds nothing more. The Chief is told with its next turn in that chat how it ended, once, and that it is not to add it again itself.
- **It may become a standing order** (#1950): it reaches no one. This change does not make it one.

## Not verified

- That the Gmail link `…/mail/u/0/#all/<id>` opens the mail for every owner: it assumes the first signed-in Google account, and the message id (not the thread's) in the address. It is the address Gmail itself uses for a message; the owner checks it on a real mailbox before this merges.
- The shape of each answer from Composio (its pages describe it only as `data`): Gmail's `GMAIL_FETCH_EMAILS` and its single-message and thread reads, and Outlook's message list, are read as the apps' own APIs give them. A read that holds mails in another shape hands the look none.

## Alternatives

- **The server reads the mail itself and hands the look the facts.** Rejected for the reason in ADR 308: the look already reads the mail, in its own words, for what else it says.
- **Take the sender and subject from the block.** Simpler, but then a model's account of a mail anyone can write would be the card's proof of where the to-do comes from. The card is the owner's only check, so it shows what the app returned.
- **Without a project, ask which project, or set a reminder for "tomorrow".** Rejected: a block says one or the other. The look is told a reminder needs a day, and a card that invented a day would show the owner something the mail did not say.
- **A reminder with no day goes into the Chief's notes.** Rejected for this change: a note with a date is #1920's, and a card whose tap does something other than what its title says is the opposite of ADR 291.
- **Make the web address a link.** Wanted, but the card's lines are plain text on both apps (ADR 308), and a link needs a typed card line (a `url` the apps open) on both of them and on iOS. Left for a change that does it for every kind.
- **An Add that goes through the Chief (`add_project_todo`).** Rejected: no model between the tap and the action is ADR 291's rule, and the project's own `addTodo` is the same code the Chief's tool reaches.

## Consequences

- One tap puts the thing a mail asks of the owner where they will see it again; an app without `prepared-cards` shows the look's text and no buttons, and the owner tells the Chief as before.
- `lib/look.js` gains one rule in the plain look's prompt, one block parsed beside the invitation's, and a pass-through to the post; the rest is in `lib/mail-todos.js`, `lib/prepared-actions.js`, the connectors route and `lib/chief.js`.
- A running project gains to-dos that say they were added by the Chief, and a chat gains a reminder, only after the owner's tap.
- `SECURITY.md` says that the tap on this card is the OK for it.
