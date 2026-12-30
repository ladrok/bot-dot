// A bot's computer (its desktop, lib/computers.js): what the owner and the Chief do with it (/api/bots/:id/computer),
// and the bot's own computer tools (/api/vault/session/computer/...). bots.js and vault.js hand their requests on here.
const { NEXT, send, readBody } = require('./http');
const { cutMiddle } = require('../cut-output');
const B = require('../bots');
const vaultHttp = require('../vault-http');
const githubApp = require('../github-app');
const { listed } = require('../asks');
const secretFilesLib = require('../secret-files');
const { oneLine } = require('../prompt-text');
const { tr, trn } = require('../i18n');
const sitesLib = require('../sites');
const siteKit = require('../site-kit');
const leftovers = require('../computer-leftovers');
const { typedText, typeText } = require('../type-text');
const boatLib = require('../boat');
const screenDrop = require('../screen-drop');
const { undone } = require('./files');

// ---------- the account's computer, in the server's words (#107) ----------
// The bots that work on the account's computer: every bot with one.
// (An own PC's bots are not here: a reset, an update and the usage are of the account's computer on this machine, and never touch the PC.)
const users = () => B.bots.list().filter((b) => b.computer === 'linux');
const names = (bots, lang = 'en') => listed(bots.map((b) => oneLine(b.name, 60)), lang);
// What a reset erases, for the confirmation on the web page and in Android and for the Chief's card. lang: the
// language the apps draw it in (ADR 108).
const resetText = (bots, lang = 'en') => `${bots.length ? `${tr(lang, 'It is erased for every bot that works on it: {bots}.', { bots: names(bots, lang) })} ` : ''}${tr(lang, "Lost: its files, the logins in its browser and the programs installed on it. It starts again, fresh, the next time a bot needs it.")}`;
const reset = (lang) => ({ title: tr(lang, "Reset the account's computer?"), yes: tr(lang, 'Reset') });
// What an update keeps, where it is offered.
const update = (lang) => ({
  text: tr(lang, "A newer version of the bots' computer is ready. Updating keeps its files and the logins in its browser; programs the bots installed there are installed again when needed."),
  yes: tr(lang, 'Update'),
});
// A bot's old computer of its own, kept and stopped until its files are copied and it is erased.
const oldFolder = (botId) => `/workspace/${botId}/old-computer`;
// A bot whose own screen is off on the running computer (#134): its commands and files need none, so it starts with the
// bot's next screen tool, or when the owner starts it to watch or take over.
const screenOffWords = (bot, lang) => ({
  text: tr(lang, "{bot}'s screen is off. Its commands and files run without one; it starts with its next screenshot, click or browser, or now if you start it.", { bot: oneLine(bot.name, 60) }),
  start: tr(lang, 'Start its screen'),
});
const oldWords = (bot, state, lang) => ({
  state, folder: oldFolder(bot.id), copy: tr(lang, 'Copy its files'), erase: tr(lang, 'Erase it'),
  text: tr(lang, "{bot}'s old computer of its own is kept, stopped. Copy its files into {folder} on the account's computer, then erase it.", { bot: oneLine(bot.name, 60), folder: oldFolder(bot.id) }),
  confirm: tr(lang, "Erase {bot}'s old computer? What is on it is lost; what you copied into {folder} stays.", { bot: oneLine(bot.name, 60), folder: oldFolder(bot.id) }),
});
// No reset or update under a bot's run on the computer: it would lose what it is doing.
function busyWith() {
  const busy = users().filter((b) => B.isBotRunning(b.id));
  return busy.length ? `Wait until ${names(busy)} ${busy.length === 1 ? 'finishes its run' : 'finish their runs'}: ${busy.length === 1 ? 'it works' : 'they work'} on the computer.` : null;
}

// What each bot uses of it now (#109), in the server's words: the memory and CPU of its screen's processes and of the
// commands it started, most memory first, and what runs on no bot's screen. No share and no limit (AGENTS.md rule 5).
const USAGE_TEXT = "What each bot uses of the account's computer now: the programs of its screen and the commands it started. 100% CPU is one CPU fully used.";
const OTHER = "Not on a bot's screen";
const bytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
const usedText = (u) => (u?.processes ? `${bytes(u.memoryBytes)} memory · ${Math.round(u.cpuPercent)}% CPU` : 'nothing running');
const counted = (u) => ({ memoryBytes: u?.memoryBytes || 0, cpuPercent: u?.cpuPercent || 0, processes: u?.processes || 0, text: usedText(u) });
// What runs on no bot's screen, with its zombies and its largest groups for the Chief (#535). Once
// lib/computer-leftovers.js found it left behind, its line says so, and `leftSince` is when that was first seen.
function otherNow(u) {
  const found = B.computerLeftovers?.found();
  const left = found && leftovers.isLeft(u) ? found : null;
  const text = left ? `Left behind: ${u.processes} processes, ${bytes(u.memoryBytes)} memory, ${Math.round(u.cpuPercent)}% CPU` : usedText(u);
  return { name: OTHER, ...counted(u), text, zombies: u?.zombies || 0, top: u?.top || [], ...(left ? { leftSince: left.since } : {}) };
}
// null when the computer does not run, or the helper could not say: then there is nothing to show.
async function usageNow() {
  let u;
  try { u = await B.computers.usage(); } catch (e) { console.warn(`[computers] couldn't read what the bots use: ${e.message}`); return null; }
  if (u?.state !== 'running' || !u.bots) return null;
  const bots = users().map((b) => ({ id: b.id, name: b.name, ...counted(u.bots[b.id]) })).sort((a, b) => b.memoryBytes - a.memoryBytes);
  return { text: USAGE_TEXT, bots, other: otherNow(u.other || {}) };
}
// Its state for the Chief (#59, #109): Docker's, why its last start failed, and what each bot uses of it.
async function statusNow() {
  const [health, usage] = await Promise.all([B.computers.health(), usageNow()]);
  return { ...health, ...(usage ? { usage } : {}) };
}
// A restart under bots at work ends what they do there: the Chief asks the owner first (#109).
const restartText = (busy, lang = 'en') => trn(lang, busy.length, "{bots} works on it now: what runs there ends, every bot's screen and open programs with it. Its files, logins and installed programs are kept.", "{bots} work on it now: what runs there ends, every bot's screen and open programs with it. Its files, logins and installed programs are kept.", { bots: names(busy, lang) });
// The account's language: a card in Needs you is drawn for the owner, made now.
const here = () => B.settings.get().language;

function create(ctx) {
  const { readyForSecrets, store, bitwarden, asks, secretFiles, audit, irreversibleSteps } = ctx;
  // The account's computer for every bot (#107): /api/computer/reset and /api/computer/update. Only the owner resets
  // it; the Chief asks for that on a card in Needs you (an ask of kind "chief-action" with words of its own), and the
  // owner's yes replays its request here.
  async function ofAccount(req, res, url, { parts, m, by, chiefChat, standing, replay }) {
    if (parts[0] !== 'computer' || parts[2]) return NEXT;
    if (parts[1] === 'status' && m === 'GET') return send(res, 200, await statusNow());
    if (parts[1] === 'restart' && m === 'POST') return restart(res, { by, chiefChat, standing, replay });
    if (m !== 'POST' || !['reset', 'update'].includes(parts[1])) return NEXT;
    if (parts[1] === 'reset' && by === 'chief' && !replay) {
      const a = asks.add({ kind: 'chief-action', botId: null, chatId: chiefChat, method: 'POST', path: 'computer/reset', body: {},
        title: tr(here(), "Reset the account's computer"), meta: resetText(users(), here()), text: tr(here(), "Asks to reset the account's computer"), startedBy: standing()?.startedBy || 'botdot' });
      return send(res, 202, { held: true, id: a.id, say: "Not done: erasing the account's computer waits for the user's OK on a card in Needs you. When they approve, botdot erases it and tells you in this chat. Tell the user in one line that it waits for them; don't ask again." });
    }
    const busy = busyWith();
    if (busy) return send(res, 409, { error: busy });
    for (const b of users()) B.endComputerHold(b.id); // held on for the owner's step (#340): that computer is gone
    if (parts[1] === 'reset') {
      const erased = await B.computers.resetAll();
      return send(res, 200, { state: 'none', erased: erased === 'erased' });
    }
    // Its state now, asked of any bot's: it is the same computer for every bot.
    const now = async () => { const [b] = users(); return b ? (await B.computers.inspect(b.id)).state : 'none'; };
    try {
      const updated = await B.computers.updateAll();
      return send(res, 200, { state: updated === 'updated' ? 'running' : await now(), updated: updated === 'updated' });
    } catch (e) { return send(res, 200, { state: await now(), updated: false, error: e.message }); }
  }
  // Off and on again, for a computer that is stuck or didn't start (#59): the account's, for every bot (#109). It keeps
  // everything on it, so the Chief may do it without an OK while no bot works there; under a bot's run it asks the
  // owner on a card in Needs you, whose yes does it. A start that fails is the answer, not an error: the Chief says why.
  async function restart(res, { by, chiefChat, standing, replay }) {
    const busy = users().filter((b) => B.isBotRunning(b.id));
    if (by === 'chief' && !replay && busy.length) {
      const a = asks.add({ kind: 'chief-action', botId: null, chatId: chiefChat, method: 'POST', path: 'computer/restart', body: {},
        title: tr(here(), "Restart the account's computer"), meta: restartText(busy, here()), text: tr(here(), "Asks to restart the account's computer"), startedBy: standing()?.startedBy || 'botdot' });
      return send(res, 202, { held: true, id: a.id, say: `Not done: ${names(busy)} ${busy.length === 1 ? 'works' : 'work'} on the account's computer now, so restarting it waits for the user's OK on a card in Needs you. When they approve, botdot restarts it and tells you in this chat. Tell the user in one line that it waits for them; don't ask again.` });
    }
    for (const b of users()) B.endComputerHold(b.id); // held on for the owner's step (#340): what was open is gone
    try {
      if (await B.computers.restartAll() === 'none') await B.computers.ensure();
    } catch (e) {
      const [b] = users();
      return send(res, 200, { ok: false, state: b ? (await B.computers.inspect(b.id)).state : 'none', error: e.message });
    }
    return send(res, 200, { ok: true, state: 'running' });
  }
  // The most a bot writes to a file of its computer at once, as JSON: what goes through the docker-helper's 1 MB requests.
  const FILE_MAX_BYTES = 900_000;
  // An entry of the Vault shared with the bot, for a placed file (#253): a login's username and password, or a file's
  // content in base64, with its id and name. Throws with a sentence when it isn't there or isn't shared with the bot.
  function entryFor(botId, ref) {
    const kind = bitwarden.configured() ? bitwarden.listedItem(ref).kind : 'login';
    if (kind === 'file') { const f = bitwarden.file(botId, ref); return { id: bitwarden.listedItem(ref).id, name: f.name, content: f.content }; }
    if (kind !== 'login') throw new Error(`"${ref}" is no login or file: only those go in a file.`);
    const { id } = store().sharedLogin(botId, ref);
    if (bitwarden.configured() && bitwarden.listedItem(ref).id !== id) throw new Error(`Several entries answer to "${ref}": name it by its name in list_logins.`);
    const c = store().credentials(botId, ref);
    return { id, name: c.name, username: c.username || '', password: c.password || '' };
  }
  // What a command run in a bot's computer answers (shell, run-with-login, run-with-ssh-key, run-with-file): its output,
  // each part cut to 20000 characters, its start and its end (lib/cut-output.js), with `hide` blanking the secret out of everything.
  function ranWithSecret(r, hide) {
    if (r.code == null && !r.stdout && !r.stderr) return { ok: false, error: hide(`Couldn't run it: ${r.error || 'no answer from the computer'}`) };
    const cut = (t) => cutMiddle(hide(t || ''), 20000);
    return { ok: true, stdout: cut(r.stdout), stderr: cut(r.stderr), exitCode: r.code ?? null, ...(r.timedOut ? { timedOut: true } : {}), ...(r.error ? { note: hide(r.error) } : {}) };
  }
  // Handed on from bots.js: NEXT when none of them is asked for.
  async function ofBot(req, res, url, r) {
    const { parts, m, id, bot } = r;
    // What the Chief reads to debug it (#59): Docker's state and the last failed start, and its recent logs.
    if (parts[2] === 'computer' && parts[3] === 'status' && m === 'GET') return send(res, 200, await statusNow());
    if (parts[2] === 'computer' && parts[3] === 'logs' && m === 'GET') {
      const lines = Math.max(1, Math.min(500, Math.floor(Number(url.searchParams.get('lines'))) || 100));
      return send(res, 200, await B.computers.logs(id, lines));
    }
    // The desktop of its machine on boat.dev for the owner to watch and take over (#564): a new address each time,
    // for the owner's app alone, or botdot's own viewer of it (ADR 149). Asked again while the owner watches, which keeps the machine on.
    if (parts[2] === 'computer' && parts[3] === 'desktop' && m === 'POST') {
      if (r.by !== 'you') return send(res, 403, { error: "Only the owner's app opens a bot's screen" });
      if (bot.computer !== 'boat') return send(res, 409, { error: 'Its computer is not the Boat PC' });
      if (!B.boatReady()) return send(res, 409, { error: 'The Boat PC is not set up on this machine' });
      // { via: "vnc" }: through botdot's own viewer at /computer/<id>/vnc.html, for a browser that can't show boat.dev's
      // stream (ADR 149): no address of boat.dev reaches the app.
      const { via } = await readBody(req).catch(() => ({}));
      try {
        if (via === 'vnc') {
          const d = await B.boatScreen(id);
          return send(res, 200, d.starting ? { state: 'starting' } : { state: 'running', via: 'vnc' });
        }
        const d = await B.boatDesktop(id);
        return send(res, 200, d.starting ? { state: 'starting' } : { state: 'running', url: d.url, expiresAt: d.expiresAt, drop: screenDrop.config(req.lang, id) });
      } catch (e) { return send(res, 502, { error: `Couldn't open its screen: ${e.message}` }); }
    }
    // "I'm done" (ADR 225): the owner hands the screen back after a step the bot asked them for there, and its last run carries on.
    if (parts[2] === 'computer' && parts[3] === 'done' && m === 'POST') {
      if (r.by !== 'you') return send(res, 403, { error: "Only the owner's app hands a bot's screen back" });
      if (!bot.computer) return send(res, 409, { error: 'This bot has no computer' });
      const status = B.carryOnAfterScreen(id);
      if (status === 'running') return send(res, 409, { error: tr(req.lang, '{name} is working on it already.', { name: bot.name }) });
      if (status === 'none' || status === 'full') return send(res, 409, { error: tr(req.lang, '{name} has nothing to carry on. Write to it in its chat.', { name: bot.name }) });
      return send(res, 200, { ok: true, status, text: tr(req.lang, '{name} carries on.', { name: bot.name }) });
    }
    // The owner answers the card a bot's run made for them to go to its computer (ADR 258): `{ run, answer }`, "done" for
    // "I'm done", "later" for "Not now". The answer is kept on the run and the bot carries on from it, told which.
    if (parts[2] === 'computer' && parts[3] === 'card' && m === 'POST') {
      if (r.by !== 'you') return send(res, 403, { error: "Only the owner's app answers a bot's card" });
      const { run, answer } = await readBody(req).catch(() => ({}));
      if (typeof run !== 'string' || !['done', 'later'].includes(answer)) return send(res, 400, { error: 'Say which run, and answer "done" or "later"' });
      const got = B.answerGoTo(id, run, answer);
      if (got.error === 'none') return send(res, 404, { error: tr(req.lang, 'That card is gone.') });
      if (got.error === 'answered') return send(res, 409, { error: tr(req.lang, 'You answered that card already.'), state: got.state });
      if (got.error === 'running') return send(res, 409, { error: tr(req.lang, '{name} is working on it already.', { name: bot.name }) });
      const carries = ['started', 'queued', 'already_queued'].includes(got.status);
      const text = carries ? (answer === 'done' ? tr(req.lang, '{name} carries on.', { name: bot.name }) : tr(req.lang, '{name} carries on without it.', { name: bot.name })) : tr(req.lang, '{name} has nothing to carry on. Write to it in its chat.', { name: bot.name });
      return send(res, 200, { ok: true, state: answer, status: got.status, text });
    }
    // With the bots that work on it and what a reset erases, what an update keeps when one is offered, and the bot's
    // old computer of its own while it has one (#107): the words the apps draw.
    if (parts[2] === 'computer' && !parts[3] && m === 'GET') {
      // A machine of its own on boat.dev (ADR 088): nothing of the account's computer is about it.
      if (bot.computer === 'boat') return send(res, 200, { kind: 'boat', ...B.boatMachine(id) });
      // The owner's own PC (ADR 331): its state is its connection's, in Settings → Computer; its bot's own screen is "on",
      // "off" (not started yet, or rested after 30 minutes), "away" (#2124) or "old" (its connector can't carry the viewer, #2125).
      if (bot.computer === 'own') {
        const { state: screenState } = await B.computers.screenState(id).catch(() => ({ state: 'away' }));
        // Its screen off on a PC that is there (#2125): the owner may start it to watch it, as for the account's computer (#134).
        return send(res, 200, { kind: 'own', state: (await B.computers.inspect(id)).state, screen: screenState === 'running' ? 'on' : screenState, ...(screenState === 'off' ? { screenOff: screenOffWords(bot, req.lang) } : {}) });
      }
      const { old, ...d } = await B.computers.details(id);
      const screen = d.state === 'running' && bot.computer === 'linux' ? (await B.computers.screenState(id).catch(() => null))?.state : null;
      const bots = users();
      return send(res, 200, {
        ...d, bots: bots.map((b) => ({ id: b.id, name: b.name })), reset: { ...reset(req.lang), text: resetText(bots, req.lang) },
        ...(d.outdated ? { update: update(req.lang) } : {}), ...(old && old !== 'none' ? { old: oldWords(bot, old, req.lang) } : {}),
        ...(screen === 'off' ? { screenOff: screenOffWords(bot, req.lang) } : {}),
      });
    }
    // A bot's computer restarted is the account's (#109), as /api/computer/restart.
    if (parts[2] === 'computer' && parts[3] === 'restart' && m === 'POST') {
      if (bot.computer === 'own') return send(res, 409, { error: 'Its computer is your own PC, which botdot does not restart: the owner restarts it.' });
      if (bot.computer !== 'linux') return send(res, 409, { error: 'This bot has no computer' });
      return restart(res, r);
    }
    if (parts[2] === 'computer' && !parts[3] && m === 'POST') {
      const { action } = await readBody(req);
      if (action === 'start') {
        // Files' own Start (#1747): the bot's machine there, without waiting for its screen. The account's computer never stands in.
        if (bot.computer === 'boat') {
          try { await B.computers.folder(id).start(); } catch (e) {
            console.warn(`[boat] the machine of ${id} didn't start for its files: ${e.message}`);
            const why = boatLib.whyOf(e);
            return undone(res, { why: why === 'key' ? why : null }, "The Boat PC couldn't start. Try again in a moment.");
          }
          return send(res, 200, { state: 'running' });
        }
        try { await B.computers.ensure(id); } catch (e) { if (bot.computer === 'own') return send(res, 409, { error: e.message }); throw e; }
        return send(res, 200, { state: 'running' });
      }
      if (B.isBotRunning(id)) return send(res, 409, { error: 'Wait until the bot finishes its run' });
      // Every bot works on the account's one computer, which stays on for all of them (#104, ADR 035).
      if (action === 'stop') {
        B.endComputerHold(id); // it was kept on for the owner's step: the owner ended that (#340)
        return send(res, 409, { error: "The account's computer stays on: every bot with a computer works on it." });
      }
      // The home of the bot's old computer of its own, copied into its folder on the account's computer (#107).
      if (action === 'copy-old') {
        let r;
        try { r = await B.computers.copyOld(id); } catch (e) { return send(res, 500, { error: e.message }); }
        return r ? send(res, 200, r) : send(res, 409, { error: `${bot.name} has no old computer of its own.` });
      }
      // Erases the bot's old computer of its own, never the account's computer (#104).
      if (action === 'reset') {
        B.endComputerHold(id);
        await B.computers.reset(id);
        const { state } = await B.computers.inspect(id);
        return send(res, 200, { state });
      }
      return send(res, 400, { error: 'Unknown action' });
    }
    return NEXT;
  }
  // The screen and its browser are one run's at a time (#847, ADR 133): the error that names who holds them, or null
  // once they are this run's. Shell and file tools never ask.
  const screenBusy = (session) => (session.runId ? B.computers.holdScreen(session.botId, session.runId) : null);
  // Handed on from vault.js: NEXT when none of them is asked for.
  async function ofSession(req, res, url, { parts, m, session }) {
    // A bot's first computer tool: start its computer now and hand over its address.
    // Start a program on the bot's own desktop, detached (bots can't use Docker themselves).
    if (parts[2] === 'computer' && parts[3] === 'launch' && m === 'POST') {
      const { command } = await readBody(req);
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      if (!command || typeof command !== 'string' || command.length > 4000) return send(res, 400, { ok: false, error: 'Say which program to start' });
      const busy = await screenBusy(session);
      if (busy) return send(res, 200, { ok: false, error: busy });
      try {
        await B.computers.startProgram(session.botId, command);
        return send(res, 200, { ok: true });
      } catch (e) { return send(res, 200, { ok: false, error: `Couldn't start it: ${e.message}` }); }
    }
    // The computer alone: the bot's screen starts with its first tool that needs one (#134). With screen, the screen
    // too: a boat.dev machine's screen tools wait here, as long as its screen kit takes to install (#563).
    if (parts[2] === 'computer' && !parts[3] && m === 'POST') {
      const { screen } = await readBody(req).catch(() => ({}));
      try { await B.computerForRun(session.runId, { screen: screen === true }); return send(res, 200, { ok: true }); } catch (e) { return send(res, 200, { ok: false, error: `Couldn't start the ${screen === true ? 'screen' : 'computer'}: ${e.message}` }); }
    }
    // keep_computer_on: the bot waits for the owner to do a step on its computer, which stays on after this run (#340).
    if (parts[2] === 'computer' && parts[3] === 'hold' && m === 'POST') {
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      try {
        const kept = await B.keepComputerOn(session.runId);
        if (kept === 'always-on') return send(res, 200, { ok: true, text: 'Your computer is set to stay on all the time, so it stays on after you reply anyway.' });
        if (kept === 'own') return send(res, 200, { ok: true, text: 'Your own PC stays on as long as the owner leaves it on, with its programs. Your screen rests after 30 minutes without a screen tool, and starts again with the next one, its browser signed in where it was.' });
        if (kept === 'boat') return send(res, 200, { ok: true, text: 'Your Boat PC stays on after you reply, with everything open on your screen, while the owner watches it and until it is 30 minutes unused.' });
        return send(res, 200, { ok: true, text: "The account's computer stays on after you reply anyway, with everything open on your screen." });
      } catch (e) { return send(res, 200, { ok: false, error: `Couldn't keep the computer on: ${e.message}` }); }
    }
    // go_to_computer: the bot asks the owner to do a step by hand on its computer, as a card under its reply (ADR 258).
    if (parts[2] === 'computer' && parts[3] === 'go' && m === 'POST') {
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      const args = await readBody(req).catch(() => ({}));
      try {
        await B.goToComputer(session.runId, args);
        return send(res, 200, { ok: true, text: "The owner sees the card under your reply. Say in one short line, without the steps, that your screen waits for them, and end your reply: botdot starts you again when they answer it." });
      } catch (e) { return send(res, 200, { ok: false, error: e.message }); }
    }
    // A command for the computer-server (click, type, screenshot, shell…), passed on inside the bot's own computer.
    if (parts[2] === 'computer' && parts[3] === 'cmd' && m === 'POST') {
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      const { command, params = {} } = await readBody(req);
      if (!command || typeof command !== 'string') return send(res, 400, { ok: false, error: 'Say which command' });
      const busy = await screenBusy(session);
      if (busy) return send(res, 200, { ok: false, error: busy });
      // A click or a key on the screen while an irreversible step that was declined or waits is on the page (ADR 107):
      // the page is read as it is now, as long as one is held.
      if (irreversibleSteps.checks(session, command)) {
        const now = await B.computers.browserTool(session.botId, { op: 'snapshot' }).catch(() => null);
        if (now && !now.unread) irreversibleSteps.seen(session, now.ok ? String(now.snapshot ?? '') : ''); // no open page: no step on it
      }
      const held = irreversibleSteps.screenCmd(session, command);
      if (held) return send(res, 200, { ok: false, error: held });
      try {
        await B.computerForRun(session.runId);
        const typed = typedText(command, params);
        if (typed !== null) return send(res, 200, await typeText((body, opts) => B.computers.request(session.botId, '/cmd', body, opts), typed));
        const timeoutSeconds = Math.min(Math.max(120, (Number(params.timeout) || 0) + 15), 615);
        const r = await B.computers.request(session.botId, '/cmd', { command, params }, { timeoutSeconds });
        return send(res, 200, r.ok ? { ok: true, text: r.text } : { ok: false, error: `${command} failed: ${r.text.slice(0, 300)}` });
      } catch (e) { return send(res, 200, { ok: false, error: `${command} failed: ${e.message}` }); }
    }
    // The browser tools (#170): the bot reads and works the page of its Camoufox by refs, through the bridge of its screen.
    if (parts[2] === 'computer' && parts[3] === 'browser' && m === 'POST') {
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      const body = await readBody(req);
      const payload = { op: body.op };
      for (const k of ['ref', 'text', 'key', 'url', 'option']) if (body[k] !== undefined) payload[k] = String(body[k]).slice(0, 10000);
      if (body.seconds !== undefined) payload.seconds = Math.min(Math.max(Number(body.seconds) || 10, 1), 15);
      if (!['snapshot', 'click', 'fill', 'select', 'find', 'press', 'goto', 'wait'].includes(payload.op)) return send(res, 400, { ok: false, error: 'Say which browser tool' });
      // An irreversible step waits for the owner's OK on a card, or is refused (ADR 107): `waits` is that card, which
      // the tool waits on (step/<id>/wait) and then sends this again.
      const gate = irreversibleSteps.before(session, payload);
      if (gate?.refused) return send(res, 200, { ok: false, error: gate.refused });
      if (gate?.waits) return send(res, 200, { ok: true, waits: gate.waits });
      const busy = await screenBusy(session);
      if (busy) return send(res, 200, { ok: false, error: busy });
      try {
        await B.computerForRun(session.runId);
        const r = await B.computers.browserTool(session.botId, payload);
        // the page the next tool acts on; a step done on a page not read yet (`unread`) keeps the last page read
        // browser_find shows the bot only the lines it asked for, and gives botdot the whole page they are of (`page`)
        if (r?.ok && !r.unread && typeof (r.page ?? r.snapshot) === 'string') irreversibleSteps.seen(session, r.page ?? r.snapshot);
        if (r && 'page' in r) delete r.page;
        // open_browser and browser_goto ask for the notes of the website they landed on (ADR 274), after the page is
        // read as it is: the notes are no part of it.
        if (body.arrive === true && r?.ok && !r.unread && typeof r.snapshot === 'string') {
          const notes = B.siteNotesFor(session.runId, r.snapshot, { groupId: session.groupId });
          if (notes) r.snapshot = `${r.snapshot}\n\n${notes}`;
        }
        return send(res, 200, r);
      } catch (e) { return send(res, 200, { ok: false, error: `Couldn't reach the browser: ${e.message}` }); }
    }
    // One slice of a run's wait for the owner's answer on its irreversible step (ADR 107).
    if (parts[2] === 'computer' && parts[3] === 'step' && parts[4] && parts[5] === 'wait' && m === 'GET') {
      const w = await irreversibleSteps.wait(session, parts[4]);
      return send(res, 200, w ? { ok: true, ...w } : { ok: false, error: 'That card is not one of this run.' });
    }
    // run_shell, read_file and write_file (#134): in the bot's folder with `docker exec`, with no screen started for them.
    if (parts[2] === 'computer' && ['shell', 'read', 'write'].includes(parts[3]) && m === 'POST') {
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      const body = await readBody(req);
      const what = parts[3];
      if (what === 'shell' && (!body.command || typeof body.command !== 'string' || body.command.length > 100_000)) return send(res, 400, { ok: false, error: 'Say which command to run' });
      if (what !== 'shell' && (!body.path || typeof body.path !== 'string' || body.path.length > 4096 || body.path.includes('\0'))) return send(res, 400, { ok: false, error: 'Say which file' });
      if (what === 'write' && (typeof body.content !== 'string' || Buffer.byteLength(JSON.stringify(body.content)) > FILE_MAX_BYTES)) return send(res, 400, { ok: false, error: 'Say what to write, at most about 900 KB at once' });
      let r;
      try {
        await B.computerForRun(session.runId, { screen: false });
        if (what === 'shell') {
          const proxied = await B.commandProxy(session.botId); // throws when its proxy can't be had: then it does not run
          r = await B.computers.runShell(session.botId, { command: body.command, timeoutSeconds: Math.min(Math.max(Number(body.timeoutSeconds) || 120, 1), 600), run: session.runId, ...(proxied ? { proxied: true } : {}) });
        }
        else if (what === 'read') r = await B.computers.readFile(session.botId, { path: body.path });
        else r = await B.computers.writeFile(session.botId, { path: body.path, content: body.content });
      } catch (e) { r = { error: e.message }; }
      if (what === 'shell') return send(res, 200, ranWithSecret(r, (t) => t));
      if (r.code !== 0) return send(res, 200, { ok: false, error: `Couldn't ${what} ${body.path}: ${(r.stderr || r.error || 'no answer from the computer').trim().slice(0, 300)}` });
      const note = r.error ? { note: r.error } : {};
      return send(res, 200, what === 'read' ? { ok: true, content: r.stdout, ...note } : { ok: true, ...note });
    }
    // start_interactive_page (#400): a starter template of the site kit, the kit in it, into a new folder of the bot's
    // computer, for it to build an interactive page that looks like botdot.
    if (parts[2] === 'computer' && parts[3] === 'start-page' && m === 'POST') {
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      const body = await readBody(req);
      if (!body.folder || typeof body.folder !== 'string' || body.folder.length > 4096 || body.folder.includes('\0')) return send(res, 400, { ok: false, error: 'Say which new folder to start the page in' });
      const template = body.template === undefined ? 'html' : body.template;
      let files;
      try { files = siteKit.files(template); } catch (e) { if (e.status) return send(res, 200, { ok: false, error: e.message }); throw e; }
      let r;
      try {
        await B.computerForRun(session.runId, { screen: false });
        r = await B.computers.unpackFolder(session.botId, { path: body.folder, tar: siteKit.tar(files).toString('base64') });
      } catch (e) { r = { error: e.message }; }
      if (r.code !== 0) return send(res, 200, { ok: false, error: `Couldn't start the page in ${body.folder}: ${(r.stderr || r.error || 'no answer from the computer').trim().slice(0, 300)}` });
      return send(res, 200, { ok: true, template, files: files.map((f) => f.path) });
    }
    // publish_interactive_page (#399, ADR 072): a folder of the bot's computer, its built site, becomes a new version of
    // an interactive page, listed on this run as a page it saved.
    if (parts[2] === 'computer' && parts[3] === 'publish-page' && m === 'POST') {
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      const body = await readBody(req);
      if (!body.folder || typeof body.folder !== 'string' || body.folder.length > 4096 || body.folder.includes('\0')) return send(res, 400, { ok: false, error: 'Say which folder holds the built page (with index.html at its top)' });
      let r;
      try {
        await B.computerForRun(session.runId, { screen: false });
        r = await B.computers.packFolder(session.botId, { path: body.folder });
      } catch (e) { r = { error: e.message }; }
      if (r.code !== 0) return send(res, 200, { ok: false, error: `Couldn't read ${body.folder}: ${(r.error || r.stderr || 'no answer from the computer').trim().slice(0, 300)}` });
      try {
        const files = sitesLib.untar(Buffer.from(r.tar, 'base64'));
        const { page, created, version } = B.pages.publish(session.botId, { title: body.title, page: body.page, files, tiles: body.tiles, sources: body.sources });
        B.notePage(session.runId, { ...page, botId: session.botId });
        return send(res, 200, { ok: true, page, created, version });
      } catch (e) {
        if (e.status) return send(res, 200, { ok: false, error: e.message });
        throw e;
      }
    }
    // run_with_login: one command in the bot's computer with a saved login in BOTDOT_USERNAME and BOTDOT_PASSWORD,
    // for a login shared with this bot (every login is usable in its computer, ADR 177). With `logins` (#228), up to 8 of
    // them, each in BOTDOT_<NAME>_USERNAME and BOTDOT_<NAME>_PASSWORD, and every one must pass, or no command runs.
    // What comes back has every form of every secret blanked out. The bot controls the command, so this guards
    // against leaks by accident only (docs/decisions/, 2026-10-18).
    if (parts[2] === 'computer' && parts[3] === 'run-with-login' && m === 'POST') {
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      const body = await readBody(req);
      const { command, timeoutSeconds } = body;
      if (!command || typeof command !== 'string' || command.length > 4000) return send(res, 400, { ok: false, error: 'Say which command to run (at most 4000 characters)' });
      const listed = vaultHttp.loginList(body);
      if (listed.error) return send(res, 200, { ok: false, error: listed.error });
      await readyForSecrets(session.botId);
      const used = [];
      const refused = [];
      for (const ref of listed.refs) {
        let creds;
        try { creds = await store().credentials(session.botId, ref); } catch (e) { refused.push(e.message); continue; }
        if (used.some((c) => c.name === creds.name)) { creds.password = null; refused.push(`"${creds.name}" is in logins twice.`); continue; }
        used.push(creds);
      }
      // Two names that make the same variable: the bot couldn't tell their values apart.
      if (listed.several) refused.push(...vaultHttp.loginVarProblems(used));
      const forget = () => { for (const c of used) c.password = null; };
      if (refused.length) { forget(); return send(res, 200, { ok: false, error: refused.join(' ') }); }
      // A GitHub App goes to the computer as its installation token, never its private key (#155).
      try {
        for (let i = 0; i < used.length; i += 1) used[i] = await githubApp.asLogin(used[i]);
      } catch (e) { forget(); return send(res, 200, { ok: false, error: e.message }); }
      const hide = vaultHttp.hideLogins(used);
      const env = listed.several ? vaultHttp.loginEnv(used) : null;
      const seconds = Math.min(Math.max(Number(timeoutSeconds) || 120, 1), 600);
      let r;
      try {
        await B.computerForRun(session.runId, { screen: false });
        r = await B.computers.runWithLogin(session.botId, env
          ? { command, env, timeoutSeconds: seconds, run: session.runId }
          : { command, username: used[0].username || '', password: used[0].password || '', timeoutSeconds: seconds, run: session.runId });
      } catch (e) { r = { error: e.message }; }
      forget();
      console.log(`[vault] ${session.botId} ran a command in its computer with ${used.map((c) => `"${c.name}"`).join(', ')}: ${r.code ?? 'failed'}`);
      return send(res, 200, ranWithSecret(r, hide));
    }
    // run_with_ssh_key: one command in the bot's computer with SSH_AUTH_SOCK set to an ssh-agent that holds an SSH key
    // of the owner's Bitwarden shared with this bot. The private key goes into the agent there (computers.js
    // runWithSshKey) and never to the bot: not in its environment, a file, the answer or the log (docs/decisions/).
    if (parts[2] === 'computer' && parts[3] === 'run-with-ssh-key' && m === 'POST') {
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      const { key, command, timeoutSeconds } = await readBody(req);
      if (!command || typeof command !== 'string' || command.length > 4000) return send(res, 400, { ok: false, error: 'Say which command to run (at most 4000 characters)' });
      if (!bitwarden.configured()) return send(res, 200, { ok: false, error: "SSH keys come from the owner's Bitwarden (its SSH key items), and botdot isn't connected to Bitwarden." });
      await readyForSecrets(session.botId);
      let ssh;
      try { ssh = bitwarden.sshKey(session.botId, key); } catch (e) { return send(res, 200, { ok: false, error: e.message }); }
      const hide = vaultHttp.hideSshKey(ssh.privateKey);
      const seconds = Math.min(Math.max(Number(timeoutSeconds) || 120, 1), 600);
      let r;
      try {
        await B.computerForRun(session.runId, { screen: false });
        r = await B.computers.runWithSshKey(session.botId, { command, privateKey: ssh.privateKey, timeoutSeconds: seconds, run: session.runId });
      } catch (e) { r = { error: e.message }; }
      ssh.privateKey = null;
      console.log(`[vault] ${session.botId} ran a command in its computer with the SSH key "${ssh.name}": ${r.code ?? 'failed'}`);
      return send(res, 200, ranWithSecret(r, hide));
    }
    // run_with_file (#157): one command in the bot's computer with a file of the owner's Bitwarden shared with this bot,
    // at the path in BOTDOT_FILE for that command only (computers.js runWithFile). What comes back has the file blanked
    // out; the bot controls the command, so this guards against leaks by accident only, as for run_with_login.
    if (parts[2] === 'computer' && parts[3] === 'run-with-file' && m === 'POST') {
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      const { file: ref, command, timeoutSeconds } = await readBody(req);
      if (!command || typeof command !== 'string' || command.length > 4000) return send(res, 400, { ok: false, error: 'Say which command to run (at most 4000 characters)' });
      if (!bitwarden.configured()) return send(res, 200, { ok: false, error: "Files come from the owner's Bitwarden, and botdot isn't connected to Bitwarden." });
      await readyForSecrets(session.botId);
      let file;
      try { file = bitwarden.file(session.botId, ref); } catch (e) { return send(res, 200, { ok: false, error: e.message }); }
      const hide = vaultHttp.hideFile(Buffer.from(file.content, 'base64'));
      const seconds = Math.min(Math.max(Number(timeoutSeconds) || 120, 1), 600);
      let r;
      try {
        await B.computerForRun(session.runId, { screen: false });
        r = await B.computers.runWithFile(session.botId, { command, fileName: file.fileName, content: file.content, timeoutSeconds: seconds, run: session.runId });
      } catch (e) { r = { error: e.message }; }
      file.content = null;
      console.log(`[vault] ${session.botId} ran a command in its computer with the file "${file.name}": ${r.code ?? 'failed'}`);
      return send(res, 200, ranWithSecret(r, hide));
    }
    // place_secret_file (#253): secrets of the Vault shared with this bot, written by botdot to a file on the account's
    // computer or on a server over SSH (computers.js placeFile), once the owner allowed that place on a card. Before,
    // the card is asked for, and nothing is read or written. The bot names entries and a path and never gets a value:
    // the answer says only where the file is, or what failed with every secret blanked out.
    if (parts[2] === 'computer' && parts[3] === 'place-secret-file' && m === 'POST') {
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      const body = (await readBody(req)) || {};
      const want = secretFilesLib.request(body);
      if (want.error) return send(res, 200, { ok: false, error: want.error });
      if (!(await readyForSecrets(session.botId))) return send(res, 200, { ok: false, error: "The owner's Bitwarden is locked. Ask them to unlock it in botdot, then try again." });
      const used = [];
      const forget = () => { for (const u of used) { u.password = null; u.content = null; } };
      try {
        for (const ref of want.entries) used.push(entryFor(session.botId, ref));
      } catch (e) { forget(); return send(res, 200, { ok: false, error: e.message }); }
      if (new Set(used.map((u) => u.id)).size !== used.length) { forget(); return send(res, 200, { ok: false, error: 'An entry is named twice.' }); }
      const entries = used.map((u) => ({ id: u.id, name: u.name }));
      const place = secretFilesLib.placeOf({ ...want, botId: session.botId, entries });
      const grant = secretFiles.granted(place);
      if (!grant) {
        forget();
        if (asks.fileDeclined(session.botId, place)) return send(res, 200, { ok: false, error: "The owner said no to this file recently. Don't ask again; do what you can without it." });
        asks.add({ kind: 'vault-file', botId: session.botId, place, entries, target: want.target, sshKey: want.sshKey, path: want.path, mode: want.mode, owner: want.owner, template: want.template || '', reason: body.reason }, { runId: session.runId });
        return send(res, 200, { ok: true, asked: true, text: `Asked the owner to keep ${entries.map((e) => `"${e.name}"`).join(', ')} in ${secretFilesLib.whereOf(want)}. It waits for their OK on a card in your chat and in Needs you; nothing is written yet. Tell them plainly that the card waits. After their yes you are started again: call place_secret_file again with exactly the same arguments.` });
      }
      const hide = vaultHttp.hideLogins(used.filter((u) => u.content === undefined));
      const hideFiles = used.filter((u) => u.content !== undefined).map((u) => vaultHttp.hideFile(Buffer.from(u.content, 'base64')));
      const blank = (t) => hideFiles.reduce((x, h) => h(x), hide(t));
      let ssh = null;
      if (want.sshKey) {
        if (!bitwarden.configured()) { forget(); return send(res, 200, { ok: false, error: "SSH keys come from the owner's Bitwarden, and botdot isn't connected to Bitwarden." }); }
        try { ssh = bitwarden.sshKey(session.botId, want.sshKey); } catch (e) { forget(); return send(res, 200, { ok: false, error: e.message }); }
      }
      let content;
      try { content = secretFilesLib.render(want.template, used); } catch (e) { return send(res, 200, { ok: false, error: blank(e.message) }); } finally { forget(); }
      let r;
      try {
        if (content.length > secretFilesLib.MAX_BYTES) return send(res, 200, { ok: false, error: 'The file would be bigger than 64 KB.' });
        await B.computerForRun(session.runId, { screen: false });
        r = await B.computers.placeFile(session.botId, { path: want.path, mode: want.mode, owner: want.owner, content: content.toString('base64'), ...(ssh ? { host: want.target, privateKey: ssh.privateKey } : {}) });
      } catch (e) { r = { code: null, error: e.message }; } finally {
        content.fill(0);
        if (ssh) ssh.privateKey = null;
      }
      const where = secretFilesLib.whereOf(want);
      console.log(`[vault] ${session.botId} placed ${entries.map((e) => `"${e.name}"`).join(', ')} in ${where}: ${r.code ?? 'failed'}`);
      if (r.code !== 0) return send(res, 200, { ok: false, error: blank(`Couldn't write ${where}: ${(r.stderr || r.error || 'no answer from the computer').trim().slice(0, 500)}`) });
      secretFiles.placed(grant.id);
      audit('secret-file.placed', session.botId, { bot: session.botId, where });
      return send(res, 200, { ok: true, text: `Wrote ${where} (mode ${want.mode}${want.owner ? `, owner ${want.owner}` : ''}) with ${entries.map((e) => `"${e.name}"`).join(', ')}. You never see its content: don't read, print or copy it. Run this again with the same entries and path when the secret changes in Passwords.` });
    }
    // A screenshot of the bot's computer for the owner, attached like a file: a QR code to scan, a 2FA screen…
    if (parts[2] === 'computer' && parts[3] === 'share' && m === 'POST') {
      if (!session.container) return send(res, 200, { ok: false, error: "This bot doesn't have a computer" });
      const { name } = await readBody(req);
      const busy = await screenBusy(session);
      if (busy) return send(res, 200, { ok: false, error: busy });
      try {
        await B.computerForRun(session.runId);
        const r = await B.computers.request(session.botId, '/cmd', { command: 'screenshot', params: {} }, { timeoutSeconds: 60 });
        if (!r.ok) throw new Error(r.text.slice(0, 300));
        const line = r.text.split('\n').find((l) => l.startsWith('data:')); // one SSE-style line, as in computer-mcp.js
        const shot = JSON.parse(line ? line.slice(5) : r.text);
        const b64 = shot.image_data || shot.screenshot || shot.data;
        if (!b64) throw new Error('the screenshot had no image');
        const base = String(name || '').trim().replace(/\.png$/i, '') || 'Screenshot';
        return send(res, 200, { ok: true, file: B.attachFile(session.runId, `${base}.png`, Buffer.from(b64, 'base64')) });
      } catch (e) { return send(res, 200, { ok: false, error: `Couldn't send a screenshot: ${e.message}` }); }
    }
    return NEXT;
  }
  return { ofBot, ofSession, ofAccount };
}

module.exports = { create };
