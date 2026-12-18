// @ts-check
// A bot's screen on the owner's own PC (#2124, ADR 332), as lib/computers.js has it on the account's computer: its own X
// display with TigerVNC and XFCE's window manager, cua's computer-server and websockify, and Camoufox with its own profile
// and its bridge as the browser user, all on the PC's loopback and none reachable from its network. botdot starts them with
// the connector's calls (1 and 2), reaches computer-server with call 6 and the bridge with call 1 (botdot's own
// botdot-type-secret, its payload on stdin), and ends them with the scripts the account's computer ends its screens with.
// What is installed there is the kit (lib/own-pc-kit.js): a screen's first call waits for it.
//
// The owner's viewer reaches the screen's websockify with call 7 (screenPipe). A screen starts with its bot's first screen tool (ensure), once for each connection of the PC, rests after 30 minutes
// unused (lib/computer-screens.js restIdle → restScreen) and has the state "running", "off" or "away".
// There is no fallback: when the PC is away every call says so and nothing is started elsewhere.
const S = require('./computer-scripts');
const { screenPorts, SCREEN_CONF } = require('./screen-ports');
const { browserLocale } = require('./browser-locale');

const BROWSER_USER = 'browser';
// The proxy file of a screen's bridge (deploy/desktop/camoufox-browser PROXY_FILE): the bot's proxy with its login, kept so that
// a bridge that starts again has it. $1 is the screen's number. A screen that rests or ends on the PC takes it away (#2124 review):
// its bridge and its forwarder are gone, and the next screen is handed the proxy again from botdot's memory (startScreen).
const DROP_PROXY_FILE = `rm -f -- "/home/${BROWSER_USER}/proxy-$1.json"`;
// Botdot's firewall table (ADR 332, deploy/desktop/botdot-own-kit): looked at, and loaded again from the file the kit put there when it
// is gone, as root. The owner's own `nft -f /etc/nftables.conf` (which starts with `flush ruleset`) or a stop of nftables takes the
// table away while the kit is still known to be on the PC, so it is asked before every start of a screen's services, not once.
const FIREWALL = 'nft=/usr/sbin/nft; "$nft" list table inet botdot >/dev/null 2>&1 || { "$nft" -f /etc/botdot/screens.nft >/dev/null 2>&1 && "$nft" list table inet botdot >/dev/null 2>&1; }';
const FIREWALL_GONE = "botdot's firewall table for the screens on your own PC is gone and could not be loaded again, so no screen or browser was started, and nothing runs without it. Tell the owner: botdot loads it from /etc/botdot/screens.nft there, and its log is /opt/botdot/kit.log.";
const CAMOUFOX_CACHE = '/opt/camoufox-cache';
// A bridge that no longer listens is started again, at most this many times in ten minutes a screen (lib/computers.js).
const BRIDGE_RESTARTS = 3;
const BRIDGE_STARTED_AGAIN = 'The browser had stopped, and botdot started it again. Open the site with open_browser.';
const BRIDGE_KEEPS_STOPPING = "The browser keeps stopping, so botdot didn't start it again now. Tell the owner, and try again in ten minutes.";

/**
 * @param {{
 *   pc: ReturnType<typeof import('./own-pc').create>,
 *   kit: ReturnType<typeof import('./own-pc-kit').create>,
 *   ready: () => Promise<void>,
 *   exec: (argv: string[], opts?: any) => Promise<any>,
 *   said: (e: any) => string,
 *   seatOf: (botId: string) => { bot: string, screen: number, name?: string },
 *   hasScreen: (botId: string) => boolean,
 *   held?: () => { bot: string, screen: number }[], release?: (screen: number) => void,
 *   owed?: () => { bot: string, screen: number }[], owe?: (botId: string, screen: number) => void, paid?: (screen: number) => void,
 *   gitEnv: (s: { bot: string, name?: string }) => Record<string, string>,
 *   timeZone: () => string,
 *   home: string, inFolder: string,
 *   sleep?: (ms: number) => Promise<void>, now?: () => number,
 * }} o
 */
function create({ pc, kit, ready, exec, said, seatOf, hasScreen, held = () => [], release = () => {}, owed = undefined, owe = undefined, paid = undefined, gitEnv, timeZone, home, inFolder, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now }) {
  const ports = (botId) => screenPorts(seatOf(botId));
  // The rests that could not run when they were asked (the PC was away, or the rest failed): kept by the account's screens
  // (lib/computer-screens.js) so that a restart of botdot keeps them; in memory only when none is given.
  const owing = new Map();
  const owedList = owed || (() => [...owing].map(([screen, bot]) => ({ bot, screen })));
  const oweRest = owe || ((botId, n) => { owing.set(n, botId); });
  const payRest = paid || ((n) => { owing.delete(n); });
  /** @type {Map<string, string | undefined>} bot -> the PC's connection its screen was started on */
  const started = new Map();
  const starting = new Map();
  /** @type {Map<string, string | undefined>} bot -> the PC's connection its proxy was handed to its bridge on (setProxy) */
  const handed = new Map();
  /** @type {Map<string, object | null>} bot -> the proxy it was last given by setProxy (null for none), kept in memory so that a screen that starts again hands it to its new bridge */
  const wanted = new Map();
  const reaped = (argv, { keep = false, screen = 0 } = {}) => ['/usr/bin/python3', '-I', '-c', S.REAPER, 'botdot-run', ...(keep ? ['--keep'] : []), ...(screen ? ['--screen', String(screen)] : []), '--', ...argv];
  const asRoot = (script, args, seconds = 30) => exec(['sh', '-c', script, 'sh', ...args], { seconds, user: null, env: { HOME: '/root' } });
  // The end of a screen: as root, with no ready() and no kit. Ending or resting a screen never prepares the PC (the user `box`
  // with sudo) nor puts the kit on it: a PC that is linked and used by no bot is not touched, and what is not set up has no
  // screen to end (the scripts find nothing and finish). The facade ends a screen of no known place on both computers, so this
  // runs on a PC that no bot uses (ADR 332, #2124 review). A PC that is away or not linked answers with its words, as exec does.
  async function endAsRoot(script, args, seconds = 30) {
    try {
      const r = await pc.run({ argv: ['sh', '-c', script, 'sh', ...args], cwd: '/', env: { HOME: '/root', TZ: timeZone() }, timeoutMs: seconds * 1000 });
      return { code: r.timedOut ? 124 : r.exit, error: undefined };
    } catch (e) {
      return { code: null, error: said(e), why: e?.code };
    }
  }
  // The firewall table is there before a screen's services start: loaded again when it is gone, and when it can't be, nothing starts and
  // the tool fails with the reason (ADR 332). Run as root without ready() and the kit, as the end of a screen is.
  async function firewallUp() {
    const r = await endAsRoot(FIREWALL, []);
    if (r.error) throw Object.assign(new Error(r.error), { code: r.why });
    if (r.code !== 0) throw Object.assign(new Error(FIREWALL_GONE), { firewall: true });
  }
  /** A call that a PC that is away or gone answers with its words, as every tool of the PC does. */
  const said_ = (e) => Object.assign(new Error(said(e)), { code: e?.code });

  // ---------- computer-server: call 6 ----------

  /** A request to the screen's computer-server. → { ok, text } as lib/computers.js request; throws when the PC is away. */
  async function http(s, pathname, body, { timeoutSeconds = 120 } = {}) {
    try {
      const r = await pc.request({
        port: s.api, method: body === undefined ? 'GET' : 'POST', path: pathname, headers: { 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), timeoutMs: (timeoutSeconds + 15) * 1000,
      });
      const ok = r.status >= 200 && r.status < 300;
      return { ok, text: ok ? r.text : r.text.trim() };
    } catch (e) {
      if (e?.code === 'failed') return { ok: false, text: e.message };
      throw said_(e);
    }
  }
  // Nothing listening is "not up"; a PC that is away, or a connector too old for call 6, is said at once (ADR 331).
  const screenUp = (s) => http(s, '/status', undefined, { timeoutSeconds: 3 }).then((r) => r.ok, (e) => { if (e?.code === 'away' || e?.code === 'old-connector') throw e; return false; });
  async function waitReady(s, timeoutMs = 120_000) {
    for (let waited = 0; waited < timeoutMs; waited += 1500) {
      if (await screenUp(s)) return;
      await sleep(1500);
    }
    throw new Error("The bot's screen did not start in time");
  }

  // ---------- the bridge of the browser: call 1 ----------

  /** One op to the bridge of the screen's browser. → the bridge's answer, `{ ok: false, error }` when nothing answered. */
  async function helperAsk(s, payload) {
    const r = await exec(['/usr/bin/python3', '-I', '-c', S.TYPE_SECRET, s.socket], { seconds: 60, user: BROWSER_USER, env: { HOME: `/home/${BROWSER_USER}` }, input: JSON.stringify(payload) });
    if (r.code == null) return { ok: false, error: r.error || "Couldn't reach the bot's browser." };
    try { return JSON.parse(String(r.stdout).trim().split('\n').pop()); } catch { return { ok: false, error: 'The browser gave an unexpected answer.' }; }
  }
  async function startBrowserBridge(s) {
    await firewallUp();
    await pc.start({
      argv: reaped(['/usr/local/bin/camoufox-browser', '--serve', s.display, s.bot], { screen: s.n }), user: BROWSER_USER, cwd: '/',
      env: { HOME: `/home/${BROWSER_USER}`, DISPLAY: s.display, TZ: timeZone(), XDG_CACHE_HOME: CAMOUFOX_CACHE, BOTDOT_LOCALE: browserLocale() },
    });
  }
  const bridgeRestarts = new Map(); // screen number -> start times, ms
  const reviving = new Map(); // screen number -> its restart under way
  async function reviveBridge(s) {
    await sleep(1500);
    const again = await helperAsk(s, { op: 'where' });
    if (!again?.down) return 'up';
    const recent = (bridgeRestarts.get(s.n) || []).filter((at) => now() - at < 10 * 60_000);
    if (recent.length >= BRIDGE_RESTARTS) return { ok: false, error: BRIDGE_KEEPS_STOPPING };
    bridgeRestarts.set(s.n, [...recent, now()]);
    try { await startBrowserBridge(s); } catch (e) { return { ok: false, error: `The browser has stopped, and botdot couldn't start it again: ${said(e)}` }; }
    console.warn(`[own-pc] the browser bridge of screen ${s.n} was down and is started again`);
    return { ok: false, error: BRIDGE_STARTED_AGAIN };
  }
  async function askBridge(botId, payload) {
    await ensure(botId);
    const s = ports(botId);
    const r = await helperAsk(s, payload);
    if (!r?.down) return r;
    // One restart at a time a screen: calls that find it down together share it.
    if (!reviving.has(s.n)) reviving.set(s.n, reviveBridge(s).finally(() => reviving.delete(s.n)));
    const revived = await reviving.get(s.n);
    return revived === 'up' ? helperAsk(s, payload) : revived;
  }

  // ---------- starting, resting and ending a screen ----------

  async function startScreen(s) {
    if (!(await screenUp(s))) {
      // What is left of an earlier start of this screen ends first, so that no second desktop runs beside the new one.
      await asRoot(S.REST_SCREEN, [String(s.n), s.bot]);
      await firewallUp();
      // A bot that has no proxy (none was set for it, or null was) has any proxy file left on this number taken away first (a
      // deleted bot's, whose screen could not be ended), so that its browser never goes out through it. A bot with a proxy keeps
      // its file, and the proxy is handed to its new bridge again below, as setProxy does (the PC may have come back since).
      if (!wanted.get(s.bot)) await exec(['rm', '-f', '--', `/home/${BROWSER_USER}/proxy-${s.n}.json`], { seconds: 30, user: BROWSER_USER, env: { HOME: `/home/${BROWSER_USER}` } });
      await exec(['mkdir', '-p', '--', s.workdir], { seconds: 30 });
      await pc.start({
        argv: reaped(['/usr/bin/supervisord', '-n', '-c', SCREEN_CONF], { screen: s.n }), user: 'box', cwd: '/',
        env: { HOME: home, TZ: timeZone(), SCREEN: String(s.n), SCREEN_DISPLAY: s.display, VNC_PORT: String(s.vnc), NOVNC_PORT: String(s.novnc), API_PORT: String(s.api), WORKDIR: s.workdir },
      });
      await waitReady(s);
      // The desktop blanks its screen after 10 idle minutes; turn that off (it resets on every start).
      await exec(['sh', '-c', 'xset s off; xset s noblank; xset -dpms 2>/dev/null; true'], { seconds: 30, env: { DISPLAY: s.display } });
    }
    await startBrowserBridge(s);
    // A run's proxy is handed to the bridge once (lib/bots.js applyProxy), but the PC can reconnect in the middle of the run, and
    // the bridge of the new connection knows nothing of it: a bot with a proxy never goes out directly, so when the proxy can't
    // be handed again the screen tool fails with the reason, and the next one tries again (ADR 171, ADR 332).
    const proxy = wanted.get(s.bot);
    if (proxy && handed.get(s.bot) !== pc.status().since) {
      const r = await handToBridge(s, s.bot, proxy);
      if (!r.ok) throw new Error(r.error);
    }
  }
  /** The bot's screen is on, started once for each connection of the PC (a PC that rebooted has none). Waits for the kit. */
  async function ensure(botId) {
    await ready();
    const since = pc.status().since;
    if (started.get(botId) === since) return;
    if (!starting.has(botId)) {
      starting.set(botId, (async () => {
        await settleHeld().catch(() => {});
        await kit.ensure();
        await startScreen(ports(botId));
        started.set(botId, since);
        payRest(seatOf(botId).screen); // a screen that is on again is not rested by a rest it was owed before
      })().finally(() => starting.delete(botId)));
    }
    return starting.get(botId);
  }
  /** The rest (or the end) `script` of screen `s` on the PC, and the proxy file taken away after a rest. Throws unless it ran: a PC that is away has rested nothing. */
  async function endOf(s, script) {
    const st = pc.status();
    if (!st.linked) throw Object.assign(new Error(said({ code: 'not-linked' })), { code: 'not-linked' });
    if (!st.connected) throw Object.assign(new Error(said({ code: 'away' })), { code: 'away' });
    const r = await endAsRoot(script, [String(s.n), s.bot]);
    if (r.error) throw Object.assign(new Error(r.error), { code: r.why === 'away' || r.why === 'not-linked' ? r.why : undefined });
    if (r.code !== 0) throw new Error(`the rest of the screen on your own PC exited with ${r.code}`);
    // A rest keeps the proxy file for the account's computer, where a bridge starts again by itself; here it would stay on the PC
    // with the bot's login as long as the bot is off it, so the end takes it away too.
    if (script !== S.END_SCREEN) await endAsRoot(DROP_PROXY_FILE, [String(s.n)]);
  }
  // A rest of a screen, a bridge that only setProxy started or a move off the PC. When it can't run now (the PC is away, or the
  // rest failed) it is owed: the screen is still there, and so are its bridge, its forwarder signed into the bot's proxy and its
  // proxy file, so the rest runs on the PC's next connection, or before the bot's screen starts again (settleHeld). A PC that is
  // away is no error for the caller; a rest that failed is.
  async function end(botId, script) {
    started.delete(botId);
    handed.delete(botId); // its bridge is gone, and the proxy file with it: the next one is handed the proxy again
    const s = ports(botId);
    try {
      await endOf(s, script);
    } catch (e) {
      if (e?.code === 'not-linked') return; // no PC, no screen on it
      oweRest(botId, seatOf(botId).screen);
      if (e?.code === 'away') return;
      throw e;
    }
    payRest(seatOf(botId).screen);
  }
  const restScreen = (botId) => end(botId, S.REST_SCREEN);
  // A deleted bot's screen ends for good: when that can't be done now (the PC is away, or the end failed) this throws, and the
  // caller keeps the screen's number out of use until settleHeld has run the end (#2124 review).
  async function freeScreen(botId) {
    started.delete(botId);
    handed.delete(botId);
    wanted.delete(botId);
    const s = ports(botId);
    await endScreen(s);
  }
  /** END_SCREEN for screen `s` on the PC. Throws unless it ran and finished: a PC that is away has not ended anything. A PC that
   *  is not linked has no screen to end, as endOf has it (a server that never linked one is asked to end the screens of bots of
   *  unknown place, and a number held for a PC that never connects would never be free). */
  async function endScreen(s) {
    if (!pc.status().linked) return;
    if (!pc.connected()) throw Object.assign(new Error(said({ code: 'away' })), { code: 'away' });
    const r = await endAsRoot(S.END_SCREEN, [String(s.n), s.bot]);
    if (r.error) throw new Error(r.error);
    if (r.code !== 0) throw new Error(`the end of the screen on your own PC exited with ${r.code}`);
  }
  // The ends owed by deleted bots whose screen could not be ended then (computer-screens.js hold): each runs when the PC is
  // there, and only then is its number free. One run at a time. A number whose end fails stays held, and is tried again with
  // the PC's next connection.
  let settling = null;
  function settleHeld() {
    if (!held().length && !owedList().length) return Promise.resolve();
    if (!settling) {
      settling = (async () => {
        for (const { bot, screen } of held()) {
          try {
            await endScreen(screenPorts({ bot, screen }));
            release(screen);
          } catch (e) {
            if (e?.code === 'away') return;
            console.warn(`[own-pc] couldn't end the screen of deleted bot ${bot}: ${e.message}`);
          }
        }
        // The rests of bots that still have a screen number: before a screen of theirs starts, so a rest never ends a new one.
        for (const { bot, screen } of owedList()) {
          try {
            await endOf(screenPorts({ bot, screen }), S.REST_SCREEN);
            payRest(screen);
          } catch (e) {
            if (e?.code === 'away' || e?.code === 'not-linked') return;
            console.warn(`[own-pc] couldn't rest the screen of ${bot}: ${e.message}`);
          }
        }
      })().finally(() => { settling = null; });
    }
    return settling;
  }
  async function screenState(botId) {
    if (!pc.connected()) return { state: 'away' };
    // A connector without call 7 can show no screen: said as it is, not as a screen that is off (#2125).
    if (!pc.answers('stream')) return { state: 'old' };
    if (!hasScreen(botId)) return { state: 'off' };
    try { return { state: (await screenUp(ports(botId))) ? 'running' : 'off' }; } catch { return { state: 'away' }; }
  }

  // ---------- what a bot does on its screen ----------

  const request = async (botId, pathname, body, opts) => { await ensure(botId); return http(ports(botId), pathname, body, opts); };
  const typeSecret = (botId, payload) => askBridge(botId, payload);
  const browserTool = (botId, payload) => askBridge(botId, payload);
  // A program on the bot's own screen, detached, in its own folder; it and what it starts carry the screen in SCREEN and
  // end with it.
  async function startProgram(botId, command) {
    await ensure(botId);
    const s = ports(botId);
    try {
      await pc.start({
        argv: reaped(['sh', '-c', inFolder, 'sh', s.workdir, command], { keep: true, screen: s.n }), user: 'box', cwd: '/',
        env: { DISPLAY: s.display, SCREEN: String(s.n), HOME: home, TZ: timeZone(), ...gitEnv(s) },
      });
    } catch (e) { throw said_(e); }
  }

  // The bot's proxy (ADR 171), or null for none, to the bridge of its screen, which keeps it for its browser and for the
  // forwarder its commands use. With one, the bridge is started for it when it isn't running, also without the screen;
  // without one, a bridge that isn't running loses the kept one all the same. A PC without the kit has no bridge and no
  // proxy to take away. → { ok, error? }: with a proxy that can't be had, nothing is run or sent directly.
  async function setProxy(botId, proxy) {
    wanted.set(botId, proxy || null); // also when it can't be handed now: the next screen that starts tries again
    try { await ready(); } catch (e) { return { ok: false, error: said(e) }; }
    await settleHeld().catch(() => {}); // a rest this bot is owed runs before its bridge starts, never after
    try { if (proxy) await kit.ensure(); else if (!(await kit.has())) return { ok: true }; } catch (e) {
      // A bot with a proxy has it on its browser's bridge, so its commands wait for the kit: they don't work meanwhile.
      if (proxy && e.step) return { ok: false, error: `The screen setup on your own PC failed at "${e.step}", and your proxy is on its browser, so your commands can't run until it is fixed: tell the owner (its log is /opt/botdot/kit.log there).` };
      return { ok: false, error: e.message };
    }
    // "No proxy" isn't waited for (lib/bots.js applyProxy): a proxy given since is not taken away by it.
    if (!proxy && wanted.get(botId)) return { ok: true };
    const r = await handToBridge(ports(botId), botId, proxy);
    if (r.ok && proxy) payRest(seatOf(botId).screen); // its bridge is on again: the rest it was owed is moot
    return r;
  }
  // Before a command through the bot's proxy: its proxy is on its bridge on this connection of the PC (ADR 171, ADR 332). The run's
  // proxy was handed once as the run started, and a PC that reconnected or a bridge that rested since has no forwarder for the
  // command to go through, so it is handed again (as a screen that starts does), once for each connection, with the calls of
  // commands that wait together sharing one. A bot with a proxy never goes out without it: when it can't be had the command
  // fails with the reason, and the next one tries again. → { ok, error? }
  const handing = new Map();
  function ensureProxy(botId) {
    const proxy = wanted.get(botId);
    if (!proxy) return Promise.resolve({ ok: false, error: "The bot's proxy was not handed to your own PC, so this did not run and nothing went out directly." });
    if (pc.connected() && handed.get(botId) === pc.status().since) return Promise.resolve({ ok: true });
    if (!handing.has(botId)) handing.set(botId, setProxy(botId, proxy).finally(() => handing.delete(botId)));
    return /** @type {Promise<{ ok: boolean, error?: string }>} */ (handing.get(botId));
  }
  // The proxy (or null) to the bridge of screen `s`, started for it when it isn't running. Without one, a bridge that isn't
  // running has its file taken away, and is asked once more after: one that was starting may have read the file before it
  // went, and answers now (#2320). → { ok, error? }
  async function handToBridge(s, botId, proxy) {
    const payload = { op: 'proxy', proxy };
    const taken = () => { if (proxy) handed.set(botId, pc.status().since); else handed.delete(botId); return { ok: true }; };
    for (let attempt = 0; attempt < 3; attempt++) {
      let r = await helperAsk(s, payload);
      if (r?.proxyTaken) return taken();
      if (!proxy && r?.down) {
        await exec(['rm', '-f', '--', `/home/${BROWSER_USER}/proxy-${s.n}.json`], { seconds: 30, user: BROWSER_USER, env: { HOME: `/home/${BROWSER_USER}` } });
        r = await helperAsk(s, payload);
        if (r?.proxyTaken || r?.down) return taken();
      }
      // No proxy ends or starts no bridge (every run tells it, #2320): one that answers otherwise is only logged.
      if (!proxy) return { ok: false, error: r?.error || "The bot's browser didn't take that it has no proxy." };
      if (r?.ok === false && /proxy/i.test(r.error || '')) return r; // it took the op, and refused this proxy
      if (!r?.down) await exec(['sh', '-c', S.BRIDGE_OF_SCREEN, 'sh', String(s.n), s.bot], { seconds: 30, user: BROWSER_USER, env: { HOME: `/home/${BROWSER_USER}` } });
      try { await startBrowserBridge(s); } catch (e) { if (e?.firewall) return { ok: false, error: e.message }; }
      for (let i = 0; i < 25 && (await helperAsk(s, { op: 'where' }))?.down; i++) await sleep(200);
    }
    return { ok: false, error: "Couldn't hand the proxy to the bot's browser." };
  }
  // What a bot's commands get with a proxy: its bridge's forwarder on the PC's loopback, which signs into the bot's proxy.
  const proxyEnv = (botId) => {
    const url = `http://127.0.0.1:${ports(botId).proxy}`;
    const vars = { HTTP_PROXY: url, HTTPS_PROXY: url, ALL_PROXY: url, NO_PROXY: 'localhost,127.0.0.1,::1' };
    return Object.fromEntries(Object.entries(vars).flatMap(([k, v]) => [[k, v], [k.toLowerCase(), v]]));
  };

  // The owner's viewer of the bot's screen (#2125, ADR 335): a stream (call 7) to its websockify on the PC's loopback, as the
  // account's computer pipes the viewer to its own (lib/computers.js screenPipe). The screen is up (server.js asks screenState
  // first); a PC that is away, or whose connector is too old, ends the pipe at once with its reason in `why`, and nothing is
  // opened anywhere else.
  const screenPipe = (botId) => pc.stream({ port: ports(botId).novnc });

  return { ensure, request, typeSecret, browserTool, startProgram, setProxy, ensureProxy, proxyEnv, restScreen, freeScreen, settleHeld, screenState, screenPipe, ports, forget: (botId) => { started.delete(botId); } };
}

module.exports = { create, DROP_PROXY_FILE, FIREWALL };
