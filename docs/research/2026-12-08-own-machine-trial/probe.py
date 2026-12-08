#!/usr/bin/env python3
"""What trial.sh asks of the machine, in Python (#2115, trial only). Installed by kit.sh as /opt/botdot/probe.py and run
there, as the user of the ssh login or through sudo, one subcommand a call:

  probe.py status N              exit 0 when screen N's computer-server answers (lib/computers.js screenUp)
  probe.py cmd N COMMAND [JSON]  one computer-server command, POST /cmd, as lib/computer-mcp.js cmd: prints its answer
  probe.py shot N                a screenshot of screen N: the PNG, on stdout
  probe.py bridge N JSON         one request to the bridge of screen N through botdot-type-secret, as the browser user
  probe.py snapshot N            browser_snapshot: the page open in Camoufox, as text
  probe.py click-text N TEXT     browser_click on the control of the last snapshot whose line holds TEXT: the new snapshot
  probe.py measure N SECONDS     memory and CPU of screen N's processes (the ones that carry SCREEN=N), as JSON; run as root
  probe.py meminfo               the machine's memory, in MB, as JSON
  probe.py cpu SECONDS           the machine's CPU busy, in per cent, over SECONDS
  probe.py listeners             what listens on botdot's ports and is not on the loopback: exit 1 when anything does

N is the screen's display number (10 + the seat, screenPorts in lib/computers.js). The ports are the same plan."""
import base64
import json
import os
import subprocess
import sys
import time
import urllib.request


def ports(n):
    return {"vnc": 5900 + n, "novnc": 6100 + n, "api": 8100 + n, "browser": 47200 + n, "proxy": 47300 + n,
            "sock": f"/run/botdot-browser/bridge-{n}.sock"}


def http(n, path, body=None, timeout=120):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{ports(n)['api']}{path}", data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return res.read().decode()


def command(n, name, params=None):
    """One computer-server command; its answer is one SSE-style line, "data: {...}"."""
    text = http(n, "/cmd", {"command": name, "params": params or {}})
    line = next((l for l in text.split("\n") if l.startswith("data:")), None)
    answer = json.loads(line[5:] if line else text)
    if answer.get("success") is False:
        raise SystemExit(f"{name} failed: {answer.get('error')}")
    return answer


def bridge(n, payload):
    """botdot's helper, run as the browser user from /, python -I (lib/computers.js helperAsk)."""
    done = subprocess.run(["sudo", "-n", "-u", "browser", "python3", "-I", "/opt/botdot/botdot-type-secret", ports(n)["sock"]],
                          input=json.dumps(payload).encode(), capture_output=True, timeout=60, cwd="/", check=False)
    lines = done.stdout.decode().strip().split("\n")
    try:
        return json.loads(lines[-1])
    except ValueError:
        return {"ok": False, "error": f"no answer from the bridge: {done.stderr.decode().strip()[:300]}"}


def snapshot(n):
    answer = bridge(n, {"op": "snapshot"})
    if not answer.get("ok"):
        raise SystemExit(f"snapshot: {answer.get('error')}")
    return answer["snapshot"]


def click_text(n, text):
    page = snapshot(n)
    ref = None
    for line in page.split("\n"):
        if text in line and "[ref=" in line:
            ref = line.split("[ref=", 1)[1].split("]", 1)[0]
            break
    if not ref:
        raise SystemExit(f"no control with {text!r} in the snapshot:\n{page}")
    answer = bridge(n, {"op": "click", "ref": ref})
    if not answer.get("ok"):
        raise SystemExit(f"click {ref}: {answer.get('error')}")
    return answer["snapshot"]


def read(path, mode="r"):
    with open(path, mode) as f:
        return f.read()


def pids_of(n):
    """What runs for screen n: whatever carries SCREEN=n in its environment (the supervisord, and so its desktop and
    services; the bridge and so its Camoufox; programs started on the screen), and all the supervisord started."""
    mark = f"SCREEN={n}".encode()
    found, parent = set(), {}
    for pid in filter(str.isdigit, os.listdir("/proc")):
        try:
            stat = read(f"/proc/{pid}/stat")
            parent[int(pid)] = int(stat[stat.rindex(")") + 2:].split()[1])
            if mark in read(f"/proc/{pid}/environ", "rb").split(b"\0"):
                found.add(int(pid))
        except (OSError, ValueError, IndexError):
            continue
    try:
        found.add(int(read(f"/run/botdot-desktop/screen-{n}.pid").strip()))
    except (OSError, ValueError):
        pass
    grew = True
    while grew:
        grew = False
        for pid, ppid in parent.items():
            if ppid in found and pid not in found:
                found.add(pid)
                grew = True
    found.discard(os.getpid())
    return sorted(found)


def kb(pid, key):
    try:
        for line in read(f"/proc/{pid}/smaps_rollup").split("\n"):
            if line.startswith(key + ":"):
                return int(line.split()[1])
    except (OSError, ValueError):
        pass
    return None


def memory(pid):
    """(PSS, RSS) in kB: the proportional share counts a library every screen maps once."""
    rss = 0
    try:
        for line in read(f"/proc/{pid}/status").split("\n"):
            if line.startswith("VmRSS:"):
                rss = int(line.split()[1])
    except OSError:
        pass
    pss = kb(pid, "Pss")
    return (pss if pss is not None else rss), rss


def ticks(pid):
    try:
        stat = read(f"/proc/{pid}/stat")
        f = stat[stat.rindex(")") + 2:].split()
        return int(f[11]) + int(f[12]), stat[stat.index("(") + 1:stat.rindex(")")]
    except (OSError, ValueError, IndexError):
        return None, ""


def measure(n, seconds):
    first = {p: ticks(p)[0] for p in pids_of(n)}
    time.sleep(seconds)
    now = pids_of(n)
    pss = rss = 0
    cpu = 0.0
    by_name = {}
    for p in now:
        a, b = memory(p)
        pss += a
        rss += b
        t, name = ticks(p)
        by_name[name] = by_name.get(name, 0) + a
        if t is not None and first.get(p) is not None:
            cpu += 100.0 * (t - first[p]) / os.sysconf("SC_CLK_TCK") / seconds
    top = sorted(by_name.items(), key=lambda kv: -kv[1])[:6]
    return {"screen": n, "processes": len(now), "pss_mb": round(pss / 1024, 1), "rss_mb": round(rss / 1024, 1),
            "cpu_percent": round(cpu, 1), "top_pss_mb": {k: round(v / 1024, 1) for k, v in top}}


def meminfo():
    values = {}
    for line in read("/proc/meminfo").split("\n"):
        if ":" in line:
            key, rest = line.split(":", 1)
            values[key] = int(rest.split()[0]) / 1024
    return {"total_mb": round(values["MemTotal"]), "available_mb": round(values["MemAvailable"]),
            "used_mb": round(values["MemTotal"] - values["MemAvailable"]), "swap_used_mb": round(values.get("SwapTotal", 0) - values.get("SwapFree", 0))}


def cpu_busy(seconds):
    def total():
        f = [int(x) for x in read("/proc/stat").split("\n")[0].split()[1:]]
        return sum(f), f[3] + f[4]
    a = total()
    time.sleep(seconds)
    b = total()
    return round(100.0 * (1 - (b[1] - a[1]) / max(1, b[0] - a[0])), 1)


RANGES = ((5900, 6199), (8100, 8199), (47200, 47399))


def listeners():
    out = subprocess.run(["ss", "-ltnH"], capture_output=True, text=True, check=False).stdout
    open_ones = []
    for line in out.split("\n"):
        cols = line.split()
        if len(cols) < 4:
            continue
        host, _, port = cols[3].rpartition(":")
        if port.isdigit() and any(a <= int(port) <= b for a, b in RANGES) and host.strip("[]") not in ("127.0.0.1", "::1"):
            open_ones.append(cols[3])
    for one in open_ones:
        print(f"listens beyond the loopback: {one}")
    return 1 if open_ones else 0


def main(argv):
    what = argv[1] if len(argv) > 1 else ""
    if what == "status":
        try:
            http(int(argv[2]), "/status", timeout=3)
        except OSError:
            return 1
        return 0
    if what == "cmd":
        print(json.dumps(command(int(argv[2]), argv[3], json.loads(argv[4]) if len(argv) > 4 else None)))
    elif what == "shot":
        shot = command(int(argv[2]), "screenshot")
        image = shot.get("image_data") or shot.get("screenshot") or shot.get("data")
        sys.stdout.buffer.write(base64.b64decode(image))
    elif what == "bridge":
        print(json.dumps(bridge(int(argv[2]), json.loads(argv[3]))))
    elif what == "snapshot":
        print(snapshot(int(argv[2])))
    elif what == "click-text":
        print(click_text(int(argv[2]), argv[3]))
    elif what == "measure":
        print(json.dumps(measure(int(argv[2]), float(argv[3]))))
    elif what == "meminfo":
        print(json.dumps(meminfo()))
    elif what == "cpu":
        print(cpu_busy(float(argv[2])))
    elif what == "listeners":
        return listeners()
    else:
        print(__doc__, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
