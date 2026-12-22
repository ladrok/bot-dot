#!/bin/bash
# In the computer, as box. keys.sh: the spare keys of a fresh screen 6 before NOCA types, after, and after it was stopped.
N=6; cd /opt/trial; k() { echo "$1: $(DISPLAY=:$N xmodmap -pke | awk 'NF < 4' | wc -l) keys with nothing on them, $(DISPLAY=:$N xmodmap -pke | grep -c 'Cyrillic\|U04') with a Cyrillic letter"; }
k "fresh screen"
python3 -c "
from clients import *
t=Target(6); t.do('cover'); t.do('uncover'); t.do('reset'); p=t.pos(); c=Noca(6,'window'); c.observe(); c.click(*p['entry']); c.type('абвгдежз ийклмноп рстуфхцч')"
k "after typing 24 Cyrillic letters"
p=$(for p in $(pgrep -f '^/opt/noca/computer_controller'); do tr '\0' '\n' < /proc/$p/environ | grep -qx COMPUTER_INTERACTION_PORT=8206 && echo $p; done | head -1); kill -TERM $p; sleep 4; k "after an ordinary stop"
