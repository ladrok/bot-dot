// What an app card saves (ADR 353): the data of an interactive page that works as an app, one JSON value per page
// (`<data folder>/app-data/<bot>/<slug>.json`), not per version, so a new version of the page keeps it. botdot's own
// data folder, which no bot writes: a backup carries it as it carries the pages, and it goes with the page's bot.
// The sandbox's page never reaches this folder; only the owner's apps do, over the page's `data` routes
// (lib/routes/pages.js), when the frame posts { botdot: "save", data } to them.
const fs = require('./principal-fs');
const path = require('path');
const crypto = require('crypto');

const MAX_BYTES = 256 * 1024; // of the JSON as it is written
const BOT = /^[A-Za-z0-9_-]{1,64}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const refused = (message, status = 400) => Object.assign(new Error(message), { status });

function create(dataDir) {
  const root = path.join(dataDir, 'app-data');
  const known = (botId, slug) => BOT.test(String(botId)) && SLUG.test(String(slug)) && String(slug).length <= 60;
  const fileOf = (botId, slug) => path.join(root, botId, `${slug}.json`);
  const revOfText = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);

  // { data, at, rev } as it was saved, or null: nothing saved, a name that is no page's, or a file that was damaged.
  function record(botId, slug) {
    if (!known(botId, slug)) return null;
    try {
      const { at, data, version } = JSON.parse(fs.readFileSync(fileOf(botId, slug), 'utf8'));
      if (data === undefined) return null;
      const rev = data === null ? null : revOfText(JSON.stringify(data));
      return { data, at, rev, version: version || rev };
    } catch { return null; }
  }
  // An empty record holds only the generation of a reset. It is never app data.
  function get(botId, slug) {
    const saved = record(botId, slug);
    return saved?.data == null ? null : saved;
  }
  const revOf = (botId, slug) => get(botId, slug)?.rev ?? null;

  // Saves `data` (any JSON value; null clears). Refused: something that is not JSON (400), or over MAX_BYTES (413).
  // Returns { at, rev } (rev null once cleared).
  function set(botId, slug, data) {
    if (!known(botId, slug)) throw refused('That page is gone.', 404);
    const version = crypto.randomBytes(16).toString('hex');
    let text;
    try { text = JSON.stringify(data); } catch { throw refused('The data is not JSON.'); }
    if (typeof text !== 'string') throw refused('The data is not JSON.');
    if (Buffer.byteLength(text) > MAX_BYTES) throw refused(`The app's data is over ${MAX_BYTES / 1024} KB: at most ${MAX_BYTES / 1024} KB of JSON is kept.`, 413);
    const at = new Date().toISOString();
    const file = fileOf(botId, slug);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ at, data, version }), { flag: 'wx' });
    fs.renameSync(tmp, file);
    return { at, rev: data === null ? null : revOfText(text), version };
  }

  // Whether there was data to remove.
  function reset(botId, slug) {
    if (!known(botId, slug)) return false;
    const had = !!get(botId, slug);
    set(botId, slug, null);
    return had;
  }
  const forgetBot = (botId) => { if (BOT.test(String(botId))) fs.rmSync(path.join(root, botId), { recursive: true, force: true }); };

  return { get, record, revOf, set, reset, forgetBot };
}

module.exports = { create, MAX_BYTES };
