// A new version the machine doesn't run yet (#2668), said in the admin's account alone as a plain Chief message, never at
// night: one held through quiet hours goes out when they end. The front door says that one is available, and since when,
// or that none is any more (POST /api/update/available), and spaces its reminders (lib/front-door/new-version.js). Not the
// version that waits for an account once the admin downloaded it: that is lib/update-offer.js.
// Kept in data/new-version.json, so a restart neither repeats nor loses it: { waiting: { since } | null, saidAt }.
const fs = require('./principal-fs');
const path = require('path');
const reporting = require('./reporting');
const { tr, trn } = require('./i18n');
const { notice } = require('./notice');

const DAY = 24 * 3600_000;
const SAID_EVERY_MS = 7 * DAY; // the front door's own spacing (its TOLD_EVERY_MS): this server loads none of its code

// The words, with the days counted when they are said. "Admin → Update" and not a link: the phone apps have no Admin page.
function words(since, lang, now) {
  const days = Math.floor((now - Date.parse(since)) / DAY);
  const first = days >= 1 ? trn(lang, days, 'A new version of botdot has been available for {n} day.', 'A new version of botdot has been available for {n} days.') : tr(lang, 'A new version of botdot is available.');
  return `${first} ${tr(lang, 'To update this server, open Admin → Update on the web.')}`;
}

// post(message): a Chief message (chief.post); quietHours(), language(): the account's (settings).
function create({ dataDir, post, quietHours = () => ({}), language = () => 'en', now = () => Date.now() }) {
  const FILE = path.join(dataDir, 'new-version.json');
  const read = () => { try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); return j && typeof j === 'object' ? j : {}; } catch { return {}; } };
  const write = (j) => fs.writeFileSync(FILE, JSON.stringify(j), { mode: 0o600 });
  const quiet = () => { try { return reporting.inQuietHours(new Date(now()), quietHours()); } catch { return false; } };

  function check() {
    const j = read();
    if (!j.waiting || quiet()) return;
    // The front door tells it again when our answer was lost: what was said waits out the 7 days here too.
    if (j.saidAt && now() - Date.parse(j.saidAt) < SAID_EVERY_MS) return;
    post(notice(language(), (lang) => words(j.waiting.since, lang, now())));
    write({ waiting: null, saidAt: new Date(now()).toISOString() });
  }

  // What the front door says: { available, since }.
  function tell({ available, since = null }) {
    const j = read();
    if (available) write({ ...j, waiting: { since } });
    else if (j.waiting) write({ ...j, waiting: null }); // updated before it was said
    check();
  }

  function start() {
    const tick = () => { try { check(); } catch (e) { console.error(`[new-version] ${e.message}`); } };
    setTimeout(tick, 60_000).unref();
    setInterval(tick, 10 * 60_000).unref();
  }

  return { tell, check, start };
}

module.exports = { create };
