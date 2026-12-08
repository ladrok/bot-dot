# What a connector would carry (draft of point 6 of #2115)

A draft, written before the trial has run, from what `trial.sh`, `machine.sh`, `probe.py` and `viewer.cjs` use. The findings file
corrects it with what the run showed. The product's channel would be a small connector on the machine that dials out to the
front door; the trial's channel is ssh, and each ssh call below is the connector's call in a coarser form. File and line
numbers are of the checkout this was written in (`origin/main` of 2026-12-08).

## The calls

Seven calls carry everything the trial did. All but the last are one request and one answer; the last is a duplex pipe.

| # | Call | What the trial used | Carries | Answer |
| --- | --- | --- | --- | --- |
| 1 | **run**: a command with stdin and an environment | `as_box` in `machine.sh`: `sudo -u box env HOME TZ DISPLAY … timeout -k 15 N python3 -I botdot-run [--run <id>] -- sh -c <folder script> sh /workspace/<bot> <command>`; `as_box_secret` for a secret | the argv; the user (`box`, `browser` or root); the working folder; the environment, secrets included, which reaches the process through the connector and never a command line; stdin bytes; a time limit; the id of the run; a memory limit | exit code, stdout, stderr, whether the time ran out; at most 2 MB of output (`RUN_MAX_BUFFER`) |
| 2 | **start detached**: a program that keeps running after the call | `start_program`: `setsid -f sudo -u box … botdot-run --keep --screen <n> -- sh -c … <command>` | as the run, with no stdin and the screen's number | that it started |
| 3 | **end a run** | `end_run`: `pkill -f 'botdot-run --run <id>( \|$)'` as root | the run's id | nothing |
| 4 | **put a file** | `put_upload` (`PUT_UPLOAD_STREAM`: the bytes on stdin, whole or not at all, the size checked) | a path, a mode, the bytes | ok, or the exit code |
| 5 | **get a file** | `read_file` (`head -c` 1 MB); `lib/computers.js` `bringOut` reads up to 25 MB | a path | the bytes |
| 6 | **a request to a loopback port** | `probe.py cmd/shot/status` (computer-server's `/cmd`, `/status` on `8100+n`), and `bridge` (the Camoufox bridge: a command as `browser` with the JSON on stdin and a unix socket) | the port or the socket, the path, a body | the body of the answer |
| 7 | **a byte stream to a loopback port** | `ssh -W 127.0.0.1:<6100+n> host` under `viewer.cjs`: the viewer's WebSocket to the screen's websockify | the port; then bytes both ways until either end closes | the bytes |

Calls 4 and 5 are call 1 with a fixed command, and call 6 is call 1 or call 7 with one: botdot's server sends `botdot-run`, `botdot-type-secret` and every fixed
script with each call today (`lib/computers.js` `REAPER`, `TYPE_SECRET`, `PUT_UPLOAD_STREAM`), so the connector need not know
any of them. What it must give is **call 1 done well**: stdin and a closing of it, the environment by name and value, output cut
at a limit, a time limit that ends the whole tree (what `botdot-run` does as subreaper, ADR 089), the user to run as, and the
run's id. Call 7 must carry a half-closed end (`PIPE_IN_COMPUTER` shuts its write side when its input ends).

Also on the connector's side, not a call of the trial's: say it is there (version, kit version), be told to put the kit and
its files in place (`sendKit` and `putKit` of `lib/boat.js` do this for boat.dev: the files by the file API, the script run
detached, its state read back as `kit-version` or `kit-failed`), and say it has gone. How a connector authenticates, reconnects,
queues a call while it is away, and bounds a stream's memory is for its own ticket: the trial settles none of it.

What the machine needs that is not a call: system `python3` (the reaper, the helper and `probe.py` are Python); `sudo` for the
user the connector runs as; `systemd` (for `systemd-tmpfiles` and for what the bots' own services do).

## What a third place implements in the facade

`lib/computer-screens.js` `facade()` (line 72) is what botdot calls the computer through (`B.computers`, `lib/bots.js:42`). It
already has two places: `lib/computers.js` (the account's computer) and, behind `onBoat(botId)`, `lib/boat.js` (a bot with
`computer: 'boat'`). A third place is a third object with the names of `lib/boat.js`'s export (line 1264), and a test in the
facade that picks it for a bot. The branches:

| Facade | Line | What an own machine does |
| --- | --- | --- |
| `kindOf(botId)` and `onBoat` | 72 to 77, 104 | A third value of a bot's `computer`, and `onBoat` becomes "which place"; the branches below then choose among three. |
| `ON_SCREEN` (`request`, `typeSecret`, `browserTool`, `startProgram`), the loop | 48, 104 | `request`: call 6 to computer-server on `8100+n`. `browserTool` and `typeSecret`: call 1 as `browser` with the payload on stdin (`helperAsk`, `lib/computers.js:911`; `machine.sh`/`probe.py bridge`). `startProgram`: call 2. Each starts the bot's screen first. |
| `OFF_SCREEN` (`runWithLogin`, `runWithSshKey`, `runWithFile`, `placeFile`, `removePlacedFile`, `runShell`, `readFile`, `writeFile`, `bringOut`, `listUploads`, `putUpload`, `putFile`, `packFolder`, `unpackFolder`), the loop | 50, 112 | Call 1 for the commands (`runAsBot`, `lib/computers.js:1180`, `execAsBot` 1186), with the secret in the environment only (`runWithLogin` 1016); calls 4 and 5 for the files (1031 to 1100); `runWithSshKey` (1232, an `ssh-agent` and `botdot-ssh-add`) and `runWithFile` (1283, a folder of box's, the file, the command, the removal) are call 1 three or four times, as `lib/computers.js` does them. `placeFile` and `removePlacedFile` (1321, 1330) are call 4, as on the account's computer: an own machine, unlike boat.dev, may keep them (`NO_PLACED_FILE` is boat's refusal). |
| `BOAT_CALLS` and `fellBack` | 62, 112 to 135 | Does not apply the same way: an own machine that is away has no other computer to stand in, and a secret never goes elsewhere (`NO_MACHINE`). The facade answers that the machine is away. |
| `setProxy` | 140 | Call 1 as `browser` with `{op: 'proxy', …}`, as `lib/computers.js:927`; the bridge keeps it. |
| `endRun` | 150 | Call 3. |
| `ensureMachine`, `ensure` | 155, 194 | "The connector is there, the kit is current, the bot's screen is up": the screen's start is `startScreen` (`lib/computers.js:332`), which `machine.sh` `screen_start` is the shape of (call 1 to start the supervisor detached, call 6 `/status` until it answers, call 1 `xset`, call 2 for the bridge). |
| `moveFiles` | 169 | A bot's folder copied to or from the machine: `sides` of `lib/bots.js:47` gets a third side; the steps are call 1 with the fixed scripts (`MOVE_SCRIPTS`, `lib/computers.js:1113`, and the pieces of 3 MB). |
| `screenPipe` | 173 | Call 7 to `6100+n`. It returns a child process with stdin and stdout; a connector's stream would be given the same two ends. |
| `holdScreen` / `releaseScreen` | 184 | One run at a time on a screen: the key of an own machine's bot is its own, as the account's computer's is (`screen:<bot>`), unless the screens share a browser. |
| `restIdle`, `restScreen`, `freeScreen` | 197; `lib/computers.js` 642, 637 | A screen unused for a time ends (`STOP_SCREEN`, copied in `machine.sh` `stop_screen`): a screen costs memory (the numbers say how much). `freeScreen` also removes the browser profile. |
| `screenState`, `stateNow` | 215, 96 | "On", "off" (the machine is there, the bot's screen is not up), or "away". The viewer's note (`serveScreen`) says the same words. |
| `logs`, `usage` | 213, 221 | `logs`: the supervisor's log of the screen, by call 1. `usage`: `probe.py measure` is the shape (`lib/computers.js:831`); the sweep of orphans (`sweep`, 983) is the same. |
| `restartAll`, `updateAll`, `resetAll` | 209 | An own machine has no container to remake: "update" is the kit run again, "reset" is the owner's to do on their machine (the findings say what the owner is told). |

Outside the facade, two places of `server.js` choose by the bot's place: `serveScreen` (line 1085: the state of the screen
before the page is served) and `screenSocket` (line 1245: the `boat` branch carries the WebSocket to boat.dev's address; the
account's computer branch writes the upgrade into `screenPipe`'s child, which is what `viewer.cjs` does through ssh). An own
machine takes the second shape, with call 7. `lib/bots.js:6569` (`boatScreen`, `boatStream`) is the owner-side hook of boat's stream and
is not needed.

## What the trial adds to this, to be filled in from the run

- Which of the seven calls the bots' tools could not do through ssh and a connector would have to do differently.
- What `botdot-run` needs of the machine (a subreaper's behaviour under systemd's user session) and whether the connector's own process tree changes it.
- The size of a screenshot (`shot` is 1280×800) and of a snapshot as carried by call 6, and how long a call takes through ssh: the connector's budget.
- What the kit must say to the connector when it is done, and how a failed kit is shown to the owner (`kit-failed`).
