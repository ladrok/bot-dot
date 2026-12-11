// The owner's Board (data/dashboard.json): tiles the Chief puts together when asked, grouped under
// short headings. Each tile is one of a few kinds botdot draws itself on the web and in the apps:
//   switch  on/off with its state (a light), tap to switch
//   button  tap to do one thing ("All lights off")
//   value   a number or a short text (temperature, disk use), tap to refresh
//   list    a few lines (next calendar items)
//   note    a short text (a morning summary)
//   group   holds other tiles (parent: its id): one dot per tile inside, tap opens them below it
//   custom  nothing ready-made: what it shows and does comes only from its blocks
//   page    a bot's page (#451, page: { bot, slug }): its title, its age and its first kpis, chart or lines; a tap
//           opens the page. Shown while the page is there. No sources, no blocks: the page is what it shows.
//
// Any tile can also be built from blocks (see tile-blocks.js): its face (what shows on it), a panel (the pop-up
// a tap opens, with sliders, a colour wheel, switches…), its dot, and what a tap does. It can have more named
// reads than its one read (reads) and named actions its controls run (actions), and a size: small, wide, big
// (two wide, two high) or a whole row. The six kinds above are ready-made looks the blocks can replace.
//
// Where a tile's value comes from (read) and what a tap does (do, or turnOn / turnOff for a switch):
//   http    an API call with a saved login, made by botdot itself (see vault-http.js). No AI, instant.
//   script  a small bash script in its bot's workspace, as that bot. Waits for the owner's OK first.
//   bot     (taps only) a message to its bot, which starts a run.
// A tile without a read source shows the last value its bot (set_tile) or the Chief gave it.
//
// Bots can suggest tiles (suggest_tile), when asked or when they notice the owner often asks for the
// same thing. A suggestion shows faded at the end of the Board and as a card in its bot's chat; it
// becomes a tile only when the owner taps Add (that is the approval, scripts included). After a ✕,
// that bot doesn't suggest that tile again. At most MAX_SUGGESTIONS wait at once.
//
// Values refresh only while someone has the Board open (each GET refreshes the stale ones), and
// straight after a tap; a tile with a chart or an alert keeps reading in the background, at most once a minute.
// New values go out on the live feed as a "dashboard" event.
//
// A value tile can carry an alert (ADR 303, tile-alert.js): { op: above | below | equal | changed, value }, set by chat. The tile keeps whether
// its value is past the mark (`alerts` in the file); passing it is an item of kind `tile` (attention.js), made once per crossing.
const fs = require('fs');
const path = require('path');
const offersLib = require('./offers'); // the record of answered offers (ADR 292)
const { keep: keepWord, approveChange, declineNew } = require('./asks');
const crypto = require('crypto');
const { pickValue } = require('./pick');
const blocks = require('./tile-blocks');
const tileAlert = require('./tile-alert');

const KINDS = ['switch', 'button', 'value', 'list', 'note', 'group', 'custom', 'page'];
const SOURCES = ['http', 'script', 'bot'];
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const ACTIONS = ['do', 'turnOn', 'turnOff'];
const MAX_TILES = 60;
const MAX_LIST = 8;
const MAX_SUGGESTIONS = 3;
const ALERT_GAP_MS = 60 * 60 * 1000; // a tile makes at most one item this often, whatever its value does around the mark
const ALERT_OPEN_MS = 24 * 60 * 60 * 1000; // an item is open this long when the value stays past the mark
const ALERT_READ_MS = 60 * 1000; // a tile with an alert reads no oftener than this while nobody looks
const PAGES_OF_CHIEF = 'chief'; // the Chief's pages are at a bot's page routes with this id (lib/chief.js PAGES_OF)

const text = (v, n) => String(v ?? '').trim().slice(0, n);
// A value too long for its tile ends at the last whole word with an ellipsis, never in the middle of one (#1187).
const cut = (v, n) => {
  const s = String(v ?? '').trim();
  if (s.length <= n) return s;
  const head = s.slice(0, n - 1);
  return `${(/\s/.test(s[n - 1]) ? head : head.replace(/\s+\S*$/, '')).trimEnd() || head}…`;
};

// How often a tile reads again while the Board is open, in seconds, as the owner chose it (#42): 10 seconds to a
// day, 60 when nobody said, and 0 for "only when tapped" (read once, then on a tap or a tap's re-read).
const everyOf = (v) => (v === 0 || v === '0' ? 0 : Math.min(Math.max(Math.round(Number(v)) || 60, 10), 86400));
// How long a picture is kept: a tile read only by hand fetches it again when it is read.
const pictureEvery = (t) => (t.every === 0 ? 86400 : Math.max(t.every || 60, 10));

// One source, checked. where: 'read' or an action name, for the error messages. isRead: it's read, not run on a tap.
function cleanSource(s, where, kind, isRead = where === 'read') {
  if (s == null) return null;
  if (typeof s !== 'object' || Array.isArray(s)) throw new Error(`${where}: give an object with a "type"`);
  const type = SOURCES.includes(s.type) ? s.type : null;
  if (!type) throw new Error(`${where}: type must be one of ${SOURCES.join(', ')}`);
  if (type === 'bot' && isRead) throw new Error(`${where}: a bot can't be a read source. Leave it out and let the bot fill the tile with set_tile.`);
  if (type === 'http') {
    const method = String(s.method || 'GET').toUpperCase();
    if (!METHODS.includes(method)) throw new Error(`${where}: method must be one of ${METHODS.join(', ')}`);
    if (isRead && !['GET', 'POST'].includes(method)) throw new Error(`${where}: use GET (or POST for a query, like Home Assistant's /api/template)`);
    if (s.image && !(isRead && method === 'GET' && where !== 'read')) throw new Error(`${where}: a picture is a named read with GET, e.g. reads: { camera: { type: "http", …, image: true } }`);
    const url = text(s.url, 2000);
    try { if (!/^https?:$/.test(new URL(url).protocol)) throw new Error(); } catch { throw new Error(`${where}: give the full address, e.g. https://home.example.ts.net:8123/api/states/light.living_room`); }
    const headers = {};
    for (const [k, v] of Object.entries(s.headers && typeof s.headers === 'object' ? s.headers : {})) headers[text(k, 100)] = text(v, 2000);
    const login = text(s.login, 200);
    if (!login) throw new Error(`${where}: say which saved login to use`);
    const body = s.body == null ? null : typeof s.body === 'string' ? s.body.slice(0, 20000) : s.body;
    if (Object.values(headers).some((v) => /\{\{\s*(value|rgb|onoff)\s*\}\}/.test(v))) throw new Error(`${where}: {{value}} goes in the address or the body, not in a header`);
    return { type, login, method, url, headers, body, pick: text(s.pick, 200), ...(s.image ? { image: true } : {}) };
  }
  if (type === 'script') {
    const script = String(s.script || '').slice(0, 20001);
    if (!script.trim()) throw new Error(`${where}: write the script`);
    if (script.length > 20000) throw new Error(`${where}: keep the script under 20,000 characters`);
    return { type, script, timeoutSeconds: Math.min(Math.max(Math.round(Number(s.timeoutSeconds) || 20), 1), 120), pick: text(s.pick, 200) };
  }
  const message = text(s.message, 4000);
  if (!message) throw new Error(`${where}: say what to ask the bot`);
  return { type, message };
}

// Every source of a tile: its read and named reads, its tap actions and named actions.
const sourcesOf = (t) => [t.read, ...Object.values(t.reads || {}), ...ACTIONS.map((a) => t[a]), ...Object.values(t.actions || {})].filter(Boolean);
const actionOf = (t, name) => t.actions?.[name] || (ACTIONS.includes(name) ? t[name] : null) || null;
// What needs the owner's OK again when it changes: the scripts.
const scriptsOf = (t) => sourcesOf(t).filter((s) => s.type === 'script').map((s) => s.script);
const needsOk = (t) => scriptsOf(t).length > 0;
// Whether a tap asks "are you sure" first: "off" (a switch, before it turns off), "on" (before it turns on) or
// "always" (any tap that runs something). true is "always"; null, false or "" asks nothing.
const CONFIRMS = ['off', 'on', 'always'];
function confirmOf(v, kind) {
  if (v == null || v === false || v === '') return null;
  const c = v === true ? 'always' : String(v).toLowerCase();
  if (!CONFIRMS.includes(c)) throw new Error(`confirm is one of ${CONFIRMS.join(', ')} (or null to stop asking)`);
  if (c !== 'always' && kind !== 'switch' && kind !== 'custom') throw new Error('confirm "on" or "off" is for a switch; use "always"');
  return c;
}

// What a source said (text; JSON when it is JSON), with its pick applied.
function parseOutput(raw, pick) {
  let data = String(raw ?? '').trim();
  try { data = JSON.parse(data); } catch { /* plain text */ }
  return pickValue(data, pick);
}

// The devices a tile talks to, as Home Assistant entity ids found anywhere in its sources.
const ENTITY = /\b(?:light|switch|fan|cover|climate|media_player|lock|input_boolean|input_number|input_select|number|select|sensor|binary_sensor|vacuum|humidifier|water_heater|valve|siren)\.[a-z0-9_]+/g;
const devicesOf = (t) => [...new Set(sourcesOf(t).flatMap((s) => JSON.stringify(s).match(ENTITY) || []))];

const ON = /^(on|true|1|yes|open|opened|home|playing|unlocked|active|running|heat|cool|auto)$/i;
const UNKNOWN = /^(unavailable|unknown|none|null|)$/i;
const hasReads = (t) => !!t.read || Object.keys(t.reads || {}).length > 0;
// What a read said, as the tile keeps it; an answer too big to keep is left out (a pick makes it smaller).
const keep = (v) => (v !== undefined && JSON.stringify(v).length > 64000 ? '(too long to keep: use pick)' : v);
const short = (v) => (v == null ? '' : typeof v === 'object' ? (v.title ?? v.name ?? v.summary ?? v.message ?? v.text ?? JSON.stringify(v)) : v);

// A value as its tile shows it: switch → true/false/null, value → { text, level }, list → [lines], note → text.
function shape(tile, v) {
  if (tile.kind === 'switch') {
    if (v == null || UNKNOWN.test(String(v))) return null;
    return tile.onValue ? String(v) === tile.onValue : v === true || ON.test(String(v));
  }
  if (tile.kind === 'list') {
    const lines = Array.isArray(v) ? v.map(short) : String(v ?? '').split('\n');
    return lines.map((l) => text(l, 200)).filter(Boolean).slice(0, MAX_LIST);
  }
  if (tile.kind === 'note') return text(Array.isArray(v) ? v.map(short).join('\n') : short(v), 2000);
  if (tile.kind === 'value') {
    const s = cut(Array.isArray(v) ? v.map(short).join(', ') : short(v), 60);
    const n = Number(s);
    let level = null;
    if (s !== '' && Number.isFinite(n) && tile.levels) {
      const { warn, bad } = tile.levels;
      const up = bad >= warn; // "warn at 70, bad at 90" goes up; "warn at 20, bad at 10" goes down
      level = (up ? n >= bad : n <= bad) ? 'bad' : (up ? n >= warn : n <= warn) ? 'warn' : 'ok';
    }
    return { text: s, level };
  }
  return null;
}

// pageKeeps(tileId): the paths of a tile's data whose recent values a bot's page shows (#395, lib/page-blocks.js).
// language(): the account's language, which a waiting tile's buttons are said in (ADR 108).
function create(dataDir, { run, feed, pageKeeps = () => [], language = () => 'en', botName = (id) => id, now = () => new Date(Date.now()), offers: handed = null, onAlerts = () => {} } = {}) {
  const FILE = path.join(dataDir, 'dashboard.json');
  const nowMs = () => now().getTime(); // the clock the tiles' readings and alerts keep
  const iso = () => now().toISOString();
  // The owner's no to a tile a bot suggested is in the record of answered offers, held 90 days (ADR 292); a tile was
  // refused for ever before. What this file held (`declined`) is carried into it once, below.
  const offers = handed || offersLib.create(dataDir, { now }); // `handed`: the bots' own, which leaves out what is left out (ADR 016, ADR 292)
  // A tile is named by its title, and by its address and pick when it reads one: as `same` tells them.
  const tileKeys = (botId, t) => [offersLib.keyOf('tile', botId, t.title), t.read?.url ? offersLib.keyOf('tile', botId, 'url', t.read.url, t.read.pick) : ''].filter(Boolean);
  let data = null;
  const load = () => {
    if (data) return data;
    try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { data = {}; }
    data.sections = Array.isArray(data.sections) ? data.sections : [];
    data.tiles = Array.isArray(data.tiles) ? data.tiles : [];
    data.values = data.values && typeof data.values === 'object' ? data.values : {};
    data.suggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
    data.declined = Array.isArray(data.declined) ? data.declined : []; // [{ botId, title, url }]: not again
    data.home = Array.isArray(data.home) ? data.home : null; // the tiles the owner chose for home, in order; null: automatic
    data.alerts = data.alerts && typeof data.alerts === 'object' && !Array.isArray(data.alerts) ? data.alerts : {}; // by tile id: where its value stands against its alert's mark
    return data;
  };
  let saveTimer = null;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = null;
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(load()), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
  };
  // Tiles' values change often (each read, each tap): those are saved together, a moment later.
  const saveSoon = () => {
    if (saveTimer) return;
    saveTimer = setTimeout(save, 1500);
    saveTimer.unref?.();
  };
  process.on('exit', () => { if (saveTimer) save(); }); // what's waiting isn't lost on a restart
  // An alert's standing is kept only for a tile that is there with an alert: a tile removed or given another leaves nothing behind.
  const pruneAlerts = () => {
    const d = load();
    for (const id of Object.keys(d.alerts)) if (!d.tiles.some((t) => t.id === id && t.alert)) delete d.alerts[id];
  };
  // onAlerts(): the tiles past their mark may have changed, which the agenda must hear of at once (a tile deleted or changed takes its item away).
  const alertsMoved = () => { try { onAlerts(); } catch (e) { console.error(`[board] ${e.message}`); } };
  const changed = () => { pruneAlerts(); save(); feed?.emit('dashboard', { changed: true }); alertsMoved(); };
  // A bot's page as its tile shows it (#451): { bot, slug, title, updatedAt, kind, face, short }, or null when it is
  // gone. ref: { bot, slug } (or the page's title as slug). server.js sets it once the pages are there.
  let pageOf = () => null;

  // A tile as clients see it: its settings (scripts and requests left out), its last value, and its look: the
  // dot, face and panel filled in (tile-blocks.js), and what a tap does (tap: toggle, act, refresh, panel,
  // chat, group or none).
  function view(t) {
    const v = load().values[t.id] || {};
    const acts = ACTIONS.filter((a) => t[a]);
    const size = sizeOf(t);
    const bucket = Math.floor(Date.now() / (pictureEvery(t) * 1000)); // a picture is fetched again this often
    const look = blocks.look(t, { data: v.data || { value: v.value?.text ?? v.value }, shaped: v.value ?? null, history: v.history, times: v.times, at: bucket });
    const tapAction = t.tap && actionOf(t, t.tap);
    if (t.kind === 'page') return pageView(t, look);
    return {
      id: t.id, kind: t.kind, title: t.title, section: t.section, parent: t.parent || null, size, wide: size !== 'small', color: t.color, bot: t.bot, unit: t.unit,
      ...(hasReads(t) ? { every: everyOf(t.every) } : {}), // how often it reads again, for its pop-up to say
      approved: t.approved, createdBy: t.createdBy,
      // What the two buttons of a tile that waits read (docs/api.md, "Decline" and "A change that waits").
      ...(waits(t) ? { change: changeView(t), no: keepWord(language()), yes: approveChange(language()) } : t.approved === false ? { no: declineNew(language()) } : {}),
      ...(t.confirm ? { confirm: t.confirm } : {}), // a tap asks first (docs/api.md, "A tile that asks first")
      tappable: acts.length > 0 || (!!t.read && t.kind === 'value') || ['act', 'toggle', 'refresh', 'panel'].includes(look.tap),
      asks: tapAction ? tapAction.type === 'bot' : acts.some((a) => t[a].type === 'bot'), // a tap starts a run of its bot, not instant
      value: v.value ?? null, at: v.at || null, error: v.error || null,
      ...(t.alert ? { alert: { op: t.alert.op, value: t.alert.value, text: tileAlert.words(t.alert, language()), passed: !!standing(t)?.passed } } : {}),
      // Where its value comes from, quietly ("script · 30 s"); and whether a bot or the Chief wrote it (`ai`).
      ...(hasReads(t) ? { source: sourceWords(t) } : v.by && v.by !== 'you' ? { ai: true } : {}),
      look,
    };
  }
  const sizeOf = (t) => t.size || (t.wide ? 'wide' : 'small');
  // A page's tile (#451): the page's own title, and `page` for the apps to open it ({ bot, slug, updatedAt, kind });
  // its look is the page's first kpis, chart or lines, and a tap does nothing here: the apps open the page.
  function pageView(t, base) {
    const p = pageOf(t.page);
    const size = sizeOf(t);
    return {
      id: t.id, kind: 'page', title: p?.title || t.title, section: t.section, parent: t.parent || null, size, wide: size !== 'small', color: t.color, bot: t.bot,
      approved: true, createdBy: t.createdBy, tappable: !!p, asks: false, value: null, at: p?.updatedAt || null, error: null,
      page: p ? { bot: t.page.bot, slug: p.slug, updatedAt: p.updatedAt, kind: p.kind, ...(p.version ? { version: p.version } : {}) } : null,
      look: { ...base, dot: null, face: p?.face || [], panel: null, tap: 'none', short: p?.short || '' },
    };
  }
  const pageThere = (t) => t.kind !== 'page' || !!pageOf(t.page);
  // The page tile of a page, or null.
  const pageTile = (bot, slug) => load().tiles.find((t) => t.kind === 'page' && t.page?.bot === bot && t.page?.slug === slug) || null;
  // "http · 1 min", "script · 30 s", "script · on tap": its read's type and how often it reads again.
  const sourceWords = (t) => {
    const n = everyOf(t.every);
    const every = t.every === 0 ? 'on tap' : n % 86400 === 0 ? `${n / 86400} d` : n % 3600 === 0 ? `${n / 3600} h` : n % 60 === 0 ? `${n / 60} min` : `${n} s`;
    return `${(t.read || Object.values(t.reads || {})[0]).type} · ${every}`;
  };
  // A change that waits beside an approved tile (ADR 013): `change` on the tile, { tile: the tile as proposed,
  // by, at, chatId? }. The approved tile reads and acts on until the owner answers: everything that runs a tile
  // reads the tile itself, never its change. As the apps get it: the proposed tile with every script it would
  // run, who proposed it and when, and what its two buttons read (docs/api.md, "A change that waits").
  const waits = (t) => t.approved !== false && !!t.change;
  // Whether a tile reads something else than before: its kept value is then no longer its own.
  const readsDiffer = (a, b) => JSON.stringify([a.read, a.reads]) !== JSON.stringify([b.read, b.reads]) || a.kind !== b.kind;
  const changeView = (t) => ({ ...t.change.tile, scripts: scriptsOf(t.change.tile), by: t.change.by, at: t.change.at });

  // ---------- alerts (ADR 303) ----------
  // Where a tile's value stands against its alert's mark, kept by tile id: { sig, passed, held, itemAt, lastItemAt, shown }. sig names the alert and the
  // read it was kept for: a state kept for another is not this tile's. held: the baseline was already past the mark, so no item until the value has been back (ADR 303). itemAt: when the crossing made its item (null: none yet, or the value is
  // back), lastItemAt: the last one made, so that a value flapping around the mark makes at most one an hour. shown: the number it passed with.
  const alertSig = (t) => JSON.stringify([t.alert, t.read || null]);
  const standing = (t) => { const s = t.alert && load().alerts[t.id]; return s && s.sig === alertSig(t) ? s : null; };
  // A value the tile read, or was given, judged against its mark. The first one is only a baseline: a tile first read past its mark has not passed it.
  // A value that is no value (nothing, "unavailable", text for a number's mark) changes nothing: a gap is neither a crossing nor the way back.
  function watch(t, raw) {
    if (!t.alert) return;
    const past = tileAlert.past(t.alert, raw);
    if (past === null) return;
    const d = load();
    const sig = alertSig(t);
    // The unit the number was read in ("GB", "%", "" for none), null for words: 5 GB is not 5000 MB, so a reading in another unit than the last one is
    // a new baseline, not a crossing (and the number alone is never compared across units).
    const unit = tileAlert.unitOf(raw);
    let s = d.alerts[t.id];
    // What a restart must find as it was is on disk at once: a baseline, a crossing, the way back and the hour's limit. Only a changed standing is written, not each reading.
    if (!s || s.sig !== sig || (unit !== null && s.unit != null && s.unit !== unit)) {
      // A baseline: where the value stands now is not a crossing. One that is past the mark is held (`held`) until the value has been back, so it is no item
      // however many readings stay past it; a unit change keeps the hour's limit.
      const had = s ? JSON.stringify(s) : null;
      d.alerts[t.id] = { sig, passed: past, ...(past ? { held: true } : {}), itemAt: null, lastItemAt: s && s.sig === sig ? s.lastItemAt : null, ...(unit === null ? {} : { unit }) };
      save();
      feed?.emit('dashboard', { tile: view(t) });
      if (had) alertsMoved(); // an item that was open for the unit before is not this reading's
      return;
    }
    const before = JSON.stringify(s);
    if (unit !== null && s.unit == null) s.unit = unit;
    if (past && !s.passed) { s.passed = true; s.itemAt = null; delete s.shown; delete s.held; } // a crossing
    if (!past && s.passed) { s.passed = false; s.itemAt = null; delete s.shown; delete s.held; } // the way back arms the next crossing
    // The item waits out the hour since the tile's last one, and is made then if the value is still past the mark. A baseline past the mark makes none.
    const made = s.passed && !s.held && !s.itemAt && !(s.lastItemAt && nowMs() - Date.parse(s.lastItemAt) < ALERT_GAP_MS);
    if (made) { s.itemAt = iso(); s.lastItemAt = s.itemAt; s.shown = tileAlert.quoted(raw); }
    if (JSON.stringify(s) === before) return;
    save(); // a crossing is on disk before anything else happens: a restart does not make it twice
    feed?.emit('dashboard', { tile: view(t) });
    alertsMoved();
  }
  // The items of the tiles whose value is past their mark now: [{ id, title, op, value, shown, at }], the crossing's own time as `at`. One is open
  // until the value is back, or a day after it passed.
  function alerts(at = now()) {
    const d = load();
    return d.tiles.filter((t) => t.alert && t.approved && t.kind === 'value').flatMap((t) => {
      const s = standing(t);
      if (!s?.passed || !s.itemAt || at.getTime() - Date.parse(s.itemAt) >= ALERT_OPEN_MS) return [];
      return [{ id: t.id, title: t.title, op: t.alert.op, value: t.alert.value, shown: s.shown ?? null, at: s.itemAt }];
    });
  }
  // In full, for the Chief and the approval card.
  const full = (t) => ({ ...t, ...view(t) });

  // The tiles in the order they're shown: those without a heading first, then by heading.
  function ordered() {
    const d = load();
    const names = [...d.sections, ...d.tiles.map((t) => t.section).filter((s) => s && !d.sections.includes(s))];
    const unique = [...new Set(names)];
    return [...d.tiles.filter((t) => !t.section), ...unique.flatMap((s) => d.tiles.filter((t) => t.section === s))];
  }
  function list({ detail = false } = {}) {
    const d = load();
    const used = new Set(d.tiles.map((t) => t.section).filter(Boolean));
    const sections = [...new Set([...d.sections, ...d.tiles.map((t) => t.section).filter(Boolean)])].filter((s) => used.has(s));
    return { sections, tiles: ordered().filter(pageThere).map(detail ? full : view), suggestions: d.suggestions.map(suggestionView), home: homeIds(), homeAuto: !d.home };
  }
  // The tiles on home (#447): those the owner chose, in their order, any approved tile, also one inside a group; until
  // anyone chose, every approved tile without a group, in the Board's order, so a new one shows there by itself.
  function homeIds() {
    const d = load();
    const ok = (t) => t && t.approved !== false && pageThere(t);
    if (d.home) return d.home.filter((id) => ok(get(id)));
    return ordered().filter((t) => !t.parent && ok(t)).map((t) => t.id);
  }
  const get = (id) => load().tiles.find((t) => t.id === id) || null;

  // A tile from the Chief's (or a bot's) fields, checked; prev: the tile it changes. testing: only its sources
  // and blocks are checked (test_tile tries a read before the tile is whole). chatId: the Chief chat it was asked
  // for in: a tile that waits for the owner keeps it with the moment (`chatId`, `askedAt`), so the Chief is told
  // there of the answer (ADR 009); an approved tile has neither.
  function clean(input, prev, { by, testing = false, chatId = null }) {
    const pick = (k) => (input[k] !== undefined ? input[k] : prev?.[k]);
    const kind = pick('kind');
    if (!KINDS.includes(kind)) throw new Error(`kind must be one of ${KINDS.join(', ')}`);
    const page = kind === 'page' ? pageRef(pick('page'), input.bot !== undefined ? input.bot : prev?.page?.bot) : null;
    const title = text(pick('title') || page?.title, 40);
    if (!title) throw new Error('Give the tile a short title, e.g. "Living room light"');
    const size = input.size !== undefined && input.size !== null ? input.size
      : input.wide !== undefined ? (input.wide ? 'wide' : 'small') : prev ? sizeOf(prev) : 'small';
    if (!blocks.SIZES.includes(size)) throw new Error(`size is one of ${blocks.SIZES.join(', ')}`);
    const alert = tileAlert.clean(pick('alert'));
    if (alert && kind !== 'value') throw new Error('Only a value tile can alert: it has the number or the words to compare. Leave the alert out, or make it a value tile.');
    if (alert && pick('every') !== undefined && everyOf(pick('every')) === 0) throw new Error('An alert needs the tile to read on its own: give it an every of 10 seconds or more, not 0 (only when tapped).');
    const t = {
      id: prev?.id || `t_${crypto.randomBytes(5).toString('hex')}`,
      kind, title,
      section: text(pick('section'), 30),
      parent: text(pick('parent'), 40) || null,
      size, wide: size !== 'small',
      color: /^#[0-9a-f]{6}$/i.test(String(pick('color') || '')) ? String(pick('color')).toLowerCase() : null,
      bot: pick('bot') ? text(pick('bot'), 80) : null,
      unit: text(pick('unit'), 12),
      onValue: text(pick('onValue'), 40) || null,
      levels: null,
      confirm: confirmOf(pick('confirm'), kind),
      every: everyOf(pick('every')),
      alert, // null when it has none: a change that waits replaces the alert whole
      read: cleanSource(pick('read'), 'read', kind),
      do: null, turnOn: null, turnOff: null,
      createdBy: prev?.createdBy || by,
      createdAt: prev?.createdAt || new Date().toISOString(),
    };
    if (page) {
      if (sourcesOf({ ...t, ...Object.fromEntries(ACTIONS.map((a) => [a, pick(a)])), reads: pick('reads'), actions: pick('actions') }).length || pick('face') || pick('panel') || pick('home'))
        throw new Error('A page tile shows its page: leave sources and blocks out');
      t.page = { bot: page.bot, slug: page.slug };
      t.bot = page.bot === PAGES_OF_CHIEF ? null : page.bot;
    }
    for (const a of ACTIONS) t[a] = cleanSource(pick(a), a, kind);
    t.reads = blocks.checkNamed(pick('reads'), 'reads', (s, w) => cleanSource(s, w, kind, true), ['value']);
    t.actions = blocks.checkNamed(pick('actions'), 'actions', (s, w) => cleanSource(s, w, kind, false), [...ACTIONS, ...blocks.TAPS]);
    Object.assign(t, blocks.check({ dot: pick('dot'), face: pick('face'), panel: pick('panel'), home: pick('home'), tap: pick('tap') }, t));
    const lv = pick('levels');
    if (lv && Number.isFinite(Number(lv.warn)) && Number.isFinite(Number(lv.bad))) t.levels = { warn: Number(lv.warn), bad: Number(lv.bad) };
    if (kind === 'group' && (sourcesOf(t).length || t.face || t.panel || t.home)) throw new Error('A group only holds other tiles: leave its sources and blocks out');
    if (t.parent) {
      const g = get(t.parent);
      if (!g || g.kind !== 'group') throw new Error(`No group tile with id ${t.parent}. Make one with kind "group" first.`);
      if (kind === 'group') throw new Error("A group can't go inside another group");
      t.section = g.section; // it sits where its group sits
    }
    if (!testing) {
      if (kind === 'switch' && !t.read) throw new Error('A switch needs a read source, so it shows whether it is on');
      if (kind === 'switch' && !t.do && !(t.turnOn && t.turnOff)) throw new Error('A switch needs turnOn and turnOff (or do, to toggle)');
      if (kind === 'button' && !t.do && !t.tap) throw new Error('A button needs do: what a tap does');
      if (kind !== 'switch' && (t.turnOn || t.turnOff)) throw new Error('Only a switch has turnOn and turnOff; use do, or named actions');
      if (['list', 'note'].includes(kind) && t.do) throw new Error('A tap on a list or note opens its bot\'s chat; leave do out');
    }
    if (sourcesOf(t).length && !t.bot) throw new Error('Say whose tile it is (bot): its saved logins, workspace or chat are used');
    // Scripts run on this machine: a new or changed one waits for the owner.
    const same = prev && JSON.stringify(scriptsOf(prev)) === JSON.stringify(scriptsOf(t));
    t.approved = !needsOk(t) || by === 'you' || !!(same && prev.approved !== false);
    if (!t.approved) t.changedBy = by;
    if (!t.approved && same && prev.approved === false && prev.chatId) Object.assign(t, { chatId: prev.chatId, askedAt: prev.askedAt }); // the scripts that wait are the same: asked for where they were
    else if (!t.approved && by === 'chief' && chatId) Object.assign(t, { chatId, askedAt: new Date().toISOString() });
    return t;
  }

  // A page tile's page, checked: { bot, slug } where slug may also be the page's title. bot: the page's bot when the
  // page names none (a bot's own suggestion).
  function pageRef(ref, bot) {
    if (!ref || typeof ref !== 'object') throw new Error('page: give { "bot": "<bot id, or chief>", "slug": "<its slug or title>" }');
    const whose = text(ref.bot ?? bot, 80);
    const p = whose && pageOf({ bot: whose, slug: text(ref.slug ?? ref.page ?? ref.title, 80) });
    if (!p) throw new Error(`page: ${whose ? 'that bot has no such page' : 'say whose page it is (bot)'}. A page is named by its slug or title.`);
    return { bot: whose, slug: p.slug, title: p.title };
  }

  function add(input, { by = 'chief', chatId = null } = {}) {
    const d = load();
    if (d.tiles.length >= MAX_TILES) throw new Error(`The Board is full (${MAX_TILES} tiles). Remove some first.`);
    const t = clean(input, null, { by, chatId });
    if (t.page && pageTile(t.page.bot, t.page.slug)) throw new Error('That page is already on the Board.');
    if (d.tiles.some((x) => x.title.toLowerCase() === t.title.toLowerCase() && x.section === t.section && (x.parent || null) === t.parent)) throw new Error(`There's already a tile called "${t.title}" there. Change that one with update_tile.`);
    d.tiles.push(t);
    if (t.section && !d.sections.includes(t.section)) d.sections.push(t.section);
    if (input.value !== undefined && !t.read) { d.values[t.id] = given(t, input.value, by); watch(t, input.value); }
    changed();
    return full(t);
  }

  // A value given to a tile (by its bot, or the Chief): shown as its kind shows it, and there for its blocks.
  // by: who gave it ("bot", "chief" or "you"); a value a bot or the Chief wrote is shown as written by AI.
  function given(t, value, by = 'chief') {
    const prev = load().values[t.id] || {};
    const data = { ...(prev.data || {}), value: keep(value) };
    return { value: shape(t, value), data, ...record(t, data, prev), at: new Date().toISOString(), by };
  }
  // The recent values of its charts, kpis and value (blocks.historyPaths): each read (or given value) adds one,
  // with its time (epoch ms, in `times` beside `history`), up to MAX_HISTORY. prev: what the tile kept before.
  function record(t, data, prev = {}) {
    const paths = [...new Set([...blocks.historyPaths(t), ...pageKeeps(t.id)])];
    if (!paths.length) return {};
    const history = {};
    const times = {};
    const now = Date.now();
    for (const p of paths) {
      const v = pickValue(data, p);
      const n = typeof v === 'boolean' ? (v ? 1 : 0) : Number(v);
      const add = !Array.isArray(v) && v !== '' && v != null && Number.isFinite(n);
      const was = prev.history?.[p] || [];
      const at = prev.times?.[p] || [];
      const wasAt = at.length === was.length ? at : [...Array(Math.max(was.length - at.length, 0)).fill(null), ...at].slice(-was.length); // kept before times were
      history[p] = [...was, ...(add ? [n] : [])].slice(-blocks.MAX_HISTORY);
      times[p] = [...wasAt, ...(add ? [now] : [])].slice(-blocks.MAX_HISTORY);
    }
    return { history, times };
  }

  function update(id, input, { by = 'chief', chatId = null } = {}) {
    const d = load();
    const i = d.tiles.findIndex((t) => t.id === id);
    if (i < 0) throw new Error(`No tile with id ${id}. Use get_board to see them.`);
    const prev = d.tiles[i];
    const t = clean(input, prev, { by, chatId });
    if (t.kind !== 'group' && d.tiles.some((x) => x.parent === id)) throw new Error('It holds tiles: take them out first, or keep it a group');
    if (prev.approved !== false && !t.approved) {
      // Its scripts changed and need the owner's OK: the approved tile stays as it is, and the tile as proposed
      // waits beside it, whole, since a tile's fields are checked together. One change waits: a second replaces
      // the first; one with the scripts that wait already was asked for where and when they were.
      const { approved: _, changedBy: __, chatId: ___, askedAt: ____, ...proposed } = t;
      const had = prev.change && JSON.stringify(scriptsOf(prev.change.tile)) === JSON.stringify(scriptsOf(proposed)) ? prev.change : null;
      const asked = by === 'chief' && chatId ? { at: new Date().toISOString(), chatId } : had ? { at: had.at, ...(had.chatId ? { chatId: had.chatId } : {}) } : { at: new Date().toISOString() };
      prev.change = { tile: proposed, by, ...asked };
      changed();
      return full(prev);
    }
    // Changed without a script that needs the OK: at once. A waiting change stays, and gets the same edit, so
    // that its yes does not take back what was changed meanwhile (a title, a colour, a size). Where the edit does
    // not fit the tile as proposed, or would leave it with the approved scripts, the change waits as it was. Only
    // when the owner themselves changed the scripts is it dropped: their version is approved.
    if (prev.change && prev.approved !== false && JSON.stringify(scriptsOf(prev)) === JSON.stringify(scriptsOf(t))) {
      t.change = prev.change;
      try {
        const { approved: _, changedBy: __, chatId: ___, askedAt: ____, ...laid } = clean(input, prev.change.tile, { by: 'you' });
        if (JSON.stringify(scriptsOf(laid)) !== JSON.stringify(scriptsOf(t))) t.change = { ...prev.change, tile: laid };
      } catch { /* as it was */ }
    }
    if (readsDiffer(t, prev)) delete d.values[id];
    if (alertSig(t) !== alertSig(prev)) delete d.alerts[id]; // another mark, or another read: its value is read against it afresh
    d.tiles[i] = t;
    if (t.kind === 'group') for (const x of d.tiles) if (x.parent === id) x.section = t.section; // its tiles move with it
    if (t.section && !d.sections.includes(t.section)) d.sections.push(t.section);
    if (input.value !== undefined && !t.read) { d.values[t.id] = given(t, input.value, by); watch(t, input.value); }
    changed();
    return full(t);
  }

  // A group goes with its tiles (withTiles), or they come out of it and stay.
  function remove(id, { withTiles = false } = {}) {
    const d = load();
    const t = get(id);
    if (!t) return false;
    const inside = d.tiles.filter((x) => x.parent === id);
    for (const x of inside) { if (withTiles) { delete d.values[x.id]; delete d.alerts[x.id]; } else x.parent = null; }
    d.tiles = d.tiles.filter((x) => x.id !== id && !(withTiles && x.parent === id));
    delete d.values[id];
    delete d.alerts[id];
    if (d.home) d.home = d.home.filter((x) => get(x));
    changed();
    return true;
  }

  // Headings in this order, tiles in this order, a heading renamed, or the tiles on home (null: automatic again).
  function arrange({ sections, tiles, rename, home } = {}) {
    const d = load();
    if (home !== undefined && home !== null) {
      if (!Array.isArray(home)) throw new Error('home: a list of tile ids, or null for automatic');
      const gone = home.filter((id) => !get(String(id)));
      if (gone.length) throw new Error(`No tile with id ${gone.join(', ')}. Use get_board to see them.`);
    }
    if (rename?.from) {
      const to = text(rename.to, 30);
      for (const t of d.tiles) if (t.section === rename.from) t.section = to;
      d.sections = d.sections.map((s) => (s === rename.from ? to : s)).filter(Boolean);
    }
    if (Array.isArray(sections)) d.sections = [...new Set([...sections.map((s) => text(s, 30)).filter(Boolean), ...d.sections])];
    if (Array.isArray(tiles)) {
      const place = new Map(tiles.map((id, i) => [id, i]));
      d.tiles.sort((a, b) => (place.get(a.id) ?? 1e6) - (place.get(b.id) ?? 1e6));
    }
    if (home !== undefined) d.home = home && [...new Set(home.map(String))];
    changed();
    return list({ detail: true });
  }

  // The owner dragged a tile: under this heading (section), into this group (parent) or loose (null), before
  // the tile `before` (null: at the end there). A group takes its tiles along to the new heading.
  function move(id, { section, parent = null, before = null } = {}) {
    const d = load();
    const t = get(id);
    if (!t) throw new Error('That tile is gone.');
    if (parent) {
      const g = get(parent);
      if (!g || g.kind !== 'group') throw new Error('That group is gone.');
      if (t.kind === 'group') throw new Error("A group can't go inside another group");
      t.parent = g.id;
      t.section = g.section;
    } else {
      t.parent = null;
      if (section !== undefined) t.section = text(section, 30);
    }
    if (t.kind === 'group') for (const x of d.tiles) if (x.parent === t.id) x.section = t.section;
    if (t.section && !d.sections.includes(t.section)) d.sections.push(t.section);
    d.tiles = d.tiles.filter((x) => x.id !== id);
    const at = before ? d.tiles.findIndex((x) => x.id === before) : -1;
    d.tiles.splice(at < 0 ? d.tiles.length : at, 0, t);
    // A chosen Home is an order of its own, so a drag on the Board's page would leave Home as it was: the tile takes its
    // place there too, before the first tile of Home that follows it on the Board (at the end when none does).
    if (d.home?.includes(id)) {
      const rest = d.home.filter((x) => x !== id);
      const after = ordered();
      const next = after.slice(after.findIndex((x) => x.id === id) + 1).find((x) => rest.includes(x.id));
      rest.splice(next ? rest.indexOf(next.id) : rest.length, 0, id);
      d.home = rest;
    }
    changed();
    return view(t);
  }

  // The owner resized a tile (ADR 323): one of the sizes a tile has (blocks.SIZES), at once and with no approval, as it
  // changes only how the tile is drawn. The owner's size replaces the Chief's, also in a change that waits beside the
  // tile, so that its yes does not draw the tile as it was.
  function setSize(id, size) {
    const t = get(id);
    if (!t) throw new Error('That tile is gone.');
    if (!blocks.SIZES.includes(size)) throw new Error(`size is one of ${blocks.SIZES.join(', ')}`);
    const set = (x) => { x.size = size; x.wide = size !== 'small'; };
    set(t);
    if (t.change?.tile) set(t.change.tile);
    changed();
    return view(t);
  }

  function approve(id, yes) {
    const t = get(id);
    if (!t) throw new Error('That tile is gone.');
    if (!yes) return remove(id);
    t.approved = true;
    delete t.changedBy;
    delete t.chatId; // answered: where it was asked for no longer counts
    delete t.askedAt;
    changed();
    refresh([id]).catch(() => {});
    return true;
  }

  // The owner's answer to the change that waits beside an approved tile. Yes: the tile as proposed takes the
  // approved one's place, where the tile sits now. No: the change goes and nothing else. On an approved tile
  // without a change neither does anything: a no from a card that is out of date removes nothing.
  // Returns the change that was answered, or null.
  function answerChange(id, yes) {
    const d = load();
    const i = d.tiles.findIndex((x) => x.id === id);
    const t = d.tiles[i];
    if (!t) throw new Error('That tile is gone.');
    if (!waits(t)) return null;
    const { change, ...kept } = t;
    if (yes) {
      const next = { ...kept, ...change.tile, id: t.id, section: t.section, parent: t.parent || null, approved: true, createdBy: t.createdBy, createdAt: t.createdAt };
      if (readsDiffer(next, t)) delete d.values[id];
      if (alertSig(next) !== alertSig(t)) delete d.alerts[id];
      d.tiles[i] = next;
    } else d.tiles[i] = kept;
    changed();
    if (yes) refresh([id]).catch(() => {});
    return change;
  }

  // A bot (or the Chief) giving a tile its value.
  function setValue(id, value, { botId = null, by = 'chief' } = {}) {
    const t = get(id);
    if (!t) throw new Error(`No tile with id ${id}`);
    if (botId && t.bot !== botId) throw new Error('That tile isn\'t yours to fill.');
    if (t.read) throw new Error('That tile reads its value itself.');
    if (t.kind === 'page') throw new Error('That tile shows a page: save the page instead.');
    if (value !== undefined && JSON.stringify(value).length > 20000) throw new Error('Keep it short: it\'s glanced at, not read.');
    load().values[id] = given(t, value, botId ? 'bot' : by);
    watch(t, value);
    saveSoon();
    feed?.emit('dashboard', { tile: view(t) });
    return view(t);
  }

  // Whether a tile is due to be read again: never read yet, or older than its `every`; one read only by hand
  // (every 0) only when it has no value yet.
  const stale = (t, now) => {
    const at = load().values[t.id]?.at;
    return !at || (t.every !== 0 && now - Date.parse(at) >= everyOf(t.every) * 1000);
  };

  // A tile read this recently is not read again by the owner's refresh button: taps in a row don't hammer its source.
  const RECENT_MS = 5000;
  const recent = (t, now) => now - (Date.parse(load().values[t.id]?.at || '') || 0) < RECENT_MS;

  // Read tiles again: the stale ones (default), or these ids (with staleOnly: those of them that are stale), or with
  // all every tile not read in the last few seconds (the Board's refresh button). One refresh per tile at a time. A tile's read and its named reads go together; each one's answer (after its pick) is
  // kept for its blocks.
  const busy = new Map();
  function refresh(ids = null, { staleOnly = false, all = false } = {}) {
    const d = load();
    const now = nowMs();
    const due = d.tiles.filter((t) => hasReads(t) && t.approved && (ids ? ids.includes(t.id) && (!staleOnly || stale(t, now)) : all ? !recent(t, now) : stale(t, now)));
    return Promise.all(due.map((t) => {
      if (busy.has(t.id)) return busy.get(t.id);
      const p = (async () => {
        const prev = d.values[t.id] || {};
        const jobs = [...(t.read ? [['value', t.read]] : []), ...Object.entries(t.reads || {}).filter(([, s]) => !s.image)];
        const got = await Promise.all(jobs.map(async ([name, s]) => {
          try { return { name, v: parseOutput(await run(t, s, name === 'value' ? 'read' : name), s.pick) }; } catch (e) { return { name, error: text(e.message, 200) }; }
        }));
        await Promise.all(Object.entries(t.reads || {}).filter(([, s]) => s.image).map(([name]) => refreshImage(t.id, name).catch(() => {})));
        const data = { ...(prev.data || {}) };
        for (const g of got) if (!g.error) data[g.name] = keep(g.v);
        const error = got.find((g) => g.error)?.error;
        const readOk = t.read && !got.find((g) => g.name === 'value')?.error;
        const next = { value: readOk ? shape(t, data.value) : prev.value ?? null, data, ...record(t, data, prev), at: iso(), ...(error ? { error } : {}) };
        if (!get(t.id)) return; // removed meanwhile
        d.values[t.id] = next;
        if (readOk && get(t.id) === t) watch(t, data.value); // a failed read is no value; a tile changed meanwhile is read again against its new mark
        saveSoon();
        if (JSON.stringify([next.value, next.error, next.data]) !== JSON.stringify([prev.value, prev.error, prev.data]) || next.history) feed?.emit('dashboard', { tile: view(get(t.id)) });
      })().finally(() => busy.delete(t.id));
      busy.set(t.id, p);
      return p;
    }));
  }

  // Tiles that likely show what a tap on t changes: those in its group, and those naming the same device
  // (a Home Assistant entity like light.living_room in a URL, body or script). They're read again after it.
  function related(t) {
    const keys = devicesOf(t);
    return load().tiles.filter((x) => x.id !== t.id && hasReads(x) && x.approved
      && ((t.parent && x.parent === t.parent) || devicesOf(x).some((k) => keys.includes(k)))).map((x) => x.id);
  }

  // The owner tapped a tile. on: what a switch should become (else it toggles).
  async function tap(id, { on } = {}) {
    const t = get(id);
    if (!t) throw new Error('That tile is gone.');
    if (!t.approved) throw new Error('This tile waits for your OK.');
    if (t.tap === 'refresh' || (!t.tap && t.kind === 'value' && !t.do)) { await refresh([id]); return view(get(id)); }
    let action = 'do';
    if (t.tap && !blocks.TAPS.includes(t.tap)) action = t.tap; // a tap runs one of its actions
    else if (t.kind === 'switch') {
      const now = load().values[id]?.value;
      const want = typeof on === 'boolean' ? on : !(now === true);
      if (t.turnOn && t.turnOff) action = want ? 'turnOn' : 'turnOff';
      // Show the new state straight away; the read after it says whether it took.
      load().values[id] = { ...(load().values[id] || {}), value: want, error: null };
      feed?.emit('dashboard', { tile: view(t) });
    }
    const source = actionOf(t, action);
    if (!source) throw new Error('Tapping this tile does nothing.');
    return runAction(t, action, source);
  }

  // The owner used one of a tile's controls (block: its key, like "p1"): a switch, button, slider, colour or
  // choice. Its action runs with what they picked; the tile shows it at once, and the read after it says whether it took.
  async function act(id, { block, value } = {}) {
    const t = get(id);
    if (!t) throw new Error('That tile is gone.');
    if (!t.approved) throw new Error('This tile waits for your OK.');
    const c = blocks.control(t, block, value);
    const source = actionOf(t, c.action);
    if (!source) throw new Error('That control does nothing.');
    if (c.bind && c.value !== undefined) {
      const entry = load().values[id] || (load().values[id] = {});
      entry.data = JSON.parse(JSON.stringify(entry.data || {}));
      blocks.setAt(entry.data, c.bind, c.value);
      if (t.read && t.kind !== 'custom') entry.value = shape(t, entry.data.value);
      feed?.emit('dashboard', { tile: view(t) });
    }
    return runAction(t, c.action, blocks.fillSource(source, c.vars), { vars: c.vars });
  }

  // Run one of a tile's actions, then read it (and the tiles showing the same device) again.
  async function runAction(t, name, source, extra) {
    const again = [...(hasReads(t) ? [t.id] : []), ...related(t)];
    let result = null;
    try {
      result = await run(t, source, name, extra);
    } catch (e) {
      if (again.length) refresh(again).catch(() => {});
      throw e;
    }
    // Home Assistant and friends take a moment to report the new state (a dimming light fades), so read
    // again soon and once more a little later. Only real changes go out on the feed.
    if (again.length) {
      const soon = source.type === 'bot' ? [0] : [1200, 5000];
      for (const ms of soon) setTimeout(() => refresh(again).catch(() => {}), ms);
    }
    // queued: its bot was busy, so the run it asked for waits its turn (ADR 011).
    return { ...view(get(t.id) || t), ...(result && typeof result === 'object' && result.runId ? { runId: result.runId, ...(result.queued ? { queued: true } : {}) } : {}) };
  }

  // GET only reads this cache. A protected refresh or image POST fetches from the login host.
  const pictures = new Map();
  function image(id, name) {
    const t = get(id);
    const hit = pictures.get(`${id}/${name}`);
    return t?.approved && t.reads?.[name]?.image && hit?.tile === t ? hit : null;
  }
  const pictureBusy = new Map();
  async function refreshImage(id, name) {
    const t = get(id);
    if (!t || !t.approved) throw new Error('That tile is gone.');
    const s = t.reads?.[name];
    if (!s?.image) throw new Error('That tile has no such picture.');
    const k = `${id}/${name}`;
    const hit = image(id, name);
    if (hit && Date.now() - hit.at < 5000) return hit;
    if (pictureBusy.has(k)) return pictureBusy.get(k);
    const work = (async () => {
      const r = await run(t, s, name, { image: true });
      const pic = { tile: t, at: Date.now(), type: r.type, data: r.data, maxAge: pictureEvery(t) };
      if (get(id) === t && t.approved) pictures.set(k, pic);
      if (pictures.size > 30) pictures.delete(pictures.keys().next().value);
      return pic;
    })().finally(() => pictureBusy.delete(k));
    pictureBusy.set(k, work);
    return work;
  }

  // Test a tile's reads once, before adding it (the Chief checks what comes back, and with blocks, what they show).
  async function test(input) {
    const t = clean({ ...input, kind: KINDS.includes(input.kind) ? input.kind : 'value', title: input.title || 'Test', parent: undefined }, null, { by: 'chief', testing: true });
    const jobs = [...(t.read ? [['value', t.read]] : []), ...Object.entries(t.reads || {}).filter(([, s]) => !s.image)];
    if (!jobs.length) throw new Error('Give a read source to test');
    if (jobs.some(([, s]) => s.type !== 'http')) throw new Error('Only http reads can be tested before the owner approves the tile. Scripts run once it is approved.');
    const answers = {};
    const data = {};
    for (const [name, s] of jobs) {
      const raw = String((await run(t, s, name === 'value' ? 'read' : name)) ?? '');
      answers[name] = raw.length > 3000 ? `${raw.slice(0, 3000)}… (cut off)` : raw;
      try { data[name] = parseOutput(raw, s.pick); } catch { data[name] = undefined; }
    }
    const shows = t.read ? shape(t, data.value) : null;
    const out = { answer: answers.value ?? Object.values(answers)[0], picked: JSON.stringify(data.value)?.slice(0, 2000) ?? 'nothing there', shows };
    if (Object.keys(answers).length > 1 || !t.read) out.answers = answers;
    if (t.face || t.panel || t.dot || t.home) {
      const { dot, face, panel, home } = blocks.look(t, { data, shaped: shows });
      out.looks = { dot, face, panel, ...(home ? { home } : {}) };
    }
    return out;
  }

  // A tile a block of a bot's page reads (#395, lib/page-blocks.js), by its id or its title, with what it read. Of
  // tiles of the same title, an approved one of the page's bot (botId) first.
  function forPage(ref, botId = null) {
    const s = text(ref, 80);
    if (!s) return null;
    const d = load();
    const named = d.tiles.filter((x) => x.title.toLowerCase() === s.toLowerCase());
    const rank = (x) => (x.bot === botId ? 0 : 2) + (x.approved === false ? 1 : 0);
    const t = d.tiles.find((x) => x.id === s) || named.sort((a, b) => rank(a) - rank(b))[0];
    if (!t) return null;
    const v = d.values[t.id] || {};
    return { tile: t, data: v.data || { value: v.value?.text ?? v.value }, history: v.history || {}, times: v.times || {}, at: v.at || null };
  }
  // Show a page on the Board (#451): its tile, wide, under the heading "Pages" unless one is given; or hide it.
  function showPage(bot, slug, { by = 'you', section = 'Pages' } = {}) {
    const had = pageTile(bot, slug);
    if (had) return view(had);
    return view(get(add({ kind: 'page', page: { bot, slug }, section, size: 'wide' }, { by }).id));
  }
  function hidePage(bot, slug) {
    const t = pageTile(bot, slug);
    return t ? remove(t.id) : false;
  }

  // A deleted bot's tiles go with it, and the tiles of its pages.
  function forgetBot(botId) {
    const d = load();
    const before = d.tiles.length;
    d.tiles = d.tiles.filter((t) => t.bot !== botId && t.page?.bot !== botId);
    const had = d.suggestions.length;
    d.suggestions = d.suggestions.filter((x) => x.botId !== botId);
    if (d.tiles.length !== before || d.suggestions.length !== had) changed();
  }

  // What this file held of the owner's nos before the record is carried into it, once; an entry with no day counts from today.
  try {
    const d = load();
    const held = d.declined;
    if (offers.carry('board', held.filter((x) => botName(x.botId)).map((x) => ({ keys: tileKeys(x.botId, { title: x.title, read: x.url ? { url: x.url, pick: x.pick } : null }), text: `A tile for the Board: “${x.title}”`, detail: x.title, by: { id: x.botId, name: botName(x.botId) }, source: 'tile', answer: 'no', at: x.at })))) {
      if (held.length) { d.declined = []; changed(); }
    }
  } catch (e) { console.error(`[board] ${e.message}`); }

  // ---------- suggestions from bots ----------

  // A suggestion as clients see it: the tile it would be, and why. The sources too, so the card can show a script.
  const suggestionView = (x) => ({ id: x.id, bot: x.botId, reason: x.reason, at: x.at, tile: { ...x.tile, scripts: scriptsOf(x.tile) } });
  const same = (a, b) => a.title.toLowerCase() === b.title.toLowerCase() || (a.read?.url && a.read.url === b.read?.url && (a.read.pick || '') === (b.read?.pick || ''));

  // runId: the bot's run that suggests it; kept with the suggestion, so that the bot carries on after Add (ADR 009).
  function suggest(botId, input, reason, { runId = null } = {}) {
    const d = load();
    const t = clean({ ...input, bot: botId, ...(input.kind === 'page' ? { page: { ...(input.page || {}), bot: botId } } : {}) }, null, { by: 'bot' });
    const why = text(reason, 300);
    if (!why) throw new Error('Say in one line why the owner would want it (what you noticed).');
    const no = offers.holds(tileKeys(botId, t));
    if (no) throw new Error(`The owner said no to this tile on ${no.at.slice(0, 10)}. Don't suggest it again before ${offers.until(no)}, and then only with something new to say.`);
    const there = d.tiles.find((x) => same(x, t)) || (t.page && pageTile(t.page.bot, t.page.slug));
    if (there?.bot === botId && there.kind !== 'page') throw new Error(`Your tile "${there.title}" (${there.id}) is already on the Board. Change it with change_tile instead.`);
    if (there) throw new Error("It's already on the Board.");
    if (d.suggestions.some((x) => same(x.tile, t))) throw new Error('That suggestion is already waiting for the owner.');
    if (d.suggestions.length >= MAX_SUGGESTIONS) throw new Error(`${MAX_SUGGESTIONS} suggestions already wait for the owner. Don't suggest more for now.`);
    const x = { id: `s_${crypto.randomBytes(5).toString('hex')}`, botId, reason: why, at: new Date().toISOString(), tile: t, ...(runId ? { runId } : {}) };
    d.suggestions.push(x);
    changed();
    return suggestionView(x);
  }

  // The owner's answer: Add puts it on the Board (approved, it was shown in full), ✕ drops it for good.
  function answer(id, yes) {
    const d = load();
    const x = d.suggestions.find((s) => s.id === id);
    if (!x) throw new Error('That suggestion is gone.');
    d.suggestions = d.suggestions.filter((s) => s.id !== id);
    const answered = (answer) => offers.record({ keys: tileKeys(x.botId, x.tile), text: `A tile for the Board: “${x.tile.title}”`, detail: x.tile.title, by: { id: x.botId, name: botName(x.botId) || x.botId }, source: 'tile', answer });
    if (!yes) {
      answered('no');
      changed();
      return null;
    }
    answered('yes');
    const { id: _, createdBy, createdAt, approved, changedBy, ...fields } = x.tile;
    if (fields.parent && get(fields.parent)?.kind !== 'group') fields.parent = null; // its group is gone: loose
    let t;
    try { t = add(fields, { by: 'you' }); } catch (e) { changed(); throw e; }
    get(t.id).createdBy = 'bot';
    save();
    refresh([t.id]).catch(() => {});
    return full(get(t.id));
  }

  // Waiting for the owner's OK, in full and with every script as a string, so the approval can show them (as a suggestion's tile has them).
  // A tile with a change beside it is here too, with its approved scripts: its card shows what goes and what comes.
  const suggestion = (id) => load().suggestions.find((x) => x.id === id) || null; // as it is kept, with the run that made it
  const pending = () => load().tiles.filter((t) => !t.approved || waits(t)).map((t) => ({ ...full(t), scripts: scriptsOf(t) }));
  const pushable = (botId) => load().tiles.filter((t) => t.bot === botId && !t.read && t.kind !== 'page').map((t) => ({ id: t.id, kind: t.kind, title: t.title }));

  // What a bot is told about the Board: its tiles, what waits, and what the owner turned down.
  const forBot = (botId) => {
    const d = load();
    return { tiles: d.tiles.filter((t) => t.bot === botId).map((t) => t.title), waiting: d.suggestions.filter((x) => x.botId === botId).map((x) => x.tile.title), declined: offers.noes({ source: 'tile' }).filter((o) => o.by.id === botId).map((o) => o.detail || o.text) };
  };

  // A tile with a chart keeps reading (at most once a minute) while nobody looks, so its chart has no gaps. A page's
  // chart of a tile is read as the page is: while it is open (#395).
  // So does a tile with an alert (ADR 303), at its own rhythm but never oftener than a minute: the Board need not be open for its value to pass the mark.
  const keepReading = () => {
    const d = load();
    const at = nowMs();
    const due = d.tiles.filter((t) => t.approved && hasReads(t) && (blocks.chartPaths(t).length || t.alert) && t.every !== 0 && at - Date.parse(d.values[t.id]?.at || 0) >= Math.max(everyOf(t.every), ALERT_READ_MS / 1000) * 1000);
    if (due.length) refresh(due.map((t) => t.id)).catch(() => {});
  };
  const charts = setInterval(keepReading, 30_000);
  charts.unref?.();

  return { pagesWith: (fn) => { pageOf = (ref) => (ref?.bot && ref?.slug ? fn(ref.bot, ref.slug) : null); }, pageTile, showPage, hidePage, list, get, forPage, add, update, remove, arrange, move, setSize, approve, answerChange, suggestion, setValue, refresh, keepReading, alerts, tap, act, image, refreshImage, test, forgetBot, pending, pushable, view, full, suggest, answer, forBot, MAX_SUGGESTIONS };
}

module.exports = { create, KINDS, SOURCES, pickValue, parseOutput, shape };
