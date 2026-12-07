# ADR-175: botdot notices between the looks, and starts one when it cannot wait

- **Status:** Accepted (2026-11-10, the owner asked for a proactivity system that feels like a human assistant)
- **Changes:** [ADR 006](006-a-look-is-its-own-read-only-chief-session.md) (a look starts at the clock's times and also when botdot noticed something; the first look of the day is the brief and the last closes the day without named times; up to 8 messages a day by default, 10 at most, over 9 looks)
- **Changed by:** [ADR 287](287-without-jev-a-job-that-failed-twice-and-a-card-that-waited-12-hours-start-a-look.md) (without Jev, a job that failed twice and a card that waited 12 hours start a look; this is no longer "nothing is asked and it waits")
- **Also changed by:** [ADR 289](289-a-note-can-carry-a-date-and-reaches-the-owner-ahead-of-it.md) (a new kind, `date`, from a note that carries a day: it starts no look by itself)
- **Also changed by:** [ADR 293](293-botdots-reads-of-connected-apps-come-from-one-list-and-outlooks-mail-and-calendar-join-it.md) (the reads of P7 are one list, and Outlook's mail and calendar are read too)
- **Also changed by:** [ADR 294](294-after-a-meeting-ends-a-look-may-offer-what-follows-it.md) (a new kind, `ended`, from a meeting that ended a moment ago: it starts no look, and a plain look may follow it up)
- **Also changed by:** [ADR 312](312-after-a-meeting-the-look-is-told-what-the-meetings-own-notes-say.md) (the `ended` item may carry the meeting's own notes, read by botdot from Fireflies or Zoom while it is open)
- **Also changed by:** [ADR 295](295-a-meeting-with-other-people-starts-a-prep-who-the-last-mail-and-what-is-open.md) (the look a meeting within the hour starts is a `prep` when another person is in it)
- **Also changed by:** [ADR 296](296-a-bot-hands-the-chief-something-to-raise-and-the-chief-decides-whether-to-say-it.md) (P5: a bot may hand the Chief one thing to raise, a new kind, `bot`: it starts no look and rides a plain one)
- **Also changed by:** [ADR 297](297-the-looks-come-at-the-hours-the-owner-answers-in.md) (without times the owner named, after 14 days of record the looks between the brief and the close are placed in the hours the owner is there, not spread evenly)
- **Also changed by:** [ADR 298](298-a-week-look-on-sunday-evening-reads-the-next-seven-days.md) (a kind of look by the day of the week: on Sunday the last look of the day is a week look, or Monday's first, by the owner's choice)
- **Also changed by:** [ADR 314](314-the-owners-due-tasks-in-todoist-linear-and-asana-are-read-between-the-looks.md) (a new kind, `task`, from the owner's due tasks in Todoist, Linear and Asana: weight 1 due today, 2 overdue, as a project's to-do)
- **Also changed by:** [ADR 307](307-a-note-can-be-about-a-person-and-a-mail-from-someone-who-matters-starts-a-look.md) (a new mail from an address on a note about a person who matters is a new kind, `person`: it starts a look by rule, with or without Jev, up to 3 a day)
- **Also changed by:** [ADR 313](313-microsoft-teams-is-read-between-the-looks-a-chat-message-the-owner-has-not-answered.md) (a new kind, `teams`: a chat message in Microsoft Teams that the owner has not answered, read with the reads of P7)
- **Also changed by:** [ADR 315](315-money-that-needs-the-owner-in-stripe-quickbooks-and-xero-is-read-between-the-looks.md) (a new kind, `money`, from a Stripe dispute that needs an answer, a failed payout and an unpaid invoice in QuickBooks or Xero: weight 2 and 1, put to no one)
- **Also changed by:** [ADR 309](309-slack-is-read-between-the-looks-a-direct-message-or-a-mention-the-owner-has-not-answered.md) (a new kind, `slack`: a direct message or a mention in Slack that the owner has not answered, read with the reads of P7)
- **Also changed by:** [ADR 320](320-a-kind-that-starts-no-look-learns-from-the-answer-to-the-message-that-said-it.md) (learning per kind also counts a kind a look said, marked `[[raised: money]]`, for a kind that starts no look)
- **Also changed by:** [ADR 306](306-github-is-read-between-the-looks-a-review-asked-of-the-owner-a-failed-check-on-their-pull-request.md) (a new kind, `github`: a review asked of the owner and a failed check on their pull request, read with the reads of P7)
- **Keeps:** [ADR 006](006-a-look-is-its-own-read-only-chief-session.md) (a look only reads and ends with one message or NOTHING), [ADR 082](082-the-admin-chooses-haiku-or-jev-to-pick-who-answers-in-a-group.md) (Jev is the admin's choice, its key held in memory alone)

## Context

Every proactive message came from the clock: four looks a day at fixed times, the brief only when the owner named times. A meeting in 40 minutes, a card waiting since yesterday or an overdue to-do reached the owner at the next slot, or not at all. A human assistant reacts to what happens and picks the moment.

## Decision

- **Signals without a model** (`lib/attention.js`): every minute the server reads what it holds and makes records with a weight: a project event with a time that starts within 120 minutes (weight 3 within 60), a to-do overdue (2) or due today (1), a card in Needs you that has waited 12 hours (2).
- **The agenda** (`agenda.json`): each signal while it is open, when it was first seen, whether it woke a look or was asked about. A signal that is gone (the to-do ticked, the card answered) is closed and forgotten after 14 days.
- **A look between the clock's looks:** a weight-3 item starts one, once. A weight-2 item is put once to Jev, when the admin chose Jev: "does the owner need it before the next look at HH:MM?"; at 0.7 or more it starts one. Without Jev nothing is asked and it waits for the next look: no Claude call is spent on the question.
- **The rules of a look stay, with two changes:** it never starts in quiet hours, in the first hour, while the Chief works, or while the owner wrote in the last 10 minutes (focus; it is tried again a minute later). It may post one message over the day's limit, once a day.
- **The look is told why it starts** and the cards that wait, as records, and raises it first unless "Already raised" holds it. Its record keeps the kind of item that started it, for learning later.
- **The day's rhythm:** without named times the first look of the day is the brief, and of two or more looks the last closes the day (what the bots finished, what is left for tomorrow, one decision; NOTHING when nothing happened). A hand-off that is due takes the close's place.
- **More room:** 8 unasked messages a day by default, up to 10 when the owner asks, over 9 looks spread over the waking day (one more than the messages).

## Later parts

- **Learning per kind (P6):** of the last 30 days, a kind of noticed item (event, to-do, card) that started 10 looks or more and was rated up or answered in fewer than 1 in 5 starts no more looks. Its looks age out after 30 days and it starts again. Each unasked message's record keeps `noticed`, the kind that started it.
- **Follow-through (P3):** the Chief's `remind_me` takes `check: true` for what it promised to check, what the owner waits for from someone, and the owner's "later". At its time a check is a weight-3 item, never quiet: it starts a look that looks whether it happened and says what it found, and the check is removed. One that could start no look within 6 hours (writing first off, quiet hours) goes off as a ⏰ line after all.
- **Bots that write first share the budget (P5):** a bot's watch (a scheduled job with notify "report-only") that reports with `notify_owner` counts against the same day's budget as the Chief's unasked messages. Past it, the report is delivered all the same, unread in its bot's chat, but quietly: its `run_finished` has no `new`, so nothing rings. An urgent report, a reply that asks the owner something, a Reconnect card, a one-time job and a job whose every run the owner asked to hear from (notify "always") are outside the budget. The brief and the close of the day count only the Chief's own messages, so the bots never crowd them out. A budget of 0 silences the Chief, not the bots.
- **Mail and calendar as signals (P7):** with Gmail, Google Calendar or Outlook connected, the server reads them itself every 5 minutes outside quiet hours, without a model, with read actions from one list (ADR 293): `GMAIL_FETCH_EMAILS` for unread primary mail of the last day, `GOOGLECALENDAR_EVENTS_LIST` for today and tomorrow (ADR 212), and for Outlook `OUTLOOK_QUERY_EMAILS` for unread inbox mail of the last day and `OUTLOOK_GET_CALENDAR_VIEW` for today and tomorrow. A new mail is a weight-2 item (`mail`), put to Jev once; a meeting is weight 3 from an hour before (`calendar`). A mail that is read leaves the agenda. Both kinds learn as the others do.
- **After a meeting (ADR 294):** a calendar meeting with another person in it, 15 minutes or longer, that ended a moment ago is a weight-2 item (`ended`) for 3 hours. It starts no look and is put to no one; the next plain look may follow it up when nothing more pressing needs the room, with one step as answer buttons and a no last. It learns as the other kinds do, from the messages that said they were about a meeting.
- **The meeting's own notes (ADR 312):** while an `ended` item is open and Fireflies or Zoom is connected, the same rounds of reads look for that meeting's notes (`FIREFLIES_GET_TRANSCRIPTS`, or `ZOOM_LIST_PAST_MEETING_INSTANCES` and `ZOOM_GET_A_MEETING_SUMMARY`): a summary of 1,500 characters at most and up to 10 action items, held in memory only and told to the plain look as a record. They are dropped when the item closes.
- **A prep for a meeting (ADR 295):** a calendar item (a meeting within the hour, or two with Jev) for an event with another person in it starts a look of kind `prep` in place of a plain one: who, the newest mail with them and what is open, at most about 150 words, still a message and read-only, still urgent from weight 3. The people are not in the item's text and go to no outside service.
- **Bad news with its fix, and delays:** a bot's job whose last run failed or that did not run is a weight-2 item (`job`) for a day, and a job's run going 20 minutes or more and three times as long as its last run is one too (`late`). The look is told of them in its agenda, finds out why, and brings the news with one step the owner can say yes to; something late says how late, why and what happens next. When a Chief task takes longer than its reply, the Chief says by when it will tell the owner and sets that check (P3).
- **Urgency in delivery (P4):** an unasked message from a look a weight-3 item started is announced with `urgent: true`, and its notification goes out with high priority. Every other unasked message rings as a reply does.

## Alternatives

- **Ask Haiku about each weight-2 item without Jev.** A Claude call per item and minute adds up; the next look comes within about 100 minutes anyway.
- **Push a notification straight from the detector.** It would speak without the Chief's judgment and without "Already raised"; the look stays the only voice.
- **Composio triggers for new mail.** A trigger delivers to a webhook, which a server at home (BOT_DOT_REACH=local) does not have, and needs a trigger set up per connection in the owner's own Composio project. Composio's Gmail trigger polls too; reading every 5 minutes is as soon, and works on every server.

## Consequences

- An owner who set 3 a day keeps 3; one who never set it gets 8.
- The look's prompt grows by at most 12 lines of agenda.
- With Gmail and Google Calendar connected, up to 2 Composio read actions every 5 minutes outside quiet hours (about 360 a day), and 2 more with Outlook connected (ADR 293). A look still reads these apps itself at its time (ADR 070).
