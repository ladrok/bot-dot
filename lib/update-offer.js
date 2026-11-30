// A new version that waits for the account is said in its Chief's chat (#1690, ADR 271). The front door decides every switch
// and tells the account its update state on a change and every minute (POST /api/update/offer, lib/routes/update-offer.js):
// { state: "ready" | "moving" | "none", version, from, when, plan, deadline, notes, busy? }. Here the account
//   - keeps one `update` card in Needs you (kind 'update', the Chief's, no bot) while a version waits or moves: Now and
//     Tonight, whose buttons call the front door's own routes with the owner's session, never this server (lib/asks.js
//     updateWords); `moving` says it is moving, `none` takes the card away;
//   - says the version once, as a plain botdot note (chief.post: no turn, not counted in the Chief's daily messages) that
//     lists the What's new titles and names the card (ADR 252), with the same note as `versionUpdate` data for the apps' card, held through quiet hours as lib/backup-alert.js holds
//     what it says;
//   - keeps that note true afterwards (#1804): when the owner picks Now or Tonight, the deadline passes, the account moves
//     and when it has moved, the same message is edited in place (chief.editNote) to say where it stands, as the card in
//     Needs you does, and never says "moves tonight" of an account that has moved.
// What was told and said is kept in data/update-offer.json, so a restart neither repeats nor loses it.
const fs = require('./principal-fs');
const path = require('path');
const reporting = require('./reporting');
const cardRefs = require('./card-refs');
const { tr } = require('./i18n');
const { updateWords } = require('./asks');

const STATES = ['ready', 'moving', 'none'];
const WHENS = ['ready', 'night', 'manual'];
const TITLE_MAX = 80;
const TITLES_KEPT = 5; // the note lists the newest few; the card is where the rest is a tap away (What's new)
const SAID_KEPT = 10; // versions remembered as said
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const plain = (v, max) => (typeof v === 'string' ? v.replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || null : null);

// A title as the note lists it: one line of plain text, with no card id in it (what the front door sends comes from
// What's new, which is ours, but an id in a line would be drawn as a card).
const titleOf = (v) => {
  const text = typeof v === 'string' ? v : typeof v?.title === 'string' ? v.title : '';
  const one = cardRefs.take(text).text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return one.length > TITLE_MAX ? `${one.slice(0, TITLE_MAX - 1)}…` : one;
};

// What the front door said, checked field by field: { state, version, from, when, plan, deadline, notes, busy? }, or it throws
// a 400 with the sentence for the front door's log.
function normalize(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('Say what the update is.');
  if (!STATES.includes(b.state)) throw bad('state is ready, moving or none.');
  if (b.state === 'none') return { state: 'none' };
  const when = b.when === undefined || b.when === null ? 'night' : b.when;
  if (!WHENS.includes(when)) throw bad('when is ready, night or manual.');
  if (b.plan !== undefined && b.plan !== null && b.plan !== 'night') throw bad('plan is night, or none.');
  if (b.busy !== undefined && b.busy !== null && typeof b.busy !== 'boolean') throw bad('busy is true or false.');
  if (b.notes !== undefined && b.notes !== null && !Array.isArray(b.notes)) throw bad('notes is a list.');
  const out = { state: b.state, version: plain(b.version, 40), from: plain(b.from, 40), when, plan: b.plan === 'night' ? 'night' : null };
  const at = typeof b.deadline === 'string' ? Date.parse(b.deadline) : NaN;
  if (Number.isNaN(at)) {
    if (b.state === 'ready') throw bad('deadline is a date.');
    out.deadline = null;
  } else out.deadline = new Date(at).toISOString();
  out.notes = (b.notes || []).slice(0, 20).map(titleOf).filter(Boolean).slice(0, TITLES_KEPT).map((title) => ({ title }));
  if (typeof b.busy === 'boolean') out.busy = b.busy;
  return out;
}

// asks: lib/asks.js. post(message): a Chief message (chief.post), giving the id of its chat. edit(chatId, noteKey, patch): the same
// message with other words (chief.editNote), true when it is still there. running(): the revision this server runs, or a promise of
// it (the image's, else git's): a note says the account moved only when it runs the note's version. quietHours(): the account's (settings). language(): its own.
function create({ dataDir, asks, post, edit = () => false, running = () => null, quietHours = () => ({}), language = () => 'en', now = () => Date.now() }) {
  const FILE = path.join(dataDir, 'update-offer.json');
  const read = () => {
    try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); return j && typeof j === 'object' ? { offer: j.offer || null, said: Array.isArray(j.said) ? j.said : [], waiting: j.waiting || null, note: j.note || null } : { offer: null, said: [], waiting: null, note: null }; } catch { return { offer: null, said: [], waiting: null, note: null }; }
  };
  const write = (j) => fs.writeFileSync(FILE, JSON.stringify(j), { mode: 0o600 });
  const quiet = () => { try { return reporting.inQuietHours(new Date(now()), quietHours()); } catch { return false; } };
  const zone = () => { const z = quietHours()?.timeZone; return typeof z === 'string' && z ? z : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; };
  const keyOf = (o) => o.version || o.deadline || 'update';
  const card = () => asks.list().find((a) => a.kind === 'update') || null;

  // The one card: made when a version waits, told again as it changes (the owner's choice, "Tonight", busy), gone with `none`.
  function sync(o) {
    const had = card();
    if (o.state === 'none') { if (had) asks.drop((a) => a.kind === 'update'); return null; }
    const fields = { state: o.state, version: o.version, from: o.from, when: o.when, plan: o.plan, deadline: o.deadline, busy: o.busy, timeZone: zone() };
    if (!had) return asks.add({ kind: 'update', botId: null, ...fields });
    if (Object.keys(fields).some((k) => JSON.stringify(had[k]) !== JSON.stringify(fields[k]))) asks.mark((a) => a.kind === 'update', fields);
    return card();
  }

  // The note as it reads when the account's update is in `state` ("ready", "moving", or "moved" once it has): its text and the
  // same words as data (docs/api.md, `version-update-card`). `offer` is what the front door last said, `mine` the card in Needs
  // you, `titles` the What's new titles the note was first said with, `version` the revision it names.
  function words(state, { offer, mine, titles, version, lang }) {
    const list = titles.length ? [`${tr(lang, "What's new:")}\n${titles.map((t) => `- ${t}`).join('\n')}`] : [];
    const tail = titles.length ? { heading: tr(lang, "What's new"), notes: titles.map((title) => ({ title })) } : { notes: [] };
    // `versionUpdate` is the same note as data, for the apps that draw it as a card (`version-update-card`, #1759);
    // `text` says the same. Every word is the owner's language; the titles are drawn as plain text. The card is named
    // while it waits or moves, and left out once it is gone.
    const data = (head, body) => ({ head, ...(version ? { version } : {}), body, ...tail, ...(state !== 'moved' && mine ? { cardId: mine.id } : {}) });
    if (state === 'moved') {
      const body = tr(lang, 'The move is done.');
      return { text: [`${tr(lang, 'Your account is on the new version of botdot.')} ${body}`, ...list].join('\n\n'), versionUpdate: data(tr(lang, 'Your account is on the new version of botdot'), body) };
    }
    const w = updateWords(mine || { ...offer, timeZone: zone() }, { lang, now: now() });
    if (state === 'moving') return { text: [`${tr(lang, 'Moving to the new version.')} ${w.body}`, ...list].join('\n\n'), versionUpdate: data(w.title, w.body) };
    return { text: [`${tr(lang, 'A new version of botdot is ready.')} ${w.body}`, ...list].join('\n\n'), versionUpdate: data(tr(lang, 'A new version of botdot is ready'), w.body) };
  }

  function check() {
    const j = read();
    if (!j.waiting || !j.offer || j.offer.state !== 'ready' || quiet()) return;
    const titles = (j.waiting.notes || []).map((n) => n.title).filter(Boolean);
    const mine = card();
    const said = words('ready', { offer: j.offer, mine, titles, version: j.offer.version, lang: language() });
    const chatId = post({ role: 'chief', text: said.text, notice: true, noteKey: j.waiting.key, versionUpdate: said.versionUpdate, ...(mine ? { cards: [mine.id] } : {}) });
    write({ ...j, said: [...j.said.filter((k) => k !== j.waiting.key), j.waiting.key].slice(-SAID_KEPT), waiting: null, note: { key: j.waiting.key, chatId: chatId || null, state: 'ready', titles, version: j.offer.version || null, shown: JSON.stringify(said.versionUpdate) } });
  }

  // The note that was said follows the update (#1804): ready → moving, and the words of "ready" as the owner's choice or the
  // deadline changes them. `j` is read in tell(), and is written there. A note that is gone (deleted chat) is let go.
  // "Moved" is not told here: `none` is also what the front door says of a switch that failed or was kept (settle()).
  function follow(j, o) {
    const n = j.note;
    if (!n || n.state === 'moved' || o.state === 'none') return;
    // Another version is another note. A move says no version while it goes on (the front door's `switching`): it is the one said.
    if (keyOf(o) !== n.key && !(o.state === 'moving' && !o.version)) return;
    rewrite(j, n, o.state, o);
  }

  // Says the note `n` as it stands in `state`, once, and keeps what was said. `j` is written by the caller.
  function rewrite(j, n, state, o) {
    const said = words(state, { offer: o, mine: card(), titles: n.titles || [], version: n.version, lang: language() });
    const shown = JSON.stringify(said.versionUpdate);
    if (shown === n.shown && state === n.state) return;
    try {
      if (!edit(n.chatId, n.key, said)) { j.note = null; return; }
      j.note = { ...n, state, shown };
    } catch (e) { console.error(`[update-offer] ${e.message}`); } // refresh() makes it again
  }

  // `none` after a version was said: the account has moved only if it now runs that version. The front door sends `none` as
  // well after a switch that failed or was rolled back, and then the note must not say it moved. A server that cannot tell
  // what it runs, or a note with no version, says nothing more.
  let missed = { key: null, at: 0 }; // the version the last `none` found not running, and when
  async function settle() {
    const n0 = read().note;
    if (!n0 || n0.state === 'moved' || !n0.version || (missed.key === n0.key && now() - missed.at < 9 * 60_000)) return;
    let revision = null;
    try { revision = await running(); } catch { /* not known */ }
    if (typeof revision !== 'string' || !revision || !(revision.startsWith(n0.version) || n0.version.startsWith(revision))) { missed = { key: n0.key, at: now() }; return; } // asked again by refresh()
    const j = read(); // after the wait: another tell may have been here
    if (!j.note || j.note.key !== n0.key || j.note.state === 'moved' || j.offer) return; // a newer offer came meanwhile
    const before = JSON.stringify(j.note);
    rewrite(j, j.note, 'moved', null);
    if (JSON.stringify(j.note) !== before) write(j);
  }

  // The account keeps its note true by itself (#1804): the front door tells only what changed, never the same words twice, so
  // what it did not say is done here, every ten minutes and a minute after a start: the deadline that passed, an edit that
  // failed, a `none` told before the account could tell what it runs. Gives a promise when it has to ask.
  function refresh() {
    const j = read();
    if (!j.note || j.note.state === 'moved') return;
    if (!j.offer) return settle();
    const before = JSON.stringify(j.note);
    follow(j, j.offer);
    if (JSON.stringify(j.note) !== before) write(j);
  }

  // What the front door says of this account's update. Gives a promise when it has to ask what the server runs (settle()).
  function tell(body) {
    const o = normalize(body);
    const j = read();
    const same = JSON.stringify(j.offer) === JSON.stringify(o);
    sync(o);
    if (o.state === 'ready') {
      const key = keyOf(o);
      // A version said already is not said again; one that waits to be said keeps what it will list.
      if (!j.said.includes(key) && j.waiting?.key !== key) j.waiting = { key, notes: o.notes };
    } else j.waiting = null; // moved, or gone, before the owner's quiet hours ended: the note is moot
    j.offer = o.state === 'none' ? null : o;
    const before = JSON.stringify(j.note);
    follow(j, o);
    if (!same || j.waiting || JSON.stringify(j.note) !== before) write(j);
    check();
    if (o.state === 'none') return settle(); // a promise: the front door's route waits for it, a test may
  }

  const current = () => read().offer;

  function start() {
    const tick = () => { try { check(); Promise.resolve(refresh()).catch((e) => console.error(`[update-offer] ${e.message}`)); } catch (e) { console.error(`[update-offer] ${e.message}`); } };
    setTimeout(tick, 60_000).unref();
    setInterval(tick, 10 * 60_000).unref();
  }

  return { tell, check, refresh, current, start };
}

module.exports = { create, normalize };
