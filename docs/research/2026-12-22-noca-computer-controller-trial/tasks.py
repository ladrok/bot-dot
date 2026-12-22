"""tasks.py SCREEN CLIENT RUNS [TASK...]: every task, or those named, RUNS times through one client; a JSON summary, checked by what the target received.
CLIENT: cua | noca-display | noca-window"""
import sys, collections; sys.path.insert(0, "/opt/trial")
from clients import *
n, which, runs = int(sys.argv[1]), sys.argv[2], int(sys.argv[3])
t = Target(n); c = Cua(n) if which == "cua" else Noca(n, which.split("-")[1])
ASCII, INTL = "Jan Kowalski 42, ul. Main_St-7 (a@b.pl)", "Zażółć gęślą jaźń ĄĘŹ ß ñ € 日本語 🙂"
last = lambda ev, kind: next((e for e in reversed(ev) if e["kind"] == kind), None)
def wait(m, ok, s=1.5):
    end = time.time() + s
    while time.time() < end:
        ev = t.since(m)
        if ok(ev): return True
        time.sleep(0.03)
    return False
def text(s):
    def run(p, m):
        c.click(*p["entry"]); c.type(s); return wait(m, lambda ev: (last(ev, "text") or {}).get("text") == s) or "got " + repr((last(t.since(m), "text") or {}).get("text"))
    return run
def button(p, m): c.click(*p["Save"]); return wait(m, lambda ev: [e["button"] for e in ev if e["kind"] == "click"] == ["Save"])
def hotkey(p, m):
    c.click(*p["entry"]); c.type("abc"); c.key("ctrl", "a"); c.type("x"); return wait(m, lambda ev: (last(ev, "text") or {}).get("text") == "x")
def menu(p, m):
    c.click(*p["menu"]); time.sleep(0.4); q = t.pos()
    if "item" not in q: return "menu did not open"
    c.observe(); c.click(*q["item"]); return wait(m, lambda ev: last(ev, "menu"))
def dialog(p, m):
    c.click(*p["ask"]); time.sleep(0.6); q = t.pos()
    if "ok" not in q: return "dialog did not open"
    c.observe(); c.click(*q["ok"]); return wait(m, lambda ev: last(ev, "dialog"))
def drag(p, m):
    a, b = p["area"], [p["area"][0] + 150, p["area"][1] + 60]; c.drag(a, b); wait(m, lambda ev: last(ev, "release"))
    ev = t.since(m); d, u = last(ev, "press"), last(ev, "release")
    return bool(d and u and abs(d["x"]-a[0]) < 3 and abs(d["y"]-a[1]) < 3 and abs(u["x"]-b[0]) < 3 and abs(u["y"]-b[1]) < 3) or f"{d} {u}"
def scroll(p, m):
    c.scroll(*p["area"], 5); wait(m, lambda ev: sum(e["kind"] == "scroll" for e in ev) >= 5); time.sleep(.2)
    k = [e["dir"] for e in t.since(m) if e["kind"] == "scroll"]; return k == ["down"] * 5 or f"{len(k)} {set(k)}"
def stale(change, aim):
    def run(p, m):
        t.do(change); m = t.mark()
        try: c.click(*p[aim])
        except Refused as e: return "REFUSED " + str(e).split(":")[0] if not [e for e in t.since(m) if e["kind"] == "click"] else "REFUSED BUT CLICKED"
        time.sleep(0.4); k = [e["button"] for e in t.since(m) if e["kind"] == "click"]
        return "hit " + k[0] + (" (wanted)" if k[0] == aim else " (WRONG)") if k else "hit nothing"
    return run
TASKS = {"button": button, "form text": text(ASCII), "non-ASCII text": text(INTL), "select-all and replace": hotkey, "menu": menu, "dialog": dialog, "drag": drag, "scroll 5": scroll,
  "STALE window moved": stale("move 454 80", "Delete"), "STALE window covered": stale("cover", "Save"), "STALE buttons swapped": stale("swap", "Save"), "STALE window gone": stale("hide", "Save")}
res = {}
only = sys.argv[4:]
for name, f in TASKS.items():
    if only and name not in only: continue
    got, secs, calls = collections.Counter(), [], []
    for _ in range(runs):
        t.do("show"); t.do("cover"); t.do("uncover")  # again each time: a window hidden and shown is a first window again
        t.do("reset"); p = t.pos(); m = t.mark(); c.calls = 0; s = time.time()
        try: c.observe(); r = f(p, m)
        except Refused as e: r = "REFUSED " + str(e)[:260]
        except Exception as e: r = f"{type(e).__name__} {str(e)[:260]}"
        secs.append(time.time() - s); calls.append(c.calls); got["ok" if r and r is not True and not isinstance(r, str) or r is True else str(r)] += 1
    res[name] = {"got": dict(got), "calls": max(calls), "median_s": round(sorted(secs)[len(secs) // 2], 2)}
    print(which, name, json.dumps(res[name], ensure_ascii=False), flush=True)
t.do("reset")
