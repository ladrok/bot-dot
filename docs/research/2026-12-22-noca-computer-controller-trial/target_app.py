"""The trial's target: a GTK window that logs every input it receives, and moves or changes on command.

Usage: target_app.py LOGFILE CONTROL_FIFO. One JSON object a line in LOGFILE; one command a line into the FIFO:
layout | reset | move X Y | cover | uncover | swap | hide | show
"""
import json, os, sys, threading, time
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk, Gdk, GLib

LOG, FIFO = sys.argv[1], sys.argv[2]
out = open(LOG, "a", buffering=1)
def log(kind, **kw): out.write(json.dumps({"t": time.time(), "kind": kind, **kw}, ensure_ascii=False) + "\n")

win = Gtk.Window(title="Trial target"); win.set_default_size(700, 480); win.connect("destroy", Gtk.main_quit)
box = Gtk.VBox(spacing=8); win.add(box)
bar = Gtk.MenuBar(); top = Gtk.MenuItem(label="Actions"); menu = Gtk.Menu(); top.set_submenu(menu)
item = Gtk.MenuItem(label="Menu choice"); item.connect("activate", lambda *_: log("menu")); menu.append(item)
bar.append(top); box.pack_start(bar, False, False, 0)
entry = Gtk.Entry(); entry.get_accessible().set_name("Name field")
entry.connect("changed", lambda e: log("text", text=e.get_text())); box.pack_start(entry, False, False, 0)
row = Gtk.Box(spacing=8, homogeneous=True); box.pack_start(row, False, False, 0)
buttons = {}
for name in ("Save", "Delete"):
    b = Gtk.Button(label=name); b.connect("clicked", lambda b: log("click", button=b.get_label())); row.pack_start(b, True, True, 0); buttons[name] = b
def dialog(*_):
    d = Gtk.MessageDialog(transient_for=win, buttons=Gtk.ButtonsType.OK, text="Trial dialog"); state["dialog"] = d
    d.connect("response", lambda d, r: (log("dialog", response=int(r)), d.destroy(), state.pop("dialog", None))); d.show_all()
state = {}
ask = Gtk.Button(label="Ask"); ask.connect("clicked", dialog); box.pack_start(ask, False, False, 0)
area = Gtk.EventBox(); area.set_size_request(-1, 200); box.pack_start(area, True, True, 0)
area.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.BUTTON_RELEASE_MASK | Gdk.EventMask.SCROLL_MASK | Gdk.EventMask.POINTER_MOTION_MASK)
area.connect("button-press-event", lambda w, e: log("press", x=e.x_root, y=e.y_root, b=e.button))
area.connect("button-release-event", lambda w, e: log("release", x=e.x_root, y=e.y_root, b=e.button))
area.connect("scroll-event", lambda w, e: log("scroll", dir=e.direction.value_nick))
cover = Gtk.Window(title="Trial cover"); cover.set_default_size(720, 520); cover.set_transient_for(None)
cb = Gtk.Button(label="Cover"); cb.connect("clicked", lambda *_: log("click", button="Cover")); cover.add(cb)
cover.connect("delete-event", lambda w, e: (w.hide(), True)[1])

def centre(w):
    top_ = w.get_toplevel(); ox, oy = top_.get_window().get_origin()[1:]
    x, y = w.translate_coordinates(top_, w.get_allocated_width() // 2, w.get_allocated_height() // 2); return [ox + x, oy + y]
def layout():
    d = state.get("dialog")
    pos = {"entry": centre(entry), "Save": centre(buttons["Save"]), "Delete": centre(buttons["Delete"]), "ask": centre(ask), "area": centre(area), "menu": centre(top)}
    if menu.get_mapped(): pos["item"] = centre(item)
    if d and d.get_mapped(): pos["ok"] = centre(d.get_widget_for_response(Gtk.ResponseType.OK))
    log("layout", pos=pos, active=win.is_active())
def do(line):
    c, *a = line.split()
    if c == "layout": layout()
    elif c == "reset":
        cover.hide(); menu.popdown(); d = state.pop("dialog", None)
        if d: d.destroy()
        row.reorder_child(buttons["Save"], 0); entry.set_text(""); win.show_all(); win.move(100, 80); win.present(); entry.grab_focus()
    elif c == "move": win.move(int(a[0]), int(a[1]))
    elif c == "cover": cover.show_all(); cover.move(95, 60); cover.present()
    elif c == "uncover": cover.hide()
    elif c == "swap": row.reorder_child(buttons["Delete"], 0)
    elif c == "hide": win.hide()
    elif c == "show": win.show_all(); win.present()
    log("done", cmd=line)
def listen():
    while True:
        with open(FIFO) as f:
            for line in f:
                if line.strip(): GLib.idle_add(do, line.strip())
if not os.path.exists(FIFO): os.mkfifo(FIFO)
threading.Thread(target=listen, daemon=True).start()
win.show_all(); win.move(100, 80); log("up"); Gtk.main()
