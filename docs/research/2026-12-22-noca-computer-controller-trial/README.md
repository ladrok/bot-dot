# Trial: NOCA's computer controller beside cua's computer-server (#2531)

The findings are in [`../2026-12-22-noca-computer-controller.md`](../2026-12-22-noca-computer-controller.md), the raw results in
`evidence/`. What follows is how to run it again, on a throwaway machine only: it makes computers of its own (`g1`, `r1`) and never
touches an account's.

## The machine

Ubuntu 24.04 with Docker and gVisor. The trial used a [Lima](https://lima-vm.io) VM on an Apple silicon Mac (6 CPUs, 10 GB of memory, 60 GB of
disk), run from Lima's release archive. In it:

- `docker.io` from apt, and gVisor `20261102.0`, the release `install.sh` pins (`GVISOR_RELEASE`), checked by its sha256;
- `/etc/docker/daemon.json` with `runsc` and botdot's flags: `--ignore-cgroups --net-raw --overlay2=none`;
- NOCA's `noca-controllers-linux-arm64-v0.0.1.tar.gz` in `/mnt/noca`, checked against the release's `controller-checksums.txt`
  (on x86_64, change the name in `setup.sh`).

## The commands

As root on the machine, from this folder:

```sh
bash setup.sh runsc g1 "1 2 3 4 5"        # a computer much as lib/computers.js makes it, with five bot screens
for f in *.py *.sh *.html; do docker exec -i g1 sh -c "cat > /opt/trial/$f" < $f; done
bash files.sh g1 1 2 3 5                  # GTK for the test window; NOCA's controller and the window on each screen
run() { docker exec -w /opt/trial g1 python3 "$@"; }
run first.py 5                            # what NOCA sees of a lone window
run tasks.py 1 cua 10; run tasks.py 2 noca-window 10; run tasks.py 3 noca-display 10
run typed.py 1 cua 5; run typed.py 3 noca 5; run slow.py 1
run more.py semantic; run more.py app; run more.py expiry
run latency.py 1 cua; run latency.py 2 noca-window; run latency.py 2 noca-display   # one at a time, on a quiet machine
docker exec g1 bash /opt/trial/measure.sh     # memory and processor
docker exec g1 bash /opt/trial/restart.sh 5   # typing after a restart; it uses up that screen's spare keys
docker exec g1 bash /opt/trial/keys.sh        # those keys, counted on a screen 6 made as the others and used for nothing else
```

`browser_alone.py`, `more.py who` and `more.py across` use screen 4, with no test window on it, NOCA's controller (`docker exec -d g1 bash /opt/trial/noca.sh 4`)
and botdot's browser bridge started as `startBrowserBridge` in `lib/computers.js` starts it; `page.html` is served on the computer's
port 9999 (`python3 -m http.server 9999 --bind 127.0.0.1`). A second computer with `runc` in place of `runsc` tells gVisor's part from the rest.

The test window (`target_app.py`) logs every input it receives, so a result is what arrived, not what a screenshot seemed to show.

## Undo

Delete the machine. Nothing is kept anywhere else.
