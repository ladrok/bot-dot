#!/usr/bin/env python3
"""botdot's connector for an own PC (ADR 330).

One file, Python 3.9 or newer, the standard library only. It runs as root under systemd on the owner's PC and keeps one
WebSocket open to the owner's botdot (the front door's /link/<account>), dialled from here: no port is opened on this PC.
It says what this PC is (version, host name, system, CPUs, memory), then answers the calls botdot sends it, several at
once, each by its id:

  {"type": "call", "id": "7", "op": "run", "argv": [...], "user": "box", "cwd": "/workspace/ann", "env": {...},
   "stdin": "<base64>", "timeout": 120, "run": "run-id"}
  -> {"type": "result", "id": "7", "exit": 0, "stdout": "<base64>", "stderr": "<base64>", "timedOut": false,
      "truncated": false}      (or {"type": "result", "id": "7", "error": "..."} when the command could not be started)

  {"type": "call", "id": "8", "op": "start", "argv": [...], "user": "box", "cwd": "/workspace/ann", "env": {...}}
  -> {"type": "result", "id": "8", "started": true}  a program that goes on after the call, in a unit of systemd's of its
     own, so that a restart of this connector's unit does not end it (without systemd, in a session of its own)
  {"type": "call", "id": "9", "op": "end", "run": "run-id"}
  -> {"type": "result", "id": "9", "ended": 2}      every command of that run ends, with all it started
  {"type": "call", "id": "10", "op": "put", "path": "/workspace/ann/uploads/a.txt", "mode": "644", "user": "box",
   "upload": "x1", "size": 12, "offset": 0, "data": "<base64>"}
  -> {"type": "result", "id": "10", "ok": true, "done": true}   a file in pieces, whole or not at all
  {"type": "call", "id": "11", "op": "get", "path": "/workspace/ann/a.txt", "user": "box", "offset": 0, "length": 1048576}
  -> {"type": "result", "id": "11", "ok": true, "size": 12, "data": "<base64>"}
  (a file call that could not be done answers {"ok": false, "why": "..."}: the file is not there, it is a folder...)

  {"type": "call", "id": "12", "op": "request", "port": 8111, "method": "POST", "path": "/cmd",
   "headers": {"Content-Type": "application/json"}, "body": "<base64>", "timeout": 120}
  -> {"type": "result", "id": "12", "status": 200, "headers": {"content-type": "..."}, "body": "<base64>", "truncated": false}
     a request to a loopback port ("port") or a unix socket ("socket", a whole path) of this PC: never to any other
     address. A server that does not answer is {"type": "result", "id": "12", "error": "..."}.

  {"type": "call", "id": "13", "op": "stream", "port": 6111, "window": 262144}
  -> {"type": "result", "id": "13", "opened": true, "window": 262144}   a byte stream to 127.0.0.1:<port> of this PC and
     nowhere else, both ways, until it ends. Then, with the call's id, either side sends
       {"type": "data", "id": "13", "data": "<base64>"}   up to 32 KB of the stream
       {"type": "half", "id": "13"}   no more from me (a shutdown of the write side); the other way goes on
       {"type": "end", "id": "13", "error": "..."}   the stream is over (error when it ended badly)
       {"type": "credit", "id": "13", "bytes": 32768}   I have handed that much of what you sent on: send that much more
     each side has at most `window` bytes sent and not yet credited, so a slow reader stops its writer and one stream
     can't fill the memory of botdot or this PC. A port nothing listens on is {"type": "result", "id": "13", "error": ...}.

  {"type": "removed"}   botdot says this PC was removed: the connector disables itself and stops.

Its settings come from the environment (systemd reads /etc/botdot/connector.env):
  BOTDOT_LINK   the address to dial, ws://... or wss://...
  BOTDOT_KEY    this PC's key, sent as X-Botdot-Key
and, for tests and odd machines: BOTDOT_STATE (a file that says "connected" or "away", default /run/botdot-connector.state),
BOTDOT_BACKOFF_MIN / BOTDOT_BACKOFF_MAX (seconds, 1 and 60), BOTDOT_DISABLE (the command that disables the unit),
BOTDOT_MAX_OUTPUT (bytes of stdout and of stderr kept, 2 MB), BOTDOT_IDLE (seconds of silence before the link is taken
as dead, 75: botdot pings every 20).
"""
import base64
import hashlib
import http.client
import json
import os
import platform
import pwd
import random
import re
import shutil
import tempfile
import shlex
import signal
import socket
import ssl
import struct
import subprocess
import sys
import threading
import time
from urllib.parse import urlsplit

VERSION = "4"
CALLS = ["run", "start", "end", "put", "get", "request", "stream"]
GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_MESSAGE = 16 * 1024 * 1024
MAX_CALLS = 64
REFUSALS_BEFORE_STOP = 3
# The most one call may give back or take in one piece: base64 of it must stay well under MAX_MESSAGE.
MAX_PIECE = 8 * 1024 * 1024
RUN_ID = re.compile(r"^[A-Za-z0-9._:-]{1,120}$")
UPLOAD_ID = re.compile(r"^[A-Za-z0-9]{8,64}$")
MODE = re.compile(r"^[0-7]{3,4}$")
# A byte stream (call 7): what each side may have sent and not had credited, the largest piece, and how many at once.
STREAM_WINDOW = 256 * 1024
STREAM_PIECE = 32 * 1024
MAX_STREAMS = 8

LOG = sys.stderr


def log(*words):
    print("botdot-connector:", *words, file=LOG, flush=True)


def env_number(name, default):
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return float(default)


# ---------- the WebSocket client (RFC 6455, no extensions) ----------


class Refused(Exception):
    """botdot answered the upgrade with something but 101; .status is what."""

    def __init__(self, status):
        Exception.__init__(self, "botdot answered %s" % status)
        self.status = status


class Link:
    def __init__(self, url, key, idle):
        parts = urlsplit(url)
        if parts.scheme not in ("ws", "wss") or not parts.hostname:
            raise ValueError("BOTDOT_LINK must be a ws:// or wss:// address")
        port = parts.port or (443 if parts.scheme == "wss" else 80)
        raw = socket.create_connection((parts.hostname, port), timeout=20)
        if parts.scheme == "wss":
            raw = ssl.create_default_context().wrap_socket(raw, server_hostname=parts.hostname)
        self.sock = raw
        self.sock.settimeout(idle)
        self.send_lock = threading.Lock()
        self.buf = b""
        self.dead = False
        wskey = base64.b64encode(os.urandom(16)).decode()
        target = (parts.path or "/") + ("?" + parts.query if parts.query else "")
        host = parts.netloc.rsplit("@", 1)[-1]
        request = (
            "GET %s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
            "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: %s\r\nX-Botdot-Key: %s\r\n"
            "User-Agent: botdot-connector/%s\r\n\r\n" % (target, host, wskey, key, VERSION)
        )
        self.sock.sendall(request.encode())
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise ConnectionError("botdot closed the connection before answering")
            head += chunk
            if len(head) > 65536:
                raise ConnectionError("botdot's answer is too long")
        head, self.buf = head.split(b"\r\n\r\n", 1)
        lines = head.decode("latin-1").split("\r\n")
        try:
            status = int(lines[0].split(" ")[1])
        except (IndexError, ValueError):
            raise ConnectionError("botdot's answer is not HTTP")
        if status != 101:
            raise Refused(status)
        # Header names are case-insensitive: Caddy (Go) writes "Sec-Websocket-Accept", Node "Sec-WebSocket-Accept".
        headers = {k.strip().lower(): v for k, v in (l.split(":", 1) for l in lines[1:] if ":" in l)}
        want = base64.b64encode(hashlib.sha1((wskey + GUID).encode()).digest()).decode()
        if headers.get("sec-websocket-accept", "").strip() != want:
            raise ConnectionError("botdot's answer to the upgrade is wrong")

    # -- sending: masked, as a client's frames are; one at a time
    def _frame(self, opcode, payload):
        n = len(payload)
        if n < 126:
            head = struct.pack("!BB", 0x80 | opcode, 0x80 | n)
        elif n < 65536:
            head = struct.pack("!BBH", 0x80 | opcode, 0x80 | 126, n)
        else:
            head = struct.pack("!BBQ", 0x80 | opcode, 0x80 | 127, n)
        mask = os.urandom(4)
        return head + mask + _xor(payload, mask)

    def send(self, opcode, payload=b""):
        data = self._frame(opcode, payload)
        with self.send_lock:
            if self.dead:
                raise ConnectionError("the link is closed")
            self.sock.sendall(data)

    def send_json(self, obj):
        self.send(1, json.dumps(obj, separators=(",", ":")).encode())

    # -- receiving: whole text messages; pings answered, a close ends it
    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("botdot closed the connection")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def messages(self):
        parts = []
        size = 0
        while True:
            b0, b1 = self._read(2)
            fin, op = bool(b0 & 0x80), b0 & 15
            masked, n = bool(b1 & 0x80), b1 & 127
            if n == 126:
                n = struct.unpack("!H", self._read(2))[0]
            elif n == 127:
                n = struct.unpack("!Q", self._read(8))[0]
            if n > MAX_MESSAGE or size + n > MAX_MESSAGE:
                raise ConnectionError("a message is too large")
            mask = self._read(4) if masked else None
            payload = self._read(n)
            if mask:
                payload = _xor(payload, mask)
            if op == 9:
                self.send(10, payload)
            elif op == 10:
                pass
            elif op == 8:
                try:
                    self.send(8, payload[:2])
                except OSError:
                    pass
                return
            else:
                if op in (1, 2):
                    parts, size = [], 0
                parts.append(payload)
                size += n
                if fin:
                    whole = b"".join(parts)
                    parts, size = [], 0
                    if op != 2:
                        yield whole.decode("utf-8", "replace")

    def close(self):
        self.dead = True
        try:
            self.sock.close()
        except OSError:
            pass


def _xor(data, mask):
    # The mask repeated over the data, XORed as two big integers: fast enough in plain Python for a 2 MB answer.
    n = len(data)
    key = (mask * (n // 4 + 1))[:n]
    return (int.from_bytes(data, "big") ^ int.from_bytes(key, "big")).to_bytes(n, "big") if n else b""


# ---------- what this PC is ----------


def describe():
    system = platform.system()
    try:
        info = {}
        with open("/etc/os-release") as f:
            for line in f:
                if "=" in line:
                    k, v = line.rstrip("\n").split("=", 1)
                    info[k] = v.strip('"')
        system = info.get("PRETTY_NAME") or system
    except OSError:
        pass
    memory = None
    try:
        with open("/proc/meminfo") as f:
            for line in f:
                if line.startswith("MemTotal:"):
                    memory = int(line.split()[1]) * 1024
                    break
    except (OSError, ValueError):
        pass
    if memory is None:  # not Linux: the connector is for Ubuntu, this is for a test on a Mac
        try:
            memory = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
        except (OSError, ValueError, AttributeError):
            pass
    return {
        "type": "hello",
        "version": VERSION,
        "calls": CALLS,
        "host": socket.gethostname(),
        "system": "%s, %s %s" % (system, platform.system(), platform.machine()),
        "cpus": os.cpu_count() or 1,
        "memory": memory,
    }


# ---------- who a call runs as ----------


def as_user_of(msg):
    """(env, popen's user arguments) for the call's user, or (error, None). Without a user: root's, as the connector is."""
    env = {"PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"}
    user = msg.get("user")
    as_user = {}
    if user:
        try:
            pw = pwd.getpwnam(str(user))
        except KeyError:
            return "there is no user %s here" % user, None
        env.update({"HOME": pw.pw_dir, "USER": pw.pw_name, "LOGNAME": pw.pw_name})
        if os.geteuid() == 0:
            as_user = {"user": pw.pw_uid, "group": pw.pw_gid, "extra_groups": os.getgrouplist(pw.pw_name, pw.pw_gid)}
        elif pw.pw_uid != os.geteuid():
            return "only root can run as another user", None
    for k, v in (msg.get("env") or {}).items():
        if isinstance(k, str) and isinstance(v, str) and k and "=" not in k and "\0" not in k + v:
            env[k] = v
    return env, as_user


def words(msg):
    argv = msg.get("argv")
    if not isinstance(argv, list) or not argv or not all(isinstance(a, str) for a in argv):
        return None
    return argv


# ---------- call 1: run a command ----------


class Capped:
    """What one pipe of a command gave, kept up to a limit; the rest is read and dropped so the command never blocks."""

    def __init__(self, stream, limit):
        self.chunks, self.size, self.cut = [], 0, False
        self.limit = limit
        self.thread = threading.Thread(target=self._pump, args=(stream,), daemon=True)
        self.thread.start()

    def _pump(self, stream):
        try:
            while True:
                chunk = stream.read1(65536) if hasattr(stream, "read1") else stream.read(65536)
                if not chunk:
                    return
                room = self.limit - self.size
                if room > 0:
                    self.chunks.append(chunk[:room])
                    self.size += min(len(chunk), room)
                if len(chunk) > room:
                    self.cut = True
        except (OSError, ValueError):
            return

    def value(self):
        return b"".join(self.chunks)


def kill_tree(proc, sig):
    # The command is the leader of a session of its own (start_new_session), so its group is everything it started
    # that did not leave it.
    try:
        os.killpg(proc.pid, sig)
    except (ProcessLookupError, PermissionError):
        pass


# The commands of call 1 that run now, by the run they belong to: call 3 ends them.
RUNS = {}
RUNS_LOCK = threading.Lock()


def run_call(msg, limit):
    argv = words(msg)
    if argv is None:
        return {"error": "argv is a list of words"}
    env, as_user = as_user_of(msg)
    if as_user is None:
        return {"error": env}
    cwd = msg.get("cwd") or None
    try:
        stdin = base64.b64decode(msg.get("stdin") or "")
    except (ValueError, TypeError):
        return {"error": "stdin is not base64"}
    timeout = msg.get("timeout")
    timeout = float(timeout) if isinstance(timeout, (int, float)) and timeout > 0 else None
    # A call may ask for more output than the usual limit (a folder packed to be read), never past what one message holds.
    want = msg.get("maxOutput")
    if isinstance(want, int) and want > 0:
        limit = min(want, MAX_PIECE)
    run = msg.get("run") if isinstance(msg.get("run"), str) and RUN_ID.match(msg.get("run")) else None

    try:
        proc = subprocess.Popen(
            argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            cwd=cwd, env=env, start_new_session=True, **as_user,
        )
    except (OSError, subprocess.SubprocessError, ValueError) as e:
        return {"error": "could not start %s: %s" % (shlex.quote(argv[0]), e)}
    if run:
        with RUNS_LOCK:
            RUNS.setdefault(run, set()).add(proc)
    out, err = Capped(proc.stdout, limit), Capped(proc.stderr, limit)

    def feed():
        try:
            if stdin:
                proc.stdin.write(stdin)
            proc.stdin.close()
        except (OSError, ValueError):
            pass

    threading.Thread(target=feed, daemon=True).start()
    timed_out = False
    try:
        try:
            proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            timed_out = True
            kill_tree(proc, signal.SIGTERM)
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                pass
            kill_tree(proc, signal.SIGKILL)  # what is left of the tree, the leader too
            proc.wait()
    finally:
        if run:
            with RUNS_LOCK:
                RUNS.get(run, set()).discard(proc)
                if not RUNS.get(run):
                    RUNS.pop(run, None)
    # A program the command left running that holds a pipe open must not hold the answer: after the leader is gone the
    # output is waited for a moment, and then taken as it is.
    out.thread.join(timeout=1.0 if not timed_out else 0.2)
    err.thread.join(timeout=1.0 if not timed_out else 0.2)
    code = proc.returncode
    return {
        "exit": code if code >= 0 else 128 - code,
        "stdout": base64.b64encode(out.value()).decode(),
        "stderr": base64.b64encode(err.value()).decode(),
        "timedOut": timed_out,
        "truncated": out.cut or err.cut,
    }


# ---------- call 2: start a program that goes on ----------


def detach_mode():
    """'systemd': a transient unit of its own, outside this connector's control group, so a restart of the connector's
    unit does not end it. 'process': a session of its own, for a machine without systemd (a test) or a connector not root."""
    forced = os.environ.get("BOTDOT_DETACH")
    if forced in ("systemd", "process"):
        return forced
    if os.geteuid() == 0 and os.path.isdir("/run/systemd/system") and shutil.which("systemd-run"):
        return "systemd"
    return "process"


def env_file_text(env):
    # systemd's EnvironmentFile: NAME="value". In double quotes it unescapes only \\, \", \` and \$, and keeps a raw line
    # break as one (a written-out \n would reach the program as a backslash and an n).
    lines = []
    for k, v in env.items():
        v = v.replace("\\", "\\\\").replace('"', '\\"').replace("$", "\\$").replace("`", "\\`")
        lines.append('%s="%s"' % (k, v))
    return "\n".join(lines) + "\n"


def start_call(msg):
    argv = words(msg)
    if argv is None:
        return {"error": "argv is a list of words"}
    env, as_user = as_user_of(msg)
    if as_user is None:
        return {"error": env}
    cwd = msg.get("cwd") or None
    if detach_mode() == "systemd":
        unit = "botdot-start-%s" % base64.b32encode(os.urandom(6)).decode().lower().rstrip("=")
        # The environment goes in a file of root's for the moment systemd reads it, never on the command line.
        fd, path = tempfile.mkstemp(prefix="botdot-env-")
        try:
            with os.fdopen(fd, "w") as f:
                f.write(env_file_text({k: v for k, v in env.items() if k not in ("HOME", "USER", "LOGNAME")}))
            cmd = ["systemd-run", "--quiet", "--collect", "--unit=" + unit, "--description=botdot: a program a bot started",
                   "-p", "EnvironmentFile=" + path]
            if msg.get("user"):
                cmd += ["--uid=" + str(msg["user"])]
            if cwd:
                cmd += ["--working-directory=" + cwd]
            r = subprocess.run(cmd + ["--"] + argv, stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
        except (OSError, subprocess.SubprocessError) as e:
            return {"error": "could not start %s: %s" % (shlex.quote(argv[0]), e)}
        finally:
            try:
                os.unlink(path)
            except OSError:
                pass
        if r.returncode != 0:
            return {"error": "could not start %s: %s" % (shlex.quote(argv[0]), r.stderr.decode("utf-8", "replace").strip()[:300])}
        return {"started": True, "unit": unit}
    try:
        proc = subprocess.Popen(
            argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            cwd=cwd, env=env, start_new_session=True, **as_user,
        )
    except (OSError, subprocess.SubprocessError, ValueError) as e:
        return {"error": "could not start %s: %s" % (shlex.quote(argv[0]), e)}
    threading.Thread(target=proc.wait, daemon=True).start()  # reaped when it ends
    return {"started": True, "pid": proc.pid}


# ---------- call 3: end a run ----------


def run_of(cmdline):
    """The run a botdot-run command line names (--run <id>), or None."""
    if "botdot-run" not in cmdline:
        return None
    try:
        i = len(cmdline) - 1 - cmdline[::-1].index("--run")
    except ValueError:
        return None
    return cmdline[i + 1] if i + 1 < len(cmdline) else None


def command_lines():
    """(pid, argv) of every process: /proc's own, which keeps the words apart. Without /proc (a test on a Mac, never a PC)
    ps's, which does not, so a word with a space in it falls apart."""
    if os.path.isdir("/proc/self"):
        for pid in os.listdir("/proc"):
            if not pid.isdigit() or int(pid) == os.getpid():
                continue
            try:
                with open("/proc/%s/cmdline" % pid, "rb") as f:
                    yield int(pid), f.read().decode("utf-8", "replace").split("\0")
            except OSError:
                continue
        return
    try:
        listing = subprocess.run(["ps", "-axww", "-o", "pid=,command="], capture_output=True, timeout=10).stdout.decode("utf-8", "replace")
    except (OSError, subprocess.SubprocessError):
        return
    for line in listing.splitlines():
        head, _, rest = line.strip().partition(" ")
        if head.isdigit() and int(head) != os.getpid():
            yield int(head), rest.split(" ")


def processes_of(run):
    """The pids of the botdot-run commands that carry this run's id: a command of call 1, or one call 2 started."""
    return [pid for pid, cmdline in command_lines() if run_of(cmdline) == run]


def end_call(msg):
    run = msg.get("run")
    if not isinstance(run, str) or not RUN_ID.match(run):
        return {"error": "say which run"}
    with RUNS_LOCK:
        running = list(RUNS.get(run, ()))
    pids = set(processes_of(run))
    for proc in running:
        kill_tree(proc, signal.SIGTERM)
    for pid in pids:
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            pass

    def finish():
        # What did not end on its own within a moment is killed, its whole tree.
        time.sleep(3)
        for proc in running:
            if proc.poll() is None:
                kill_tree(proc, signal.SIGKILL)
        for pid in processes_of(run):
            try:
                os.kill(pid, signal.SIGKILL)
            except OSError:
                pass

    if running or pids:
        threading.Thread(target=finish, daemon=True).start()
    return {"ended": len(running) + len(pids - {p.pid for p in running})}


# ---------- calls 4 and 5: a file, as the user it belongs to ----------

# Run as that user, with the request on stdin and its answer on stdout: a file is written and read with that user's own
# rights, and a program that is not the connector holds the bytes.
FILE_HELPER = r'''
import base64, json, os, stat, sys, time
req = json.loads(sys.stdin.read())
def done(**kw):
    print(json.dumps(kw))
    sys.exit(0)
def why(e):
    if isinstance(e, FileNotFoundError): return "No such file or folder"
    if isinstance(e, PermissionError): return "Permission denied"
    if isinstance(e, IsADirectoryError): return "It is a folder"
    if isinstance(e, NotADirectoryError): return "Not a folder"
    return "%s" % (e.strerror or e)
path = req["path"]
try:
    if req["op"] == "get":
        with open(path, "rb") as f:
            st = os.fstat(f.fileno())
            if not stat.S_ISREG(st.st_mode):
                done(ok=False, why="It is not a file")
            f.seek(req["offset"])
            data = f.read(req["length"])
        done(ok=True, size=st.st_size, data=base64.b64encode(data).decode())
    os.umask(0o022)
    path = os.path.realpath(path)  # a symlink is written through, as a shell's > does
    folder, name = os.path.split(path)
    os.makedirs(folder, exist_ok=True)
    part = os.path.join(folder, ".botdot-%s.part" % req["upload"])
    if req["offset"] == 0:
        for old in os.listdir(folder):
            if old.startswith(".botdot-") and old.endswith(".part"):
                try:
                    if time.time() - os.stat(os.path.join(folder, old)).st_mtime > 3600:
                        os.unlink(os.path.join(folder, old))
                except OSError:
                    pass
        fd = os.open(part, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
    else:
        if not os.path.exists(part) or os.path.getsize(part) != req["offset"]:
            try: os.unlink(part)
            except OSError: pass
            done(ok=False, why="A piece came out of order")
        fd = os.open(part, os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW)
    with os.fdopen(fd, "ab") as f:
        f.write(base64.b64decode(req["data"]))
    if req["offset"] + len(base64.b64decode(req["data"])) < req["size"]:
        done(ok=True, done=False)
    if os.path.getsize(part) != req["size"]:
        os.unlink(part)
        done(ok=False, why="The file came out of a different size")
    if req["mode"]:
        os.chmod(part, int(req["mode"], 8))
    else:  # no mode named: a file that is there keeps its own, a new one is 644
        try: os.chmod(part, stat.S_IMODE(os.stat(path).st_mode))
        except FileNotFoundError: os.chmod(part, 0o644)
    if os.path.isdir(path):
        os.unlink(part)
        done(ok=False, why="It is a folder")
    os.replace(part, path)
    done(ok=True, done=True)
except SystemExit:
    raise
except Exception as e:
    done(ok=False, why=why(e))
'''


def file_call(msg):
    op = msg.get("op")
    path = msg.get("path")
    if not isinstance(path, str) or not path.startswith("/") or "\0" in path:
        return {"error": "a file is named by its whole path"}
    env, as_user = as_user_of(msg)
    if as_user is None:
        return {"error": env}
    req = {"op": op, "path": path}
    if op == "get":
        offset, length = msg.get("offset", 0), msg.get("length", MAX_PIECE)
        if not (isinstance(offset, int) and offset >= 0 and isinstance(length, int) and length >= 0):
            return {"error": "offset and length are whole numbers"}
        req.update(offset=offset, length=min(length, MAX_PIECE))
    else:
        size, offset, data, upload = msg.get("size"), msg.get("offset", 0), msg.get("data", ""), msg.get("upload")
        mode = msg.get("mode") or ""
        if not (isinstance(size, int) and size >= 0 and isinstance(offset, int) and offset >= 0 and isinstance(data, str)):
            return {"error": "size and offset are whole numbers, data is base64"}
        if not isinstance(upload, str) or not UPLOAD_ID.match(upload) or not isinstance(mode, str) or (mode and not MODE.match(mode)):
            return {"error": "an upload has an id and a mode"}
        if len(data) > MAX_PIECE * 4 // 3 + 8:
            return {"error": "a piece is too large"}
        req.update(size=size, offset=offset, data=data, upload=upload, mode=mode)
    try:
        r = subprocess.run([sys.executable, "-I", "-c", FILE_HELPER], input=json.dumps(req).encode(), capture_output=True,
                           timeout=120, env=env, cwd="/", **as_user)
    except (OSError, subprocess.SubprocessError, ValueError) as e:
        return {"error": "could not reach the file: %s" % e}
    try:
        return json.loads(r.stdout.decode().strip().splitlines()[-1])
    except (ValueError, IndexError):
        return {"error": "the file helper said nothing: %s" % r.stderr.decode("utf-8", "replace").strip()[-200:]}


# ---------- call 6: a request to a loopback port or a unix socket ----------

REQUEST_METHODS = ("GET", "POST", "PUT", "DELETE")
HEADER_NAME = re.compile(r"^[A-Za-z0-9-]{1,64}$")


class UnixConnection(http.client.HTTPConnection):
    """An HTTP connection to a unix socket: what a screen's browser bridge listens on."""

    def __init__(self, path, timeout):
        http.client.HTTPConnection.__init__(self, "localhost", timeout=timeout)
        self.unix_path = path

    def connect(self):
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        s.settimeout(self.timeout)
        s.connect(self.unix_path)
        self.sock = s


def request_call(msg):
    """One HTTP request, to 127.0.0.1:<port> or to the unix socket <socket>, and nothing else: the address is never
    named, so botdot (or whatever it is tricked by) cannot make this PC fetch a page from the network."""
    port, sock = msg.get("port"), msg.get("socket")
    if (port is None) == (sock is None):
        return {"error": "a request names a loopback port or a unix socket, not both"}
    if port is not None and not (isinstance(port, int) and not isinstance(port, bool) and 1 <= port <= 65535):
        return {"error": "a port is a whole number from 1 to 65535"}
    if sock is not None and not (isinstance(sock, str) and sock.startswith("/") and "\0" not in sock and "/../" not in sock + "/"):
        return {"error": "a socket is named by its whole path"}
    method, target = msg.get("method", "GET"), msg.get("path", "/")
    if method not in REQUEST_METHODS:
        return {"error": "a request is a GET, POST, PUT or DELETE"}
    if not isinstance(target, str) or not target.startswith("/") or re.search(r"[\s\x00-\x1f\x7f]", target):
        return {"error": "a request's path starts with / and has no spaces"}
    headers = {}
    for k, v in (msg.get("headers") or {}).items():
        if not (isinstance(k, str) and isinstance(v, str) and HEADER_NAME.match(k)) or re.search(r"[\r\n\x00]", v):
            return {"error": "a header is a name and a one-line value"}
        if k.lower() not in ("host", "content-length", "connection"):
            headers[k] = v
    try:
        body = base64.b64decode(msg.get("body") or "", validate=True)
    except (ValueError, TypeError):
        return {"error": "the body is base64"}
    if len(body) > MAX_PIECE:
        return {"error": "a body is too large"}
    timeout = msg.get("timeout", 120)
    if not isinstance(timeout, (int, float)) or isinstance(timeout, bool) or not 0 < timeout <= 900:
        return {"error": "a time limit is up to 900 seconds"}
    conn = UnixConnection(sock, timeout) if sock is not None else http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    try:
        conn.request(method, target, body=body or None, headers=headers)
        resp = conn.getresponse()
        data = resp.read(MAX_PIECE + 1)
        truncated = len(data) > MAX_PIECE
        return {"status": resp.status, "headers": {k.lower(): v for k, v in resp.getheaders()}, "truncated": truncated,
                "body": base64.b64encode(data[:MAX_PIECE]).decode()}
    except socket.timeout:
        return {"error": "it did not answer in %s seconds" % timeout}
    except (OSError, http.client.HTTPException) as e:
        return {"error": "it could not be reached: %s" % (getattr(e, "strerror", None) or e)}
    finally:
        conn.close()


# ---------- call 7: a byte stream to a loopback port ----------


class Stream:
    """One stream to 127.0.0.1:<port>, both ways. run() is its reader (this PC's port -> botdot) and starts its writer
    (botdot -> this PC's port); got() takes botdot's messages for it and never blocks, so a slow port can't hold the
    link's other calls."""

    def __init__(self, link, sid, port, window, owner):
        self.link, self.id, self.port, self.owner = link, sid, port, owner
        self.cond = threading.Condition()
        self.credit = window  # bytes this side may still send to botdot
        self.queue = []  # pieces from botdot for the port; None is "botdot sends no more"
        self.unacked = 0  # bytes botdot sent that are not written to the port yet
        self.peer_half = False  # botdot said it sends no more
        self.closed = False
        self.sock = None
        self.read_eof = False
        self.write_done = False

    def say(self, **kw):
        self.link.send_json(dict(kw, id=self.id))

    def close(self):
        with self.cond:
            if self.closed:
                return
            self.closed = True
            self.cond.notify_all()
        sock = self.sock
        if sock is not None:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            try:
                sock.close()
            except OSError:
                pass
        self.owner.forget(self)

    def fail(self, why):
        """The stream ends badly: botdot is told, once."""
        with self.cond:
            told = self.closed
        if not told:
            try:
                self.say(type="end", error=why)
            except (OSError, ConnectionError):
                pass
        self.close()

    def got(self, msg):
        kind = msg.get("type")
        with self.cond:
            if self.closed:
                return
            if kind == "data":
                try:
                    data = base64.b64decode(msg.get("data") or "", validate=True)
                except (ValueError, TypeError):
                    data = None
                if not data or len(data) > STREAM_PIECE:
                    data = "botdot sent a piece of the stream that is empty or too big"
                elif self.peer_half:
                    data = "botdot sent more after it said it sends no more"
                elif self.unacked + len(data) > STREAM_WINDOW:
                    data = "botdot sent more than the stream's window"
                else:
                    self.unacked += len(data)
                    self.queue.append(data)
                    self.cond.notify_all()
                    return
            elif kind == "half":
                if self.peer_half:
                    return
                self.peer_half = True
                self.queue.append(None)
                self.cond.notify_all()
                return
            elif kind == "credit":
                n = msg.get("bytes")
                if isinstance(n, int) and not isinstance(n, bool) and n > 0:
                    self.credit = min(self.credit + n, STREAM_WINDOW)
                    self.cond.notify_all()
                return
            elif kind == "end":
                data = None
            else:
                return
        if isinstance(data, str):
            self.fail(data)
        else:
            self.close()

    def run(self):
        """Connects, answers the call, then reads the port until it ends. Runs in a thread of its own."""
        try:
            sock = socket.create_connection(("127.0.0.1", self.port), timeout=10)
        except OSError as e:
            self.say(type="result", error="it could not be reached: %s" % (getattr(e, "strerror", None) or e))
            self.close()
            return
        sock.settimeout(None)
        try:
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except OSError:
            pass
        with self.cond:
            if self.closed:  # botdot ended it while it was being opened
                sock.close()
                return
            self.sock = sock
        try:
            self.say(type="result", opened=True, window=STREAM_WINDOW)
        except (OSError, ConnectionError):
            self.close()
            return
        threading.Thread(target=self.write_loop, daemon=True).start()
        try:
            while True:
                with self.cond:
                    while self.credit <= 0 and not self.closed:
                        self.cond.wait()
                    if self.closed:
                        return
                    room = min(STREAM_PIECE, self.credit)
                try:
                    data = sock.recv(room)
                except OSError as e:
                    if not self.closed:
                        self.fail("the port was closed: %s" % (getattr(e, "strerror", None) or e))
                    return
                if not data:
                    break
                with self.cond:
                    self.credit -= len(data)
                self.say(type="data", data=base64.b64encode(data).decode())
            # The port will send no more: botdot is told, and the write side goes on until botdot's own half.
            if self.closed:
                return
            self.say(type="half")
            with self.cond:
                self.read_eof = True
                finished = self.write_done
            if finished:
                self.close()
        except (OSError, ConnectionError):
            self.close()

    def write_loop(self):
        sock = self.sock
        while True:
            with self.cond:
                while not self.queue and not self.closed:
                    self.cond.wait()
                if self.closed:
                    return
                piece = self.queue.pop(0)
            if piece is None:
                try:
                    sock.shutdown(socket.SHUT_WR)
                except OSError:
                    pass
                with self.cond:
                    self.write_done = True
                    finished = self.read_eof
                if finished:
                    self.close()
                return
            try:
                sock.sendall(piece)
            except OSError as e:
                if not self.closed:
                    self.fail("the port was closed: %s" % (getattr(e, "strerror", None) or e))
                return
            with self.cond:
                self.unacked -= len(piece)
            try:
                self.say(type="credit", bytes=len(piece))
            except (OSError, ConnectionError):
                self.close()
                return


class Streams:
    """The streams of one connection, by their call's id."""

    def __init__(self):
        self.lock = threading.Lock()
        self.table = {}

    def forget(self, stream):
        with self.lock:
            if self.table.get(stream.id) is stream:
                del self.table[stream.id]

    def get(self, sid):
        with self.lock:
            return self.table.get(sid)

    def open(self, link, msg):
        sid = str(msg.get("id"))
        port, window = msg.get("port"), msg.get("window")
        if not (isinstance(port, int) and not isinstance(port, bool) and 1 <= port <= 65535):
            return {"error": "a port is a whole number from 1 to 65535"}
        if not (isinstance(window, int) and not isinstance(window, bool) and 0 < window <= 1024 * 1024):
            window = STREAM_WINDOW
        with self.lock:
            if len(self.table) >= MAX_STREAMS or sid in self.table:
                return {"error": "this PC has too many streams open"}
            stream = self.table[sid] = Stream(link, sid, port, window, self)
        threading.Thread(target=stream.run, daemon=True).start()
        return None

    def close_all(self):
        with self.lock:
            streams = list(self.table.values())
        for stream in streams:
            stream.close()


# ---------- the connector ----------


class Connector:
    def __init__(self):
        self.url = os.environ.get("BOTDOT_LINK", "")
        self.key = os.environ.get("BOTDOT_KEY", "")
        self.state = os.environ.get("BOTDOT_STATE", "/run/botdot-connector.state")
        self.min = env_number("BOTDOT_BACKOFF_MIN", 1)
        self.max = env_number("BOTDOT_BACKOFF_MAX", 60)
        self.idle = env_number("BOTDOT_IDLE", 75)
        self.limit = int(env_number("BOTDOT_MAX_OUTPUT", 2 * 1024 * 1024))
        self.disable = os.environ.get("BOTDOT_DISABLE", "systemctl disable --now botdot-connector.service")
        self.calls = threading.Semaphore(MAX_CALLS)
        self.streams = Streams()
        if not self.url or not self.key:
            raise SystemExit("botdot-connector: BOTDOT_LINK and BOTDOT_KEY are not set")

    def say_state(self, word):
        try:
            tmp = self.state + ".tmp"
            with open(tmp, "w") as f:
                f.write("%s %d\n" % (word, int(time.time())))
            os.replace(tmp, self.state)
        except OSError:
            pass

    def answer(self, link, msg):
        try:
            op = msg.get("op")
            if op == "run":
                result = run_call(msg, self.limit)
            elif op == "start":
                result = start_call(msg)
            elif op == "end":
                result = end_call(msg)
            elif op in ("put", "get"):
                result = file_call(msg)
            elif op == "request":
                result = request_call(msg)
            else:
                result = {"error": "this connector does not know %r" % op}
        except Exception as e:  # a bug here must answer, not hang the call
            result = {"error": "the connector failed: %s" % e}
        try:
            link.send_json(dict(result, type="result", id=msg.get("id")))
        except (OSError, ConnectionError):
            pass
        finally:
            self.calls.release()

    def session(self):
        """One connection, from the dial to its end. Returns 'removed', or 'closed' and whether it got to say hello.
        self.greeted says the same when it ends by an exception instead: a dropped connection that botdot took counts."""
        self.greeted = False
        link = Link(self.url, self.key, self.idle)
        connected = False
        try:
            link.send_json(describe())
            for text in link.messages():
                try:
                    msg = json.loads(text)
                except ValueError:
                    continue
                kind = msg.get("type") if isinstance(msg, dict) else None
                if kind == "hello-ok":
                    connected = self.greeted = True
                    self.say_state("connected")
                    log("connected")
                elif kind == "removed":
                    return "removed", connected
                elif kind in ("data", "half", "credit", "end") and connected:
                    stream = self.streams.get(str(msg.get("id")))
                    if stream:
                        stream.got(msg)
                elif kind == "call" and connected and msg.get("op") == "stream":
                    refused = self.streams.open(link, msg)
                    if refused:
                        link.send_json(dict(refused, type="result", id=msg.get("id")))
                elif kind == "call" and connected:
                    if not self.calls.acquire(blocking=False):
                        link.send_json({"type": "result", "id": msg.get("id"), "error": "this PC is busy: too many calls at once"})
                        continue
                    threading.Thread(target=self.answer, args=(link, msg), daemon=True).start()
            return "closed", connected
        finally:
            self.streams.close_all()
            link.close()

    def stop_for_good(self, why):
        log(why)
        self.say_state("removed")
        try:
            subprocess.run(shlex.split(self.disable), timeout=30)
        except (OSError, subprocess.SubprocessError, ValueError) as e:
            log("could not disable the unit:", e)
        sys.exit(0)

    def run(self):
        delay = self.min
        refused = 0
        while True:
            began = time.time()
            connected = False
            try:
                what, connected = self.session()
                if what == "removed":
                    self.stop_for_good("this PC was removed in botdot: stopping and disabling")
                refused = 0
            except Refused as e:
                log("botdot refused the key (%s)" % e.status)
                # 401 is botdot's own "no such key" (and the front door's for an account that is gone). A 403 is the
                # front door's access block, which may be passing: never a reason to unlink a PC.
                if e.status == 401:
                    refused += 1
                    if refused >= REFUSALS_BEFORE_STOP:
                        self.stop_for_good("botdot no longer knows this PC's key: stopping and disabling")
            except (OSError, ConnectionError, ssl.SSLError, ValueError) as e:
                log("the link ended:", e)
            # botdot took the key on this connection, however it ended: the refusals before it were not "in a row".
            if getattr(self, "greeted", False):
                connected = True
                refused = 0
            self.say_state("away")
            # A connection that said hello starts the backoff again; one that never did makes the wait longer.
            delay = self.min if (connected or time.time() - began > 30) else min(delay * 2, self.max)
            time.sleep(delay * random.uniform(0.8, 1.2))


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "--version":
        print(VERSION)
        return
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    Connector().run()


if __name__ == "__main__":
    main()
