"""latency.py SCREEN cua|noca-window|noca-display: how long the server itself takes, 30 of each, on a screen with one window."""
import sys, statistics as st; sys.path.insert(0, "/opt/trial")
from clients import *
n, which = int(sys.argv[1]), sys.argv[2]; t = Target(n); c = Cua(n) if which == "cua" else Noca(n, which.split("-")[1])
t.do("cover"); t.do("uncover"); t.do("reset"); p = t.pos()
def timed(f, k=30):
    r = []
    for _ in range(k): s = time.perf_counter(); f(); r.append((time.perf_counter() - s) * 1000)
    r.sort(); return f"median {st.median(r):.0f} ms, p90 {r[int(k*.9)]:.0f} ms"
def click(): c.click(*p["area"])
def seen_click():
    if which == "cua": c.click(*p["area"]); c.observe()
    else: c.click(*p["area"])
if which != "cua": c.observe()
print(which, "look:", timed(c.observe)); print(which, "click:", timed(click)); print(which, "click, with the picture after it:", timed(seen_click))
def ty(): c.click(*p["entry"]); s = time.perf_counter(); c.type("Hello world, 40 characters of plain text"); r2.append((time.perf_counter() - s) * 1000)
r2 = []; [ty() for _ in range(10)]; print(which, f"type 40 characters: median {st.median(r2):.0f} ms")
