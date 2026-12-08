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
import json
import os
import platform
import pwd
import random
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

VERSION = "1"
GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_MESSAGE = 16 * 1024 * 1024
MAX_CALLS = 64
REFUSALS_BEFORE_STOP = 3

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
        "host": socket.gethostname(),
        "system": "%s, %s %s" % (system, platform.system(), platform.machine()),
        "cpus": os.cpu_count() or 1,
        "memory": memory,
    }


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


def run_call(msg, limit):
    argv = msg.get("argv")
    if not isinstance(argv, list) or not argv or not all(isinstance(a, str) for a in argv):
        return {"error": "argv is a list of words"}
    env = {"PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"}
    user = msg.get("user")
    as_user = {}
    if user:
        try:
            pw = pwd.getpwnam(str(user))
        except KeyError:
            return {"error": "there is no user %s here" % user}
        env.update({"HOME": pw.pw_dir, "USER": pw.pw_name, "LOGNAME": pw.pw_name})
        if os.geteuid() == 0:
            as_user = {"user": pw.pw_uid, "group": pw.pw_gid, "extra_groups": os.getgrouplist(pw.pw_name, pw.pw_gid)}
        elif pw.pw_uid != os.geteuid():
            return {"error": "only root can run as another user"}
    for k, v in (msg.get("env") or {}).items():
        if isinstance(k, str) and isinstance(v, str) and "=" not in k and "\0" not in k + v:
            env[k] = v
    cwd = msg.get("cwd") or None
    try:
        stdin = base64.b64decode(msg.get("stdin") or "")
    except (ValueError, TypeError):
        return {"error": "stdin is not base64"}
    timeout = msg.get("timeout")
    timeout = float(timeout) if isinstance(timeout, (int, float)) and timeout > 0 else None

    try:
        proc = subprocess.Popen(
            argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            cwd=cwd, env=env, start_new_session=True, **as_user,
        )
    except (OSError, subprocess.SubprocessError, ValueError) as e:
        return {"error": "could not start %s: %s" % (shlex.quote(argv[0]), e)}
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
            result = run_call(msg, self.limit) if msg.get("op") == "run" else {"error": "this connector does not know %r" % msg.get("op")}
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
                elif kind == "call" and connected:
                    if not self.calls.acquire(blocking=False):
                        link.send_json({"type": "result", "id": msg.get("id"), "error": "this PC is busy: too many calls at once"})
                        continue
                    threading.Thread(target=self.answer, args=(link, msg), daemon=True).start()
            return "closed", connected
        finally:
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
