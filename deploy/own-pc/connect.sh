#!/bin/sh
# Links this PC to your botdot, as an own PC (botdot ADR 331). Read it before you run it: it runs as root.
#
#   1. checks this PC (Ubuntu 24.04, x86_64 or arm64, systemd, root, 4 GB of memory, 20 GB free) and stops
#      before it changes anything if one check fails
#   2. fetches botdot's connector, one Python file, from your botdot
#   3. installs it, with its systemd unit
#   4. trades the one-time line you pasted for this PC's key, which stays in /etc/botdot, readable by root alone
#   5. starts the connector and waits until it says it is connected to your botdot
#
# The connector dials out to your botdot; nothing on this PC listens for it. Run again on a linked PC, this keeps its
# key and updates the connector. To take botdot off this PC: remove it in botdot's Settings (it stops by itself), or
#   sudo systemctl disable --now botdot-connector; sudo rm -rf /opt/botdot /etc/botdot /etc/systemd/system/botdot-connector.service

BASE='__BASE__'
LINK='__LINK__'

# Where things are. A test points these at a folder of its own and puts stand-ins for the commands first in PATH.
P="${BOTDOT_PREFIX:-}"
OS_RELEASE="${BOTDOT_OS_RELEASE:-/etc/os-release}"
MEMINFO="${BOTDOT_MEMINFO:-/proc/meminfo}"
WAIT="${BOTDOT_WAIT:-60}"

ETC="$P/etc/botdot"
OPT="$P/opt/botdot"
UNIT="$P/etc/systemd/system/botdot-connector.service"
STATE="$P/run/botdot-connector.state"
ENVFILE="$ETC/connector.env"

STEP=''
say() { printf '%s\n' "$*"; }
step() { STEP="$1"; say "==> $1"; }
bad() { say "botdot: $*" >&2; }
finish() {
  code=$?
  if [ "$code" -ne 0 ] && [ -n "$STEP" ]; then bad "failed at: $STEP"; fi
  [ -n "$TMP" ] && rm -rf "$TMP"
  exit "$code"
}
TMP=''
trap finish EXIT
trap 'exit 130' INT TERM

# ---------- 1. this PC ----------

step '1/5 Checking this PC'
problems=0
no() { bad "$*"; problems=$((problems + 1)); }

if [ -r "$OS_RELEASE" ]; then
  # shellcheck disable=SC1090
  . "$OS_RELEASE"
  if [ "${ID:-}" != ubuntu ] || [ "${VERSION_ID:-}" != 24.04 ]; then
    no "this is ${PRETTY_NAME:-an unknown system}: an own PC is Ubuntu 24.04 Server"
  fi
else
  no "can't tell which system this is: an own PC is Ubuntu 24.04 Server"
fi

case "$(uname -m)" in
  x86_64 | aarch64 | arm64) ;;
  *) no "this PC is $(uname -m): an own PC is x86_64 or arm64" ;;
esac

[ -d "$P/run/systemd/system" ] || no 'systemd is not running here: an own PC needs it'

[ "$(id -u)" = 0 ] || no 'run this as root: put sudo before sh, as the line says'

mem_kb=$(sed -n 's/^MemTotal:[[:space:]]*\([0-9][0-9]*\) kB.*/\1/p' "$MEMINFO" 2>/dev/null | head -n 1)
# A 4 GB machine shows a little less than 4 GB to the system.
if [ -z "$mem_kb" ] || [ "$mem_kb" -lt 3600000 ]; then
  no "this PC has $((${mem_kb:-0} / 1024)) MB of memory: an own PC needs at least 4 GB"
fi

free_kb=$(df -Pk / 2>/dev/null | awk 'NR == 2 { print $4 }')
if [ -z "$free_kb" ] || [ "$free_kb" -lt 20971520 ]; then
  no "this PC has $((${free_kb:-0} / 1024 / 1024)) GB free on /: an own PC needs at least 20 GB"
fi

command -v curl >/dev/null 2>&1 || no 'curl is missing'
if command -v python3 >/dev/null 2>&1; then
  python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' 2>/dev/null || no 'Python 3.9 or newer is needed'
else
  no 'python3 is missing'
fi

if [ "$problems" -ne 0 ]; then
  bad 'Nothing was changed on this PC.'
  exit 1
fi
say "    ${PRETTY_NAME:-this system}, $(uname -m), $((mem_kb / 1024)) MB of memory, $((free_kb / 1024 / 1024)) GB free"

# ---------- 2. the connector ----------

step '2/5 Fetching the connector from your botdot'
TMP=$(mktemp -d) || exit 1
if ! curl -fsS --retry 2 -o "$TMP/connector.py" "$BASE/connector.py"; then
  bad "couldn't fetch the connector. If this line is more than ten minutes old, or was used already, make a new one in botdot's Settings."
  exit 1
fi
python3 -c 'import ast, sys; ast.parse(open(sys.argv[1]).read())' "$TMP/connector.py" || { bad 'what came is not the connector'; exit 1; }

# ---------- 3. installed ----------

step '3/5 Installing the connector'
mkdir -p "$ETC" "$OPT" "$(dirname "$UNIT")" "$(dirname "$STATE")" || exit 1
chmod 700 "$ETC"
cp "$TMP/connector.py" "$OPT/connector.py" && chmod 755 "$OPT/connector.py" || exit 1
cat > "$UNIT" <<'UNIT' || exit 1
[Unit]
Description=botdot connector (an own PC)
Documentation=https://github.com/ladrok/bot-dot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=/etc/botdot/connector.env
Environment=BOTDOT_STATE=/run/botdot-connector.state
ExecStart=/usr/bin/python3 -I /opt/botdot/connector.py
Restart=on-failure
RestartSec=5
# What the connector starts on botdot's behalf is not ended with it when it restarts.
KillMode=process

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload || exit 1

# ---------- 4. this PC's key ----------

step '4/5 Linking this PC to your botdot'
old=''
if [ -r "$ENVFILE" ]; then old=$(sed -n 's/^BOTDOT_KEY=//p' "$ENVFILE" | head -n 1); fi
if [ -n "$old" ]; then
  answer=$(curl -fsS --retry 2 -X POST -H "X-Botdot-Key: $old" "$BASE/trade") || answer=''
else
  answer=$(curl -fsS --retry 2 -X POST "$BASE/trade") || answer=''
fi
if [ "$answer" = kept ]; then
  say '    this PC was linked already: its key stays'
  key="$old"
elif printf '%s' "$answer" | grep -Eq '^[A-Za-z0-9_-]{43}$'; then
  key="$answer"
else
  bad "your botdot didn't take this line. It expires after ten minutes and works once: make a new one in botdot's Settings."
  exit 1
fi
(umask 077; printf 'BOTDOT_LINK=%s\nBOTDOT_KEY=%s\n' "$LINK" "$key" > "$ENVFILE.new" && mv "$ENVFILE.new" "$ENVFILE") || exit 1
chmod 600 "$ENVFILE"

# ---------- 5. started ----------

step '5/5 Starting the connector'
rm -f "$STATE"
systemctl enable botdot-connector.service >/dev/null 2>&1 || { bad "couldn't enable botdot-connector.service"; exit 1; }
systemctl restart botdot-connector.service || { bad "couldn't start botdot-connector.service"; exit 1; }
waited=0
until grep -q '^connected ' "$STATE" 2>/dev/null; do
  if [ "$waited" -ge "$WAIT" ]; then
    bad "the connector did not connect to your botdot in $WAIT seconds. What it says:"
    journalctl -u botdot-connector.service -n 15 --no-pager >&2 2>/dev/null || true
    exit 1
  fi
  sleep 1
  waited=$((waited + 1))
done

STEP=''
say ''
say 'Done: this PC is linked to your botdot. Settings there says Connected.'
