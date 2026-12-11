<p align="center">
  <img src="docs/screenshots/hero.png" alt="botdot in a wide browser window: the Board with live values, the Chief of Staff, a list of bots with their status, and two things waiting in Needs you">
</p>

botdot is a messenger-style app for a team of AI bots. Each bot has one job, its own tools and schedule. You tell the Chief of Staff what you need in a chat, and it sets up the bots and runs them. Anything risky waits for your OK.

It runs on a Linux server of your own, with every account walled off under rootless Docker and gVisor. No telemetry. You use it in the browser, on [Android](android/README.md) or in the [desktop app](docs/desktop.md). It is free and open source (MIT).

<img src="docs/screenshots/web-bot.png" alt="A bot's chat: News Monitor lists the morning's three news items, and answers a follow-up about heat pump grants">

## Install

On a fresh Linux VM or VPS (a full VM, not a container), as a user with `sudo`:

```bash
curl -fsSL https://raw.githubusercontent.com/ladrok/bot-dot/main/get.sh | sudo sh
```

The installer asks before it changes anything, then ends with a sign-up link: make a passkey, connect a model and ask for your first bot. You need 4 CPUs, 8 GB of RAM and 40 GB of disk, and either a domain pointed at the server or Tailscale. [Install on Linux](docs/install-linux.md) has the requirements, the manual steps, updates, backups and uninstalling.

The [desktop app](docs/desktop.md) for Windows, Mac and Linux opens a botdot that runs elsewhere, or runs a small one on the computer itself.

## Models

Bots run on Claude Code, signed in to your Claude subscription or an Anthropic API key. They can also run on:

- **ChatGPT**, with your ChatGPT plan (Settings → Models).
- **Mistral**, with a Mistral API key. The server operator switches it on with `BOT_DOT_VIBE_ENABLED=1`.
- **Antigravity**, which is being added now.
- **Other providers** under Claude Code: DeepSeek, Z.ai GLM, MiniMax, OpenCode Go, OpenRouter and Ollama.

Connect as many as you like and pick a model for the whole account, for the Chief of Staff or for one bot.

<img src="docs/screenshots/phones.png" alt="botdot on a phone: Home, a bot's chat, the Board and Needs you">

## Hosted

There is no hosted version yet: nobody runs botdot for you, and your bots, chats and logins stay on your own server ([FAQ](docs/FAQ.md#is-it-a-hosted-service)). A hosted version is planned.

## Docs

| | |
| --- | --- |
| [User guide](docs/user-guide.md) | Every feature |
| [FAQ](docs/FAQ.md) | Costs, privacy, troubleshooting |
| [What bots can reach](docs/what-bots-can-reach.md) | What a bot can read, write and run |
| [SECURITY.md](SECURITY.md) | How botdot is walled off, and how to report a vulnerability |
| [Development](docs/development.md) | Run it from source, the tests, the code layout |
| [The API](docs/api.md) | What the apps talk to |

botdot is early (0.x) and built by one person with Claude, so expect breaking changes: they are listed in [whats-new/](whats-new/). It runs bots unattended, so read [Claude Code's legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance) before you use a subscription with it.

[MIT](LICENSE). Third-party code keeps its own licence: see [NOTICE](NOTICE).
