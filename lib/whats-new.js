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
// from before (an account's seen id, the newest note of a server not yet updated) is read through `current`.
const RENAMED = Object.freeze({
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
const OLD_ID = new Map(Object.entries(RENAMED).map(([old, now]) => [now, old]));
// The newest note that kept its id then: a note after it that is not renamed came later, after every old id.
const LAST_KEPT = '2026-12-04-the-android-message-box-keeps-a-long-message-in-view';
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

// An old id read in today's ids: the newest note before which every note sorted at or before it then (a note added
// since sorts after it). So a note that
// came after it then still comes after it, and a note it had seen may show again, never the other way. An old id is
// a renamed one or any up to LAST_KEPT (renamed notes now sort before some of those, on the same day); a renamed
// note's id now, and any id after LAST_KEPT, is itself. '' when not even the first note sorted before it then.
function current(id, ids) {
  if (OLD_ID.has(id) || (!Object.hasOwn(RENAMED, id) && id > LAST_KEPT)) return id;
  let at = '';
  for (const now of ids) {
    const then = OLD_ID.get(now) ?? (now <= LAST_KEPT ? now : null);
    if (then === null || then > id) break;
    at = now;
  }
  return at;
}

// Whether a server whose newest note is `newest` ships the note `id` (a fix named by its note, #1569), either id old
// or new: `id` in today's id, `newest` read as `current` does, so a server is never said to have a note it lacks.
function ships(newest, id, dir = DIR) {
  const ids = read(dir).filter((n) => !n.error).map((n) => n.id);
  return (Object.hasOwn(RENAMED, id) ? RENAMED[id] : id) <= current(newest, ids);
}

// The id of the newest note in `dir`, or null: what a botdot server of this version ships (its /api/version).
const newest = (dir = DIR) => read(dir).filter((n) => !n.error).at(-1)?.id || null;

// The notes in `dir` after `id`, newest first, all of them (#380), in `lang`: what moving from a version whose newest
// note is `id` brings (#303). No id: none, since nothing says which notes that version has.
function after(id, { dir = DIR, lang = 'en' } = {}) {
  if (typeof id !== 'string' || !ID.test(id)) return [];
  const from = current(id, read(dir).filter((n) => !n.error).map((n) => n.id));
  return read(dir, lang).filter((n) => !n.error && n.id > from).reverse().map(({ id: i, title, points }) => ({ id: i, title, points }));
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
    if (typeof kept?.seen === 'string') {
      // A seen id from before the renames is kept in today's ids, once.
      const now = current(kept.seen, notes().map((n) => n.id));
      if (now !== kept.seen) writeJson(file, { seen: now });
      return now;
    }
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
      return read(dir, lang).filter((n) => !n.error && n.id > seen).reverse().map(({ id, title, points }) => ({ id, title, points }));
    },
    // Everything up to `id` counts as seen. Never back: an older id leaves what was seen as it is.
    seen(id) {
      if (typeof id !== 'string' || !notes().some((n) => n.id === id)) throw Object.assign(new Error('Say which note was seen (id).'), { status: 400 });
      if (id > seenId()) writeJson(file, { seen: id });
      return { ok: true };
    },
  };
}

module.exports = { create, parse, read, newest, after, current, ships, RENAMED, DIR, ID };
