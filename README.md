# botdot

A messenger-style app for a team of **bots**. Tell your **Chief of Staff** what you need in chat. It creates bots, gives them jobs and reports back. Review and approve requests in **Needs you**.

botdot is free, open source and self-hosted.

[Install](#install) | [Screenshots](#what-it-does) | [User guide](docs/user-guide.md) | [FAQ](docs/FAQ.md) | [Contribute](CONTRIBUTING.md)

![botdot Home shows the team, live Board tiles and requests waiting in Needs you.](docs/screenshots/hero.png)

## Install

- **[Linux server](#linux-server)** for phone access, multiple accounts or bots that work around the clock.
- **[Desktop app](#desktop-app)** to run botdot on your own computer or connect to a server.
- **[Android](#android)** to use an existing server from your phone.

Each account needs [one model connection](docs/install-linux.md#connect-one-model). Choose an eligible ChatGPT, Claude or Google account, an OpenAI project key, an Anthropic API key, Mistral where enabled, or another supported provider. For unattended work on a Claude subscription, [check the terms](docs/install-linux.md#sign-in-to-claude).

### Linux server

Use a fresh server or full VM with `curl` and `sudo`. LXC and OpenVZ containers won't work.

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

The installer asks before adding Docker, rootless Docker and gVisor. It checks image signatures and downloads about 11 GB.

1. Choose how to reach botdot and enter your admin account name.
2. Open the **sign-up link** from the terminal and create your admin passkey. Keep the link private.
3. In **Setup**, connect one model and choose **Meet your Chief of Staff**.

At first sign-in, you can expand [**Optional admin settings**](docs/install-linux.md#optional-services) in your browser for Composio, boat.dev, Jev (OpenRouter) and Feedback to the developers. You can also set these up later on the admin page.

[Linux install guide](docs/install-linux.md) | [Updates](docs/install-linux.md#updates) | [Backups](docs/install-linux.md#back-up-and-restore) | [Troubleshooting](docs/FAQ.md#troubleshooting)

## Desktop app

| System | Download |
| --- | --- |
| Windows | [x64](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-windows-x64-setup.exe) / [ARM64](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-windows-arm64-setup.exe) |
| Mac | [Apple silicon](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-mac-apple-silicon.dmg) / [Intel](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-mac-intel.dmg) |
| Linux x64 | [AppImage](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.AppImage) / [.deb](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.deb) / [.rpm](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.rpm) |
| Linux ARM64 | [AppImage](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-arm64.AppImage) / [.deb](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-arm64.deb) / [.rpm](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-arm64.rpm) |

Windows and Mac builds are unsigned. [See how to open them](docs/desktop.md#open-an-app-that-is-not-signed-yet).

To connect to a server, enter its address and sign in with your passkey.

**Running locally (preview)** needs 12 GB RAM on Mac or Linux, 16 GB on Windows and 40 GB free disk (under `/var/lib` on Linux). [Check system requirements](docs/desktop.md#requirements). Bots pause when your computer sleeps and when you sign out of Windows.

## Android

Install the `.apk` from the newest `android-v…` [release](https://github.com/ladrok/bot-dot/releases). Enter your server's address and sign in. The [Android app](android/README.md) gets updates from your server and lets you reply from notifications. You can also use your phone's browser.

## What it does

Ask the Chief to plan a kitchen renovation. One bot can collect quotes while another tracks visits. Follow the project in one chat, check progress on the **Board** and review each proposed script before it runs.

![Kitchen renovation project with a team chat, contractor quotes, goals and a calendar.](docs/screenshots/web-project.png)

<details>
<summary>See more screenshots and the Linux install recording (demo data)</summary>

![The Chief of Staff proposes a tile and a scheduled job.](docs/screenshots/web-chief.png)

![Needs you shows each script before you approve or decline it.](docs/screenshots/web-needs-you.png)

![Live values, switches, notes and a list on the Board.](docs/screenshots/web-board.png)

![A bot's weekly report on server uptime, disk space and backups.](docs/screenshots/web-page.png)

![Choosing an icon and colour for Recipe Finder.](docs/screenshots/web-icon.png)

![Home, a bot chat, the Board and Needs you on a phone.](docs/screenshots/phones.png)

![Installing the Linux AppImage locally and creating a passkey.](docs/screenshots/desktop-linux.gif)

</details>

## Security

Each account has its own Linux user, rootless Docker with gVisor and botdot server. Bots in an account share a computer. **Root can access every account.** Share a Composio key only among people who trust each other. Anyone with that key can access the project's connected apps.

[What bots can reach](docs/what-bots-can-reach.md) | [What leaves your server](docs/FAQ.md#does-botdot-send-anything-off-my-server) | [Report a vulnerability privately](SECURITY.md)

## Development

Use Node.js 22.13 or newer. No packages to install.

```bash
npm start    # Open the printed sign-up link on localhost:4747
make test
make lint
```

[Development](docs/development.md) | [API](docs/api.md) | [All docs](docs/README.md) | [What's new](whats-new/)

botdot is early software (0.x). Expect breaking changes. [MIT license](LICENSE) with [third-party notices](NOTICE).
