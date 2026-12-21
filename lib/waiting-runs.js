// A run that waits, inside itself, for the owner's answer on a card in Needs you (ADR 371). What waits is one of four
// callers', each with its own rules and words: an action in a connected app (connector-approvals.js), an irreversible
// step on a bot's computer (irreversible-steps.js), a tool of a run started from a shared room (room-runs.js), and a
// login or card a bot asked for (login-requests.js). Here is what they share, once: a wait opens, a request asks for it
// a slice at a time, it is settled with an answer or by its time running out, it ends with its run, and the feed says
// when a run begins to wait and when its last wait ends. No rule about what the owner allowed is here.
const feed = require('./events');

const WAIT_MS = 10 * 60_000; // how long a run waits for an answer, unless its caller says otherwise
const SLICE_MS = 25_000; // one request of a wait: the bot's tools ask again until it is over
// WAIT_MS, or what a test set in the environment.
const waitMs = (env) => Number(process.env[env]) || WAIT_MS;

// How the feed says it: `run_waits`, and for a turn in a group an event of that group (events.js emitRun, ADR 018). What
// waits with no bot (a Chief turn: its reply is pending meanwhile) says nothing. elsewhere(runId): whether the run
// still waits at another caller, so the end of one wait is not told as the end of them all.
const onFeed = ({ groupOfRun = () => null, elsewhere = () => false } = {}) => (w, on, first = true) => {
  if (!w.botId || !first || (!on && elsewhere(w.runId))) return;
  feed.emitRun('run_waits', groupOfRun(w.runId), { chat: `bot:${w.botId}`, botId: w.botId, runId: w.runId, ...(on ? { waitingFor: 'ok' } : {}) });
};

// active(runId): whether that run is going on, so the end of its wait is still worth saying. say(wait, on, first): a
// wait of a run opened (first: it had none here) or its last one here ended.
function create({ active = () => true, say = onFeed() } = {}) {
  // id of the card -> { id, runId, botId, key, status: 'waiting' | 'allowed' | 'declined' | 'stopped' | …, text }. key:
  // what it waits for, as its caller tells one call from another. An entry stays until its run ends or it is forgotten,
  // so the answer can be fetched after it was given. In memory: no run outlives botdot.
  const waits = new Map();
  const waitsFor = (runId) => !!runId && [...waits.values()].some((w) => w.runId === runId && w.status === 'waiting');
  const clock = (w, ms, giveUp) => { clearTimeout(w.timer); w.timer = ms && giveUp ? setTimeout(giveUp, ms).unref() : null; };
  const wake = (w) => { for (const ear of [...w.ears]) ear(); };

  // A run begins to wait on card `id`; one it already waits on is joined. After `ms` without an answer giveUp() is
  // called, which settles it in its caller's words (no ms: no limit). runId null: no run's wait, and nothing is said.
  function open(id, { runId = null, botId = null, key = null, ms = WAIT_MS, giveUp = null, ...more }) {
    const had = waits.get(id);
    if (had?.runId) return had;
    const first = !waitsFor(runId);
    const w = Object.assign(had || { id, ears: new Set(), timer: null }, more, { runId, botId, key, status: 'waiting', text: null });
    waits.set(id, w);
    clock(w, ms, giveUp);
    if (runId) say(w, true, first);
    return w;
  }
  // The wait on `id` is over: with the owner's answer, or without one ('stopped'). text: what the bot is told. Nothing
  // for one that is over already; with `late`, one that waited in vain is told the answer if it asks again.
  function settle(id, status, text = null, { late = false } = {}) {
    const w = waits.get(id);
    if (late && w?.status === 'stopped') Object.assign(w, { status, text });
    if (!w || w.status !== 'waiting') return;
    clock(w);
    Object.assign(w, { status, text });
    wake(w);
    if (w.runId && active(w.runId) && !waitsFor(w.runId)) say(w, false);
  }
  // One slice of a wait: resolves when it is over, or after `ms` while it still goes on, with { status, text }; null when
  // nothing waits on `id`. early(): looked at each second, true ends the slice sooner.
  async function slice(id, ms = SLICE_MS, early = null) {
    const w = waits.get(id);
    if (!w) return null;
    if (w.status === 'waiting') {
      await new Promise((resolve) => {
        const done = () => { clearTimeout(t); clearInterval(look); w.ears.delete(done); resolve(); };
        const t = setTimeout(done, ms);
        const look = early ? setInterval(() => { if (early()) done(); }, 1000) : null;
        w.ears.add(done);
      });
    }
    return { status: w.status, text: w.text };
  }
  // The same for the run or Chief turn of `session`: null for a card that is not its own.
  const sliceOf = async (session, id, ms) => (session.runId && waits.get(String(id ?? ''))?.runId === session.runId ? slice(String(id), ms) : null);

  // The run of `id` no longer waits for it, but it can still be answered, for `ms` more: whoever else asks goes on waiting.
  function leave(id, { ms, giveUp }) {
    const w = waits.get(id);
    if (!w?.runId || w.status !== 'waiting') return;
    const was = { ...w };
    Object.assign(w, { runId: null, botId: null });
    clock(w, ms, giveUp);
    if (active(was.runId) && !waitsFor(was.runId)) say(was, false);
  }
  function forget(id) {
    const w = waits.get(id);
    if (!w) return;
    clock(w);
    waits.delete(id);
    wake(w);
  }
  // A run ended: whoever still waits in it is told `text`, and its entries go. The run's own end says it to the apps.
  function endRun(runId, text) {
    for (const [id, w] of waits) {
      if (w.runId !== runId) continue;
      if (w.status === 'waiting') Object.assign(w, { status: 'stopped', text });
      forget(id);
    }
  }
  return {
    open, settle, slice, sliceOf, leave, forget, endRun, waitsFor,
    get: (id) => waits.get(id) || null,
    find: (match) => [...waits.values()].find(match) || null,
  };
}

module.exports = { create, onFeed, waitMs, WAIT_MS, SLICE_MS };
