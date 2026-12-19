# Install the desktop app

## Before you download

- **Connect to a server** for phone access or work that continues while your computer sleeps. Use an existing server or [install one on Linux](install-linux.md).
- **Run locally** for one account on this computer. Check the [requirements](#requirements) first. Local hosting is in preview.

Both options need [one model connection](install-linux.md#connect-one-model). The app includes notifications, a tray icon and **Open at login**.

## Download

| System | Download |
| --- | --- |
| Windows | [Intel/AMD](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-windows-x64-setup.exe) / [ARM](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-windows-arm64-setup.exe) |
| Mac | [Apple silicon](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-mac-apple-silicon.dmg) / [Intel](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-mac-intel.dmg) |
| Linux x64 | [AppImage](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.AppImage) / [.deb](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.deb) (Debian, Ubuntu) / [.rpm](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-x64.rpm) (Fedora, RHEL) |
| Linux ARM | [AppImage](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-arm64.AppImage) / [.deb](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-arm64.deb) / [.rpm](https://github.com/ladrok/bot-dot/releases/download/desktop-latest/botdot-linux-arm64.rpm) |

The app checks for updates. On Linux, packages require your password to update. AppImage updates itself.

## Open an app that is not signed yet

The Windows app is not signed yet. The Mac app is signed with the Developer ID and notarized by Apple ([#1365](https://github.com/ladrok/bot-dot/issues/1365)), and each release's notes say whether it is. Only proceed if you trust the download.

- On **Windows**, if SmartScreen warns you, choose **More info → Run anyway**.
- On **Mac**, a release is signed with the Developer ID and notarized by Apple, so it opens like any app. A release whose notes say it is not signed (one made from a `desktop-v*` tag): try opening the app once. If blocked, open **System Settings → Privacy & Security**, find botdot and choose **Open Anyway**.
- On **Linux**, install the package or make the AppImage executable. Use the command matching your file. For ARM, replace `x64` with `arm64`.

```bash
sudo apt install ./botdot-linux-x64.deb    # Debian or Ubuntu
sudo dnf install ./botdot-linux-x64.rpm    # Fedora or RHEL
chmod +x botdot-linux-x64.AppImage         # Then open the AppImage
```

Linux needs WebKitGTK 4.1. On GNOME without AppIndicator, reopen the app to bring back a hidden window. Use your browser's password manager, phone, security key or browser extension for passkeys.

## Connect to a botdot that runs somewhere else

Enter the server address, choose **Continue** and sign in with your passkey in the browser. Use HTTPS except on localhost. Add other servers from the app menu.

## Run botdot on this computer (preview)

1. Choose **Run botdot on this Mac**, **Run botdot on this PC** or **Run botdot on this computer**.
2. Follow the installer, then create a passkey in your browser. If you closed the tab, choose **Open passkey setup**. Already created a passkey? Choose **Back to sign-in → Continue**.
3. In **Setup**, connect one model, optionally name your Chief of Staff and choose **Meet your Chief of Staff**.

For **Continue with ChatGPT**, finish in the browser. When connecting to a remote server, the app receives one redirect on localhost port 41735 for up to ten minutes. If the port is busy, paste the address as prompted. Allow background work separately in Settings.

### Requirements

Local hosting needs **40 GB free disk** (under `/var/lib` on Linux). Installation uses about 18 GB initially. The installer checks memory and disk before it starts.

| System | RAM | What runs locally |
| --- | --- | --- |
| macOS 13+, Apple silicon or Intel | 12 GB | The bundled Lima VM uses half your CPUs (2 to 8), a third of memory (8 to 16 GB) and a growing disk (60 to 200 GB). |
| Windows 11, Intel/AMD, virtualisation enabled | 16 GB | A separate Ubuntu 24.04 WSL2 distribution named `botdot`. Installing WSL requires admin approval and a restart. Your other distributions and `.wslconfig` stay unchanged. |
| [Supported Linux distributions](install-linux.md#platforms) with systemd and polkit | 12 GB | The installer runs directly on the host. It asks for your password and adds missing prerequisites, Docker, gVisor, two Linux users and systemd services. |

Tested on Apple silicon with macOS 27 and Windows 11 25H2 with default WSL networking. Intel Macs, Windows ARM, Windows 10 and a complete local Linux desktop install remain unverified. Linux requires rootless Docker and rejects `podman-docker`.

### What differs from a server

- Only this computer can reach `http://localhost:4700`. There is one account and no admin page, invitations or shared rooms.
- Bots pause during sleep and when you sign out of Windows.
- On Mac and Windows, the VM blocks connections to private addresses. Windows drives and programs stay outside WSL's botdot environment.
- On Linux, the botdot user runs rootless Docker with gVisor. Its private network and SMTP traffic are blocked. Restrict home folder permissions because the host is shared. [Linux isolation details](adr/170-the-desktop-app-on-linux-runs-botdot-on-the-computer-itself.md)
- The initial install uses `main`. Local botdot checks for updates at night. Use the app menu to update manually or remove it.
- **Removal permanently deletes bots, chats, memory and saved logins.** Download a backup in **Settings → Backups** first.
