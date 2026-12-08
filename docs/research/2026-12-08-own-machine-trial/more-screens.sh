#!/bin/sh
# How many screens really fit (#2115, trial only): starts screens for more bots on the machine, each with Camoufox on a real
# page, and reads the machine's memory and CPU as they come up. The estimate of trial.sh is arithmetic on two screens; this is
# a measurement of many. Run it after trial.sh (the kit is on the machine and the first two screens are on).
#
#   sh docs/research/2026-12-08-own-machine-trial/more-screens.sh <user@host> [how many screens in all, 6] [page, a real https address]
#
# One row per count of screens, 40 s after the last one's Camoufox opened the page: the machine's memory used, what is
# available, the busy CPU of the machine, and the memory (PSS) and CPU of the last screen's own processes. The screens it adds are trial-c, trial-d, ... (seats
# 3, 4, ...); `sh trial.sh <user@host> stop` ends the first two, and this one's end with `... more-screens.sh <user@host> stop`.
set -u
TARGET="${1:?usage: sh more-screens.sh <user@host> [screens in all] [page]}"
ALL="${2:-6}"
PAGE="${3:-https://en.wikipedia.org/wiki/Linux}"
SSH_OPTS="-o ControlMaster=auto -o ControlPath=/tmp/botdot-trial-%C -o ControlPersist=900 -o LogLevel=ERROR"
# shellcheck disable=SC2086
r() { ssh -n $SSH_OPTS "$TARGET" "$@"; }
name_of() { printf 'trial-%s' "$(printf 'abcdefghijklmnopqrstuvwxyz' | cut -c"$1")"; }
if [ "$ALL" = stop ]; then
  for seat in 3 4 5 6 7 8 9; do r "sudo -n sh -c '. /opt/botdot/machine.sh; stop_screen $((10 + seat)) $(name_of "$seat")'" 2>/dev/null; done
  echo "the added screens are ended"; exit 0
fi
json() { sed -n "s/.*\"$1\": \([0-9.]*\).*/\1/p"; }
printf '%-8s %-9s %10s %10s %9s %12s %10s\n' "screens" "bot" "used MB" "avail MB" "busy %" "its PSS MB" "its CPU %"
row() { # how many screens are on, and the last one's seat
  n=$((10 + $2))
  m="$(r "python3 /opt/botdot/probe.py meminfo")"; c="$(r "python3 /opt/botdot/probe.py cpu 5")"; s="$(r "sudo -n python3 /opt/botdot/probe.py measure $n 10")"
  printf '%-8s %-9s %10s %10s %9s %12s %10s\n' "$1" "$(name_of "$2")" "$(echo "$m" | json used_mb)" "$(echo "$m" | json available_mb)" "$c" "$(echo "$s" | json pss_mb)" "$(echo "$s" | json cpu_percent)"
}
# the first two screens (trial.sh left them on, with its own small page) go to the real page too
for seat in 1 2; do r "python3 /opt/botdot/probe.py bridge $((10 + seat)) '{\"op\":\"goto\",\"url\":\"$PAGE\"}'" >/dev/null; done
sleep 40
row 2 2
seat=3
while [ "$seat" -le "$ALL" ]; do
  bot="$(name_of "$seat")"; n=$((10 + seat))
  r "sudo -n sh -c '. /opt/botdot/machine.sh; screen_start $bot $seat'" >/dev/null || { echo "screen $n did not start"; exit 1; }
  r "sh -c '. /opt/botdot/machine.sh; start_program $bot \"camoufox-browser $PAGE >/tmp/camoufox-$bot.log 2>&1\"'"
  i=0; until [ "$(r "sudo -n -u box env DISPLAY=:$n sh -c 'camoufox-browser --is-open && echo yes || echo no'" | tail -n 1)" = yes ]; do
    i=$((i + 1)); [ "$i" -lt 90 ] || { echo "Camoufox did not open on screen $n"; exit 1; }; sleep 1
  done
  sleep 40
  row "$seat" "$seat"
  seat=$((seat + 1))
done
