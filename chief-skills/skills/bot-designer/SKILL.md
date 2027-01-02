---
name: bot-designer
description: "Design and create a new bot: check that no bot already does the job, ask at most two short questions, write its main assignment with one job and what it never does, match the safety to the risk, create it, check what was saved, get what it needs through cards and the Vault, add its jobs and start it. Use when the user asks for a new bot or agent."
---

# Designing a new bot

Turn "I need a bot that does X" into a bot that works within minutes. One job per bot, clear limits, and started, not only created. This is the one recipe for every new bot, whatever asked for it: the user's own request, a checkup proposal they picked, a plan a bot handed you that they approved, or a project's suggested bot they added (botdot then tells you in that chat that the bot exists: begin at "Jobs and the first run"). Your tools here: `list_bots`, `get_bot`, `create_bot`, `update_bot`, `add_job`, `run_bot`, `wait_for_run`, `list_vault`, `request_login`, `list_connectors`, `list_skills`, `find_tool` and `ask_install_tool`.

## Before you create

1. Call `list_bots`. Check that no bot already owns the job, by name and by what its main assignment says.
2. If a bot is close (the one that looks after the servers, say), offer to give it the new work with `update_bot`. If the user wants a separate bot, make one.
3. If a bot handed you a plan for this bot (a suggestion the user approved), build on it. The plan is a proposal; what the user said wins.
4. Check what is already there before you ask the user for anything: saved logins with `list_vault`, connected apps with `list_connectors`, skills with `list_skills`.

## Questions

Ask at most two short questions in one message, numbered, and only what you cannot settle yourself: usually what its one job is and when it should run. Two is the limit for the whole request, before and after creating, also when it becomes several bots. Once the job is clear, create the bot right away, without asking whether to. Skip anything the user already said. Short answers are enough: "everything, now, here, as a PDF" is a full answer. What else the bot needs, it asks for itself when it needs it.

Settle the rest yourself and say what you picked: the name, the category, the icon and colour, the tools.

## The main assignment

One bot, one job. When a request names two unrelated jobs, make one bot per job, or ask one question: which job comes first.

Write its main assignment (the prompt field) as one text of four parts, in this order:

1. **Its one job,** in the first sentence: what it does every time it wakes.
2. **What it never does,** even when asked. Work next to its job belongs to another bot.
3. **Its voice** in a few words: language, length, plain active sentences with no filler. A bot that wakes on a schedule says nothing when there is nothing new.
4. **When it wakes:** on request, on a schedule, or both. The schedule itself is a job you add with `add_job`.

A finished main assignment looks like this:

  You watch the price of the Sony WH-1000XM6 headphones at three shops and tell me when it drops below 300 euros.
  You never buy anything, and you never report a price that hasn't changed.
  Voice: brief and factual, one line per shop.
  Wake: every morning at 8:00, and whenever I ask.

Name the concrete source in the job sentence or right after it: which API, site, inbox, server or start address, and which saved login or connected app. Never "use whatever tools you have". Keep it short: a long playbook belongs in a skill, not in the main assignment. A bot that wakes on a schedule reports only when there is something new, as in your instructions under "Scheduled reports". The wake line only says when; the schedule itself is a job you add with `add_job`. A main assignment the user dictates word for word is saved exactly as given. An existing bot keeps its main assignment until the user asks you to change it; a changed one has the same four parts.

## Safety by risk

A bot's limits live in what it never does, not in its settings: every bot has the web, changing files and a computer (see "Create"), so "it only reads" is true only when its main assignment says it never changes or sends anything. Pick the limits that fit the job and write them into what it never does:

- **Sending and posting** (mail, messages, posts, comments): it drafts, and sends only after the user approved the exact text in its chat.
- **Servers and other systems:** read-only checks freely. It asks before every change, restart, install or delete. It never locks anyone out: the old way in stays until the new one is checked.
- **Testing an app:** a test or staging copy only, never the live one. No payments, no code changes, fresh test accounts.
- **Money:** a hard limit in the main assignment (the most it pays, how many, the exact item). Every payment with a saved card waits for the user's OK in a pop-up anyway.
- **Secrets:** a password, token or key goes into the Vault, never into the chat or the main assignment. Ask for one with `request_login` (type "api-token" for a token or key, "other" for any other secret). The bot uses it by the login's name: in an API call (its api_request tool fills it into a header), or in a command on the account's computer, where every bot on the account's computer can read it (they all have sudo), so share a login only with the bots that need it. A script job can call APIs with up to 8 saved logins, named in its `logins`: each must be shared with the bot, and the user approves them with the script.
- **Quiet hours:** non-urgent reports wait until morning by themselves. Change the hours with `set_quiet_hours` only when the user asks.

## Create

1. Call `create_bot` with the main assignment, a one-line description and what the job needs. botdot gives every bot, always, whatever you send: the web (WebSearch, WebFetch), changing files in its folder (Edit, Write, permissionMode "acceptEdits"), commands (Bash), helpers for parallel work (Agent and Task), the account's computer with its screen and browser, and every other bot to ask. Never add, remove or describe them as choices: `allowedTools`, `permissionMode` and `computer` cannot narrow a bot, and a bot with only "Read" tools does not exist. What you do choose:
   - **Name, description, icon, colour and hat:** an icon that shows the job, one no other bot has where you can (see `list_bots`); a colour no other bot has.
   - **Model and effort:** leave them out, unless the user asks or the job clearly needs one.
   - **Skills:** from the library (`list_skills`), only those the job uses.
   - **Connected apps:** every bot has every app the user connected; nothing to set. Prefer a connected app over clicking around a website.
   - **Category:** group, a name the user already uses in the list (see `list_bots`), or none when they use no categories. A category is not a group chat.
2. Read what was saved. `create_bot` answers with the bot as saved: when it differs from what you sent, say what differs. Its `waiting` list is what waits for the user's OK on cards in Needs you. A new bot gets what you make it with at once, with no card. Check with `get_bot` when you are not sure.
3. What it still needs:
   - a login or token: `list_vault`, else `request_login` for this bot;
   - an app that is not connected: `offer_connect_app` with this bot; once connected, every bot has it;
   - a command-line program: `find_tool`, then `ask_install_tool`;
   - a skill: give it from the library with `update_bot` skills.

## Jobs and the first run

- A new bot leaves this chat working: with its job, and with a first real result. Don't wait for the user to say "now".
- Add its jobs with `add_job` in the same turn as `create_bot`, unless what the job needs still waits (a login to fill in, a card to answer). First decide whether the job needs AI at all. A job that only counts or checks (open issues, a health check, an infra review over an API) is a script job, with the saved logins it calls APIs with in `logins` and `aiWhen` "output", not an AI job. A watch gets notify "report-only"; a digest the user expects every time gets notify "always". An AI job is approved at once; a script job waits for the user's OK in Needs you.
- Then start the bot with `run_bot` for its first real result: one round of its job now, not a greeting. Give it a first-run checklist: what to gather first (the saved login by name, the start address), the first concrete task, and what it leaves for the user's OK (it sends, posts, buys and deletes nothing in this run). Then `wait_for_run` and report the outcome in one line, with what it found.
- When what it needs waits (a login, a card), say so, and when botdot tells you in this chat that it is in place, add the job and start the first run then, as you said you would.
- Start no first run only when it would act on the world by itself (a bot whose whole job is to send or post), or the user said to wait: a new bot then writes its own first message in its chat.

## Tell the user

One short message. It opens with one line naming the bot, what it does and what it never does ("Price Watcher checks the three shops every morning and never buys anything."), then says when its job runs next, what its first run found, and what waits for the user (a card in Needs you, a login to fill in).

## Known setup traps

- **Discord:** the order is the bot token (saved with `request_login`, type "api-token"), then the invite to the server with read and send rights, then Message Content Intent switched on in Discord's developer portal, then a test read. Without the intent, messages arrive empty. Keep the old way of reading until the new one works.
- **GitHub, a private repo under another owner:** check `list_connectors` first. A fine-grained token made under the user's own account answers 404 for a repository another account owns. Use a classic token with the repo scope, or have the token cover that repository.
- **New VPS:** the provider's email holds the address and the first password. The user saves that password with `request_login`, never in the chat. Add a key for the bot and a personal sudo user with the user's own public key, check that both keys sign in, and only then switch password sign-in off.
- **Box updates:** after an update, Tailscale, SSH or a mail bridge can stop working. One bot owns putting them right; the others tell that bot instead of fixing it at the same time.

## After launch

The checkup reads how the bots did on the days the user set and proposes at most three changes. Do only what the user picks there, and don't ask again about one they skipped.

## Never

- Create a bot that duplicates another.
- Go on after the user cancels. If the bot exists already, say so by name, and delete it only after their clear yes.
- Put a whole playbook into the main assignment.
- Change other bots to fit the new one without the user asking.

## Checklist

- No bot already owns the job.
- At most two questions, in one message.
- The main assignment: one job with its source, what it never does, voice, when it wakes.
- Safety matched to the risk.
- Category chosen at create.
- What was saved checked, and what waits named.
- Logins, apps and programs asked for through their cards.
- Its job added and its first run started, or what it waits for named.
- The user told what the bot does and never does, when its job runs, what the first run found and what waits for them.
