# shellcheck shell=sh disable=SC2034,SC2016,SC2013
# (SC2034: ports sets what its callers read; SC2016: the scripts for another shell are single-quoted on purpose)
# What trial.sh runs on the machine, as shell functions (#2115, trial only). kit.sh installs this as
# /opt/botdot/machine.sh, and trial.sh sources it in each call: sh -c '. /opt/botdot/machine.sh; <function> <args>'.
# Each is what botdot's server does for a computer today, with `docker exec` replaced by sudo -u and `docker exec -d`
# by setsid -f: the copy is marked where it is one, with the place it is copied from, as they stood on 2026-12-08.
# These are the calls a connector on the machine would make for botdot (the findings' "What a connector would
# have to carry" lists them).

BOTDOT=/opt/botdot

# lib/computers.js screenPorts: seat n (the display's number, 10 + the screen) -> the screen's ports.
ports() {
  DISPLAY_NAME=":$1"
  VNC=$((5900 + $1)); NOVNC=$((6100 + $1)); API=$((8100 + $1)); BROWSER=$((47200 + $1)); PROXY=$((47300 + $1))
  SOCK="/run/botdot-browser/bridge-$1.sock"
}
# the display's number of a bot's screen, written by screen_start
n_of() { cat "$BOTDOT/screens/$1" 2>/dev/null || echo 0; }   # 0: the bot has no screen (:0 is nothing here; the command runs all the same)

# lib/computers.js STOP_SCREEN: what is left of a screen ends. As root.
stop_screen() { # n bot
  n="$1"; bot="$2"
  pid="$(cat "/run/botdot-desktop/screen-$n.pid" 2>/dev/null)" && kill "$pid" 2>/dev/null
  pkill -f "camoufox-[b]rowser --serve :$n $bot\$"
  pkill -u browser -f "/home/browser/profiles/$bot( |/|\$)"
  pkill -f "X[a-z]*vnc :$n( |\$)"
  sleep 1
  pkill -f "botdot-[r]un (--keep )?--screen $n --"
  i=0
  while [ "$i" -lt 50 ] && pgrep -f "botdot-[r]un (--keep )?--screen $n --" >/dev/null; do sleep 0.2; i=$((i + 1)); done
  for f in $(grep -lzx "SCREEN=$n" /proc/[0-9]*/environ 2>/dev/null); do p="${f#/proc/}"; kill -9 "${p%/environ}" 2>/dev/null; done
  true
}

# lib/computers.js startScreen: a bot's screen: its desktop and cua's services as box, in a supervisord of its own
# (botdot-screen.conf), then the screen kept awake and the browser's bridge as the browser user. As root.
screen_start() { # bot seat
  bot="$1"; n=$((10 + $2)); ports "$n"
  mkdir -p "$BOTDOT/screens"
  printf '%s\n' "$n" >"$BOTDOT/screens/$bot"
  stop_screen "$n" "$bot"
  rm -f "$SOCK"
  sudo -n -u box mkdir -p "/workspace/$bot"
  setsid -f sudo -n -u box env HOME=/home/box TZ=UTC SCREEN="$n" SCREEN_DISPLAY=":$n" VNC_PORT="$VNC" NOVNC_PORT="$NOVNC" API_PORT="$API" WORKDIR="/workspace/$bot" \
    python3 -I "$BOTDOT/botdot-run" --screen "$n" -- /usr/bin/supervisord -n -c /etc/supervisor/botdot-screen.conf >/dev/null 2>&1 </dev/null
  i=0
  until python3 "$BOTDOT/probe.py" status "$n"; do
    i=$((i + 1))
    if [ "$i" -ge 80 ]; then
      echo "screen $n: computer-server did not answer in two minutes. The end of its supervisor log:"
      tail -n 25 "/var/log/supervisor/screen-$n.log" 2>&1
      return 1
    fi
    sleep 1.5
  done
  sudo -n -u box env DISPLAY=":$n" sh -c 'xset s off; xset s noblank; xset -dpms 2>/dev/null; true'
  # lib/computers.js startBrowserBridge
  setsid -f sudo -n -u browser env HOME=/home/browser DISPLAY=":$n" TZ=UTC SCREEN="$n" XDG_CACHE_HOME=/opt/camoufox-cache BOTDOT_LOCALE=en-US \
    sh -c 'cd / && exec "$@"' sh python3 -I "$BOTDOT/botdot-run" --screen "$n" -- /usr/local/bin/camoufox-browser --serve ":$n" "$bot" >/dev/null 2>&1 </dev/null
  i=0
  until [ -S "$SOCK" ]; do
    i=$((i + 1))
    [ "$i" -lt 60 ] || { echo "screen $n: the browser's bridge made no socket in 30 s"; return 1; }
    sleep 0.5
  done
  echo "screen $n of $bot is up: display :$n, VNC $VNC, websockify $NOVNC, computer-server $API, bridge $SOCK"
}

# lib/computers.js runAsBot / execAsBot: one command as box, in the bot's own folder, with HOME, TZ and DISPLAY, under
# timeout and botdot-run (what it starts ends with it). RUN_ID names the run (botdot-run --run, endRun). A secret in
# BOTDOT_SECRET goes to the command through sudo's environment, never through a command line.
IN_OWN_FOLDER='PATH="$HOME/.local/env/bin:$HOME/.local/bin:$PATH"; export PATH; mkdir -p "$1" 2>/dev/null; cd "$1" 2>/dev/null; exec sh -c "$2"'
as_box() { # bot seconds command
  bot="$1"; secs="$2"; cmd="$3"; n="$(n_of "$bot")"
  sudo -n ${BOTDOT_SECRET:+--preserve-env=BOTDOT_SECRET} -u box env HOME=/home/box TZ=UTC DISPLAY=":$n" \
    timeout -k 15 "$secs" python3 -I "$BOTDOT/botdot-run" ${RUN_ID:+--run "$RUN_ID"} -- sh -c "$IN_OWN_FOLDER" sh "/workspace/$bot" "$cmd"
}
# run_with_login's way of carrying a secret: its first line of stdin is the secret, the rest is the command's stdin
as_box_secret() { # bot seconds command
  IFS= read -r BOTDOT_SECRET
  export BOTDOT_SECRET
  as_box "$@"
}
# lib/computers.js startProgram: a program on the bot's screen, detached, under botdot-run --keep
start_program() { # bot command
  bot="$1"; cmd="$2"; n="$(n_of "$bot")"
  setsid -f sudo -n -u box env HOME=/home/box TZ=UTC DISPLAY=":$n" SCREEN="$n" \
    python3 -I "$BOTDOT/botdot-run" --keep --screen "$n" -- sh -c "$IN_OWN_FOLDER" sh "/workspace/$bot" "$cmd" >/dev/null 2>&1 </dev/null
}
# a long command of a run, started and left (what runs while a bot's turn is under way), named by its run's id
start_run() { # bot run-id command
  bot="$1"; run="$2"; cmd="$3"; n="$(n_of "$bot")"
  setsid -f sudo -n -u box env HOME=/home/box TZ=UTC DISPLAY=":$n" \
    python3 -I "$BOTDOT/botdot-run" --run "$run" -- sh -c "$IN_OWN_FOLDER" sh "/workspace/$bot" "$cmd" >/dev/null 2>&1 </dev/null
}
# lib/computers.js endRun (END_RUN): the end of a run ends its commands. As root.
end_run() { pkill -f "botdot-[r]un --run $1( |\$)"; true; }

# lib/computers.js putUpload (PUT_UPLOAD_STREAM) and readFile (READ_FILE): a file into the bot's folder, whole or not
# at all, its bytes on stdin; and a file out of it, at most 1 MB.
put_upload() { # bot name size
  sudo -n -u box env HOME=/home/box sh -c '
set -eu
mkdir -p "$1/uploads"
cd "$1/uploads"
part=$(mktemp .upload-XXXXXXXX)
trap '"'"'rm -f -- "$part"'"'"' EXIT
trap '"'"'exit 1'"'"' HUP INT TERM
cat > "$part"
test "$(wc -c < "$part")" -eq "$3"
chmod 0644 "$part"
mv -fT -- "$part" "$2"
' sh "/workspace/$1" "$2" "$3"
}
read_file() { # bot path (relative to the bot's folder)
  sudo -n -u box env HOME=/home/box sh -c 'cd "$1" 2>/dev/null; exec head -c 1048576 -- "$2"' sh "/workspace/$1" "$2"
}

# A small web page of a bot's own, for its browser: the page's text is the bot's name, so a snapshot says whose it is.
make_site() { # bot  (as box, in the bot's folder)
  mkdir -p site
  printf '<!doctype html><meta charset="utf-8"><title>botdot trial %s</title><h1>botdot trial %s</h1><p><a href="next.html">Go on</a></p>\n' "$1" "$1" >site/index.html
  printf '<!doctype html><meta charset="utf-8"><title>second page of %s</title><h1>second page of %s</h1>\n' "$1" "$1" >site/next.html
}

# ---- what the Docker computer and boat.dev cannot do (run as box, as a bot's command) ----------------------------

# sudo apt-get install, as the bot's own advice says
t_apt() {
  sudo -n apt-get -o DPkg::Lock::Timeout=300 install -y -q --no-install-recommends tree || return 1
  tree --version
}

# a systemd service started and stopped
t_systemd() {
  unit=botdot-trial-service
  sudo -n tee "/etc/systemd/system/$unit.service" >/dev/null <<EOF
[Unit]
Description=botdot trial service
[Service]
ExecStart=/bin/sh -c 'while true; do date +%%s > /run/$unit.stamp; sleep 1; done'
EOF
  sudo -n systemctl daemon-reload || return 1
  sudo -n systemctl start "$unit" || return 1
  sleep 3
  state="$(systemctl is-active "$unit")"; echo "after start: $state"
  [ "$state" = active ] || return 1
  a="$(cat "/run/$unit.stamp")"; sleep 2; b="$(cat "/run/$unit.stamp")"
  echo "its stamp moved: $a -> $b"
  [ "$a" != "$b" ] || return 1
  sudo -n systemctl stop "$unit"
  state="$(systemctl is-active "$unit" || true)"; echo "after stop: $state"
  sudo -n rm -f "/etc/systemd/system/$unit.service" "/run/$unit.stamp"
  sudo -n systemctl daemon-reload
  [ "$state" = inactive ]
}

# real Docker
t_docker() {
  sudo -n apt-get -o DPkg::Lock::Timeout=300 install -y -q --no-install-recommends docker.io || return 1
  sudo -n systemctl enable --now docker >/dev/null 2>&1 || true
  out="$(sudo -n docker run --rm hello-world 2>&1)" || { echo "$out"; systemctl status docker docker.socket --no-pager 2>&1 | head -n 12; return 1; }
  echo "$out"
  case "$out" in *"Hello from Docker"*) ;; *) return 1 ;; esac
}

# a command with input on stdin and a secret in its environment only (as_box_secret): reads its stdin, says how long
# the secret is, and looks for the secret's value on every command line of the machine and in the files of the places a bot writes
t_secret() {
  lines="$(wc -l)"
  echo "stdin lines: $lines"
  echo "secret length: ${#BOTDOT_SECRET}"
  all="$(cat /proc/[0-9]*/cmdline 2>/dev/null | tr '\0' '\n')"
  seen="$(printf '%s\n' "$all" | grep -cF -- "$BOTDOT_SECRET" || true)"
  echo "command lines holding the secret: $seen"
  files="$(grep -rlF -- "$BOTDOT_SECRET" /tmp /workspace /home/box 2>/dev/null | wc -l | tr -d ' ')"
  echo "files holding the secret: $files"
  [ "$lines" = 3 ] && [ "${#BOTDOT_SECRET}" -ge 16 ] && [ "$seen" = 0 ] && [ "$files" = 0 ]
}

# programs a command leaves behind, in the background and by setsid: botdot-run ends them with the command
t_leftover() {
  nohup sleep 601 >/dev/null 2>&1 &
  setsid sleep 602 >/dev/null 2>&1 &
  echo "left two programs running, and ended the command"
}
