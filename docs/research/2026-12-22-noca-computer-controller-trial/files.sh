#!/bin/bash
# In the VM: files.sh NAME SCREEN...: GTK for the target window, and a controller and target on each screen named.
set -eu; NAME=$1; shift
docker exec -u root $NAME sh -c 'command -v xdotool >/dev/null && [ -d /usr/share/doc/gir1.2-gtk-3.0 ] || { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq gir1.2-gtk-3.0 xdotool; } >/tmp/a.log 2>&1'
for n in "$@"; do docker exec -d $NAME bash /opt/trial/noca.sh $n; done; sleep 9
for n in "$@"; do docker exec -d $NAME bash /opt/trial/app.sh $n; done; sleep 3
