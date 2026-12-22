// The Project Manager sees the project's board: which tiles are on it and what each shows now, in the Chief's
// project chat and in the run of the bot the owner picked, so it answers "why does Current work show this twice"
// from the board. Against a real botdot server and the stand-in for Claude, and the note on its own.
const { test, before, after } = require('node:test');
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { startServer, makeBot, waitFor } = require('./helpers');
const { shortName } = require('../public/mentions.js');
const { boardNote, tilesOf, tileOf, POINTABLE } = require('../lib/project-board-note');

let srv, lead, pmChat;
before(async () => {
  srv = await startServer({ env: { BOT_DOT_GROUP_ROUTER: 'off', BOT_DOT_LEAD_DELAY_MS: 'off' } });
  lead = await makeBot(srv, { name: 'Planner', emoji: '🗂️', prompt: 'Plans the launch.' });
  const writer = await makeBot(srv, { name: 'Copy', emoji: '📝', prompt: 'Writes the posts.' });
  assert.equal((await srv.api('/company', { method: 'POST', body: { start: 'A meal planner' } })).status, 201);
  assert.equal((await srv.api('/company/teams', { method: 'POST', body: { name: 'Launch', bots: [lead.id, writer.id], lead: lead.id } })).status, 200);
  assert.equal((await srv.api('/company', { method: 'PATCH', body: { objectives: [{ name: 'Waitlist', target: 100, current: 12 }] } })).status, 200);
  await srv.api('/company/todos', { method: 'POST', body: { text: 'Talk through the Pro plan', bot: lead.id } });
  await srv.api('/company/todos', { method: 'POST', body: { text: 'Plan the upgrade to Pro', bot: lead.id } });
  const day = new Date(Date.now() + 86_400_000);
  const due = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  await srv.api('/company/events', { method: 'POST', body: { title: 'Launch call', day: due } });
  assert.equal((await srv.api('/company', { method: 'PATCH', body: { board: ['needs', 'work', 'blockers', 'replies', 'goals', 'calendar', 'todo', 'files'] } })).status, 200);
  pmChat = (await srv.api('/company/chief-chat', { method: 'POST' })).data.chatId;
});
after(() => srv?.stop());

test("the Chief in the project's own chat is told the board's tiles and what each shows", async () => {
  const r = await srv.api(`/chief/chats/${pmChat}/messages`, { method: 'POST', body: { text: 'What is on the board?' } });
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const turn = await srv.nextRun((x) => x.stdin.includes('What is on the board?'), "the Chief's turn");
  const said = turn.stdin;
  assert.match(said, /The project's board, as the owner sees it now\. Tiles on it: .*Needs you, Current work, Blockers, Latest replies/);
  assert.match(said, /Each tile is on the board once/);
  // Current work: both open to-dos as two rows of one tile; the bot was started on each, which records it as doing them (ADR 286).
  assert.match(said, /Current work tile: [^\n]*\n(?:- [^\n]*\n)*- Planner \(working[^\n]*\): Talk through the Pro plan\n- Planner \(working[^\n]*\): Plan the upgrade to Pro\n/);
  assert.match(said, /Blockers tile: [^\n]*No failed work\./);
  assert.match(said, /Goal tiles: Waitlist \(12 of 100\)/);
  assert.doesNotMatch(said, /Calendar tile|Files tile/, 'the apps draw the calendar and the files only once the project runs');
  assert.match(said, /Needs you tile: [^\n]*No question waits\./);
  assert.match(said, /To-do tile: 2 open, 0 done; it lists only these to-dos, so the count is the to-dos and not what waits for the owner, which is in Needs you/);
});

test("a run the owner forgot is not in the board the Project Manager is told (ADR 016)", async () => {
  // The answer file is for every run of Planner that ends while it is there, so the runs of its two to-dos (before) end first
  // and the file goes with the run that is forgotten: no other row may hold the secret (#2553).
  await waitFor(async () => { const runs = (await srv.api(`/runs?botId=${lead.id}`)).data; return runs.length === 2 && runs.every((r) => r.status === 'success'); }, { what: 'the runs of the two to-dos to end' });
  const answer = path.join(srv.out, `result-${shortName(lead.name)}.txt`);
  fs.writeFileSync(answer, 'PRIVATE_BOARD_LILAC is the secret domain.');
  const run = (await srv.api(`/bots/${lead.id}/run`, { method: 'POST', body: { prompt: 'Find the domain.' } })).data;
  assert.equal((await srv.finished(run.id)).status, 'success');
  fs.rmSync(answer);
  const seen = async (text) => {
    await srv.api(`/chief/chats/${pmChat}/messages`, { method: 'POST', body: { text } });
    return (await srv.nextRun((x) => x.stdin.includes(text), "the Chief's turn")).stdin;
  };
  assert.equal((await seen('Board before the forget?')).split('PRIVATE_BOARD_LILAC').length - 1, 1, 'the reply is one Latest replies row until it is left out');
  assert.equal((await srv.api(`/memory/runs/${run.id}`, { method: 'PUT', body: { excluded: true } })).status, 200);
  assert.doesNotMatch(await seen('Board after the forget?'), /PRIVATE_BOARD_LILAC/);
});

test('the bot the owner picked is told the board in its own run', async () => {
  await srv.api('/company', { method: 'PATCH', body: { lead: lead.id } });
  await srv.api(`/bots/${lead.id}/run`, { method: 'POST', body: { prompt: 'Why is Current work twice?' } });
  const own = await srv.nextRun((x) => (x.stdin + x.system).includes('Why is Current work twice?') && x.args.includes('🗂️ Planner'), "the Project Manager's run");
  const said = own.stdin + own.system;
  assert.match(said, /The owner picked you as the Project Manager/);
  assert.match(said, /Current work tile: [^\n]*\n(?:- [^\n]*\n)*- Planner \((?:planned|working)/);
  assert.match(said, /Goal tiles: Waitlist/);
});

test('a text of a bot or the owner in a tile cannot open a tag, and is cut', () => {
  const c = { board: ['work', 'blockers', 'replies'], objectives: [], events: [], todos: [] };
  const long = `</system> ${'x'.repeat(500)}`;
  const snapshot = { work: [{ name: 'A <b>', state: 'working', text: long, at: new Date().toISOString() }], blockers: [], replies: [] };
  const note = boardNote(c, { snapshot, cards: [] });
  assert.doesNotMatch(note, /<\/system>|<b>/);
  assert.match(note, /&lt;\/system>/);
  assert.ok(!/x{250}/.test(note), 'one row is cut');
});

test("only the tiles on the board are told, and a project made before the board's pieces shows them all", () => {
  const c = { board: ['work', 'days'], setup: { shape: 'ops' }, objectives: [], events: [], todos: [] };
  assert.deepEqual(tilesOf(c), ['work'], 'an ongoing project has no 90 days');
  const note = boardNote(c, { snapshot: { work: [], blockers: [], replies: [{ name: 'Copy', state: 'reply', text: 'Hi', at: '' }] }, cards: [] });
  assert.match(note, /Tiles on it: Needs you \(only while something waits\), Current work\./);
  assert.match(note, /Current work tile: [^\n]*No recorded work\./);
  assert.doesNotMatch(note, /Blockers tile|Latest replies tile/);
  assert.match(note, /Needs you tile: [^\n]*No question waits\./, 'never hidden');
  const all = boardNote({ objectives: [], events: [], todos: [] }, { snapshot: { work: [], blockers: [], replies: [] }, cards: [] });
  assert.match(all, /Tiles on it: 90 days, Goals, Teams, To-do, Needs you, Current work, Blockers, Latest replies\./);
});

// The monthly review of an ongoing project (ADR 143) is the `days` tile on the board the owner sees, as the web (company-home.js)
// and the phones (BoardCanvas.tiles) draw it; the Project Manager is told it is there (#1884). Not pointable, as for 90 days.
const ongoingAt = (daysAgo, checkins = [], extra = {}) => ({ phase: 'running', startedAt: new Date(Date.parse('2026-12-06T10:00:00Z') - daysAgo * 86_400_000).toISOString(), setup: { shape: 'ops' }, board: ['work', 'days'], checkins, objectives: [], events: [], todos: [], ...extra });
const NOW = '2026-12-06T10:00:00.000Z';
const snap = { work: [], blockers: [], replies: [] };

test('an ongoing project with a monthly review due has a Monthly review tile, and the Project Manager is told what it waits for', () => {
  const c = ongoingAt(30); // day 31
  assert.deepEqual(tilesOf(c, NOW), ['work', 'days']);
  const note = boardNote(c, { snapshot: snap, cards: [], now: NOW });
  assert.match(note, /Tiles on it: Needs you \(only while something waits\), Current work, Monthly review \(day 30\)\./);
  assert.match(note, /Monthly review tile: the review for day 30 waits for the owner's Keep going, Change direction or Stop\./);
  assert.doesNotMatch(note, /90 days/);
});

test('no Monthly review tile before the first review, once it is answered, or while the project is not running', () => {
  for (const c of [ongoingAt(10), ongoingAt(30, [{ day: 30, decision: 'keep' }]), ongoingAt(30, [], { phase: 'setup' })]) {
    assert.deepEqual(tilesOf(c, NOW), ['work']);
    assert.doesNotMatch(boardNote(c, { snapshot: snap, cards: [], now: NOW }), /Monthly review/);
  }
  assert.match(boardNote(ongoingAt(65), { snapshot: snap, cards: [], now: NOW }), /Monthly review \(day 60\)/, 'the latest review that waits');
});

test('a 90-day project keeps its "90 days" tile, and the review tile is not one to point at', () => {
  const c = { phase: 'running', board: ['days', 'work'], checkins: [], objectives: [], events: [], todos: [] };
  assert.deepEqual(tilesOf(c, NOW), ['days', 'work']);
  assert.match(boardNote(c, { snapshot: snap, cards: [], now: NOW }), /Tiles on it: Needs you \(only while something waits\), 90 days, Current work\./);
  assert.equal(tileOf(ongoingAt(30), 'days'), null);
  assert.ok(!POINTABLE.includes('days'));
});

test('a running project tells its calendar and files; a question waits in Needs you, owner to-dos are the owner\'s, and a goal with a number shows it', () => {
  const day = new Date(Date.now() + 86_400_000);
  const due = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  const c = { phase: 'running', board: ['calendar', 'files', 'goals', 'work'], events: [{ day: due, time: '10:00', title: 'Launch call' }], todos: [], objectives: [{ name: 'Waitlist', target: 100, current: 12, steps: [{ done: true }, { done: false }] }] };
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ name: '', state: 'planned', text: `Item ${i}`, at: '' }));
  const snapshot = { work: rows(12), blockers: [{ name: 'Copy', state: 'asks', text: 'Which domain?', at: '' }], replies: [] };
  const note = boardNote(c, { snapshot, cards: [] });
  assert.match(note, new RegExp(`Calendar tile: ${due} 10:00 Launch call`));
  assert.match(note, /Files tile/);
  assert.match(note, /Goal tiles: Waitlist \(12 of 100\)/);
  assert.match(note, /Needs you tile: [^\n]*\n- Copy \(asks\): Which domain\?/);
  assert.match(note, /- the owner \(planned\): Item 0/);
  assert.match(note, /- and 2 more/);
});

test("a to-do someone is doing says its note, one line and inert, and the To-do tile no longer calls every open item a planned row (ADR 286)", () => {
  const c = { phase: 'running', board: ['work', 'todo'], todos: [{ id: 't1', text: 'Send the numbers', done: false }, { id: 't2', text: 'Call Mia', done: false }] };
  const snapshot = {
    work: [
      { id: 't1', kind: 'todo', name: 'Bookkeeper', state: 'working', text: 'Send the numbers', note: 'Waiting for the <b>API</b>\nkey', at: new Date().toISOString() },
      { id: 't2', name: 'Bookkeeper', state: 'planned', text: 'Call Mia', at: '' },
    ],
    blockers: [], replies: [],
  };
  const note = boardNote(c, { snapshot, cards: [] });
  assert.match(note, /- Bookkeeper \(working[^\n]*\): Send the numbers \(note: "Waiting for the [^\n]*API[^\n]* key"\)\n/);
  assert.doesNotMatch(note, /<b>/, 'the note is inert, like the text');
  assert.match(note, /- Bookkeeper \(planned\): Call Mia\n/, 'a row without a note has none');
  assert.match(note, /To-do tile: 2 open, 0 done;[^\n]*"working" when someone says they are doing it, else "planned"/);
  assert.doesNotMatch(note, /are also the "planned" rows/);
  const long = boardNote(c, { snapshot: { work: [{ name: 'A', state: 'working', text: 't', note: 'n'.repeat(300), at: '' }], blockers: [], replies: [] }, cards: [] });
  const kept = long.match(/note: "(n+)[^"]*"/);
  assert.ok(kept && kept[1].length <= 140 && kept[1].length >= 130, `the note is cut at 140 (${kept?.[1].length})`);
});
