# ADR-132: Home and projects are spaces of one view

- **Status:** Accepted (2026-11-02)
- **Owning task:** [#837](https://github.com/ladrok/bot-dot/issues/837), [#838](https://github.com/ladrok/bot-dot/issues/838), [#839](https://github.com/ladrok/bot-dot/issues/839), spec [#836](https://github.com/ladrok/bot-dot/issues/836)

- **Changed by:** [ADR 235](235-a-project-opens-its-managers-conversation.md): a project’s primary conversation is its selected Project Manager’s, otherwise its own Chief chat.

- **Changed by:** [ADR 236](236-a-project-opens-a-fixed-overview-and-keeps-its-board.md): the fixed overview is the default; the saved Board remains separately accessible.

- **Changed by:** [ADR 283](283-a-wide-window-is-a-list-and-one-main-panel.md): on the web page from 1001 px and on Android from 840 dp, Home opens on the Home page of the main panel, not the Chief's chat, and Home's chat fills the main panel beside the list, with no column of its own; a project keeps its chat column.

- **Changed by:** [#1826](https://github.com/ladrok/bot-dot/issues/1826): the square's number is what the project's page lists under Needs you, not only its team bots' asks (the Amendment below).

## Context

Bots and Projects are two places behind the switch "Bots | Projects" ([ADR 110](110-a-company-is-a-place-of-its-own-with-teams-that-each-have-one-lead.md)). Each has its own layout: the Bots home is the keypad with one chat on the right ([ADR 029](029-a-wide-window-opens-on-the-keypad-with-one-chat-on-the-right.md)), a project is a tree, a board and its own chat column. A team bot shows up in both, and the switch is the only thing that joins them. The owner approved option C of the mockups: one view made of spaces, moved between by a rail.

## Decision

- **Home and every project are spaces of one view.** This replaces ADR 110's "a place, not a mode of the list". Home is what Bots showed; a project is what Projects showed for it.
- **A wide window (from 1001 px on the web) on a botdot with projects has a rail of spaces on the left, 76 px wide,** in place of the switch: Home (the logo), one square per project in its colour with its first letter and the number of what waits for the owner in it (what the project's page lists under Needs you, see Amendment, #1826), archived projects dimmed after them, "+" for a new project, and the top bar's search, admin, feedback and Settings buttons at its foot. The space on screen has a short bar at the rail's left edge.
- **There is no switch, with or without projects** ([#853](https://github.com/ladrok/bot-dot/issues/853), 2026-11-02). With no project yet the rail holds Home and "+", and below 1001 px the title's sheet holds Home, New bot and New project: that is how the first project is started. "+" is generic: it asks New bot or New project. New bot opens Home with a new chat with the Chief, its box started ("A new bot that "), since the Chief makes bots. Until #853 the switch and the old project tree stayed for this case, and the owner saw the old view again.
- **The chat column stands at the same place in every space:** the owner's width or the default, at most the window less 560 px. Home opens on the Chief's chat, a project on its team chat (the Chief's while it has none, ADR 119). Between #837 and #838 a project kept its tree beside the rail.
- **The space is remembered per device** in `botdot.place`: `home` or a project's id. The old values `bots` and `company` are still read. A remembered project that is gone opens Home, and so does deleting the project on screen.
- **Search finds bots and chats on Home:** pressed in a project, it goes to Home first.
- **Below 1001 px there is no switch and no rail either** ([#839](https://github.com/ladrok/bot-dot/issues/839), 2026-11-02). The space's title switches spaces: on Home the logo with a chevron in the top bar, in a project its square, name and chevron, with the project's gear beside it and Search and Settings at the top right. It opens the spaces: Home, each project with its asks, and New project, as a sheet from the bottom on a phone and a menu under the title on a wider screen. Search and Settings pressed in a project go to Home first, where their pages stand.
- **The bottom field is the space's default chat:** the Chief's on Home, as before; in a project its team chat ("Message the team…", with the team's faces), or the Chief's while it has none. A tap opens that chat.
- **One chat at a time below 1001 px:** a chat opened in a project, from the field, a key, a team's name or Esc, is full screen, and its Back is the project again. The row of docked chats at the bottom of the narrow Projects screen, the phone's chat sheet and the chats expanded beside it (#691, #714) are gone.
- **Home shows every bot.** From [#838](https://github.com/ladrok/bot-dot/issues/838) (2026-11-02) Home's keys and list left out every bot in a project's team and every team's chat. Since 2026-11-03 Home shows every bot and chat, team ones included, with no filter over its keys, and a project's page still shows its own: the owner missed the team bots on Home, and the All / No project filter that brought them back for a day was more than Home needed. A search still finds every bot.
- **A project's page is its header, its own Needs you (only its bots' asks, `Keypad.asksOf`), its board, then one row per team:** the team's name with its stacked faces opens the team chat, ⋯ opens the team beside the board (its lead, its report), then its bots' keys, the lead first with a crown. The key or name whose chat is in the column is highlighted. These rows replace the floor's rooms, desks and Chief desk and the wide page's tree; the Chief is reached from Home or with Esc, and 1-9 open the page's keys in reading order. On Home an ask from a project's bot carries that project's small square.
- **The teams are no board piece on the web:** they are always drawn as rows, so a project's settings and the new-card picks no longer offer Teams.
- **No server change.** Which project a bot is in comes from the projects' teams the apps already load; each ask names its bot.

## Alternatives

- **A: Home's keypad with a section per project.** Smallest change, but a long scroll with several projects, and a project's board would open somewhere else.
- **B: One tree in a 300 px column for everything.** Loses the keypad's keys for a list, and takes four times the rail's width from the board.
- **No rail with no project, the switch kept to start the first one.** Built first, then dropped in #853: it brought back the old view (the switch, the project tree beside the New project screen) and squeezed Home's keypad into the switch's 300 px column. The rail with Home and "+" keeps Home where it stands once a project exists.

## Consequences

- The top bar of a wide window with projects is gone: its notices ("Can't reach botdot", "Claude is signed out") stand over the keypad on Home and above the message box in a project.
- The logo is a button there (Home), and its dot still pulses while the Chief or a bot works.
- Android draws the same spaces on its own ([#840](https://github.com/ladrok/bot-dot/issues/840)).
- With no tree beside the rail, a project's chat column is as wide as Home's at every width again.
- Below 1001 px a project's page has no left column: Home's list stands only on Home. The project tree is drawn nowhere once a project exists.

## Amendment (#1826): the square counts what the project's page lists under Needs you

The square (web) and the project's row and sheet count (Android) counted only the asks of the project's team bots. A member's question in a team chat, a card asked in a team chat, and a card in the project's own Chief chat were left out, so the square could be empty while the project's page said Needs you. [ADR 205](205-needs-you-on-a-team-names-who-waits.md) and [ADR 252](252-a-card-stands-in-the-chat-that-names-it.md) already define a project's Needs you as its bots plus its team chats plus its Chief chat; the square now follows the same definition.

- **The number is one rule on both apps:** the asks of the team bots and of the project's own bots (`bots`, those of no team included), the cards asked in one of its team chats or in its own Chief chat, and a member's open question in a team chat (a team chat that has a card waiting counts once). It is `Keypad.projectWaits` on the web page (public/keypad.js) and `Spaces.projectWaits` on Android (android/shared, `Spaces.list` for the rail and the sheet), the way [ADR 205](205-needs-you-on-a-team-names-who-waits.md) shares its rule.
- **No server change:** both apps already hold the needs, the team chats (`asks`) and each project's `chiefChat`. Unread replies and status are not counted; the square counts only what waits for the owner's answer.
- **Not changed:** the team chip's wording ("Needs you: {who}") and any status on the square.
