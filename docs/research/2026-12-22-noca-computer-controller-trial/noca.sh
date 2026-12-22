#!/bin/bash
# In the computer, as box. noca.sh N: NOCA's computer controller for screen N, on loopback port 8200+N.
# The window manager's session bus is found as NOCA's own runner finds it: from a process on that display.
set -eu
N=$1; D=/opt/trial/noca-$N; mkdir -p $D; cd $D; umask 077
[ -f key.pem ] || openssl req -x509 -newkey rsa:2048 -noenc -sha256 -days 2 -keyout key.pem -out cert.pem -subj /CN=localhost \
  -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' -addext 'basicConstraints=critical,CA:FALSE' -addext 'extendedKeyUsage=serverAuth' 2>/dev/null
[ -f token ] || python3 -c 'import secrets;print(secrets.token_urlsafe(32))' > token
BUS=
for p in $(pgrep -u box xfwm4); do
  e=$(tr '\0' '\n' < /proc/$p/environ); echo "$e" | grep -qx "DISPLAY=:$N\(\.0\)\?" && BUS=$(echo "$e" | sed -n 's/^DBUS_SESSION_BUS_ADDRESS=//p')
done
echo "$BUS" > bus
export DISPLAY=:$N XAUTHORITY=/home/box/.Xauthority DBUS_SESSION_BUS_ADDRESS="$BUS" XDG_SESSION_TYPE=x11
export NOCA_SERVICE_TLS_CERT_FILE=$D/cert.pem NOCA_SERVICE_TLS_KEY_FILE=$D/key.pem NOCA_SERVICE_AUTH_TOKEN_FILE=$D/token
export COMPUTER_INTERACTION_HOST=127.0.0.1 COMPUTER_INTERACTION_PORT=$((8200+N))
exec /opt/noca/computer_controller > $D/log 2>&1
