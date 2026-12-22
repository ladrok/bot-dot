#!/bin/bash
# In the computer, as box. app.sh N: the target window on screen N, on the window manager's session bus.
N=$1; rm -f /opt/trial/app-$N.*
export DISPLAY=:$N XAUTHORITY=/home/box/.Xauthority DBUS_SESSION_BUS_ADDRESS="$(cat /opt/trial/noca-$N/bus)"
exec python3 /opt/trial/target_app.py /opt/trial/app-$N.log /opt/trial/app-$N.fifo > /opt/trial/app-$N.err 2>&1
