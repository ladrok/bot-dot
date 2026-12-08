#!/usr/bin/env python3
"""What the channel costs (#2115, trial only): how long one call takes over the ssh connection trial.sh keeps open, and how
long a screenshot takes from the call to the PNG on the Mac. Run from the Mac, after trial.sh (the screens are on):

  python3 docs/research/2026-12-08-own-machine-trial/latency.py <user@host> [screen N, default 11]

Each row: what was timed, the number of calls, the median, the smallest and the largest, in milliseconds (wall clock on the
Mac, so the network, ssh and the machine are all in it). The ControlPath is the one of trial.sh and viewer.cjs."""
import statistics
import subprocess
import sys
import time

TARGET = sys.argv[1] if len(sys.argv) > 1 else sys.exit(__doc__)
N = int(sys.argv[2]) if len(sys.argv) > 2 else 11
BOT = {11: "trial-a", 12: "trial-b"}.get(N, "trial-a")
MUX = ["-o", "ControlMaster=auto", "-o", "ControlPath=/tmp/botdot-trial-%C", "-o", "ControlPersist=900", "-o", "LogLevel=ERROR"]
FRESH = ["-o", "ControlMaster=no", "-o", "ControlPath=none", "-o", "LogLevel=ERROR"]


def call(opts, command):
    start = time.perf_counter()
    done = subprocess.run(["ssh", "-n", *opts, TARGET, command], capture_output=True, check=False)
    return (time.perf_counter() - start) * 1000, done


def many(label, count, opts, command, size=False):
    times, sizes = [], []
    for _ in range(count):
        ms, done = call(opts, command)
        if done.returncode != 0:
            sys.exit(f"{label}: failed: {done.stderr.decode()[:200]}")
        times.append(ms)
        sizes.append(len(done.stdout))
    extra = f"   {statistics.median(sizes) / 1024:.0f} KB" if size else ""
    print(f"{label:<66} {count:>3}  median {statistics.median(times):7.0f}  min {min(times):7.0f}  max {max(times):7.0f}{extra}")


call(MUX, "true")  # the connection is open (or this opens it, and is not counted)
print(f"all in ms, from the Mac; the screen is :{N} of {BOT}\n")
many("ssh, the open connection: `true`", 20, MUX, "true")
many("ssh, a new connection each time: `true`", 5, FRESH, "true")
many("a command as box in /workspace/<bot> (as_box, `true`)", 10, MUX, f". /opt/botdot/machine.sh; as_box {BOT} 30 true")
many("screenshot, on the machine only (computer-server to a file)", 10, MUX, f"python3 /opt/botdot/probe.py shot {N} >/dev/null")
many("screenshot, the PNG on the Mac (call, capture, transfer)", 10, MUX, f"python3 /opt/botdot/probe.py shot {N}", size=True)
many("browser_snapshot through the bridge (as the browser user)", 10, MUX, f"python3 /opt/botdot/probe.py snapshot {N}", size=True)
