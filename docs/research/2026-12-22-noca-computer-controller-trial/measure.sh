#!/bin/bash
# In the computer, as box. measure.sh: memory and processor of cua on screen 1 and NOCA on screen 2: 10 s idle, then 10 s of looking
# as fast as each answers. A tick is 10 ms; resident memory counts shared pages in each process.
on() { for p in $(pgrep -f "$1"); do tr '\0' '\n' < /proc/$p/environ | grep -qx "$2" && echo $p; done; }
A=$(on 'computer_server --host' API_PORT=8101); B=$(on '^/opt/noca/computer_controller' COMPUTER_INTERACTION_PORT=8202)
ticks() { cat $(printf '/proc/%s/stat ' $1) | awk '{t += $14 + $15} END {print t}'; }
mem() { cat $(printf '/proc/%s/status ' $1) | awk '/VmRSS/ {t += $2} END {print int(t / 1024)}'; }
for w in "cua $A" "noca-window $B"; do
  set -- $w; name=$1; shift; pids=$*
  a=$(ticks "$pids"); m=$(mem "$pids"); sleep 10; b=$(ticks "$pids")
  n=$(cd /opt/trial; python3 -c "
from clients import *
c = Cua(1) if '$name' == 'cua' else Noca(2, 'window'); t = Target(1 if '$name' == 'cua' else 2); t.do('cover'); t.do('uncover'); end = time.time() + 10; n = 0
while time.time() < end: c.observe(); n += 1
print(n)"); d=$(ticks "$pids")
  echo "$name: $(echo $pids | wc -w) processes, idle $m MB and $((b - a)) ticks in 10 s; $n looks in 10 s: $(mem "$pids") MB and $((d - b)) ticks"
done
du -sm /opt/noca/computer_controller /opt/computer-server/venv
