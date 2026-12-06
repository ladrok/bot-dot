// What's new (#219): a short note per release, written by hand in whats-new/ and shown once per person after an
// update, on the web page and in the Android app. A note is <date>-<name>.md: its first line the title, then 2 to 4
// points, each a line starting with "- ". The file's name is its id and sorts by date. What the account has seen is
// the id of the newest note it was shown, kept in data/whats-new.json, so the web page and the phone show it once.
// A note has a twin of the same name in the folder of each language the interface offers, whats-new/<code>/ (#646,
// ADR 280; Polish's, whats-new/pl/, for every note): an account in that language is sent the twin, an English account
// the English note, and a note whose twin is missing or broken comes in English.
const fs = require('fs');
const path = require('path');
const { readJson, writeJson } = require('./jsonfile');

// Where the notes are: in the image, beside the code. A test names its own folder.
const DIR = process.env.BOT_DOT_WHATS_NEW_DIR || path.join(__dirname, '..', 'whats-new');
const ID = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TITLE_MAX = 80;
// Notes that were dated ahead of the day they were merged, by their old id, and their id now (2026-12-05). An id
// from before (an account's seen id, the newest note of a server not yet updated) is read through `had`.
const RENAMED_FIRST = Object.freeze({
  '2026-12-05-a-bot-waits-for-the-helpers-it-sent-to-the-background': '2026-11-30-a-bot-waits-for-the-helpers-it-sent-to-the-background',
  '2026-12-05-the-new-version-note-follows-your-accounts-update': '2026-11-30-the-new-version-note-follows-your-accounts-update',
  '2026-12-06-a-member-is-named-by-its-whole-name': '2026-12-01-a-member-is-named-by-its-whole-name',
  '2026-12-07-a-bot-shows-its-last-reply-after-its-helpers-finish': '2026-12-02-a-bot-shows-its-last-reply-after-its-helpers-finish',
  '2026-12-07-a-project-update-follows-its-cards': '2026-12-02-a-project-update-follows-its-cards',
  '2026-12-07-a-question-in-needs-you-takes-you-to-its-message': '2026-12-02-a-question-in-needs-you-takes-you-to-its-message',
  '2026-12-08-a-new-secret-for-a-saved-login-is-typed-where-you-talk': '2026-12-02-a-new-secret-for-a-saved-login-is-typed-where-you-talk',
  '2026-12-08-the-project-manager-keeps-the-project-to-do': '2026-12-02-the-project-manager-keeps-the-project-to-do',
  '2026-12-09-a-chat-you-read-back-up-stays-where-you-are': '2026-12-02-a-chat-you-read-back-up-stays-where-you-are',
  '2026-12-10-steer-reaches-a-bot-writing-its-answer': '2026-12-03-steer-reaches-a-bot-writing-its-answer',
  '2026-12-10-the-chief-remembers-what-you-change-on-the-review': '2026-12-05-the-chief-remembers-what-you-change-on-the-review',
  '2026-12-10-todo-counts-only-todos': '2026-12-05-todo-counts-only-todos',
  '2026-12-11-a-group-message-nobody-answered-says-so': '2026-12-05-a-group-message-nobody-answered-says-so',
  '2026-12-11-a-projects-square-counts-every-question-in-it': '2026-12-05-a-projects-square-counts-every-question-in-it',
  '2026-12-11-a-stopped-group-says-who-is-next': '2026-12-05-a-stopped-group-says-who-is-next',
  '2026-12-11-android-a-team-chats-question-opens-at-its-message': '2026-12-05-android-a-team-chats-question-opens-at-its-message',
  '2026-12-11-blockers-show-every-failure': '2026-12-05-blockers-show-every-failure',
  '2026-12-11-the-project-manager-logs-your-decisions': '2026-12-05-the-project-manager-logs-your-decisions',
});
// The notes merged while that rename was open, also dated ahead (12 to 17 December), given their merge day (2026-12-06)
// the same way: they sort after every id of RENAMED_FIRST, and a server that shipped them lacks only what came after.
const RENAMED_LATE = Object.freeze({
  '2026-12-12-choose-light-or-dark': '2026-12-06-choose-light-or-dark',
  '2026-12-13-cards-never-get-stuck': '2026-12-06-cards-never-get-stuck',
  '2026-12-13-home-tiles-act': '2026-12-06-home-tiles-act',
  '2026-12-13-your-to-do-stays-yours': '2026-12-06-your-to-do-stays-yours',
  '2026-12-14-android-board-fixes': '2026-12-06-android-board-fixes',
  '2026-12-14-several-weekdays-each-cards-answer-a-board-that-catches-up': '2026-12-06-several-weekdays-each-cards-answer-a-board-that-catches-up',
  '2026-12-15-board-cards-keep-your-project-data-in': '2026-12-06-board-cards-keep-your-project-data-in',
  '2026-12-16-failed-cards-try-again-and-a-waiting-card-says-so': '2026-12-06-failed-cards-try-again-and-a-waiting-card-says-so',
  '2026-12-16-the-project-board-keeps-your-place-when-it-updates': '2026-12-06-the-project-board-keeps-your-place-when-it-updates',
  '2026-12-17-a-card-says-how-fresh-its-value-is': '2026-12-06-a-card-says-how-fresh-its-value-is',
  '2026-12-17-moving-a-tile-keeps-the-tiles-of-your-other-devices': '2026-12-06-moving-a-tile-keeps-the-tiles-of-your-other-devices',
});
const RENAMED = Object.freeze({ ...RENAMED_FIRST, ...RENAMED_LATE });
const OLD_ID = new Map(Object.entries(RENAMED).map(([old, now]) => [now, old]));
// The newest note that kept its id then: a note after it that is not renamed came later, after every old id.
const LAST_KEPT = '2026-12-04-the-android-message-box-keeps-a-long-message-in-view';
// The same for an id of RENAMED_LATE: five notes that kept their ids were merged before those, so a server with
// one of those old ids had them too. A note merged after them (2026-12-06-edit-a-to-do...) sorts after this id.
const LAST_KEPT_LATE = '2026-12-05-the-web-page-has-a-soft-shell';
const POINT_MAX = 200;

// A note's text read as { title, points }, or { error } in plain words. Its text is plain: the apps draw it as text.
function parse(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  const title = (lines.shift() || '').replace(/^#+\s*/, '');
  if (!title || title.startsWith('- ')) return { error: 'has no title on its first line' };
  if (title.length > TITLE_MAX) return { error: `has a title over ${TITLE_MAX} characters` };
  const stray = lines.find((l) => !l.startsWith('- '));
  if (stray) return { error: `has a line that is no point (points start with "- "): ${stray}` };
  const points = lines.map((l) => l.slice(2).trim());
  if (points.length < 2 || points.length > 4) return { error: `has ${points.length} points, not 2 to 4` };
  if (points.some((p) => !p)) return { error: 'has an empty point' };
  const long = points.find((p) => p.length > POINT_MAX);
  if (long) return { error: `has a point over ${POINT_MAX} characters: ${long}` };
  return { title, points };
}

// The language a note is read in: an offered one (lib/i18n), each in its own folder, or English, the default.
const languageOf = (lang) => require('./i18n').clean(lang);

// Every note in `dir`, oldest first: { id, title, points }, or { id, error } for one that can't be shown. A file
// whose name is no id is left out (a README, say). No folder: none. With lang "pl" (any offered language), a note's title
// and points are its twin's in `dir`/pl, where it has a good one.
function read(dir, lang = 'en') {
  const notes = readFolder(dir);
  if (languageOf(lang) === 'en') return notes;
  const twins = new Map(readFolder(path.join(dir, languageOf(lang))).filter((n) => !n.error).map((n) => [n.id, n]));
  return notes.map((n) => (!n.error && twins.has(n.id) ? twins.get(n.id) : n));
}

function readFolder(dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  // Sorted by id, not by file name: "x-y.md" sorts before "x.md", while the ids are compared as "x" < "x-y".
  const ids = names.filter((f) => f.endsWith('.md') && ID.test(f.slice(0, -3))).map((f) => f.slice(0, -3)).sort();
  return ids.map((id) => {
    let text;
    try { text = fs.readFileSync(path.join(dir, `${id}.md`), 'utf8'); } catch (e) { return { id, error: e.message }; }
    return { id, ...parse(text) };
  });
}

// Whether a server or an account that had every note up to `id` has the note `now`. `id` is old when it is a
// renamed note's old id or any id up to LAST_KEPT (renamed notes now sort before some of those, on the same day):
// it had each note that sorted at or before it then, and none added since (a kept note up to LAST_KEPT, or up to
// LAST_KEPT_LATE for an old id of RENAMED_LATE). Any other id has the notes up to it.
function had(id, now) {
  if (OLD_ID.has(id) || (!Object.hasOwn(RENAMED, id) && id > LAST_KEPT)) return now <= id;
  const kept = Object.hasOwn(RENAMED_LATE, id) ? LAST_KEPT_LATE : LAST_KEPT;
  const then = OLD_ID.get(now) ?? (now <= kept ? now : null);
  return then !== null && then <= id;
}

// Whether a server whose newest note is `newest` ships the note `id` (a fix named by its note, #1569), either id old
// or new.
const ships = (newest, id) => had(newest, Object.hasOwn(RENAMED, id) ? RENAMED[id] : id);

// The id of the newest note in `dir`, or null: what a botdot server of this version ships (its /api/version).
const newest = (dir = DIR) => read(dir).filter((n) => !n.error).at(-1)?.id || null;

// The notes in `dir` after `id`, newest first, all of them (#380), in `lang`: what moving from a version whose newest
// note is `id` brings (#303). No id: none, since nothing says which notes that version has.
function after(id, { dir = DIR, lang = 'en' } = {}) {
  if (typeof id !== 'string' || !ID.test(id)) return [];
  return read(dir, lang).filter((n) => !n.error && !had(id, n.id)).reverse().map(({ id: i, title, points }) => ({ id: i, title, points }));
}

// An account's What's new: the notes in `dir` it has not seen, and marking them seen. dataDir: the account's data.
// The ids are the same in every language, so what was seen stays seen when the account's language changes.
function create({ dir, dataDir }) {
  const file = path.join(dataDir, 'whats-new.json');
  const notes = () => read(dir).filter((n) => !n.error);
  const newestId = () => notes().at(-1)?.id || '';
  // An account without a seen id (a new account, or a server that just got What's new) has seen every note up to
  // now: '' before the first note there is, so that one shows once it comes.
  const seenId = () => {
    const kept = readJson(file, null);
    if (typeof kept?.seen === 'string') return kept.seen;
    const baseline = newestId();
    writeJson(file, { seen: baseline });
    return baseline;
  };
  seenId(); // the baseline is taken when the server starts (after an update, or a new account), not when an app asks
  return {
    // The notes it has not seen, newest first, every one (#380): closing the pop-up marks them all seen, so one left
    // out would never show.
    unseen(lang = 'en') {
      const seen = seenId();
      return read(dir, lang).filter((n) => !n.error && !had(seen, n.id)).reverse().map(({ id, title, points }) => ({ id, title, points }));
    },
    // Everything up to `id` counts as seen. Never back: an id it had (an older one) leaves what was seen as it is.
    // What is kept is the newest note whose every note up to it was had already or is up to `id`, so a note that sorts
    // among renamed ones (a kept id, merged after them) never brings back the renamed notes after it, seen or not.
    seen(id) {
      const all = notes().map((n) => n.id);
      if (typeof id !== 'string' || !all.includes(id)) throw Object.assign(new Error('Say which note was seen (id).'), { status: 400 });
      const current = seenId();
      if (had(current, id)) return { ok: true };
      let reach = 0; // the notes before it are all had or up to `id`
      while (reach < all.length && (had(current, all[reach]) || all[reach] <= id)) reach++;
      // The newest of them that is read the same way as a seen id: it has every note up to it, as they are.
      let kept = id;
      for (let k = reach - 1; k >= 0; k--) {
        if (all[k] >= id && all.slice(0, k + 1).every((n) => had(all[k], n))) { kept = all[k]; break; }
      }
      writeJson(file, { seen: kept });
      return { ok: true };
    },
  };
}

module.exports = { create, parse, read, newest, after, had, ships, RENAMED, DIR, ID };
