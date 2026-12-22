"""Runs deploy/desktop/botdot-type-text (argv[1]) on a stand-in for a screen: python-xlib's calls, a keyboard, and a window
that reads a key as those of the bots' screens do, from its first two levels only. argv[2] is JSON: text, keys (keycode ->
keysyms, over a US keyboard's), spare (how many keys are empty), and focus "none", held (keycodes down), caps,
meddle (someone else changes a lent key while it types), pings (false: the window takes none), frozen (it answers none) or
dialog (another window comes to the front after that many keys), or times (adds "relent", the shortest wait before a key was lent anew). Prints {"said", "window",
"left" (its text's file), "lent" (a key it did not give back), "caps"}."""
import contextlib, io, json, os, runpy, sys, tempfile, time, types

script, ask = sys.argv[1], json.loads(sys.argv[2])
SHIFT, CAPS, CTRL, MANAGER, WINDOW = 50, 66, 37, 900, 901
US = {24: "qQ", 25: "wW", 26: "eE", 27: "rR", 38: "aA", 39: "sS", 54: "cC", 57: "nN", 40: "dD", 56: "bB", 10: "1!", 11: "2@", 14: "5%", 47: ";:", 65: "  "}
keys = {code: [0] * 4 for code in range(8, 256)}
keys.update({code: [ord(a), ord(b) if b != a else 0, 0, 0] for code, (a, b) in US.items()})
keys.update({36: [0xFF0D, 0, 0, 0], 23: [0xFF09, 0, 0, 0], SHIFT: [0xFFE1, 0, 0, 0], CTRL: [0xFFE3, 0, 0, 0], CAPS: [0xFFE5, 0, 0, 0]})
empty = [code for code, row in keys.items() if not any(row)]
for code in empty[: len(empty) - ask.get("spare", 19)]:
    keys[code] = [0x1008FF11, 0, 0, 0]  # a media key
keys.update({int(code): row for code, row in ask.get("keys", {}).items()})
down, window, events, state = set(ask.get("held", [])), [], [], {"caps": ask.get("caps", False), "pressed": 0}

relent = []  # how long after the last key each lent key was lent anew
clock = [0.0]  # waiting takes no time here
time.sleep = lambda seconds: clock.__setitem__(0, clock[0] + seconds)
time.monotonic = lambda: clock[0]
def front(): return WINDOW + 1 if state["pressed"] >= ask.get("dialog", 1e9) else WINDOW

def fake_input(d, kind, code):
    if kind == 3:
        return down.discard(code)
    down.add(code)
    if code == CAPS:
        state["caps"] = not state["caps"]
    if code in (SHIFT, CTRL, CAPS):
        return
    state["pressed"] += 1
    state["last"] = clock[0]
    if CTRL in down:
        return window.append("<shortcut>")
    row = keys[code]
    sym = row[1 if SHIFT in down and row[1] else 0]
    char = {0xFF0D: "\n", 0xFF09: "\t"}.get(sym) or chr(sym - 0x01000000 if sym > 0x01000000 else sym)
    window.append(char.swapcase() if state["caps"] else char)
    if ask.get("meddle") and state["pressed"] == 2:
        keys[code] = [0x20AC, 0, 0, 0]

NS = types.SimpleNamespace
class Window:
    def __init__(self, id): self.id = id
    def get_wm_protocols(self): return ["_NET_WM_PING"] if ask.get("pings", True) else []
    def send_event(self, e): ask.get("frozen") or events.append(NS(type=33, client_type=e.client_type, data=e.data))
class Root:
    def change_attributes(self, **kw): pass
    def query_pointer(self): return NS(mask=2 if state["caps"] else 0)
    def get_full_property(self, atom, kind): return NS(value=[MANAGER if atom == "_NET_SUPPORTING_WM_CHECK" else front()])
class Display:
    display = NS(info=NS(min_keycode=8, max_keycode=255))
    def screen(self): return NS(root=Root())
    def intern_atom(self, name): return name
    def get_modifier_mapping(self): return [[SHIFT, 0], [CAPS, 0], [CTRL, 0]] + [[0, 0]] * 5
    def get_keyboard_mapping(self, first, count): return [list(keys[first + i]) for i in range(count)]
    def change_keyboard_mapping(self, code, rows):
        if any(keys[code]) and any(rows[0]): relent.append(clock[0] - state.get("last", 0))
        keys[code] = (list(rows[0]) + [0] * 4)[:4]
    def query_keymap(self): return [sum(1 << b for b in range(8) if i * 8 + b in down) for i in range(32)]
    def get_input_focus(self): return NS(focus=Window(MANAGER if ask.get("focus") == "none" else WINDOW))
    def create_resource_object(self, kind, id): return Window(id)
    def pending_events(self): return len(events)
    def next_event(self): return events.pop(0)
    def sync(self): pass

def module(name, **has):
    sys.modules[name] = types.ModuleType(name)
    sys.modules[name].__dict__.update(has)
X = NS(NONE=0, NoSymbol=0, KeyPress=2, KeyRelease=3, ClientMessage=33, LockMask=2, ShiftMapIndex=0, LockMapIndex=1, SubstructureNotifyMask=1, AnyPropertyType=0)
module("Xlib", X=X, display=NS(Display=Display), error=NS(XError=type("XError", (Exception,), {})))
module("Xlib.ext", xtest=NS(fake_input=fake_input))
module("Xlib.protocol", event=NS(ClientMessage=lambda **kw: NS(**kw)))

path = tempfile.mktemp()
with open(path, "w", encoding="utf-8", newline="") as f:
    f.write(ask["text"])
sys.argv = ["botdot-type-text", path]
out = io.StringIO()
with contextlib.redirect_stdout(out):
    runpy.run_path(script, run_name="__main__")
print(json.dumps({"said": json.loads(out.getvalue()), "window": "".join(window), "left": os.path.exists(path), "lent": any(row[0] and row[0] == row[1] for code, row in keys.items() if code > 94 or code == 8), "caps": state["caps"], **({"relent": min(relent)} if ask.get("times") and relent else {})}))
