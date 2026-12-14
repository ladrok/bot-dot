# botdot

botdot is a self-hosted team of AI bots you run by chat. Tell your **Chief of Staff** what you need. It creates bots, gives them jobs and reports back. Build a **Board** for everyday checks and start a **project** when several bots need to work together.

Free and open source under the [MIT license](LICENSE). Early software (0.x). Your [model provider](#install) may charge for use.

[Install on Linux](#linux-server) | [Desktop downloads](#desktop-app) | [Android](#android) | [Screenshots](#screenshots) | [User guide](docs/user-guide.md) | [FAQ](docs/FAQ.md)

## Board

> Show how full my server disk is. Check every five minutes and tell me if it goes above 85%.

Give a bot access to the server and ask the Chief to put disk use on your **Board**. Review the proposed script in **Needs you**. Once you approve it, the tile updates without a model call for each reading. An alert keeps checking even when the Board is closed.

![Home with disk use, unread mail, a site visit, heating controls and two proposals to review, a router tile and a nightly job. Demo data.](docs/screenshots/hero.png)

Choose which tiles appear on Home. Put your next meeting beside a shopping list, resize a temperature chart or tap a switch to turn off a connected light.

An **App card** can save your changes across devices. Ask the Chief to “build a grocery checklist on my Board, grouped by aisle.” Tick items off on your phone, then mention the list in chat so a recipe bot can see what's left.

[How to set up your Board](docs/user-guide.md#board) | [See all tiles](docs/screenshots/web-board.png)

## Projects

> We're redoing the kitchen in January. Compare these quotes and find out how long we'll be without a kitchen.

Choose **New project** and attach the quotes. The Chief proposes a first step and a team. Review what each bot will do, which apps and files it needs and any recurring work before you approve.

![Kitchen renovation project with a contractor comparison and calendar beside the team chat. Two bots work out that both contractors finish the same day. Demo data.](docs/screenshots/web-project.png)

Each project has its own **board** for the calendar, files, to-dos and decisions. Ask for a card that compares the start date and duration of each quote. The comparison stays on the board as the conversation moves on.

The Chief coordinates the teams, or you can pick a bot as **Project Manager**. For work that has to happen in order, review a plan. Each bot gets the previous step's result. The next step waits if a bot needs your OK. [Set up a project and choose when to get updates](docs/user-guide.md#projects).

## Between chats

- **The Chief can [write first](docs/user-guide.md#when-the-chief-writes-first).** Before a site visit, it can bring up an unanswered question from your connected mail and calendar. It respects quiet hours. Tell it “write less” or “stop writing first.”
- **Bots [remember](docs/user-guide.md#bots-that-learn).** Tell Recipe Finder “We only have a microwave until Friday.” A temporary note expires. Ask what it remembers, correct it or tell it to forget. You can also share a note across bots.
- **Bots can [use a computer](docs/user-guide.md#bots-with-a-computer).** By default, bots with access share one Ubuntu computer, each with its own screen. Watch a bot work in its browser or take control to finish a step. You can also link a spare Ubuntu PC or use a Boat PC on boat.dev.
- **[Jobs](docs/user-guide.md#scheduled-jobs-ai-only-when-its-needed) can run on a schedule or when a file arrives.** For example, have Server Watch check a backup log every morning and report only failures.

## Screenshots

The web page on a phone, with demo data.

![Home, the Board, a kitchen project and a conversation with Recipe Finder on a phone.](docs/screenshots/phones.png)

<details>
<summary>See the full Board, the Chief's chat, a weekly report and bot settings</summary>

![The Board shows disk use, backups, CPU and RAM, heating controls and a shopping list.](docs/screenshots/web-board.png)

![The Chief proposes a router uptime tile and a nightly job for Home Helper.](docs/screenshots/web-chief.png)

![Needs you shows each command before you approve or decline it.](docs/screenshots/web-needs-you.png)

![Server Watch's weekly page with disk use, backups and updates.](docs/screenshots/web-page.png)

![Choosing an icon and colour for Recipe Finder.](docs/screenshots/web-icon.png)

</details>

## Install

- **[Linux server](#linux-server)** for phone access, multiple accounts or bots that work around the clock.
- **[Desktop app](#desktop-app)** to run botdot on your own computer or connect to a server.
- **[Android](#android)** to use an existing server from your phone.

Each account needs [one model connection](docs/install-linux.md#connect-one-model). Choose an eligible ChatGPT, Claude or Google account, an OpenAI project key, an Anthropic API key, Mistral where enabled, or a compatible provider. [Choose a default, a background model or a different model for one bot](docs/user-guide.md#settings-model-and-reasoning-level). For unattended work on a Claude subscription, [check the terms](docs/install-linux.md#sign-in-to-claude).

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

At first sign-in, you can expand [**Optional admin settings**](docs/install-linux.md#optional-services) in your browser for Composio, boat.dev, Jev (OpenRouter) and Feedback to the developers. You can also set these up later on the admin page.

[Linux install guide](docs/install-linux.md) | [Updates](docs/install-linux.md#updates) | [Backups](docs/install-linux.md#back-up-and-restore) | [Uninstall](docs/install-linux.md#uninstall) | [Troubleshooting](docs/FAQ.md#troubleshooting)

## Desktop app

| System | Download |
| --- | --- |
| Windows | [x64](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-windows-x64-setup.exe) / [ARM64](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-windows-arm64-setup.exe) |
| Mac | [Apple silicon](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-mac-apple-silicon.dmg) / [Intel](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-mac-intel.dmg) |
| Linux x64 | [AppImage](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.AppImage) / [.deb](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.deb) / [.rpm](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.rpm) |
| Linux ARM64 | [AppImage](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-arm64.AppImage) / [.deb](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-arm64.deb) / [.rpm](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-arm64.rpm) |

Windows and Mac builds are unsigned. [See how to open them](docs/desktop.md#open-an-app-that-is-not-signed-yet).

To connect to a server, enter its address and sign in with your passkey.

**[Running locally (preview)](docs/desktop.md#run-botdot-on-this-computer-preview)** needs 12 GB RAM on Mac or Linux, 16 GB on Windows and 40 GB free disk (under `/var/lib` on Linux). Bots pause when your computer sleeps and when you sign out of Windows. [Watch the Linux installation](docs/screenshots/desktop-linux.gif).

## Android

Open [Android releases](https://github.com/ladrok/bot-dot/releases?q=android) on your phone. Under **Assets** in the newest `android-v…` release, install the `.apk`. Enter your server's address and sign in with your passkey. The [Android app](android/README.md#install-on-your-phone) gets updates from your server. You can also use a phone browser, including Safari on iPhone.

## Security

- **Your model provider** receives the context needed for a run, which can include files and screenshots.
- **Each account** has its own Linux user, rootless Docker with gVisor and botdot server. Anyone with root access to the host can read every account.
- **Bots sharing a computer** can read each other's files and browser logins there. Bots on a linked **Own PC** have root access to that PC. Use a spare machine.
- **Connected apps** are available to all your bots by default. You can remove access per bot. Anyone with a Composio project key can access that project's connected apps.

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
