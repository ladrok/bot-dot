"""slow.py SCREEN: cua typing the texts it got wrong, one character a call, with a pause between."""
import sys; sys.path.insert(0, "/opt/trial")
from clients import *
n = int(sys.argv[1]); t = Target(n); c = Cua(n)
for pause in (0, 0.05, 0.2):
    for s in ("Cena: 25 €", "ñandú", "日本語", "a€b→c"):
        got = []
        for _ in range(3):
            t.do("reset", .15); c.click(*t.pos()["entry"]); time.sleep(0.6)
            for ch in s: c.type(ch); time.sleep(pause)
            time.sleep(.4); got.append(next(e["text"] for e in reversed(t.since(0)) if e["kind"] == "text"))
        print(f"pause {pause}", repr(s), f"{got.count(s)}/3", [g for g in got if g != s][:1] or "", flush=True)
