#!/bin/sh
# shellcheck disable=SC2016,SC2029,SC2013
# (the commands for the machine are single-quoted on purpose: what they say is for the machine's shell to expand)
# The trial of an owner's own Linux machine as the account's computer (#2115): one command from the Mac.
#
#   sh docs/research/2026-12-08-own-machine-trial/trial.sh <user@host>
#   sh docs/research/2026-12-08-own-machine-trial/trial.sh <user@host> stop     ends the two trial screens
#
# Over the user's own ssh (the key is in their agent; nothing of the machine is written to a file here, and the
# output the trial brings back stays in evidence/, which Git ignores) it: puts the kit and what it needs on the
# machine and runs it, timed; starts screens for two bots (trial-a, trial-b); for each takes a screenshot through
# computer-server, clicks, opens Camoufox through the bridge and reads a page, and runs a command as box in
# /workspace/<bot>; then checks what the Docker computer and boat.dev cannot do (sudo apt-get install, a systemd
# service, Docker, a command with input on stdin and a secret only in its environment, a file put and read back);
# and measures. A failed check does not stop the later ones. One ssh connection is kept open (ControlMaster) and
# every call goes through it; viewer.cjs uses it too.
#
# The machine: Ubuntu 24.04 Server, 4 CPUs, 8 GB, 40 GB, a user whose sudo asks no password (README.md).
set -u
set -f # the pins hold brackets

TARGET="${1:-}"
ACTION="${2:-run}"
if [ -z "$TARGET" ] || [ "$TARGET" = -h ] || [ "$TARGET" = --help ]; then
  sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
fi
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
DESK="$REPO/deploy/desktop"
STAMP="$(date +%Y%m%d-%H%M%S)"
EVID="$HERE/evidence/$STAMP"
mkdir -p "$EVID"
: >"$EVID/results.tsv"

# ---- the connection ----------------------------------------------------------------------------------------------
# The same ControlPath as viewer.cjs: its tunnels go through this connection. /tmp, because a socket's path has 104
# characters at most on a Mac, and the temporary folder of macOS is long.
SSH_OPTS="-o ControlMaster=auto -o ControlPath=/tmp/botdot-trial-%C -o ControlPersist=900 -o ServerAliveInterval=20 -o LogLevel=ERROR"
# shellcheck disable=SC2086
rssh() { ssh -n $SSH_OPTS "$TARGET" "$@"; }    # one command, no stdin
# shellcheck disable=SC2086
rssh_in() { ssh $SSH_OPTS "$TARGET" "$@"; }    # one command that reads this one's stdin
q() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
quoted() { for a in "$@"; do printf ' '; q "$a"; done; }
MACHINE_SH='. /opt/botdot/machine.sh; "$@"'
rcall() { rssh "sh -c $(q "$MACHINE_SH") sh$(quoted "$@")"; }               # a function of machine.sh
rcall_in() { rssh_in "sh -c $(q "$MACHINE_SH") sh$(quoted "$@")"; }
rroot() { rssh "sudo -n sh -c $(q "$MACHINE_SH") sh$(quoted "$@")"; }       # the same as root
probe() { rssh "python3 /opt/botdot/probe.py$(quoted "$@")"; }
probe_root() { rssh "sudo -n python3 /opt/botdot/probe.py$(quoted "$@")"; }
box() { bot="$1"; secs="$2"; shift 2; rcall as_box "$bot" "$secs" "$*"; }   # a command as box in /workspace/<bot>

if [ "$ACTION" = stop ]; then
  for pair in trial-a:1 trial-b:2; do rroot stop_screen "$((10 + ${pair#*:}))" "${pair%:*}"; done
  echo "the two trial screens are ended"
  # shellcheck disable=SC2086
  ssh $SSH_OPTS -O exit "$TARGET" 2>/dev/null || true
  exit 0
fi

# ---- the report --------------------------------------------------------------------------------------------------
N=0; PASSED=0; FAILED=0; LAST_RC=1
exec 3>&1 # the terminal, for what check keeps out of the evidence file
check() { # name command...  (a failed one does not stop the next)
  name="$1"; shift
  N=$((N + 1))
  file="$(printf '%02d-%s.txt' "$N" "$(printf '%s' "$name" | tr -c 'A-Za-z0-9' '-' | cut -c1-56)")"
  if "$@" >"$EVID/$file" 2>&1; then
    LAST_RC=0
    printf 'PASS  %s\n' "$name"; PASSED=$((PASSED + 1)); printf 'PASS\t%s\t%s\n' "$name" "$file" >>"$EVID/results.tsv"
  else
    LAST_RC=1
    printf 'FAIL  %s    (evidence/%s/%s)\n' "$name" "$STAMP" "$file"; FAILED=$((FAILED + 1)); printf 'FAIL\t%s\t%s\n' "$name" "$file" >>"$EVID/results.tsv"
  fi
}
skip() { printf 'SKIP  %s    (%s)\n' "$1" "$2"; printf 'SKIP\t%s\t%s\n' "$1" "$2" >>"$EVID/results.tsv"; }
section() { printf '\n== %s\n' "$1"; }
num() { printf 'NUM   %-58s %s\n' "$1" "$2"; printf '%s\t%s\n' "$1" "$2" >>"$EVID/numbers.tsv"; }
json_get() { sed -n "s/.*\"$1\": \([0-9.]*\).*/\1/p"; }

# ---- 0. the machine ----------------------------------------------------------------------------------------------
section "the machine"
t_login() { rssh 'echo "login as $(id -un)"; uname -srm'; }
check "ssh reaches the machine" t_login
if [ "$LAST_RC" != 0 ]; then
  echo "Without the machine nothing else can pass: check ssh $TARGET by hand." >&2
  exit 1
fi
t_machine() {
  rssh '. /etc/os-release; echo "$PRETTY_NAME"; echo "arch $(dpkg --print-architecture)"; echo "cpus $(nproc)"; grep MemTotal /proc/meminfo; df -h / | tail -n 1; systemctl --version | head -n 1'
  rssh '. /etc/os-release; [ "$VERSION_ID" = 24.04 ] && [ "$ID" = ubuntu ]'
}
check "the machine is Ubuntu 24.04 (cpus, memory and disk in the output)" t_machine
check "sudo asks this user no password" rssh 'sudo -n true && echo yes'
t_pins() { # the kit's pins are the Dockerfile's (and websockify's the boat.dev kit's)
  bad=0
  for var in PIP_PIN CS_PINS CAMOUFOX_PINS; do
    for pin in $(sed -n "s/^$var='\(.*\)'.*/\1/p" "$HERE/kit.sh"); do
      if grep -qF "'$pin'" "$DESK/Dockerfile"; then echo "same   $pin"; else echo "DIFFERS $pin: not in deploy/desktop/Dockerfile"; bad=1; fi
    done
  done
  pin="$(sed -n "s/^WEBSOCKIFY_PIN='\(.*\)'.*/\1/p" "$HERE/kit.sh")"
  if grep -qF "'$pin'" "$DESK/botdot-boat-kit"; then echo "same   $pin (botdot-boat-kit)"; else echo "DIFFERS $pin: not in deploy/desktop/botdot-boat-kit"; bad=1; fi
  return "$bad"
}
check "the kit's pins are the Dockerfile's" t_pins

# ---- 1. the kit --------------------------------------------------------------------------------------------------
section "the kit"
FILES_REPO="botdot-desktop botdot-screen.conf botdot-xstartup camoufox-browser camoufox.desktop camoufox-helper.desktop botdot-run botdot-type-secret"
FILES_TRIAL="kit.sh machine.sh probe.py"
RDIR=""
t_send() { # the kit's files from this checkout into a new folder of the machine; its name in $EVID/remote-folder
  for f in $FILES_REPO; do [ -f "$DESK/$f" ] || { echo "$DESK/$f is missing"; return 1; }; done
  # shellcheck disable=SC2086
  COPYFILE_DISABLE=1 tar -cf - -C "$HERE" $FILES_TRIAL -C "$DESK" $FILES_REPO \
    | rssh_in 'd=$(mktemp -d /tmp/botdot-kit.XXXXXX) && tar -xf - -C "$d" && chmod -R go+rX "$d" && printf %s "$d"' >"$EVID/remote-folder" || return 1
  echo "put $(echo "$FILES_TRIAL $FILES_REPO" | wc -w | tr -d ' ') files on the machine"
}
check "the kit's files are put on the machine" t_send
RDIR="$(cat "$EVID/remote-folder" 2>/dev/null || true)"

used_bytes() { rssh 'df --output=used -B1 / | tail -n 1' | tr -d ' '; }
KIT_OK=0
if [ -n "$RDIR" ]; then
  DISK0="$(used_bytes)"; T0="$(date +%s)"
  t_kit1() {
    rssh "sudo -n sh $RDIR/kit.sh $RDIR" >"$EVID/kit-run-1.log" 2>&1 &
    pid=$!
    tail -n +1 -f "$EVID/kit-run-1.log" >&3 2>/dev/null &
    tailpid=$!
    wait "$pid"; rc=$?
    sleep 1; kill "$tailpid" 2>/dev/null; wait "$tailpid" 2>/dev/null
    return "$rc"
  }
  echo "(the first run installs about a gigabyte of packages and Camoufox: minutes)"
  check "the kit runs on the stock machine, from one command" t_kit1
  T1="$(date +%s)"; DISK1="$(used_bytes)"
  [ "$LAST_RC" = 0 ] && KIT_OK=1
  if [ "$KIT_OK" = 1 ]; then
    num "kit: minutes, first run" "$(awk -v s=$((T1 - T0)) 'BEGIN { printf "%.1f", s / 60 }')"
    num "kit: disk used by the whole kit, MB (df / before and after)" "$(awk -v a="${DISK0:-0}" -v b="${DISK1:-0}" 'BEGIN { printf "%d", (b - a) / 1048576 }')"
    t_kitdisk() { rssh 'sudo -n du -sm /opt/computer-server /opt/camoufox /opt/camoufox-cache; df -h /'; }
    t_kitdisk >"$EVID/kit-disk.txt" 2>&1
    t_kit2() { # every step walked again (BOTDOT_KIT_FORCE=1): nothing changes
      rssh "sudo -n env BOTDOT_KIT_FORCE=1 sh $RDIR/kit.sh $RDIR" 2>&1 | tee "$EVID/kit-run-2.log" | tail -n 4
      grep -q 'kit: 0 changes' "$EVID/kit-run-2.log"
    }
    T2="$(date +%s)"
    check "a second run of the kit changes nothing" t_kit2
    num "kit: seconds, second run (every step walked, nothing to do)" "$(($(date +%s) - T2))"
    t_kit3() { # and the ordinary second run knows the kit is current
      rssh "sudo -n sh $RDIR/kit.sh $RDIR" 2>&1 | tee "$EVID/kit-run-3.log" | tail -n 3
      grep -q 'kit: 0 changes' "$EVID/kit-run-3.log"
    }
    T3="$(date +%s)"
    check "a third run says the kit is current, at once" t_kit3
    num "kit: seconds, third run (the stamp of the kit's files)" "$(($(date +%s) - T3))"
  else
    skip "a second run of the kit changes nothing" "the first run failed: evidence/$STAMP/kit-run-1.log"
  fi
else
  skip "the kit runs on the stock machine, from one command" "its files did not reach the machine"
fi

# ---- 2. two screens ---------------------------------------------------------------------------------------------
BOTS="trial-a:1 trial-b:2"
PORT_OF() { echo $((18000 + $1)); }  # a small page of the bot's own, on the loopback, for its browser
if [ "$KIT_OK" = 1 ]; then
  section "baseline, before any screen"
  # a run again finds the screens of the last one on: the baseline is the machine without them
  for pair in trial-a:1 trial-b:2; do rroot stop_screen "$((10 + ${pair#*:}))" "${pair%:*}"; done
  sleep 5
  BASE_USED="$(probe meminfo | json_get used_mb)"
  TOTAL_MB="$(probe meminfo | json_get total_mb)"
  num "memory used by the machine before any screen, MB (of $TOTAL_MB)" "$BASE_USED"
  num "CPU busy before any screen, % (5 s)" "$(probe cpu 5)"

  section "two screens at once"
  for pair in $BOTS; do
    bot="${pair%:*}"; seat="${pair#*:}"
    check "$bot: its screen starts (display :$((10 + seat)), VNC, websockify, computer-server, bridge)" rroot screen_start "$bot" "$seat"
  done

  idle_numbers() { # label
    lab="$(printf '%s' "$1" | tr ' ' '-')"
    for pair in $BOTS; do
      n=$((10 + ${pair#*:}))
      probe_root measure "$n" 10 >"$EVID/measure-$lab-$n.json" 2>&1 &
    done
    wait
    for pair in $BOTS; do
      n=$((10 + ${pair#*:}))
      num "$1, ${pair%:*}: memory of its processes (PSS), MB" "$(json_get pss_mb <"$EVID/measure-$lab-$n.json")"
      num "$1, ${pair%:*}: its CPU, % of one core (10 s)" "$(json_get cpu_percent <"$EVID/measure-$lab-$n.json")"
    done
    probe meminfo >"$EVID/meminfo-$lab.json"
    num "$1: memory used by the machine, MB" "$(json_get used_mb <"$EVID/meminfo-$lab.json")"
    num "$1: memory available, MB" "$(json_get available_mb <"$EVID/meminfo-$lab.json")"
    num "$1: CPU busy of the machine, % (5 s)" "$(probe cpu 5)"
  }
  sleep 20 # a desktop is busy while it starts
  idle_numbers "both screens idle"

  png_size() { od -An -tu1 -j16 -N8 "$1" | awk 'NR == 1 { print $1 * 16777216 + $2 * 65536 + $3 * 256 + $4, $5 * 16777216 + $6 * 65536 + $7 * 256 + $8 }'; }
  t_shot() { # bot n label: a screenshot through computer-server, a PNG of the screen's size
    f="$EVID/screenshot-$1-$3.png"
    probe shot "$2" >"$f" || return 1
    [ "$(head -c 4 "$f" | od -An -tx1 | tr -d ' \n')" = 89504e47 ] || { echo "not a PNG"; return 1; }
    echo "PNG $(png_size "$f") pixels, $(wc -c <"$f" | tr -d ' ') bytes"
    [ "$(png_size "$f")" = "1280 800" ]
  }
  t_click() { # bot n: a click through computer-server, seen where the pointer is
    probe cmd "$2" left_click '{"x":321,"y":234}' || return 1
    sleep 1
    box "$1" 30 'xdotool getmouselocation' | tee "$EVID/pointer-$1.txt"
    grep -q 'x:321 y:234' "$EVID/pointer-$1.txt"
  }
  t_command() { # bot n: a command as box in /workspace/<bot>, on its screen
    box "$1" 30 'echo "user=$(id -un) dir=$(pwd) display=$DISPLAY"; touch made-here; ls'
    box "$1" 30 'echo "user=$(id -un) dir=$(pwd) display=$DISPLAY"' | grep -qx "user=box dir=/workspace/$1 display=:$2"
  }
  for pair in $BOTS; do
    bot="${pair%:*}"; n=$((10 + ${pair#*:}))
    check "$bot: a screenshot through computer-server" t_shot "$bot" "$n" before
    check "$bot: a click through computer-server lands on its screen" t_click "$bot" "$n"
    check "$bot: a command runs as box in /workspace/$bot, on :$n" t_command "$bot" "$n"
  done
  t_two_screens() { # the two bots' screens are two displays, each with its own desktop
    for pair in $BOTS; do n=$((10 + ${pair#*:})); echo "display :$n: $(rssh "pgrep -af 'Xtigervnc :$n' | cut -c1-120 | head -n 1")"; done
    [ "$(rssh 'pgrep -c Xtigervnc')" = 2 ]
  }
  check "two desktops (Xtigervnc) run at once" t_two_screens

  # ---- Camoufox through the bridge: both opened first, so that both are open together for the numbers
  section "Camoufox through the bridge"
  browser_start() { # bot n: a page of the bot's own and its browser, as open_browser starts them (lib/computer-mcp.js)
    port="$(PORT_OF "$2")"
    box "$1" 30 ". /opt/botdot/machine.sh; make_site $1" || return 1
    rcall start_program "$1" "cd site && exec python3 -m http.server $port --bind 127.0.0.1 >/tmp/site-$1.log 2>&1" || return 1
    i=0; until box "$1" 10 "curl -fs http://127.0.0.1:$port/ >/dev/null"; do i=$((i + 1)); [ "$i" -lt 20 ] || { echo "the page is not served"; return 1; }; sleep 1; done
    rcall start_program "$1" "camoufox-browser http://127.0.0.1:$port/ >/tmp/camoufox-$1.log 2>&1"
  }
  browser_wait() { # bot n: open when the bridge says so
    i=0
    until [ "$(box "$1" 20 'camoufox-browser --is-open && echo yes || echo no' | tail -n 1)" = yes ]; do
      i=$((i + 1))
      if [ "$i" -ge 120 ]; then echo "Camoufox did not open in two minutes; what it said:"; box "$1" 10 "tail -n 20 /tmp/camoufox-$1.log"; rssh "sudo -n tail -n 20 /home/browser/bridge-$2.log"; return 1; fi
      sleep 1
    done
    echo "open after about $i s"
  }
  t_snapshot() { # bot n: browser_snapshot reads the page
    probe snapshot "$2" | tee "$EVID/snapshot-$1.txt"
    grep -q "botdot trial $1" "$EVID/snapshot-$1.txt"
  }
  t_bclick() { # bot n: browser_click by ref goes on to the second page
    probe click-text "$2" 'Go on' | tee "$EVID/snapshot-after-click-$1.txt"
    grep -q "second page of $1" "$EVID/snapshot-after-click-$1.txt"
  }
  for pair in $BOTS; do
    bot="${pair%:*}"; n=$((10 + ${pair#*:}))
    check "$bot: its page and Camoufox are started (as open_browser starts them)" browser_start "$bot" "$n"
  done
  for pair in $BOTS; do
    bot="${pair%:*}"; n=$((10 + ${pair#*:}))
    check "$bot: Camoufox opens, and the bridge says so" browser_wait "$bot" "$n"
    check "$bot: browser_snapshot reads its page" t_snapshot "$bot" "$n"
    check "$bot: browser_click, by ref, goes on to the second page" t_bclick "$bot" "$n"
    check "$bot: a screenshot with Camoufox open" t_shot "$bot" "$n" camoufox
  done
  sleep 15
  idle_numbers "both screens with Camoufox open"

  section "where it listens"
  t_listeners() { # the port plan of screenPorts is there, on 127.0.0.1, and nothing of it is anywhere else
    rssh 'ss -ltn' >"$EVID/ss-ltn.txt"
    missing=0
    for pair in $BOTS; do
      n=$((10 + ${pair#*:}))
      for p in $((5900 + n)) $((6100 + n)) $((8100 + n)) $((47200 + n)); do
        if grep -qE "127\.0\.0\.1:$p( |\$)" "$EVID/ss-ltn.txt"; then echo "127.0.0.1:$p listens (screen $n)"; else echo "NOTHING on 127.0.0.1:$p (screen $n)"; missing=1; fi
      done
    done
    probe listeners || missing=1
    return "$missing"
  }
  check "the port plan listens on the loopback, and nothing of it beyond" t_listeners

  # ---- the viewer's way: websockify through ssh, as viewer.cjs carries it
  section "the owner's view"
  if command -v node >/dev/null 2>&1; then
    check "viewer.cjs carries a screen's websocket through ssh (the RFB greeting of trial-a)" node "$HERE/viewer.cjs" --check "$TARGET" trial-a
    check "viewer.cjs carries a screen's websocket through ssh (the RFB greeting of trial-b)" node "$HERE/viewer.cjs" --check "$TARGET" trial-b
  else
    skip "viewer.cjs carries a screen's websocket through ssh" "no node on this Mac"
  fi
  echo "(watch it yourself: node $HERE/viewer.cjs $TARGET trial-a)"
else
  section "two screens at once"
  skip "two screens, screenshots, clicks, Camoufox, commands" "the kit did not finish: evidence/$STAMP/kit-run-1.log"
fi

# ---- 3. what the Docker computer and boat.dev cannot do ------------------------------------------------------------
section "what the other two places cannot do"
if rssh 'id box >/dev/null 2>&1 && test -f /opt/botdot/machine.sh' 2>/dev/null; then
  A=trial-a
  check "sudo apt-get install, as box" rcall as_box "$A" 400 '. /opt/botdot/machine.sh; t_apt'
  check "a systemd service started and stopped, as box" rcall as_box "$A" 120 '. /opt/botdot/machine.sh; t_systemd'
  check "Docker installed, and docker run hello-world, as box" rcall as_box "$A" 900 '. /opt/botdot/machine.sh; t_docker'
  t_secret() { # input on stdin, the secret in the environment only
    S="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
    { printf '%s\n' "$S"; printf 'one\ntwo\nthree\n'; } | rcall_in as_box_secret "$A" 60 '. /opt/botdot/machine.sh; t_secret'
  }
  check "a command with stdin, and a secret in its environment and nowhere else" t_secret
  t_file() { # a file put into the bot's folder and read back, 700 KB of random bytes, and whose it is
    f="$(mktemp "${TMPDIR:-/tmp}/botdot-trial-file.XXXXXX")"
    head -c 716800 /dev/urandom >"$f"
    rcall_in put_upload "$A" probe.bin 716800 <"$f" || { rm -f "$f"; return 1; }
    rcall read_file "$A" uploads/probe.bin >"$f.back" || { rm -f "$f" "$f.back"; return 1; }
    cmp "$f" "$f.back" && echo "716800 bytes came back the same"
    s=$?
    box "$A" 20 'ls -l uploads/probe.bin'
    rm -f "$f" "$f.back"
    return "$s"
  }
  check "a file is put into /workspace/$A/uploads and read back" t_file
  t_leftover() { # what a command leaves running ends with it
    box "$A" 30 '. /opt/botdot/machine.sh; t_leftover' || return 1
    sleep 6
    left="$(rssh "pgrep -af 'sleep 60[12]' || echo none")"
    echo "left after the command: $left"
    [ "$left" = none ]
  }
  check "what a command leaves running ends with it (botdot-run)" t_leftover
  t_detached() { # a program started detached stays after the call that started it
    rcall start_program "$A" 'sleep 700' || return 1
    sleep 2
    rssh "pgrep -af 'sleep 70[0]'" | tee "$EVID/detached.txt"
    grep -q 'sleep 700' "$EVID/detached.txt"
  }
  check "a program started detached keeps running after the call" t_detached
  t_endrun() { # the end of a run ends what it started
    rcall start_run "$A" trial-run-1 'sleep 800' || return 1
    sleep 2
    rssh "pgrep -af 'sleep 80[0]'" || { echo "it did not start"; return 1; }
    rroot end_run trial-run-1
    sleep 5
    left="$(rssh "pgrep -af 'sleep 80[0]' || echo none")"
    echo "after end_run: $left"
    [ "$left" = none ]
  }
  check "the end of a run ends its command (SIGTERM to botdot-run --run)" t_endrun
  rssh "sudo -n pkill -f 'sleep 70[0]'" 2>/dev/null || true
else
  skip "apt, systemd, Docker, stdin and secret, a file" "the user box and the trial's tools are not on the machine (the kit stopped before them)"
fi

# ---- 4. the numbers ----------------------------------------------------------------------------------------------
if [ "$KIT_OK" = 1 ]; then
  section "the numbers"
  F="$EVID/numbers.tsv"
  used_with="$(awk -F'\t' '/with Camoufox open: memory used by the machine/ { print $2 }' "$F")"
  used_idle="$(awk -F'\t' '/both screens idle: memory used by the machine/ { print $2 }' "$F")"
  avail_with="$(awk -F'\t' '/with Camoufox open: memory available/ { print $2 }' "$F")"
  if [ -n "$used_with" ] && [ -n "${BASE_USED:-}" ]; then
    each_with="$(awk -v u="$used_with" -v b="$BASE_USED" 'BEGIN { printf "%d", (u - b) / 2 }')"
    each_idle="$(awk -v u="${used_idle:-0}" -v b="$BASE_USED" 'BEGIN { printf "%d", (u - b) / 2 }')"
    num "one screen with Camoufox open: what the machine's memory grows by, MB" "$each_with"
    num "one idle screen: what the machine's memory grows by, MB" "$each_idle"
    num "memory free of $TOTAL_MB MB with both screens and Camoufox open, MB" "${avail_with:-?}"
    num "ESTIMATE screens with Camoufox open in 8192 MB (90% of it, less the machine's own)" \
      "$(awk -v t=8192 -v b="$BASE_USED" -v e="$each_with" 'BEGIN { if (e > 0) printf "%d", (t * 0.9 - b) / e; else print "?" }')"
    num "ESTIMATE idle screens in 8192 MB (90% of it, less the machine's own)" \
      "$(awk -v t=8192 -v b="$BASE_USED" -v e="$each_idle" 'BEGIN { if (e > 0) printf "%d", (t * 0.9 - b) / e; else print "?" }')"
  fi
fi

# ---- the end -----------------------------------------------------------------------------------------------------
[ -z "$RDIR" ] || rssh "rm -rf $RDIR" 2>/dev/null || true
printf '\n%s passed, %s failed. Evidence: evidence/%s/\n' "$PASSED" "$FAILED" "$STAMP"
echo "The two screens stay on for the viewer: node $HERE/viewer.cjs $TARGET trial-a   (sh $0 $TARGET stop ends them)"
{
  echo "passed $PASSED, failed $FAILED"
  cat "$EVID/results.tsv" "$EVID/numbers.tsv" 2>/dev/null
} >"$EVID/summary.txt"
[ "$FAILED" = 0 ]
