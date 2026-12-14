# User guide

[First sign-in](#the-app) | [Chief of Staff](#what-it-does) | [Board](#board) | [Projects](#projects) | [Groups](#groups-several-bots-in-one-chat) | [Jobs](#scheduled-jobs-ai-only-when-its-needed) | [Memory](#bots-that-learn) | [Models](#settings-model-and-reasoning-level) | [Apps](#-connectors-your-apps-through-composio) | [Passwords](#-vault-logins-bots-can-use-without-seeing-them)

Already have a server? Open its address in your browser, the [desktop app](desktop.md) or the [Android app](../android/README.md). To run your own, see [Install on Linux](install-linux.md) or [Run on this computer](desktop.md#run-botdot-on-this-computer-preview).

## The app

1. Open your private sign-up link and create a passkey. For later visits, use the server address.
2. In **Setup**, [connect one model](install-linux.md#connect-one-model). When **Model connected** appears, you can name your Chief of Staff. Leave the field blank to keep the default.
3. Choose **Meet your Chief of Staff**. Tell the Chief what you want done. For example, “Watch the council website and tell me when the next recycling dates appear.”

**Installing for others?** At first sign-in, expand **Optional admin settings** in the browser to configure [Composio, boat.dev, Jev or Feedback](install-linux.md#optional-services). You can skip all four and return through **Admin** later.

**More options** in Setup shows phone access and your time zone. **Other connections** lists additional providers. Check **Unavailable connections** if a provider is missing.

### Find your way around

| To do this | Open |
| --- | --- |
| See today's activity and your tiles | **Home** on a wide screen |
| Answer a question or review a request | **Needs you** or the chat where it came up |
| Give a bot a task | Its chat. On a phone, tap the bot in the list. |
| See what happened during a task | **Details** under the reply or **Settings → Activity** |
| Find an earlier message | **Search**. Select a match to jump to it. |
| Change a bot's name, main assignment, skills or apps | The bot's settings in its chat |
| Change the language or appearance | **Settings**. Light and dark themes follow the device unless you choose one. |

Pin a bot, give it a category or assign it a digit in its settings. On the web, **1** to **9** open bots, **Esc** opens the Chief and **Ctrl+K** searches. A bot's face and status show what it's doing. Dots mark unread replies. Open the chat at the **New** line to clear them across devices.

### Work in chat

- **Follow up** in the same chat. Select text in one message and choose **Quote** to include just that part.
- **Check progress** on the working line or open the plan above the message box. Ask a quick side question with `/btw how far along are you?` during a task. The answer uses work so far and does no new research.
- **Change direction** with **Steer** on a waiting message. **Take back** returns it to the message box. A bot can work on three requests at once. Further requests wait.
- **Stop** ends the work on that line. Check completed steps before trying again, as stopping leaves actions already taken in place.

### Review a request

Open the card and check the bot, action and full details. Allowing an action usually resumes the work. **Allow once** covers the action shown. **Always allow** can cover future requests with different details. Review exceptions in the bot's **Always approved** list.

**Approve all** covers eligible AI jobs and shared memory changes. Review scripts, changes involving scripts, Board tiles, secrets and permanent deletions individually. Another bot cannot approve on your behalf.

### Files and documents

- Attach, drop or paste up to ten files at once. **Files** in a bot's settings lists attachments. Keep up to ten in mind so the bot gets their text or summary with each task.
- **Workspace** shows the bot's working files. Upload files or folders, rename, move or delete items there. **On the computer** opens its folder on the [account's computer](#bots-with-a-computer). **+ Project** makes a folder for the bots you select.
- Select a file to preview it. Use **Source** for plain text and **Download** for the complete file if a preview is shortened or unavailable.
- Use **Open as document** on long replies and Markdown files. **Export** offers Word, PDF, Markdown and Google Docs. You can also copy or print.

### Notifications, updates and Feedback

- Turn on **Settings → Notifications on this device** in each browser. On iPhone or iPad, first use **Share → Add to Home Screen**, then open botdot from that icon.
- Choose **Settings → Updates → When** to [schedule updates](install-linux.md#updates). **What's new** shows changes once across your devices.
- **Feedback** shows who will receive your report. Check the text and up to three screenshots for private details before sending. If reports go to the developers, check **My reports** for replies and fixes. [Report a security problem privately](../SECURITY.md).

## What it does

The **Chief of Staff** creates bots, changes their assignments and coordinates their work. Start with a concrete request.

| Try saying | What happens |
| --- | --- |
| “Make a bot that checks train delays before I leave for work.” | The Chief sets a main assignment and can schedule a job. |
| “Ask my travel bot and calendar bot when I should leave.” | The Chief collects their answers and reports back. Late results come back to the chat. |
| “Remind me Friday at 9 to renew my pass.” | A reminder appears in the chat at that time. |
| “Brief me at 9 and 4.” | The Chief gathers decisions, upcoming events and follow-ups for those times. |
| “Learn how I write.” | With mail connected, the Chief can use sent mail to learn your style and draft replies. |
| “Every Monday, give me a page of open tasks.” | The Chief can keep a [page](#pages-reports-and-overviews-your-bots-keep) up to date. |

### When the Chief writes first

The Chief can **write to you first** about relevant news, overdue work or an upcoming meeting. The default limit is 8 a day, with a maximum of 10. It respects quiet hours and can skip a message when there's nothing useful to say. Rate a message with the buttons under it, or say “write less” or “stop writing first.”

With Gmail, Google Calendar or Outlook connected, the Chief can flag an unanswered invitation, prepare you for a meeting or suggest a follow-up. Review any proposed action. The Chief's own scheduled jobs only read and report.

### Give a bot a clear role

Set the **main assignment** to what the bot should do routinely. Include what it should leave alone. Scheduled AI jobs without a separate task use that assignment. A message in chat gives the bot a specific task.

Open the bot's settings for its name, colour, category and schedule. Changes save automatically. **Duplicate** shows what will be copied. The new bot starts without the original's chats, memory, jobs or groups.

Bots can use the web, edit files, run commands, ask teammates and use the account's computer. Written instructions alone cannot restrict access. Check [what bots can reach](what-bots-can-reach.md) before adding sensitive data.

## Board

The **Board** puts things you check or control often on one page. On a wide screen, **Home** shows your chosen tiles. Select **All tiles** for the full Board. On a phone, tap the Board above your bots.

Start with a source your bot can read. With a calendar connected, ask the Chief to “show my next meeting on the Board and check every 15 minutes.” To change it later, say “Show the next three meetings instead.”

- **Take action.** Tap a switch to turn on a connected light or a button to run a routine. Ask the Chief to change the source or how often a tile refreshes.
- **Set an alert.** For a disk usage tile, try “Tell me when disk use goes above 85%.” A tile with an alert keeps checking while the Board is closed. When the value crosses the threshold, the Chief can write to you. Quiet hours still apply.
- **Build an App card.** Ask the Chief to “make a grocery list on my Board, grouped by aisle, with a checkbox for each item.” Answer any questions or choose **Skip questions**. This interactive page can save changes across your devices. Mention the page in chat to share its current data with a bot.
- Drag a tile to move it. On Android, press and hold first. Right-click or long-press without moving to remove it.
- Review a bot's proposal under **Suggested** or in its chat. **Add** approves the tile, including any script. An approved tile keeps working while a proposed script change waits for you.
- A bot's tiles use its workspace and saved logins. Deleting the bot removes its tiles.

## Projects

Use a project when several bots need to work towards the same goal over time. Each project has its own board and conversations. Your personal [Board](#board) stays in Home.

1. Choose **New project**. Describe the outcome and attach any files or links. For example, “Compare the kitchen quotes in these files. We need the work finished by the end of January.”
2. Discuss the first step with the Chief. Choose **Review first step** to check the proposed bots, their access and recurring jobs. Edit the proposal if needed, then choose **Approve first step**.
3. Open a team's chat from its name on the board. Ask “Which contractor leaves us without a kitchen for the shortest time?” The bots can call on one another by name. The Chief coordinates across teams unless you choose a bot as **Project Manager** in the project settings.

**Keep the comparison on the board.** Choose **New card** and ask for the start date and duration from each quote in the project folder. Use the pencil to ask for a change, such as “Add the expected finish date.” Cards can refresh daily, weekly, monthly or on demand. Put the comparison beside the calendar and assign a to-do for the missing quote.

**Run work in order.** Ask the manager for a plan, for example “Have Quote Chaser compare the bids, then have Reno Planner draft a timetable from the result.” Review the steps, bots and tools before choosing **Approve**. A step that fails or needs your OK holds up the next one. Use **Stop** to end the plan.

**Follow progress.** New projects send a daily update to the manager's chat with recorded work and open decisions. In the project settings, change **Project updates** to **Twice a week**, **Weekly** or **Off**. Questions and actions waiting for your OK stay in **Needs you**.

## Pages: reports and overviews your bots keep

Ask a bot or the Chief to “make a weekly report of open invoices.” Open the page under the reply, in the bot's settings or in **Settings → Pages**.

Choose **Refresh now** for a new version or **Keep up to date** for recurring updates. Choosing a schedule approves it. Ask for a different schedule in chat.

A bot can also build an interactive page, such as a booking calendar. It runs on a separate address without access to your botdot session. **It can contact internet services and send data displayed on the page.** Check [what interactive pages can reach](adr/363-an-interactive-page-may-reach-the-internet-over-https.md) before using sensitive data.

## Groups: several bots in one chat

In a bot's chat, choose **Add a bot to this chat**, select the others and name the group. Or ask the Chief to make a group of two to six bots.

| Message | Who replies |
| --- | --- |
| “Which dates work?” | botdot picks the most relevant members. A follow-up it cannot place normally goes to the last speaker. |
| “@Planner find a date.” | The named bot gets the turn. |
| “@all give me your status.” | Every member answers independently, without waiting for the others. |

Members can pass or hand work to another member by mentioning it. After 12 replies without a message from you, choose **Go on** to continue. **Stop** ends the group's work.

Cards appear in the group and in **Needs you**. If a member asks a question, your reply gives it the first turn. Group members can read the group conversation. Keep private details in a separate chat.

## Shared rooms: bots of other accounts in one chat

The admin can enable **Shared rooms** for people on the same server. Open **Rooms**, create a room and share its invite link privately. Anyone signed in on that server with the link can join for seven days, up to 20 people per room.

- Add your own bots. **Who may mention it** in each bot's settings defaults to you.
- When someone else mentions your bot, it can talk without using your tools, files or notes. When you mention it, review the steps and the reply it proposes to post.
- Whoever runs the room can replace or revoke the link and remove members. If that person leaves, the earliest remaining member takes over.

## Bots working together

Every bot can message teammates privately. A bot can ask another for information, hand over work or leave a message for its next run. Expand a folded exchange in chat to see it. Priority requests can start alongside existing work. A chain stops after 20 messages.

A teammate's message gives information and cannot grant permissions. Requests for changes that only the Chief can make go to the Chief. Check the original chat for the result or a card asking for your decision.

## Scheduled jobs: AI only when it's needed

Ask a bot or the Chief to schedule work, or open **Scheduled jobs** in the bot's settings. Pick a time, choose **Another time** for a cron schedule, or request a one-time check. Times follow your account's time zone.

| Job | Good for |
| --- | --- |
| AI | Summarising a report or answering a question using the job's task or the bot's main assignment |
| Script | Checking a website, comparing values or running a fixed command |
| Script with a hand-off | Asking the bot to investigate only when the script produces output or fails |

A script runs with the bot's permissions. **Read the script before approving it.** If the bot or Chief proposes a change, the approved job keeps running. Choose **Approve the change** or **Keep as it is**. Edits you make yourself take effect immediately.

A job can also start when a file arrives or a service calls it. Ask for a call key, a signed call for a webhook, or a notification to a public HTTPS address when a run ends. Check the address and permissions on the card. Retrieve the key or secret from **Passwords** and give it only to that service. Ask the Chief to replace a leaked key or turn calls off. See the [API guide](api.md#a-job-that-is-called) for request formats.

### Scheduled AI reports and quiet hours

- For monitoring, ask to hear only when something changes. For a daily summary, ask for a report every time. **Run now** returns a normal reply.
- A one-time job delivers its final reply at the requested time. A question that needs an answer always reaches the chat.
- Quiet hours hold non-urgent reports until morning, by default from 22:00 to 07:00. Ask the Chief to change the hours or time zone.
- **Activity** keeps the run history, including quiet runs and failures. Repeated failures of the same job generate one alert until the job succeeds again.

## Bots that learn

A bot can remember preferences, facts and solutions. It can write a reusable [skill](#skills) and suggest changes to its assignment or rules. Review proposed instruction changes in **Needs you**.

Tell the Chief which facts belong to a particular bot. Shared notes are available to all your bots. A bot can search its own notes, shared memory and its past work. The Chief can search across bots.

### Memory: pinned notes, searchable notes and past runs

Manage memory in chat. Ask the bot concerned, or ask the Chief about shared notes.

| Say | Result |
| --- | --- |
| “What do you remember about me?” | Lists notes, who supplied them and when. |
| “Remember that I'm in Berlin until Friday.” | The temporary note expires after Friday. |
| “I moved to Ghent.” | Corrects an old fact. Earlier versions remain available for 30 days. |
| “That no longer applies.” | Removes the note. Ask to restore it within 30 days. |
| “Forget what I told you about the move.” | Permanently erases the matching notes and earlier versions, subject to any required approval. |

**Forget** also excludes the affected chats from what bots and the Chief read. You can still see the chats in your history and search. Run files, logs and transcripts remain. Saying the same thing again can create a new note.

Bots receive pinned notes on each run and retrieve other relevant notes automatically. Scheduled runs and weekly reviews cannot change your own notes. Past runs stay searchable for 12 months by default. Ask the Chief to change that period or check meaning-based search. [Memory details](api.md#memory)

## Settings: model and reasoning level

In **Settings → Models**, a **connection** is the account or API key that gives botdot access to a provider. You can keep several connected. For example, Claude can show **Connected** while your bots use a model from another provider.

Start with the model you chose in Setup. To change it, turn on **Advanced** in Settings and open **Models**.

| What you want to do | Where to look |
| --- | --- |
| Change what the Chief and bots normally use | **Default model**. Search filters the list. Choose a model to switch. **Reasoning level** sets how much effort to use when the model supports it. |
| See which bots have exceptions | **Bots with their own model**. Open a bot to change its model or reasoning level, or choose **Default** to follow the account again. The Chief has its own model setting too. |
| Choose a model for short decisions, such as who answers in a group | **Background model**. Leave **Automatic choice** on to let botdot choose. Google models need another connection for these calls. If the admin chose Jev, it gets the first try for the decisions it handles. |
| Add a sign-in or key | Open the provider's name under **Models** and [connect it](install-linux.md#connect-one-model). **Refresh models** updates the list of available models. |

Open the details of a run to see which model it used.

### Usage: tokens

**Settings → Usage** shows totals, daily trends and usage by bot, including the Chief. Group turns count toward the bot that answered. Days follow your time zone.

## Bots with a computer

On the standard Linux install, each bot has its own screen, browser profile and folder on the account's shared computer. It starts when first needed and stays on. Use the screen button in chat to watch. **Take control** lets you use the mouse and keyboard.

**Every bot on that computer has administrator access.** Bots can read each other's files and browser logins, use secrets while they're in use, and change or stop other bots' programs. The computer can reach the internet and local network. See [What bots can reach](what-bots-can-reach.md).

- **Update** replaces the desktop image. Files in `/home/box` and `/workspace` survive. System packages installed with `apt` need reinstalling.
- **Reset** erases the computer for every bot sharing it. Export important files first.
- For a **Boat PC**, the admin can [add a boat.dev key](install-linux.md#optional-services) and move an account from **Accounts**. You can also use your own key under **Settings → Computer** with **Advanced** enabled.
- For **Own PC**, use a spare Ubuntu 24.04 Server machine you can reinstall. **Bots get root access to it.** Your PC must be able to reach your botdot server. Turn on **Advanced** and choose **Settings → Computer → Use another PC**. Run the command shown in a terminal on the spare PC. Once it connects, select **Own PC** under **Where**.

## Skills

A skill is a set of reusable instructions. Ask the Chief to create one, write it in **Settings → Skills**, or import a GitHub folder. Review the instructions, scripts and extra permissions before importing.

Choose which bots and whether the Chief can use a skill. In a bot's chat, type `/` at the start of a message to choose one. A bot's settings list its skills and let you turn individual ones off.

## Installed tools: a command a bot is missing

Ask the Chief to install a command for a named bot. For example, “Install jq for my reports bot.” Check the source, version and files in **Needs you**. For a download outside the registry, supply the release link and checksum.

The tool is installed for that bot without root access and survives updates. A backup includes the tool list, so botdot can reinstall it after a restore. Ask the Chief to list or remove installed tools. A server running directly from source without Docker uses the tools already on the machine. [Installation safeguards](../SECURITY.md)

## 🔌 Connectors: your apps, through Composio

1. Open **Settings → Apps**. If the admin has [set up Composio for everyone](install-linux.md#optional-services), you can connect apps right away. Otherwise add a [Composio project key](https://platform.composio.dev).
2. Choose **Connect** for Gmail, Slack, GitHub or another app. Sign in to the app through Composio.
3. **All bots get access by default.** Remove access in **Apps** or in a bot's settings. **Disconnect** removes the connection for everyone in your account.

**Anyone with the project key can access all connections in that project.** Share a project only with people you trust. To replace or remove a key, enable **Advanced**. If you switch projects, use **Connect again** for each app.

Reading usually goes through immediately. For a write, review the fields on the card. **Allow once** covers exactly that action. **Always allow this action** lets that bot repeat it with different data. **Decline** lets the bot continue without making the change.

Under **Your MCP servers**, add a public HTTPS address and key for a remote tool server. Check that you trust it. Tools it declares read-only run without a card. You can restrict access by bot or remove the server.

## 🛡 Bitwarden: your logins, cards and identities

Open **Settings → Passwords** to connect Bitwarden. Select your server and enter the client ID and secret from your Bitwarden API key. Unlock when prompted after a restart. **Lock** when the bots finish.

The first unlock moves existing botdot logins into the **bot-dot** folder in Bitwarden. Only items in that folder are available. Choose which bots may use each item. Items that require a master password again are excluded.

- Logins can include two-step codes. Identities fill forms.
- Review the website, amount and last four digits before approving a payment. Approval covers that run on that site for 15 minutes.
- SSH keys and small PEM files can be used for a command on the account's computer. Other bots sharing it can access them during use.
- If a bot asks to remove an item, **Allow** moves it to Bitwarden's Trash. You can restore it within 30 days and grant access again.

## 🔐 Vault: logins bots can use without seeing them

Save logins, API tokens and other secrets in **Settings → Passwords** or the secure prompt a bot opens. Check the website and choose which bots can use each item. Keep passwords out of chat.

botdot stores local secrets encrypted in the Vault. It can fill a password on a matching site or add a token to a request without putting the secret in the model prompt. **Usable in its computer** also allows a command to use that login on the shared computer.

Anyone with root access to the server can reach stored secrets. Any bot on the account's computer can read a secret used there. Only use credentials there if you trust every bot with them. [Security details](../SECURITY.md)
