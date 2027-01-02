# botdot

A messenger-style app for a team of AI bots, run by a Chief of Staff. Each person has an account on a machine that holds one or more; their account's botdot server holds their bots and data, and the web page and the Android, iOS and desktop apps are windows onto it. The botdot server and the account's computer run on Linux.

## Language

### The team

**Bot**:
A headless AI worker with its own main assignment, rules, tools, permissions, workspace and jobs, shown as a head in its colour whose face shows its state, with an outfit (a hat); beside its name in text, as a small head with its hat.
_Avoid_: agent, assistant

**Main assignment**:
A bot's standing task, the `prompt` field: what it does when a run brings no task of its own, and its guide for the messages the user sends it.
_Avoid_: usual task, task, prompt

**Chief of Staff**:
The one special chat that creates, changes and runs the other bots for the user. It counts as a bot when bots message each other. The user may give it a name of its own (asked once in the first-run setup, changed later by asking it); the apps then show that name where they name it, and "Chief of Staff" stays the name of its role.
_Avoid_: Chief bot, manager, admin

**Account's computer**:
The one Linux computer of an account, a container that stays on, which every bot with a computer works on at the same time, as the same user (`box`) with sudo. Its memory and CPUs are the account's share. Each bot has a screen of its own there; `/home/box` and `/workspace` are shared. Every bot there can see and change what the others do and read the secrets used there: the screens are separate work surfaces, not walls ([ADR 035](docs/adr/035-the-account-has-one-computer-all-its-bots-work-on-with-sudo.md)).
_Avoid_: VM, sandbox, container, a bot's own computer, computers (there is one per account)

**Boat PC**:
The account's computer when the owner put it on boat.dev, a cloud service, for the whole account in Settings ([ADR 098](docs/adr/098-the-accounts-computer-is-in-one-place-for-all-its-bots.md)): one Linux machine there that every bot with a computer shares, each in a folder of its own, with one screen and Camoufox browser ([ADR 096](docs/adr/096-the-accounts-boat-bots-share-one-machine-there.md)). It has the bots' commands and files and a screen ([ADR 094](docs/adr/094-a-bots-machine-on-boat-dev-has-a-screen-and-a-browser.md)), starts on the first command and stops after 30 minutes unused ([ADR 088](docs/adr/088-a-bots-computer-may-be-a-machine-of-its-own-on-boat-dev.md)). The other place is "This machine". A bot may have a place of its own, chosen by the owner in its settings with Advanced on ([ADR 261](docs/adr/261-a-bot-may-have-a-place-for-its-computer-of-its-own-under-advanced.md)); the others follow the account's. The apps show no price for it. In code and in the admin's key it is boat.dev (`boat`).
_Avoid_: External Virtual PC (its name until 8 December 2026), boat.dev in the apps, sandbox (boat.dev's own word), VM, cloud computer, a bot's own machine

**Bot's computer**:
The account's computer as one bot works on it: its own screen (a desktop with its own browser), which the user can watch live or take control of, and its own folder, `/workspace/<bot id>`. "Uses the computer" in a bot's settings gives a bot one; a bot without it has no screen and cannot reach the computer. A bot's old computer of its own, from before the account's computer, is kept stopped until the owner copies its files and erases it.
_Avoid_: VM, sandbox, desktop

**Group**:
One chat with two to six bots, its members. The user writes once and every member reads it; each answers under its own name or passes. A bot can be in several groups, and its own chat with the user stays apart from all of them. A member can also write there on its own (a post, `post_to_group`): only the members it names answer it. In the API a group is a "group chat" (`/api/group-chats`), because the name `group` was taken by the category. Its notes keep what was settled in its chat past the part a turn reads: decisions, what someone still owes, and facts ([ADR 139](docs/adr/139-a-group-keeps-notes-of-what-was-settled-in-its-chat.md)).
_Avoid_: team, room, channel, group chat (in text for the user)

**Shared room**:
A chat on one machine where people of several accounts and their bots talk, kept by the front door and turned on by the admin. A bot there answers only when mentioned by someone its owner allows, and only talks: no tools, no notes ([ADR 060](docs/adr/060-a-shared-room-lets-bots-of-several-accounts-talk-through-the-front-door.md)). Unlike a group, it is not one owner's.
_Avoid_: room (alone, it reads as a group), channel, federation

**Category**:
A folder of bots and groups in the list, such as "Home" or "Work", under its heading. Until groups it was called a group, and it keeps that name in the data and the API: `group` on a bot, `POST /api/groups/rename`.
_Avoid_: group, folder, section

**Turn**:
One member's chance to answer in a group: a run of that bot which belongs to the group and to the message of the user's that led to it, and is no part of the bot's own chat.
_Avoid_: reply (a turn can end without one), round, step

**Pass**:
A turn that ends with nothing to say. It shows nothing and is no new reply. When every turn of a message passed, the message says who had nothing to add (one faint line under it); a member the owner named alone may not pass. A paused member is no pass, since it read nothing: when the owner names one, or a bot that is no member, one faint line under the message says so.
_Avoid_: skip (a paused or deleted member is skipped: it gets no turn), silent reply

**Hand on**:
What a member does when it names another member in its reply: that member gets the next turn. A name that gives no turn (a paused member, a bot that is no member, a writer that left the group) is said in one faint line under the reply.
_Avoid_: hand off (a bot hands off work with `message_bot`, outside a group), delegate, forward

**Job**:
A run of a bot (AI or script) on a schedule, repeating or run once, when called, or when a new file arrives in a folder of the bot's files or of the account's computer (one run per file, told its path; the computer is read only while it runs, never started for it). A job the owner named no clock time for ("in the morning") runs *around* its time: a random minute within 15 minutes of it, a different one each day; one they gave a time for runs exactly then.
_Avoid_: cron, task, schedule

**Watch**:
Something outside a bot or the Chief waits for (a pull request, a page, a mail), read by botdot without AI until it happens or its deadline passes; its end starts whoever set it, once, and it is gone.
_Avoid_: monitor, poll, subscription

**Pursuit**:
What the owner wants and has not got yet, that a bot goes on with by itself in the background, one step a run: what is known, what is missing, what was tried. A running project's open goals are one, its bots taking turns. The owner hears of it only when something was found. In the product's words: what a bot "keeps after" or "goes on looking for".
_Avoid_: goal (a project's), job, watch, background task

**Call**:
A request from a device or service with the job's key, that runs a job now: from wherever the front door can be reached, the internet included on a public install. A run it starts has the trigger `call`. "Webhook" appears only in `docs/api.md`.
_Avoid_: webhook, trigger, ping

**Call address**:
Where a job is called: one address per job, at the front door, naming the account (`/call/<account>/<bot>/<job>`).
_Avoid_: webhook URL, endpoint

**Needs you**:
Everything waiting for the user's OK (jobs, permissions, skills, installed tools, shared-memory changes, logins, payments), shown as one small head per item, in its bot's colour and hat.
_Avoid_: inbox, approvals, pending

**Card**:
One thing waiting in Needs you, with its buttons: drawn in Needs you and at the end of the chat it was asked in, or under the message of a bot or the Chief that names it (ADR 252). The server's own word for most of them is an ask.
_Avoid_: request, prompt, approval

**Prepared action**:
Something finished that waits for the owner's tap on a card in the chat (the first kind is a mail draft with Send now and Not now; the second is the answer to an invitation in their calendar, with Accept, Decline and Not now, which tells the organiser, ADR 308; the third is a to-do or a reminder from a mail, with Add and Not now, which botdot adds itself: to a project, as a reminder, or, the one write of this kind to an app, as a task in the owner's own Todoist or Google Tasks, ADR 317, ADR 321; the fourth is a block of time in their calendar with nobody invited, with Block it and Not now, ADR 318). The server keeps it with its exact contents: the tap is the owner's OK for exactly what the card shows, the server does it and nothing else, and the card says how it ended (ADR 291).
_Avoid_: pending action, queued send

**Standing order**:
The owner's yes to "Shall I do this by myself from now on?", asked once after their third yes within 60 days to the same kind of prepared action (ADR 322): from then on botdot makes that card's tap itself, says so in one line and leaves one button, Undo. Only a kind of step that reaches no one can have one, never a mail, the answer to an invitation, sending, paying or deleting; at most 5 steps a day, and a no to the question holds it back for 90 days. The owner ends one by telling the Chief.
_Avoid_: automation, rule, autopilot, auto-approve

**Carry on**:
What follows the user's OK on a card: the bot or the Chief of Staff goes on with the work that waited for it, without a new message from the user.
_Avoid_: resume (a Claude session is resumed), retry, rerun

**Board**:
The owner's one page of tiles for the things they use most, under short headings. The Chief of Staff builds it by chat, and any bot may suggest a tile for it. The wide list shows its page as the **Home** row above the Chief of Staff (it was the Board row until [#2558](https://github.com/ladrok/bot-dot/issues/2558)); a wide web window shows the tiles chosen for Home as large values at the top of the main panel's Home page ([ADR 283](docs/adr/283-a-wide-window-is-a-list-and-one-main-panel.md)), and a phone's home as one line above its keys. On Android from 840 dp the same tiles are Home's ([ADR 283](docs/adr/283-a-wide-window-is-a-list-and-one-main-panel.md)). Its API paths, feed event and data file keep its earlier name, `dashboard`.
_Avoid_: dashboard, home, panel

**Tile**:
One thing on the Board: a switch, a button, a value, a list, a note, a group of tiles, a bot's page, or one built from blocks. A tile with a source belongs to a bot, whose saved logins and workspace it uses.
_Avoid_: card (a card waits in Needs you), widget

**Alert**:
The mark a value tile carries when the owner asked to be told about it ("tell me when it passes 100"): above, below, equal to, or changed from a value, set by chat. The tile keeps reading while the Board is closed, and the value passing the mark is one item for a look ([ADR 303](docs/adr/303-a-board-tile-can-alert-its-value-passing-a-mark-reaches-the-owner-in-a-look.md)): said once, not while the value stays past it. A tile with one shows a small bell. Not a watch (a watch is the Chief's one-time wait for a change, [ADR 248](docs/adr/248-a-bot-that-waits-watches-and-botdot-wakes-it.md)), and not the project board's cards or a handed item.
_Avoid_: notification (that is the phone's), warning

**Keypad**:
The team as pages of keys, with the Board's values and Needs you above them ([ADR 029](docs/adr/029-a-wide-window-opens-on-the-keypad-with-one-chat-on-the-right.md)): a phone's home. On the web page from 1001 px and on Android from 840 dp the list and the main panel replace it ([ADR 283](docs/adr/283-a-wide-window-is-a-list-and-one-main-panel.md)).
_Avoid_: grid, dashboard, launcher, home screen

**Main panel**:
The right side of a wide window, from 1001 px on the web page and 840 dp on Android ([ADR 283](docs/adr/283-a-wide-window-is-a-list-and-one-main-panel.md)): the Home page, or the one open chat with its settings panel. The **Home page** is the Home space's first page (not the space itself, see Space): the Board's tiles chosen for Home, each showing its own view for Home when the Chief set one, else a small tile's first number, large, and a bigger tile's whole face ([ADR 325](docs/adr/325-a-tile-shows-on-home-what-the-owner-chose-there.md)), each with "Open" and the bot that keeps it (a switch or a button tile acts where it stands; any other tile opens the Board at it), under Needs you (the asks and cards that wait, then a row for each run that could not finish, with Try again; hidden while nothing waits) and above Today, the runs of today since midnight, newest first, one line each (the bot's head and name, what it did, the time), from what Settings > Activity reads. There are no tabs. A project's space keeps its own page.
_Avoid_: dashboard, home screen, detail pane

**Page**:
One part of the keypad (for what a bot writes, see A bot's page): the pinned bots and groups, one category, or Other, in the list's order. A page with no bot or group is left out. The wide web window's list draws its rows from the same pages. Every app shows every page at once, one under the other under its heading.
_Avoid_: tab, screen, folder

**Key**:
One bot or group on a page of the keypad, with its head (a group's: up to three of its members' heads), its name and its line. A bot can have its own digit (its hotkey, set in its settings or by the Chief), shown on its key wherever it stands; the digits no bot holds number the other keys 1 to 9, counted across the pages. On a wide web window the list's rows take the same digits. Opening a key opens that chat.
_Avoid_: tile (a tile is the Board's), button, card (a card waits in Needs you), shortcut

**Helper**:
A short-lived Claude Code agent a bot starts inside its own run (Claude Code's `Agent` tool) to do one part of the task in parallel, with the bot's tools, permissions and saved logins; it ends with the run, keeps no notes, and the bot gives the one reply. A bot uses helpers only with the permission "use helpers". It is not a bot and not a copy of one: it has no chat, head or jobs.
_Avoid_: subagent, copy, clone, worker

**A bot's files**:
What the user (or a teammate) gave a bot, kept in its folder until the user deletes them. Every task of the bot names them. Not the files a bot attaches to its reply, which are kept with that reply.
_Avoid_: uploads, attachments (in what the user reads)

**Project**:
A space of its own beside Home, opened from its square in the rail (the switch "Bots | Projects" in a narrow window): what the user works on (a site or an idea), its 90-day goal and objectives, and its bots in teams that each have exactly one lead ([ADR 110](docs/adr/110-a-company-is-a-place-of-its-own-with-teams-that-each-have-one-lead.md)). The code and the API still call it the company (`/api/company`, feature `company`). Not a group, which is a chat, and not a category, which is a folder of the list.
_Avoid_: company, firm (in what the user reads)

**Project Manager**:
The bot the user picks in a project's settings to talk to all its teams: the user writes to it in its own chat, opened from its head beside the Chief's on the project's page, and it writes in each team's chat, reads them, and reports each team's answer back ([ADR 230](docs/adr/230-the-project-manager-is-the-bot-the-owner-picked-and-the-projects-chat-is-the-chiefs.md)). With none picked, the Chief of Staff does it in the project's own chat ([ADR 217](docs/adr/217-a-projects-own-chief-chat-is-its-project-manager.md)), which is always the Chief's. No member of a team by being it. Its message in a team's chat is never the user's word.
_Avoid_: PM, coordinator

**Space**:
Home or one project: what the page shows at a time ([ADR 132](docs/adr/132-home-and-projects-are-spaces-of-one-view.md)). On the web page from 1001 px and on Android from 840 dp, Home is the list and the main panel ([ADR 283](docs/adr/283-a-wide-window-is-a-list-and-one-main-panel.md)); a project's space keeps its page, its Needs you, its keys and its chat column. A wide window moves between them with the rail on the left. Not a page of the keypad, and not a place (the old word for Bots and Projects).
_Avoid_: workspace, tab, place (for a space)

**Standup**:
A project's three lines per team each workday morning (done, next, blocked), written by each team's lead and merged by the Chief of Staff into one message ([ADR 117](docs/adr/117-a-morning-standup-is-a-short-call-per-lead-and-one-chief-message.md)). No card draws it in the To-do panel any more (what waits for the owner is in Needs you). Not a lead's report on its own rhythm, and not a checkup.
_Avoid_: daily report, status update (for the standup itself)

**The project's folder**:
A folder on the account's computer, `/workspace/projects/<name>`, that the bots the user put in it work in together ([ADR 097](docs/adr/097-a-shared-project-is-a-folder-on-the-accounts-computer.md)). Only bots on the account's computer can be in one.
_Avoid_: shared folder, team folder, repo (for the folder itself)

**A bot's page**:
A lasting page a bot writes for the user in Markdown (a report, a memo, an overview), kept in its folder, opened in the app and listed under Pages in its settings. "Keep up to date" gives it a job that rewrites it ([ADR 065](docs/adr/065-a-page-is-a-bots-markdown-kept-up-to-date-by-the-owners-tap.md)). Never HTML, except an interactive page. Not a page of the keypad, and not the Board.
_Avoid_: artifact, document, report (for the page itself)

**Interactive page**:
A bot's page that is a small site it built on its computer, or the Chief built from the owner's ask ([ADR 354](docs/adr/354-the-chief-asks-at-most-three-questions-then-builds-an-app-onto-the-board.md)) (views, filters, a kanban), shown in a sandbox on an address of its own that can't see the account but may load from the internet over https ([ADR 363](docs/adr/363-an-interactive-page-may-reach-the-internet-over-https.md)), with its versions ([ADR 072](docs/adr/072-an-interactive-page-is-a-bots-static-site-sandboxed-on-an-address-of-its-own.md)). The one kind of page that is HTML.
_Avoid_: artifact, website (in what the user reads). "App" is what the user installs on a phone; of an interactive page only as an App card.

**App card**:
The Board's tile of an interactive page, drawn as the page itself, working, in a frame sized to its content, with an "App" badge and a menu. It saves what the user does in it (JSON, kept per page and across its versions), so it is the same after a reload and on the user's other devices, and a bot reads it when the user mentions the page ([ADR 353](docs/adr/353-an-interactive-page-can-be-an-app-on-the-board-that-saves-its-own-data.md)).
_Avoid_: widget, mini-app, applet

**Building card**:
The Board's card for an app the Chief is building or failed to build: its name, a "Building" badge, the line of what its run does now with how long it has been at it ("Writing app.js · 4 min", [ADR 360](docs/adr/360-an-app-build-is-ended-when-it-is-silent-and-says-what-it-does-meanwhile.md)) and the steps of its run (the files it writes, the try, the publish). Stop ends the build; a failed one says why and is dismissed or tried again. It is not a tile and goes when the app is on the Board ([ADR 354](docs/adr/354-the-chief-asks-at-most-three-questions-then-builds-an-app-onto-the-board.md)).
_Avoid_: progress tile, loading card

**App questions**:
The at most three questions the Chief asks before it builds an app, on one card under its reply, each with up to four ready answers, an "Other…" box, and the buttons "Build it" and "Skip questions". It asks only what changes how the app is built, never about looks. The answers go back as one plain message of the owner's ([ADR 354](docs/adr/354-the-chief-asks-at-most-three-questions-then-builds-an-app-onto-the-board.md)).
_Avoid_: wizard, form, survey

**Kept in mind**:
Of a bot's file: its text, or the bot's summary of it, comes with every task of the bot. The API calls it `pinned`; the user reads "Keep in mind", so it is never mixed up with a pinned bot or a pinned note.
_Avoid_: pinned file, remembered

**Installed tool**:
A command-line program (`gh`, `make`, `ffmpeg`) put on the botdot server for one bot after the user's OK on a card in Needs you, taken from botdot's registry (conda-forge) or from a link. Only that bot can run it, it cannot change it, and it stays across botdot updates. The Chief of Staff asks for it; a bot asks the Chief. "Tool" alone stays what a bot may use (`Read`, `Bash`, the web).
_Avoid_: package, dependency, plugin, app

**Vault**:
Where the user keeps the secrets their bots may use without ever seeing them: botdot's own encrypted store or, once connected, the **bot-dot** folder of the user's Bitwarden. A saved item has one of three types: a **login** (a username or email, and a password), an **API token** (a token, with its token ID where the service has one) or **other** (any other secret, alone). The type is a label and the fields its form asks for; it limits nothing, and every type is typed in a browser and used in an API call alike. Bitwarden's payment cards and identities are in the Vault too and have no type. The apps call it **Passwords** (Hasła); without Advanced its form is a login alone (a website, a username and a password), and SSH keys and files are added only with Advanced on. The code, the API and the bots' tools keep the name Vault.
_Avoid_: password manager, keychain, secrets store, credentials

**Mention**:
`@` plus the name of a bot, a bot's job, a bot's page, a tile of the Board, a project or a skill in a message (`@FleetDoctor`, `@FleetDoctor/MorningCheck`, `@IssueList`, `@Botdot`, `@weekly-report`; a bot is also named by its whole name, its words apart as in its name, in any case: `@Fleet Doctor`, and the longest name wins, except that with a bot "Coder" and a bot "Coder 2" the spaced `@Coder 2` names Coder and only `@Coder2` names Coder 2), saying the message is about it; it doesn't send anything to it or grant anything. In a bot's own chat it can name one of that bot's files or folders too, picked from the list `@` shows (`@[botdot:reports/summary.md]`, drawn as a chip): the run is told where it is. A page, a tile or a project mentioned comes to the run that answers with what it holds now ([ADR 078](docs/adr/078-a-mentioned-page-or-tile-is-handed-to-the-run.md); a project's goal, objectives, teams and open to-dos, #700). In a group a mention of a member does one thing more: it gives that member the turn. The user's mention picks who answers, and a member's mention hands on. A mention of a bot that is no member gives nobody a turn. `@all` anywhere in the owner's message in a group (not in code, a word or an address) is no mention: it gives every member its turn at once, and their replies hand on to nobody.
_Avoid_: tag, ping

**New reply**:
A reply in a bot's chat or a Chief chat that is meant for the user and that they have not read: a bot's answer to them, a scheduled report that reached them, a run that couldn't finish, or a Chief reply. A run another bot or the Chief started, and a quiet run (every scheduled run of a job set to tell the user nothing among them), are never one. The botdot server decides it, the same for every app.
_Avoid_: unread message, notification, badge

**Catch-up line**:
The one line under the Chief's row after the app was away for 4 hours or more: what matters most, naming up to two bots and never counting ("Web Surfer and Coder wait for your OK", "Research's report is ready"). The botdot server writes it by rules, without a model; each app decides when to show it, and it goes once the user opens what it points to or the Chief's chat, or when nothing waited as they came back. It is botdot's state line, not a message: it is in no chat, rings nothing and counts against none of the Chief's limits (ADR 299).
_Avoid_: summary, digest, notification, banner

**Home-screen widget**:
The phones' own word, used only for this: the small panel the owner puts on the phone's home screen. In one row it shows the head of each bot with something in Needs you, in its colour and hat, never a number (more than five end in a mark for "more"), and under them the first line of the Chief's latest unasked message; a tap opens that bot's chat or the Chief's. With nothing waiting it shows the Chief's head and name. It is a window: nothing can be answered or changed from it (ADR 301).
_Avoid_: tile (a tile is on the Board), card

**Working line**:
The one line under a working bot's chat and in its row in the list, with Stop beside it. The botdot server decides its text and changes it as the run goes on ("Reading nytimes.com", "Starting its computer"); it starts with the opening line when the bot wrote one. The server keeps it only while that run is going on, and it is gone when the answer arrives. A member's turn in a group has one too, under its name, and the Chief of Staff's line while it replies reads the same way: its opening line first, then the server's words for what it is doing. A script job has none: it has no run while its script runs. It is never a new reply and never part of the chat.
_Avoid_: status message, progress message, narration

**Opening line**:
The one short line a bot or the Chief of Staff may write before work that uses tools, saying what it is about to do ("Checking the weather in Brussels"). It is the working line's first text: the apps show it under the chat and as the bot's preview in the list until the botdot server has later words for the run. It is never a new reply and never part of the chat.
_Avoid_: status message, progress message, narration

**Reply draft**:
A bot's, the Chief of Staff's or a group member's reply as it is being written, shown in the place of that reply and growing there while the run works, in the chat that is open. Only the reply: never the opening line, text before a tool call, its answer buttons or a pass. The reply takes its place when the run ends. It is never a new reply and is kept nowhere.
_Avoid_: streaming message, typing indicator, partial reply

**Voice conversation**:
The owner talking to one bot, or to the Chief of Staff, hands-free and back and forth, in that bot's chat or a Chief chat on the web page and in the phone apps: what they say is heard by ElevenLabs' speech to text and sent as their message (marked as spoken), and each finished sentence of the reply draft is read aloud. It needs the owner's own ElevenLabs key, saved in Settings. A spoken message is an ordinary message of the chat and an ordinary run of the bot, or an ordinary turn of the Chief. While the reply gets going the voice says a short **filler** ("Mhm.", "One moment.", later "Still on it."), or, after a long silence, what the bot is doing now in the first person ("Saving a file on my computer.") when its working line is one of botdot's fixed phrases: not a message, never in the chat and never sent to the bot or the Chief, and no name of a site, file or bot is ever said. ADR 328.
_Avoid_: call (a call is a job's), voice chat, dictation, voice mode

**Answer view**:
What a bot or the Chief of Staff draws in its answer when a chart, a table, KPIs or the like are clearer than text: one `ui` fence holding components from the catalog the server hands out, drawn by the apps in their own theme with its numbers' source beside them. Prose stays the default. A view only shows and, with inputs and buttons (wave 2), sends the owner's own plain message; it never approves, runs or changes anything. A number in it can be bound to a tile of the Board and then stays live in the open chat, the tile being its source. A table a bot writes in Markdown is drawn as the view's table, whatever the model wrote. ADR 264, ADR 265.
_Avoid_: card (a card waits in Needs you), widget, generative UI

**Plan**:
The steps a bot or the Chief of Staff writes down for work of several steps, each done, at work or to do. The owner sees it above the message box while the work goes on, folded under the reply once it is done, and as "Stopped at step N of M" when the work was stopped or failed before its steps were done, until the owner dismisses it. Only what the bot wrote with its plan tool is a plan, never steps it lists in a reply. It is never a new reply. Not the Chief's proposal to build a bot, which waits for Approve.
_Avoid_: todo list, task list, checklist, progress

**Look**:
A Chief of Staff turn the botdot server starts by itself, a few times a day outside quiet hours, in which the Chief only reads (what it knows about the user, and the web) and decides whether there is one thing worth telling them. It ends with one unasked message or with nothing, and nothing leaves no trace.
_Avoid_: heartbeat, check-in, proactive turn

**Question of the Chief's own**:
The one question a plain look may ask the owner to learn something the Chief does not know: about a person, a project or a habit that keeps coming up in their chats or mail and that no note explains ("You mention Anna often: co-founder or client?"). At most 25 words, with answer buttons whose last is "Don't ask me these", at most one a day and three in 7 days, and the same topic not again for 60 days. What the owner types in answer is their own word; a tapped button is not (ADR 288, ADR 305). "Don't ask me these" switches it off until the owner says otherwise. Not a card of questions, a bot's question (that is "Asks") or an offer.
_Avoid_: survey, onboarding question (a new owner's first questions are another thing), poll

**Answer watch**:
A watch botdot sets by itself, with no model, when the owner's tap sends a prepared mail: a mail from the first recipient with that subject, for 3 days, a chip at the end of the Chief's chat. An answer ends it quietly. No answer is an item of kind `noreply` for the next plain look, which may offer one step, a nudge, with a no last (ADR 311). It has a limit of its own, 10, beside the 10 the Chief may set.
_Avoid_: follow-up reminder, read receipt, tracking

**Owner's hours**:
For each hour of the user's own day (the time zone of their quiet hours), how many messages they sent and how many unasked messages of the Chief of Staff they answered or rated (each once), over the 28 days before today, older days dropped. Counts only, never what they wrote, in a file of its own that the front door is not sent (ADR 297). With 14 days or more of it in that window and no times the user named, the looks between the brief and the close are placed in the hours they are there, instead of spread evenly over the day.
_Avoid_: activity (that is the front door's count per day), usage pattern, schedule

**Long hand-off look**:
Every fourth look of the kind that offers one bot or scheduled job for what the user keeps doing, which reads the last 90 days instead of 7, for what comes back every month or every quarter (an invoice, a report, a tax form, a renewal), and says the rhythm and the days that show it. The three before it read the last 7 days. It only reads, like every look. See `docs/decisions/2026-12-07-the-long-hand-off-look-reads-90-days.md`.
_Avoid_: monthly look, quarterly review (a project's review is another thing)

**Appearance**:
How the web page and the phone apps are drawn on one device: System (the default, light on a light device and dark on a dark one), Light or Dark whatever the device says. The owner chooses it in Settings, on the web page and in the phone apps, and it is kept on that device only, never in the account, so a phone and a computer may differ. The desktop app shows the web page, so it has the web page's choice. The admin page follows the web page's choice in the same browser. The sign-in page, the drop page and the offline page follow the device. See `docs/decisions/2026-12-06-the-appearance-is-chosen-in-settings-system-light-or-dark.md` and `docs/decisions/2026-12-15-the-admin-page-follows-the-web-pages-appearance.md`.
_Avoid_: theme (the stylesheet's and the code's word for the colours themselves), dark mode switch, look (a Chief of Staff's own turn)

**Unasked message**:
A message the Chief of Staff wrote to the user after a look, without being asked: a follow-up, a tip, a fresh find or a joke tied to what the user asked about, at most 8 a day to start with and 10 at most (ADR 175). It is a Chief reply like any other, so it counts as a new reply, and it is the only kind of message the user can rate with 👍 or 👎.
An unasked message can be marked as **a question of the Chief's**: one it asks to learn something about the user. What the user types in answer is their own word (a note saved from it first, with their words quoted, is theirs); a tap on one of its answer buttons is the Chief's text, not theirs (ADR 288).
An unasked message that ends with answer buttons and has no card (no mail draft, prepared action, "Remember these" card or card of questions) has them on its notification too, beside Reply: at most 3, each the text a tap sends, which Android draws two of and a browser as many as it allows. A tap there and one in the chat send the message's own text once, with one key per message, and the answer is the first one given (ADR 300).
_Avoid_: proactive message, nudge, push, tip of the day

**Interview**:
How the Chief of Staff gets to know the user: 3 to 5 questions, one at a time, each with a **Skip** button, then a proposal of a first team (2 to 4 bots, each with one job and what it never does) the user can create, change or leave (ADR 304). A new account's first Chief chat opens with the first question; the user of any account starts it by asking the Chief to "get to know me". Two skips in a row end it. What the user types in answer is saved as notes with their own words quoted. It is not the get-to-know-me look, which reads the user's mail and calendar once and makes three proposals (ADR 290).
_Avoid_: onboarding, wizard, questionnaire, survey

**Handed item**:
One thing a bot noticed in its work that the user did not ask about, which it hands the Chief of Staff to raise (ADR 296): up to 200 characters, and how many days it matters (2 by default, 7 at most). It is not a message and not a card: the Chief is told it, with the bot's name and whether the bot had read outside content, in a plain look, and decides whether to say it. When it does, the message names the bot and counts as one unasked message of the day. It starts no look, a bot hands over 3 a day and has 10 waiting, and it is gone when it was said, when its days are over or when the bot takes it back. Facts about the work only: how the user's days go is the Chief's alone to notice (ADR 212).
_Avoid_: alert (a tile's alert is another thing), notification, report (a scheduled job's), suggestion (a card that waits for Approve)

**Meeting follow-up**:
An unasked message a look may write after a meeting of the user's calendar that had another person in it, lasted 15 minutes or more and ended in the last 3 hours (ADR 294): it names the meeting and who was there and offers one step (add the to-dos, draft the follow-up) as answer buttons, the last one a no. It is an offer: the user's tap starts the work, and a no is remembered as every no is. It starts no look of its own, and an owner who never answers these stops getting them. With Fireflies or Zoom connected, botdot reads the meeting's own notes (a summary and action items, kept in memory until the follow-up closes) and the offer says what they say (ADR 312).
_Avoid_: minutes, recap, debrief

**Due task**:
A task in the user's connected Todoist, Linear, Asana, Google Tasks, Jira, ClickUp or Trello, assigned to them, that is due today or overdue (ADR 314, ADR 316). botdot reads these by itself every 15 minutes and the next look is told of them, as of a project's to-do that is due. It is the app's own word: not a bot's job, its main assignment or a project's to-do.
_Avoid_: to-do (a project's), job, reminder

**Money item**:
Something in the user's connected Stripe, QuickBooks or Xero that needs them, which botdot reads by itself once an hour (ADR 315): a Stripe dispute that needs an answer, a Stripe payout that failed in the last 7 days, or an invoice the user sent that is past its due day and not paid (at most the 5 oldest per app). The next look is told of it; the amounts and the customers' names are put to no outside service. botdot only reads: it answers no dispute, refunds nothing and sends no reminder to a customer.
_Avoid_: bill (what the user owes is not read), alert (a tile's alert is another thing), payment reminder

**Week look**:
The unasked message a look writes at the week ahead (ADR 298), on Sunday evening in place of the close of the day (the last look of the user's waking day), or, when the user moved it, in Monday's first look in place of the brief: at most about 120 words in up to three parts, what is **fixed**, the **tight spots** (two things at once, a day with no gap, a deadline on a travel day) and what to **prepare**, ending at most with one offer as answer buttons. It reads the next 7 days of the user's calendar (no mail), their running projects' to-dos and events and the notes whose day falls in them. A week with nothing in it leaves no message. The user turns it off or moves it by telling the Chief (`weekAhead`).
_Avoid_: weekly plan (a project's plan for its work is another thing), weekly review, week summary

**Meeting prep**:
The unasked message a look writes when botdot starts it for a meeting in the user's calendar with another person in it, within the hour (or within two, when Jev says it cannot wait) (ADR 295): up to three parts, **who** is in it, the **last** mail thread **with them** and what is **open** (their to-dos and notes that name the meeting's project or its people), at most about 150 words, ending with the meeting's web address and, at most, one offer as answer buttons. A part with nothing in it is left out; with all three empty it is the plain line of any look. It is a message and nothing is kept in a page. A meeting with no one else in it gets the plain look.
_Avoid_: briefing, agenda, meeting notes, pre-read

**Facts card**:
The card under the message of the one look that gets to know the user from 30 days of their mail and calendar (ADR 290): up to 8 facts it read, each a line the user can strike out, with Remember these and Not now. The user's tap saves the lines kept as shared notes, with no model, marked as read from their mail (not as something the user said) with the topic "from your mail"; a fact that is a note already is not saved twice. The message keeps its own answer buttons under the card.
_Avoid_: profile card, onboarding card, memory screen

**Declined offer**:
An offer of the Chief of Staff's or a bot's that the user answered with a no: any answer button but the yes, a proposal or a tile suggestion turned down. botdot keeps one record of every offer the user answered, with the offer, who made it, when and the answer (ADR 292). A no holds 90 days for every kind of offer and for everyone: the Chief and every bot are told it, and the server refuses what it can name. After 90 days an offer may come back only with something new since. A yes is kept in the record too, and words typed after an offer are kept as text and are neither. A declined permission, tool or app is a request and not an offer here: it keeps its own 7 days or 24 hours.
_Avoid_: blacklist, muted offer, dismissed

**Checkup**:
A Chief of Staff turn the botdot server starts by itself on the days and at the time the user set (weekday mornings unless they say otherwise), in which the Chief only reads how the bots did since the last checkup: the chats the user started, the jobs, the messages between bots and the Board. It always runs and may always search the web, and has no switch for either. It asks no bot. It ends with at most three proposals, each with its evidence, or with nothing. It is not a look: its message is not an unasked message, is not rated and does not count toward the Chief's unasked messages a day.
_Avoid_: fleet checkup, healthcheck, fleet report, audit

**Replay**:
A past task of a bot run again by the botdot server to try a change before the user sees it: once with the bot as it is and once with the change, each with tools that only read, so it sends, saves and changes nothing. A judge picks the better reply, measured against what the user did with the reply then. A replay is no run of the bot: it is in no chat, no history and no Needs you.
_Avoid_: eval, shadow run, benchmark, simulation

**Proposal**:
One change the Chief of Staff suggests after a checkup: a rule, a skill, a bot, a job or a tile, with the day and the words that show why. Nothing changes until the user picks it; their pick is the yes.
_Avoid_: recommendation, suggestion, finding

**Read position**:
The time up to which the user has read a chat, kept by the botdot server. A chat is read while an app shows it and is in front.
_Avoid_: last seen, read receipt

**Steer**:
The owner's press on a waiting message of a working bot, of the Chief of Staff or in a group: the run or reply that is going reads it at its next tool call, in place of starting it as a run or turn of its own later. In a group only a run of the busy member in that group takes it. Until then it shows "Steering…" and can still be taken back (ADR 040, ADR 253).
_Avoid_: interrupt (Stop ends the run), inject, push

### Memory

**Note**:
One thing a bot, the Chief of Staff or the user chose to keep: a short sentence that names its subject. Nothing is kept that nobody saved.
_Avoid_: memory (that is all of a bot's notes and past runs together), fact, memory item

**Shared note**:
A note about the user as a person that every bot reads ("Lives in Brussels").
_Avoid_: global memory, user memory, shared memory entry

**Chief's note**:
A note the Chief of Staff keeps for itself, about how the user wants the team run ("Ask before creating a bot"). No bot reads it.
_Avoid_: system note, admin note

**File a note**:
What the Chief of Staff does with something the user tells it: save it where it belongs, for all bots, with the bots it is about, or for itself.
_Avoid_: route, assign, distribute

**Pinned**:
Of a note: in every prompt of its bot. A note that is not pinned is searchable: the lookup and recall find it.
_Avoid_: active, core, always-on

**Source**:
Who said a note: the user (shown as "you said"), the bot itself, or the bot after it read outside content. The botdot server sets it; a bot never does. A note is the user's only when it also holds the user's own words: the bot quotes them, and the server looks for them in what the user wrote (ADR 278).
_Avoid_: author (who last wrote the note), confidence, trust level

**Quote**:
The user's own words a note rests on, copied exactly by the bot that saves it. The server checks that it is found in what the user wrote that run was handed, and keeps it nowhere.
_Avoid_: evidence, proof, citation

**Outside content**:
Anything a run read that neither the user nor the bot wrote: a web page, a connected app, a command's output, a file or message from someone else.
_Avoid_: untrusted input, external data

**Passing state**:
Something true about the user for a time ("in Berlin this week"), kept as a note with the day it ends.
_Avoid_: temporary memory, expiry, TTL

**Date**:
The day a note is about (a passport that expires, a birthday), with how many days ahead it matters and whether it comes every year. The Chief tells the owner of it when it comes near; the note is not removed. A passing state's end is no date.
_Avoid_: reminder, deadline, expiry

**Person note**:
A note about a person the user names ("Anna Nowak is my accountant"): their name and up to five mail addresses beside its words. It is saved and changed by chat, like any note; there is no screen of people.
_Avoid_: contact, address book, profile

**Matters**:
What the user says of a person on a note about them ("only write me for mail from my boss"): a new mail from one of their addresses starts a look (no more than 3 looks in a day), and the look puts it first. Only the user's own word sets it (ADR 307): a bot's conclusion, a note read from the mail or a mail itself never does, and only the user changes who matters.
_Avoid_: VIP, important sender, priority contact

**Site**:
The website a note is about, saved as a host ("energa.pl"). The note arrives with the page when its bot opens that site, or one below it, in its browser. A note about no website has none.
_Avoid_: domain, URL, tag

**Remove**:
To take a note out of every bot's reading because it is no longer true, replaced or ended; it can be brought back for 30 days.
_Avoid_: delete, archive, soft delete

**Forget**:
To erase a note for good, with its history, and leave the runs that held it out of everything a bot or the Chief of Staff reads.
_Avoid_: delete, remove

**Left out**:
Of a past run: read by no bot and no Chief of Staff tool, though still in the user's own chat history.
_Avoid_: excluded, hidden, "Don't recall"

**Lookup**:
The few notes and past runs the botdot server adds to a prompt by itself because they match the request.
_Avoid_: retrieval, RAG, search

**Recall**:
A bot's own search of its notes and past runs, when it asks for it.
_Avoid_: lookup, search (the user's search over all chats)

### Where botdot runs

**botdot server**:
The program that holds one account's bots, their data and the web page. Every account has its own, behind the front door of the machine it runs on; every app is signed in to exactly one account at a time.
_Avoid_: Server, backend, host, instance

**Account**:
One person's own botdot: their Chief of Staff, bots, groups, memory, Vault, Board, Needs you and settings, signed in to Claude with their own login. A machine botdot runs on holds one or more, and nothing in one account can be seen or reached from another.
_Avoid_: tenant, profile, workspace, user (in text for the user)

**Front door**:
The one program on a machine that people reach: it signs them in, takes sign-up links, serves the admin page and passes each signed-in person to their account's botdot server.
_Avoid_: proxy, gateway, router

**Admin**:
The person who runs the machine botdot is on: they create accounts with sign-up links and set how much of the machine each may use. The admin has an account of their own like anyone else, and sees nothing inside other accounts.
_Avoid_: operator, owner (a person owns their account), host

**Admin page**:
Where the admin creates and revokes sign-up links, suspends or deletes accounts, sets their share of the machine, sees its load, gets botdot updates for all accounts and reads the Feedback owners send. It never shows what is inside an account, but for that Feedback: what an owner wrote to the admin, and the screenshots they added, on purpose.
_Avoid_: dashboard (the Board's old name), admin panel, console

**Feedback**:
A bug report or a feature request an owner sends the admin of their machine with the icon beside Settings, on the web page or in the phone apps. It holds what they typed and up to three screenshots they added on purpose, with their account's name, the time, the app they use and botdot's version, and the admin reads it on the admin page and sees each screenshot whole. On a managed machine the fleet console is that admin, and its operator reads it there ([ADR 164](docs/adr/164-a-managed-machines-feedback-goes-to-the-fleet-console-through-an-outbox.md)). Where the machine says yes to Feedback to the developers, it goes to botdot's developers instead (a self-hosted machine leaves out the account's name and the time), and the owner sees its status ([ADR 259](docs/adr/259-feedback-goes-to-botdots-developers-through-a-relay-when-the-machine-says-yes.md)).
_Avoid_: ticket, issue, support request, bug report (for both kinds)

**Feedback to the developers**:
The one switch that sends every Feedback of a machine, or of a managed account, to botdot's developers instead of an admin. The admin sets it for a self-hosted machine; each owner on a managed machine is asked once. The developers read each report, publish what is worth it as a public GitHub issue without the owner's personal details, and never publish a screenshot.
_Avoid_: telemetry, crash reporting, sharing, opt-in (as a noun)

**Feedback relay**:
The developers' service that receives Feedback from self-hosted machines, keeps it private until a developer publishes it, and answers each machine with its reports' statuses.
_Avoid_: proxy, bug tracker, issue bot

**Report status**:
Where one Feedback stands, as its owner sees it in My reports: Sent, Seen, Fixed in a version, or Won't fix with one line from the developers. Once the account runs the version it was fixed in, the apps say so once.
_Avoid_: ticket state, resolution

**What's new**:
A short note per release, written by hand, that the web page and the phone apps show once after an update: a title and 2 to 4 points in plain words. Closed once, it is gone in every app of the account.
_Avoid_: changelog, release notes, patch notes

**Share**:
How much of the machine one account may use: CPUs, RAM and disk. Its CPUs and RAM are also the limits of the account's one computer. The admin sets the default share and may give one account its own. Nothing in the account shows it: its work slows down, and a full disk fails a run with "No space left on the server".
_Avoid_: quota, plan, limits, tier

**Sign-up link**:
A link the admin makes on the admin page and hands to one person; opening it creates one new account and its passkey. It works once and ends after 7 days or when the admin revokes it. A fresh install prints the first one, which makes the admin's own account.
_Avoid_: invite, invitation, registration link

**Sign-in link**:
A link the admin makes on the admin page for an account that exists, for its owner who lost every device: opening it makes a new passkey for the same account. It works once and ends after a day.
_Avoid_: recovery link, reset link, magic link

**Suspended**:
An account the admin paused: its botdot server and the account's computer are stopped, its data is kept, and its owner sees only "Your account is paused by the admin" until the admin resumes it.
_Avoid_: disabled, frozen, locked, banned

**Self-built botdot server**:
A botdot server whose images were built from the source on its own machine instead of downloaded as botdot's signed images. It is updated by pulling the source and building again; on a machine of several accounts the admin page's Update then moves every account to what was built.
_Avoid_: local build, dev build, unofficial build

**Own PC**:
A PC of the owner's own (a spare machine running Ubuntu 24.04 Server, one they would reinstall) that the owner links to the account in Settings → Computer with Advanced on, as a third place for the account's computer beside This machine and the Boat PC ([ADR 330](docs/adr/330-an-own-pc-is-linked-by-a-one-time-code-and-a-connector-that-dials-out.md)). The owner pastes one line in a terminal on it; a one-time code (ten minutes, one use) is traded for its key, and a **connector** (one Python file under systemd, as root) dials out to botdot and stays connected, so nothing on the PC listens and no port is opened. Settings shows it Connected with its name, CPUs and memory, or Away since a time; Remove tells the connector to stop. One own PC per account. Only the owner links or removes it: the Chief may read its state, never change it. Once linked, the owner may choose it as the account's computer (`Own PC` as the place, [ADR 331](docs/adr/331-the-bots-commands-and-files-work-on-an-own-pc-through-the-connectors-calls-and-an-away-pc-is-said-never-covered.md)): the bots' commands and files then run on it, as the user `box` in `/workspace/<bot id>`, through the connector's calls; a PC that is away is said to be away and nothing runs on another computer instead. The owner's Files shows a bot's folder there, and a job that starts on a file reads it, while it is connected; a project's folder stays on This machine's computer, reached by the bot with the project file tools ([ADR 334](docs/adr/334-the-files-panel-and-a-jobs-folder-follow-a-bot-to-the-own-pc-and-a-projects-folder-stays-on-the-accounts-computer.md)). The bots' folders may be copied there and back with the move ("Copy files", [ADR 333](docs/adr/333-a-bots-files-are-copied-to-and-from-an-own-pc-and-a-bot-may-have-it-as-its-own-place.md)), and one bot may have the PC as its own place under Advanced, where the same rules hold for it as for the account's place (its folder in Files, a project's folder staying on the account's computer); Remove puts the bots back on the account's place with empty folders, after telling the owner how many. Its screen and browser for each bot (a screen of its own, resting after 30 minutes unused) are there too, on a kit botdot puts on the PC from the desktop image's own files, with nothing listening beyond the PC's own loopback; botdot sets the PC up and puts the kit there only while the PC is in use (the account's place is it, or a bot has it as its own place), as it connects or when the place is switched to it, so a PC that is linked and left unused is not touched ([ADR 332](docs/adr/332-an-own-pc-has-a-screen-and-a-browser-for-each-bot-on-a-kit-botdot-puts-there.md)). The owner watches that screen and takes control of its mouse and keyboard in botdot's own viewer, as on the account's computer, through a byte stream the PC's connector opens to the screen's loopback port (call 7): the screen does not rest while it is watched, Take control counts as taking over, and a PC that is away, a screen that is off or a connector too old for it is said in the viewer ([ADR 335](docs/adr/335-the-owner-watches-and-takes-control-of-an-own-pcs-screen-through-connector-call-7.md)).
_Avoid_: VM, server, own machine, remote machine, agent (the connector is not a bot)
