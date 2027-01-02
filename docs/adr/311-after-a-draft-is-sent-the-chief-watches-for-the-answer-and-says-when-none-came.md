# ADR-311: After a draft is sent, the Chief watches for the answer and says when none came

- **Status:** Accepted (by the owner's merge, 2026-12-07)
- **Owning task:** [#1945](https://github.com/ladrok/bot-dot/issues/1945), part of [#1916](https://github.com/ladrok/bot-dot/issues/1916)
- **Changes:** [ADR 248](248-a-bot-that-waits-watches-and-botdot-wakes-it.md) (a watch botdot sets by itself, on the Chief's behalf and without a model, with a limit of its own, that is quiet when the thing happens and ends in an item, not a check) and [ADR 175](175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) (a new kind of noticed item, `noreply`)
- **Keeps:** [ADR 291](291-the-tap-on-a-prepared-action-card-is-the-ok-for-exactly-what-the-card-shows.md) (the tap on the card is the owner's OK and the mail goes as the card showed it), [ADR 006](006-a-look-is-its-own-read-only-chief-session.md) and [ADR 070](070-a-look-reads-the-owners-mail-and-calendar-read-only.md) (a look writes nothing: a nudge is offered, and the owner's answer starts the work), [ADR 212](212-the-chief-worries-a-little-about-what-it-sees.md) (the look is the only voice that writes first, within the day's limit)

## Context

The owner taps Send now on a reply the Chief drafted (ADR 291), and that is the end of it: whether the other side ever answered is the owner's to remember. The Chief has watches (ADR 248) and noticed items (ADR 175) and uses neither here. A watch the Chief sets itself ends as a check of weight 3, which starts a look at once (ADR 175, P3): right for a promise the Chief made, wrong for an answer that came, which the owner sees in their mail.

## Decision

- **A mail the owner's tap sent is watched for its answer.** When the server sends a prepared mail (ADR 291, the `sent` state), it sets a watch for the Chief, with no model and without waiting for it: a mail in the owner's Gmail from the first recipient's address, with that subject, for 3 days, read every 15 minutes. The subject is watched without its "Re:" and "Fwd:" and, when it holds a bracket, a quote or a colon (`()"{}:`), which Gmail's search would read as its own, the sender alone is watched. The watch reads the Gmail account the mail went from, as the card chose it (ADR 221). A mail the Chief sent by the old way (an app without the tap's route, ADR 291) is not watched: the server did not send it.
- **An answer ends the watch quietly.** Nothing is told to anyone and no look starts: the owner sees the answer in their mail, and a new mail is noticed as every mail is (ADR 293). So does a watch that could not be read six times in a row: botdot does not say an answer is missing that it could not look for. Stopping the chip ends it and makes no item.
- **3 days without an answer is an item of kind `noreply`**, weight 2 (`lib/no-reply.js`, `lib/attention.js`): "No answer from Anna to 'Contract' since Tuesday 2026-12-01". It starts no look and is asked of no one: a name and a subject are in it, so none goes to Jev (ADR 082), as the people of an `ended` meeting do not (ADR 294). The next plain look is told it, as a record, and may offer exactly one step as the last answers: `[[choices: Yes, draft a nudge | No]]`, the yes first and the no last, then one more last line `[[noreply: ref]]`, which is not shown (`look.js` `NOREPLY_RULE`). Only when nothing more pressing needs the room; otherwise it waits. The owner's yes starts a turn that drafts the nudge, which is then a prepared action like any draft (ADR 291). The offer is recorded as every offer is, so a no holds 90 days (ADR 292).
- **It leaves the agenda when its words are of no more use.** Its list is its own (`no-reply.json`), as what bots handed the Chief is (ADR 296): the agenda closes every item the scan no longer finds. It is gone when a look that posted said it (its `[[noreply: ref]]`), and 7 days after the 3 are over. The name and the subject are the owner's mail's and are kept no longer than that.
- **`noreply` learns as every kind does** (ADR 175, P6): a look that said one is recorded as noticed for `noreply`, and a kind the owner leaves unanswered is no longer told to a look. It goes to a plain look only, which has the rule that says it, not to a brief, a close of the day, a hand-off, a get-to-know-me look, a prep or a week look.
- **A limit of its own.** At most 10 such watches at once, beside the 10 a Chief may set: neither takes from the other. An eleventh makes the oldest give way, with no item for it; the same mail sent again (the same address and subject) replaces its earlier watch.
- **Each is a chip** at the end of the Chief's chat, with its name ("Answer from Anna"), its deadline and a button that stops it, as every watch is. The chips of the Chief's watches, which were listed only by its tools and `GET /api/chief/watches`, are now drawn on the web page under its chat; the view of a watch has `auto: "noreply"` for these.
- **Gmail only**: the mail watch reads Gmail, as the prepared mail sends through it.

## Alternatives

- **Let the Chief set the watch** (the `watch` tool, in its next turn). It would need a model, and the Chief is told with the owner's next message, which may be days away. The server knows at the tap what was sent and to whom.
- **A watch whose end is a check** (what the Chief's own watch does). A check has weight 3 and starts a look at once: wanted for a promise, not for an answer that came, and for no answer only the next look is soon enough.
- **A thread watch.** The card shows no thread and the server does not know it (ADR 291); the first recipient and the subject are what the card shows.
- **Put the items in the agenda from the watch** (a closed item that waits). The agenda closes every item the scan no longer finds, so its list is its own, as a bot's is.

## Consequences

- An answer costs nothing: no model, no look, no message. Only a silence is told, once, in the look's own words and within the day's limit.
- Ten watches read the owner's Gmail every 15 minutes at most: 40 reads an hour, through Composio, with no model.
- The watch needs a working Gmail connection. When the mail went through an account that is gone, the watch cannot be read and ends quietly.
- No app drew the Chief's watches before; only the web page draws them now. The Android app draws none yet, so there the owner stops one by asking the Chief (`stop_watch`); the follow-up [#2001](https://github.com/ladrok/bot-dot/issues/2001) draws them there (the ticket, #1945, is a server one, and the Android app cannot be built or checked in the environment that made this change); the screen is noted on #1375.
