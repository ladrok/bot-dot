// What's new (#219): the notes in whats-new/ (a title and 2 to 4 points each), shown once per account after an update
// that brings one, newest first, every one (#380); a new account and a server that just got What's new have seen all.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, ROOT } = require('./helpers');
const whatsNew = require('../lib/whats-new');

const NOTES = path.join(ROOT, 'whats-new');
const note = (title, n = 3) => `${title}\n${Array.from({ length: n }, (_, i) => `- Point ${i + 1}`).join('\n')}\n`;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'whats-new-'));
const write = (dir, id, text = note(`Note ${id}`)) => fs.writeFileSync(path.join(dir, `${id}.md`), text);

test("every note in whats-new/ has a title and 2 to 4 points, and a name that is its id", () => {
  // A folder is a language's twins (ADR 280), checked below.
  const files = fs.readdirSync(NOTES, { withFileTypes: true }).filter((f) => f.isFile() && f.name !== 'README.md').map((f) => f.name);
  assert.ok(files.length > 0, 'whats-new/ has notes');
  for (const f of files) {
    assert.match(f, /\.md$/, `${f} is a .md note`);
    assert.match(f.slice(0, -3), whatsNew.ID, `${f} is named YYYY-MM-DD-short-name.md`);
  }
  for (const n of whatsNew.read(NOTES)) assert.equal(n.error, undefined, `whats-new/${n.id}.md ${n.error}`);
});

test('no note in whats-new/ is dated after today: one dated ahead hides every later note until its day', () => {
  // Today anywhere on Earth (UTC+14 is the furthest ahead), so a note dated the day it is written always passes.
  const today = new Date(Date.now() + 14 * 3600e3).toISOString().slice(0, 10);
  const ahead = whatsNew.read(NOTES).map((n) => n.id).filter((id) => id.slice(0, 10) > today);
  assert.deepEqual(ahead, [], `notes dated after ${today}: give each the day it is merged`);
});

test('every note has a Polish twin in whats-new/pl/ by the same rules, and every twin an English note (#646)', () => {
  const english = fs.readdirSync(NOTES).filter((f) => f.endsWith('.md') && f !== 'README.md').sort();
  const polish = fs.readdirSync(path.join(NOTES, 'pl')).sort();
  for (const f of polish) assert.match(f, /\.md$/, `whats-new/pl/${f} is a .md note`);
  assert.deepEqual(english.filter((f) => !polish.includes(f)), [], 'notes with no Polish twin in whats-new/pl/');
  assert.deepEqual(polish.filter((f) => !english.includes(f)), [], 'Polish notes in whats-new/pl/ with no English note');
  for (const n of whatsNew.read(path.join(NOTES, 'pl'))) assert.equal(n.error, undefined, `whats-new/pl/${n.id}.md ${n.error}`);
  const translated = whatsNew.read(NOTES, 'pl');
  assert.equal(translated.length, english.length);
  const original = whatsNew.read(NOTES);
  const same = translated.filter((n, i) => n.title === original[i].title);
  assert.deepEqual(same.map((n) => n.id), [], 'Polish twins with the English title');
});

test("every other folder of whats-new/ is a language the interface offers, whose twins each have an English note and keep the rules (ADR 280)", () => {
  const i18n = require('../lib/i18n');
  const english = new Set(fs.readdirSync(NOTES).filter((f) => f.endsWith('.md') && f !== 'README.md'));
  for (const d of fs.readdirSync(NOTES, { withFileTypes: true }).filter((f) => f.isDirectory()).map((f) => f.name)) {
    assert.ok(i18n.isOffered(d) && d !== 'en', `whats-new/${d}/ is no language lib/i18n offers (a folder lib/i18n/${d}/)`);
    for (const f of fs.readdirSync(path.join(NOTES, d))) {
      assert.match(f, /\.md$/, `whats-new/${d}/${f} is a .md note`);
      assert.ok(english.has(f), `whats-new/${d}/${f} has no English note`);
    }
    for (const n of whatsNew.read(path.join(NOTES, d))) assert.equal(n.error, undefined, `whats-new/${d}/${n.id}.md ${n.error}`);
  }
});

test('in Polish: the twin where it is good, the English note where it is missing or broken, English for any other language', () => {
  const dir = tmp();
  for (const id of ['2026-10-01-a', '2026-10-02-b', '2026-10-03-c']) write(dir, id);
  fs.mkdirSync(path.join(dir, 'pl'));
  write(path.join(dir, 'pl'), '2026-10-01-a', 'Notatka a\n- Punkt 1\n- Punkt 2\n');
  write(path.join(dir, 'pl'), '2026-10-03-c', 'Zepsuta\n- Tylko jeden punkt\n');
  assert.deepEqual(whatsNew.read(dir, 'pl').map((n) => n.title), ['Notatka a', 'Note 2026-10-02-b', 'Note 2026-10-03-c']);
  for (const lang of ['en', 'de', undefined, null, '../pl']) assert.deepEqual(whatsNew.read(dir, lang).map((n) => n.title), ['Note 2026-10-01-a', 'Note 2026-10-02-b', 'Note 2026-10-03-c'], String(lang));
  assert.deepEqual(whatsNew.after('2026-10-01-a', { dir, lang: 'pl' }).map((n) => n.title), ['Note 2026-10-03-c', 'Note 2026-10-02-b']);
  assert.deepEqual(whatsNew.after('2026-09-30-x', { dir, lang: 'pl' }).at(-1), { id: '2026-10-01-a', title: 'Notatka a', points: ['Punkt 1', 'Punkt 2'] });
  assert.equal(whatsNew.newest(dir), '2026-10-03-c', 'the pl folder is no note');
});

test('whats-new/ goes into the image (.dockerignore is an allowlist)', () => {
  const lines = fs.readFileSync(path.join(ROOT, '.dockerignore'), 'utf8').split('\n').map((l) => l.trim());
  assert.ok(lines.includes('!whats-new/'), '.dockerignore lets whats-new/ through');
});

test('a note with no title, 1 point or 5 points is refused; a good one reads as plain text', () => {
  assert.match(whatsNew.parse('').error, /no title/);
  assert.match(whatsNew.parse('- Point 1\n- Point 2').error, /no title/);
  assert.match(whatsNew.parse(note('Title', 1)).error, /1 points/);
  assert.match(whatsNew.parse(note('Title', 5)).error, /5 points/);
  assert.match(whatsNew.parse('Title\n- One\nstray line\n- Two').error, /no point/);
  assert.match(whatsNew.parse(`${'x'.repeat(81)}\n- a\n- b`).error, /title over/);
  assert.deepEqual(whatsNew.parse('# Faster replies\r\n\r\n- One <b>bold</b>\n-  Two  \n'), { title: 'Faster replies', points: ['One <b>bold</b>', 'Two'] });
});

test('unseen notes: none at first, then every new one newest first, until seen', () => {
  const dir = tmp(), dataDir = tmp();
  write(dir, '2026-10-01-old');
  fs.writeFileSync(path.join(dir, 'README.md'), 'not a note');
  const w = whatsNew.create({ dir, dataDir });
  for (const d of ['02', '03', '04', '05', '06']) write(dir, `2026-10-${d}-new`); // nobody asked before the update
  assert.deepEqual(whatsNew.create({ dir: tmp(), dataDir: tmp() }).unseen(), [], 'a new account has seen the notes up to now');
  write(dir, '2026-10-07-broken', note('Broken', 5));
  assert.deepEqual(w.unseen().map((n) => n.id), ['2026-10-06-new', '2026-10-05-new', '2026-10-04-new', '2026-10-03-new', '2026-10-02-new'], 'none left out (#380)');
  assert.deepEqual(w.unseen()[0], { id: '2026-10-06-new', title: 'Note 2026-10-06-new', points: ['Point 1', 'Point 2', 'Point 3'] });
  w.seen('2026-10-06-new');
  assert.deepEqual(w.unseen(), []);
  w.seen('2026-10-02-new');
  assert.deepEqual(w.unseen(), [], 'an older id never takes it back');
  assert.throws(() => w.seen('../etc'), /which note/);
  assert.throws(() => w.seen('2099-01-01-future'), /which note/, 'only a note there is');
});

test('an id from before the notes got their merge dates had exactly the notes that sorted at or before it then', () => {
  for (const [old, now] of Object.entries(whatsNew.RENAMED)) assert.equal(old.slice(10), now.slice(10), `${old}: only its date changes`);
  const K1 = '2026-12-01-zz-kept', K2 = '2026-12-04-not-renamed', LATE = '2026-12-06-next';
  const R1 = '2026-12-01-a-member-is-named-by-its-whole-name'; // 12-06 then
  const R2 = '2026-12-02-a-chat-you-read-back-up-stays-where-you-are'; // 12-09 then
  const R3 = '2026-12-02-a-new-secret-for-a-saved-login-is-typed-where-you-talk'; // 12-08 then
  const R4 = '2026-12-05-a-group-message-nobody-answered-says-so'; // 12-11 then
  const R5 = '2026-12-05-todo-counts-only-todos'; // 12-10 then
  const dir = tmp();
  for (const id of [K1, R1, R2, R3, K2, R4, R5, LATE]) write(dir, id);
  const ids = (notes) => notes.map((n) => n.id).sort();
  // An account that saw a-new-secret (12-08 then): a-chat (12-09), the 12-10 and 12-11 notes and one added since show.
  const dataDir = tmp();
  fs.writeFileSync(path.join(dataDir, 'whats-new.json'), JSON.stringify({ seen: '2026-12-08-a-new-secret-for-a-saved-login-is-typed-where-you-talk' }));
  const w = whatsNew.create({ dir, dataDir });
  assert.deepEqual(ids(w.unseen()), [R2, R4, R5, LATE]);
  w.seen(LATE);
  assert.deepEqual(w.unseen(), [], 'seen in the ids now');
  // An account that saw the newest note then: only the one added since.
  const all = tmp();
  fs.writeFileSync(path.join(all, 'whats-new.json'), JSON.stringify({ seen: '2026-12-11-a-group-message-nobody-answered-says-so' }));
  assert.deepEqual(ids(whatsNew.create({ dir, dataDir: all }).unseen()), [LATE]);
  // A server not yet updated says its newest note by its id then: the update brings exactly what it lacks.
  assert.deepEqual(ids(whatsNew.after(K1, { dir })), [R1, R2, R3, K2, R4, R5, LATE], 'a kept id: not the kept note it has, all renamed ones');
  assert.deepEqual(ids(whatsNew.after('2026-12-10-todo-counts-only-todos', { dir })), [R4, LATE]);
  assert.deepEqual(ids(whatsNew.after(R5, { dir })), [LATE], 'an id now has the notes up to it');
  // A report fixed in a note (#1569), either id old or new, against a server's newest note, old or new.
  assert.equal(whatsNew.ships(K2, K1), true, 'a kept id has the kept notes before it');
  assert.equal(whatsNew.ships(K2, R2), false, 'a kept id from then lacked a-chat (12-09 then)');
  assert.equal(whatsNew.ships('2026-12-11-a-group-message-nobody-answered-says-so', '2026-12-11-a-group-message-nobody-answered-says-so'), true, 'both old');
  assert.equal(whatsNew.ships(LATE, '2026-12-11-a-group-message-nobody-answered-says-so'), true, 'fixed under the old id, server updated');
  assert.equal(whatsNew.ships('2026-12-10-todo-counts-only-todos', R4), false, 'a server without the fix is never said to have it');
  assert.equal(whatsNew.ships(R5, R2), true, 'ids now compare as they are');
});

test('the notes merged while that rename was open, dated 12 to 17 December, are read by their old ids too', () => {
  for (const [old, now] of Object.entries(whatsNew.RENAMED)) assert.equal(old.slice(10), now.slice(10), `${old}: only its date changes`);
  const L1 = '2026-12-12-choose-light-or-dark', L3 = '2026-12-14-android-board-fixes', L5 = '2026-12-17-moving-a-tile-keeps-the-tiles-of-your-other-devices';
  const N1 = '2026-12-06-choose-light-or-dark', N2 = '2026-12-06-cards-never-get-stuck', N3 = '2026-12-06-android-board-fixes', N5 = '2026-12-06-moving-a-tile-keeps-the-tiles-of-your-other-devices';
  const K = '2026-12-05-the-web-page-has-a-soft-shell'; // kept its id, merged before the 12 to 17 December notes
  const FIRST = '2026-12-05-todo-counts-only-todos'; // renamed by the first rename (12-10 then)
  const LATE = '2026-12-06-edit-a-to-do-and-undo-for-tick-delete-and-remove'; // merged after them, sorts before them
  const dir = tmp();
  for (const id of [K, FIRST, N1, N2, N3, N5, LATE]) write(dir, id);
  const ids = (notes) => notes.map((n) => n.id).sort();
  // An account that saw android-board-fixes (12-14 then): what sorted after it, and the note added since, show.
  const dataDir = tmp();
  fs.writeFileSync(path.join(dataDir, 'whats-new.json'), JSON.stringify({ seen: L3 }));
  assert.deepEqual(ids(whatsNew.create({ dir, dataDir }).unseen()), [N5, LATE].sort(), 'not the notes up to 12-14 then, nor the kept one');
  // An account that saw the newest of them: only the note added since, though it sorts before.
  const all = tmp();
  fs.writeFileSync(path.join(all, 'whats-new.json'), JSON.stringify({ seen: L5 }));
  assert.deepEqual(ids(whatsNew.create({ dir, dataDir: all }).unseen()), [LATE]);
  // An account on an id of the first rename (12-10 then) has none of them: every one shows.
  const first = tmp();
  fs.writeFileSync(path.join(first, 'whats-new.json'), JSON.stringify({ seen: '2026-12-10-todo-counts-only-todos' }));
  assert.deepEqual(ids(whatsNew.create({ dir, dataDir: first }).unseen()), [K, N1, N2, N3, N5, LATE].sort(), 'a note kept after the first rename still shows there');
  // A server not yet updated says its newest note by its old id.
  assert.deepEqual(ids(whatsNew.after(L1, { dir })), [N2, N3, N5, LATE].sort(), 'an old id had the one it was, and the kept ones before it');
  assert.deepEqual(ids(whatsNew.after(L5, { dir })), [LATE]);
  assert.deepEqual(ids(whatsNew.after(N3, { dir })), [N1, N2, N5, LATE].sort(), 'an id now has the notes up to it');
  // A report fixed in one of them (#1569), under either id, against a server's newest note, old or new.
  assert.equal(whatsNew.ships(L5, N2), true, 'fixed under the id now, server on an old id');
  assert.equal(whatsNew.ships(L5, '2026-12-13-cards-never-get-stuck'), true, 'both old');
  assert.equal(whatsNew.ships(L1, '2026-12-13-cards-never-get-stuck'), false, 'a server without the fix is never said to have it');
  assert.equal(whatsNew.ships(L1, N2), false);
  assert.equal(whatsNew.ships(L5, K), true, 'the kept note was there before the 12 to 17 December ones');
  assert.equal(whatsNew.ships(L5, LATE), false, 'the note merged after them is not there');
  assert.equal(whatsNew.ships('2026-12-11-blockers-show-every-failure', N1), false, 'a server on the first rename lacks them');
  assert.equal(whatsNew.ships('2026-12-11-blockers-show-every-failure', K), false, 'and the kept note too, as before');
  assert.equal(whatsNew.ships(LATE, N1), true, 'ids now compare as they are');
  assert.equal(whatsNew.ships(N1, LATE), false);
});

test('closing the pop-up on a kept note among renamed ones keeps every renamed note after it seen too', () => {
  const dir = tmp();
  const LATE = '2026-12-06-edit-a-to-do-and-undo-for-tick-delete-and-remove'; // kept, merged after the renamed ones, sorts among them
  const K = '2026-12-05-the-web-page-has-a-soft-shell', FIRST = '2026-12-05-todo-counts-only-todos';
  for (const id of [K, FIRST, LATE, ...Object.values(whatsNew.RENAMED).filter((n) => n.startsWith('2026-12-06-'))]) write(dir, id);
  // Every old id of both renames, then the pop-up closed on the newest note shown (entries[0].id of unseen()).
  for (const old of Object.keys(whatsNew.RENAMED)) {
    const dataDir = tmp();
    fs.writeFileSync(path.join(dataDir, 'whats-new.json'), JSON.stringify({ seen: old }));
    const w = whatsNew.create({ dir, dataDir });
    const shown = w.unseen();
    if (shown.length) w.seen(shown[0].id);
    assert.deepEqual(w.unseen(), [], `${old}: closed once, nothing comes back`);
    assert.deepEqual(whatsNew.create({ dir, dataDir }).unseen(), [], `${old}: still none after a restart`);
  }
  // The case on main: seen is its newest old id; only LATE shows, and closing it leaves no note to come back.
  const L5 = '2026-12-17-moving-a-tile-keeps-the-tiles-of-your-other-devices';
  const dataDir = tmp();
  fs.writeFileSync(path.join(dataDir, 'whats-new.json'), JSON.stringify({ seen: L5 }));
  const w = whatsNew.create({ dir, dataDir });
  assert.deepEqual(w.unseen().map((n) => n.id), [LATE]);
  w.seen(LATE);
  assert.deepEqual(w.unseen(), []);
  // A note after it still shows, and an older id never takes it back.
  write(dir, '2026-12-07-next');
  assert.deepEqual(w.unseen().map((n) => n.id), ['2026-12-07-next']);
  w.seen(K);
  assert.deepEqual(w.unseen().map((n) => n.id), ['2026-12-07-next'], 'an older id leaves what was seen as it is');
  w.seen('2026-12-07-next');
  assert.deepEqual(w.unseen(), []);
});

test("a note whose name starts another's sorts by its id, so a new account has seen both and the newest is the longer", () => {
  const dir = tmp();
  write(dir, '2026-10-29-todo');
  write(dir, '2026-10-29-todo-hover'); // its file sorts first ('-' before '.'), its id after
  assert.deepEqual(whatsNew.read(dir).map((n) => n.id), ['2026-10-29-todo', '2026-10-29-todo-hover']);
  assert.equal(whatsNew.newest(dir), '2026-10-29-todo-hover');
  assert.deepEqual(whatsNew.create({ dir, dataDir: tmp() }).unseen(), [], 'a new account shows no old note');
  assert.deepEqual(whatsNew.after('2026-10-29-todo', { dir }).map((n) => n.id), ['2026-10-29-todo-hover']);
});

test('with no notes yet, the first note that comes shows', () => {
  const dir = tmp(), dataDir = tmp();
  const w = whatsNew.create({ dir, dataDir });
  assert.deepEqual(w.unseen(), []);
  write(dir, '2026-10-21-first');
  assert.deepEqual(w.unseen().map((n) => n.id), ['2026-10-21-first']);
});

test('the routes: GET /api/whats-new shows a new note once it came, POST /api/whats-new/seen ends it, for every app', async () => {
  const notes = tmp();
  write(notes, '2026-10-20-before');
  const env = { BOT_DOT_WHATS_NEW_DIR: notes };
  let srv = await startServer({ env });
  try {
    assert.ok((await srv.api('/version')).data.features.includes('whats-new'));
    assert.equal((await srv.api('/version')).data.whatsNew, '2026-10-20-before', 'the newest note it ships, for the front door (#303)');
    assert.deepEqual((await srv.api('/whats-new')).data, { entries: [] }, 'the notes before count as seen');
    write(notes, '2026-10-21-example', note('Example', 3)); // an update brought it
    const r = await srv.api('/whats-new');
    assert.deepEqual(r.data, { entries: [{ id: '2026-10-21-example', title: 'Example', points: ['Point 1', 'Point 2', 'Point 3'] }] });
    // An account whose language is Polish (#646, its setting in data/settings.json) is sent the Polish twin.
    fs.mkdirSync(path.join(notes, 'pl'));
    write(path.join(notes, 'pl'), '2026-10-21-example', 'Przykład\n- Punkt 1\n- Punkt 2\n');
    const settingsFile = path.join(srv.dir, 'data', 'settings.json');
    const kept = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')) : {};
    fs.writeFileSync(settingsFile, JSON.stringify({ ...kept, language: 'pl' }));
    assert.deepEqual((await srv.api('/whats-new')).data, { entries: [{ id: '2026-10-21-example', title: 'Przykład', points: ['Punkt 1', 'Punkt 2'] }] });
    fs.writeFileSync(settingsFile, JSON.stringify(kept));
    assert.deepEqual((await srv.api('/whats-new/seen', { method: 'POST', body: { id: 'nonsense' } })).status, 400);
    assert.deepEqual((await srv.api('/whats-new/seen', { method: 'POST', body: { id: '2026-10-21-example' } })).data, { ok: true });
    assert.deepEqual((await srv.api('/whats-new')).data, { entries: [] }, 'the other app sees it gone too');
    await srv.stop();
    srv = await startServer({ dir: srv.dir, env });
    assert.deepEqual((await srv.api('/whats-new')).data, { entries: [] }, 'kept after a restart');
  } finally { await srv.stop(); }
});
