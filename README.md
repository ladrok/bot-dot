<p align="center">
  <img src="docs/screenshots/hero.png" alt="botdot. Ask your Chief of Staff to create and run bots by chat. The Board shows live tiles and work waiting in Needs you, beside the list of bots and their status.">
</p>

<p align="center">
  <a href="#install"><b>Install</b></a> ·
  <a href="#desktop-app">Desktop</a> ·
  <a href="#android">Android</a> ·
  <a href="docs/user-guide.md">User guide</a> ·
  <a href="docs/FAQ.md">FAQ</a> ·
  <a href="LICENSE">MIT</a>
</p>

A messenger-style app for a team of **bots**. Each bot has one job, its own tools, permissions, workspace and schedule. Tell the **Chief of Staff** what you need in a chat. It makes the bots, runs them and reports back. Anything risky waits for your OK.

botdot is free and open source. Run it on your computer or a Linux server. Each account keeps its own bots, chats and logins. No telemetry.

## Install

**One model connection is enough.** Sign in with an eligible ChatGPT account, Claude or Google, use an OpenAI project key or an Anthropic API key, or connect a compatible provider. Mistral needs a self-hosted server with the integration enabled. [Check which connection you can use](docs/install-linux.md#connect-one-model). Before running bots unattended on a Claude subscription, [read the terms for automated use](docs/install-linux.md#sign-in-to-claude).

- **On this computer** (preview), the [desktop app](#desktop-app) runs botdot while the computer is awake. Check the memory and disk requirements below.
- **For phone access or bots that work around the clock**, [install botdot on a Linux server](docs/install-linux.md). Open its address in your browser, the desktop app or the [Android app](#android).

### Linux server

On a fresh Linux VM or VPS (not a container), as a user with `sudo`:

```bash
curl -fsSL https://raw.githubusercontent.com/ladrok/bot-dot/main/get.sh | sudo sh
```

It puts botdot's source in `./bot-dot-source` (installing git first if it's missing) and runs the `install.sh` in it. The same by hand:

```bash
sudo apt-get update && sudo apt-get install -y git curl   # Fedora, RHEL, Rocky, Alma: sudo dnf install -y git curl
git clone https://github.com/ladrok/bot-dot.git bot-dot-source
sudo sh bot-dot-source/install.sh
```

The installer asks before it installs Docker, rootless Docker and gVisor, checks the signature of botdot's images (about 11 GB), and asks how you reach botdot. Open its sign-up link, make your passkey and connect one model in **Setup**. Choose **Meet your Chief of Staff** to ask for your first bot.

| | |
| --- | --- |
| **Server** | Ubuntu 22.04+, Debian 12 or 13, Fedora, RHEL 9 or 10 and its rebuilds; Intel/AMD or ARM; a full VM, not LXC or OpenVZ |
| **Size** | 4 CPUs, 8 GB RAM recommended, 40 GB disk for one account |
| **Models** | [One supported connection per account](docs/install-linux.md#connect-one-model) |
| **Access** | A domain pointed at the server (ports 80, 443, 8443), or Tailscale |

[Install on Linux](docs/install-linux.md) has the full requirements, the optional services (Composio, Bitwarden, OpenRouter, boat.dev), what the installer changes, updates, backups and uninstalling. Stuck? [Troubleshooting](docs/FAQ.md#troubleshooting).

## What it does

<img src="docs/screenshots/web-project.png" alt="The project Kitchen renovation: its team of three bots with the lead's crown, two goals (quotes in, 2 of 3; choices made, 5 of 8), the calendar with dated to-dos and visits, and the team chat, where the lead hands on to Quote Chaser, who answers with a table of contractors">

**Projects.** A space for one goal: a team of bots with a lead, one team chat, goals you can count and a calendar of to-dos.

<img src="docs/screenshots/web-chief.png" alt="The Chief of Staff's chat: it set up a tile and a job, which wait for the owner's OK as cards in the chat">

**Ask, don't configure.** The Chief hands a task to the right bot, or builds a new one with the tools, permissions and jobs it needs.

<img src="docs/screenshots/web-needs-you.png" alt="Needs you: a job named Night mode and a Router uptime tile, each with the script it would run and its buttons">

**Your OK first.** A script, a login, a write in a connected app or anything risky waits in **Needs you**, with exactly what it would run.

<img src="docs/screenshots/web-board.png" alt="The Board: value tiles with their change and a line of recent values, a note written by a bot, a Controls box with two switches and a button, and a list">

**The Board.** Live tiles for what you check every day: switches, values, lists, notes and charts. You build it by chat: "add a switch for the living room light".

<img src="docs/screenshots/web-page.png" alt="A page by Server Watch about the home server: uptime, disk, backups and updates as numbers, a chart of CPU over the week, disk use by folder, status pills and a callout">

**Pages.** Reports a bot keeps up to date on a schedule, with live numbers and charts. Export to Word, PDF, Markdown or Google Docs.

<img src="docs/screenshots/web-icon.png" alt="Recipe Finder's settings with its icon grid open: the bot's icon on a tile in its colour, eight colours, and the kit of icons to pick from">

**Bots with one job each.** Each is an icon on a tile in its colour; a ring shows it working, a dot that it needs you. It has its own instructions, tools, scheduled jobs and memory you correct by chat.

Also: scheduled jobs that run a small script when no AI is needed, groups of two to six bots handing work on, an always-on desktop where each bot has its own screen and browser, and logins and apps (Gmail, Slack, GitHub and more through Composio) the bots use without seeing your passwords. The [user guide](docs/user-guide.md) covers every feature.

## Android

<img src="docs/screenshots/phones.png" alt="botdot on a phone: Home with what needs you, the Board's values and the bots; News Monitor's chat; the Board; Needs you with two cards waiting for an OK">

You need the address of a botdot server your phone can reach. The [Android app](android/README.md) adds notifications with **Reply** and **Approve**, without Google's push service. Download the `.apk` from the newest `android-v…` release on the [Releases page](https://github.com/ladrok/bot-dot/releases) once; after that it updates itself from your server. The web page works on any phone and installs as an app.

## Desktop app

**Running locally** needs at least **12 GB of memory on Mac or Linux**, **16 GB on Windows** and **40 GB of free disk** (under `/var/lib` on Linux). The bots pause when the computer sleeps, and on Windows when you sign out. A phone needs a [server](#linux-server). If you already have one, just open its address in the app. The local requirements apply only when running botdot on this computer.

| Windows | Mac | Linux |
| --- | --- | --- |
| [x64](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-windows-x64-setup.exe) · [ARM](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-windows-arm64-setup.exe) | [Apple silicon](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-mac-apple-silicon.dmg) · [Intel](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-mac-intel.dmg) | [AppImage](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.AppImage) · [.deb](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.deb) · [.rpm](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.rpm) · [ARM](docs/desktop.md#download) |

<img src="docs/screenshots/desktop-linux.gif" alt="The Linux app: downloading the AppImage, running botdot on the computer itself, making a passkey on the sign-up page and landing in the app">

[Check the supported systems](docs/desktop.md#requirements) before installing locally. The apps are not signed yet ([#1365](https://github.com/ladrok/bot-dot/issues/1365)): on Windows choose **More info → Run anyway**, on a Mac **System Settings → Privacy & Security → Open Anyway**. [Install the desktop app](docs/desktop.md) has the requirements and the details.

Screenshots and the recording show demo data.

## Security

Each account has its own Linux user, rootless Docker with every container under gVisor, and its own botdot server. Nothing a bot writes is trusted as markup. Whoever is root on the machine can reach every account, and the bots of one account share one computer. [What bots can reach](docs/what-bots-can-reach.md), [what leaves your server](docs/FAQ.md#does-botdot-send-anything-off-my-server) and [SECURITY.md](SECURITY.md) have the full picture; report a vulnerability through **Security → Report a vulnerability**.

## Development

```bash
npm start     # http://localhost:4747, with the link to make your passkey
npm test      # the tests, with a stand-in for Claude
make lint     # documentation links, parsing and type checks
```

Node 22.13 or newer, no dependencies. [Development](docs/development.md), [AGENTS.md](AGENTS.md), [CONTRIBUTING.md](CONTRIBUTING.md). botdot is early (0.x), built by one person with Claude: expect breaking changes, listed in [whats-new/](whats-new/).

| Docs | |
| --- | --- |
| [Install on Linux](docs/install-linux.md) | Requirements, accounts, updates, backups, uninstall |
| [Install the desktop app](docs/desktop.md) | Windows, Mac, Linux: the download, an unsigned build, and botdot on your own computer |
| [User guide](docs/user-guide.md) | Every feature |
| [FAQ](docs/FAQ.md) | Costs, privacy, troubleshooting |
| [The API](docs/api.md) | The contract the apps use |

[MIT](LICENSE). Third-party code keeps its own licence: see [NOTICE](NOTICE).
