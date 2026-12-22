"""first.py SCREEN: what NOCA sees of a lone window, without and with a second one kept open."""
import sys, subprocess; sys.path.insert(0, "/opt/trial")
from clients import *
n = int(sys.argv[1]); t = Target(n)  # a screen where no window but the target has been opened
def check(label):
    t.do("reset", 1); p = t.pos(); c = Noca(n)
    w = sum(r["kind"] == "window" and "visual_observe" in r["capabilities"] for r in c.roots())
    c.observe(); c.click(*p["entry"])
    try: c.type("abc"); r = "typed"
    except Refused as e: r = "type refused"
    print(label, "| visual windows:", w, "|", r, flush=True)
check("first window on the screen"); t.do("hide", 1); t.do("show", 1); check("closed and opened again")
k = subprocess.Popen(["python3", "-c", "import gi;gi.require_version('Gtk','3.0');from gi.repository import Gtk;w=Gtk.Window(title='keeper');w.set_default_size(1,1);w.set_accept_focus(False);w.set_skip_taskbar_hint(True);w.show();w.move(1279,799);Gtk.main()"], env={**os.environ, "DISPLAY": f":{n}", "XAUTHORITY": "/home/box/.Xauthority"})
time.sleep(2); check("with a keeper window"); t.do("hide", 1); t.do("show", 1); check("keeper, closed and opened again"); k.kill()
