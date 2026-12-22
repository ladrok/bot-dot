import sys, subprocess; sys.path.insert(0, "/opt/trial")
from clients import *
def snap(c, root_id, view="actionable"): return c.http("POST", "/accessibility/snapshot", {"scope": {"type": "root", "root_id": root_id}, "view": view, "retain": True, "max_nodes": 1000, "max_depth": 25})["data"]["state"]
def find(c, sid, q): return [m["node"] for m in c.http("POST", "/accessibility/search", {"state_id": sid, "query": q, "limit": 50})["data"]["matches"]]
def say(*a): print(*a, flush=True)
def semantic():
    t = Target(3); c = Noca(3); t.do("cover"); t.do("uncover"); t.do("reset", .8)
    r = [r for r in c.roots() if r["kind"] == "window" and "semantic_observe" in r["capabilities"] and r.get("title") == "Trial target"][0]["root_id"]
    s = time.time(); st = snap(c, r); sid = st["header"]["state_id"]; say("GTK semantic snapshot ms", round((time.time()-s)*1000), "bytes", len(json.dumps(st)))
    say("GTK nodes for Save", [(x["name"], x["role"], x["actions"]) for x in find(c, sid, "Save")])
    ref = find(c, sid, "Save")[0]["ref"]; t.do("swap"); m = t.mark(); c.state = sid
    try: c.act({"action": "press", "target": {"ref": ref}}); res = "pressed"
    except Refused as e: res = str(e)[:200]
    time.sleep(.4); say("semantic press on Save after the buttons swapped:", res, [e["button"] for e in t.since(m) if e["kind"] == "click"])
    st = snap(c, r); sid = c.state = st["header"]["state_id"]; e = [x for x in find(c, sid, "Name field")]; say("field", [(x["name"], x["role"], x["actions"]) for x in e])
    if e: c.act({"action": "set_text", "target": {"ref": e[0]["ref"]}, "text": "Zażółć € 日本語"}); time.sleep(.3); say("semantic set_text ->", [x["text"] for x in t.since(0) if x["kind"] == "text"][-1])
def app():
    """An XFCE program (Thunar) by accessibility, on screen 3."""
    p = subprocess.Popen(["thunar", "/workspace"], env={**os.environ, "DISPLAY": ":3", "XAUTHORITY": "/home/box/.Xauthority", "DBUS_SESSION_BUS_ADDRESS": open("/opt/trial/noca-3/bus").read().strip()}); time.sleep(6)
    c = Noca(3); rs = [r for r in c.roots() if r["kind"] == "window" and "semantic_observe" in r["capabilities"] and "unar" in (r.get("title") or "") + (r.get("app_name") or "")]
    say("thunar windows by accessibility", [r.get("title") for r in rs])
    if rs: st = snap(c, rs[0]["root_id"]); say("things found for 'Home'", [(x["role"], x["actions"]) for x in find(c, st["header"]["state_id"], "Home")][:4])
    p.terminate()
def who():
    """Which programs the accessibility tree of screen 4, Camoufox's, holds."""
    c = Noca(4)
    for r in c.roots():
        if "semantic_observe" in r["capabilities"]: say(r["kind"], r.get("title"), r.get("bounds"), "pid", r.get("pid"), open(f"/proc/{r['pid']}/comm").read().strip() if r.get("pid") else "")
    say("firefox/camoufox processes", subprocess.run("ps -eo pid,user,comm | grep -iE 'fox' | head -3", shell=True, capture_output=True, text=True).stdout)
def expiry():
    t = Target(3); c = Noca(3); t.do("reset"); p = t.pos(); c.observe(); time.sleep(31); m = t.mark()
    try: c.click(*p["Save"]); say("click 31 s after looking: accepted")
    except Refused as e: say("click 31 s after looking:", str(e)[:200], [e["button"] for e in t.since(m) if e["kind"] == "click"])
def across():
    a, b = Noca(3), Noca(4); b.observe(); sid = b.state; a.state = sid
    try: a.click(300, 300); say("screen 4's state on screen 3: ACCEPTED")
    except Refused as e: say("screen 4's state on screen 3:", str(e)[:120])
    tok = a.token; a.token = b.token
    try: a.roots(); say("screen 4's token on screen 3: ACCEPTED")
    except Refused as e: say("screen 4's token on screen 3:", str(e)[:120])
    a.token = tok; say("titles screen 3 sees", sorted({r.get("title") or "" for r in a.roots()}))
which = sys.argv[1]; globals()[which]()
