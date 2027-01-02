# User guide

[First sign-in](#the-app) | [Chief of Staff](#what-it-does) | [Board](#board) | [Projects](#projects) | [Groups](#groups-several-bots-in-one-chat) | [Jobs](#scheduled-jobs-ai-only-when-its-needed) | [Memory](#bots-that-learn) | [Models](#settings-model-and-reasoning-level) | [Computer](#bots-with-a-computer) | [Apps](#-connectors-your-apps-through-composio) | [Passwords](#-vault-logins-bots-can-use-without-seeing-them)

Already have a server? Open its address in your browser, the [desktop app](desktop.md), the [Android app](../android/README.md) or the iPhone app. To run your own, see [Install on Linux](install-linux.md) or [Run on this computer](desktop.md#run-botdot-on-this-computer-preview).

## The app

1. Open your private sign-up link and create a passkey. For later visits, use the server address.
2. In **Setup**, [connect one model](install-linux.md#connect-one-model). When **Model connected** appears, you can name your Chief of Staff. Leave the field blank to keep the default.
3. Choose **Meet your Chief of Staff**. Try “Make a Board list called Shopping with leeks, potatoes and cheese.” This first request needs no connected apps. Open the [Board](#board) and ask the Chief to add another item.

The first time you open botdot in a browser or app, a notice names the AI providers that get your messages and files, and says that what your bots read or do in apps you connect through Composio goes through Composio. Choose **Continue** to start. On the web, in the desktop app and on Android, **Not now** leaves your chats readable, and the notice comes back when you send something.

If you connected more than one provider, ask the Chief “Which model and provider will you use?” You can [choose a model for one bot or the whole account](#settings-model-and-reasoning-level).

**Running the server?** At first sign-in, expand **Optional admin settings** in the browser to configure [Composio, boat.dev, Jev or Feedback](install-linux.md#optional-services). You can skip all four. Open **Admin** (the shield near **Settings**) or go to `/admin` on your server to [invite people, manage accounts and set up backups](install-linux.md#manage-your-server).

**More options** in Setup shows phone access and your time zone. **Other connections** lists additional providers. Check **Unavailable connections** if a provider is missing.

### Find your way around

| To do this | Open |
| --- | --- |
| See today's activity and your tiles | **Home** on a wide screen |
| Answer a question or review a card | **Needs you** or the chat where it came up |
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

<a id="review-a-request"></a>

### Review a card

Open the card and check the bot, action and full details. Allowing an action usually resumes the work. **Allow once** covers the action shown. **Always allow** can cover future actions with different details. Review exceptions in the bot's **Always approved** list.

Bots can already run commands on the [account's computer](#bots-with-a-computer). To compare two photo collections without giving bots the photos, share lists of file names and checksums. Leave the drives disconnected and keep the logins to them off that computer. The model provider may still see the file names.

The button that approves several cards at once (**Approve 3**, for example) covers eligible AI jobs and shared memory changes. Review scripts, changes involving scripts, Board tiles, secrets and permanent deletions individually. Another bot cannot approve on your behalf.

### Files and documents

- Attach, drop or paste up to ten files at once. Keep up to ten in mind so the bot gets their text or summary with each task.
- **Files** in a bot's settings holds its attachments and working files. **On botdot** opens its folder on the server, **Computer** its folder on the [account's computer](#bots-with-a-computer), and **Kept in mind** the files it gets with each task. Upload files or folders, rename, move or delete items there. **New project** makes a folder for the bots you select.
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

With mail and calendar connected, the Chief can bring up a question from the last email before a meeting. Afterwards it can offer to draft a follow-up. You can also hear about overdue work or a [Board alert](#board) without opening the app. To see messages on your lock screen, turn on [notifications](#notifications-updates-and-feedback).

The Chief can **write to you first** during your waking hours. The default limit is 8 a day, with a maximum of 10. It respects quiet hours and can skip a message when there's nothing useful to say. Rate a message with the buttons under it or say “write less” or “stop writing first.”

The Chief's own scheduled jobs only read and report. If you use a ChatGPT plan, check [Allow background work](#manage-connections-and-background-work).

### Give a bot a clear role

Set the **main assignment** to what the bot should do routinely. Include what it should leave alone. Scheduled AI jobs without a separate task use that assignment. A message in chat gives the bot a specific task.

Open the bot's settings for its name, colour, category and schedule. Changes save automatically. **Duplicate** shows what will be copied. The new bot starts without the original's chats, memory, jobs or groups.

Bots can use the web, edit files, run commands, ask teammates and use the account's computer. Written instructions alone cannot restrict access. Check [what bots can reach](what-bots-can-reach.md) before adding sensitive data.

## Board

Use your personal **Board** for things you check or control often. A **tile** can hold a list you change in chat, show a reading from a service or run a command when you tap it.

**Find your tiles.** On a wide screen, select **Home** above the Chief. The pencil lets you choose which tiles appear on Home. **All tiles** opens the full Board. On a phone, tap the readings above your bots. If you have no tiles yet, start in the Chief's chat.

**Try a drive alert.** This example uses a server that already logs the percentage of disk space used.

1. Give the bot a source it can read, such as a copy of the log that updates in its workspace. Tell the Chief where the reading comes from and which bot can read it.
2. Ask “Put my photo drive on the Board. Check every five minutes and tell me if it goes above 85%.” If the Chief proposes a script, read the command in chat or in **Needs you** before choosing **Approve**. It runs with the bot's permissions.
3. Look for the bell on the tile. The first reading sets the starting point. A rise from 83% to 87% can prompt the Chief to write. Starting at 87% or staying above 85% won't trigger a new message. The tile keeps checking with the Board closed while your server runs. Quiet hours still apply.
4. Ask for changes in chat, such as “Raise the alert to 90%.” The existing tile keeps working while a proposed script change waits for your OK.

- **Arrange the Board.** Drag a tile to move it. On Android, press and hold first. Right-click or long-press for options such as resizing or removing it.
- **Review suggestions.** Under **Suggested** or in chat, **Add** approves the tile, including any script. A tile uses its bot's workspace and saved logins. Deleting the bot removes its tiles.
- **Control a device.** With a light connected, ask the Chief for a switch you can tap.

**Build an App card.** For a list you can tick off on your phone, ask “Build a shopping list app on my Board, grouped by aisle.” Answer any questions or choose **Skip questions**. An App card can save changes across devices. Mention the page with `@` in chat to give a bot its current data.

Building an App card needs the Chief to use Claude or a [provider that runs through Claude Code](install-linux.md#connect-one-model). An [interactive page](#pages-reports-and-overviews-your-bots-keep) can send data to other sites.

## Projects

A project keeps a team's work together over time. Its board can show a comparison, files, to-dos and a calendar while you continue talking to the team. Your personal [Board](#board) stays in Home. For one conversation with several bots, use a [group](#groups-several-bots-in-one-chat).

1. On the web, choose **+** on the left or tap the space name at the top on a phone. Choose **New project**. Describe the outcome and attach files or links. For the [photo archive example](../README.md#projects), attach two lists of file names and checksums. Ask “Check that every original has a matching copy. List any missing or changed files.”
2. Discuss the first step with the Chief. Choose **Review first step** and check each bot's main assignment, tools, apps, logins and recurring jobs. Request changes or edit the proposal. **Approve first step** sets up the team and starts that step.
3. Select the team's name to open its chat. In this example, the Librarian counts the originals and asks Copy Check to compare the lists. Expand the line with the bots' names to see how they reached their answer.

**Keep the result on the project board.** Choose **Add card** in the project's header and ask “Compare the two lists in the project folder. Count matching, changed and missing files.” Use the pencil to ask for a change. Refresh the card after replacing a list, or set a daily, weekly or monthly refresh. Assign a to-do for any missing files and give it a due date to see it on the calendar.

**Run work in order.** The Chief coordinates the teams unless you choose a bot as **Project Manager** in the project settings. Ask the manager for a plan, for example “Have the Librarian index each album, then have Copy Check compare that index with the new drive's list.” Review the steps, bots and tools before choosing **Approve**. Each bot gets the previous step's result. The next step waits if a bot fails or needs your OK. **Stop** ends the plan.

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

Ask a bot or the Chief to schedule work, or open **Jobs** in the bot's settings (**Scheduled jobs** on a phone). Pick a time, choose **Another time** for a cron schedule, or request a one-time check. Times follow your account's time zone.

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

**To find out what will run**, ask the Chief “Which model, provider and reasoning level do you and each bot use? What handles short background calls?” For a completed task, open **Details** under the reply to see the model recorded for that run.

In **Settings → Models**, your connected accounts and keys tell you which providers you can use. Your model choices determine which provider handles each task. Claude can say **Connected** while every bot runs on ChatGPT.

### Choose who uses which model

Start with the model from Setup. Turn on **Advanced** in **Settings** to see and change your selections under **Models**. Changes save automatically.

| Setting | What it changes |
| --- | --- |
| **Default model** | The model for the Chief and every bot without a model of its own. Check the provider beside the model name. **Claude Code's default** leaves the choice to Claude Code. |
| **Reasoning level** | How much effort a supported model can spend on a task. Keep the default for everyday work. Try a higher level for a difficult comparison if you can wait longer. The control can be hidden or disabled for models that don't support it. |
| **Background model** | Handles short decisions such as who answers in a group. A scheduled AI job still uses its bot's model. A script can run without a model. |

**Check individual choices.** The list of bots in **Models** includes any bot with its own model or reasoning level. Open a bot to see which setting differs. The Chief's own choices are in its chat settings.

**Give one bot a different model.** With a ChatGPT model as **Default model**, open the Librarian's chat, select its name and open **Model**. Choose a Claude model there. The Librarian now uses Claude. Copy Check and the Chief keep using ChatGPT if both follow the default. Change the Chief the same way from its own chat.

To follow the account again, choose the first option for **both** model and reasoning level where available. On the web, **Default** can show the current choice in parentheses. A bot with its own model can still use the account's reasoning level when that model supports it.

### Manage connections and background work

- **Add a sign-in or key.** Open the provider under **Settings → Models**. The [connection guide](install-linux.md#connect-one-model) covers the options. On the web, **OpenAI project key** is under **ChatGPT**. Check **Default model** after connecting.
- **Find a model.** Use search when available to narrow a long list. If a model is missing, check the provider connection and refresh the model list. Searching and refreshing leave your choice unchanged.
- **Choose a background model.** With **Automatic choice**, a Claude default normally uses Haiku for short decisions. A ChatGPT default uses that ChatGPT model. With a Google default, short calls need a separate connection. **Automatic choice** tries Claude Code's default. If Claude is unavailable, choose a model from another connection. If the admin selected Jev, it gets the first try for decisions it handles.
- **Allow unattended work on ChatGPT.** Under **ChatGPT**, turn on **Allow background work** for the account you want to use for scheduled jobs or messages the Chief starts. Selecting a **Background model** alone grants no permission.

### Usage: tokens

**Settings → Usage** shows totals, daily trends and usage by bot, including the Chief. Group turns count toward the bot that answered. Days follow your time zone.

## Bots with a computer

Ask a bot to “open the public timetable in your browser and find the last train home.” Open its screen from the chat to watch. Choose **Take control** to use the keyboard and mouse, then **Just watch** to hand them back.

On a standard Linux server, each bot has its own screen, browser profile and folder on the account's shared computer. It starts when first needed and stays on. Running botdot in the [desktop app](desktop.md#run-botdot-on-this-computer-preview) gives bots a Linux environment. It doesn't automatically give them control of your Mac or Windows desktop.

**Every bot on that computer has administrator access.** Bots can read each other's files, browser logins and secrets used there, and change or stop each other's programs. A standard self-hosted server's computer can reach the internet and local network. [Local desktop installs](desktop.md#what-differs-from-a-server) block private networks. See [What bots can reach](what-bots-can-reach.md).

- **Update** replaces the desktop image. Files in `/home/box` and `/workspace` survive. System packages installed with `apt` need reinstalling.
- **Reset** erases the computer for every bot sharing it. Export important files first.
- For a **Boat PC**, the admin can [add a boat.dev key](install-linux.md#optional-services) and move an account from **Accounts**. You can also use your own key under **Settings → Computer** with **Advanced** enabled.
- For **Own PC**, use a spare Ubuntu 24.04 Server machine you can reinstall. **Bots get root access to it.** Your PC must be able to reach your botdot server. Turn on **Advanced** and choose **Settings → Computer → Use another PC**. Run the command shown in a terminal on the spare PC. Once it connects, select **Own PC** under **Where**. To use it for just one bot, leave the account setting alone and choose **Own PC** under **Computer** in that bot's settings. If the PC goes offline, its work cannot run there until it reconnects.

## Skills

A skill is a set of reusable instructions. Ask the Chief to create one, write it in **Settings → Skills**, or import a GitHub folder. Review the instructions, scripts and extra permissions before importing.

Choose which bots and whether the Chief can use a skill. In a bot's chat, type `/` at the start of a message to choose one. A bot's settings list its skills and let you turn individual ones off.

## Installed tools: a command a bot is missing

Ask the Chief to install a command for a named bot. For example, “Install jq for my reports bot.” Check the source, version and files in **Needs you**. For a download outside the registry, supply the release link and checksum.

The tool is installed for that bot without root access and survives updates. A backup includes the tool list, so botdot can reinstall it after a restore. Ask the Chief to list or remove installed tools. A server running directly from source without Docker uses the tools already on the machine. [Installation safeguards](../SECURITY.md)

## 🔌 Connectors: your apps, through Composio

1. Open **Settings → Apps** on the web or **Settings → Connectors** on Android. If the admin has [set up Composio for everyone](install-linux.md#optional-services), you can connect apps right away. Otherwise add a [Composio project key](https://platform.composio.dev).
2. Choose **Connect** for Gmail, Slack, GitHub or another app. Sign in to the app through Composio.
3. **All bots get access by default.** Remove access in **Apps** or in a bot's settings. **Disconnect** removes the connection for everyone in your account.

**Anyone with the project key can access all connections in that project.** Share a project only with people you trust. To replace or remove a key, enable **Advanced**. If you switch projects, use **Connect again** for each app.

Reading usually goes through immediately. For a write, review the fields on the card. **Allow once** covers exactly that action. **Always allow** lets that bot repeat it with different data. **Decline** lets the bot continue without making the change.

For a remote tool server, choose **Add by address** in the list of apps and enter its public HTTPS address and key. Check that you trust it. Tools it declares read-only run without a card. You can restrict access by bot or remove the server.

## 🛡 Bitwarden: your logins, cards and identities

Open **Settings → Passwords** to connect Bitwarden. Select your server and enter the client ID and secret from your Bitwarden API key. Unlock when prompted after a restart. **Lock** when the bots finish.

The first unlock moves existing botdot logins into the **bot-dot** folder in Bitwarden, each as its own item. One that Bitwarden doesn't take stays in botdot and moves at the next unlock. Only items in that folder are available. Choose which bots may use each item. Items that require a master password again are excluded.

- Logins can include two-step codes. Identities fill forms.
- Review the website, amount and last four digits before approving a payment. Approval covers that run on that site for 15 minutes.
- SSH keys and small PEM files can be used for a command on the account's computer. Other bots sharing it can access them during use.
- If a bot asks to remove an item, **Allow** moves it to Bitwarden's Trash. You can restore it within 30 days and grant access again.

## 🔐 Vault: logins bots can use without seeing them

Save logins, API tokens and other secrets in **Settings → Passwords** or the secure prompt a bot opens. Check the website. A bot can use a login once you allow its request for it. For a card, identity, SSH key or file, choose which bots can use it. Keep passwords out of chat.

botdot stores local secrets encrypted in the Vault. It can fill a password on a matching site or add a token to a request without putting the secret in the model prompt. A bot you share a login with can also use it in a command on the shared computer, where every bot can read it.

Anyone with root access to the server can reach stored secrets. Any bot on the account's computer can read a secret used there. Only use credentials there if you trust every bot with them. [Security details](../SECURITY.md)
