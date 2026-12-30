#!/usr/bin/env node
// MCP server (over stdio, or served by botdot itself over HTTP, ADR 270) giving a bot mouse, keyboard, screen and shell access to its own Linux desktop.
// Talks to cua's computer-server inside the bot's container (POST /cmd), through botdot with this
// run's key: the computer itself takes no incoming connections. Shell and file tools go to botdot's own routes, which
// run them with no screen (#134).

const { serveStdio, respond, within } = require('./mcp-rpc');
const { cutBoth } = require('./cut-output');

// What the server reads from `env` is what its script is started with (stdio), or what botdot keeps for the run (ADR 270).
// The body is not indented, so that every line of it stays as it was; `create` ends at `return` below.
function create(env = process.env, { signal } = {}) {
const CONTAINER = env.COMPUTER_CONTAINER; // for launching GUI programs detached
const VAULT_URL = env.VAULT_URL;
const VAULT_TOKEN = env.VAULT_TOKEN;

// bot-dot types saved logins itself; this process only ever sees the login's name.
async function vault(pathname, body, timeoutMs = 90_000) { // may wait for the owner to unlock Bitwarden
  if (!VAULT_URL || !VAULT_TOKEN) throw new Error('Saved logins are not available on this computer');
  const res = await fetch(`${VAULT_URL}${pathname}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1', 'X-Vault-Token': VAULT_TOKEN },
    body: body ? JSON.stringify(body) : undefined,
    signal: within(signal, timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// The computer is off until a tool needs it; the first call asks botdot to start it (about 20 s,
// longer the very first time while the desktop image downloads).
let started = false;
let starting = null;
async function ready() {
  if (started) return;
  starting ||= vault('/session/computer', {}, 20 * 60_000).then(() => { started = true; }).finally(() => { starting = null; });
  return starting;
}

// A machine on boat.dev (#563) has its screen kit put on it by its first screen tool, which can take minutes: its screen
// tools ask botdot for the screen first, with that long to wait. On the account's computer the screen starts with them.
const ON_BOAT = env.COMPUTER_KIND === 'boat';
// The owner's own PC (#2123, ADR 331, #2124, ADR 332): a real sudo, and each bot's screen there starts after the PC's screen
// setup, which the first screen tool waits for (minutes, once), as on boat.dev.
const ON_OWN = env.COMPUTER_KIND === 'own';
let screenStarted = false;
let screenStarting = null;
async function screenReady() {
  await ready();
  if (!(ON_BOAT || ON_OWN) || screenStarted) return;
  screenStarting ||= vault('/session/computer', { screen: true }, 30 * 60_000).then(() => { screenStarted = true; }).finally(() => { screenStarting = null; });
  return screenStarting;
}

// computer-server's shell waits for every child to exit, so GUI apps are started detached, by
// botdot (`docker exec -d` in this bot's own container; the bot itself can't use Docker).
async function startDetached(command) {
  await screenReady();
  if (!CONTAINER) throw new Error('Starting programs is not available on this computer');
  await vault('/session/computer/launch', { command });
}
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const SETTLE_MS = 600; // let the UI react before the follow-up screenshot

async function cmd(command, params = {}) {
  await screenReady();
  // On boat.dev a stopped machine starts its screen again inside this call: up to a few minutes.
  const { text } = await vault('/session/computer/cmd', { command, params }, Math.max(ON_BOAT || ON_OWN ? 600 : 120, (params.timeout || 0) + 30) * 1000);
  // Response is one SSE-style line: "data: {...}"
  const line = text.split('\n').find((l) => l.startsWith('data:'));
  const data = JSON.parse(line ? line.slice(5) : text);
  if (data.success === false) throw new Error(data.error || `${command} failed`);
  return data;
}

async function screenshotContent() {
  const shot = await cmd('screenshot');
  const b64 = shot.image_data || shot.screenshot || shot.data;
  if (!b64) throw new Error('Screenshot returned no image');
  return { type: 'image', data: b64, mimeType: 'image/png' };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const xy = { x: { type: 'integer', description: 'Pixels from the left' }, y: { type: 'integer', description: 'Pixels from the top' } };
// What a command is for, in the bot's words: the owner reads it as the bot's working line (#232). The command never is.
const DESCRIBE = { description: { type: 'string', description: 'What this command does, in a few plain words, e.g. "Check disk space". Shown to the owner: never a secret, a path or the command itself' } };

// Actions that change the screen answer with a fresh screenshot, saving the bot a round trip.
const withScreen = (fn) => async (args) => {
  const note = await fn(args);
  await sleep(SETTLE_MS);
  return [{ type: 'text', text: note }, await screenshotContent()];
};

// run_shell, run_with_login, run_with_ssh_key and run_with_file: one command that botdot runs in the computer, with no screen (#134),
// and what came back (botdot blanks a saved secret out of it). Up to 600 s, plus the time to start and load the secret.
// A sandbox that ignores a file's setuid bit leaves sudo saying "effective uid is not 0 ... nosuid" (#1562): sudo and
// apt can never work on that computer, whatever the bot tries, so the answer says so and where installs do work.
const NO_SUDO = /effective uid is not 0|'nosuid' option/;
const NO_SUDO_HINT = "sudo does not work on this computer: its sandbox ignores setuid, so sudo and apt cannot install anything here, and retrying or working around it will not help. Install into your home instead, which needs no root: `botdot-install NAME` (conda-forge), `botdot-install --pip NAME`, `botdot-install --npm NAME`, or download the program's release binary into ~/.local/bin and chmod +x it. If it can only be had with apt, tell the owner plainly that this computer cannot install it.";
// The most characters a command's answer has.
const ANSWER_MAX = 20000;
async function runCommand(route, body, timeoutSeconds = 120) {
  await ready();
  const seconds = Math.min(Math.max(Number(timeoutSeconds) || 120, 1), 600);
  const r = await vault(`/session/computer/${route}`, { ...body, timeoutSeconds: seconds }, (seconds + 90) * 1000);
  const noSudo = !ON_BOAT && !ON_OWN && NO_SUDO.test(`${r.stdout || ''}\n${r.stderr || ''}`);
  // How it ended is always told whole (#2639): the output and the errors share what is left of the answer's room.
  const ended = [r.exitCode != null && `exit code: ${r.exitCode}`,
    r.timedOut && `Stopped: it ran out of time after ${seconds} seconds, with all it started.`, r.note && !r.timedOut && `Note: ${r.note}`,
    noSudo && `Note: ${NO_SUDO_HINT}`].filter(Boolean).join('\n');
  const [stdout, stderr] = cutBoth(r.stdout, r.stderr, Math.max(0, ANSWER_MAX - ended.length - 'stdout:\n\nstderr:\n\n'.length));
  const out = [stdout && `stdout:\n${stdout}`, stderr && `stderr:\n${stderr}`, ended].filter(Boolean).join('\n');
  return [{ type: 'text', text: out || '(no output)' }];
}

// The browser tools (#170): the focused Camoufox page as its accessibility tree, a ref on each control, and actions by
// ref. Each answers with the page's new tree and no screenshot: far cheaper than a screenshot per step.
// A click or a key that confirms a control the page marks irreversible waits for the owner's OK on a card (ADR 107):
// botdot answers with the card (`waits`), this waits on it, up to ten minutes, and on a yes sends the tool again.
async function browserTool(body) {
  await screenReady();
  const send = () => vault('/session/computer/browser', body, (ON_BOAT || ON_OWN ? 600 : 90) * 1000);
  let r = await send();
  if (r.waits) {
    const until = Date.now() + 11 * 60_000;
    let w = { status: 'waiting' };
    while (w.status === 'waiting' && Date.now() < until) w = await vault(`/session/computer/step/${encodeURIComponent(r.waits)}/wait`);
    if (w.status !== 'allowed') return [{ type: 'text', text: w.text || "The owner has not answered, so this irreversible step was not done. Don't try it another way." }];
    r = await send();
    if (r.waits) return [{ type: 'text', text: 'The page changed while the step waited, so it was not done. Take a new browser_snapshot.' }];
  }
  return [{ type: 'text', text: r.snapshot }];
}
const REF = { type: 'string', description: 'A ref from your last browser_snapshot, e.g. "e12"' };
// The address open_browser takes, as a person types it into the address bar: nothing is a blank page, a bare host gets
// https:// (http:// for this computer itself, e.g. localhost:3000), and one with a scheme stays as it is.
function webAddress(url) {
  const u = String(url ?? '').trim();
  if (!u) return 'about:blank';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u) || /^(about|data|file|view-source):/i.test(u)) return u;
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(u) ? `http://${u}` : `https://${u}`;
}
// What open_browser answers: the page as a browser tool reads it, or a screenshot when it can't be read (yet).
// `arrive` asks botdot to add the bot's notes about the page's website to the answer (ADR 274), once per host in a run.
const OPEN_WAIT_MS = Number(env.BOT_DOT_OPEN_BROWSER_WAIT_MS) || 45_000;
async function pageAfter(note, body = { op: 'snapshot', arrive: true }) {
  try {
    const [page] = await browserTool(body);
    return [{ type: 'text', text: `${note}\n${page.text ?? ''}`.trim() }];
  } catch (e) {
    const said = body.op === 'goto' ? `Camoufox is open, but it couldn't go to ${body.url}: ${e.message}` : note;
    return [{ type: 'text', text: said }, await screenshotContent()];
  }
}

// Every bot of the account works on its computer as box with sudo (ADR 035): what botdot types or hands to a command
// there, each of them can read. Said in every tool that uses a saved secret there (#106).
const SHARED = " Every other bot on the account's computer can read what botdot types or hands to a command there, as they all have sudo: never use sudo to read another bot's.";

const TOOLS = [
  {
    name: 'screenshot',
    description: 'See the current screen of your computer. For web pages, browser_snapshot reads the page faster.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => [await screenshotContent()],
  },
  {
    name: 'send_screenshot',
    description: 'Send the owner a screenshot of your screen right now, e.g. a QR code they must scan or a 2FA prompt. ' +
      'It reaches them at once, while you keep working (say, to watch the page until they have scanned it). No need to save or attach a file.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'A plain file name, e.g. "ING-QR-code"' } } },
    run: async ({ name }) => {
      await screenReady();
      const { file } = await vault('/session/computer/share', { name });
      return [{ type: 'text', text: `Sent ${file.name} to the owner.` }];
    },
  },
  {
    name: 'screen_size',
    description: 'Get the screen width and height in pixels.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => {
      const r = await cmd('get_screen_size');
      return [{ type: 'text', text: JSON.stringify(r.size || { width: r.width, height: r.height }) }];
    },
  },
  {
    name: 'click',
    description: 'Click at a screen position. Returns a new screenshot.',
    inputSchema: {
      type: 'object',
      properties: { ...xy, button: { type: 'string', enum: ['left', 'right'], default: 'left' }, double: { type: 'boolean', description: 'Double-click' } },
      required: ['x', 'y'],
    },
    run: withScreen(async ({ x, y, button = 'left', double = false }) => {
      await cmd(double ? 'double_click' : button === 'right' ? 'right_click' : 'left_click', { x, y });
      return `${double ? 'Double-clicked' : button === 'right' ? 'Right-clicked' : 'Clicked'} at ${x},${y}`;
    }),
  },
  {
    name: 'move_mouse',
    description: 'Move the mouse pointer (e.g. to hover). Returns a new screenshot.',
    inputSchema: { type: 'object', properties: xy, required: ['x', 'y'] },
    run: withScreen(async ({ x, y }) => { await cmd('move_cursor', { x, y }); return `Moved to ${x},${y}`; }),
  },
  {
    name: 'drag',
    description: 'Drag with the left button from one position to another. Returns a new screenshot.',
    inputSchema: {
      type: 'object',
      properties: { fromX: { type: 'integer' }, fromY: { type: 'integer' }, toX: { type: 'integer' }, toY: { type: 'integer' } },
      required: ['fromX', 'fromY', 'toX', 'toY'],
    },
    run: withScreen(async ({ fromX, fromY, toX, toY }) => {
      await cmd('move_cursor', { x: fromX, y: fromY });
      await cmd('drag_to', { x: toX, y: toY });
      return `Dragged to ${toX},${toY}`;
    }),
  },
  {
    name: 'type_text',
    description: 'Type text with the keyboard into the focused field. Returns a new screenshot.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    run: withScreen(async ({ text }) => { await cmd('type_text', { text }); return `Typed ${text.length} characters`; }),
  },
  {
    name: 'press_keys',
    description: 'Press a key or a key combination, e.g. ["enter"], ["ctrl","l"], ["alt","tab"]. Returns a new screenshot.',
    inputSchema: { type: 'object', properties: { keys: { type: 'array', items: { type: 'string' } } }, required: ['keys'] },
    run: withScreen(async ({ keys }) => {
      if (keys.length === 1) await cmd('press_key', { key: keys[0] });
      else await cmd('hotkey', { keys });
      return `Pressed ${keys.join('+')}`;
    }),
  },
  {
    name: 'scroll',
    description: 'Scroll at a position. Returns a new screenshot.',
    inputSchema: {
      type: 'object',
      properties: { ...xy, direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] }, amount: { type: 'integer', description: 'Wheel clicks, default 5' } },
      required: ['direction'],
    },
    run: withScreen(async ({ x, y, direction, amount = 5 }) => {
      if (x != null && y != null) await cmd('move_cursor', { x, y });
      const dx = direction === 'left' ? -amount : direction === 'right' ? amount : 0;
      const dy = direction === 'up' ? -amount : direction === 'down' ? amount : 0;
      await cmd('scroll', { x: dx, y: dy });
      return `Scrolled ${direction}`;
    }),
  },
  {
    name: 'open_browser',
    description: 'Open the Camoufox web browser at a URL, or go to the URL when it is already open. Returns the page as browser_snapshot does, and the notes you saved about that website (and the shared ones) the first time you reach it in a run.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } } },
    run: async ({ url }) => {
      // Its own Camoufox, on its own screen (#105): another bot's open browser is not this one's.
      // Open, or why its last start didn't open it (its proxy didn't answer, ADR 171), which the launcher prints.
      let why = '';
      const isOpen = async () => {
        const said = String((await cmd('run_command', { command: 'camoufox-browser --is-open && echo yes || echo no', timeout: 10 })).stdout).trim().split('\n');
        why = said.slice(0, -1).join(' ').trim().slice(0, 400);
        return said.at(-1) === 'yes';
      };
      const web = webAddress(url);
      if (await isOpen()) {
        if (/^https?:/i.test(web)) return pageAfter(`Camoufox is already open, so it went to ${web} in its tab.`, { op: 'goto', url: web, arrive: true });
        return pageAfter(web === 'about:blank' ? 'Camoufox is already open.' : `Camoufox is already open. It goes only to http and https addresses, so it stayed where it is, not ${web}.`);
      }
      // A bridge that ended is started again by this first ask (lib/computers.js askBridge); one that runs says "not
      // open". One that keeps stopping, or a computer out of reach, is said at once instead of after a long wait.
      const probe = await browserTool({ op: 'snapshot' }).then(() => null, (e) => e.message);
      if (probe && /keeps stopping|couldn't start it again|Couldn't reach/i.test(probe)) return [{ type: 'text', text: probe }];
      if (probe && /started it again/.test(probe)) await sleep(1500); // let the new bridge take its port
      else if (await isOpen()) return pageAfter('Camoufox is open.');
      await startDetached(`camoufox-browser ${shq(web)} >/tmp/camoufox.log 2>&1`);
      // Ready when its first page is there (the bridge says open only then), instead of a fixed wait that was too long
      // when warm and too short when cold.
      for (const began = Date.now(); Date.now() - began < OPEN_WAIT_MS;) {
        await sleep(500);
        if (await isOpen()) return pageAfter(`Opened Camoufox at ${web}.`);
        // Off the Boat PC the owner may let it go on without the proxy, on a card it asks for (ADR 367); there the proxy is the account's.
        if (why) return [{ type: 'text', text: `${why} ${ON_BOAT ? 'Tell the owner: they can test it in Settings → Proxy.' : 'Ask the owner with ask_without_proxy whether to go on without it, and tell them they can test it in Settings → Proxy.'}` }];
      }
      return [{ type: 'text', text: `Camoufox did not open within ${OPEN_WAIT_MS / 1000} seconds. Call open_browser once more; if it fails again, tell the owner that the browser of your computer does not start.` }];
    },
  },
  {
    name: 'browser_snapshot',
    description: 'Read the page open in Camoufox as text: its accessibility tree, where each control has a ref, e.g. button "Log in" [ref=e12]. ' +
      'Prefer this and the other browser_ tools to screenshots for web pages: they are faster and never miss. ' +
      'Use a screenshot for captchas, drawings, maps and anything the tree does not show. Open the browser with open_browser first.',
    inputSchema: { type: 'object', properties: {} },
    run: () => browserTool({ op: 'snapshot' }),
  },
  {
    name: 'browser_click',
    description: 'Click a control of the page by its ref from your last browser_snapshot. Returns the new snapshot. ' +
      'A click that confirms something the page marks irreversible ("cannot be undone", "cannot be reversed") waits for the owner\'s OK on a card, even when the owner asked for it in chat: call it once and wait. A no is final for this run.',
    inputSchema: { type: 'object', properties: { ref: REF }, required: ['ref'] },
    run: ({ ref }) => browserTool({ op: 'click', ref }),
  },
  {
    name: 'browser_fill',
    description: 'Replace the text of a box of the page, by its ref from your last browser_snapshot. Returns the new snapshot. ' +
      'Refused for password, card and two-step code boxes: click those and use type_login, type_card or type_identity.',
    inputSchema: { type: 'object', properties: { ref: REF, text: { type: 'string' } }, required: ['ref', 'text'] },
    run: ({ ref, text }) => browserTool({ op: 'fill', ref, text }),
  },
  {
    name: 'browser_select_option',
    description: 'Choose an option of a drop-down list (a combobox or listbox), by its ref from your last browser_snapshot and the option\'s text as the list shows it. Returns the new snapshot.',
    inputSchema: { type: 'object', properties: { ref: REF, option: { type: 'string' } }, required: ['ref', 'option'] },
    run: ({ ref, option }) => browserTool({ op: 'select', ref, option }),
  },
  {
    name: 'browser_find',
    description: 'Find a text on the whole page open in Camoufox, also past where browser_snapshot stops: only the lines of its tree that hold it, with their refs, which replace those of your last snapshot.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    run: ({ text }) => browserTool({ op: 'find', text }),
  },
  {
    name: 'browser_press',
    description: 'Press a key in the page, e.g. "Enter", "Tab", "PageDown", "Escape" or "Control+a". Returns the new snapshot.',
    inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
    run: ({ key }) => browserTool({ op: 'press', key }),
  },
  {
    name: 'browser_goto',
    description: 'Go to an http or https address in the open Camoufox tab. Returns the new snapshot, and the notes you saved about that website (and the shared ones) the first time you reach it in a run.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    run: ({ url }) => browserTool({ op: 'goto', url, arrive: true }),
  },
  {
    name: 'browser_wait_for',
    description: 'Wait until a text, or a control by its ref, shows on the page, up to 15 seconds. Returns the new snapshot.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' }, ref: REF, seconds: { type: 'number', description: 'Default 10, max 15' } } },
    run: ({ text, ref, seconds }) => browserTool({ op: 'wait', text, ref, seconds }),
  },
  {
    name: 'type_login',
    description: 'Type a saved username, password or two-step code (totp, from Bitwarden) into the box you just clicked in Camoufox. botdot types it for you: you never see it, so never ask for it or try to read it. The browser must be on the login\'s website, or exactly on one of its allowedHosts (a login for www.example.com also works on any other subdomain of example.com, such as its sign-in page), and the right box must be selected. ' +
      'Click the username box and type field "username", then the password box and field "password"; when the site asks for a two-step code and the login has one (hasTotp), the code box and field "totp". ' +
      'When the site says the saved password is wrong, call request_login again for that site with the same username and that reason: the owner can correct it. At most twice.' + SHARED,
    inputSchema: {
      type: 'object',
      properties: {
        login: { type: 'string', description: 'Login name or website from list_logins' },
        field: { type: 'string', enum: ['username', 'password', 'totp'] },
        submit: { type: 'boolean', description: 'Press Enter afterwards' },
      },
      required: ['login', 'field'],
    },
    run: async ({ login, field, submit = false }) => {
      await screenReady();
      const r = await vault('/session/type', { login, field, submit });
      await sleep(submit ? 2500 : 400);
      // For passwords, no automatic screenshot: take one yourself if you need to check the result.
      const note = `Typed the saved ${field} for ${r.name}${submit ? ' and pressed Enter' : ''}.`;
      return field === 'password' ? [{ type: 'text', text: note }] : [{ type: 'text', text: note }, await screenshotContent()];
    },
  },
  {
    name: 'type_card',
    description:
      'Type a detail of a saved payment card (from list_logins) into the checkout box you just clicked in Camoufox. You never see the card. ' +
      'Only pay when the owner asked for this purchase. The first time on a site, the owner gets a pop-up to approve it (with your reason and the amount), and this waits for their answer; ' +
      'after that you can type the other fields. Fields: number, code (CVC), expiry (MM/YY), expMonth, expYear, cardholderName. Check the total on the page before you confirm, and never pay more than you said.' + SHARED,
    inputSchema: {
      type: 'object',
      properties: {
        card: { type: 'string', description: 'Card name from list_logins' },
        field: { type: 'string', enum: ['number', 'code', 'expiry', 'expMonth', 'expYear', 'cardholderName'] },
        reason: { type: 'string', description: 'What you are buying and why, shown to the owner' },
        amount: { type: 'string', description: 'Total to pay, e.g. "€24.90"' },
        submit: { type: 'boolean', description: 'Press Enter afterwards' },
      },
      required: ['card', 'field', 'reason', 'amount'],
    },
    run: async (args) => {
      await screenReady();
      let r = await vault('/session/card', args);
      if (r.needsApproval) {
        const until = Date.now() + 10 * 60_000;
        let answer = null;
        while (Date.now() < until) {
          const w = await vault(`/session/request/${r.id}/wait`);
          if (w.status !== 'pending') { answer = w.status; break; }
          if (w.steered) return [{ type: 'text', text: `The owner wrote to you while you waited: their message follows. Nothing was typed. If it means you no longer need to pay, withdraw the card with withdraw_card and id ${r.id}. Otherwise call type_card again to keep waiting for their OK.` }];
        }
        if (answer === 'withdrawn') return [{ type: 'text', text: 'The payment card was withdrawn: it is no longer needed. Do not pay.' }];
        if (answer !== 'allowed') return [{ type: 'text', text: answer === 'declined' ? 'The owner declined this payment. Do not pay; explain what happened.' : 'The owner did not approve the payment in time. Do not pay; stop and explain.' }];
        r = await vault('/session/card', args);
      }
      await sleep(400);
      return [{ type: 'text', text: `Typed the card ${args.field} for ${r.name}. Check the page before you confirm the payment.` }];
    },
  },
  {
    name: 'type_identity',
    description: "Type a detail of a saved identity (from list_logins: name, email, phone, address…) into the form box you just clicked in Camoufox, for a form that asks for the owner's details." + SHARED,
    inputSchema: {
      type: 'object',
      properties: {
        identity: { type: 'string', description: 'Identity name from list_logins' },
        field: { type: 'string', enum: ['title', 'firstName', 'middleName', 'lastName', 'fullName', 'company', 'email', 'phone', 'address1', 'address2', 'address3', 'city', 'state', 'postalCode', 'country', 'username'] },
        submit: { type: 'boolean' },
      },
      required: ['identity', 'field'],
    },
    run: async ({ identity, field, submit = false }) => {
      await screenReady();
      await vault('/session/identity', { identity, field, submit });
      await sleep(300);
      return [{ type: 'text', text: `Typed ${field}.` }, await screenshotContent()];
    },
  },
  {
    name: 'start_program',
    description: 'Start a long-running or GUI program in the background (it keeps running after this returns), e.g. "xfce4-terminal" or "python3 -m http.server 8080 --bind 127.0.0.1". ' +
      'It ends with your screen, which rests after 30 minutes without a screen tool. Returns no screenshot: take one to see its window.',
    inputSchema: { type: 'object', properties: { command: { type: 'string' }, ...DESCRIBE }, required: ['command'] },
    run: async ({ command }) => { await startDetached(command); return [{ type: 'text', text: `Started: ${command}` }]; },
  },
  {
    name: 'keep_computer_on',
    description: "You need not call this: the account's computer stays on after you reply, with your screen's windows and programs, " +
      'also when your reply asks the owner to do a step by hand on it. Calling it changes nothing.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => {
      await ready();
      const { text } = await vault('/session/computer/hold', {});
      return [{ type: 'text', text }];
    },
  },
  {
    name: 'go_to_computer',
    description: 'Ask the owner to do a step by hand on your computer (sign in, approve a prompt, plug something in) once your screen is ready for it. ' +
      'The chat shows one card under your reply, "Go to your computer", with the steps, "I\'m done", "Take over screen" and "Not now": write no numbered list of the steps in your reply, only one short line. ' +
      'Your computer stays on for it. botdot starts you again when the owner answers the card: told they pressed "I\'m done" (take a screenshot first), or "Not now" (do without that step, and don\'t ask again at once).',
    inputSchema: {
      type: 'object',
      properties: {
        steps: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 6, description: 'What the owner does there, 1 to 6 short lines, in the language of your reply, e.g. ["Browser window opened on its screen", "Log in to Claude", "Press I\'m done"]' },
        current: { type: 'integer', minimum: 1, description: 'The step the owner is on now, counting from 1: the steps before it are shown as done. Default 1.' },
        title: { type: 'string', description: 'For a compact card, what they do in a few words, e.g. "Approve the sign-in prompt". Default: the current step.' },
        compact: { type: 'boolean', description: 'true for one quick step: a one-line card with only "I\'m done", no list.' },
        minutes: { type: 'integer', minimum: 1, maximum: 60, description: 'About how many minutes it takes them, when you know.' },
      },
      required: ['steps'],
    },
    run: async (args) => {
      await ready();
      const { text } = await vault('/session/computer/go', args);
      return [{ type: 'text', text }];
    },
  },
  {
    name: 'run_shell',
    description: 'Run a shell command on your computer (Ubuntu) and get its output. Waits until it finishes, and what it leaves running in the background (&, nohup, setsid) ends with it, but for what runs as root: use start_program for anything that keeps running.',
    inputSchema: { type: 'object', properties: { command: { type: 'string' }, ...DESCRIBE, timeoutSeconds: { type: 'number', description: 'Default 120' } }, required: ['command'] },
    run: ({ command, timeoutSeconds }) => runCommand('shell', { command }, timeoutSeconds),
  },
  {
    name: 'run_with_login',
    description:
      'Run one shell command on your computer with a saved login filled in as the environment variables BOTDOT_USERNAME and BOTDOT_PASSWORD, ' +
      'e.g. to sign in to a program that runs there: curl --user "$BOTDOT_USERNAME:$BOTDOT_PASSWORD" imap://127.0.0.1:1143/INBOX, ' +
      'or python3 -c "import os, imaplib; m = imaplib.IMAP4(\'127.0.0.1\', 1143); m.login(os.environ[\'BOTDOT_USERNAME\'], os.environ[\'BOTDOT_PASSWORD\']); print(m.select(\'INBOX\'))". ' +
      'For several saved logins in one command (an API that signs each request with several secrets), give logins, a list of up to 8 names, instead of login: ' +
      'each login is then in BOTDOT_<NAME>_USERNAME and BOTDOT_<NAME>_PASSWORD, <NAME> its name in list_logins in capitals with every other character than A-Z and 0-9 turned into _ ' +
      '(OVH_APPLICATION_KEY gives "$BOTDOT_OVH_APPLICATION_KEY_PASSWORD"), and BOTDOT_USERNAME and BOTDOT_PASSWORD are not set. ' +
      'Only refer to them as "$BOTDOT_USERNAME" and "$BOTDOT_PASSWORD" (or os.environ in a script), and with logins as "$BOTDOT_<NAME>_PASSWORD". Never print, store or encode a password, and never write it to a file: ' +
      'it is blanked out of the output anyway. Returns stdout, stderr and the exit code; waits until the command finishes. ' +
      'Works with any login the owner shared with you.' + SHARED,
    inputSchema: {
      type: 'object',
      properties: {
        login: { type: 'string', description: 'Login name or address from list_logins' },
        logins: { type: 'array', items: { type: 'string' }, maxItems: 8, description: 'Instead of login: up to 8 login names from list_logins, each in its own BOTDOT_<NAME>_USERNAME and BOTDOT_<NAME>_PASSWORD' },
        command: { type: 'string', description: 'One shell command, run with sh -c, that uses "$BOTDOT_USERNAME" and "$BOTDOT_PASSWORD" (with logins: "$BOTDOT_<NAME>_PASSWORD")' },
        ...DESCRIBE,
        timeoutSeconds: { type: 'number', description: 'Default 120, max 600' },
      },
      required: ['command'],
    },
    run: ({ login, logins, command, timeoutSeconds }) => runCommand('run-with-login', { login, logins, command }, timeoutSeconds),
  },
  {
    name: 'run_with_ssh_key',
    description:
      'Run one shell command on your computer with a saved SSH key (kind "ssh-key" in list_logins) loaded into an ssh-agent, so ssh, scp and git use it, to reach a server over SSH: ' +
      'e.g. ssh -o StrictHostKeyChecking=accept-new admin@server.example.ts.net uptime. SSH_AUTH_SOCK points to that agent for this command only; ' +
      'you never see the private key, and the agent and the key are gone when the command ends. Returns stdout, stderr and the exit code; waits until the command finishes, so the command must not ask for input. ' +
      'Works only with an SSH key the owner shared with you; for one listed with shared: false, ask the owner to share it with you in Passwords.' +
      ' While the command runs, other bots could use the agent too.' + SHARED,
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'The SSH key\'s name from list_logins' },
        command: { type: 'string', description: 'One shell command, run with sh -c, e.g. ssh user@host \'df -h\'' },
        ...DESCRIBE,
        timeoutSeconds: { type: 'number', description: 'Default 120, max 600' },
      },
      required: ['key', 'command'],
    },
    run: ({ key, command, timeoutSeconds }) => runCommand('run-with-ssh-key', { key, command }, timeoutSeconds),
  },
  {
    name: 'run_with_file',
    description:
      'Run one shell command on your computer with a saved file (kind "file" in list_logins, e.g. a .pem key, a certificate or a config file) at the path in the environment variable BOTDOT_FILE: ' +
      'e.g. openssl dgst -sha256 -sign "$BOTDOT_FILE" -out sig.bin data.txt, or curl --cert "$BOTDOT_FILE" https://host/api. ' +
      'The file exists for this command only, with mode 0600, and is removed when the command ends, fails or runs out of time. ' +
      'Only refer to it as "$BOTDOT_FILE": never print, copy, store or encode its content; it is blanked out of the output anyway. Returns stdout, stderr and the exit code; waits until the command finishes. ' +
      'Works only with a file the owner shared with you; for one listed with shared: false, ask the owner to share it with you in Passwords.' + SHARED,
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'The file\'s name from list_logins' },
        command: { type: 'string', description: 'One shell command, run with sh -c, that uses "$BOTDOT_FILE"' },
        ...DESCRIBE,
        timeoutSeconds: { type: 'number', description: 'Default 120, max 600' },
      },
      required: ['file', 'command'],
    },
    run: ({ file, command, timeoutSeconds }) => runCommand('run-with-file', { file, command }, timeoutSeconds),
  },
  {
    name: 'place_secret_file',
    description:
      'Keep saved secrets in a file for good, for a program that reads them from a config or env file (Traefik\'s DNS challenge, Proton Bridge, a systemd unit): ' +
      'botdot writes the file itself, on your computer as root, or with host and sshKey on another server over SSH, and you never see the values. ' +
      'template is the file\'s text with {{NAME.username}} and {{NAME.password}} for a login and {{NAME.file}} for a file, NAME as in entries, e.g. "OVH_ENDPOINT=ovh-eu\\nOVH_APPLICATION_KEY={{OVH app key.password}}\\n"; ' +
      'without it, one entry alone is the whole file. The first time for a file, it asks the owner on a card (it warns them the secret stays on disk, readable by every bot on the computer) and writes nothing: ' +
      'tell them the card waits; after their yes you are started again, and the same call writes it. Later calls with the same entries, path, mode and owner write it again without a card, e.g. after the secret changed. ' +
      'Never write a secret to a file any other way, and never ask the owner to type one in by hand: use this.',
    inputSchema: {
      type: 'object',
      properties: {
        entries: { type: 'array', items: { type: 'string' }, maxItems: 8, description: 'Names from list_logins: logins and files shared with you' },
        template: { type: 'string', description: 'The file\'s text with {{NAME.password}}, {{NAME.username}} or {{NAME.file}} where each value goes' },
        path: { type: 'string', description: 'Absolute path of the file, e.g. /etc/traefik/ovh.env' },
        mode: { type: 'string', description: 'Octal mode, default "600"' },
        owner: { type: 'string', description: 'user or user:group; default box on your computer, the SSH user on a server' },
        host: { type: 'string', description: 'For a file on another server: user@server, reached over SSH from your computer' },
        sshKey: { type: 'string', description: 'With host: the saved SSH key\'s name from list_logins' },
        reason: { type: 'string', description: 'For the card: one sentence on what needs the file' },
      },
      required: ['entries', 'path', 'reason'],
    },
    run: async (args) => {
      await ready();
      const r = await vault('/session/computer/place-secret-file', args, 300_000);
      return [{ type: 'text', text: r.text }];
    },
  },
  {
    name: 'read_file',
    description: 'Read a text file from your computer. For a PDF, an image or another file for the owner or a teammate, give its path to attach_file or message_bot instead.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    run: async ({ path }) => {
      await ready();
      const r = await vault('/session/computer/read', { path });
      return [{ type: 'text', text: String(r.content ?? '').slice(0, 50000) }, ...(r.note ? [{ type: 'text', text: r.note }] : [])];
    },
  },
  {
    name: 'write_file',
    description: 'Write a text file on your computer.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
    run: async ({ path, content }) => {
      await ready();
      const r = await vault('/session/computer/write', { path, content });
      return [{ type: 'text', text: `Wrote ${path}${r?.note ? ` (${r.note})` : ''}` }];
    },
  },
  {
    name: 'start_interactive_page',
    description:
      'Start an interactive page from botdot\'s style kit (#400): copies a starter template into a new folder of your computer, with the kit (kit/botdot-kit.css, ' +
      'kit/botdot-kit.js and the Geist fonts) where it links them, so the page looks like botdot. ' +
      'Templates: "html" (plain HTML, CSS and JavaScript: nothing to build, publish the folder itself), "svelte" (Svelte with Vite: run npm ci and npm run build in it, ' +
      'then publish its dist folder), "roadmap" (plain HTML: a roadmap with views, filters, a sort and a kanban of cards that open, to adapt). ' +
      'Each reads its data from data.json and live Board values through botdot.onValues, and keeps what the owner does with botdot.save and botdot.load. Then edit it, and publish it with publish_interactive_page. ' +
      'The kit:pages skill says how; use it only when the owner wants interaction that a page saved with save_page can\'t give.',
    inputSchema: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'A new or empty folder on your computer, relative to your folder or absolute, e.g. "roadmap"' },
        template: { type: 'string', enum: ['html', 'svelte', 'roadmap'], description: 'Default "html"' },
      },
      required: ['folder'],
    },
    run: async (args) => {
      await ready();
      const r = await vault('/session/computer/start-page', args, 120_000);
      return [{ type: 'text', text: `Started a "${r.template}" page in ${args.folder}: ${r.files.join(', ')}.` }];
    },
  },
  {
    name: 'publish_interactive_page',
    description:
      'Publish an interactive page for the owner (#399): a static site you built on your computer, for what a page saved with save_page and its blocks can\'t do ' +
      '(navigation between views, filters, a kanban, cards that open, a chart of your own). Use save_page first; this only when the owner wants that interaction. ' +
      'Build it in a folder of your computer (plain HTML, or a framework such as Svelte or React with Vite and base: "./"), with index.html at the folder\'s top and its own scripts, styles, fonts and pictures in the folder: ' +
      'the page runs in a sandbox on an address of its own with no cookies, storage, forms or popups, and nothing of the owner\'s account. It may load scripts, styles, fonts and pictures from https addresses (a CDN) and fetch a public https API that needs no key (live weather), never plain http; ' +
      'never put a key, a token or a password in it (anyone with its files reads them), and bring the owner\'s own data in through data.json or tiles. ' +
      'Data: put a data.json beside index.html and read it with fetch("data.json"). Live values: name Board tiles in tiles, and the app hands their values to the page: ' +
      'window.addEventListener("message", (e) => { if (e.data && e.data.botdot === "values") draw(e.data.values) }), where values maps each name you gave to { title, data, at }; it comes when the page has loaded and again when a value changes. ' +
      'A link out: parent.postMessage({ botdot: "open", url: "https://…" }, "*"): the app shows the owner where it leads before it opens. Use relative paths for its own files. ' +
      'An app that keeps what the owner does in it (a to-do list, a habit grid, a form): the page posts parent.postMessage({ botdot: "save", data }, "*") with any JSON of at most 256 KB, ' +
      'and the app keeps it for this page (it survives a reload, shows on the owner\'s other devices, and a new version of the page keeps it); it hands it back as window message { botdot: "data", data } when the page loads ' +
      'and when another device saved. With the kit it is botdot.load() (a Promise of the saved data, null at first), botdot.save(data) and botdot.onData(fn). ' +
      'Save on every change, the whole state, and draw from botdot.load(); the saved data is all that stays, and the owner can mention the page to you to read it. On the Board the page is drawn in a card, as high as its content (the kit reports it; capped), so build it small, for a narrow card. ' +
      'Each call publishes a new version (the owner can go back to an older one); give page to publish a new version of one of your interactive pages. ' +
      'At most 5 MB and 300 files; allowed: .html .css .js .mjs .json .svg .png .jpg .webp .gif .avif .ico .woff .woff2 .ttf .otf .txt .csv .map. It shows as a chip under your reply.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Its title, e.g. "Roadmap". A new page takes its slug from it' },
        folder: { type: 'string', description: 'The built site\'s folder on your computer, relative to your folder or absolute, e.g. "roadmap/dist"' },
        page: { type: 'string', description: 'The slug of one of your interactive pages, for a new version of it. Leave it out for a new page' },
        tiles: { type: 'array', items: { type: 'string' }, maxItems: 20, description: 'Board tiles (id or title) whose live values the page reads' },
        sources: { type: 'string', description: 'What the page is built from, in a sentence' },
      },
      required: ['folder'],
    },
    run: async (args) => {
      await ready();
      const r = await vault('/session/computer/publish-page', args, 300_000);
      return [{ type: 'text', text: `${r.created ? 'Published the new interactive page' : 'Published version ' + r.version + ' of'} "${r.page.title}" (page "${r.page.slug}"). It shows under your reply; just say in a line what is on it.` }];
    },
  },
];

// A computer on boat.dev (ADR 088): its screen is the machine's own desktop (#563, ADR 094). A machine of the bot's own
// is its alone, and its tools there carry no word about other bots reading a secret (#560, ADR 092); on the account's
// machine there the other boat bots can, as on the account's computer (#568, ADR 096). It keeps no secret on disk, so
// place_secret_file is not there.
const NOT_ON_BOAT = ['place_secret_file'];
const ON_BOAT_SAYS = {
  run_shell: 'Run a shell command on your computer (Linux, a Boat PC) and get its output. Waits until it finishes: use start_program for anything that keeps running.',
  start_program: 'Start a long-running or GUI program in the background on your screen (it keeps running after this returns), e.g. "xfce4-terminal" or "python3 -m http.server 8080 --bind 127.0.0.1". It ends when your machine stops, after 30 minutes unused. Returns no screenshot: take one to see its window.',
  keep_computer_on: 'You need not call this: your Boat PC stays on after you reply, with your screen\'s windows and programs, while the owner watches it and until it is 30 minutes unused. Calling it changes nothing.',
};
const ON_SHARED_BOAT = ON_BOAT && env.COMPUTER_SHARED === '1';
const SHARED_ON_BOAT = SHARED.replace("the account's computer", "the account's Boat PC");
// On the own PC the owner watches and takes over the screen as on the account's computer (#2125), so go_to_computer is there.
const SHOWN = !ON_BOAT ? TOOLS : TOOLS.filter((t) => !NOT_ON_BOAT.includes(t.name)).map((t) => ({
  ...t, description: ON_BOAT_SAYS[t.name] || (ON_SHARED_BOAT ? t.description.replace(SHARED, SHARED_ON_BOAT) : t.description.replace(SHARED, '').replace(' While the command runs, other bots could use the agent too.', '')),
}));

// ---------- JSON-RPC plumbing ----------

const send = respond;

async function handle({ id, method, params }) {
  if (id === undefined) return;
  if (method === 'initialize') {
    return send({ id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'computer', version: '0.1.0' } } });
  }
  if (method === 'ping') return send({ id, result: {} });
  if (method === 'tools/list') return send({ id, result: { tools: SHOWN.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
  if (method === 'tools/call') {
    const tool = SHOWN.find((t) => t.name === params.name);
    if (!tool) return send({ id, error: { code: -32602, message: `Unknown tool ${params.name}` } });
    try {
      return send({ id, result: { content: await tool.run(params.arguments || {}) } });
    } catch (e) {
      return send({ id, result: { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true } });
    }
  }
  return send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
}

return { name: 'computer', handle, tools: SHOWN.map((tool) => tool.name) };
}

module.exports = { create };
if (require.main === module) serveStdio(create(process.env));
