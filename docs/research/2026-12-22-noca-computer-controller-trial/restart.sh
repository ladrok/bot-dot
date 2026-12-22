#!/bin/bash
# In the computer, as box. restart.sh N: whether NOCA on screen N still types characters the keyboard lacks after it was
# stopped (TERM to its first process, as supervisord does) and then, on the same screen, killed (KILL to all of it), and started again each time.
# Each time other characters are typed, more than the keyboard has spare keys: those already lent out keep working.
N=$1; cd /opt/trial
all() { for p in $(pgrep -f '^/opt/noca/computer_controller'); do tr '\0' '\n' < /proc/$p/environ | grep -qx "COMPUTER_INTERACTION_PORT=$((8200+N))" && echo $p; done; }
try() { python3 -c "
from clients import *
t = Target($N); t.do('show'); t.do('cover'); t.do('uncover'); t.do('reset'); p = t.pos()
c = Noca($N, 'window'); r = []
for s in '$2'.split():
    m = t.mark(); c.observe(); c.click(*p['entry']); c.key('ctrl', 'a')
    try: c.type(s); time.sleep(.4); r.append(([e['text'] for e in t.since(m) if e['kind'] == 'text'] or [None])[-1] == s)
    except Refused as e: r.append(str(e))
print('$1:', r)"; }
start() { (setsid bash noca.sh $N > /dev/null 2>&1 &); sleep 5; }
try "before" "абвгдежз ийклмноп рстуфхцч"
kill -TERM $(all | head -1); sleep 4; echo "left after TERM: $(all | wc -l)"; start; try "stopped and started again" "αβγδεζηθ ικλμνξοπ ρστυφχψω"
kill -KILL $(all); sleep 1; start; try "killed and started again" "あいうえおか きくけこさし すせそたちつ"
