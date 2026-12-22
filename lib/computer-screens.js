// Each bot has a screen of its own on the account's computer (#105, ADR 035): its own X display, VNC and noVNC
// port, cua computer-server and Camoufox with its own bridge. botdot keeps which screen number each bot has in
// computer-screens.json, so it stays the same across restarts, and frees it when the bot is deleted. A screen is a
// separate work surface, not a wall: every bot still has sudo there.
//
// facade() is what the rest of botdot calls the computer through (bots.js exports it as B.computers): the same
// calls by bot id, with each of a bot's calls handed on to lib/computers.js with its seat, { bot, screen }.
const path = require('path');
const { readJson, writeJson } = require('./jsonfile');
const screenLock = require('./screen-lock');

// As many as lib/computers.js has ports set aside for (screenPorts).
const MAX = 89;

function create(dataDir) {
  const file = path.join(dataDir, 'computer-screens.json');
  const screens = readJson(file, {}); // botId -> screen number, 1..MAX
  const save = () => writeJson(file, screens);
  // The numbers of deleted bots whose screen is still to end on the owner's own PC (it was away, or the end failed): screen
  // number -> the bot it was. Such a number is not given out again until its end has run there (#2124 review): the PC may
  // still run that bot's bridge and desktop, and keeps its proxy file and browser profile. Kept across restarts of botdot.
  const heldFile = path.join(dataDir, 'computer-screens-held.json');
  const held_ = readJson(heldFile, {});
  const saveHeld = () => writeJson(heldFile, held_);
  // The rests of screens on the owner's own PC that could not run then (it was away, or the rest failed): screen number -> the bot
  // whose screen it is. A rest or a move off the PC while it is away leaves the screen there, its bridge still signed into the bot's
  // proxy, so botdot keeps the rest it owes until it has run (#2124 review), across restarts of botdot. The bot keeps its number
  // meanwhile (it is not given out while the bot has it), and a deleted bot's end (hold, free) takes the place of its rest.
  const owedFile = path.join(dataDir, 'computer-screens-owed.json');
  const owed_ = readJson(owedFile, {});
  const owed = () => Object.entries(owed_).map(([screen, bot]) => ({ bot, screen: Number(screen) }));
  const owe = (botId, n) => {
    if (owed_[n] === botId) return;
    owed_[n] = botId;
    writeJson(owedFile, owed_);
  };
  // The rest of screen `n` has run (or has no meaning any more).
  const paid = (n) => {
    if (!(n in owed_)) return;
    delete owed_[n];
    writeJson(owedFile, owed_);
  };
  // Which computer each screen was started on, 'own' (the owner's own PC) or 'linux' (the account's computer): botdot's
  // restart keeps it, so a screen that runs on still rests and ends where it is (#2124 review). Only the screens that
  // run have an entry.
  const startedFile = path.join(dataDir, 'computer-screens-started.json');
  const started_ = readJson(startedFile, {});
  const started = () => ({ ...started_ });
  const setStarted = (botId, kind) => {
    if (kind ? started_[botId] === kind : !(botId in started_)) return;
    if (kind) started_[botId] = kind; else delete started_[botId];
    writeJson(startedFile, started_);
  };

  // The bot's screen, given the lowest free number the first time it needs one.
  function of(botId) {
    if (screens[botId]) return screens[botId];
    const taken = new Set([...Object.values(screens), ...Object.keys(held_).map(Number)]);
    let n = 1;
    while (taken.has(n)) n++;
    if (n > MAX) throw new Error(`All ${MAX} screens of the account's computer are taken`);
    screens[botId] = n;
    save();
    return n;
  }
  // The bot's screen goes back to the free ones; the number it had, or null.
  function free(botId) {
    const n = screens[botId];
    if (!n) return null;
    delete screens[botId];
    save();
    setStarted(botId, null);
    paid(n); // its end (or the hold of its number) is what is owed now
    return n;
  }
  // Like free, but the number stays out of the free ones until release: its end is still to run on the PC. The number, or null.
  function hold(botId) {
    const n = free(botId);
    if (!n) return null;
    held_[n] = botId;
    saveHeld();
    return n;
  }
  const held = () => Object.entries(held_).map(([screen, bot]) => ({ bot, screen: Number(screen) }));
  // The end of a held number has run: it is free again.
  function release(n) {
    if (!(n in held_)) return;
    delete held_[n];
    saveHeld();
  }
  const has = (botId) => !!screens[botId];
  // Whose screen a number is, or null.
  const botOf = (n) => Object.keys(screens).find((id) => screens[id] === n) || null;
  const all = () => Object.keys(screens);
  return { of, free, hold, held, release, owed, owe, paid, has, botOf, all, started, setStarted };
}

// The calls of lib/computers.js that act on one bot's screen: their first argument is its seat. Each starts the screen
// first when it isn't on, also when it ended unused during a long run.
const ON_SCREEN = ['request', 'typeSecret', 'browserTool', 'startProgram'];
// The bot's commands and files (#134): in its folder, with no screen. They neither start it nor keep it on.
const OFF_SCREEN = ['runWithLogin', 'runWithSshKey', 'runWithFile', 'placeFile', 'removePlacedFile', 'runShell', 'readFile', 'writeFile', 'bringOut', 'listUploads', 'putUpload', 'putFile', 'packFolder', 'unpackFolder'];

// A screen nobody used for this long ends (#126): under gVisor its desktop and its browser hold memory of the
// account's computer as long as they run (0.5 to 2.5 GB a screen on hq), memory the account can't get back.
const REST_AFTER_MS = Number(process.env.BOT_DOT_SCREEN_REST_MS) || 30 * 60_000;

// A bot whose computer is on boat.dev (#529, ADR 088): `boat` is lib/boat.js's machines, `kindOf` a bot's computer
// ('none', 'linux' or 'boat'). Its commands and files go to its machine there, which starts with the first of them;
// its screen tools go to that machine's own desktop (#563, ADR 094), and it takes a Vault secret for one command
// (#560, ADR 092). When boat.dev can't start its machine (no key, unreachable, a refusal), its commands and files run
// on the account's computer for the rest of the run, and each says so; its screen and Vault calls are refused
// instead: a boat bot's screen and secrets are never the account's.
const BOAT_CALLS = ['runShell', 'readFile', 'writeFile', 'packFolder', 'unpackFolder'];
const NO_VIEW = "The screen of a Boat PC is watched through its own stream (#564), not here.";
const BOAT_SECRET_CALLS = ['runWithLogin', 'runWithSshKey', 'runWithFile'];
const NO_PLACED_FILE = 'Your computer is a Boat PC, where botdot keeps no file of the Vault: use run_with_login, run_with_ssh_key or run_with_file for one command.';
const NOT_ON_BOAT = "Your computer is a Boat PC: this works on this machine's computer only.";
const NO_MACHINE = (why) => `Your Boat PC couldn't start, and botdot uses a saved secret nowhere else: ${why}`;
const FELL_BACK = "Your Boat PC couldn't start, so this ran on this machine's computer";

// A bot whose computer is the owner's own PC (#2123, ADR 331, #2124, ADR 332): `own` is lib/own-pc-computer.js, `kindOf`
// says 'own'. Its commands and files go to the PC through its connector, and so does its own screen with its browser (it
// starts with its first screen tool, rests after 30 minutes unused and is "running", "off" or "away"); nothing of it ever
// goes to the account's computer or boat.dev. A PC that is away answers every call that it is away, and nothing
// is run elsewhere in its place: no fallback, whatever the bot's other computers are.
//
// nameOf: a bot's name, which its commits on the computer carry (lib/workspace-git.js). moving(botId): what its
// computer tools answer while its files are copied to its new computer (lib/computer-move.js), or null.
function facade(computers, screens, { restAfterMs = REST_AFTER_MS, now = Date.now, boat = null, own = null, kindOf = () => 'linux', nameOf = () => null, moving = () => null, lock = screenLock.create({ now }) } = {}) {
  const seat = (botId) => { const name = nameOf(botId); return { bot: botId, screen: screens.of(botId), ...(name ? { name } : {}) }; };
  const out = { ...computers };
  const onBoat = (botId) => !!boat && kindOf(botId) === 'boat';
  const onOwn = (botId) => !!own && kindOf(botId) === 'own';
  const fellBack = new Set(); // boat bots whose machine didn't start: on the account's computer until it does
  // When each running screen was last used, and how many calls on it are still running (the owner watching it
  // counts as one): a screen in use never ends.
  const usedAt = new Map(); // botId -> ms
  const busy = new Map(); // botId -> calls still running
  const used = (botId) => usedAt.set(botId, now());
  // Which computer each screen was started on, 'own' (the owner's own PC) or 'linux' (the account's computer): a screen
  // rests and ends there, whatever its bot's computer is by then (#2124 review). A bot that moved leaves its screen
  // behind, so a move ends it (leave), and one that is still found there when its bot uses a screen on the new computer
  // is ended then. Kept in computer-screens-started.json, so botdot's restart does not lose it.
  const startedOn = new Map(Object.entries(screens.started?.() || {}).filter(([id, kind]) => (kind === 'own' || kind === 'linux') && screens.has?.(id))); // botId -> 'own' | 'linux'
  const remember = (botId, kind) => { startedOn.set(botId, kind); unknown.delete(botId); screens.setStarted?.(botId, kind); };
  const forget = (botId) => { startedOn.delete(botId); unknown.delete(botId); screens.setStarted?.(botId, null); };
  // The screens of the bots that have a number and no entry: from before botdot kept one, or the data folder's file was
  // lost. Such a screen may run on either computer, so it ends on every computer it could be on, never on the bot's
  // current one alone.
  const unknown = new Set((screens.all?.() || []).filter((id) => !startedOn.has(id)));
  const candidates = () => (own ? ['linux', 'own'] : ['linux']);
  const whereOf = (botId) => (startedOn.has(botId) ? [startedOn.get(botId)] : unknown.has(botId) ? candidates() : []);
  const here = (botId) => (onOwn(botId) ? 'own' : 'linux');
  const endOn = (kind, botId, how) => (kind === 'own' && own ? own[`${how}Screen`](botId) : computers[`${how}Screen`](seat(botId)));
  // At boot, a screen that is on the account's computer with no entry is started on it: the account's computer keeps its
  // screens across botdot's restarts. The own PC is not connected yet: what it runs is found by the fallback above.
  for (const botId of [...unknown]) {
    Promise.resolve().then(() => computers.screenState?.(seat(botId))).then((s) => { if (s?.state === 'running' && unknown.has(botId) && !startedOn.has(botId)) remember(botId, 'linux'); }).catch(() => {});
  }
  const begin = (botId) => {
    busy.set(botId, (busy.get(botId) || 0) + 1);
    used(botId);
    const left = whereOf(botId).filter((kind) => kind !== here(botId));
    remember(botId, here(botId));
    if (left.length) {
      up.delete(botId);
      for (const kind of left) Promise.resolve().then(() => endOn(kind, botId, 'rest')).catch((e) => console.warn(`[computers] couldn't end the screen of ${botId} where it left: ${e.message}`));
    }
  };
  const end = (botId) => { busy.set(botId, busy.get(botId) - 1); used(botId); };
  // A screen still on from before botdot started counts as used now, so it ends too when nothing uses it.
  for (const botId of screens.all?.() || []) used(botId); // where it is is not known yet (bots.js builds this before its bots are read): the computer its bot is on when it ends
  const during = (botId, work) => { begin(botId); return Promise.resolve().then(work).finally(() => end(botId)); };
  // The screens started here and not ended since. A screen botdot did not start (before botdot itself started) is
  // started again by its bot's next call, which finds it up and leaves it as it is.
  const up = new Set();
  // The computer's state for GET /computers (#1107), which every refresh of every open page asks: kept for 5 s, so a
  // list never waits on a docker process of its own. A start, an update, a restart or an erase reads it again at once,
  // and so does a bot's first computer tool while it was not running. Calls that act on the computer read it fresh.
  let stateRead = null; // { at, value: Promise<'none' | 'running' | 'stopped'>, state }
  const stateChanged = () => { stateRead = null; };
  const startsIt = (work) => { const was = stateRead?.state; return Promise.resolve().then(work).finally(() => { if (was !== 'running') stateChanged(); }); };
  out.stateNow = () => {
    if (stateRead && now() - stateRead.at < 5_000) return stateRead.value;
    const read = { at: now(), state: null };
    read.value = Promise.resolve().then(() => computers.inspect()).then((i) => { read.state = i.state; return i.state; }, (e) => { if (stateRead === read) stateRead = null; throw e; });
    stateRead = read;
    return read.value;
  };
  const start = (botId) => startsIt(() => computers.ensure(seat(botId))).then((c) => { up.add(botId); return c; });
  // The screens of an own PC start themselves, once for each connection of the PC (lib/own-pc-screens.js ensure), and the
  // time they are used is kept here with the others, so a screen in use never rests.
  for (const name of ON_SCREEN) {
    out[name] = (botId, ...rest) => (moving(botId) ? Promise.reject(new Error(moving(botId))) : onBoat(botId) ? boat[name](botId, ...rest) : during(botId, async () => {
      if (onOwn(botId)) return own[name](botId, ...rest);
      if (!up.has(botId)) await start(botId);
      return computers[name](seat(botId), ...rest);
    }));
  }
  // A Vault call of a boat bot goes to its machine alone, never to the account's computer, even while that stands in.
  const none = (error) => ({ code: null, stdout: '', stderr: '', timedOut: false, error });
  for (const name of OFF_SCREEN) {
    out[name] = async (botId, ...rest) => {
      if (moving(botId)) return none(moving(botId));
      // A command through the bot's proxy needs the bridge's forwarder on the PC: it counts as using it, so it never rests mid-run.
      if (onOwn(botId)) return rest[0]?.proxied ? during(botId, () => own[name](botId, ...rest)) : own[name](botId, ...rest);
      if (!onBoat(botId)) return computers[name](seat(botId), ...rest);
      if (BOAT_SECRET_CALLS.includes(name)) {
        if (fellBack.has(botId)) return none(NO_MACHINE("its commands run on the account's computer for now"));
        try { return await boat[name](botId, ...rest); } catch (e) {
          console.warn(`[boat] ${botId} works on the account's computer for now: ${e.message}`);
          fellBack.add(botId);
          return none(NO_MACHINE(e.message));
        }
      }
      if (!BOAT_CALLS.includes(name)) return none(name === 'placeFile' || name === 'removePlacedFile' ? NO_PLACED_FILE : NOT_ON_BOAT);
      if (!fellBack.has(botId)) {
        try { return await boat[name](botId, ...rest); } catch (e) {
          console.warn(`[boat] ${botId} works on the account's computer for now: ${e.message}`);
          fellBack.add(botId);
        }
      }
      // The account's proxy is the machine's forwarder's: its command is never run elsewhere, where it would go out directly.
      if (rest[0]?.proxied) return none("Your Boat PC couldn't be reached, and the account's proxy is on that machine only: this command did not run, so nothing went out directly");
      const r = await computers[name](seat(botId), ...rest);
      return r && !r.error ? { ...r, error: FELL_BACK } : r;
    };
  }
  // The bot's folder on its computer as the owner's Files works in it, on whichever computer that is (#1747): `root` its
  // full path there, `on()` whether the computer runs, `start()` for the owner's own tap on Start, `shell`, `put` (a
  // script with a file on its stdin), `bringOut` and `pack` (a folder as a tar), all by botdot's fixed scripts. A Boat PC's is that machine's alone:
  // never started for a look or an upload, and the account's computer never stands in for it.
  out.folder = (botId) => {
    if (!onBoat(botId)) {
      return {
        root: `/workspace/${botId}`,
        on: async () => (await out.inspect(botId).catch(() => ({ state: 'none' }))).state === 'running',
        start: () => out.ensure(botId),
        shell: (o) => out.runShell(botId, o),
        put: (o) => out.putFile(botId, o),
        bringOut: ({ script }) => out.bringOut(botId, { script }),
        pack: (o) => out.packFolder(botId, o),
      };
    }
    const free = (work) => async (o) => (moving(botId) ? none(moving(botId)) : work(o));
    return {
      root: boat.folderPath(botId),
      on: async () => boat.isUp(botId),
      start: async () => {
        if (moving(botId)) throw new Error(moving(botId));
        await boat.ensure(botId);
        fellBack.delete(botId);
      },
      shell: free((o) => boat.folderShell(botId, o)),
      put: free((o) => boat.folderPut(botId, o)),
      pack: free((o) => boat.folderPack(botId, o)),
      bringOut: free(({ script }) => boat.folderShell(botId, { command: script, timeoutSeconds: 120 })),
    };
  };
  // The bot's proxy (ADR 171) to its browser's bridge, without starting its screen: on the account's computer the bridge
  // alone starts for it. On boat.dev the account's proxy goes to the machine's bridge the same way, the bridge alone
  // started for it (ADR 262), and with one it answers ok only when the bridge's forwarder answers on the machine.
  out.setProxy = async (botId, proxy) => {
    if (moving(botId)) return { ok: false, error: moving(botId) };
    // A proxy starts the bridge on the PC with its forwarder, signed into the account's proxy, and puts the login in a file there:
    // it is tracked like a screen (remembered on the PC, used now), so a move off the PC, Remove and a rest reach it (#2124 review).
    // No proxy starts nothing, so there is nothing to track.
    if (onOwn(botId)) return proxy ? during(botId, () => own.setProxy(botId, proxy)) : own.setProxy(botId, proxy);
    if (!onBoat(botId)) return computers.setProxy(seat(botId), proxy);
    const r = await boat.setProxy(botId, proxy);
    // The machine took the proxy, so it is up: its next commands run there, not on the account's computer standing in.
    if (r?.ok && proxy) fellBack.delete(botId);
    return r;
  };
  // The end of a run ends its commands (ADR 131): on the account's computer, and on a boat bot's Boat PC
  // too (ADR 134), where they ran unless the account's computer stood in.
  out.endRun = async (run, botId) => {
    if (botId && onOwn(botId)) return own.endRun(botId, run); // the PC's, by call 3; never the account's computer
    if (botId && onBoat(botId)) await boat.endRun(botId, run).catch((e) => console.warn(`[boat] ${e.message}`));
    return computers.endRun?.(run);
  };
  // The bot's commands and files need its machine only: the account's computer, or its own on boat.dev, started now.
  out.ensureMachine = async (botId) => {
    if (onOwn(botId)) return own.ensureMachine(); // there and set up, or away: said, and never started elsewhere
    if (!onBoat(botId)) return computers.ensure();
    try {
      const id = await boat.ensure(botId);
      fellBack.delete(botId);
      return id;
    } catch (e) {
      console.warn(`[boat] ${botId} works on the account's computer for now: ${e.message}`);
      fellBack.add(botId);
      return computers.ensure();
    }
  };
  // A step of copying the bot's folder (#556), on the account's computer whatever the bot's computer is now: started
  // first for the steps that begin a tar there.
  out.moveFiles = async (botId, step) => {
    if (step.op === 'pack' || step.op === 'write' && !step.offset) await computers.ensure();
    return computers.moveFiles(seat(botId), step);
  };
  // A bot's computer's state (the account's, for any bot's id; an own PC's is its connection's).
  out.inspect = (botId, ...rest) => (botId && onOwn(botId) ? own.inspect() : computers.inspect(botId, ...rest));
  out.screenPipe = (botId) => {
    if (onBoat(botId)) throw new Error(NO_VIEW);
    // The owner watching a screen keeps it from resting, on the own PC as on the account's computer (#2125, ADR 335).
    begin(botId);
    let pipe;
    try { pipe = onOwn(botId) ? own.screenPipe(botId) : computers.screenPipe(seat(botId)); } catch (e) { end(botId); throw e; }
    pipe.once('close', () => end(botId));
    return pipe;
  };
  // One run at a time on a screen and its browser (#847, ADR 133): a boat bot's is its machine's, the account's one for
  // every bot on it; a bot's on this machine's computer is its own, shared only by its own runs. holdScreen takes it
  // for the run (null), or says who holds it after a short wait; releaseScreen lets go of what a run held.
  const screenKey = (botId) => (onBoat(botId) ? `boat:${boat.boxOf(botId)}` : `screen:${botId}`);
  out.holdScreen = async (botId, runId) => {
    const h = await lock.take(screenKey(botId), runId, botId);
    if (!h) return null;
    const who = h.bot === botId ? 'another run of yours' : (nameOf(h.bot) || 'another bot');
    const secs = Math.max(1, Math.ceil(h.freeInMs / 1000));
    return `The screen and browser are in use by ${who}. They are free once it is done, or after ${secs} s without its using them: try again then. run_shell, read_file and write_file work now.`;
  };
  out.releaseScreen = (runId) => lock.release(runId);
  // A bot's first computer tool starts the account's computer and its own screen; without a bot, only the computer.
  // A boat bot's screen is its machine's (#563).
  out.ensure = (...args) => (!args.length ? startsIt(() => computers.ensure()) : onOwn(args[0]) ? during(args[0], () => own.ensureScreen(args[0])) : onBoat(args[0]) ? boat.ensureScreen(args[0]) : during(args[0], () => start(args[0])));
  // The screens unused for longer than the rest time end, each once: their desktop and browser stop, their browser
  // profile and files stay, and a bot's next computer tool starts its screen again. The bots whose screen ended.
  out.restIdle = async () => {
    const ended = [];
    if (boat) await boat.restIdle().catch(() => []);
    for (const [botId, at] of usedAt) {
      if (busy.get(botId) || now() - at <= restAfterMs || !screens.has(botId)) continue;
      const kinds = whereOf(botId);
      usedAt.delete(botId);
      up.delete(botId);
      forget(botId);
      const done = await Promise.all((kinds.length ? kinds : [here(botId)]).map((kind) => endOn(kind, botId, 'rest').then(() => true, (e) => { console.warn(`[computers] couldn't end the idle screen of ${botId}: ${e.message}`); return false; })));
      if (done.some(Boolean)) ended.push(botId);
    }
    return ended;
  };
  // A bot that moved to another computer (or to none): its screen on the one it left ends there, and its next screen
  // tool starts a new one on the new computer. True when a screen was ended.
  out.leave = async (botId) => {
    const now_ = kindOf(botId);
    const kinds = whereOf(botId).filter((kind) => kind !== now_);
    if (!kinds.length) return false;
    // A screen of no known place may still be on the computer the bot is on now: it stays remembered there.
    if (unknown.has(botId) && !startedOn.has(botId) && candidates().includes(now_)) remember(botId, now_);
    else { forget(botId); usedAt.delete(botId); }
    up.delete(botId);
    await Promise.all(kinds.map((kind) => endOn(kind, botId, 'rest').catch((e) => console.warn(`[computers] couldn't end the screen of ${botId} on the computer it left: ${e.message}`))));
    return true;
  };
  // The owner's own PC is being removed: the screens on it end now, while it is still connected to be told. The bots whose
  // screen ended.
  out.endOwnScreens = async () => {
    const ended = [];
    for (const botId of own ? [...new Set([...startedOn.keys(), ...unknown])] : []) {
      if (!whereOf(botId).includes('own')) continue;
      // A screen of no known place may be on this machine's computer: it stays remembered there.
      if (startedOn.has(botId)) { forget(botId); usedAt.delete(botId); } else remember(botId, 'linux');
      up.delete(botId);
      try { await endOn('own', botId, 'rest'); ended.push(botId); } catch (e) { console.warn(`[computers] couldn't end the screen of ${botId} on the own PC: ${e.message}`); }
    }
    return ended;
  };
  // A computer made or started again has no screens on: each starts again with its bot's next call.
  for (const name of ['restartAll', 'updateAll', 'resetAll']) {
    if (computers[name]) out[name] = (...args) => { up.clear(); stateChanged(); return Promise.resolve(computers[name](...args)).finally(() => { up.clear(); stateChanged(); }); };
  }
  // Reading its logs gives it no screen either: without one, they are the computer's alone.
  out.logs = (botId, ...rest) => (onOwn(botId) ? own.logs() : computers.logs(screens.has(botId) ? seat(botId) : null, ...rest));
  // Looking at a bot's screen gives it none: a bot without one yet has its screen 'off' on a running computer.
  out.screenState = async (botId) => {
    if (onOwn(botId)) return own.screenState(botId); // 'running', 'off' or 'away'
    if (screens.has(botId)) return computers.screenState(seat(botId));
    const { state } = await computers.inspect(botId);
    return { state: state === 'running' ? 'off' : state };
  };
  // What each bot uses of the computer (#109), by bot id: a screen that is no bot's now counts as the computer's own.
  out.usage = async () => {
    const { screens: used, other, ...rest } = await computers.usage();
    if (!used) return rest;
    const bots = {};
    const own = { ...other };
    for (const { screen, ...u } of used) {
      const id = screens.botOf(screen);
      if (id) { bots[id] = u; continue; }
      for (const k of ['memoryBytes', 'cpuPercent', 'processes']) own[k] = (own[k] || 0) + u[k];
    }
    return { ...rest, bots, other: own };
  };
  // A deleted bot: its screen ends on the computer, its browser profile goes, and its number is free again. Its
  // folder in /workspace stays, as the other bots' files do.
  out.free = async (botId) => {
    fellBack.delete(botId);
    // A deleted bot's folder on an own PC stays, as the other bots' files do; its screen there ends, when the PC is there.
    if (boat?.has(botId)) await boat.forget(botId).catch(() => {});
    if (!screens.has(botId)) return;
    const kinds = whereOf(botId);
    if (!kinds.length) kinds.push(here(botId));
    // A rest owed on the own PC (it was away) means the screen is still there, though a move or a rest forgot where it
    // started: its end goes to the PC too, which runs it or holds the number, and takes the place of the rest owed.
    if (own && !kinds.includes('own') && screens.owed?.().some((o) => o.bot === botId)) kinds.push('own');
    let ownEnded = true;
    for (const kind of kinds) {
      try {
        await endOn(kind, botId, 'free');
      } catch (e) {
        if (kind === 'own') ownEnded = false;
        console.warn(`[computers] couldn't end the screen of deleted bot ${botId} on the ${kind === 'own' ? 'own PC' : "account's computer"}: ${e.message}`);
      }
    }
    up.delete(botId);
    usedAt.delete(botId);
    forget(botId);
    // A screen that could not be ended on the owner's own PC (away, or the end failed) is still there, with its bridge, its
    // proxy file and its logins: its number waits for the end, which the PC's next connection runs (lib/own-pc-screens.js).
    if (!ownEnded && screens.hold) screens.hold(botId); else screens.free(botId);
  };
  return out;
}

module.exports = { create, facade, MAX };
