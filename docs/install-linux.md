# Install on Linux

Use a Linux server for phone access or bots that work around the clock. To run botdot on your own computer, see the [desktop app](desktop.md).

[Install](#install) | [Admin](#manage-your-server) | [Accounts](#more-accounts) | [Updates](#updates) | [Backups](#back-up-and-restore) | [Uninstall](#uninstall) | [Troubleshooting](FAQ.md#troubleshooting)

## What botdot needs, and whom it trusts

- **Linux server or full VM** with `sudo`, `curl` and Linux 5.11 or newer. Use Ubuntu 22.04+, Debian 12 or 13, Fedora, or RHEL 9 or 10 and its rebuilds. LXC and OpenVZ containers won't work. [Platforms](#platforms)
- **Plan for 4 CPUs**, 8 GB of RAM (recommended) and 40 GB of disk for one account. The installer warns about less than 8 GB of RAM or a disk under 40 GB. Tests failed with 2 GB of RAM or 20 GB of disk. We haven't tested 4 GB of RAM.
- **Access** through a public domain pointing at the server, with TCP ports 80, 443 and 8443 open, or through a private [Tailscale](https://tailscale.com) network. Choose a stable address. Passkeys are tied to it.
- **One [model connection](#connect-one-model) per account**, set up after sign-in.

**Anyone with root access can read every account's data and logins.** Keep root access private. Installing botdot changes Docker's log settings and can restart Docker, interrupting other services. [Review the system changes](#what-the-installer-changes-on-the-machine).

## Install

Run this on the server from a directory you own.

```bash
curl -fsSL https://raw.githubusercontent.com/ladrok/bot-dot/main/get.sh | sudo sh
```

1. Approve missing prerequisites. Choose a public domain or a tailnet and follow the [connection steps](#reach-botdot).
2. Choose your admin account name. Use 2 to 24 lowercase letters, digits or hyphens, starting with a letter.
3. Open the installer's **sign-up link** in a browser and create a passkey. Keep the link private. It works once and expires in 7 days. [Lost the link?](FAQ.md#the-sign-up-link-is-lost-or-used)
4. In **Setup**, [connect one model](#connect-one-model) and choose **Meet your Chief of Staff**.

On first sign-in, **Optional admin settings** in Setup opens [services](#optional-services) and [Feedback](#feedback-to-the-developers) in a separate tab. You can skip all four options.

The command installs git if needed and clones or updates `./bot-dot-source`. To inspect the source first, run these commands separately.

```bash
git clone https://github.com/ladrok/bot-dot.git bot-dot-source
sudo sh bot-dot-source/install.sh
```

### Optional services

The installer skips these machine settings. To change them later, sign in as the admin and open `https://<your address>/admin`.

| Admin setting | What it enables |
| --- | --- |
| **Composio** | A [project key](https://platform.composio.dev) lets people connect Gmail, GitHub and other apps in **Settings → Apps**. Each person signs in to their own apps, but the project key can access all of them. |
| **boat.dev** | A [boat.dev key](https://boat.dev/dashboard?tab=api-keys) makes a paid cloud computer available as the **Boat PC**. |
| **Decision model** | Select **Jev latest** and add an [OpenRouter key](https://openrouter.ai/settings/keys) to let Jev make short decisions, such as who replies in a group. This sends short texts to OpenRouter and TypeSafe: group messages that name no bot, messages to a bot at work, and things botdot noticed, such as a new mail's subject or a waiting card, with some context. With **Wake bots only when needed** on, it also sends notes between bots and calls to jobs. |

**Share a Composio project only among people who trust each other.** Accounts with their own key keep it. Switching projects requires reconnecting apps. [How the machine key works](adr/206-the-machines-composio-key-goes-to-every-account.md)

### Feedback to the developers

Sending Feedback to botdot's developers is **off by default**. In **Admin → Feedback**, you can send future reports from all accounts to the developers instead of the admin. This includes text and screenshots. Turning it off leaves earlier reports available for status updates. [What leaves the server](FAQ.md#does-botdot-send-anything-off-my-server)

On a managed machine, each owner chooses separately during sign-up and can change the choice in Settings.

## Reach botdot

- On a **public domain**, Caddy gets the HTTPS certificate automatically. Check DNS and ports 80 and 443 if it can't. Port 8443 serves interactive pages.
- On a **tailnet**, follow the installer's link to sign the server into Tailscale. If prompted, enable Tailscale Serve and rerun the installer. Only devices with tailnet access can reach botdot.
- On a **phone**, open the server address in the [app](../README.md#android-and-iphone) from Google Play or, on iOS 26 or later, the App Store. A browser works too. In Safari, use **Share → Add to Home Screen**.

Keep the front door on `127.0.0.1:4700` and each account's server on its private Unix socket. Never expose them directly.

### The Android app's sign-in

Choose **Sign in with your passkey**. Your phone's browser opens the server's sign-in page. Use the password manager that holds the passkey, then tap **Back to the app** if the browser stays open.

On Android 14+, enable a third-party password manager in **Passwords, passkeys and accounts** and Chrome's **Autofill services**, or use a browser that already has the passkey.

Current builds need no server configuration. Older builds use Android Credential Manager and `/.well-known/assetlinks.json`. The front door includes the release key. To add other signing fingerprints for those builds, pass `FRONT_DOOR_ANDROID_KEYS=AA:BB:…,CC:DD:…` to the installer.

## Connect one model

Choose a connection in **Setup**. **Unavailable connections** explains what your server can't run. Add more or change the default in **Settings → Models**.

| Connection | What to do |
| --- | --- |
| ChatGPT | With an eligible account and workspace, choose **Continue with ChatGPT** and approve access. Select a model, then choose **Use this model** on the web or **Use** on Android. [Background work needs separate permission](adr/346-chatgpt-plan-sign-in-is-offered-on-every-install.md). |
| OpenAI project key | Choose **Connect OpenAI**, then **Verify and save**. The project key needs permission to list models and stream a Responses reply. |
| [Claude](#sign-in-to-claude) | Use a subscription with Claude Code access or an Anthropic API key. On Android, open **Claude settings**. |
| [Google](#connect-google-antigravity) | Sign in with a Google account that has access to Antigravity models. |
| [Mistral](#connect-mistral) | On a self-hosted server, sign in with Mistral to use Vibe or enable the separate API key connection. |
| Another provider | For Anthropic-compatible APIs, use **Connect a provider** under Claude on the web or **Settings → Models → Providers**. For **Custom model connections**, enter a Responses or Chat Completions address and any required key. The model must stream text and call functions. |

At **Model connected**, you can give your Chief of Staff a name. Choose **Meet your Chief of Staff** to open the chat.

### Sign in to Claude

Choose **Sign in to Claude**, sign in and paste the code back. Bots can work unattended on your subscription. Check [Claude Code's legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance) and the [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) before you rely on that.

For API billing, choose **Use an API key instead** and paste a key from the [Claude Console](https://console.anthropic.com). botdot verifies and encrypts the key. Switch between the two in **Settings → Models → Claude**.

### Connect Google (Antigravity)

Choose **Sign in with Google**, open Google's link and paste the code back. Bots, jobs, groups and the Chief can use your Google models. [Short background calls](adr/357-the-owner-chooses-the-model-of-the-background-calls.md) need another connection.

Every server [downloads the pinned CLI in the background](adr/359-google-sign-in-is-on-for-every-account.md). On failure, check access to GitHub. Downloads retry every 30 minutes. The CLI can't run as root. The old `BOT_DOT_AGY_ENABLED` setting has no effect.

The token stays in the account's private configuration, outside its data folder. After **Sign out**, revoke access in your Google account too.

### Connect Mistral

On a self-hosted server, open **Setup** or **Settings → Models → Mistral Vibe**. Choose **Sign in with Mistral**, approve the code in your browser and return to botdot. Once connected, choose **Mistral Vibe** as the default or for an individual bot. Turn on **Advanced** to see those choices. Vibe uses its default model. Set `BOT_DOT_VIBE_ENABLED=0` and recreate the account server to disable both Mistral connections.

Vibe is unavailable on managed machines. Before offering it to others, check [Mistral's commercial terms](https://legal.mistral.ai/terms/commercial-terms-of-service/) and obtain any required written authorization. The packaged [Vibe runtime](https://github.com/mistralai/mistral-vibe) includes its Apache-2.0 license and notices. [ADR 351](adr/351-vibe-runs-through-the-accounts-mistral-connection.md)

For a separate **Mistral API key** connection, follow these steps.

1. On an authorized self-hosted installation, add `BOT_DOT_VIBE_ENABLED=1` to the account's [`.env`](#settings).
2. Recreate the account server, replacing `ann` with its name in both paths.

```sh
sudo DOCKER_HOST=unix:///run/botdot-accounts/ann/docker.sock docker compose \
  --project-directory /var/lib/botdot/accounts/ann up -d --no-deps bot-dot
```

3. In **Setup** or **Settings → Models**, connect a Mistral API key and choose a verified model. The account encrypts the key.
4. After migrating pilot bots, remove `BOT_DOT_VIBE_PILOT_BOT`, `BOT_DOT_VIBE_MODEL` and the retired `/config/vibe-api-key` in the configuration volume. Revoke any dedicated pilot key.

**Verify** on test accounts with Mistral alone and alongside Claude and Codex. Check model discovery, a streaming reply and reading a test file. Ask for an action in a test app. Wait over 60 seconds, approve it in **Needs you** and confirm it runs once and finishes. Stop another turn while it waits and check that its card closes. Replace the key and test another reply. Check setup, model selection, chat and approvals on the web, desktop and Android. For a plan, check device sign-in, cancellation, a text reply, an approval and sign-out on the web and both phones.

**Roll back** by moving defaults, the Chief and bots to another model. Disconnect the key if needed, remove `BOT_DOT_VIBE_ENABLED`, recreate the server and verify the connection is gone.

## Manage your server

Sign in with the admin passkey you created during installation. In the web app, choose **Admin** (the shield near **Settings**) or add `/admin` to your server address, for example `https://bots.example.org/admin`. Only the admin account sees this page. Local desktop installs and [managed machines](#managed-machines) have no admin page.

| What you want to do | Where to go in Admin |
| --- | --- |
| Invite someone | **Sign-ups → New sign-up link**. Share it privately. It works once for seven days. Revoke unused links here. [Add accounts](#more-accounts) |
| Help someone who lost a passkey | In **Accounts**, open their row and choose **New sign-in link**. It works once for 24 hours and ends old sessions. [Recover access, including your own](#suspend-delete-and-a-lost-passkey) |
| Check capacity | Open **Accounts** for CPU, RAM and disk use. Select an account and choose **Change share**. Set defaults in **Settings → Machine**. [Resource limits](#shares-of-the-machine) |
| Pause an account | In **Accounts**, choose **Suspend** to stop its bots and keep its data. **Resume** brings it back. **Delete** permanently removes the account and its data. |
| Update botdot | Open **Settings → Update → Download update**. Check versions and any failures here. Each account switches at its chosen time, subject to the [update deadline](#updates). |
| Set up nightly backups | Open **Settings → Off-site backup** and [connect storage](#off-site). Keep the repository password somewhere safe off the server. For your own account, use **Settings → Backups** in the app. |
| Check what happened | Open **Audit log** and filter by account or action. **Usage** shows activity counts. **Feedback** shows reports sent to the admin and lets you choose where new reports go. |

The admin page doesn't show people's chats, files or saved passwords. People can include text and screenshots in Feedback. Anyone with root access to the machine can read account data.

Self-hosted botdot sends its developers no usage telemetry or analytics. The server keeps usage counts locally. [Feedback to the developers](#feedback-to-the-developers) is off by default. See [what leaves the server](FAQ.md#does-botdot-send-anything-off-my-server) for model requests, connected apps and update checks.

## More accounts

In **Admin → Sign-ups**, choose **New sign-up link**. Share it privately with one person. Each link works once for 7 days. You can check or revoke it on the same page.

The new owner chooses a name and creates a passkey. Allow a few minutes for botdot to create their Linux user, rootless Docker, server and storage. Each owner connects their own model.

Enable **Shared rooms** to let people on the same machine chat with each other's bots. Turning this setting off (the default) closes all [shared rooms](user-guide.md#shared-rooms-bots-of-other-accounts-in-one-chat).

### Suspend, delete, and a lost passkey

Open **Admin → Accounts** and choose the account's actions.

- **Suspend** stops the server and computer but keeps the data. **Resume** restarts them. Updates leave suspended accounts stopped.
- **Delete** permanently removes the account, its data, containers and Linux user after you type its name. Owners can also delete their account in Settings. [Download a backup](#back-up-and-restore) first. The admin account can't be suspended or deleted here.
- **New sign-in link** lets an existing owner replace a lost passkey and ends old sessions. It works once for 24 hours.

If you're locked out as admin, run this on the server with your account name in place of `ann`.

```sh
sudo docker compose --project-directory /var/lib/botdot/front-door exec front-door node front-door.js sign-in-link --account ann
```

### Shares of the machine

**Admin → Settings → Machine** sets the default share. Use **Change share** on an account to override it, or **Back to the default share** to reset it. The admin page shows load and usage every minute.

| Resource | Default | Effect |
| --- | --- | --- |
| CPU | 2 CPUs | Hard limit on the account's Docker |
| RAM | Half the machine, aiming for 5 GB or more while reserving 2 GB for the system, with a floor of 2 GB | Hard limit. The admin page flags shares larger than the machine. |
| Disk | 30 GB | Growth applies immediately. A smaller size applies to new accounts only. |

CPU and RAM limits apply immediately. The account's computer takes the new size at its next start. Each account's disk is mounted from `/var/lib/botdot/disks/<name>.img`. Older accounts may predate disk limits.

Allow about 15 GB per account for images and data, plus space for updates. The server image is about 4 GB and the desktop image about 7 GB. The desktop image changes when the bots' computer is updated or reset.

## Updates

In **Admin → Settings → Update**, choose **Download update** (**Install built version** if you build your own images). The page shows each version and any failures. The update preserves bots, settings and data. [Troubleshoot an update](FAQ.md#what-if-an-update-fails)

On a server with an admin, the admin's Chief of Staff says when a new version is available, at most once in 7 days and never during quiet hours. The **Admin** icon on the web shows a dot until the server is updated. Images you build yourself have no such notice.

The admin's update downloads the release. Each owner chooses **Settings → Updates → When**. The default is **At night, when idle**. Alternatives are **As soon as it's ready** and **When I say**. **Update now** can interrupt active work.

The deadline defaults to 7 days. Admins can choose 1 to 60 days. Once it passes, botdot waits up to 24 hours for an idle moment, then switches anyway. An account can stay only one version behind. [Update timing](adr/271-an-account-switches-to-a-new-version-when-it-is-idle-at-the-time-its-owner-chose.md)

If the update asks you to run the installer, use the following command. A manual install updates all running accounts immediately, including those waiting to switch.

```bash
git -C bot-dot-source pull --ff-only && sudo sh bot-dot-source/install.sh
```

This also migrates old `ghcr.io/kordal` image names to `ghcr.io/ladrok` without changing mirrors or local builds. For pre-account installs in `~/bot-dot`, the installer offers to stop the old server and install beside it. It leaves the old data in place without importing it.

### Signed releases and rollback

The installer and updater check [release signatures](release-signing.md) before downloading `ghcr.io/ladrok/bot-dot` (server and front door) and `ghcr.io/ladrok/bot-dot-desktop` (bots' computer). A missing or invalid signature stops the operation.

To request a [specific release](adr/155-an-update-can-name-its-version-and-keeps-a-snapshot-of-each-accounts-data.md), prepare a root-owned file with the signed server digest (`sha256:` followed by 64 hex digits) on the first line. Move it to `/var/lib/botdot/front-door/requests/UPDATE`. An empty file selects the latest release.

Releases older than the front door or signed before 5 November 2026 are ineligible. Check `front-door/status/update.json` for the requested version (`named`), phase and errors. The full log is `/var/lib/botdot/update.log`.

Before switching, botdot snapshots the account's data, Compose file and `.env` if at least 20% of its disk can remain free. A failed start restores that snapshot. A successful start deletes it. If the machine stops during a switch or while a snapshot is being put back, the account's next start or update puts the snapshot back, unless the account's server has answered since or the update is to the version the interrupted switch was to.

**Rollback discards changes since the switch.** Only an interrupted switch can leave a snapshot. To use it for `ann`, run `sudo touch /var/lib/botdot/front-door/requests/ROLLBACK-ann`. Check `front-door/status/account-ann.json` for `rolledback`, `kept` or `failed`.

### Self-built images

Local image names bypass download and signature checks. Build both images with `make` from source you trust.

```bash
cd bot-dot-source && sudo make images && \
  sudo BOT_DOT_IMAGE=bot-dot/server:latest BOT_DOT_COMPUTER_IMAGE=bot-dot/desktop:latest sh install.sh
```

For later updates from that folder, run `git pull --ff-only && sudo make images && sudo sh install.sh`. A successful install cleans unused images in each account's Docker. Remove old host builds yourself unless you use staging. Images used by stopped containers stay.

For staging, run `sudo make staging REF=main` with the desired branch. It requires a clean checkout, fetches the branch, builds, installs, then trims the host's build cache and unused botdot images. It warns below 25 GB free and stops below 15 GB in Docker's data folder or `/var/lib/botdot`. Override with `STAGING_WARN_GB`, `STAGING_MIN_GB` and `STAGING_CACHE_GB` (default 15).

Staging keeps `latest` and `previous`. A failure skips cleanup and retains `before-deploy`. To go back one successful deploy, tag both `previous` images as `latest` and rerun the installer. To resume signed releases from the source folder, run

```bash
git checkout main && git pull --ff-only && sudo BOT_DOT_IMAGE=ghcr.io/ladrok/bot-dot:latest BOT_DOT_COMPUTER_IMAGE=ghcr.io/ladrok/bot-dot-desktop:latest sh install.sh
```

## Back up and restore

In **Settings → Backups**, check the last [off-site backup](#off-site) or save your account with **Download**. Use a passphrase of at least 12 characters. **Keep the passphrase separately. Without it, you can't restore the file.**

The encrypted `.bdb` file includes your data, the Vault key and the computer's `/workspace` without `node_modules`. It excludes Claude and Bitwarden sign-ins and downloaded models. The server streams the file without keeping a copy. Old nightly files in `data/backups` still work but are removed after a successful download or off-site backup.

To restore into a fresh account, choose **Restore a backup** in **Setup**. Reconnect any services that require a new sign-in.

### The whole machine

To back up every account, including suspended ones, run this as root.

```sh
sudo touch /var/lib/botdot/front-door/requests/BACKUP
```

Check `/var/lib/botdot/front-door/status/backup.json` for `done` before copying `/var/lib/botdot/backup` to secure storage. **The set is unencrypted and contains all accounts' data and Vault keys.** It replaces the previous set only on success. Computers keep running during the copy.

The set includes the front door's passkeys, links and audit log, each account's data and `.env`, the configuration volume, and the computer's `workspace`, `home` and `browser` volumes. It excludes account backups and browser locks. `manifest.json` records the version, machine ID, admin, accounts and SHA-256 checksums.

To restore, install the **same version on a clean machine with the same domain and admin name**. Place the set in `/var/lib/botdot/backup` and run

```sh
sudo touch /var/lib/botdot/front-door/requests/RESTORE
```

The installer verifies the version, admin and checksums before replacing data. Owners keep their passkeys. Check `front-door/status/restore.json` for `restored`. Both status files include the phase, account and error on failure. See `journalctl -u botdot-accounts` or `/var/lib/botdot/requests.log` without systemd.

### Off-site

For automatic nightly backups, connect a [restic repository](adr/157-the-machine-backs-itself-up-off-site-with-restic.md). botdot encrypts the data before it leaves the machine and streams each part directly to storage.

**Hetzner Storage Box**

1. Open **Admin → Settings → Off-site backup** and enter a read/write API token for the Hetzner Console project holding the box.
2. Choose **Connect**. botdot creates a sub-account for this machine, installs its SSH key and starts a backup. It discards the token and sub-account password.
3. **Save the repository password off the machine** before choosing **Saved**. It won't be shown again. Enable Storage Box snapshots to protect against deletion from the server.

**Command line**

For an existing storage target, substitute your repository address.

```sh
sudo BOT_DOT_OFFSITE_REPO=sftp://u123456-sub1@u123456-sub1.your-storagebox.de:23/botdot sh /var/lib/botdot/bin/install.sh --offsite
```

The first run verifies and installs restic 0.19.1 in `/var/lib/botdot/bin`. It creates `offsite/ssh_key` and `offsite/password` under `/var/lib/botdot` for root. To supply a password, set `BOT_DOT_OFFSITE_PASSWORD`. Save a separate copy. Install the printed public key on the storage host and rerun the command. Use a separate sub-account per machine.

**Schedule and retention**

- `botdot-offsite.timer` runs between 02:00 and 04:00 server time. For an extra backup, choose **Back up now** or run `sudo touch /var/lib/botdot/front-door/requests/OFFSITE`.
- By default, restic keeps 7 daily, 4 weekly and 3 monthly snapshots. Admin can keep only the latest 1, 2, 3, 5, 7, 14 or 30 instead. Pruning runs weekly and after a retention change. Include the storage provider's own snapshots when setting a privacy policy.
- Each [backup part](#the-whole-machine) has `instance=`, `account=` and `part=` tags as applicable. Account data excludes nested backups, `node_modules` and unfinished `.part` files. A failed part doesn't block the others.
- Check **Admin**, `front-door/status/offsite.json` or `journalctl -u botdot-offsite`. Keep the `instance` ID for disaster recovery. The status includes `lastSuccess`, `snapshots`, `failed`, `error` and the weekly integrity check. Admin gets an alert after failure or 26 hours without success and another on recovery.
- Deleting an account removes its local backup immediately. The first nightly run after 14 days removes its off-site snapshots. The `born=` tag protects newer accounts with the same name. See `front-door/status/offsite-forgotten.json` and the audit log.

**Test a restore**

Each week restic checks the next twentieth of the repository. To test a full account, run

```sh
sudo sh /var/lib/botdot/bin/install.sh --restore-test ann
```

This checks file sizes, tar archives, `memory.db` and the bot count in `/var/lib/botdot/restore-test`, then removes the temporary files. It requires space for the account plus 512 MB and refuses to overlap a backup. Check `front-door/status/restore-test.json` for `passed`. A failure marks the backup late until a test passes. The equivalent root request is `RESTORE-TEST` with the account name on line one.

To extract just one part, set `RESTIC_REPOSITORY` and `RESTIC_PASSWORD_FILE` and run `restic dump --tag part=data,account=ann latest /accounts/ann/data.tar > data.tar` in a secure folder.

**Restore a machine**

1. Install the same version on a clean machine with the same domain and admin name. Allow twice the backup size plus 512 MB free under `/var/lib/botdot`.
2. As root, prepare a private file (mode `600`) containing the repository address, restic password and, if needed, the Storage Box sub-account password on separate lines. Move it into `/var/lib/botdot/front-door/requests` as `OFFSITE-SET`. Wait for the first backup to finish.
3. Request `latest` or a manifest snapshot ID (8 to 64 hex digits). Replace the second line below with the old machine's instance ID.

```sh
printf 'latest\n1a2b3c4d\n' | sudo tee /var/lib/botdot/front-door/requests/OFFSITE-RESTORE
```

The installer rejects incomplete backups and concurrent runs. It verifies all parts in `/var/lib/botdot/offsite-restore` before [restoring the set](#the-whole-machine), including the old instance ID and account identifiers. Check `front-door/status/restore.json` for the snapshot, phase and result. [Restore protocol](adr/159-the-console-turns-a-machines-off-site-backup-on-and-restores-a-machine-from-it.md)

## Uninstall

**Download backups before uninstalling. This erases every account, its data, passkeys and local backups.**

Off-site backups and Boat PCs stay. [See what to do about them first](#what-stays-elsewhere).

```bash
sudo sh bot-dot-source/install.sh --uninstall
```

Review the list and type `yes` to remove botdot's containers, users, disks, units, AppArmor profile, Tailscale Serve settings, unused release images and `/var/lib/botdot`. Docker, Tailscale, local builds and images in use stay. A second question covers `runsc`, gVisor's apt source and `docker-ce-rootless-extras`. **`BOT_DOT_YES=1` skips confirmation and keeps the packages.**

If anything remains, review the list and rerun the uninstaller. Remove your cloned source separately. To leave a tailnet, remove the server in Tailscale's admin console.

### What stays elsewhere

The uninstaller doesn't remove off-site backups or Boat PCs.

**Before uninstalling**

- To keep the off-site backups, save their password (`sudo cat /var/lib/botdot/offsite/password`), the repository's address and this server's ID (`sudo grep -E 'BOT_DOT_(INSTANCE|OFFSITE_REPO)' /var/lib/botdot/front-door/.env`). Uninstalling erases all three, and you need them to [restore](#off-site).
- If several botdot servers use the same boat.dev account, also save the ID to tell this server's Boat PCs apart.
- Everyone who uses the iPhone app with this server should sign out of it first. Once the server is gone, they may not be able to.

**After uninstalling**

- **Off-site backups** stay until you delete them at your storage provider. Delete the backup repository's folder and any snapshots the provider made of it. On a Hetzner Storage Box, also delete the sub-account botdot used.
- **Boat PCs** hold the bots' files. Delete them in your [boat.dev dashboard](https://boat.dev/dashboard). Their names start with `botdot-`, usually followed by the server's ID and the account's name. If an account's owner added a boat.dev key of their own, only they can delete the Boat PCs made with it, in their own dashboard. A running Boat PC costs money until it stops, within about 2 hours. A boat.dev plan goes on until you cancel it. boat.dev may delete a stopped Boat PC after 14 days at the earliest, so don't wait for it.

### By hand

If the uninstaller can't run, stop new work first. Skip missing units. Run the account commands for **each** account, replacing `ann`.

```bash
sudo systemctl disable --now botdot-accounts.path botdot-load.timer botdot-offsite.timer botdot-computers.timer
sudo systemctl stop botdot-accounts.service botdot-load.service botdot-offsite.service botdot-computers.service

sudo DOCKER_HOST=unix:///run/botdot-accounts/ann/docker.sock docker compose --project-directory /var/lib/botdot/accounts/ann down
sudo systemctl disable --now botdot-account@ann
sudo umount /var/lib/botdot/accounts/ann
```

After stopping all accounts, shut down the front door.

```bash
sudo docker compose --project-directory /var/lib/botdot/front-door down
```

On a tailnet, use `sudo tailscale serve --https=443 off` and `sudo tailscale serve --https=8443 off`. Inspect `sudo docker image ls` before removing unused botdot images with `sudo docker image rm`.

These steps preserve account data. For permanent removal, verify all account disks are unmounted and backups are safe. Prefer rerunning the uninstaller. Manual cleanup also requires removing `/var/lib/botdot`, users `botdot-door`, `botdot-embed` and `botdot-<name>`, their subordinate ID entries, botdot's systemd units and overrides, and any `botdot-rootlesskit` AppArmor profile.

## Platforms

Use an Intel/AMD (`x86_64`) or ARM (`aarch64`) machine with Linux 5.11 or newer. Rootless Docker needs a kernel that lets an unprivileged user mount overlayfs. Use a full VM or physical host. Docker-in-Docker, LXC and OpenVZ are unsupported.

| Distribution | Installer | Tested releases |
| --- | --- | --- |
| Ubuntu 22.04 and newer | `apt-get` | 22.04, 24.04 |
| Debian 12 and 13 | `apt-get` | 12, 13 |
| Fedora | `dnf` | 43 |
| RHEL 9 and 10, Rocky Linux, AlmaLinux, CentOS Stream, Oracle Linux | `dnf` | Rocky 10, AlmaLinux 9 |
| Other distributions | Install prerequisites manually | Untested |

CI runs on Intel/AMD. Real ARM hardware and enforcing SELinux are untested. For a startup failure on SELinux, check `sudo journalctl -u botdot-account@ann` and `sudo ausearch -m avc -ts recent`, substituting your account name.

Manual prerequisites include Docker Engine from docker.com with Compose and [rootless Docker](https://docs.docker.com/engine/security/rootless/) (`dockerd-rootless.sh`), `newuidmap`, `slirp4netns`, `setfacl` and [gVisor's runsc](https://gvisor.dev/docs/user_guide/install/) at the `GVISOR_RELEASE` in [install.sh](../install.sh).

### What the installer changes on the machine

- Installs missing packages after confirmation, including Docker CE, rootless extras, `uidmap` or `shadow-utils`, `slirp4netns`, `acl` and, on a tailnet, Tailscale. On Fedora and RHEL it adds `/etc/yum.repos.d/docker-ce.repo`.
- Installs gVisor from `/etc/apt/sources.list.d/gvisor.list` on Debian and Ubuntu. Elsewhere it verifies SHA-256 checksums and installs `runsc` and `gvisor-bin` in `/usr/local/bin`, recorded in `/etc/botdot-gvisor`.
- Sets log limits in `/etc/docker/daemon.json` and restarts Docker.
- Creates `botdot-door` for the front door and `botdot-<name>` with subordinate user and group IDs for each account. Each account runs its own rootless Docker under gVisor. The [shared search service](adr/275-one-embedding-server-is-shared-by-every-account-on-a-botdot-machine.md) runs as `botdot-embed` and uses a private socket per account under `/var/lib/botdot/embed`.
- Creates `botdot-*` systemd units for Docker, account requests, load checks and firewall rules, plus the `botdot-rootlesskit` AppArmor profile on Ubuntu 24.04.

The front door runs without root privileges. It writes requests to `/var/lib/botdot/front-door/requests`. The systemd unit `botdot-accounts.path` runs `/var/lib/botdot/bin/install.sh --requested` as root. Check `journalctl -u botdot-accounts` on failure. Without systemd, rerun the installer after a reboot to restart the loop.

## Settings

The installer writes `/var/lib/botdot/front-door/.env` and `/var/lib/botdot/accounts/<name>/.env`. Rerun it after editing these files. Paths below assume the default `BOT_DOT_DIR=/var/lib/botdot`.

| Variable | Use |
| --- | --- |
| `BOT_DOT_REACH`, `BOT_DOT_DOMAIN`, `BOT_DOT_ADMIN` | Preselect `public` or `tailnet`, the domain for public access and your account name. |
| `BOT_DOT_YES=1` | Continue past RAM and disk warnings. Use when piping answers, since warnings consume input first. Without a terminal or input those warnings don't stop the install. This also skips uninstall confirmation. |
| `BOT_DOT_VERBOSE=1` | Show Docker download details and technical warnings. See `/var/lib/botdot/install.log` for the full download log. |
| `FRONT_DOOR_FEEDBACK_TO_DEVELOPERS` | Starts at `0` on new self-hosted installs. Reruns preserve the choice saved in Admin. |
| `BOT_DOT_OPENROUTER_KEY`, `BOT_DOT_BOAT_KEY`, `BOT_DOT_COMPOSIO_KEY` | Automation can supply [machine keys](#optional-services) on install or rerun. Missing or empty values skip setup. The installer warns and skips keys it can't verify. Desktop-only installs ignore them. |
| `TZ` | Use the server's time zone for schedules, falling back to UTC. Switch to your device's time zone in Setup. |
| `CLAUDE_CODE_OAUTH_TOKEN` | For one account, supply a token from `claude setup-token` instead of signing in through Setup. |
| `BOT_DOT_PUSH_RELAY` | In an account's `.env`: the push relay the iOS app's notifications go through ([ADR 150](adr/150-iphone-notifications-go-sealed-through-a-project-relay.md)). Unset is the project's, `https://push.botdot.app`, which sees no notification's text. `off` sends iPhones no notifications. |

The [desktop app](desktop.md) uses `BOT_DOT_REACH=local` for a single account on `http://localhost:4700` (`BOT_DOT_PORT`). Mac and Windows use a Linux VM. Linux adds `BOT_DOT_LOCAL_HOST=1` to run directly with firewall rules for private addresses and SMTP. Local installs have no admin page.

### Installer output

A successful install or update ends with `BOTDOT_READY` and one JSON object. A failed run omits it.

```text
BOTDOT_READY {"origin":"https://botdot.example.com","version":"1a2b3c4","reach":"public","accounts":["ann"],"signUp":"https://botdot.example.com/sign-up/…"}
```

`reach` is `public`, `tailnet` or `local`. Managed machines add `variant` (`one` or `several`). Treat `signUp` as a secret. It appears only until the first account exists, never on an update. Managed installs show it only here. Local installs put it in the preceding `BOTDOT_LOCAL` line instead.

## Your data

| Location under `/var/lib/botdot` | Contents |
| --- | --- |
| `front-door/data` | Accounts, passkeys, machine settings and audit log |
| `accounts/<name>/data` | Bots, chats, runs, memory and encrypted Vault |
| Account's rootless Docker volumes | Vault key, Claude and Bitwarden sign-ins, workspace and browser profiles |

Use `sudo` to inspect the data folder. **Keep the existing ownership** so the account's server can read it.

## Managed machines

The [fleet console](adr/154-one-vps-per-customer-a-managed-machine-run-from-a-fleet-console.md) manages these machines. There is no admin account or admin page. Set `BOT_DOT_MANAGED=1` on the **first install** with public or tailnet access. `BOT_DOT_ADMIN` names the first account (default `owner`). That owner creates a passkey through the setup link in [the installer's final line](#installer-output).

- `BOT_DOT_VARIANT=one` is the default. Rerun with `several` to allow sign-up links without losing passkeys. Returning to `one` requires only the first account to remain.
- Each account gets 6 CPUs, 9 GB RAM and 150 GB disk. Capacity checks reserve 2 GB RAM for the system. Two accounts need 12 CPUs and 20 GB RAM. Insufficient CPU or RAM blocks installation or additional sign-ups.
- [Egress rules](adr/156-a-managed-machines-computers-reach-no-private-address-metadata-or-smtp.md) block new connections from account users to private and link-local addresses and TCP 25 and 465 over IPv4 and IPv6. Local DNS and replies remain available. Inspect with `sudo iptables -S BOTDOT-GUARD`.
- On Ubuntu, `/etc/apt/apt.conf.d/51botdot-docker` enables unattended Docker updates and `/etc/apt/preferences.d/botdot-docker` pins the installed major version. Uninstall removes both.

The following requests use **root-owned** files in `/var/lib/botdot/front-door/requests`. Read results in `/var/lib/botdot/front-door/status`. For secrets, prepare a file with mode `600` outside the requests folder and move it into place when complete.

### Sign-in and sign-up links without the admin page

Choose one request. These also work on self-hosted machines.

| Request file | Effect | Status file |
| --- | --- | --- |
| `SIGN-IN-ann` | Replace a lost passkey for `ann`. Single use, valid for 24 hours. | `sign-in-ann.json` |
| `SIGN-UP` | Invite a new account on a machine allowing several. Single use, valid for 7 days. Put `bob` on line one to reserve it for that name. | `sign-up.json` or `sign-up-bob.json` |
| `REVOKE-SIGN-UP-bob` | Cancel open sign-up links reserved for `bob`. | `revoke-sign-up-bob.json` |

For example, run `sudo touch /var/lib/botdot/front-door/requests/SIGN-IN-ann`. Read `url` and `expires` from the status file when `state` is `made`, or check `error` on failure. A new named invitation revokes older invitations for that name. A revocation reports `count`. The audit log records the action without the link.

### The whole machine paused

Run `sudo touch /var/lib/botdot/front-door/requests/SUSPEND` to stop all accounts and keep their data. Use `RESUME` to restart them. If both files exist, the newer wins. Check `suspend.json` for `suspended`, `resumed`, `refused` or `failed`. Accounts held for migration stay paused.

### Moving one account to another machine

[Move an account](adr/254-the-fleet-console-moves-one-account-to-another-machine-through-the-off-site-backup.md) using an [off-site backup](#off-site). The first account stays on the source machine. Both machines need the same version. The destination needs capacity for the account, an unused name and twice the backup size plus 512 MB.

1. On the source, put `on` in `HOLD-bob` to suspend the account and start a backup. Wait for `hold-bob.json` to show `held` and `lastSuccess`. If cancelling, use `off`.
2. On the destination, create `IMPORT-bob` with the old instance ID, repository address (blank for the current repository), restic password and, for a Storage Box, sub-account password on separate lines. The installer verifies the latest backup under `/var/lib/botdot/account-import` and removes the temporary files.
3. Wait for `import-bob.json` to show `imported`. Issue `SIGN-IN-bob` so the owner can create a passkey for the new address.
4. **Only after the owner confirms the move**, use `DELETE-bob` on the old machine. Verify `deleted` in `delete-bob.json`. This permanently removes the old account.

### The console's keys

For a managed machine, the console can provide an OpenRouter or Composio key after install through [`KEYS`](adr/162-the-fleet-console-gives-a-managed-machine-its-operators-keys.md). Use one line each, `openrouter <key>` or `composio <key>`. Keys must have 8 to 300 letters, digits, hyphens or underscores. Invalid lines are ignored.

The installer removes the request and hands accepted keys to the front door through `data/install-keys.json`. The front door reads it within a minute. Check `keys.json` for `handed` or `refused` and per-service flags. It contains no keys.

### Terms and privacy policy

Pass both `FRONT_DOOR_TERMS_URL` and `FRONT_DOOR_PRIVACY_URL` to require acceptance before passkey creation. `FRONT_DOOR_TERMS_VERSION` defaults to `1` and allows 1 to 40 letters, digits, dots, hyphens or underscores. These settings persist in the front door's `.env` and work on self-hosted servers too.

The front door records the version, time and a `terms-agreed` audit entry. Changing the version requests acceptance again on the next sign-in.

### Subscription page

On managed machines, `FRONT_DOOR_SUBSCRIPTION_URL` adds a **Subscription** link to Settings. Use HTTPS. The front door substitutes the account name for `{account}`, as in `https://billing.example.com/manage?account={account}`.

### Hosting provisioning and review demos

- Run `sudo sh install.sh --prerequisites` to prepare a base image without accounts or botdot images. `BOT_DOT_INSTALL_TO=sha256:<64 hex digits>` pins the first install to a signed release with matching source and desktop revisions.
- Managed setup streams the verified server image through a private FIFO between Docker daemons. Either export or import failure blocks readiness and reports Docker's error.
- Managed machines prepare the bots' computer in the background. See `systemctl status botdot-computers.service`, `front-door/status/computer-preparation.json` and the journal (or `computer-preparation.log` without systemd). The timer retries transient failures. After resolving disk or authentication errors, run `sudo sh /var/lib/botdot/bin/prepare-computers.sh --retry` or rerun the installer.
- **Review demos only** use a reusable random code. Supply its SHA-256 hash as `BOT_DOT_DEMO_CODE_SHA256` on the first install of a dedicated managed one-account machine. Use the console's passkey-protected **Demo access** for the address and code. Reviewers choose **Sign in** and enter the code to open a fictional project. Remove the hash and end the account's sessions to revoke access, or delete the demo VPS.
