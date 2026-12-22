"""typed.py SCREEN CLIENT RUNS: what arrives when a text is typed, 0.6 s after the click, as botdot waits (SETTLE_MS)."""
import sys, collections; sys.path.insert(0, "/opt/trial")
from clients import *
n, which, runs = int(sys.argv[1]), sys.argv[2], int(sys.argv[3]); t = Target(n); c = Cua(n) if which == "cua" else Noca(n)
t.do("cover"); t.do("uncover")
for s in ("Zażółć gęślą jaźń", "Größe straße", "Cena: 25 €", "ñandú", "naïve café", "日本語", "Привет", "a€b→c", "🙂", "Hello, World!"):
    got = collections.Counter()
    for _ in range(runs):
        t.do("reset", 0.15); p = t.pos(); c.observe(); c.click(*p["entry"]); time.sleep(0.6); c.type(s); time.sleep(0.5)
        got[t.do("layout", 0) and next((e["text"] for e in reversed(t.since(0)) if e["kind"] == "text"), None)] += 1
    print(which, "ok " if got[s] == runs else "BAD", f"{got[s]}/{runs}", repr(s), {k: v for k, v in got.items() if k != s} or "", flush=True)
