// The fixed scripts botdot runs in a computer as the bots' user (or root where it says so): the folder a command starts
// in, files read, written and listed, a folder packed or unpacked, an ssh-agent for one command, a Vault file for one
// command, a secret placed in a file. botdot sends each with the call, so a computer needs none of them installed.
// lib/computers.js runs them with `docker exec` on the account's computer, lib/own-pc-computer.js through the connector
// on an own PC (ADR 330): one text for both, so what a bot sees of a file or a command is the same on either.
const fs = require('fs');
const computerMove = require('./computer-move');
const path = require('path');

const BUILD_DIR = path.join(__dirname, '..', 'deploy', 'desktop');
// botdot's own copy of deploy/desktop/botdot-run around a command: what the command starts is reaped as it ends (#535).
const REAPER = fs.readFileSync(path.join(BUILD_DIR, 'botdot-run'), 'utf8');
// botdot's own copy of deploy/desktop/botdot-ssh-add, run as root with the key on its stdin (run_with_ssh_key).
const SSH_ADD = fs.readFileSync(path.join(BUILD_DIR, 'botdot-ssh-add'), 'utf8');

// A command of the bot's runs in its own folder, /workspace/<bot> (#105), made again if it is gone; `sh -c` then runs
// it as it always did. The folder is a convention: nothing stops a bot from reading another's.
// Each command first puts the bot's git identity where its GIT_CONFIG_SYSTEM says, when it changed (gitIdentity).
const IN_OWN_FOLDER = '[ -z "$BOTDOT_GIT" ] || [ "$(cat "$GIT_CONFIG_SYSTEM" 2>/dev/null)" = "$BOTDOT_GIT" ] || { mkdir -p "${GIT_CONFIG_SYSTEM%/*}" && printf \'%s\n\' "$BOTDOT_GIT" > "$GIT_CONFIG_SYSTEM.$$" && mv -f "$GIT_CONFIG_SYSTEM.$$" "$GIT_CONFIG_SYSTEM"; } 2>/dev/null; unset BOTDOT_GIT; PATH="$HOME/.local/env/bin:$HOME/.local/bin:$PATH"; export PATH; '
  + 'mkdir -p "$1" 2>/dev/null; cd "$1" 2>/dev/null; exec sh -c "$2"';

// A path relative to the bot's folder, as the computer-server's read_text and write_text took it. At most 1 MB is read.
const FILE_MAX_BYTES = 1024 * 1024;
const READ_FILE = `cd "$1" 2>/dev/null; exec head -c ${FILE_MAX_BYTES} -- "$2"`;
const WRITE_FILE = 'mkdir -p "$1" 2>/dev/null; cd "$1" 2>/dev/null; exec cat > "$2"';

const LIST_UPLOADS = 'ls -1A -- "$1/uploads" 2>/dev/null; exit 0';
const PUT_UPLOAD = 'mkdir -p "$1/uploads" && cd "$1/uploads" && cat > ".$2.part" && mv -f ".$2.part" "$2"';
const PUT_UPLOAD_STREAM = `
set -eu
mkdir -p "$1/uploads"
cd "$1/uploads"
part=$(mktemp .upload-XXXXXXXX)
trap 'rm -f -- "$part"' EXIT
trap 'exit 1' HUP INT TERM
cat > "$part"
test "$(wc -c < "$part")" -eq "$3"
chmod 0644 "$part"
mv -fT -- "$part" "$2"
`;

// publish_interactive_page (#399): a folder of the bot's, relative to its own folder, as a tar of plain files (ustar,
// so no name is longer than it can say), made by box: what box can't read is not in it.
const PACK_MAX_BYTES = 8 * 1024 * 1024;
const PACK = 'cd "$1" 2>/dev/null || exit 2; [ -d "$2" ] || { echo "$2 is not a folder on your computer" >&2; exit 2; }; exec tar --format=ustar -cf - -C "$2" .';
// start_interactive_page (#400): a template of the site kit, a tar made by botdot, unpacked by box into a new folder of
// the bot's. A folder that holds anything already is left as it is.
const UNPACK = 'cd "$1" 2>/dev/null || exit 2; if [ -e "$2" ] && [ -n "$(ls -A -- "$2" 2>/dev/null)" ]; then echo "$2 is not empty: give a new folder" >&2; exit 3; fi; '
  + 'mkdir -p -- "$2" && exec tar -xf - -C "$2" --no-same-owner --no-same-permissions';

// run_with_ssh_key: steps 1 and 4 of it. 1. as box, a new ssh-agent in the foreground (`-D`, so the program that listens
// is the one whose pid is known), in a new folder of box's, its socket opened to root; the key also leaves the agent by
// itself a minute after the time limit (-t), should step 4 not reach it.
const START_AGENT = [
  'umask 077',
  'd=$(mktemp -d /tmp/botdot-ssh-XXXXXXXXXX) || exit 1',
  'chmod 711 "$d" || exit 1',
  '/usr/bin/ssh-agent -D -a "$d/agent" -t "$1" </dev/null >/dev/null 2>&1 &',
  'pid=$!',
  'i=0; while [ ! -S "$d/agent" ] && [ "$i" -lt 50 ]; do sleep 0.1; i=$((i+1)); done',
  '[ -S "$d/agent" ] || { kill "$pid" 2>/dev/null; rm -rf "$d"; exit 1; }',
  'chmod 666 "$d/agent" || exit 1',
  'echo "$d $pid"',
].join('\n');
const STOP_AGENT = 'kill "$1" 2>/dev/null; rm -rf "$2"';
const AGENT_LINE = /^(\/tmp\/botdot-ssh-[A-Za-z0-9]+) ([0-9]+)$/;

// run_with_file (#157): 1. a new folder of box's alone (0700) with the file in it (0600), its bytes on stdin only.
// Folders a botdot that stopped mid-command left behind go first: no command runs longer than RUN_MAX_SECONDS.
const START_FILE = [
  'umask 077',
  "find /tmp -maxdepth 1 -name 'botdot-file-*' -mmin +15 -exec rm -rf {} + 2>/dev/null",
  'd=$(mktemp -d /tmp/botdot-file-XXXXXXXXXX) || exit 1',
  'cat > "$d/$1" || { rm -rf "$d"; exit 1; }',
  'echo "$d"',
].join('\n');
const FILE_DIR = /^(\/tmp\/botdot-file-[A-Za-z0-9]+)$/;

// place_secret_file (#253): a secret written to a file for good, as root: made beside its path in a new temporary file
// (0600 while it is written), its bytes on stdin only, given its mode and owner, then moved over the path.
const PLACE = [
  'set -e',
  'if [ -d "$1" ]; then echo "$1 is a folder" >&2; exit 1; fi',
  '(umask 022; mkdir -p "$(dirname "$1")")',
  'umask 077',
  't=$(mktemp "$1.botdot-XXXXXXXXXX")',
  "trap 'rm -f \"$t\"' EXIT",
  'if [ "$4" = base64 ]; then base64 -d > "$t"; else cat > "$t"; fi',
  'chmod "$2" "$t"',
  'if [ -n "$3" ]; then chown "$3" "$t"; fi',
  'mv -f "$t" "$1"',
  'trap - EXIT',
].join('\n');
const shq = (v) => `'${String(v).replace(/'/g, "'\\''")}'`;
const SSH = 'ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20';

// ---------- a bot's screen (#105, #2124) ----------
// What ends a screen on a computer, as root, with the screen's number and the bot as its arguments.
// Then botdot-run of each that ran for the screen (its supervisord, its bridge, the programs start_program started)
// ends all those started, and what is still left with SCREEN=<n> in its environment, which the screen's programs and
// start_program's inherit, is killed (#535). A bot's commands carry only its DISPLAY, and go on.
const SCREEN_RUNS = '"botdot-[r]un (--keep )?--screen $n --"';
const STOP_SCREEN = [
  'n="$1"; bot="$2"',
  'pid=$(cat "/run/botdot-desktop/screen-$n.pid" 2>/dev/null) && kill "$pid" 2>/dev/null',
  'pkill -f "camoufox-[b]rowser --serve :$n $bot\\$"',
  'pkill -u browser -f "/home/browser/profiles/$bot( |/|\\$)"',
  'pkill -f "X[a-z]*vnc :$n( |\\$)"',
  'sleep 1',
  `pkill -f ${SCREEN_RUNS}`,
  // botdot-run takes up to three times its 2 s grace: the command's end, then SIGTERM, then SIGKILL.
  `for _ in $(seq 1 50); do pgrep -f ${SCREEN_RUNS} >/dev/null || break; sleep 0.2; done`,
  'for f in $(grep -lzx "SCREEN=$n" /proc/[0-9]*/environ 2>/dev/null); do p="${f#/proc/}"; kill -9 "${p%/environ}" 2>/dev/null; done',
  'true',
];
const END_SCREEN = [...STOP_SCREEN, 'rm -rf "/home/browser/profiles/$bot" "/run/botdot-browser/bridge-$n.sock" "/home/browser/proxy-$n.json"'].join('\n');
// A screen unused for a while ends the same way (#126, lib/computer-screens.js restIdle), and keeps its browser
// profile: its next computer tool starts it again, signed in where it was.
const REST_SCREEN = [...STOP_SCREEN, 'rm -f "/run/botdot-browser/bridge-$n.sock"'].join('\n');

// botdot's own copy of deploy/desktop/botdot-type-secret: it hands a secret, or a browser tool's op, to the bridge of a
// screen, run as the browser user from / in Python's isolated mode, with the payload on its stdin and the bridge's socket
// as its argument.
const TYPE_SECRET = fs.readFileSync(path.join(BUILD_DIR, 'botdot-type-secret'), 'utf8');
// A bridge that must start again ends, with its browser (the screen's number and the bot as its arguments), as the browser user.
const BRIDGE_OF_SCREEN = 'pkill -f "camoufox-[b]rowser --serve :$1 $2\\$"; pkill -f "/home/browser/profiles/$2( |/|\\$)"; true';


// A bot's folder copied to or from another computer (#556, ADR 091, lib/computer-move.js): botdot's fixed steps on the bot's own
// folder, "$1" its folder, "$2" its packed tar in /tmp, "$3" the offset, "$4" the length of a piece. On this machine through the Docker
// helper, on an own PC through call 1 (ADR 333): one text for both.
const MOVE_READ = `[ -f "$2" ] || { echo "${computerMove.GONE_WORDS}" >&2; exit ${computerMove.GONE}; }; tail -c +"$(($3 + 1))" -- "$2" | head -c "$4" | base64 -w0`;
const MOVE_WRITE = 'if [ "$3" = 0 ]; then : > "$2" || exit 1; fi; [ "$(stat -c %s -- "$2")" = "$3" ] || { echo "a piece came out of order" >&2; exit 4; }; cat >> "$2"';
const MOVE_SCRIPTS = {
  // What box can't read is left out (tar's 1: a file changed or unreadable), as on the bot's own tools.
  pack: 'mkdir -p -- "$1" && rm -f -- "$2" || exit 1; tar --ignore-failed-read -czf "$2" -C "$1" .; s=$?; [ $s -le 1 ] || exit $s; stat -c %s -- "$2"',
  read: MOVE_READ,
  write: MOVE_WRITE,
  unpack: 'mkdir -p -- "$1" && tar -xzf "$2" -C "$1" --no-same-owner; s=$?; rm -f -- "$2"; exit $s',
  drop: 'rm -f -- "$2"',
};

module.exports = { STOP_SCREEN, END_SCREEN, REST_SCREEN, TYPE_SECRET, BRIDGE_OF_SCREEN, MOVE_READ, MOVE_WRITE, MOVE_SCRIPTS, REAPER, SSH_ADD, IN_OWN_FOLDER, FILE_MAX_BYTES, READ_FILE, WRITE_FILE, LIST_UPLOADS, PUT_UPLOAD, PUT_UPLOAD_STREAM, PACK_MAX_BYTES, PACK, UNPACK, START_AGENT, STOP_AGENT, AGENT_LINE, START_FILE, FILE_DIR, PLACE, shq, SSH };
