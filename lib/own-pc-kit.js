// @ts-check
// The setup of an own PC's screens, its kit (#2124, ADR 332): deploy/desktop/botdot-own-kit and the repo's own desktop
// files it uses, put on the PC through the connector's calls and run there once per version, as botdot-boat-kit is put
// on a machine on boat.dev (lib/boat.js, ADR 093). Its version is a hash of those files, so a botdot that was updated puts
// a newer kit on the PC once, and a PC that has this one is left alone.
//
//   put   each file into /opt/botdot/kit-src (call 4, as root)
//   start `sh botdot-own-kit <version> <folder>` detached (call 2): it outlives the connector's own restart
//   read  /opt/botdot/kit-version, kit-failed and what runs of the kit (call 1), every few seconds, until it is done
//
// A tool that needs a screen waits for it (ensure); the PC's connection starts it early (early), so a bot finds Camoufox
// there by the time it asks. A kit that failed says its step, and is put again by a screen tool after a while, never at
// every call. There is no fallback: the screen tools of a bot on the PC never go to another computer.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DESKTOP = path.join(__dirname, '..', 'deploy', 'desktop');
// The kit and the files it installs from, as the repo has them.
const KIT = 'botdot-own-kit';
const FILES = [KIT, 'botdot-desktop', 'botdot-screen.conf', 'botdot-xstartup', 'camoufox-browser', 'camoufox.desktop', 'camoufox-helper.desktop', 'botdot-screens.nft'];
const DIR = '/opt/botdot/kit-src';
const OPT = '/opt/botdot';
// What the kit reads of a PC, in one command: an install under way, a failure with the end of the log, or the version.
const STATE = [
  'if pgrep -f "botdot-[o]wn-kit" >/dev/null; then echo installing',
  `elif [ -f ${OPT}/kit-failed ]; then echo failed; cat ${OPT}/kit-failed; tail -n 3 ${OPT}/kit.log 2>/dev/null`,
  `else echo "version $(cat ${OPT}/kit-version 2>/dev/null)"; fi`,
].join('\n');

/** The version of the kit: a hash of its files. @param {(name: string) => Buffer} [read] */
function versionOf(read = (name) => fs.readFileSync(path.join(DESKTOP, name))) {
  const h = crypto.createHash('sha256');
  for (const name of FILES) h.update(`${name}\0`).update(read(name)).update('\0');
  return h.digest('hex').slice(0, 16);
}

/**
 * @param {{ pc: ReturnType<typeof import('./own-pc').create>, read?: (name: string) => Buffer, sleep?: (ms: number) => Promise<void>, now?: () => number, pollMs?: number, installMs?: number, retryMs?: number }} opts
 */
function create({ pc, read = (name) => fs.readFileSync(path.join(DESKTOP, name)), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, pollMs = 5000, installMs = 30 * 60_000, retryMs = 10 * 60_000 }) {
  const version = versionOf(read);
  /** @type {{ since: string | undefined, version: string } | null} */
  let current = null; // the connection this PC was found to have the kit on
  /** @type {{ at: number, step: string, version: string } | null} */
  let failed = null;
  /** @type {Promise<void> | null} */
  let running = null;

  /** What the PC has: 'ready', 'installing', 'failed' (with `step`) or 'none' (another version, or none). */
  async function look() {
    const r = await pc.run({ argv: ['sh', '-c', STATE], cwd: '/', timeoutMs: 30_000 });
    const lines = r.stdout.trim().split('\n');
    if (lines[0] === 'installing') return { state: 'installing' };
    if (lines[0] === 'failed') return { state: 'failed', step: (lines[1] || 'an unknown step').trim().slice(0, 200), log: lines.slice(2).join('\n').slice(0, 600) };
    return lines[0] === `version ${version}` ? { state: 'ready' } : { state: 'none' };
  }
  const sentence = (step) => `The screen setup on your own PC failed at "${step}" (its log is /opt/botdot/kit.log there). Its commands and files work; tell the owner, who can look at that log.`;

  async function send() {
    await pc.run({ argv: ['rm', '-f', '--', `${OPT}/kit-version`, `${OPT}/kit-failed`], cwd: '/', timeoutMs: 30_000 });
    for (const name of FILES) {
      const data = read(name);
      const r = await pc.put({ path: `${DIR}/${name}`, size: data.length, offset: 0, data, upload: crypto.randomBytes(8).toString('hex'), mode: name === KIT ? '755' : '644' });
      if (!r.ok) throw new Error(`botdot couldn't put the screen setup on your own PC: ${r.why}`);
    }
    await pc.start({ argv: ['sh', `${DIR}/${KIT}`, version, DIR], cwd: '/' });
  }

  async function work() {
    const saw = await look();
    if (saw.state === 'ready') return;
    if (saw.state === 'failed' && failed && failed.version === version && now() - failed.at < retryMs) throw Object.assign(new Error(sentence(failed.step)), { step: failed.step });
    if (saw.state !== 'installing') await send();
    let lost = 0;
    for (let waited = 0; ; waited += pollMs) {
      await sleep(pollMs);
      const s = await look();
      if (s.state === 'ready') return;
      if (s.state === 'failed') {
        failed = { at: now(), step: s.step || 'an unknown step', version };
        throw Object.assign(new Error(sentence(failed.step)), { step: failed.step });
      }
      // Neither running nor done nor failed: it was ended from outside (a reboot, a kill). Said after a few looks.
      lost = s.state === 'none' ? lost + 1 : 0;
      if (lost >= 3) throw new Error('The screen setup on your own PC stopped without finishing. Its log is /opt/botdot/kit.log there.');
      if (waited >= installMs) throw new Error(`The screen setup on your own PC is still going after ${Math.round(installMs / 60_000)} minutes: try again in a few minutes.`);
    }
  }

  const api = {
    version,
    files: FILES,
    /** Ready on this PC, waited for when it is not: the kit is put there and run first. Throws what failed. */
    ensure() {
      const since = pc.status().since;
      if (current && current.since === since && current.version === version) return Promise.resolve();
      if (!running) {
        const mine = running = work().then(() => { current = { since, version }; }).finally(() => { if (running === mine) running = null; });
      }
      return running;
    },
    /** Started without waiting, as the PC connects: its first screen tool then finds the kit there or on its way. */
    early() { api.ensure().catch((e) => { if (e?.code !== 'away') console.warn(`[own-pc] the screen setup: ${e.message}`); }); },
    /** Whether this PC has this kit now, asked of it; installs nothing. */
    async has() { return (await look()).state === 'ready'; },
    /** What is known without asking: 'ready', 'installing', 'failed' (with step) or 'unknown'. */
    status() {
      if (current && current.since === pc.status().since && current.version === version) return { state: 'ready' };
      if (running) return { state: 'installing' };
      if (failed && failed.version === version) return { state: 'failed', step: failed.step };
      return { state: 'unknown' };
    },
  };
  return api;
}

module.exports = { create, versionOf, FILES, KIT, DIR };
