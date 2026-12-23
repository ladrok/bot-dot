# botdot

botdot is a self-hosted team of AI bots you run by chat. Tell your **Chief of Staff** what you need. It creates bots, gives each one a role and brings their answers back to you. You can also talk to any bot directly.

Use your [Board](#board) for things you check often, like your next meeting or last night's backup. Start a [project](#projects) to bring bots together to plan a trip, compare offers or launch a website.

**We value your privacy.** Self-hosted botdot sends us no usage telemetry or analytics. Usage counts stay on your server. Your model provider and connected services can receive data needed for your requests. [What leaves your server](docs/FAQ.md#does-botdot-send-anything-off-my-server)

[Install on Linux](#linux-server) | [Desktop downloads](#desktop-app) | [Android and iPhone](#android-and-iphone) | [Manage your server](#manage-your-server) | [Screenshots](#screenshots) | [User guide](docs/user-guide.md) | [FAQ](docs/FAQ.md)

## Board

You build your personal Board by chatting with the Chief. Each item is a **tile**. Put a shopping list beside a temperature chart, add a switch for a connected lamp and choose which tiles appear on **Home**.

> Show the hours since my last successful backup on the Board. Tell me when that number goes above 24.

Give a bot access to the backup log. Review the proposed script in **Needs you**. Once approved, it can read the log without calling a model each time. A tile with an alert keeps checking even with the Board closed. The Chief can write to you when the reading crosses the threshold.

[Build your Board and set an alert](docs/user-guide.md#board)

*On this demo Board, the 07:42 to work is 12 minutes late, over its alert at 5. A script reads the delay every five minutes.*

<picture>
  <source media="(max-width: 640px)" srcset="docs/screenshots/phone-board.png">
  <img src="docs/screenshots/web-board.png" alt="Personal Board with the 07:42 train 12 minutes late, over an alert at 5, the next meeting at 09:00, a temperature chart and a shopping list. A wide screen also shows two switches and the last backup. Demo data.">
</picture>

## Projects

Each project has its own board, team chats, files, to-dos and calendar. You can come back to a decision or see what's due without searching through old messages.

> We're moving in June. Compare these three quotes, flag anything they leave out and draft questions for each mover.

Choose **New project**, describe the goal and attach the quotes. Review the bots and their access before approving the first step.

For work that needs to happen in order, ask for a plan. Review the steps before approving it. One bot can then compare the quotes and pass its findings to another to draft the questions.

Keep the comparison on the project board and give each follow-up a due date. The Chief or a **Project Manager** you choose can send you a daily update with progress and decisions that need your input.

[Set up a project and review a plan](docs/user-guide.md#projects)

*In this demo, two bots compare three movers' quotes and the team chat says which one to book.*

<picture>
  <source media="(max-width: 640px)" srcset="docs/screenshots/phone-team.png">
  <img src="docs/screenshots/web-project.png" alt="The project Moving in June. In the team chat, one bot compares the quotes, another says who can come and the answer is to book Harbour. On a wide screen, the board beside it has the three prices and four to-dos with due dates. Demo data.">
</picture>

## Between chats

- **[The Chief can write first](docs/user-guide.md#when-the-chief-writes-first).** With mail and calendar connected, it can flag an unanswered question before a meeting. Set quiet hours or say “stop writing first.”
- **[Bots remember](docs/user-guide.md#bots-that-learn).** Tell a bot “I'm travelling until Friday” so it knows when that note expires. Ask what it remembers, correct a detail or tell it to forget.
- **[Bots can use a computer](docs/user-guide.md#bots-with-a-computer).** Watch a bot work in its browser or take control to finish a step. By default, bots have separate screens on one Linux computer. They have [administrator access](#security) and can read each other's files and logins.
- **[Jobs](docs/user-guide.md#scheduled-jobs-ai-only-when-its-needed)** can run on a schedule or when a file arrives. Ask a bot to check for train delays before your commute or summarise a report when it lands in a folder.

## Screenshots

These screenshots show one [demo account](docs/screenshots/scene.cjs) in the web app. Open the full [Board](docs/screenshots/web-board.png) or [project](docs/screenshots/web-project.png) on a large screen, or choose a phone view below.

[Home](docs/screenshots/phone-list.png) | [Board](docs/screenshots/phone-board.png) | [Script review](docs/screenshots/phone-chief.png) | [Budget page](docs/screenshots/phone-page.png) | [Project board](docs/screenshots/phone-project.png) | [Team chat](docs/screenshots/phone-team.png)

<details>
<summary>Review the train check in the Chief's chat</summary>

<picture>
  <source media="(max-width: 640px)" srcset="docs/screenshots/phone-chief.png">
  <img src="docs/screenshots/web-chief.png" alt="The Chief shows the command that reads the train's delay, with options to approve or decline it.">
</picture>

</details>

<details>
<summary>Read the page the Budget bot wrote</summary>

<picture>
  <source media="(max-width: 640px)" srcset="docs/screenshots/phone-page.png">
  <img src="docs/screenshots/web-page.png" alt="A page on the household budget: €1,514 of €2,600 spent in May, where it went, and €1,086 left.">
</picture>

</details>

<details>
<summary>See the tiles chosen for Home</summary>

<picture>
  <source media="(max-width: 640px)" srcset="docs/screenshots/phone-list.png">
  <img src="docs/screenshots/web-home.png" alt="Home shows the late train, the next meeting, the last backup and the lamp.">
</picture>

</details>

## Install

botdot is open source under the [MIT license](LICENSE) and still at version 0.x. Each account needs [one model connection](docs/install-linux.md#connect-one-model). Your provider may charge for use.

- **[Linux server](#linux-server)** for phone access, multiple accounts or work that continues while your laptop sleeps.
- **[Desktop app](#desktop-app)** to run botdot on your own computer or connect to a server.
- **[Android or iPhone app](#android-and-iphone)** or a phone browser to use an existing server.

Choose an eligible ChatGPT, Claude or Google account, an OpenAI project key, an Anthropic API key, Mistral where enabled, or a compatible provider. [See which model runs](docs/user-guide.md#settings-model-and-reasoning-level) for each bot and how to allow background work. For unattended work on a Claude subscription, [check the terms](docs/install-linux.md#sign-in-to-claude). [Review what bots can reach](#security) before connecting apps or sharing files.

### Linux server

Use a fresh server or full VM with `curl` and `sudo`. LXC and OpenVZ containers won't work. The installer runs as root and can restart Docker. [Review the system changes](docs/install-linux.md#what-the-installer-changes-on-the-machine).

| | Requirements |
| --- | --- |
| **System** | Ubuntu 22.04+, Debian 12 or 13, Fedora, or RHEL 9 or 10 (including Rocky Linux and AlmaLinux) |
| **CPU** | x64 or ARM64 |
| **Size** | 4 CPUs, 8 GB RAM recommended, 40 GB disk for one account |
| **Access** | A domain pointing to the server with ports 80, 443 and 8443 free, or Tailscale |

```bash
curl -fsSL https://raw.githubusercontent.com/ladrok/bot-dot/main/get.sh | sudo sh
```

<details>
<summary>Install from a clone instead</summary>

Install Git first if needed.

```bash
git clone https://github.com/ladrok/bot-dot.git bot-dot-source
sudo sh bot-dot-source/install.sh
```

</details>

The installer asks before adding Docker, rootless Docker and gVisor. It checks image signatures and downloads several gigabytes.

1. Choose how to reach botdot and enter your admin account name.
2. Open the **sign-up link** from the terminal and create your admin passkey. Keep the link private.
3. In **Setup**, connect one model and choose **Meet your Chief of Staff**.

For a first task, try “Make a Board list called Shopping with leeks, potatoes and cheese.” This needs no connected apps. You can skip [Optional admin settings](docs/install-linux.md#optional-services) and return through **Admin** later.

[Linux install guide](docs/install-linux.md) | [Updates](docs/install-linux.md#updates) | [Backups](docs/install-linux.md#back-up-and-restore) | [Uninstall](docs/install-linux.md#uninstall) | [Troubleshooting](docs/FAQ.md#troubleshooting)

### Manage your server

Sign in to your Linux server's web app with the admin passkey. Choose **Admin** (the shield near **Settings**) or open `/admin` on your botdot address. Here you can create one-time sign-up links, check CPU, memory and disk use, set each account's share, configure off-site backups and update every account.

The [admin guide](docs/install-linux.md#manage-your-server) explains access recovery, updates and what an admin can see. Running locally in the desktop app gives you one account with no admin page.

## Desktop app

| System | Download |
| --- | --- |
| Windows | [x64](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-windows-x64-setup.exe) / [ARM64](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-windows-arm64-setup.exe) |
| Mac | [Apple silicon](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-mac-apple-silicon.dmg) / [Intel](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-mac-intel.dmg) |
| Linux x64 | [AppImage](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.AppImage) / [.deb](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.deb) / [.rpm](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.rpm) |
| Linux ARM64 | [AppImage](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-arm64.AppImage) / [.deb](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-arm64.deb) / [.rpm](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-arm64.rpm) |

Mac builds are signed and notarized by Apple. Windows builds are unsigned: [see how to open them](docs/desktop.md#open-an-app-that-is-not-signed-yet).

To connect to a server, enter its address and sign in with your passkey.

**[Running locally (preview)](docs/desktop.md#run-botdot-on-this-computer-preview)** needs 12 GB RAM on Mac or Linux, 16 GB on Windows and 40 GB free disk (under `/var/lib` on Linux). Only this computer can connect. Bots pause during sleep and when you sign out of Windows. [Check OS requirements](docs/desktop.md#requirements) or [watch the Linux installation](docs/screenshots/desktop-linux.gif).

## Android and iPhone

| System | App |
| --- | --- |
| Android 8 or later | [Google Play](https://play.google.com/store/apps/details?id=app.botdot) / [.apk](https://github.com/ladrok/bot-dot/releases?q=android) |
| iPhone and iPad with iOS 26 or later | [App Store](https://apps.apple.com/app/id6848825152) |

Enter your server's address and sign in with your passkey. You can also open that address in any phone's browser. In EU countries, use Safari on iPhone and iPad for now: the App Store there doesn't have the app yet.

For the `.apk`, open the newest `android-v…` release on your phone and install the file under **Assets**. That app gets [updates from your server](android/README.md#install-on-your-phone). The Google Play app updates through Google Play. Neither can update the other.

## Security

- **Feedback** goes to your server admin by default. On a self-hosted server, the admin can [send future reports to the developers](docs/install-linux.md#feedback-to-the-developers) instead. Check the recipient, text and screenshots before sending.
- **Your model provider** receives the context needed for a run, which can include files and screenshots.
- **Each account** has its own Linux user, rootless Docker with gVisor and botdot server. Anyone with root access to the host can read every account.
- **Every bot** can run commands and use the account's computer with administrator access. Bots on a linked **Own PC** get root access to that PC. Use a spare machine.
- **Connected apps** are available to all your bots by default. Restrict access per bot. Anyone with a Composio project key can access that project's connected apps.
- **[Needs you](docs/user-guide.md#review-a-card)** asks before a bot sends mail through a connected app, unless you already allowed that action. Written instructions alone cannot restrict file or network access.

[What bots can reach](docs/what-bots-can-reach.md) | [What leaves your server](docs/FAQ.md#does-botdot-send-anything-off-my-server) | [Report a vulnerability privately](SECURITY.md)

## Development

Use Node.js 22.13 or newer. No packages to install.

```bash
npm start    # Open the printed sign-up link on localhost:4747
make test
make lint
```

[Report a bug](https://github.com/ladrok/bot-dot/issues/new/choose) | [Contribute](CONTRIBUTING.md) | [Development](docs/development.md) | [API](docs/api.md) | [All docs](docs/README.md) | [What's new](whats-new/)

Expect breaking changes before 1.0. [Third-party notices](NOTICE).
