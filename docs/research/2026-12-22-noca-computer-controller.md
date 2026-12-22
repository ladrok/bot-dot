# NOCA's computer controller in place of cua's computer-server

Findings of the trial ticket [#2531](https://github.com/ladrok/bot-dot/issues/2531): is the computer controller of
[NVIDIA/NOCA](https://github.com/NVIDIA/NOCA) v0.0.1 a better way for bots to see and use their screen than `cua-computer-server`
0.3.46, which `deploy/desktop/Dockerfile` pins? Run on 2026-12-22 on a throwaway VM. The scripts and raw results are in
[`2026-12-22-noca-computer-controller-trial/`](2026-12-22-noca-computer-controller-trial/README.md).

## Recommendation

**Do not replace cua's server. Borrow the idea of checking for a changed screen, in botdot's own screen tools.**

NOCA's controller runs under gVisor, and until it was restarted it typed every text correctly, which cua did not. But:

1. **It cannot type into a lone browser window**, a bot's most usual screen, unless a second window is kept open.
2. **Its stale check does not cover the way bots look.** With the whole screen as the picture, which is what botdot's `screenshot` gives,
   it hit the wrong thing exactly as cua did. With one window as the picture it refused when the window had moved, was covered or was gone, but not
   when the content inside it had changed.
3. **It sees nothing inside Camoufox** by accessibility, where bots do most of their work.
4. **After a restart it cannot type new characters the keyboard lacks**, seemingly until the screen itself is started again.
5. **It costs more:** about 360 MB a screen against 135 MB, on screens we cut from 406 to 184 MB on purpose
   ([#134](https://github.com/ladrok/bot-dot/issues/134)).

## What was run

- An arm64 Ubuntu 24.04 VM with gVisor `20261102.0` (the release `install.sh` pins) and botdot's `runsc` flags.
- The published desktop image (`latest`, `sha256:ac277d3b…`), its screens started with the image's own configuration. The computer was made much as
  `lib/computers.js` makes one, without its volumes, limits, network and firewall.
- Both servers in the same computer. A test window logged each input it received, so a result is what arrived.
- No model took part: the same scripted steps went through both servers.

## Results

### Same tasks

| Task | cua | NOCA, one window | NOCA, whole screen |
| --- | --- | --- | --- |
| Click a button, fill in a field, select all and replace, menu, dialog, drag, scroll by 5 | 10/10 each, but one scroll of 4 for 5 (then 20/20) | 10/10 each | 10/10 each |
| Type `Zażółć gęślą jaźń ĄĘŹ ß ñ € 日本語 🙂` | **0/10** | 10/10 | 10/10 |

Each run opened and closed a second window first, which hides the lone-window problem below. NOCA needs one call more to look (it lists the
windows first), but an action returns the next picture's state. Opening a program was not compared: botdot does that with a command, and NOCA has none for it.

### The screen changed between looking and clicking

| What changed | cua | NOCA, one window | NOCA, whole screen |
| --- | --- | --- | --- |
| The window moved | wrong button, 10/10 | refused, 10/10 | wrong button, 10/10 |
| Another window covered it | clicked the other window, 10/10 | refused, 10/10 | clicked the other window, 10/10 |
| Save and Delete swapped places inside the window | clicked Delete, 10/10 | **clicked Delete, 10/10** | clicked Delete, 10/10 |
| The window was gone | hit nothing, 10/10 | refused, 10/10 | hit nothing, 10/10 |

- A picture also expires: a click 31 s after looking was refused (`state_expired`). The time is a setting (`VISUAL_STATE_TTL_MS`).
- By accessibility the GTK test did better than either: "press Save" pressed Save after the two had swapped, and setting a field's text worked.

### A lone window

`xfwm4` 4.18, our screens' window manager, leaves out `_NET_CLIENT_LIST_STACKING` when a screen goes from no window to one. NOCA lists windows from that
property alone. So with one window open it listed none, and refused to type even with the whole screen as its picture
(`visual_focus_precondition_failed`); clicks still worked. It was the same with Camoufox alone. The property is missing under runc too, so it is not gVisor.
A tiny second window kept open cured it, also after the first was closed and opened again.

### cua types some characters wrong, today

`type_text` through cua put wrong characters in the field, the same ones each time:

| Typed | Arrived (gVisor) | Arrived (runc) |
| --- | --- | --- |
| `Cena: 25 €` | `Cena: 25 ñ` | right |
| `ñandú` | `ñandö` | `€andú` |
| `日本語` | `日本本` | `日本本` |
| `a€b→c` | `añb→c` | right |

`Zażółć gęślą jaźń`, `Größe straße`, `naïve café`, `Привет`, `🙂` and plain English arrived right, 5/5 each, in both. The call reports success. One
character a call gave the same wrong ones, with up to 0.05 s between for all four texts and 0.2 s for the three tried, so it does not look like a matter of speed. What goes wrong seems to depend on what was typed before; the cause,
probably how pynput borrows keys for characters the keyboard lacks, was not looked into. The browser tools do not type this way and were not tested.

### NOCA after a restart

NOCA types a character the keyboard lacks by lending it a spare key, and the keys stay lent when it ends, though its code means to give them back: of a fresh screen's 19 spare
keys none was left after 24 Cyrillic letters, nor after an ordinary stop. On a fresh screen it typed 24 different Cyrillic letters. Stopped the ordinary
way and started again, it refused Greek; killed after that and started once more, it refused Japanese (`not_dispatched`, nothing typed). A kill on a fresh screen was not tried by itself. The mixed text of the first
table was refused 10/10 too on a screen whose controller had been restarted; the 10/10 there is from one that had not. It says so, where cua reports success. But a controller
that supervisord restarts could leave the bot unable to type a new Polish or Greek letter.

### Several screens, and what each can reach

One controller ran per bot screen, each with its own port, certificate and token. One refused another's token (401) and another's picture (404), and listed only its
own screen's windows. That keeps screens from being mixed up; it is no wall, as every bot is `box` with sudo ([ADR 035](../adr/035-the-account-has-one-computer-all-its-bots-work-on-with-sudo.md)).

### Accessibility

Ready on each screen, on the session bus that `botdot-xstartup` starts. The GTK window's tree came in 36 ms with names, roles and actions. Thunar, an XFCE program, showed its window and
buttons too. Camoufox did not appear: the only entries on its screen were the window manager's. It runs as another user (`browser`), without that session bus, which is the likely reason; a way around it was not tried.

### Cost

| | cua | NOCA |
| --- | --- | --- |
| Look at the whole screen | 21 ms | 39 ms |
| Click | 1 ms | 30 ms, with the next picture taken |
| Click and see the result | 22 ms | 29 ms |
| Memory a screen (resident, so shared pages count twice) | 135 MB | 358 MB in three processes |
| Processor when idle | 0.7% of a core | 2.2% of a core |
| Busy: looking as fast as it answers for 10 s (NOCA at one window, cua at the whole screen) | 135 MB, 21 ms of processor a look | 368 MB, 23 ms of processor a look |
| Start to ready | not measured alone | 2.9 s |
| On disk | 404 MB | 45 MB |

Times are medians of 30, measured inside the computer without botdot's own path to it. botdot waits 600 ms before its picture after an action, so none of these times would
be felt. cua's 404 MB would not all be saved: websockify, for the live view, runs from the same folder.

### Fit

- NOCA has an equivalent for each screen command `lib/computer-mcp.js` sends, but not for `run_command`. Tried here: `screenshot`, the left click, `drag_to`, `type_text`,
  `hotkey` and `scroll`. Only read: the other clicks, `move_cursor`, `press_key` and `get_screen_size`.
- HTTPS and a bearer token are required, so botdot would make and keep a certificate and a token for each screen.
- The screen lock ([ADR 133](../adr/133-a-screen-and-its-browser-are-one-runs-at-a-time.md)) and the card before an irreversible step
  ([ADR 107](../adr/107-an-irreversible-step-on-a-bots-computer-waits-for-a-card.md)) are enforced in botdot's route (`lib/routes/computers.js`), before the call goes to the
  computer (read, not tried). They would hold as long as botdot keeps its own command names there: the card's check goes by cua's (`INPUT` in `lib/irreversible-steps.js`),
  so NOCA's `click` or `key_press` sent straight through would pass it.

### Maturity

- One release, v0.0.1, of 2026-12-16; the first of its 109 commits is of 2026-07-21. Its README calls it an experimental toolkit for researchers.
- Its interface still moves: the changelog's unreleased part names two breaking changes, of where its files live and of the names of many settings.
- The packages have checksums and a signed manifest. The checksum was checked, the signature was not.
- The code is Apache-2.0. Its licence list for the controllers has LGPL and GPL parts (`mouseinfo`, `readline`), and marks many versions "UNRESOLVED". Shipping it
  in our image would need that settled first.

## Not covered

x86_64, which most botdot machines are; a machine on boat.dev or an own PC; a model doing the steps; a screen left on for days; XFCE programs other than Thunar; how often a screen really changes between a
bot's look and its click.

## Proposed follow-ups

1. **`type_text` puts wrong characters in the field** (a bug today, whatever is decided here): find the cause, and check with a window that logs what it receives.
2. **A click checks that the screen is still what the bot saw.** Before a click, botdot compares a small area around the point with the bot's last screenshot, and answers
   with a fresh one instead of clicking when it differs. That is a comparison of pictures, not NOCA's check of windows, and should catch
   all four cases above, the swapped buttons included; it was not tried. It needs care where things move by themselves
   (a video, a blinking cursor), and first a count of how often it would have fired.
