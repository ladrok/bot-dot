# Trial: an owner's own Linux machine as the account's computer (#2115)

This was run on a real machine on 2026-12-08, a VM on the owner's homelab; the findings are in
[`docs/research/2026-12-08-an-owners-own-machine-as-the-accounts-computer.md`](../2026-12-08-an-owners-own-machine-as-the-accounts-computer.md),
the pieces of evidence it cites are in `evidence/`. What follows is how to run the trial again on a machine of your own.

The question: can an ordinary Ubuntu 24.04 Server machine the owner brings (a VM on their homelab) be a third place for the
account's computer, beside the Docker computer on the botdot machine ([ADR 035](../../adr/035-the-account-has-one-computer-all-its-bots-work-on-with-sudo.md))
and the External Virtual PC on boat.dev ([ADR 088](../../adr/088-a-bots-computer-may-be-a-machine-of-its-own-on-boat-dev.md),
[094](../../adr/094-a-bots-machine-on-boat-dev-has-a-screen-and-a-browser.md), [096](../../adr/096-the-accounts-boat-bots-share-one-machine-there.md))?
Claude Code never runs on that computer: botdot's server only has to run commands there, put and get files, start programs
that keep running, and reach a loopback port (the screen). The trial's channel is plain ssh; the product's would be a small
connector on the machine that dials out (the findings list what it would carry).

## The machine

- Ubuntu 24.04 Server (no desktop, nothing of ours on it), x86_64 (arm64 should work: the pins have wheels for it, and it is not tried).
- 4 CPUs, 8 GB of memory, 40 GB of disk, internet (apt, PyPI, GitHub, Docker Hub). The trial takes about 5 GB of disk with Docker.
- A user with sudo that asks no password, and ssh to it from the Mac with the key in the Mac's ssh agent. If sudo asks:
  `echo "$USER ALL=(ALL) NOPASSWD:ALL" | sudo tee /etc/sudoers.d/90-trial` on the machine. (The trial never asks for, takes or writes a password.)
- Take a snapshot of the VM first: it is the quickest way back (see "Undo").
- The Mac needs `ssh`, `tar`, a POSIX `sh` and Node 22 (the viewer). Nothing is installed on the Mac.

## The commands

```sh
sh docs/research/2026-12-08-own-machine-trial/trial.sh <user@host>       # the whole trial; the kit takes minutes
node docs/research/2026-12-08-own-machine-trial/viewer.cjs <user@host> trial-a   # the owner's view of one screen
sh docs/research/2026-12-08-own-machine-trial/trial.sh <user@host> stop  # ends the two screens
python3 docs/research/2026-12-08-own-machine-trial/latency.py <user@host>  # what one call and one screenshot cost over ssh (the screens must be on)
sh docs/research/2026-12-08-own-machine-trial/more-screens.sh <user@host> 6   # screens for more bots, each with Camoufox on a real page, memory and CPU as they come up
```

`trial.sh` prints `PASS`, `FAIL` or `SKIP` per check and the numbers as `NUM`, and keeps every output and screenshot in
`evidence/<time>/` (`summary.txt` has the lines; Git ignores those folders: what they hold comes from the owner's machine). A failed check does not stop the later ones; a failed kit skips what needs it
and says so. It leaves the two screens on, so that the viewer can be opened right after. One ssh connection stays open
(ControlMaster, 15 minutes idle) and the viewer's tunnels go through it.

`viewer.cjs` prints two addresses on `127.0.0.1`: watching (`/computer/trial-a/`) and with control (`?view_only=0`), the page
being botdot's own (`screen/viewer.html`, [ADR 279](../../adr/279-the-screen-viewer-is-botdots-own-page-on-novncs-rfb-client.md)),
on noVNC's RFB client of `vendor/novnc`. `trial-b` is the second screen; another bot needs `--screen N`.

To run the viewer's test (it needs no machine): `node --test docs/research/2026-12-08-own-machine-trial/viewer.test.cjs`.

## What is here

| File | What it is |
| --- | --- |
| `kit.sh` | Run on the machine with sudo, safe to run again. Turns the stock server into what the desktop image gives a computer. |
| `machine.sh`, `probe.py` | What the trial runs on the machine, as botdot's server does for a computer today (each function says which `lib/computers.js` function it is). Installed by the kit. |
| `trial.sh` | The one command from the Mac. |
| `viewer.cjs`, `viewer.test.cjs` | The owner's view through ssh, and its test against a fake websockify. |
| `viewer-browser.cjs` | The viewer in a real browser (Playwright's Chromium, as `test/browser/` drives pages): watching, control, a click and keys, with the pointer read on the machine. |
| `latency.py` | What the channel costs: a command over the open ssh connection, a screenshot from call to PNG on the Mac. |
| `more-screens.sh` | Screens for more bots with Camoufox on a real page: a measurement of how many fit, not arithmetic on two. |
| `evidence/` | The few pieces of evidence the findings cite (screenshots, the numbers). Everything else `trial.sh` brings back is ignored by Git. |

The repo's own files (`botdot-desktop`, `botdot-screen.conf`, `botdot-xstartup`, `camoufox-browser`, `camoufox.desktop`,
`camoufox-helper.desktop`, `botdot-run`, `botdot-type-secret`) are copied from `deploy/desktop/` of this checkout by
`trial.sh`, not duplicated here. The pins (cua computer-server, FastAPI, FastMCP, PyJWT, Authlib, Pillow, certifi, pip,
Camoufox) are read from `deploy/desktop/Dockerfile` by hand into `kit.sh`, each with where it comes from, and `trial.sh`'s
first checks compare them with the Dockerfile of the checkout, so a bump there that is not made here is a `FAIL`.

### What the kit changes of the repo's files

One thing, on the machine's copy and checked to apply (the kit stops, saying so, when a repo file no longer holds the text it
replaces): the desktop image listens on every interface (VNC `-localhost no`, computer-server `--host 0.0.0.0`, websockify on
every address), which a container with a firewall of its own can bear. On a machine on the owner's LAN that would hand the
screen to the whole LAN with no password, so the kit makes the three loopback only ("everything listens on loopback only"). A
check lists what listens, and fails when anything of botdot's ports is beyond `127.0.0.1`.

### What the image's base brings that a stock machine lacks

The base (`cua-ubuntu-24.04`) could not be opened from where this was written (no Docker there), so `kit.sh`'s package lists
are read from what the repo's files call and from Ubuntu's own `firefox` dependencies; each group says what it is for:
TigerVNC (`vncserver`, `Xtigervnc`) and `xauth`/`x11-xkb-utils`; `xfwm4`, `xfconf`, the Greybird theme, `dbus-x11`, `xfce4-terminal`;
`supervisor`; `x11-xserver-utils` (`xhost`, `xset`, `xsetroot`), `x11-utils` (`xdpyinfo`); what pyautogui calls under computer-server
(`xdotool`, `xclip`, `xsel`, `scrot`, `wmctrl`, `python3-tk`, `python3-dev`, `gcc`); Firefox's libraries. After Camoufox is fetched the kit
runs `ldd` on its binary and names a missing library. The empty `/opt/noVNC` is there only because `botdot-screen.conf` serves it
(botdot's own viewer is the page). Not in the kit, and not needed for the question: micromamba and `botdot-install`, Tailscale,
the headless Chrome for Hyperframes, the SSH-key helper (`botdot-ssh-add`), `botdot-usage`/`botdot-sweep` (`probe.py measure` does their measuring).

## What each check proves

| Check | What it proves |
| --- | --- |
| ssh reaches the machine; Ubuntu 24.04; sudo asks no password; pins match | The machine is the one the trial is for. |
| The kit runs from one command | A stock server becomes a computer with no hand work. Its minutes and disk are numbers. |
| A second run changes nothing; a third says the kit is current | The kit is safe to run again (the second walks every step with `BOTDOT_KIT_FORCE=1` and must say `kit: 0 changes`; the third is the stamp of the kit's files). |
| Each bot's screen starts | TigerVNC + xfwm4 on `:11` / `:12`, websockify, computer-server and the bridge, with the port plan of `screenPorts` (`lib/computers.js`), started as `startScreen` does, by `botdot-screen.conf` under `supervisord` as `box`. |
| Screenshot, click, per bot | cua's computer-server answers on each screen's own port: a 1280×800 PNG, and a click that moves the pointer of that display. |
| A command as `box` in `/workspace/<bot>` | `runAsBot`'s shape: user, folder, `DISPLAY`, under `timeout` and `botdot-run`. |
| Two desktops run at once | Two bots, two displays, each its own. |
| Camoufox opens, `browser_snapshot`, `browser_click` | `camoufox-browser`'s bridge works as the browser user on a display of its own: the page of the bot's own is read as an accessibility tree and a link is followed by ref (`botdot-type-secret` as the browser user, the socket `bridge-<n>.sock`). |
| The port plan listens on the loopback, and nothing beyond | Nothing of botdot's ports answers the LAN. |
| `viewer.cjs --check` | The page's WebSocket goes through `ssh -W` to the screen's websockify and the first thing back is the VNC server's `RFB 003.008`: what noVNC's client meets. (That the picture is drawn, and the control with it, is looked at by a person: below.) |
| `sudo apt-get install`, a systemd service, Docker, as `box` | What the Docker computer and boat.dev cannot do. |
| stdin and a secret in the environment only | A command gets its input on stdin and a secret through the environment (`sudo --preserve-env`, never a command line): no command line of the machine holds the value, and no file under `/tmp`, `/workspace` or `/home/box` does. |
| A file put and read back | `putUpload`'s whole-or-nothing write and `readFile`, 700 KB of random bytes, `cmp`. |
| What a command leaves running ends with it; a program started detached stays; the end of a run ends its command | `botdot-run` (subreaper) does on a systemd machine what it does in the container; `startProgram`'s shape; `endRun`'s. |

### The owner's view

`viewer-browser.cjs` does it in a browser: `NODE_PATH=<a folder holding playwright> CHROME_PATH=<a chromium, if Playwright's own
is not installed> node docs/research/2026-12-08-own-machine-trial/viewer-browser.cjs <user@host> <a folder for the screenshots> trial-a`
(then `trial-b`). By a person: run `viewer.cjs`, open the first address (it must say "Viewing" and show the screen), then the
second (it must say "You have control", the mouse and keys must work, and a window moved on the screen must move on the page).
The file drop of the viewer posts to botdot's own upload route and does not work here.

### The numbers

Each is a line `NUM` and a row of `evidence/<time>/numbers.tsv`: minutes of the kit's first run; disk of the whole kit (`df /`
before and after, and `du` of its three folders in `kit-disk.txt`); per screen, the memory of the processes that carry its
number in their environment (PSS, which counts a library every screen maps once) and their CPU over 10 s, idle and with Camoufox open; what the machine's memory
(`MemTotal − MemAvailable`) grows by for one screen, idle and with Camoufox open; the memory free with both open; and two
**estimates** of how many screens fit in 8 GB (90% of it, less what the machine used before any screen, divided by the growth of
one screen). The estimate is arithmetic on two screens, not a measurement of many: if the numbers matter, start more
(`ssh H "sudo sh -c '. /opt/botdot/machine.sh; screen_start trial-c 3'"`, and Camoufox on each) and read `ssh H python3 /opt/botdot/probe.py meminfo`.

## Undo

Quickest: revert the VM to the snapshot taken before. By hand, from the Mac (`H` is `<user@host>`); the packages to purge are
the ones the kit says it installed (a purge of the whole package lists would take `xkb-data` with it, which `console-setup` of
a stock server needs, and apt refuses):

```sh
sh docs/research/2026-12-08-own-machine-trial/trial.sh H stop
ssh H 'sudo systemctl disable --now docker docker.socket 2>/dev/null; sudo rm -f /run/docker.sock
sudo apt-get purge -y docker.io tree $(sed -n "s/^.*changed: packages: //p" /opt/botdot/kit.log)
sudo apt-get autoremove -y'
ssh H 'sudo update-alternatives --remove x-www-browser /usr/local/bin/camoufox-browser
sudo rm -rf /opt/botdot /opt/camoufox /opt/camoufox-cache /opt/computer-server /opt/noVNC /workspace \
  /usr/local/bin/camoufox-browser /usr/local/bin/botdot-desktop /usr/local/bin/botdot-xstartup \
  /usr/share/applications/camoufox.desktop /usr/share/xfce4/helpers/camoufox.desktop /etc/xdg/xfce4/helpers.rc \
  /etc/supervisor/botdot-screen.conf /etc/tmpfiles.d/botdot.conf /etc/sudoers.d/botdot-box /var/log/supervisor
sudo userdel -r browser; sudo userdel -r box'
```

The packages the kit found on the machine already (`ca-certificates`, `curl`, `git`, `sudo`, `python3` and more) are left: a
server keeps them. `/etc/hosts` gets a line `127.0.1.1 <hostname>` only when the hostname resolved to nothing (not on the
machine of the trial). The `/opt/botdot/kit.log` is read first: the `rm -rf` above deletes it.

## What was run, and what was not

Run on 2026-12-08 on a VM (Ubuntu 24.04.5 Server, 4 CPUs, 8 GB, 38 GB disk): `trial.sh` twice from a stock machine (the second
after the Undo above and the fixes of the findings), the viewer in a real browser (Chromium, driven by Playwright), `latency.py`
and `more-screens.sh`. Not run: arm64; the viewer's file drop (it posts to botdot's own upload route); a reboot of the machine
(the screens are started by `trial.sh`, nothing starts them at boot: that is for the connector); Camoufox on a page that needs
a login; a second owner's machine of another make (VirtualBox, a cloud VM).

## What went wrong, in the order it happened

Nothing of the kit's own: it ran on the stock machine the first time. What the first run showed is in the findings' list of
fixes (a check that compared a screenshot's size and was wrong on a Mac; a library check that never looked; an Undo that
undid too much). Where to look when something does (`evidence/<time>/kit-run-1.log` on the Mac, `/opt/botdot/kit.log` on the machine):

1. **A package name or a missing library** in `kit.sh`: apt says which; Camoufox's `ldd` check names the library.
2. **`vncserver` of TigerVNC 1.13** refusing an option: the screen's `/var/log/supervisor/screen-<n>.log`, and `~box/.vnc/*.log`.
3. **computer-server cannot start or take a screenshot**: `curl 127.0.0.1:8111/status` on the machine, then the supervisor log.
4. **A pin that PyPI no longer serves**, or `camoufox fetch` refused by GitHub's rate limit (the kit tries four times).
5. **Camoufox does not open**: `/home/browser/bridge-<n>.log` and `/tmp/camoufox-<bot>.log`.
6. **sudo** that asks a password.
