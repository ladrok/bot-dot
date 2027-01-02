# FAQ

[Basics](#the-basics) | [Requirements](#what-you-need) | [Installation](#install-update-and-back-up) | [Using botdot](#using-botdot) | [Apps](#the-apps) | [Privacy](#security-and-privacy) | [Troubleshooting](#troubleshooting) | [Project](#the-project)

## The basics

### What is botdot?

A team of AI bots you run by chat. Tell the **Chief of Staff** what you need. It creates bots, assigns work and reports back. [See how it works](user-guide.md)

### Is it a hosted service?

You can run this open-source version yourself on a [Linux server](install-linux.md) or your [own computer](desktop.md). You can also connect to an existing botdot server.

### Which AI models does it use?

Start with [one model connection](install-linux.md#connect-one-model). You can keep several providers signed in. The Chief and bots follow the account default unless you choose individual models. Ask the Chief “Which model and provider does each bot use?” or [check the choices in Settings](user-guide.md#settings-model-and-reasoning-level).

### What does it cost?

botdot is free under the [MIT licence](../LICENSE). You pay for your machine and any services you use. Bot runs count toward provider limits, and screenshots can increase model input costs.

### Can I use my Claude subscription for bots that run unattended?

Check [Claude Code's usage terms](https://code.claude.com/docs/en/legal-and-compliance) and the [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) before scheduling unattended work. You can also [use an Anthropic API key](install-linux.md#sign-in-to-claude).

### Can several people use one server?

Yes. The admin [invites each person](install-linux.md#more-accounts) with a one-time link. Each account has its own passkey, model connections, bots and data.

## What you need

### What server do I need?

A [supported Linux machine](install-linux.md#platforms) or full VM with `sudo` and `curl`. The installer can add Docker Engine, Compose, rootless Docker, gVisor and Tailscale.

### How much RAM, CPU and disk?

For one account, plan on **4 CPUs, 8 GB RAM and 40 GB disk**. The admin can [adjust each account's share](install-linux.md#shares-of-the-machine). Leave room for updates.

### Can I run it on my Mac, Windows PC or a laptop?

Yes. Running locally with the [desktop app](desktop.md#requirements) needs 40 GB free disk and 12 GB memory on Mac or Linux, 16 GB on Windows. Bots pause during sleep and when you sign out of Windows. For phone access, use a server.

### Does it run in an LXC container, on Unraid or on a NAS?

Use a full Linux VM on Proxmox, Unraid or your NAS. LXC and OpenVZ lack the isolation features botdot needs.

### Can I just `docker compose up`, or use my own reverse proxy?

Use the installer. It creates the users, isolated Docker environments and sign-in service that Compose alone can't set up. Behind an existing proxy, forward TCP ports 80, 443 and 8443 to botdot's Caddy so it can handle HTTPS.

### Do I need a domain name?

Only for public access. [Tailscale Serve](install-linux.md#reach-botdot) gives you a private HTTPS address on your tailnet.

## Install, update and back up

### How do I install it?

Run the [Linux install command](install-linux.md#install). Choose how to reach the server and name your account. Open the printed sign-up link in a browser and create your passkey.

In **Setup**, connect one model. On first sign-in, the admin can also expand **Optional admin settings** for [Composio, boat.dev, Jev and Feedback](install-linux.md#optional-services). You can skip all four and return through `/admin`.

### Why does the installer run from the cloned source?

The source includes the code that verifies signed images before download. You can also [build your own images](install-linux.md#self-built-images).

### How do I update?

Choose **Download update** in Admin. Owners choose when to switch under **Settings → Updates → When**. The default is **At night, when idle**. [Updates and deadlines](install-linux.md#updates)

### What happens during an update?

botdot checks signatures and space, removes unused images and downloads the new version. The front door restarts. Accounts normally switch when idle. **Update now** can interrupt active work.

### What if an update fails?

Check the phase, account and log in Admin. A failed download leaves that account running. If the new server fails to start, botdot tries the previous version. Other accounts can still update. [Recovery steps](install-linux.md#signed-releases-and-rollback)

### Do I lose my bots when I update?

No. Bots, chats, memory and settings stay. Updating the [bots' computer](user-guide.md#bots-with-a-computer) separately keeps home folders, workspaces and browser logins. Reinstall programs added with `apt`.

### How do I back up and restore?

In **Settings → Backups**, choose **Download** and keep the passphrase safe. In a fresh account, choose **Restore a backup** in Setup. Automatic nightly backups require [off-site storage](install-linux.md#off-site).

### How do I uninstall?

[Back up](install-linux.md#back-up-and-restore) each account first. On the server, run `sudo sh bot-dot-source/install.sh --uninstall`. Confirming [uninstall](install-linux.md#uninstall) permanently erases all accounts and local data. It doesn't remove off-site backups or Boat PCs: [delete those yourself](install-linux.md#what-stays-elsewhere).

## Using botdot

### What does the Chief of Staff do?

Ask the [Chief](user-guide.md#what-it-does) to create a bot, schedule work, set reminders or summarize results. It can also follow up on its own. Tell it “write less” or “stop writing first” at any time.

### What is a bot, exactly?

A bot has one main assignment, its own instructions, workspace and memory. Give it a new task by chat. Start a message with `/btw` to ask a side question while it works.

### Do scheduled jobs always use AI?

No. A [script job](user-guide.md#scheduled-jobs-ai-only-when-its-needed) can run without a model and call a bot only when something needs attention. Approve scripts before they run.

### What is the Board?

Your [Board](user-guide.md#board) holds tiles for things you check or control often. Ask the Chief for a list, a reading from a service or a switch for a connected light. A tile with an alert keeps checking when the Board is closed.

### When should I start a project?

Start a [project](user-guide.md#projects) when the work needs its own board, files, calendar and team conversations. For example, keep your train's delay on your personal Board and use a project to [compare movers](../README.md#projects) and plan the move. For one conversation with several bots, use a [group](user-guide.md#groups-several-bots-in-one-chat).

### What is "Needs you"?

A list of decisions waiting for you. Open a card to review the details, such as a script to run or an email to send. You can also answer in the original chat.

### Do bots remember things?

Yes. Bots keep their own notes and share lasting facts about you. Ask what a bot remembers, tell it to correct a note or say what to [forget](user-guide.md#bots-that-learn).

### What is the bots' computer?

By default, the bots share an [Ubuntu desktop](user-guide.md#bots-with-a-computer). Each has its own screen and browser. You can watch or take control. [Shared access matters for privacy](#are-the-bots-walled-off-from-each-other).

### Can bots use my apps, like Gmail or GitHub?

Yes. Open **Settings → Apps** on the web or **Settings → Connectors** on Android and sign in to the app through Composio. If your admin hasn't set a [shared key](install-linux.md#optional-services), add your own. **All bots get access by default.** Remove access in a bot's settings. Changes like sending mail wait for approval unless you've already allowed the action.

### How do bots log in to websites?

Save logins in **Settings → Passwords** or the **bot-dot** folder in Bitwarden. botdot fills passwords on the matching website. Payments with saved cards require your OK. [What bots can reach](what-bots-can-reach.md)

### Can a bot install programs?

It can install programs on its computer with `botdot-install` or in `~/.local/bin`. If gVisor blocks `sudo`, use a rootless option. On the server, the Chief [requests a tool](user-guide.md#installed-tools-a-command-a-bot-is-missing) for one bot. Review the card before choosing **Install**.

### What is a page?

A [saved report or overview](user-guide.md#pages-reports-and-overviews-your-bots-keep). Open **Settings → Pages** and choose **Keep up to date** to schedule refreshes. Interactive pages run separately on port 8443 and [can contact external HTTPS services](adr/363-an-interactive-page-may-reach-the-internet-over-https.md).

### Can I export a report?

Choose **Open as document** on a long reply to export Word, PDF or Markdown, save to Google Docs, copy or print.

### Can bots work together?

Yes. In a [group chat](user-guide.md#groups-several-bots-in-one-chat), two to six bots can answer and hand work to each other for up to 12 replies.

### Can my bots talk with other people's bots?

Yes, in [shared rooms](user-guide.md#shared-rooms-bots-of-other-accounts-in-one-chat) on the same server. The admin must enable rooms. Bots reply when mentioned. You control who can mention yours.

## The apps

### Which apps are there?

Use a browser, the [Android app](../android/README.md), the [iPhone and iPad app](https://apps.apple.com/app/id6848825152) or the [desktop app](desktop.md) for Windows, Mac and Linux. The iPhone app needs iOS 26 or later. The App Store in EU countries doesn't have it yet, so use the web page there.

### How do I get the Android app?

Install it from [Google Play](https://play.google.com/store/apps/details?id=app.botdot), or download the `.apk` under **Assets** in the newest [Android release](https://github.com/ladrok/bot-dot/releases?q=android). Then [sign in with your passkey](install-linux.md#the-android-apps-sign-in). The Google Play app updates through Google Play and the `.apk` from your server.

### Can I install the web page as an app?

- **Chrome or Edge** offers **Install app** in botdot's Settings or the address bar.
- **Safari on Mac** has **File → Add to Dock**.
- **iPhone or iPad** has **Share → Add to Home Screen**. Open the installed app to enable notifications.

### How do notifications work?

The Android app keeps a direct connection to your server for new replies and decisions. iOS closes that connection when you leave the app, so the iPhone app's notifications go through [botdot's relay and Apple](#does-botdot-send-anything-off-my-server), with their text encrypted for your phone. Browser notifications use the browser maker's push service and are encrypted for your device.

## Security and privacy

### Can the AI see my passwords?

botdot fills saved passwords and API tokens without putting them in model prompts. **Bots sharing a computer can read secrets used there.** Only use credentials there if you trust every bot with them.

### How are accounts kept apart?

Each account has a separate Linux user, rootless Docker, gVisor containers and server. The front door checks passkeys and routes requests to the right account. [Security model](../SECURITY.md#how-botdot-is-meant-to-be-run)

### Does botdot send anything off my server?

Yes. botdot has no analytics or telemetry. Its network traffic depends on the work and services you enable.

- Your model provider receives the context needed to run a task, which may include files or screenshots. Optional services such as [Jev](install-linux.md#optional-services), connected apps, web pages and remote computers receive relevant data.
- **Notifications in the iPhone app** go through botdot's relay, `push.botdot.app`, and Apple. Their text is encrypted for your phone. The relay and Apple see which phone gets one and the ID of its chat. Signing out ends them, if your server is running at that moment. `BOT_DOT_PUSH_RELAY=off` [turns them off](install-linux.md#settings).
- botdot checks GitHub for updates and downloads images and runtime tools. It may download a search model from Hugging Face. Off-site backups are encrypted before upload.
- **Feedback to the developers** is off by default on self-hosted servers. If enabled, reports from all accounts include the kind, text, screenshots, app, version, a random report ID and the machine's own random token. botdot removes account and bot names from text. On a managed machine, each owner chooses. Their reports include the account's name and the time instead of the token, and names in the text stay. Review screenshots before sending.
- After you disable Feedback, existing reports still receive status checks every six hours until closed. Deleting an account requests deletion of its reports from the relay. [Feedback details](adr/259-feedback-goes-to-botdots-developers-through-a-relay-when-the-machine-says-yes.md)

### Who can see my data?

You and anyone with root access to the machine. The admin page shows resource usage and management details, without account contents. A shared Composio project key can access every connection in that project. Share it only among people who trust each other.

### Are the bots walled off from each other?

On the server, bots run under separate Linux users. On a shared computer, they work as one user with `sudo` and can read each other's files and browser sessions. [What bots can reach](what-bots-can-reach.md)

### What stops a bot from doing something harmful?

[Needs you](user-guide.md#review-a-card) asks before actions such as adding a bot's script to the Board, making a payment or sending mail through a connected app for the first time. Bots can already run commands and change files on the shared computer. Restrict what you make accessible there. Written instructions alone can't enforce a restriction.

### Can a web page trick the Chief?

Web content can contain misleading instructions. After reading the web, the Chief must ask before [changing bots or settings](adr/033-the-chief-reads-the-web-and-what-it-changes-after-waits.md). It can still delegate work. Review each resulting card.

### Are the images I download checked?

The installer and updater verify [release signatures](release-signing.md) before downloading published images. [Release checks](../SECURITY.md#before-a-release) also scan for known vulnerabilities and credentials. Self-built images skip signature checks.

### How do I report a security problem?

Use **Security → Report a vulnerability** on GitHub. Keep details out of public issues. [Security policy](../SECURITY.md)

## Troubleshooting

<a id="i-lost-the-sign-up-link-or-it-says-it-was-used-or-ended"></a>

### The sign-up link is lost or used.

Already created your passkey? Open the server address and sign in. For an unused account, ask the admin for another link. To replace the initial admin invitation, run this on the server with your account name in place of `ann`.

```sh
sudo docker compose --project-directory /var/lib/botdot/front-door exec front-door node front-door.js sign-up-link --account ann
```

### I lost my passkey.

Ask the admin for a **New sign-in link**. It works once for 24 hours and ends old sessions. Admins can [recover access from the server](install-linux.md#suspend-delete-and-a-lost-passkey).

<a id="on-a-public-domain-the-installer-says-caddy-doesnt-answer-yet"></a>

### Caddy has no certificate yet.

Point the domain's DNS at the server and open ports 80, 443 and 8443. Check `sudo docker compose --project-directory /var/lib/botdot/front-door logs caddy`.

### On a tailnet, the installer stops at Tailscale Serve.

Follow the printed link to enable Serve and rerun the installer.

<a id="the-installer-says-this-machines-docker-isnt-dockers-own-1"></a>

### The installer says "This machine's Docker isn't Docker's own."

Check for workloads that depend on the distribution's Docker. If safe to remove, use `sudo apt-get remove docker.io` or `sudo dnf remove moby-engine`, then rerun the installer for Docker Engine.

### The installer says this machine's docker command is Podman's.

Remove the compatibility package with `sudo dnf remove podman-docker` and rerun the installer.

### The installer says it needs Linux 5.11 or newer.

Upgrade to a [supported distribution](install-linux.md#platforms). Rootless Docker needs a kernel that supports unprivileged overlayfs mounts.

<a id="a-bot-or-the-chief-says-it-isnt-signed-in-to-claude"></a>

### A bot says it isn't signed in to Claude.

In **Settings → Models → Claude**, sign in and paste the code back, or use an Anthropic API key. You can also select another connected model for the bot or Chief.

### A run says "No space left on the server."

Admin shows **Disk full** below 200 MB free. Increase the account's disk under **Change share**. [Disk limits](install-linux.md#shares-of-the-machine)

### The update says "The account NAME needs X GB free for this update and has Y GB."

Increase the account's disk in Admin, then choose **Download update** again. The space check stopped the download before any restart.

### The update says "Couldn't download …"

Read Docker's error at the end of the message. Check free disk space and connectivity to `ghcr.io`, then retry.

### The update says "The update didn't finish. Update again."

After three hours without completion, check the last phase and log in Admin, then retry **Download update**.

### The update says to run the installer yourself.

A prerequisite needs attention. [Run the manual update](install-linux.md#updates) on the server.

### The admin page marks an account "Near its RAM".

The account is using at least 90% of its RAM share. Check the bots' computer for runaway programs or increase RAM under **Change share**.

### Bots can't use my Bitwarden logins after a restart.

Bitwarden locks on restart. Unlock it when prompted. botdot uses your master password once and discards it.

### The bots' computer lost its files.

Check for a **Reset** or Docker cleanup. Avoid pruning botdot containers and volumes, especially while stopped. [Restore a backup](install-linux.md#back-up-and-restore) if needed.

## The project

### How mature is botdot?

Version 0.x can introduce breaking changes. Only the latest version on `main` gets [security fixes](../SECURITY.md#supported-versions).

### Who builds it?

An independent developer working with coding agents. See the [contribution workflow](../AGENTS.md) and [architecture decisions](adr/README.md).

### How do I run it from source or contribute?

Use Node.js 22.13 or newer. Run `npm start` for local development and `npm test` for tests. See [Development](development.md) and [Contributing](../CONTRIBUTING.md).
