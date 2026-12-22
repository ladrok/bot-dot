import sys, subprocess; sys.path.insert(0, "/opt/trial")
from clients import *
env = {**os.environ, "DISPLAY": ":4"}
r = subprocess.run(["camoufox-browser", "http://127.0.0.1:9999/page.html"], env=env, capture_output=True, text=True, timeout=60); time.sleep(4)
print(subprocess.run("xprop -root _NET_CLIENT_LIST_STACKING _NET_CLIENT_LIST; xdotool search --name Camoufox", shell=True, env=env, capture_output=True, text=True).stdout)
for kind in ("window", "display"):
    c = Noca(4, kind)
    try: c.observe(); c.type("Kraków €"); print("camoufox alone,", kind, "view: typed")
    except Refused as e: print("camoufox alone,", kind, "view:", str(e)[:170])
c = Noca(4); print([(r["kind"], r.get("title"), r["capabilities"][0]) for r in c.roots() if r["kind"] not in ("desktop", "display")])
