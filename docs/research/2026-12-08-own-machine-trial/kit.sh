#!/bin/sh
# The screen kit for an ordinary Ubuntu 24.04 Server machine (#2115, trial only): what the desktop image
# (deploy/desktop/Dockerfile) gives a bot's computer, put on a machine that has no desktop and no user of ours.
# deploy/desktop/botdot-boat-kit is its model; unlike it, this one assumes nothing of the machine but apt, systemd,
# python3 and the internet.
#
#   sudo sh kit.sh <folder>            trial.sh puts the folder on the machine and runs this
#   sudo BOTDOT_KIT_FORCE=1 sh kit.sh <folder>    walk every step again, though the kit is current
#
# <folder> holds this file and the repo's own files, as trial.sh copies them from the checkout (nothing of them is
# kept in the trial's folder): botdot-desktop, botdot-screen.conf, botdot-xstartup, camoufox-browser, camoufox.desktop,
# camoufox-helper.desktop, botdot-run, botdot-type-secret, and the trial's own machine.sh and probe.py.
#
# What it makes, as the image has it: the users box (passwordless sudo, /home/box) and browser; /workspace; per bot
# a screen (TigerVNC with xfwm4 on display :(10+n), websockify, cua computer-server; screenPorts in lib/computers.js
# has the ports) which botdot-screen.conf describes; Camoufox and botdot's bridge (camoufox-browser). The repo's
# botdot-desktop, botdot-screen.conf, botdot-xstartup and camoufox-browser are used as they are, except for one
# change, on the machine's copy only and checked to apply (it stops the kit when a repo file no longer says what it
# replaces): they listen on all interfaces (VNC `-localhost no`, computer-server `--host 0.0.0.0`, websockify on every
# address), which is fine in a container with a firewall of its own and open to the whole LAN here. The kit makes
# the three loopback only, as the ticket says; the viewer reaches websockify through ssh.
# Safe to run again: each step looks first and changes only what differs, and a second run changes nothing and takes
# seconds. It says each step as it begins, keeps what it prints in /opt/botdot/kit.log and, when a step fails, names it
# (and writes it to /opt/botdot/kit-failed), as botdot-boat-kit does.
set -eu
set -f # no globbing: the pins below hold brackets

[ "$(id -u)" = 0 ] || { echo "kit.sh needs root: sudo sh kit.sh <folder>" >&2; exit 2; }
FROM="${1:?usage: sudo sh kit.sh <folder with the kit files>}"
FORCE="${BOTDOT_KIT_FORCE:-0}"
OPT=/opt/botdot
LOG="$OPT/kit.log"
mkdir -p "$OPT"
export HOME=/root
export DEBIAN_FRONTEND=noninteractive
# Ubuntu Server's needrestart would ask which services to restart after an install, and wait for an answer.
export NEEDRESTART_MODE=a NEEDRESTART_SUSPEND=1
STEP="start"
CHANGES=0
TMP="$(mktemp -d)"

say() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" | tee -a "$LOG"; }
step() { STEP="$1"; say "step: $1"; }
changed() { CHANGES=$((CHANGES + 1)); say "  changed: $*"; }
# A command whose output goes to the log; its failure ends the kit at this step.
run() { printf '+ %s\n' "$*" >>"$LOG"; "$@" >>"$LOG" 2>&1; }
ended() {
  s=$?
  if [ "$s" != 0 ]; then
    printf '%s (exit %s)\n' "$STEP" "$s" >"$OPT/kit-failed"
    printf '\nKIT FAILED at step: %s (exit %s)\nthe end of %s:\n' "$STEP" "$s" "$LOG" >&2
    tail -n 25 "$LOG" >&2
  fi
  rm -rf "$TMP"
}
trap ended EXIT

# ---- the pins ---------------------------------------------------------------------------------------------------
# Each is the Dockerfile's (deploy/desktop/Dockerfile), unless said otherwise; trial.sh compares them with the
# Dockerfile of the checkout before it starts, so a bump there that is not made here is said.
# cua's computer-server and the fixes pinned beside it: the Dockerfile step "Fix inherited tar, FastMCP and PyJWT ...".
PIP_PIN='pip==26.3'
CS_PINS='cua-computer-server==0.3.46 fastapi==0.144.0 fastmcp==3.2.4 PyJWT==2.15.1 authlib==1.9.5 pillow==13.0.0 certifi==2026.10.23'
# websockify carries VNC to botdot's viewer. The image takes the one the base image brings (not pinned there); the kit
# for boat.dev (botdot-boat-kit, "websockify==0.13.0") has pinned this, and so does this.
WEBSOCKIFY_PIN='websockify==0.13.0'
# Camoufox's launcher, which pairs with exactly one browser build (the Dockerfile's Camoufox step), and the certifi it uses.
CAMOUFOX_PINS='camoufox[geoip]==0.5.9 certifi==2026.10.23'

# ---- what the base image brings that a stock machine lacks -------------------------------------------------------
# The image's base, cua-ubuntu-24.04, is an Ubuntu desktop with XFCE, TigerVNC, noVNC and supervisor, and the tools
# cua's computer-server drives the screen with. It cannot be opened from where this was written, so the list is read
# from what the repo's files call (each named below) and from what the Firefox of Ubuntu depends on; the end of the
# Camoufox step checks the browser for missing libraries (ldd) and names them.
# tools a bot and the kit use, which the minimal server may lack
BASE_PKGS="ca-certificates curl git unzip sudo openssh-client procps psmisc iproute2 python3 python3-venv python3-dev python3-tk gcc"
# the screen: Xtigervnc and its vncserver (botdot-desktop), xauth and the keyboard tools Xtigervnc starts with, xhost,
# xset and xsetroot (botdot-desktop, botdot-xstartup), xdpyinfo (camoufox-browser's screen size), dbus-launch and
# xfwm4 (botdot-xstartup), xfconf-query and the Greybird theme (botdot-desktop), supervisord (botdot-screen.conf), a terminal
SCREEN_PKGS="tigervnc-standalone-server tigervnc-common xauth x11-xkb-utils xkb-data x11-xserver-utils x11-utils dbus-x11 xfwm4 xfconf greybird-gtk-theme xfce4-terminal supervisor fonts-dejavu-core fonts-liberation"
# what pyautogui and pyperclip, under cua's computer-server, call on Linux: screenshots, keys, mouse, clipboard, windows
CUA_PKGS="xdotool xclip xsel scrot wmctrl"
# what Firefox (Camoufox) loads; botdot-boat-kit's list, and the rest of Ubuntu's firefox package's Depends
FIREFOX_PKGS="libgtk-3-0t64 libdbus-glib-1-2 libasound2t64 libx11-xcb1 libxtst6 libxt6t64 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libxcursor1 libxi6 libxcb-shm0 libgl1 libegl1 libgbm1"

# ---- is the kit current? ----------------------------------------------------------------------------------------
KIT_FILES="kit.sh machine.sh probe.py botdot-desktop botdot-screen.conf botdot-xstartup camoufox-browser camoufox.desktop camoufox-helper.desktop botdot-run botdot-type-secret"
for f in $KIT_FILES; do [ -f "$FROM/$f" ] || { echo "$FROM/$f is missing: trial.sh puts it there" >&2; exit 2; }; done
# shellcheck disable=SC2086
STAMP="$(cd "$FROM" && sha256sum $KIT_FILES | sha256sum | cut -d' ' -f1)"
if [ "$FORCE" != 1 ] && [ "$(cat "$OPT/kit-version" 2>/dev/null || true)" = "$STAMP" ] \
   && id box >/dev/null 2>&1 && [ -x /opt/camoufox/bin/python ] && [ -x /opt/computer-server/venv/bin/python ]; then
  say "the kit of this version is on the machine already: nothing to do (BOTDOT_KIT_FORCE=1 walks every step)"
  say "kit: 0 changes"
  exit 0
fi
rm -f "$OPT/kit-version" "$OPT/kit-failed"
# shellcheck source=/dev/null
say "kit starts: $(. /etc/os-release && echo "$PRETTY_NAME") on $(dpkg --print-architecture), $(nproc) CPUs, $(awk '/MemTotal/ {printf "%d MB", $2/1024}' /proc/meminfo)"

# ---- helpers ----------------------------------------------------------------------------------------------------
pkg_installed() { dpkg-query -W -f='${Status}' "$1" 2>/dev/null | grep -q 'ok installed'; }
# put MODE SRC DST: root's copy of a file, replaced only when it differs
put() {
  if [ -f "$3" ] && cmp -s "$2" "$3" && [ "$(stat -c %a "$3")" = "$1" ] && [ "$(stat -c %U "$3")" = root ]; then return 0; fi
  install -m "$1" -o root -g root "$2" "$3"
  changed "$3"
}
# dir MODE OWNER GROUP PATH
dir() {
  if [ -d "$4" ] && [ "$(stat -c '%a %U %G' "$4")" = "$(printf '%s %s %s' "$(printf '%s' "$1" | sed 's/^0*//')" "$2" "$3")" ]; then return 0; fi
  install -d -m "$1" -o "$2" -g "$3" "$4"
  changed "folder $4"
}
# pins_ok VENV SPEC...: every spec is installed at its version
pins_ok() {
  v="$1"; shift
  [ -x "$v/bin/python" ] || return 1
  "$v/bin/python" - "$@" <<'PY'
import sys
from importlib.metadata import PackageNotFoundError, version
for spec in sys.argv[1:]:
    name, _, want = spec.partition("==")
    try:
        if version(name.split("[")[0]) != want:
            sys.exit(1)
    except PackageNotFoundError:
        sys.exit(1)
PY
}
# a file of the repo with one string changed for a machine on the LAN: the change is checked to apply
patched() { # SRC DST OLD NEW
  python3 - "$1" "$2" "$3" "$4" <<'PY'
import sys
src, dst, old, new = sys.argv[1:]
text = open(src).read()
if old not in text:
    sys.exit(f"the repo's {src.rsplit('/', 1)[-1]} no longer holds: {old} (kit.sh's loopback change needs updating)")
open(dst, "w").write(text.replace(old, new))
PY
}

# ---- 1. the machine ---------------------------------------------------------------------------------------------
step "the machine is one the kit is for"
# shellcheck source=/dev/null
. /etc/os-release
[ "${ID:-}" = ubuntu ] && [ "${VERSION_ID:-}" = 24.04 ] || { echo "this is ${PRETTY_NAME:-not Ubuntu}: the kit is for Ubuntu 24.04" >&2; exit 1; }
case "$(dpkg --print-architecture)" in amd64|arm64) ;; *) echo "only amd64 and arm64: $(dpkg --print-architecture)" >&2; exit 1 ;; esac
[ -d /run/systemd/system ] || { echo "systemd does not run here" >&2; exit 1; }
# vncserver looks its own name up; a machine whose hostname is in no hosts file would stop it.
if ! getent hosts "$(hostname)" >/dev/null 2>&1; then
  printf '127.0.1.1 %s\n' "$(hostname)" >>/etc/hosts
  changed "/etc/hosts names $(hostname)"
fi

step "the system's packages"
need=""
for p in $BASE_PKGS $SCREEN_PKGS $CUA_PKGS $FIREFOX_PKGS; do pkg_installed "$p" || need="$need $p"; done
if [ -n "$need" ]; then
  # xfwm4, TigerVNC and greybird are in universe, which a stock server has; a machine without it gets it.
  if ! grep -rqs 'universe' /etc/apt/sources.list /etc/apt/sources.list.d/; then
    run apt-get update -q
    run apt-get install -y -q software-properties-common
    run add-apt-repository -y universe
    changed "apt's universe"
  fi
  run apt-get -o DPkg::Lock::Timeout=600 update -q
  # shellcheck disable=SC2086
  run apt-get -o DPkg::Lock::Timeout=600 install -y -q --no-install-recommends $need
  changed "packages:$need"
fi
# The packaged supervisor starts a supervisord of its own, which nothing here uses: botdot-screen.conf is started one a screen.
if systemctl is-enabled supervisor >/dev/null 2>&1 || systemctl is-active supervisor >/dev/null 2>&1; then
  run systemctl disable --now supervisor
  changed "the packaged supervisord is off"
fi

# ---- 2. users, folders, sudo (the Dockerfile's step "Every bot of the account works on this computer as box") ----
step "the users box and browser"
if ! id box >/dev/null 2>&1; then run useradd --create-home --shell /bin/bash box; changed "user box"; fi
if ! id browser >/dev/null 2>&1; then run useradd --create-home --shell /usr/sbin/nologin --groups box browser; changed "user browser"; fi
id -nG browser | tr ' ' '\n' | grep -qx box || { run usermod -aG box browser; changed "browser is in the group box"; }
printf 'box ALL=(ALL:ALL) NOPASSWD: ALL\n' >"$TMP/sudoers"
chmod 0440 "$TMP/sudoers"
visudo -cf "$TMP/sudoers" >>"$LOG" 2>&1
put 440 "$TMP/sudoers" /etc/sudoers.d/botdot-box

step "folders"
# Camoufox's launcher, the bridge's socket and the desktop's pid files, as the Dockerfile makes them. /run is new at
# each boot, so systemd-tmpfiles makes the two there again.
dir 700 browser browser /home/browser
dir 700 browser browser /home/browser/profiles
dir 2775 box box /home/box/Downloads
dir 2775 box box /workspace
dir 755 box box /var/log/supervisor
printf 'd /run/botdot-browser 0700 browser browser -\nd /run/botdot-desktop 0755 box box -\n' >"$TMP/tmpfiles"
put 644 "$TMP/tmpfiles" /etc/tmpfiles.d/botdot.conf
run systemd-tmpfiles --create /etc/tmpfiles.d/botdot.conf
[ -d /tmp/.X11-unix ] || install -d -m 1777 /tmp/.X11-unix
[ -d /tmp/.ICE-unix ] || install -d -m 1777 /tmp/.ICE-unix
# botdot-screen.conf serves --web /opt/noVNC; botdot's own viewer is the page here, so the folder is empty.
[ -d /opt/noVNC ] || { install -d -m 755 /opt/noVNC; changed "folder /opt/noVNC"; }

# ---- the trial's own tools, put first so that the checks that need no screen can run when a later step fails -------
step "the trial's tools"
put 755 "$FROM/botdot-run" "$OPT/botdot-run"
put 755 "$FROM/botdot-type-secret" "$OPT/botdot-type-secret"
put 644 "$FROM/machine.sh" "$OPT/machine.sh"
put 755 "$FROM/probe.py" "$OPT/probe.py"

# ---- 3. cua's computer-server ----------------------------------------------------------------------------------
step "computer-server"
# shellcheck disable=SC2086
if ! pins_ok /opt/computer-server/venv "$PIP_PIN" $CS_PINS "$WEBSOCKIFY_PIN" || ! /opt/computer-server/venv/bin/pip check >>"$LOG" 2>&1; then
  [ -x /opt/computer-server/venv/bin/python ] || run python3 -m venv /opt/computer-server/venv
  run /opt/computer-server/venv/bin/pip install --no-cache-dir "$PIP_PIN"
  # shellcheck disable=SC2086
  run /opt/computer-server/venv/bin/pip install --no-cache-dir $CS_PINS "$WEBSOCKIFY_PIN"
  run /opt/computer-server/venv/bin/pip check
  changed "computer-server and websockify"
fi

# ---- 4. Camoufox -----------------------------------------------------------------------------------------------
step "Camoufox"
CAMOUFOX_OK='from camoufox.multiversion import get_active_path; from camoufox.fpgen_model import is_pinned; import sys; sys.exit(0 if get_active_path() and is_pinned() else "Camoufox was not installed")'
camoufox_ok() {
  # shellcheck disable=SC2086
  pins_ok /opt/camoufox $CAMOUFOX_PINS && XDG_CACHE_HOME=/opt/camoufox-cache /opt/camoufox/bin/python -c "$CAMOUFOX_OK" >>"$LOG" 2>&1
}
if ! camoufox_ok; then
  [ -x /opt/camoufox/bin/python ] || run python3 -m venv /opt/camoufox
  # shellcheck disable=SC2086
  run /opt/camoufox/bin/pip install --no-cache-dir $CAMOUFOX_PINS
  # `fetch` asks api.github.com for the release, which refuses an address now and then ("rate limit exceeded"): again, after a wait.
  tries=0
  until run env XDG_CACHE_HOME=/opt/camoufox-cache /opt/camoufox/bin/python -m camoufox fetch; do
    tries=$((tries + 1))
    [ "$tries" -lt 4 ] || { echo "camoufox fetch failed four times (GitHub's rate limit? see the log)" >&2; exit 1; }
    say "  camoufox fetch failed: again in 20 s"
    sleep 20
  done
  XDG_CACHE_HOME=/opt/camoufox-cache /opt/camoufox/bin/python -c "$CAMOUFOX_OK"
  # root's, like the launcher, so that not even the browser user can change what botdot types through (#311)
  chmod -R a+rX,go-w /opt/camoufox-cache
  changed "Camoufox"
fi
# the one folder of it that the browser user writes (the launcher's font settings, on every start)
dir 700 browser browser /opt/camoufox-cache/camoufox/fontconfig
# Fail here, not at the first launch, when the browser needs a library the machine lacks (ldd sees what it links to,
# not what it loads later: libgl and the like are in the list above for that).
bin="$(find /opt/camoufox-cache/camoufox -maxdepth 5 -name camoufox-bin -type f 2>/dev/null | head -n 1)"
if [ -n "$bin" ]; then
  lacking="$(ldd "$bin" 2>/dev/null | awk '/not found/ {print $1}' | tr '\n' ' ')"
  [ -z "$lacking" ] || { echo "Camoufox links libraries this machine lacks: $lacking" >&2; exit 1; }
else
  echo "camoufox-bin is not under /opt/camoufox-cache after the fetch: where is the browser?" >&2; exit 1
fi

# ---- 5. botdot's own files: the bridge, the screen's desktop and services, Camoufox as the default browser --------
step "botdot's bridge and screen files"
put 755 "$FROM/camoufox-browser" /usr/local/bin/camoufox-browser
put 755 "$FROM/botdot-xstartup" /usr/local/bin/botdot-xstartup
put 644 "$FROM/camoufox.desktop" /usr/share/applications/camoufox.desktop
install -d /usr/share/xfce4/helpers
put 644 "$FROM/camoufox-helper.desktop" /usr/share/xfce4/helpers/camoufox.desktop
# loopback only (see the top)
patched "$FROM/botdot-desktop" "$TMP/botdot-desktop" '-localhost no' '-localhost yes'
put 755 "$TMP/botdot-desktop" /usr/local/bin/botdot-desktop
patched "$FROM/botdot-screen.conf" "$TMP/screen1.conf" '--host 0.0.0.0' '--host 127.0.0.1'
patched "$TMP/screen1.conf" "$TMP/screen.conf" '-m websockify --web /opt/noVNC %(ENV_NOVNC_PORT)s' '-m websockify --web /opt/noVNC 127.0.0.1:%(ENV_NOVNC_PORT)s'
install -d /etc/supervisor
put 644 "$TMP/screen.conf" /etc/supervisor/botdot-screen.conf

step "Camoufox as the desktop's browser"
# As the image's last step: XFCE's launcher, x-www-browser and box's default for web pages.
install -d /etc/xdg/xfce4
printf 'WebBrowser=camoufox\n' >"$TMP/helpers.rc"
put 644 "$TMP/helpers.rc" /etc/xdg/xfce4/helpers.rc
if [ "$(readlink -f /etc/alternatives/x-www-browser 2>/dev/null || true)" != /usr/local/bin/camoufox-browser ]; then
  run update-alternatives --install /usr/bin/x-www-browser x-www-browser /usr/local/bin/camoufox-browser 300
  run update-alternatives --set x-www-browser /usr/local/bin/camoufox-browser
  changed "x-www-browser is Camoufox"
fi
dir 755 box box /home/box/.config
dir 755 box box /home/box/.config/xfce4
printf 'WebBrowser=camoufox\n' >"$TMP/box-helpers.rc"
printf '[Default Applications]\ntext/html=camoufox.desktop\nx-scheme-handler/http=camoufox.desktop\nx-scheme-handler/https=camoufox.desktop\n' >"$TMP/mimeapps.list"
for pair in "$TMP/box-helpers.rc:/home/box/.config/xfce4/helpers.rc" "$TMP/mimeapps.list:/home/box/.config/mimeapps.list"; do
  src="${pair%%:*}"; dst="${pair#*:}"
  if ! cmp -s "$src" "$dst" 2>/dev/null; then install -m 644 -o box -g box "$src" "$dst"; changed "$dst"; fi
done

# ---- 6. the end ---------------------------------------------------------------------------------------------------

step "done"
printf '%s\n' "$STAMP" >"$OPT/kit-version"
say "disk: computer-server $(du -sm /opt/computer-server | cut -f1) MB, Camoufox $(du -sm /opt/camoufox /opt/camoufox-cache | awk '{s+=$1} END {print s}') MB"
say "kit: $CHANGES changes"
