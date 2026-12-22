#!/bin/bash
# In the VM. setup.sh RUNTIME NAME SCREENS: a computer made much as lib/computers.js makes one (without its volumes, limits, network and firewall), NOCA's controller in it, and its screens up.
set -eu
RT=$1 NAME=$2 SCREENS=$3 IMG=ghcr.io/ladrok/bot-dot-desktop@sha256:ac277d3babf449dc133370b4d88fca104b0ce3a83497f7924342948f4c9b99fa
docker rm -f $NAME >/dev/null 2>&1 || true
docker run -d --name $NAME --runtime $RT --user box -e HOME=/home/box --no-healthcheck --shm-size 1g --init --entrypoint sleep $IMG infinity >/dev/null
docker exec -u root $NAME mkdir -p /opt/noca /opt/trial
docker cp -q /mnt/noca/noca-controllers-linux-arm64-v0.0.1.tar.gz $NAME:/opt/noca/c.tgz
docker exec -u root $NAME sh -c 'cd /opt/noca && tar -xzf c.tgz ./computer_controller ./LICENSE && rm c.tgz && chmod 755 computer_controller && chown -R box:box /opt/trial'
for n in $SCREENS; do
  docker exec $NAME mkdir -p /workspace/b$n
  docker exec -d -e HOME=/home/box -e SCREEN=$n -e SCREEN_DISPLAY=:$n -e VNC_PORT=$((5900+n)) -e NOVNC_PORT=$((6100+n)) \
    -e API_PORT=$((8100+n)) -e WORKDIR=/workspace/b$n $NAME /usr/bin/supervisord -n -c /etc/supervisor/botdot-screen.conf
done
for n in $SCREENS; do
  up=
  for i in $(seq 1 60); do docker exec $NAME python3 -c "import urllib.request as u;u.urlopen('http://127.0.0.1:$((8100+n))/status',timeout=2)" 2>/dev/null && up=1 && break; sleep 1; done
  [ -n "$up" ] || { echo "$NAME screen $n: cua did not answer" >&2; exit 1; }
  echo "$NAME screen $n: cua answers"
done
