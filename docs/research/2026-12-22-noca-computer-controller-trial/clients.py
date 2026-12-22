"""The two servers behind one interface, and the target window. Standard library only; runs in the computer."""
import base64, json, os, ssl, struct, time, urllib.error, urllib.request

class Refused(Exception): pass

class Target:
    def __init__(self, n): self.log, self.fifo = f"/opt/trial/app-{n}.log", f"/opt/trial/app-{n}.fifo"
    def mark(self): return os.path.getsize(self.log)
    def since(self, mark):
        with open(self.log, "rb") as f: f.seek(mark); return [json.loads(l) for l in f.read().decode().splitlines()]
    def do(self, cmd, settle=0.4):
        m = self.mark()
        with open(self.fifo, "w") as f: f.write(cmd + "\n")
        for _ in range(200):
            if any(e["kind"] == "done" for e in self.since(m)): break
            time.sleep(0.02)
        else: raise RuntimeError("the target did not answer " + cmd)
        time.sleep(settle); return self.since(m)
    def pos(self): return [e for e in self.do("layout", 0) if e["kind"] == "layout"][-1]["pos"]

class Cua:
    name = "cua"
    def __init__(self, n): self.url, self.calls = f"http://127.0.0.1:{8100+n}/cmd", 0
    def cmd(self, command, **params):
        self.calls += 1
        r = urllib.request.Request(self.url, json.dumps({"command": command, "params": params}).encode(), {"content-type": "application/json"})
        with urllib.request.urlopen(r, timeout=60) as f: text = f.read().decode()
        d = json.loads(next(l for l in text.splitlines() if l.startswith("data:"))[5:])
        if d.get("success") is False: raise RuntimeError(d.get("error"))
        return d
    def observe(self): return len(base64.b64decode(self.cmd("screenshot")["image_data"]))
    def click(self, x, y): self.cmd("left_click", x=x, y=y)
    def type(self, text): self.cmd("type_text", text=text)
    def key(self, *k): self.cmd("press_key", key=k[0]) if len(k) == 1 else self.cmd("hotkey", keys=list(k))
    def drag(self, a, b): self.cmd("move_cursor", x=a[0], y=a[1]); self.cmd("drag_to", x=b[0], y=b[1])
    def scroll(self, x, y, amount): self.cmd("move_cursor", x=x, y=y); self.cmd("scroll", x=0, y=-amount)

class Noca:
    """root="display" sees the whole screen, as botdot's bots do; root="window" the focused window, as NOCA's agent does."""
    name = "noca"
    def __init__(self, n, root="display"):
        d = f"/opt/trial/noca-{n}"; self.base, self.calls, self.kind = f"https://localhost:{8200+n}", 0, root
        self.ctx = ssl.create_default_context(cafile=d + "/cert.pem"); self.token = open(d + "/token").read().strip(); self.state = None
    def http(self, method, path, body=None):
        self.calls += 1
        r = urllib.request.Request(self.base + path, None if body is None else json.dumps(body).encode(), {"content-type": "application/json", "authorization": "Bearer " + self.token}, method=method)
        try:
            with urllib.request.urlopen(r, context=self.ctx, timeout=60) as f: return json.load(f)
        except urllib.error.HTTPError as e:
            b = e.read().decode()
            try: d = json.loads(b)
            except ValueError: raise RuntimeError(f"{e.code} {b[:300]}")
            raise Refused(f'{e.code} {d["error"]["code"]}: {d["error"]["message"]}')
    def roots(self, path="/accessibility/roots?include_transient=true"): return self.http("GET", path)["data"]["roots"]
    def pick(self):
        rs = [r for r in self.roots() if "visual_observe" in r["capabilities"]]
        if self.kind == "window": rs = [r for r in rs if r["kind"] in ("window", "dialog") and r["focused"]]
        else: rs = [r for r in rs if r["kind"] == self.kind]
        if not rs: raise Refused("no " + self.kind + " root")
        return rs[0]["root_id"]
    def observe(self):
        self.root = self.pick(); self.shot = self.http("GET", "/screenshot/?root_id=" + self.root)["data"]["state"]
        self.state = self.shot["header"]["state_id"]; return self.shot
    def act(self, *actions):
        d = self.http("POST", "/actions", {"state_id": self.state, "actions": list(actions)})["data"]; self.last = d
        self.state = d.get("final_successor_state_id") or self.state
        for r in d["results"]:
            if r["execution"]["status"] != "dispatched": raise Refused(f'{r["execution"]["status"]}: {json.dumps(r.get("error"))[:300]}')
        return d
    @staticmethod
    def at(x, y): return {"point": {"space": "desktop_px", "x": x, "y": y}}
    def click(self, x, y): self.act({"action": "click", "target": self.at(x, y)})
    def type(self, text): self.act({"action": "type_text", "target": {"focused": True}, "text": text})
    def key(self, *k): self.act({"action": "key_press", "target": {"focused": True}, "key": k[0]} if len(k) == 1 else {"action": "hotkey", "target": {"focused": True}, "keys": list(k)})
    def drag(self, a, b): self.act({"action": "drag", "from": self.at(*a), "to": self.at(*b), "duration_ms": 300})
    def scroll(self, x, y, amount): self.act({"action": "scroll", "target": self.at(x, y), "direction": "down", "amount": amount})
