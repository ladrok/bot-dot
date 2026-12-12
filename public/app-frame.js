// An interactive page's frame as an app (ADR 353), wherever the web page draws one: a card on the Board (app-card.js) and
// the page in full screen (viewer.js). The frame is a bot's page in a sandbox (ADR 072): it has an opaque origin and
// reaches nothing of botdot's. What it may say to its parent is read here, from the frame that was handed to hold() and
// no other, and everything else it posts is ignored:
//   { botdot: "open", url }       a link out: the owner is shown where it leads first (Pages.askOpen)
//   { botdot: "save", data }      its data: JSON of at most 256 KB, kept by botdot for this page (PUT …/pages/<slug>/data)
//   { botdot: "height", height }  how high its content is, a number, for a card to be as high (kept within limits)
// What it is handed is { botdot: "data", data }: the data kept for the page, when the frame has loaded and when another
// device saved something else (the live feed's `page-data`). Its origin is opaque, so the messages name none ('*'); only
// that frame gets them.
const AppFrame = (() => {
  const SAVE_MAX = 256 * 1024;
  const HEIGHT = { min: 120, max: 720, first: 280 };
  const SAVE_AFTER = 350; // ms: of saves that follow each other within it, the last is sent
  const frames = new Set(); // { el, botId, slug, rev, onHeight, sent }
  const known = new Map(); // `${botId}/${slug}` -> { data, rev }: the data this device last read or saved
  const saving = new Map(); // `${botId}/${slug}` -> { reg, data, timer, busy, again }
  const keyOf = (botId, slug) => `${botId}/${slug}`;
  const route = (botId, slug) => `/bots/${encodeURIComponent(botId)}/pages/${encodeURIComponent(slug)}/data`;
  // This device's own saves come back on the live feed with this, and are not handed back to the frame that made them.
  const me = Math.random().toString(36).slice(2, 12);

  // The address of a page on the sandbox (ADR 072): its host, the account, a signed token and one HTML file. Nothing else is framed.
  const FRAME = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?\/[a-z][a-z0-9-]{1,23}\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/[A-Za-z0-9_@+-][A-Za-z0-9._@+-]{0,99}\.[hH][tT][mM][lL]?$/;
  const isFrame = (url) => FRAME.test(String(url || ''));

  const live = () => { for (const r of frames) if (!r.el.isConnected) frames.delete(r); return frames; };
  const clamp = (h) => Math.min(HEIGHT.max, Math.max(HEIGHT.min, Math.round(h)));
  // Whether a frame's data is JSON of a size botdot keeps (bytes, as botdot counts them).
  function fits(data) {
    let text;
    try { text = JSON.stringify(data); } catch { return false; }
    return typeof text === 'string' && new TextEncoder().encode(text).length <= SAVE_MAX;
  }

  const post = (reg, got) => {
    reg.sent = got.rev;
    reg.version = got.version;
    reg.handed = true;
    try { reg.el.contentWindow?.postMessage({ botdot: 'data', data: got.data }, '*'); } catch { /* the frame is gone */ }
  };

  // The data of a page as botdot has it now. `rev` is what the Board's read said it is: with that revision at hand
  // nothing is asked. A read that said nothing is saved (null) is always asked again: it may be older than a save
  // another device made since, and a frame handed null would start empty and overwrite that save.
  async function read(botId, slug, rev) {
    const key = keyOf(botId, slug);
    const pending = saving.get(key); // a save still on its way is the newest data there is
    if (pending) return { data: pending.data, rev: undefined, version: pending.base };
    const have = known.get(key);
    if (rev !== undefined && have && have.rev === rev) return have;
    const r = await api(route(botId, slug));
    if (saving.has(key)) return read(botId, slug, rev);
    const got = { data: r.data ?? null, rev: r.rev ?? null, version: r.version };
    known.set(keyOf(botId, slug), got);
    return got;
  }

  // The frame loaded: it is handed what is kept for its page; one that gets nothing starts empty. A read that fails (a
  // flaky network, a restarting server) is tried again, ever later, while the frame is there: until the frame is handed
  // its data, what it saves is not kept (see the listener), so an app that started empty never overwrites what was saved.
  const RETRY = [1000, 2000, 4000, 8000, 15000, 30000];
  async function hand(reg, tries = 0) {
    let got;
    try { got = await read(reg.botId, reg.slug, reg.rev); } catch {
      if (reg.el.isConnected) setTimeout(() => hand(reg, tries + 1), RETRY[Math.min(tries, RETRY.length - 1)]);
      return;
    }
    if (reg.el.isConnected) post(reg, got);
  }

  // Takes a frame under its care. onHeight(h) is told a height the frame reports, already within limits. rev: what the
  // Board's read said of its data's revision, when it said.
  // app: false for a botdot without `app-tiles`, which keeps nothing: only the link out is read from the frame.
  function hold(el, { botId, slug, rev, onHeight = () => {}, app = true }) {
    const key = keyOf(botId, slug);
    const open = [...live()].some(r => keyOf(r.botId, r.slug) === key);
    // Keep a rejected edit while its page is open. Reopening starts from the saved copy.
    if (!open && saving.get(key)?.conflict) { saving.delete(key); known.delete(key); }
    const reg = { el, botId, slug, rev, onHeight, app, sent: undefined, handed: false };
    frames.add(reg);
    if (app) el.addEventListener('load', () => hand(reg));
    return reg;
  }

  // What a frame saves goes to botdot a moment after its last save, whole, and one request at a time per page.
  function save(reg, data) {
    const key = keyOf(reg.botId, reg.slug);
    const q = saving.get(key) || { base: reg.version };
    clearTimeout(q.timer);
    Object.assign(q, { reg, data, timer: setTimeout(() => flush(key), SAVE_AFTER) });
    saving.set(key, q);
  }
  async function flush(key) {
    const q = saving.get(key);
    if (!q) return;
    if (q.busy) { q.again = true; return; }
    q.busy = true;
    const { reg, data } = q;
    try {
      const r = await api(route(reg.botId, reg.slug), { method: 'PUT', body: { data, source: me, base: state.features?.includes('app-data-version') ? q.base : undefined } });
      if (saving.get(key) !== q) return; // Reset won while the save was in flight.
      reg.version = q.base = r.version;
      reg.sent = r.rev ?? null;
      const saved = { data, rev: reg.sent, version: r.version };
      known.set(key, saved);
      // The page open in another frame of this device (the Board's card, and the page in full screen) shows it too.
      for (const o of live()) if (o !== reg && keyOf(o.botId, o.slug) === key) post(o, saved);
    } catch (e) {
      if (saving.get(key) !== q) return;
      toast(e.message || tr("Couldn't save what the app keeps"), true);
      // Keep the local copy available for copying. Never replay it onto a newer version.
      if (e.status === 409) { q.conflict = true; q.busy = false; q.again = false; return; }
    }
    q.busy = false;
    if (q.again) { q.again = false; flush(key); } else if (q.data === data) saving.delete(key);
  }

  // The live feed's `page-data`: another device saved or reset a page's data. What this device saved is not told to it again.
  async function told(d) {
    if (!d?.botId || !d.slug || d.source === me) return;
    const key = keyOf(d.botId, d.slug);
    const mine = [...live()].filter((r) => keyOf(r.botId, r.slug) === key);
    known.delete(key);
    if (!mine.length || saving.has(key)) return; // read again when a frame needs it
    let got;
    try { got = await read(d.botId, d.slug); } catch { return; }
    if (saving.has(key)) return;
    for (const r of mine) if (r.el.isConnected && (r.sent !== got.rev || r.version !== got.version)) post(r, got);
  }

  // The page's data was reset from this device. The feed's `page-data` names this device as the source and is not told
  // to it, so every frame of the page here (the Board's card, the page in full screen) is handed nothing kept now, and a
  // save still waiting to go is dropped: it would bring back what was reset.
  function reset(botId, slug, version) {
    const key = keyOf(botId, slug);
    const q = saving.get(key);
    if (q) { clearTimeout(q.timer); saving.delete(key); }
    const got = { data: null, rev: null, version };
    known.set(key, got);
    for (const r of live()) if (keyOf(r.botId, r.slug) === key && r.app) post(r, got);
  }

  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('message', (e) => {
    const reg = [...live()].find((r) => r.el.contentWindow && r.el.contentWindow === e.source);
    const d = e.data;
    if (!reg || !d || typeof d !== 'object') return;
    if (d.botdot === 'open' && typeof d.url === 'string') { if (typeof Pages !== 'undefined') Pages.askOpen(d.url.slice(0, 2000)); return; }
    if (!reg.app) return;
    if (d.botdot === 'height') { if (typeof d.height === 'number' && Number.isFinite(d.height)) reg.onHeight(clamp(d.height)); return; }
    // A save before the frame was handed its data is from an app that does not know what is kept: it is not kept.
    if (d.botdot === 'save' && reg.handed && fits(d.data)) save(reg, d.data);
  });

  return { hold, told, reset, isFrame, HEIGHT, SAVE_MAX, me };
})();
